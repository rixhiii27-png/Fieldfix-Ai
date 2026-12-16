import crypto from 'crypto';
import { ai, extractGeminiErrorMessage, GEMINI_MODELS, isGeminiConfigured, withGeminiTimeout } from '../gemini.ts';
import {
  createFirestoreDocument,
  FirestoreRestError,
  getFirestoreDocument,
  queryOwnedCollection,
} from './firestoreRest.ts';
import {
  normalizeStoredDiagnosticReport,
  retrieveTechnicalDocumentationForFault,
  sanitizeDiagnosticText,
  type DiagnosticReportRecord,
  type DiagnosticTechnicalReference,
} from './diagnosticAgent.ts';
import {
  containsHazardousInstruction,
  normalizeStoredTroubleshootingGuide,
  sanitizeSafeGuidanceList,
  type TroubleshootingGuideRecord,
} from './troubleshootingAgent.ts';
import {
  computeEquipmentHealthAssessment,
  computeEquipmentTrendAnalytics,
  computePredictiveInsight,
  type PredictiveInsightOutcome,
} from './predictiveAnalyticsService.ts';
import { buildEquipmentContextFromDoc, type NormalizedTelemetryItem } from './monitoringAgent.ts';
import { normalizeStoredTelemetryRecord } from './telemetryValidation.ts';
import { normalizeStoredFaultEvent } from './faultDetectionAgent.ts';
import type { Phase2EquipmentType } from '../validation/phase2Schemas.ts';
import type {
  MaintenancePriority,
  MaintenanceRecommendationCategory,
  MaintenanceRecommendationStatus,
} from '../validation/phase6Schemas.ts';
export type {
  MaintenancePriority,
  MaintenanceRecommendationCategory,
  MaintenanceRecommendationStatus,
};

export interface MaintenanceEvidenceItem {
  sourceType:
    | 'DIAGNOSTIC_REPORT'
    | 'TROUBLESHOOTING_GUIDE'
    | 'FAULT_EVENT'
    | 'TELEMETRY'
    | 'MAINTENANCE_HISTORY'
    | 'DOCUMENTATION'
    | 'WORK_ORDER';
  referenceId: string;
  summary: string;
  timestamp?: string;
}

export interface MaintenanceRecommendationRecord {
  recommendationId: string;
  dedupeKey: string;
  ownerUid: string;
  equipmentId: string;
  equipmentName: string;
  equipmentCategory: Phase2EquipmentType;
  manufacturer: string;
  model: string;
  category: MaintenanceRecommendationCategory;
  priority: MaintenancePriority;
  reason: string;
  recommendation: string; // Backward-compatible Phase 2 alias
  evidence: MaintenanceEvidenceItem[];
  evidenceReferences: string[]; // Backward-compatible Phase 2 alias
  relatedFaultEvents: string[];
  relatedDiagnostics: string[];
  relatedTroubleshootingGuides: string[];
  suggestedAction: string;
  recommendedAssessment: string;
  qualificationRequirements: string[];
  documentationReferences: DiagnosticTechnicalReference[];
  documentationNotice: string;
  safetyWarnings: string[];
  escalationRequired: boolean;
  requiresHumanReview: boolean;
  uncertaintyWarnings: string[];
  isRecurringIssue: boolean;
  recurringFaultCount: number;
  suggestedReviewDate: string | null;
  scheduleBasis: string;
  status: MaintenanceRecommendationStatus;
  approvalStatus: 'pending' | 'approved' | 'rejected'; // Backward-compatible Phase 2 alias
  aiSynthesisStatus: 'COMPLETED' | 'SKIPPED' | 'UNAVAILABLE' | 'FAILED';
  geminiModelUsed?: string;
  aiErrorNotice?: string;
  distinctionNotice: string;
  createdByAgent: 'Maintenance Agent';
  createdAt: string;
  updatedAt: string;
}

export interface MaintenanceInputBundle {
  ownerUid: string;
  equipment: {
    equipmentId: string;
    equipmentName: string;
    equipmentType: Phase2EquipmentType;
    manufacturer: string;
    model: string;
    installationLocation: string;
    operationalStatus: string;
    specs: Record<string, number | undefined>;
  };
  telemetryHistory: Array<{
    telemetryId: string;
    timestamp: string;
    dataSource: string;
    validationStatus: string;
    readings: Record<string, unknown>;
  }>;
  faultEvents: Array<{
    faultId: string;
    faultCategory: string;
    severity: string;
    eventStatus: string;
    observation: string;
    observationCount: number;
    detectedAt: string;
    lastObservedAt: string;
    affectedMeasurements: string[];
  }>;
  diagnosticReports: DiagnosticReportRecord[];
  troubleshootingGuides: TroubleshootingGuideRecord[];
  maintenanceHistory: Array<{
    historyId: string;
    workOrderId: string;
    maintenanceType: string;
    workSummary: string;
    completedAt: string;
  }>;
  existingWorkOrders: Array<{
    workOrderId: string;
    recommendationId?: string;
    faultEventId?: string;
    diagnosticId?: string;
    workStatus: string;
    approvalStatus: string;
    title: string;
  }>;
  retrievedDocuments: DiagnosticTechnicalReference[];
  predictiveContext?: {
    outcome: PredictiveInsightOutcome;
    summary: string;
    reasoning: string[];
    limitations: string[];
  };
  configuredIntervalDays?: number;
  uploadedDocsOnly?: boolean;
}

export interface GeminiMaintenanceSynthesis {
  refinedReason?: string;
  additionalRecommendedAssessments: string[];
  additionalUncertaintyWarnings: string[];
  preventiveConsiderations: string[];
}

export type MaintenanceGeminiInvoker = (
  promptPayload: string
) => Promise<{ synthesis: GeminiMaintenanceSynthesis; modelUsed: string }>;

const PRIORITY_RANK: Record<MaintenancePriority, number> = {
  LOW: 1,
  MEDIUM: 2,
  HIGH: 3,
  CRITICAL: 4,
};

function normalizePriorityFromSeverity(raw: string | undefined): MaintenancePriority {
  const upper = String(raw || '').toUpperCase();
  if (upper === 'CRITICAL') return 'CRITICAL';
  if (upper === 'HIGH') return 'HIGH';
  if (upper === 'MEDIUM') return 'MEDIUM';
  return 'LOW';
}

function maxPriority(a: MaintenancePriority, b: MaintenancePriority): MaintenancePriority {
  return PRIORITY_RANK[a] >= PRIORITY_RANK[b] ? a : b;
}

export function buildMaintenanceDedupeKey(params: {
  ownerUid: string;
  equipmentId: string;
  latestDiagnosticId: string;
  latestFaultId: string;
  faultCount: number;
  latestHistoryId: string;
  configuredIntervalDays?: number;
  uploadedDocsOnly: boolean;
}): string {
  const basis = [
    params.ownerUid,
    params.equipmentId,
    params.latestDiagnosticId || 'no_diag',
    params.latestFaultId || 'no_fault',
    String(params.faultCount),
    params.latestHistoryId || 'no_hist',
    params.configuredIntervalDays ? String(params.configuredIntervalDays) : 'no_interval',
    params.uploadedDocsOnly ? 'uploaded_only' : 'all_docs',
  ].join('|');
  return crypto.createHash('sha256').update(basis).digest('hex').slice(0, 32);
}

export function buildDeterministicRecommendationId(dedupeKey: string, suffix?: string): string {
  const base = `mrec_${dedupeKey.slice(0, 22)}`;
  if (!suffix) return base;
  return `${base}_${suffix.replace(/[^a-zA-Z0-9]/g, '').slice(0, 10)}`;
}

/**
 * Equipment-category-specific qualification requirements, safety warnings,
 * and non-hazardous preventive assessment guidance.
 */
