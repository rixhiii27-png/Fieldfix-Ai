import crypto from 'crypto';
import { runFaultDetectionHandoff, type Phase4FaultEvent } from './faultDetectionAgent.ts';
import { runDiagnosticAgentForFaultEvent } from './diagnosticAgent.ts';
import { runTroubleshootingAgentForDiagnostic } from './troubleshootingAgent.ts';
import { runMaintenanceAgentForEquipment } from './maintenanceAgent.ts';
import { normalizeStoredWorkOrder } from './workOrderService.ts';

export type PipelineStageStatus =
  | 'COMPLETED'
  | 'SKIPPED'
  | 'FAILED'
  | 'WAITING_FOR_APPROVAL';

export interface PipelineStageResult {
  stageOrder: number;
  agentName:
    | 'Monitoring Agent'
    | 'Fault Detection Agent'
    | 'Diagnostic Agent'
    | 'Troubleshooting Agent'
    | 'Maintenance Agent';
  status: PipelineStageStatus;
  durationMs: number;
  runId: string | null;
  artifactId: string | null;
  artifactType:
    | 'monitoringResult'
    | 'faultEvent'
    | 'diagnosticReport'
    | 'troubleshootingGuide'
    | 'maintenanceRecommendation';
  summary: string;
  errorMessage?: string;
}

export interface FiveAgentOrchestrationRequest {
  idToken: string;
  ownerUid: string;
  equipmentId: string;
  excludeSimulated?: boolean;
  staleThresholdSeconds?: number;
  includeAiSynthesis?: boolean;
  forceRegenerate?: boolean;
  uploadedDocsOnly?: boolean;
  generateWorkOrderDraft?: boolean;
}

export interface FiveAgentOrchestrationResult {
  orchestrationId: string;
  equipmentId: string;
  startedAt: string;
  completedAt: string;
  totalDurationMs: number;
  overallStatus: 'COMPLETED' | 'PARTIAL_FAILURE' | 'WAITING_FOR_APPROVAL' | 'FAILED';
  stages: PipelineStageResult[];
  artifacts: {
    monitoringId: string | null;
    monitoringStatus: string | null;
    faultEventIds: string[];
    primaryFaultEventId: string | null;
    primaryFaultSeverity: string | null;
    diagnosticId: string | null;
    diagnosticStatus: string | null;
    troubleshootingGuideId: string | null;
    troubleshootingStatus: string | null;
    recommendationId: string | null;
    recommendationPriority: string | null;
    workOrderDraftId: string | null;
    workOrderApprovalStatus: string | null;
  };
  humanApprovalRequired: boolean;
  summary: string;
}

const SEVERITY_RANK: Record<string, number> = {
  CRITICAL: 5,
  HIGH: 4,
  MEDIUM: 3,
  LOW: 2,
  INFORMATIONAL: 1,
};

// Concurrency guard preventing duplicate parallel executions for the same (ownerUid, equipmentId)
const activeOrchestrations = new Map<string, number>();

export function isOrchestrationRunning(ownerUid: string, equipmentId: string): boolean {
  const key = `${ownerUid}:${equipmentId}`;
  const startedAt = activeOrchestrations.get(key);
  if (!startedAt) return false;
  // Auto-expire stale lock after 2 minutes to prevent permanent deadlocks
  if (Date.now() - startedAt > 120_000) {
    activeOrchestrations.delete(key);
    return false;
  }
  return true;
}

function selectPrimaryFaultEvent(faults: Phase4FaultEvent[]): Phase4FaultEvent | null {
  const active = faults.filter(
    (f) => f.eventStatus !== 'RESOLVED' && f.eventStatus !== 'FALSE_POSITIVE'
  );
  if (active.length === 0) return null;
  return [...active].sort((a, b) => {
    const rankDiff = (SEVERITY_RANK[b.severity] || 0) - (SEVERITY_RANK[a.severity] || 0);
    if (rankDiff !== 0) return rankDiff;
    return (Date.parse(b.lastObservedAt || b.detectedAt || '') || 0) -
      (Date.parse(a.lastObservedAt || a.detectedAt || '') || 0);
  })[0];
}

function extractSafeErrorMessage(err: unknown): string {
  if (err instanceof Error) return err.message.slice(0, 320);
  return String(err || 'Unexpected stage error').slice(0, 320);
}