function getCategorySpecificGuidance(
  category: Phase2EquipmentType,
  isCriticalOrHigh: boolean
): {
  qualifications: string[];
  safetyWarnings: string[];
  baselineAssessment: string;
  categoryScopeNote: string;
} {
  switch (category) {
    case 'Solar PV':
      return {
        qualifications: [
          'Licensed Solar PV / NABCEP-certified electrical technician',
          ...(isCriticalOrHigh ? ['Site Electrical Safety Officer for DC string hazard review'] : []),
        ],
        safetyWarnings: [
          'Solar PV arrays remain energized with hazardous DC voltage whenever exposed to daylight even when disconnects are open.',
          'Keep clear of damaged PV modules, combiner boxes, or DC conduits. Never touch exposed wiring or attempt live string disconnection without qualified LOTO authorization.',
          'AI-generated maintenance suggestions are NOT manufacturer-approved repair procedures. Verify all interventions against OEM PV module and string combiner manuals.',
        ],
        baselineAssessment:
          'Schedule a qualified Solar PV technician to review string performance telemetry, inspect module/conduit exteriors from a safe standoff distance, verify irradiance/temperature correlation, and confirm OEM voltage/current ratings.',
        categoryScopeNote: 'Solar PV array / DC string operations scope',
      };

    case 'Inverter':
      return {
        qualifications: [
          'Certified Power Electronics / Solar Inverter Service Engineer',
          ...(isCriticalOrHigh ? ['Licensed High-Voltage / Grid-Interconnection Electrician'] : []),
        ],
        safetyWarnings: [
          'Solar inverters contain both high-voltage DC bus capacitors (which retain lethal charge after shutdown) and energized AC grid interconnections.',
          'Do NOT open inverter enclosures, remove protective shields, or bypass AC/DC protection relays. Keep clear if arcing, odor, or abnormal thermal rise is present.',
          'AI-generated maintenance suggestions are NOT manufacturer-approved repair procedures. Consult OEM inverter service documentation and authorized commissioning personnel.',
        ],
        baselineAssessment:
          'Schedule an authorized inverter service engineer to export inverter fault/event registers via approved HMI/monitoring interface, verify AC/DC telemetry consistency, review cooling airflow externally, and confirm OEM firmware/derating thresholds.',
        categoryScopeNote: 'Solar Inverter AC/DC power conversion scope',
      };

    case 'LFP Battery':
      return {
        qualifications: [
          'Certified BESS / High-Voltage LFP Battery Maintenance Specialist (NFPA 855 / OEM-authorized)',
          ...(isCriticalOrHigh ? ['Site EHS / Emergency Thermal Safety Lead'] : []),
        ],
        safetyWarnings: [
          'CRITICAL BATTERY HAZARD: LFP battery racks store high electrical and thermal energy. Never open battery enclosures, dismantle cells/modules, or bypass thermal/BMS protections.',
          'If abnormal cell heating, swelling, venting, smoke, or odor is suspected, KEEP CLEAR, isolate area per site emergency plan, and escalate immediately to qualified BESS/emergency personnel.',
          'AI-generated maintenance suggestions are NOT manufacturer-approved battery servicing procedures. All physical battery interventions require OEM-certified specialists.',
        ],
        baselineAssessment:
          'Schedule an OEM-certified BESS specialist to audit pack thermal/current correlation trends, verify HVAC/enclosure cooling performance externally, review cell balancing logs via read-only BMS telemetry, and validate OEM operating limits.',
        categoryScopeNote: 'LFP Battery Rack thermal & electro-chemical monitoring scope',
      };

    case 'Battery Management System':
    default:
      return {
        qualifications: [
          'OEM-Authorized BMS Controls & BESS Protection Specialist',
          ...(isCriticalOrHigh ? ['Certified High-Voltage BESS Safety Engineer'] : []),
        ],
        safetyWarnings: [
          'BMS protection interlocks and contactor logic prevent catastrophic LFP battery hazards. NEVER bypass, override, or repeatedly reset BMS fault interlocks.',
          'Keep clear of energized BESS cabinets when BMS reports active protection faults or cell divergence. Escalate physical inspection strictly to qualified personnel.',
          'AI-generated maintenance suggestions are NOT manufacturer-approved BMS configuration procedures. Verify firmware, alarm limits, and cell sensing diagnostics against official OEM BMS documentation.',
        ],
        baselineAssessment:
          'Schedule an OEM-authorized BMS specialist to review read-only BMS alarm registers, cell voltage delta history, CAN/Modbus telemetry integrity, and contactor trip history prior to any authorized service window.',
        categoryScopeNote: 'Battery Management System (BMS) telemetry, balancing & protection scope',
      };
  }
}

/**
 * Checks whether retrieved uploaded OEM documentation mentions an explicit maintenance interval
 * (e.g., "every 90 days", "every 6 months", "annual inspection"). Only extracts when grounded
 * in an uploaded document, never inventing intervals from thin air.
 */
function extractDocumentedIntervalDays(docs: DiagnosticTechnicalReference[]): {
  days: number | null;
  sourceLabel: string | null;
} {
  for (const doc of docs) {
    if (doc.sourceType !== 'uploaded') continue;
    const text = `${doc.section} ${doc.excerpt}`;
    const daysMatch = text.match(/\bevery\s+(\d{1,3})\s+days?\b/i);
    if (daysMatch) {
      const n = Number(daysMatch[1]);
      if (n >= 1 && n <= 1825) {
        return { days: n, sourceLabel: `${doc.docTitle} · ${doc.section}` };
      }
    }
    const monthsMatch = text.match(/\bevery\s+(\d{1,2})\s+months?\b/i);
    if (monthsMatch) {
      const n = Number(monthsMatch[1]) * 30;
      if (n >= 30 && n <= 1825) {
        return { days: n, sourceLabel: `${doc.docTitle} · ${doc.section}` };
      }
    }
    if (/\bquarterly\b/i.test(text)) {
      return { days: 90, sourceLabel: `${doc.docTitle} · ${doc.section}` };
    }
    if (/\bsemi-?annual\b/i.test(text)) {
      return { days: 180, sourceLabel: `${doc.docTitle} · ${doc.section}` };
    }
    if (/\bannual(?:ly)?\b/i.test(text)) {
      return { days: 365, sourceLabel: `${doc.docTitle} · ${doc.section}` };
    }
  }
  return { days: null, sourceLabel: null };
}

/**
 * Pure deterministic Preventive Maintenance Recommendation Engine.
 * Consumes actual stored diagnostics, troubleshooting guides, fault events,
 * telemetry history, maintenance history, existing work orders, and RAG docs.
 */
export function evaluateMaintenanceRecommendation(
  bundle: MaintenanceInputBundle,
  options?: {
    aiSynthesis?: GeminiMaintenanceSynthesis | null;
    aiSynthesisStatus?: MaintenanceRecommendationRecord['aiSynthesisStatus'];
    geminiModelUsed?: string;
    aiErrorNotice?: string;
    nowIso?: string;
    dedupeKey?: string;
    recommendationId?: string;
  }
): MaintenanceRecommendationRecord {
  const nowIso = options?.nowIso || new Date().toISOString();
  const {
    equipment,
    telemetryHistory,
    faultEvents,
    diagnosticReports,
    troubleshootingGuides,
    maintenanceHistory,
    existingWorkOrders,
    retrievedDocuments,
  } = bundle;

  const latestDiag = diagnosticReports[0] || null;
  const latestGuide = troubleshootingGuides[0] || null;
  const activeFaults = faultEvents.filter(
    (f) => f.eventStatus !== 'RESOLVED' && f.eventStatus !== 'FALSE_POSITIVE'
  );
  const latestFault = activeFaults[0] || faultEvents[0] || null;
  const latestHistory = maintenanceHistory[0] || null;

  // 1. Recurring fault analysis using actual persisted fault history
  const categoryCounts = new Map<string, { count: number; totalObs: number; faultIds: string[] }>();
  for (const f of faultEvents) {
    const key = String(f.faultCategory || 'UNKNOWN').toUpperCase();
    const cur = categoryCounts.get(key) || { count: 0, totalObs: 0, faultIds: [] };
    cur.count += 1;
    cur.totalObs += Math.max(1, Number(f.observationCount || 1));
    cur.faultIds.push(f.faultId);
    categoryCounts.set(key, cur);
  }
  let topRecurringCategory: string | null = null;
  let recurringFaultCount = 0;
  for (const [cat, stat] of categoryCounts.entries()) {
    const effective = Math.max(stat.count, stat.totalObs);
    if (effective >= 2 && effective > recurringFaultCount) {
      recurringFaultCount = effective;
      topRecurringCategory = cat;
    }
  }
  const isRecurringIssue = recurringFaultCount >= 2;

  // 2. Evidence collection (strictly grounded in actual stored inputs)
  const evidence: MaintenanceEvidenceItem[] = [];
  const evidenceReferences: string[] = [];

  if (latestDiag) {
    const summary = `Diagnostic Report ${latestDiag.diagnosticId} (status=${latestDiag.status}, severity=${latestDiag.faultSeverity}): ${latestDiag.observedCondition}`;
    evidence.push({
      sourceType: 'DIAGNOSTIC_REPORT',
      referenceId: latestDiag.diagnosticId,
      summary: summary.slice(0, 320),
      timestamp: latestDiag.generatedAt || latestDiag.createdAt,
    });
    evidenceReferences.push(`diagnostic:${latestDiag.diagnosticId}`);
  }

  if (latestGuide) {
    const summary = `Troubleshooting Guide ${latestGuide.guideId} (status=${latestGuide.status}, escalationRequired=${latestGuide.escalationRequired}) linked to diagnostic ${latestGuide.diagnosticId}.`;
    evidence.push({
      sourceType: 'TROUBLESHOOTING_GUIDE',
      referenceId: latestGuide.guideId,
      summary,
      timestamp: latestGuide.createdAt,
    });
    evidenceReferences.push(`troubleshooting:${latestGuide.guideId}`);
  }

  for (const f of faultEvents.slice(0, 4)) {
    const summary = `Fault ${f.faultId} [${f.severity}/${f.eventStatus}] ${f.faultCategory} (×${f.observationCount || 1}): ${f.observation}`;
    evidence.push({
      sourceType: 'FAULT_EVENT',
      referenceId: f.faultId,
      summary: summary.slice(0, 300),
      timestamp: f.lastObservedAt || f.detectedAt,
    });
    evidenceReferences.push(`fault:${f.faultId}`);
  }

  if (telemetryHistory.length > 0) {
    const latestTel = telemetryHistory[0];
    const validCount = telemetryHistory.filter((t) => t.validationStatus !== 'FLAGGED').length;
    evidence.push({
      sourceType: 'TELEMETRY',
      referenceId: latestTel.telemetryId,
      summary: `${telemetryHistory.length} stored telemetry readings reviewed (${validCount} valid/warning; latest source=${latestTel.dataSource} at ${latestTel.timestamp}).`,
      timestamp: latestTel.timestamp,
    });
    evidenceReferences.push(`telemetry:${latestTel.telemetryId}`);
  }

  if (latestHistory) {
    evidence.push({
      sourceType: 'MAINTENANCE_HISTORY',
      referenceId: latestHistory.historyId,
      summary: `Most recent completed maintenance (${latestHistory.maintenanceType}) on ${latestHistory.completedAt}: ${latestHistory.workSummary.slice(0, 180)}`,
      timestamp: latestHistory.completedAt,
    });
    evidenceReferences.push(`history:${latestHistory.historyId}`);
  }

  const openWos = existingWorkOrders.filter(
    (w) => !['COMPLETED', 'REJECTED', 'CANCELLED'].includes(String(w.workStatus || '').toUpperCase())
  );
  if (openWos.length > 0) {
    evidence.push({
      sourceType: 'WORK_ORDER',
      referenceId: openWos[0].workOrderId,
      summary: `${openWos.length} unresolved work order(s) already active for this equipment (latest: ${openWos[0].workOrderId} — ${openWos[0].workStatus}).`,
    });
    evidenceReferences.push(`workOrder:${openWos[0].workOrderId}`);
  }

  for (const doc of retrievedDocuments.slice(0, 3)) {
    evidence.push({
      sourceType: 'DOCUMENTATION',
      referenceId: doc.docId,
      summary: `${doc.docTitle} · ${doc.section} (${doc.sourceType === 'uploaded' ? 'Uploaded Document' : 'Sample Demo Ref — NOT OEM-verified'})`,
    });
    evidenceReferences.push(`doc:${doc.docId}`);
  }

  if (bundle.predictiveContext) {
    evidence.push({
      sourceType: 'TELEMETRY',
      referenceId: `predictive:${equipment.equipmentId}`,
      summary: `Predictive Intelligence [${bundle.predictiveContext.outcome}]: ${bundle.predictiveContext.summary.slice(0, 220)}`,
    });
    evidenceReferences.push(`predictive:${bundle.predictiveContext.outcome}`);
  }

  // 3. Uncertainty & missing-evidence detection (honest — never fabricate certainty)
  const uncertaintyWarnings: string[] = [];
  if (!latestDiag) {
    uncertaintyWarnings.push(
      'No persisted Diagnostic Agent report was found for this equipment; this recommendation requires qualified human review before scheduling or approving work.'
    );
  } else if (latestDiag.status === 'INSUFFICIENT_EVIDENCE') {
    uncertaintyWarnings.push(
      `Linked Diagnostic Report (${latestDiag.diagnosticId}) reported INSUFFICIENT_EVIDENCE; additional site measurements or OEM specs are required prior to maintenance execution.`
    );
  }
  if (!latestGuide) {
    uncertaintyWarnings.push(
      'No persisted Troubleshooting Agent guide is linked yet; generate or review Troubleshooting Guidance before dispatching field personnel.'
    );
  }
  if (telemetryHistory.length < 2) {
    uncertaintyWarnings.push(
      `Limited telemetry history (${telemetryHistory.length} stored sample(s)); trend-based condition assessment is constrained and requires manual verification.`
    );
  }
  const uploadedDocs = retrievedDocuments.filter((d) => d.sourceType === 'uploaded');
  if (uploadedDocs.length === 0) {
    uncertaintyWarnings.push(
      'No manufacturer-uploaded maintenance manual is indexed for this equipment model; intervals and OEM procedures must be verified against official manufacturer documentation.'
    );
  }
  if (options?.aiSynthesisStatus === 'FAILED' && options.aiErrorNotice) {
    uncertaintyWarnings.push(
      `Gemini AI maintenance synthesis was unavailable (${options.aiErrorNotice}); recommendation was generated strictly from deterministic rules and stored records.`
    );
  }

  // 4. Priority & Category selection based strictly on documented severity rules & actual evidence
  let priority: MaintenancePriority = 'LOW';
  if (latestDiag) {
    priority = maxPriority(priority, normalizePriorityFromSeverity(latestDiag.faultSeverity));
  }
  for (const f of activeFaults) {
    priority = maxPriority(priority, normalizePriorityFromSeverity(f.severity));
  }
  if (isRecurringIssue && priority === 'LOW') {
    priority = 'MEDIUM';
  }
  if (
    isRecurringIssue &&
    priority === 'MEDIUM' &&
    (equipment.equipmentType === 'LFP Battery' || equipment.equipmentType === 'Battery Management System')
  ) {
    priority = 'HIGH';
  }

  const escalationRequired =
    priority === 'CRITICAL' ||
    priority === 'HIGH' ||
    Boolean(latestDiag?.escalationRequired) ||
    Boolean(latestGuide?.escalationRequired);

  let category: MaintenanceRecommendationCategory;
  if (escalationRequired && (priority === 'CRITICAL' || Boolean(latestDiag?.escalationRequired))) {
    category = 'SAFETY_ESCALATION';
  } else if (isRecurringIssue) {
    category = 'RECURRING_FAULT_REVIEW';
  } else if (!latestDiag || latestDiag.status === 'INSUFFICIENT_EVIDENCE') {
    category = uploadedDocs.length === 0 ? 'DOCUMENTATION_REVIEW' : 'TECHNICIAN_INSPECTION';
  } else if (activeFaults.length > 0 || priority === 'HIGH' || priority === 'MEDIUM') {
    category = 'CONDITION_BASED_MAINTENANCE';
  } else {
    category = 'PREVENTIVE_MAINTENANCE';
  }

  // 5. Category-specific safety, qualifications & assessment guidance
  const catGuidance = getCategorySpecificGuidance(equipment.equipmentType, escalationRequired);

  // Merge Troubleshooting Guide qualifications & safety warnings if present (strictly hazard-filtered)
  const qualificationRequirements = Array.from(
    new Set([
      ...catGuidance.qualifications,
      ...(latestGuide?.qualificationRequirements || []),
    ])
  ).slice(0, 6);

  const safetyWarnings = Array.from(
    new Set([
      ...catGuidance.safetyWarnings,
      ...(latestGuide?.safetyWarnings || []),
    ])
  ).slice(0, 8);

  // 6. Intelligent Scheduling: NEVER invent universal intervals!
  const docInterval = extractDocumentedIntervalDays(retrievedDocuments);
  let suggestedReviewDate: string | null = null;
  let scheduleBasis =
    'No manufacturer maintenance interval or site policy interval is configured; suggested review date left unset pending human review.';

  if (typeof bundle.configuredIntervalDays === 'number' && bundle.configuredIntervalDays >= 1) {
    const baseMs = latestHistory?.completedAt
      ? Date.parse(latestHistory.completedAt) || Date.parse(nowIso)
      : Date.parse(nowIso);
    const dueIso = new Date(baseMs + bundle.configuredIntervalDays * 86_400_000)
      .toISOString()
      .slice(0, 10);
    suggestedReviewDate = dueIso;
    scheduleBasis = `Derived from operator-configured maintenance policy (${bundle.configuredIntervalDays}-day interval${latestHistory ? ` from last completed service on ${latestHistory.completedAt.slice(0, 10)}` : ''}). Requires human approval before scheduling.`;
  } else if (docInterval.days !== null && docInterval.sourceLabel) {
    const baseMs = latestHistory?.completedAt
      ? Date.parse(latestHistory.completedAt) || Date.parse(nowIso)
      : Date.parse(nowIso);
    const dueIso = new Date(baseMs + docInterval.days * 86_400_000).toISOString().slice(0, 10);
    suggestedReviewDate = dueIso;
    scheduleBasis = `Derived from uploaded documentation interval (${docInterval.days} days cited in ${docInterval.sourceLabel}). Requires human approval before scheduling.`;
  }

  // 7. Build reason & recommended assessment
  const reasonParts: string[] = [];
  if (escalationRequired) {
    reasonParts.push(
      `Safety escalation required for ${equipment.equipmentName} (${equipment.equipmentType}) based on ${priority}-priority fault/diagnostic evidence.`
    );
  }
  if (isRecurringIssue && topRecurringCategory) {
    reasonParts.push(
      `Recurring equipment issue detected: "${topRecurringCategory}" observed ${recurringFaultCount} time(s) in persisted fault history.`
    );
  }
  if (latestDiag) {
    reasonParts.push(
      `Linked to Diagnostic Report ${latestDiag.diagnosticId} (${latestDiag.status}): ${latestDiag.observedCondition}`
    );
  } else if (latestFault) {
    reasonParts.push(
      `Linked to persisted Fault Event ${latestFault.faultId} (${latestFault.faultCategory}, ${latestFault.severity}): ${latestFault.observation}`
    );
  } else {
    reasonParts.push(
      `Preventive review requested for ${equipment.equipmentName} (${catGuidance.categoryScopeNote}); no active fault events or diagnostic reports are currently persisted, so human review is required.`
    );
  }

  let reason = sanitizeDiagnosticText(reasonParts.join(' '), 900);
  const assessmentItems: string[] = [catGuidance.baselineAssessment];
  if (latestDiag?.recommendedNextAssessment) {
    const cleanNext = sanitizeDiagnosticText(latestDiag.recommendedNextAssessment, 400);
    if (cleanNext && !containsHazardousInstruction(cleanNext)) {
      assessmentItems.push(cleanNext);
    }
  }
  if (isRecurringIssue) {
    assessmentItems.push(
      `Audit recurring ${topRecurringCategory || 'fault'} history (${recurringFaultCount} occurrences) against maintenance records (${maintenanceHistory.length} prior entries) before authorizing corrective work.`
    );
  }
  if (
    bundle.predictiveContext &&
    ['TREND_REQUIRES_REVIEW', 'RECURRING_FAULT_PATTERN', 'MAINTENANCE_ASSESSMENT_RECOMMENDED'].includes(
      bundle.predictiveContext.outcome
    )
  ) {
    assessmentItems.push(
      `Predictive signal (${bundle.predictiveContext.outcome}): ${bundle.predictiveContext.reasoning[0] || bundle.predictiveContext.summary}`
    );
  }

  // Merge optional Gemini synthesis strictly under anti-hallucination & hazard filters
  if (options?.aiSynthesis) {
    if (options.aiSynthesis.refinedReason) {
      const cleanRefined = sanitizeDiagnosticText(options.aiSynthesis.refinedReason, 400);
      if (cleanRefined && !containsHazardousInstruction(cleanRefined)) {
        reason = `${reason} [AI Synthesis: ${cleanRefined}]`.slice(0, 1200);
      }
    }
    const safeAiAssessments = sanitizeSafeGuidanceList(
      (options.aiSynthesis.additionalRecommendedAssessments || []).map((s) =>
        sanitizeDiagnosticText(s, 260)
      ),
      3,
      260
    );
    assessmentItems.push(...safeAiAssessments);

    const safeAiWarnings = sanitizeSafeGuidanceList(
      (options.aiSynthesis.additionalUncertaintyWarnings || []).map((s) =>
        sanitizeDiagnosticText(s, 240)
      ),
      3,
      240
    );
    for (const w of safeAiWarnings) {
      if (!uncertaintyWarnings.includes(w)) {
        uncertaintyWarnings.push(w);
      }
    }
  }

  const recommendedAssessment = assessmentItems.join(' ').slice(0, 1200);
  const suggestedAction = escalationRequired
    ? `ESCALATE FOR AUTHORIZED HUMAN REVIEW: Keep clear of ${equipment.equipmentName}; submit work order draft for manager approval and dispatch ${qualificationRequirements[0]}.`
    : `SUBMIT FOR HUMAN REVIEW: Review evidence and documentation references for ${equipment.equipmentName} (${equipment.equipmentType}) before approving or scheduling maintenance.`;

  const documentationNotice =
    uploadedDocs.length > 0
      ? `${uploadedDocs.length} user-uploaded technical document reference(s) attached. Verify exact model applicability before executing work.`
      : retrievedDocuments.length > 0
        ? 'Only bundled SAMPLE DEMONSTRATION REFERENCES matched; these are NOT manufacturer-approved OEM procedures for this unit.'
        : 'No relevant technical documentation was found in the indexed library. Upload official OEM manuals before scheduling maintenance.';

  const dedupeKey =
    options?.dedupeKey ||
    buildMaintenanceDedupeKey({
      ownerUid: bundle.ownerUid,
      equipmentId: equipment.equipmentId,
      latestDiagnosticId: latestDiag?.diagnosticId || 'none',
      latestFaultId: latestFault?.faultId || 'none',
      faultCount: faultEvents.length,
      latestHistoryId: latestHistory?.historyId || 'none',
      configuredIntervalDays: bundle.configuredIntervalDays,
      uploadedDocsOnly: Boolean(bundle.uploadedDocsOnly),
    });
  const recommendationId =
    options?.recommendationId || buildDeterministicRecommendationId(dedupeKey);

  return {
    recommendationId,
    dedupeKey,
    ownerUid: bundle.ownerUid,
    equipmentId: equipment.equipmentId,
    equipmentName: equipment.equipmentName,
    equipmentCategory: equipment.equipmentType,
    manufacturer: equipment.manufacturer,
    model: equipment.model,
    category,
    priority,
    reason,
    recommendation: `${category.replace(/_/g, ' ')}: ${reason}`.slice(0, 1500),
    evidence: evidence.slice(0, 12),
    evidenceReferences: evidenceReferences.slice(0, 20),
    relatedFaultEvents: faultEvents.slice(0, 10).map((f) => f.faultId),
    relatedDiagnostics: diagnosticReports.slice(0, 6).map((d) => d.diagnosticId),
    relatedTroubleshootingGuides: troubleshootingGuides.slice(0, 6).map((g) => g.guideId),
    suggestedAction,
    recommendedAssessment,
    qualificationRequirements,
    documentationReferences: retrievedDocuments.slice(0, 4),
    documentationNotice,
    safetyWarnings,
    escalationRequired,
    requiresHumanReview: true,
    uncertaintyWarnings: uncertaintyWarnings.slice(0, 8),
    isRecurringIssue,
    recurringFaultCount,
    suggestedReviewDate,
    scheduleBasis,
    status: 'PENDING_REVIEW',
    approvalStatus: 'pending',
    aiSynthesisStatus: options?.aiSynthesisStatus || 'SKIPPED',
    ...(options?.geminiModelUsed ? { geminiModelUsed: options.geminiModelUsed } : {}),
    ...(options?.aiErrorNotice ? { aiErrorNotice: options.aiErrorNotice.slice(0, 400) } : {}),
    distinctionNotice:
      'AI-ASSISTED RECOMMENDATION — Requires human review and authorization. Not a manufacturer-approved maintenance procedure.',
    createdByAgent: 'Maintenance Agent',
    createdAt: nowIso,
    updatedAt: nowIso,
  };
}