/**
 * Centralized 5-Agent End-to-End Orchestration Pipeline.
 *
 * Executes the official FieldFix AI agent workflow in strict sequence:
 *   1. Monitoring Agent (telemetry evaluation)
 *   2. Fault Detection Agent (rule + trend fault creation/deduplication)
 *   3. Diagnostic Agent (evidence-based diagnostic report on highest-severity active fault)
 *   4. Troubleshooting Agent (safety-guarded technician guidance from diagnostic report)
 *   5. Maintenance Agent (maintenance recommendation + optional unapproved Work Order draft)
 *
 * Strictly preserves:
 *   - Individual agent persistence and Firestore security rules
 *   - Deduplication & traceability links across every artifact
 *   - Human-in-the-loop governance (work order drafts ALWAYS remain PENDING_APPROVAL)
 *   - Honest stage failure / skip reporting without masking errors
 */
export async function runFullFiveAgentPipeline(
  req: FiveAgentOrchestrationRequest
): Promise<FiveAgentOrchestrationResult> {
  const lockKey = `${req.ownerUid}:${req.equipmentId}`;
  if (isOrchestrationRunning(req.ownerUid, req.equipmentId)) {
    const conflictErr = new Error(
      `A 5-agent orchestration run is already in progress for equipment '${req.equipmentId}'. Wait for it to complete before re-running.`
    ) as Error & { status: number; code: string };
    conflictErr.status = 409;
    conflictErr.code = 'ORCHESTRATION_IN_PROGRESS';
    throw conflictErr;
  }

  activeOrchestrations.set(lockKey, Date.now());
  const overallStart = Date.now();
  const startedAt = new Date(overallStart).toISOString();
  const orchestrationId = `orch_${overallStart}_${crypto.randomBytes(4).toString('hex')}`;
  const stages: PipelineStageResult[] = [];

  const artifacts: FiveAgentOrchestrationResult['artifacts'] = {
    monitoringId: null,
    monitoringStatus: null,
    faultEventIds: [],
    primaryFaultEventId: null,
    primaryFaultSeverity: null,
    diagnosticId: null,
    diagnosticStatus: null,
    troubleshootingGuideId: null,
    troubleshootingStatus: null,
    recommendationId: null,
    recommendationPriority: null,
    workOrderDraftId: null,
    workOrderApprovalStatus: null,
  };

  let anyFailed = false;

  try {
    // -------------------------------------------------------------------------
    // STAGES 1 & 2: Monitoring Agent -> Fault Detection Agent Handoff
    // -------------------------------------------------------------------------
    const monFaultStart = Date.now();
    const handoff = await runFaultDetectionHandoff({
      idToken: req.idToken,
      ownerUid: req.ownerUid,
      equipmentId: req.equipmentId,
      excludeSimulated: req.excludeSimulated ?? false,
      staleThresholdSeconds: req.staleThresholdSeconds ?? 86400,
      includeAiInterpretation: req.includeAiSynthesis ?? true,
    });
    const monFaultDuration = Date.now() - monFaultStart;

    if (!handoff) {
      const notFoundErr = new Error(
        `Equipment '${req.equipmentId}' was not found or is not accessible.`
      ) as Error & { status: number; code: string };
      notFoundErr.status = 404;
      notFoundErr.code = 'EQUIPMENT_NOT_FOUND';
      throw notFoundErr;
    }

    artifacts.monitoringId = handoff.monitoringResult.monitoringId;
    artifacts.monitoringStatus = handoff.monitoringResult.monitoringStatus;
    artifacts.faultEventIds = handoff.faultEvents.map((f) => f.faultId);

    stages.push({
      stageOrder: 1,
      agentName: 'Monitoring Agent',
      status: 'COMPLETED',
      durationMs: Math.max(1, Math.round(monFaultDuration * 0.45)),
      runId: handoff.monitoringResult.monitoringId,
      artifactId: handoff.monitoringResult.monitoringId,
      artifactType: 'monitoringResult',
      summary: `Evaluated equipment telemetry -> status ${handoff.monitoringResult.monitoringStatus} (data quality: ${handoff.monitoringResult.dataQualityStatus}, source: ${handoff.monitoringResult.dataSource}).`,
    });

    const primaryFault = selectPrimaryFaultEvent(handoff.faultEvents);
    artifacts.primaryFaultEventId = primaryFault?.faultId || null;
    artifacts.primaryFaultSeverity = primaryFault?.severity || null;

    stages.push({
      stageOrder: 2,
      agentName: 'Fault Detection Agent',
      status: 'COMPLETED',
      durationMs: Math.max(1, Math.round(monFaultDuration * 0.55)),
      runId: handoff.runId,
      artifactId: primaryFault?.faultId || null,
      artifactType: 'faultEvent',
      summary:
        handoff.faultEvents.length > 0
          ? `${handoff.faultEvents.length} fault event(s) evaluated (${handoff.createdCount} created, ${handoff.updatedCount} updated, ${handoff.deduplicatedCount} deduplicated). Primary: ${primaryFault?.faultCategory || 'Observed fault'} (${primaryFault?.severity || 'MEDIUM'}).`
          : `No threshold or trend faults detected (${handoff.outcomeCode}).`,
    });

    // -------------------------------------------------------------------------
    // STAGE 3: Diagnostic Agent (runs only if an active fault event exists)
    // -------------------------------------------------------------------------
    if (primaryFault) {
      const diagStart = Date.now();
      try {
        const diagOutcome = await runDiagnosticAgentForFaultEvent({
          idToken: req.idToken,
          ownerUid: req.ownerUid,
          faultEventId: primaryFault.faultId,
          includeAiSynthesis: req.includeAiSynthesis ?? true,
          forceRegenerate: req.forceRegenerate ?? false,
          uploadedDocsOnly: req.uploadedDocsOnly ?? false,
        });

        artifacts.diagnosticId = diagOutcome.diagnosticReport.diagnosticId;
        artifacts.diagnosticStatus = diagOutcome.diagnosticReport.status;

        stages.push({
          stageOrder: 3,
          agentName: 'Diagnostic Agent',
          status: 'COMPLETED',
          durationMs: Date.now() - diagStart,
          runId: diagOutcome.runId,
          artifactId: diagOutcome.diagnosticReport.diagnosticId,
          artifactType: 'diagnosticReport',
          summary: `${diagOutcome.deduplicated ? 'Reused existing' : 'Generated'} evidence-backed diagnostic report (${diagOutcome.diagnosticReport.status}) with ${diagOutcome.diagnosticReport.possibleCauses.length} ranked cause(s).`,
        });
      } catch (err) {
        anyFailed = true;
        stages.push({
          stageOrder: 3,
          agentName: 'Diagnostic Agent',
          status: 'FAILED',
          durationMs: Date.now() - diagStart,
          runId: null,
          artifactId: null,
          artifactType: 'diagnosticReport',
          summary: 'Diagnostic Agent failed while evaluating the primary fault event.',
          errorMessage: extractSafeErrorMessage(err),
        });
      }
    } else {
      stages.push({
        stageOrder: 3,
        agentName: 'Diagnostic Agent',
        status: 'SKIPPED',
        durationMs: 0,
        runId: null,
        artifactId: null,
        artifactType: 'diagnosticReport',
        summary: 'Skipped because no active fault event was detected for this equipment.',
      });
    }

    // -------------------------------------------------------------------------
    // STAGE 4: Troubleshooting Agent (runs only if Diagnostic Report succeeded)
    // -------------------------------------------------------------------------
    if (artifacts.diagnosticId) {
      const trbStart = Date.now();
      try {
        const trbOutcome = await runTroubleshootingAgentForDiagnostic({
          idToken: req.idToken,
          ownerUid: req.ownerUid,
          diagnosticId: artifacts.diagnosticId,
          includeAiSynthesis: req.includeAiSynthesis ?? true,
          forceRegenerate: req.forceRegenerate ?? false,
          uploadedDocsOnly: req.uploadedDocsOnly ?? false,
        });

        artifacts.troubleshootingGuideId = trbOutcome.troubleshootingGuide.guideId;
        artifacts.troubleshootingStatus = trbOutcome.troubleshootingGuide.status;

        stages.push({
          stageOrder: 4,
          agentName: 'Troubleshooting Agent',
          status: 'COMPLETED',
          durationMs: Date.now() - trbStart,
          runId: trbOutcome.runId,
          artifactId: trbOutcome.troubleshootingGuide.guideId,
          artifactType: 'troubleshootingGuide',
          summary: `${trbOutcome.deduplicated ? 'Reused existing' : 'Generated'} safety-guarded troubleshooting guide (${trbOutcome.troubleshootingGuide.status}) with ${trbOutcome.troubleshootingGuide.safetyWarnings.length} safety warning(s).`,
        });
      } catch (err) {
        anyFailed = true;
        stages.push({
          stageOrder: 4,
          agentName: 'Troubleshooting Agent',
          status: 'FAILED',
          durationMs: Date.now() - trbStart,
          runId: null,
          artifactId: null,
          artifactType: 'troubleshootingGuide',
          summary: 'Troubleshooting Agent failed while generating technician guidance.',
          errorMessage: extractSafeErrorMessage(err),
        });
      }
    } else {
      stages.push({
        stageOrder: 4,
        agentName: 'Troubleshooting Agent',
        status: 'SKIPPED',
        durationMs: 0,
        runId: null,
        artifactId: null,
        artifactType: 'troubleshootingGuide',
        summary: primaryFault
          ? 'Skipped because Diagnostic Agent did not produce a diagnostic report.'
          : 'Skipped because no active fault event required troubleshooting.',
      });
    }

    // -------------------------------------------------------------------------
    // STAGE 5: Maintenance Agent (recommendation + optional PENDING_APPROVAL WO draft)
    // -------------------------------------------------------------------------
    const mntStart = Date.now();
    try {
      const mntOutcome = await runMaintenanceAgentForEquipment({
        idToken: req.idToken,
        ownerUid: req.ownerUid,
        equipmentId: req.equipmentId,
        faultEventId: artifacts.primaryFaultEventId || undefined,
        diagnosticId: artifacts.diagnosticId || undefined,
        troubleshootingGuideId: artifacts.troubleshootingGuideId || undefined,
        generateWorkOrderDraft: req.generateWorkOrderDraft ?? false,
        includeAiSynthesis: req.includeAiSynthesis ?? true,
        forceRegenerate: req.forceRegenerate ?? false,
        uploadedDocsOnly: req.uploadedDocsOnly ?? false,
      });

      artifacts.recommendationId = mntOutcome.recommendation.recommendationId;
      artifacts.recommendationPriority = mntOutcome.recommendation.priority;

      const normalizedWo = mntOutcome.workOrderDraft
        ? normalizeStoredWorkOrder(mntOutcome.workOrderDraft)
        : null;
      if (normalizedWo) {
        artifacts.workOrderDraftId = normalizedWo.workOrderId;
        artifacts.workOrderApprovalStatus = normalizedWo.approvalStatus;
      }

      const waitingApproval = Boolean(
        normalizedWo && normalizedWo.approvalStatus === 'PENDING_APPROVAL'
      );

      stages.push({
        stageOrder: 5,
        agentName: 'Maintenance Agent',
        status: waitingApproval ? 'WAITING_FOR_APPROVAL' : 'COMPLETED',
        durationMs: Date.now() - mntStart,
        runId: mntOutcome.runId,
        artifactId: mntOutcome.recommendation.recommendationId,
        artifactType: 'maintenanceRecommendation',
        summary: waitingApproval
          ? `Created ${mntOutcome.recommendation.priority} recommendation (${mntOutcome.recommendation.category}) and unapproved Work Order draft '${normalizedWo?.orderCode || normalizedWo?.workOrderId}' awaiting human Manager/Admin approval.`
          : `${mntOutcome.deduplicated ? 'Reused existing' : 'Generated'} ${mntOutcome.recommendation.priority} maintenance recommendation (${mntOutcome.recommendation.category}). Human review required before scheduling.`,
      });
    } catch (err) {
      anyFailed = true;
      stages.push({
        stageOrder: 5,
        agentName: 'Maintenance Agent',
        status: 'FAILED',
        durationMs: Date.now() - mntStart,
        runId: null,
        artifactId: null,
        artifactType: 'maintenanceRecommendation',
        summary: 'Maintenance Agent failed while generating maintenance recommendation.',
        errorMessage: extractSafeErrorMessage(err),
      });
    }

    const totalDurationMs = Date.now() - overallStart;
    const completedAt = new Date().toISOString();
    const humanApprovalRequired = Boolean(
      artifacts.workOrderDraftId || artifacts.recommendationId
    );
    const waitingForApproval = stages.some((s) => s.status === 'WAITING_FOR_APPROVAL');

    const overallStatus: FiveAgentOrchestrationResult['overallStatus'] = anyFailed
      ? 'PARTIAL_FAILURE'
      : waitingForApproval
        ? 'WAITING_FOR_APPROVAL'
        : 'COMPLETED';

    const summary = waitingForApproval
      ? `5-agent pipeline completed for '${req.equipmentId}' with a pending Work Order draft awaiting explicit human approval.`
      : anyFailed
        ? `5-agent pipeline completed with partial stage failures for '${req.equipmentId}'. Inspect per-stage status for details.`
        : `5-agent pipeline completed cleanly for '${req.equipmentId}' (Monitoring: ${artifacts.monitoringStatus}, Faults: ${artifacts.faultEventIds.length}, Recommendation: ${artifacts.recommendationPriority || 'Generated'}).`;

    return {
      orchestrationId,
      equipmentId: req.equipmentId,
      startedAt,
      completedAt,
      totalDurationMs,
      overallStatus,
      stages,
      artifacts,
      humanApprovalRequired,
      summary,
    };
  } finally {
    activeOrchestrations.delete(lockKey);
  }
}