/**
 * Default server-side Gemini synthesis for Maintenance Agent using @google/genai Interactions API.
 */
export const defaultMaintenanceGeminiInvoker: MaintenanceGeminiInvoker = async (promptPayload) => {
  const modelUsed = GEMINI_MODELS.reasoning;
  const interaction = await withGeminiTimeout(
    ai.interactions.create({
      model: modelUsed,
      system_instruction: `You are FieldFix AI's Maintenance Agent for Solar PV, Inverters, LFP Batteries, and Battery Management Systems (BMS).
STRICT ENGINEERING & SAFETY RULES:
1. Synthesize ONLY from the provided persisted evidence (diagnostics, troubleshooting guides, fault events, maintenance history, and documentation).
2. NEVER invent manufacturer maintenance intervals, OEM specifications, or numerical confidence scores.
3. NEVER generate hazardous electrical repair instructions, instructions to open energized enclosures, probe live high-voltage buses, dismantle LFP batteries, or bypass BMS/safety interlocks.
4. Distinguish clearly that your output is an AI-generated recommendation requiring human review and qualified personnel — never a manufacturer-approved repair procedure.
5. Return concise JSON matching the exact schema.`,
      input: promptPayload,
      generation_config: { thinking_level: 'low' },
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: {
          type: 'object',
          properties: {
            refinedReason: { type: 'string' },
            additionalRecommendedAssessments: { type: 'array', items: { type: 'string' } },
            additionalUncertaintyWarnings: { type: 'array', items: { type: 'string' } },
            preventiveConsiderations: { type: 'array', items: { type: 'string' } },
          },
          required: [
            'additionalRecommendedAssessments',
            'additionalUncertaintyWarnings',
            'preventiveConsiderations',
          ],
        },
      },
      store: false,
    }),
    30_000,
    'Maintenance recommendation synthesis'
  );

  const rawText = (interaction.output_text || '{}').trim();
  const parsed = JSON.parse(rawText) as Partial<GeminiMaintenanceSynthesis>;
  return {
    modelUsed,
    synthesis: {
      refinedReason: typeof parsed.refinedReason === 'string' ? parsed.refinedReason : undefined,
      additionalRecommendedAssessments: Array.isArray(parsed.additionalRecommendedAssessments)
        ? parsed.additionalRecommendedAssessments.filter((x): x is string => typeof x === 'string')
        : [],
      additionalUncertaintyWarnings: Array.isArray(parsed.additionalUncertaintyWarnings)
        ? parsed.additionalUncertaintyWarnings.filter((x): x is string => typeof x === 'string')
        : [],
      preventiveConsiderations: Array.isArray(parsed.preventiveConsiderations)
        ? parsed.preventiveConsiderations.filter((x): x is string => typeof x === 'string')
        : [],
    },
  };
};

export function normalizeStoredRecommendation(
  raw: Record<string, unknown>
): MaintenanceRecommendationRecord {
  const recId = String(raw.recommendationId || raw.id || '');
  const rawPriority = String(raw.priority || 'MEDIUM').toUpperCase();
  const priority: MaintenancePriority =
    rawPriority === 'CRITICAL' ||
    rawPriority === 'HIGH' ||
    rawPriority === 'MEDIUM' ||
    rawPriority === 'LOW'
      ? rawPriority
      : 'MEDIUM';

  return {
    recommendationId: recId,
    dedupeKey: String(raw.dedupeKey || ''),
    ownerUid: String(raw.ownerUid || ''),
    equipmentId: String(raw.equipmentId || ''),
    equipmentName: String(raw.equipmentName || raw.equipmentId || 'Unknown Equipment'),
    equipmentCategory: (raw.equipmentCategory as Phase2EquipmentType) || 'Solar PV',
    manufacturer: String(raw.manufacturer || 'Unspecified OEM'),
    model: String(raw.model || 'Standard Unit'),
    category: (raw.category as MaintenanceRecommendationCategory) || 'PREVENTIVE_MAINTENANCE',
    priority,
    reason: String(raw.reason || raw.recommendation || ''),
    recommendation: String(raw.recommendation || raw.reason || ''),
    evidence: Array.isArray(raw.evidence) ? (raw.evidence as MaintenanceEvidenceItem[]) : [],
    evidenceReferences: Array.isArray(raw.evidenceReferences)
      ? (raw.evidenceReferences as string[])
      : [],
    relatedFaultEvents: Array.isArray(raw.relatedFaultEvents)
      ? (raw.relatedFaultEvents as string[])
      : raw.faultId
        ? [String(raw.faultId)]
        : [],
    relatedDiagnostics: Array.isArray(raw.relatedDiagnostics)
      ? (raw.relatedDiagnostics as string[])
      : [],
    relatedTroubleshootingGuides: Array.isArray(raw.relatedTroubleshootingGuides)
      ? (raw.relatedTroubleshootingGuides as string[])
      : [],
    suggestedAction: String(raw.suggestedAction || raw.recommendation || ''),
    recommendedAssessment: String(raw.recommendedAssessment || raw.suggestedAction || ''),
    qualificationRequirements: Array.isArray(raw.qualificationRequirements)
      ? (raw.qualificationRequirements as string[])
      : [],
    documentationReferences: Array.isArray(raw.documentationReferences)
      ? (raw.documentationReferences as DiagnosticTechnicalReference[])
      : [],
    documentationNotice: String(raw.documentationNotice || ''),
    safetyWarnings: Array.isArray(raw.safetyWarnings) ? (raw.safetyWarnings as string[]) : [],
    escalationRequired: Boolean(raw.escalationRequired),
    requiresHumanReview: raw.requiresHumanReview !== false,
    uncertaintyWarnings: Array.isArray(raw.uncertaintyWarnings)
      ? (raw.uncertaintyWarnings as string[])
      : [],
    isRecurringIssue: Boolean(raw.isRecurringIssue),
    recurringFaultCount: Number(raw.recurringFaultCount || 0),
    suggestedReviewDate:
      typeof raw.suggestedReviewDate === 'string' && raw.suggestedReviewDate.trim()
        ? raw.suggestedReviewDate
        : null,
    scheduleBasis: String(raw.scheduleBasis || ''),
    status: (raw.status as MaintenanceRecommendationStatus) || 'PENDING_REVIEW',
    approvalStatus:
      raw.approvalStatus === 'approved' || raw.approvalStatus === 'rejected'
        ? raw.approvalStatus
        : 'pending',
    aiSynthesisStatus:
      (raw.aiSynthesisStatus as MaintenanceRecommendationRecord['aiSynthesisStatus']) || 'SKIPPED',
    ...(typeof raw.geminiModelUsed === 'string' ? { geminiModelUsed: raw.geminiModelUsed } : {}),
    ...(typeof raw.aiErrorNotice === 'string' ? { aiErrorNotice: raw.aiErrorNotice } : {}),
    distinctionNotice: String(
      raw.distinctionNotice ||
        'AI-ASSISTED RECOMMENDATION — Requires human review and authorization. Not a manufacturer-approved maintenance procedure.'
    ),
    createdByAgent: 'Maintenance Agent',
    createdAt: String(raw.createdAt || new Date().toISOString()),
    updatedAt: String(raw.updatedAt || raw.createdAt || new Date().toISOString()),
  };
}

export interface MaintenanceAgentRunOutcome {
  runId: string;
  deduplicated: boolean;
  durationMs: number;
  recommendation: MaintenanceRecommendationRecord;
  workOrderDraft: Record<string, unknown> | null;
  workOrderDraftNotice: string;
}

/**
 * Full Firestore-backed Maintenance Agent orchestrator.
 * Consumes genuine persisted outputs from Equipment, Telemetry, Fault Detection,
 * Diagnostic Agent, Troubleshooting Agent, Maintenance History, and Work Orders.
 * Generates deduplicated recommendations and optional Work Order DRAFTS (NEVER pre-approved!).
 */
export async function runMaintenanceAgentForEquipment(params: {
  idToken: string;
  ownerUid: string;
  equipmentId: string;
  diagnosticId?: string;
  faultEventId?: string;
  troubleshootingGuideId?: string;
  generateWorkOrderDraft?: boolean;
  includeAiSynthesis?: boolean;
  forceRegenerate?: boolean;
  uploadedDocsOnly?: boolean;
  configuredIntervalDays?: number;
  geminiInvoker?: MaintenanceGeminiInvoker;
}): Promise<MaintenanceAgentRunOutcome> {
  const startMs = Date.now();
  const runId = `run_mnt_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;

  // 1. Verify equipment exists and belongs to caller
  const eqDoc = await getFirestoreDocument<Record<string, unknown>>(
    params.idToken,
    'equipment',
    params.equipmentId
  );
  if (!eqDoc) {
    const err = new Error(`Equipment '${params.equipmentId}' was not found.`) as Error & {
      status?: number;
      code?: string;
    };
    err.status = 404;
    err.code = 'EQUIPMENT_NOT_FOUND';
    throw err;
  }
  if (eqDoc.ownerUid !== params.ownerUid) {
    const err = new Error('You do not have permission to run Maintenance Agent on this equipment.') as Error & {
      status?: number;
      code?: string;
    };
    err.status = 403;
    err.code = 'FORBIDDEN';
    throw err;
  }

  const equipmentType =
    (eqDoc.equipmentType as Phase2EquipmentType) ||
    (eqDoc.category === 'lfp_battery'
      ? 'LFP Battery'
      : eqDoc.category === 'bms_cabinet'
        ? 'Battery Management System'
        : eqDoc.category === 'solar_inverter'
          ? 'Inverter'
          : 'Solar PV');
  const equipmentName = String(eqDoc.equipmentName || eqDoc.name || params.equipmentId);
  const manufacturer = String(eqDoc.manufacturer || 'Unspecified OEM');
  const model = String(eqDoc.model || 'Standard Unit');

  // 2. Load real persisted records for this equipment in parallel
  const [
    rawTelemetry,
    rawFaults,
    rawDiagnostics,
    rawGuides,
    rawHistory,
    rawWorkOrders,
    rawExistingRecs,
  ] = await Promise.all([
    queryOwnedCollection<Record<string, unknown>>(params.idToken, 'telemetry', params.ownerUid, 120),
    queryOwnedCollection<Record<string, unknown>>(params.idToken, 'faultEvents', params.ownerUid, 120),
    queryOwnedCollection<Record<string, unknown>>(
      params.idToken,
      'diagnosticReports',
      params.ownerUid,
      100
    ),
    queryOwnedCollection<Record<string, unknown>>(
      params.idToken,
      'troubleshootingGuides',
      params.ownerUid,
      100
    ),
    queryOwnedCollection<Record<string, unknown>>(
      params.idToken,
      'maintenanceHistory',
      params.ownerUid,
      100
    ),
    queryOwnedCollection<Record<string, unknown>>(params.idToken, 'workOrders', params.ownerUid, 120),
    queryOwnedCollection<Record<string, unknown>>(
      params.idToken,
      'maintenanceRecommendations',
      params.ownerUid,
      120
    ),
  ]);

  const sortDesc = <T>(arr: T[], getTs: (x: T) => string) =>
    [...arr].sort((a, b) => (Date.parse(getTs(b)) || 0) - (Date.parse(getTs(a)) || 0));

  const eqTelemetry = sortDesc(
    rawTelemetry.filter((t) => t.equipmentId === params.equipmentId),
    (t) => String(t.timestamp || t.createdAt || '')
  )
    .slice(0, 30)
    .map((t) => ({
      telemetryId: String(t.telemetryId || t.id),
      timestamp: String(t.timestamp || t.createdAt || ''),
      dataSource: String(t.dataSource || 'SIMULATED'),
      validationStatus: String(t.validationStatus || 'VALID'),
      readings: (t.readings && typeof t.readings === 'object'
        ? (t.readings as Record<string, unknown>)
        : {}) as Record<string, unknown>,
    }));

  const eqFaults = sortDesc(
    rawFaults.filter((f) => f.equipmentId === params.equipmentId),
    (f) => String(f.lastObservedAt || f.detectedAt || f.createdAt || '')
  ).map((f) => ({
    faultId: String(f.faultId || f.id),
    faultCategory: String(f.faultCategory || 'ANOMALY'),
    severity: String(f.severity || 'MEDIUM').toUpperCase(),
    eventStatus: String(f.eventStatus || f.status || 'OBSERVED').toUpperCase(),
    observation: String(f.observation || f.description || ''),
    observationCount: Number(f.observationCount || 1),
    detectedAt: String(f.detectedAt || f.createdAt || ''),
    lastObservedAt: String(f.lastObservedAt || f.detectedAt || f.createdAt || ''),
    affectedMeasurements: Array.isArray(f.affectedMeasurements)
      ? (f.affectedMeasurements as string[])
      : [],
  }));

  let eqDiagnostics = sortDesc(
    rawDiagnostics
      .filter((d) => d.equipmentId === params.equipmentId)
      .map((d) => normalizeStoredDiagnosticReport(d)),
    (d) => d.createdAt || d.generatedAt
  );
  if (params.diagnosticId) {
    const targeted = eqDiagnostics.find((d) => d.diagnosticId === params.diagnosticId);
    if (!targeted) {
      const err = new Error(
        `Diagnostic report '${params.diagnosticId}' was not found for equipment '${params.equipmentId}'.`
      ) as Error & { status?: number; code?: string };
      err.status = 404;
      err.code = 'DIAGNOSTIC_REPORT_NOT_FOUND';
      throw err;
    }
    eqDiagnostics = [targeted, ...eqDiagnostics.filter((d) => d.diagnosticId !== targeted.diagnosticId)];
  }

  let eqGuides = sortDesc(
    rawGuides
      .filter((g) => g.equipmentId === params.equipmentId)
      .map((g) => normalizeStoredTroubleshootingGuide(g)),
    (g) => g.createdAt
  );
  if (params.troubleshootingGuideId) {
    const targetGuide = eqGuides.find((g) => g.guideId === params.troubleshootingGuideId);
    if (targetGuide) {
      eqGuides = [targetGuide, ...eqGuides.filter((g) => g.guideId !== targetGuide.guideId)];
    }
  }

  const eqHistory = sortDesc(
    rawHistory.filter((h) => h.equipmentId === params.equipmentId),
    (h) => String(h.completedAt || h.createdAt || '')
  ).map((h) => ({
    historyId: String(h.historyId || h.id),
    workOrderId: String(h.workOrderId || ''),
    maintenanceType: String(h.maintenanceType || 'MAINTENANCE'),
    workSummary: String(h.workSummary || h.maintenanceDescription || ''),
    completedAt: String(h.completedAt || h.createdAt || ''),
  }));

  const eqWorkOrders = rawWorkOrders
    .filter((w) => w.equipmentId === params.equipmentId || w.assetId === params.equipmentId)
    .map((w) => ({
      workOrderId: String(w.workOrderId || w.id),
      recommendationId: typeof w.recommendationId === 'string' ? w.recommendationId : undefined,
      faultEventId: typeof w.faultEventId === 'string' ? w.faultEventId : undefined,
      diagnosticId: typeof w.diagnosticId === 'string' ? w.diagnosticId : undefined,
      workStatus: String(w.workStatus || w.status || 'DRAFT').toUpperCase(),
      approvalStatus: String(w.approvalStatus || 'PENDING_APPROVAL').toUpperCase(),
      title: String(w.title || 'Work Order'),
    }));

  // 3. Deduplication check against existing recommendations
  const dedupeKey = buildMaintenanceDedupeKey({
    ownerUid: params.ownerUid,
    equipmentId: params.equipmentId,
    latestDiagnosticId: eqDiagnostics[0]?.diagnosticId || 'none',
    latestFaultId: eqFaults[0]?.faultId || 'none',
    faultCount: eqFaults.length,
    latestHistoryId: eqHistory[0]?.historyId || 'none',
    configuredIntervalDays: params.configuredIntervalDays,
    uploadedDocsOnly: Boolean(params.uploadedDocsOnly),
  });

  if (!params.forceRegenerate) {
    const existingMatch = rawExistingRecs.find(
      (r) =>
        r.equipmentId === params.equipmentId &&
        r.dedupeKey === dedupeKey &&
        String(r.status || '') !== 'DISMISSED'
    );
    if (existingMatch) {
      const normalizedRec = normalizeStoredRecommendation(existingMatch);
      const linkedWo =
        rawWorkOrders.find((w) => w.recommendationId === normalizedRec.recommendationId) || null;
      const durationMs = Date.now() - startMs;

      await createFirestoreDocument(
        params.idToken,
        'agentRuns',
        runId,
        {
          runId,
          ownerUid: params.ownerUid,
          agentName: 'Maintenance Agent',
          equipmentId: params.equipmentId,
          ...(eqDiagnostics[0]?.diagnosticId ? { diagnosticId: eqDiagnostics[0].diagnosticId } : {}),
          ...(eqFaults[0]?.faultId ? { faultEventId: eqFaults[0].faultId } : {}),
          recommendationId: normalizedRec.recommendationId,
          ...(linkedWo ? { workOrderId: String(linkedWo.workOrderId || linkedWo.id) } : {}),
          status: 'COMPLETED',
          outcomeCode: 'DEDUPLICATED_EXISTING',
          recordsAnalyzed: eqTelemetry.length + eqFaults.length + eqDiagnostics.length,
          usedAiInterpretation: false,
          durationMs,
        },
        ['createdAt']
      ).catch(() => null);

      return {
        runId,
        deduplicated: true,
        durationMs,
        recommendation: normalizedRec,
        workOrderDraft: linkedWo,
        workOrderDraftNotice: linkedWo
          ? `Reused existing recommendation (${normalizedRec.recommendationId}) and linked work order (${String(linkedWo.workOrderId || linkedWo.id)}).`
          : `Reused existing recommendation (${normalizedRec.recommendationId}) for unchanged diagnostic/fault state.`,
      };
    }
  }

  // 4. Retrieve technical documentation via Phase 8 tenant-isolated RAG
  const retrievedDocs = await retrieveTechnicalDocumentationForFault({
    idToken: params.idToken,
    ownerUid: params.ownerUid,
    equipmentType,
    manufacturer,
    model,
    faultCategory: eqFaults[0]?.faultCategory || 'PREVENTIVE_MAINTENANCE',
    observation:
      eqDiagnostics[0]?.observedCondition ||
      eqFaults[0]?.observation ||
      `${equipmentType} preventive maintenance inspection`,
    affectedMeasurements: eqFaults[0]?.affectedMeasurements || [],
    uploadedDocsOnly: Boolean(params.uploadedDocsOnly),
  });

  // 5. Optional server-side Gemini synthesis
  let aiSynthesis: GeminiMaintenanceSynthesis | null = null;
  let aiSynthesisStatus: MaintenanceRecommendationRecord['aiSynthesisStatus'] = 'SKIPPED';
  let geminiModelUsed: string | undefined;
  let aiErrorNotice: string | undefined;

  if (params.includeAiSynthesis !== false) {
    if (!params.geminiInvoker && !isGeminiConfigured()) {
      aiSynthesisStatus = 'UNAVAILABLE';
      aiErrorNotice = 'GEMINI_API_KEY is not configured on the server; deterministic analysis used.';
    } else {
      try {
        const invoker = params.geminiInvoker || defaultMaintenanceGeminiInvoker;
        const promptPayload = JSON.stringify({
          equipment: { equipmentName, equipmentType, manufacturer, model },
          latestDiagnostic: eqDiagnostics[0]
            ? {
                diagnosticId: eqDiagnostics[0].diagnosticId,
                status: eqDiagnostics[0].status,
                observedCondition: eqDiagnostics[0].observedCondition,
                possibleCauses: eqDiagnostics[0].possibleCauses.map((c) => c.title),
                missingInformation: eqDiagnostics[0].missingInformation,
              }
            : null,
          faultHistorySummary: eqFaults.slice(0, 5).map((f) => ({
            faultId: f.faultId,
            category: f.faultCategory,
            severity: f.severity,
            observationCount: f.observationCount,
          })),
          maintenanceHistoryCount: eqHistory.length,
          retrievedDocs: retrievedDocs.map((d) => ({
            title: d.docTitle,
            sourceType: d.sourceType,
            section: d.section,
          })),
        });
        const aiRes = await invoker(promptPayload);
        aiSynthesis = aiRes.synthesis;
        geminiModelUsed = aiRes.modelUsed;
        aiSynthesisStatus = 'COMPLETED';
      } catch (err) {
        const mapped = extractGeminiErrorMessage(err);
        aiSynthesisStatus = 'FAILED';
        aiErrorNotice = mapped.message;
      }
    }
  }

  // 5B. Deterministic Phase 9 Predictive Intelligence Context (non-overriding preventive evidence)
  const eqCtx = buildEquipmentContextFromDoc(eqDoc);
  const normalizedTelItems: NormalizedTelemetryItem[] = rawTelemetry
    .filter((t) => t.equipmentId === params.equipmentId)
    .map((t) => normalizeStoredTelemetryRecord(t, equipmentType))
    .map((r) => ({
      telemetryId: r.telemetryId,
      equipmentId: r.equipmentId,
      equipmentType: r.equipmentType,
      timestamp: r.timestamp,
      receivedAt: r.receivedAt,
      createdAt: r.createdAt,
      dataSource: r.dataSource,
      isSimulated: r.isSimulated,
      readings: r.readings,
      units: r.units,
      validationStatus:
        r.validationStatus === 'VALID' ||
        r.validationStatus === 'VALID_WITH_WARNINGS' ||
        r.validationStatus === 'FLAGGED'
          ? r.validationStatus
          : 'FLAGGED',
      validationNotes: r.validationNotes,
      ...(r.notes ? { notes: r.notes } : {}),
    }));
  const normalizedFaultObjs = rawFaults
    .filter((f) => f.equipmentId === params.equipmentId)
    .map((f) => normalizeStoredFaultEvent(f));
  const trendAnalytics = computeEquipmentTrendAnalytics({
    equipment: eqCtx,
    telemetryHistory: normalizedTelItems,
    window: '30d',
  });
  const healthSnapshot = computeEquipmentHealthAssessment({
    equipment: eqCtx,
    analytics: trendAnalytics,
    faultEvents: normalizedFaultObjs,
  });
  const predictiveSnapshot = computePredictiveInsight({
    equipment: eqCtx,
    analytics: trendAnalytics,
    healthAssessment: healthSnapshot,
    faultEvents: normalizedFaultObjs,
    maintenanceHistory: eqHistory,
    diagnosticCount: eqDiagnostics.length,
  });

  // 6. Evaluate recommendation deterministically + merge sanitized AI synthesis
  const recId = buildDeterministicRecommendationId(
    dedupeKey,
    params.forceRegenerate ? String(Date.now()).slice(-6) : undefined
  );

  const recommendation = evaluateMaintenanceRecommendation(
    {
      ownerUid: params.ownerUid,
      equipment: {
        equipmentId: params.equipmentId,
        equipmentName,
        equipmentType,
        manufacturer,
        model,
        installationLocation: String(eqDoc.installationLocation || ''),
        operationalStatus: String(eqDoc.operationalStatus || 'operational'),
        specs: {
          nominalVoltageV: typeof eqDoc.nominalVoltageV === 'number' ? eqDoc.nominalVoltageV : undefined,
          maxVoltageV: typeof eqDoc.maxVoltageV === 'number' ? eqDoc.maxVoltageV : undefined,
          ratedPowerKw: typeof eqDoc.ratedPowerKw === 'number' ? eqDoc.ratedPowerKw : undefined,
          maxCurrentA: typeof eqDoc.maxCurrentA === 'number' ? eqDoc.maxCurrentA : undefined,
          operatingTempMinC:
            typeof eqDoc.operatingTempMinC === 'number' ? eqDoc.operatingTempMinC : undefined,
          operatingTempMaxC:
            typeof eqDoc.operatingTempMaxC === 'number' ? eqDoc.operatingTempMaxC : undefined,
        },
      },
      telemetryHistory: eqTelemetry,
      faultEvents: eqFaults,
      diagnosticReports: eqDiagnostics,
      troubleshootingGuides: eqGuides,
      maintenanceHistory: eqHistory,
      existingWorkOrders: eqWorkOrders,
      retrievedDocuments: retrievedDocs,
      predictiveContext: {
        outcome: predictiveSnapshot.outcome,
        summary: predictiveSnapshot.summary,
        reasoning: predictiveSnapshot.reasoning,
        limitations: predictiveSnapshot.limitations,
      },
      configuredIntervalDays: params.configuredIntervalDays,
      uploadedDocsOnly: Boolean(params.uploadedDocsOnly),
    },
    {
      aiSynthesis,
      aiSynthesisStatus,
      geminiModelUsed,
      aiErrorNotice,
      dedupeKey,
      recommendationId: recId,
    }
  );

  // 7. Persist Maintenance Recommendation to /maintenanceRecommendations/{recommendationId}
  const firestoreRecPayload: Record<string, unknown> = {
    recommendationId: recommendation.recommendationId,
    dedupeKey: recommendation.dedupeKey,
    ownerUid: params.ownerUid,
    equipmentId: recommendation.equipmentId,
    equipmentName: recommendation.equipmentName,
    equipmentCategory: recommendation.equipmentCategory,
    manufacturer: recommendation.manufacturer,
    model: recommendation.model,
    ...(eqFaults[0]?.faultId ? { faultId: eqFaults[0].faultId } : {}),
    category: recommendation.category,
    priority: recommendation.priority.toLowerCase(),
    priorityLevel: recommendation.priority,
    reason: recommendation.reason,
    recommendation: recommendation.recommendation,
    evidence: recommendation.evidence,
    evidenceReferences: recommendation.evidenceReferences,
    relatedFaultEvents: recommendation.relatedFaultEvents,
    relatedDiagnostics: recommendation.relatedDiagnostics,
    relatedTroubleshootingGuides: recommendation.relatedTroubleshootingGuides,
    suggestedAction: recommendation.suggestedAction,
    recommendedAssessment: recommendation.recommendedAssessment,
    qualificationRequirements: recommendation.qualificationRequirements,
    documentationReferences: recommendation.documentationReferences,
    documentationNotice: recommendation.documentationNotice,
    safetyWarnings: recommendation.safetyWarnings,
    escalationRequired: recommendation.escalationRequired,
    requiresHumanReview: true,
    uncertaintyWarnings: recommendation.uncertaintyWarnings,
    isRecurringIssue: recommendation.isRecurringIssue,
    recurringFaultCount: recommendation.recurringFaultCount,
    ...(recommendation.suggestedReviewDate
      ? { suggestedReviewDate: recommendation.suggestedReviewDate }
      : {}),
    scheduleBasis: recommendation.scheduleBasis,
    status: recommendation.status,
    approvalStatus: 'pending',
    aiSynthesisStatus: recommendation.aiSynthesisStatus,
    ...(recommendation.geminiModelUsed ? { geminiModelUsed: recommendation.geminiModelUsed } : {}),
    ...(recommendation.aiErrorNotice ? { aiErrorNotice: recommendation.aiErrorNotice } : {}),
    distinctionNotice: recommendation.distinctionNotice,
    createdByAgent: 'Maintenance Agent',
  };

  let savedRecDoc: Record<string, unknown>;
  try {
    savedRecDoc = await createFirestoreDocument<Record<string, unknown>>(
      params.idToken,
      'maintenanceRecommendations',
      recommendation.recommendationId,
      firestoreRecPayload,
      ['createdAt', 'updatedAt']
    );
  } catch (err) {
    if (err instanceof FirestoreRestError && err.code === 'ALREADY_EXISTS') {
      const existingDoc = await getFirestoreDocument<Record<string, unknown>>(
        params.idToken,
        'maintenanceRecommendations',
        recommendation.recommendationId
      );
      if (existingDoc) {
        savedRecDoc = existingDoc;
      } else {
        throw err;
      }
    } else {
      throw err;
    }
  }

  // 8. Optionally create a Work Order DRAFT (NEVER auto-approved!)
  let workOrderDraft: Record<string, unknown> | null = null;
  let workOrderDraftNotice = 'Work order draft creation skipped by request.';

  if (params.generateWorkOrderDraft !== false) {
    const activeMatchingWo = eqWorkOrders.find(
      (w) =>
        !['COMPLETED', 'REJECTED', 'CANCELLED'].includes(w.workStatus) &&
        (w.recommendationId === recommendation.recommendationId ||
          (eqDiagnostics[0] && w.diagnosticId === eqDiagnostics[0].diagnosticId))
    );

    if (activeMatchingWo) {
      workOrderDraftNotice = `Active work order (${activeMatchingWo.workOrderId}, status=${activeMatchingWo.workStatus}) already exists for this recommendation/diagnostic; duplicate draft skipped.`;
    } else {
      const woId = `wo_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
      const orderCode = `WO-${String(Date.now()).slice(-5)}`;
      const draftPayload: Record<string, unknown> = {
        workOrderId: woId,
        orderCode,
        ownerUid: params.ownerUid,
        equipmentId: recommendation.equipmentId,
        assetId: recommendation.equipmentId,
        equipmentName: recommendation.equipmentName,
        assetName: recommendation.equipmentName,
        recommendationId: recommendation.recommendationId,
        ...(eqFaults[0]?.faultId ? { faultEventId: eqFaults[0].faultId } : {}),
        ...(eqDiagnostics[0]?.diagnosticId ? { diagnosticId: eqDiagnostics[0].diagnosticId } : {}),
        ...(eqGuides[0]?.guideId ? { troubleshootingGuideId: eqGuides[0].guideId } : {}),
        title: `[DRAFT] ${recommendation.category.replace(/_/g, ' ')} — ${recommendation.equipmentName}`.slice(
          0,
          180
        ),
        description: recommendation.recommendedAssessment.slice(0, 1500),
        evidenceSummary: recommendation.evidence
          .slice(0, 4)
          .map((e) => `[${e.sourceType}] ${e.summary}`)
          .join(' | ')
          .slice(0, 1500),
        priority: recommendation.priority.toLowerCase(),
        priorityLevel: recommendation.priority,
        requiredQualifications: recommendation.qualificationRequirements.slice(0, 6),
        requiredDocumentation: recommendation.documentationReferences
          .map((d) => `${d.docTitle} · ${d.section}`)
          .slice(0, 6),
        safetyWarnings: recommendation.safetyWarnings.slice(0, 8),
        ...(recommendation.suggestedReviewDate
          ? {
              proposedDate: recommendation.suggestedReviewDate,
              dueDate: recommendation.suggestedReviewDate,
            }
          : {}),
        createdBy: 'Maintenance Agent',
        approvalStatus: 'pending',
        workApprovalStatus: 'PENDING_APPROVAL',
        workStatus: 'PENDING_APPROVAL',
        status: 'open',
        source: 'agent_proposal',
        assignedRole: 'manager',
      };

      workOrderDraft = await createFirestoreDocument<Record<string, unknown>>(
        params.idToken,
        'workOrders',
        woId,
        draftPayload,
        ['createdAt', 'updatedAt']
      );
      workOrderDraftNotice = `Work order draft (${orderCode}) saved as PENDING_APPROVAL. Human manager/admin approval is strictly required before assignment or execution.`;
    }
  }

  // 9. Persist Maintenance Agent run audit metadata
  const durationMs = Date.now() - startMs;
  await createFirestoreDocument(
    params.idToken,
    'agentRuns',
    runId,
    {
      runId,
      ownerUid: params.ownerUid,
      agentName: 'Maintenance Agent',
      equipmentId: params.equipmentId,
      ...(eqDiagnostics[0]?.diagnosticId ? { diagnosticId: eqDiagnostics[0].diagnosticId } : {}),
      ...(eqFaults[0]?.faultId ? { faultEventId: eqFaults[0].faultId } : {}),
      ...(eqGuides[0]?.guideId ? { guideId: eqGuides[0].guideId } : {}),
      recommendationId: recommendation.recommendationId,
      ...(workOrderDraft
        ? { workOrderId: String(workOrderDraft.workOrderId || workOrderDraft.id) }
        : {}),
      status: 'COMPLETED',
      outcomeCode: workOrderDraft ? 'RECOMMENDATION_AND_DRAFT_CREATED' : 'RECOMMENDATION_CREATED',
      recordsAnalyzed: eqTelemetry.length + eqFaults.length + eqDiagnostics.length + eqHistory.length,
      usedAiInterpretation: aiSynthesisStatus === 'COMPLETED',
      ...(aiErrorNotice ? { errorMessage: aiErrorNotice.slice(0, 400) } : {}),
      durationMs,
    },
    ['createdAt']
  ).catch(() => null);

  return {
    runId,
    deduplicated: false,
    durationMs,
    recommendation: normalizeStoredRecommendation(savedRecDoc),
    workOrderDraft,
    workOrderDraftNotice,
  };
}
