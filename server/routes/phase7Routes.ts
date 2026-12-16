import crypto from 'crypto';
import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { requireFirebaseAuth } from '../middleware/firebaseAuth.ts';
import { createRateLimiter } from '../middleware/rateLimit.ts';
import {
  createFirestoreDocument,
  deleteFirestoreDocument,
  FirestoreRestError,
  getFirestoreDocument,
  queryOwnedCollection,
} from '../services/firestoreRest.ts';
import { runFullFiveAgentPipeline } from '../services/agentOrchestrator.ts';
import { normalizeStoredFaultEvent } from '../services/faultDetectionAgent.ts';
import { normalizeStoredDiagnosticReport } from '../services/diagnosticAgent.ts';
import { normalizeStoredRecommendation } from '../services/maintenanceAgent.ts';
import {
  computeMaintenanceOverview,
  normalizeStoredMaintenanceHistory,
  normalizeStoredWorkOrder,
  resolveAuthorizedUserRole,
} from '../services/workOrderService.ts';
import { ragStore } from '../ragStore.ts';
import { validateAndNormalizeTelemetry } from '../services/telemetryValidation.ts';

function mapEquipmentTypeToCategory(
  t: 'Solar PV' | 'Inverter' | 'LFP Battery' | 'Battery Management System'
): 'solar_array' | 'solar_inverter' | 'lfp_battery' | 'bms_cabinet' {
  if (t === 'Solar PV') return 'solar_array';
  if (t === 'Inverter') return 'solar_inverter';
  if (t === 'LFP Battery') return 'lfp_battery';
  return 'bms_cabinet';
}

function mapStatusToHealthStatus(
  status: 'operational' | 'warning' | 'critical'
): 'nominal' | 'warning' | 'critical' {
  if (status === 'critical') return 'critical';
  if (status === 'warning') return 'warning';
  return 'nominal';
}

const orchestratorRunSchema = z
  .object({
    equipmentId: z
      .string()
      .trim()
      .regex(/^[a-zA-Z0-9_-]{1,128}$/, 'Invalid equipmentId format.'),
    excludeSimulated: z.boolean().optional().default(false),
    staleThresholdSeconds: z.number().int().min(60).max(2_592_000).optional().default(86400),
    includeAiSynthesis: z.boolean().optional().default(true),
    forceRegenerate: z.boolean().optional().default(false),
    uploadedDocsOnly: z.boolean().optional().default(false),
    generateWorkOrderDraft: z.boolean().optional().default(false),
  })
  .strict();

const demoResetConfirmSchema = z
  .object({
    confirmDemoReset: z.literal(true),
  })
  .strict();

function sendError(res: Response, err: unknown) {
  if (err instanceof FirestoreRestError) {
    return res.status(err.status).json({
      error: {
        code: err.code,
        message: err.message,
      },
    });
  }
  const typed = err as Error & { status?: number; code?: string };
  if (typeof typed?.status === 'number' && typed.status >= 400 && typed.status < 600) {
    return res.status(typed.status).json({
      error: {
        code: typed.code || 'REQUEST_ERROR',
        message: typed.message || 'Request failed.',
      },
    });
  }
  console.error('[Phase 7 API Error]', err);
  return res.status(500).json({
    error: {
      code: 'INTERNAL_SERVER_ERROR',
      message: 'An unexpected error occurred while processing the request.',
    },
  });
}

function sortByIsoDesc<T>(items: T[], getDate: (item: T) => string | undefined): T[] {
  return [...items].sort((a, b) => {
    const ta = Date.parse(getDate(a) || '') || 0;
    const tb = Date.parse(getDate(b) || '') || 0;
    return tb - ta;
  });
}

interface DemoEquipmentSpec {
  idSuffix: string;
  assetCode: string;
  equipmentName: string;
  equipmentType: 'Solar PV' | 'Inverter' | 'LFP Battery' | 'Battery Management System';
  manufacturer: string;
  model: string;
  installationLocation: string;
  nominalVoltageV: number;
  maxVoltageV: number;
  ratedPowerKw: number;
  maxCurrentA: number;
  operatingTempMinC: number;
  operatingTempMaxC: number;
  operationalStatus: 'operational' | 'warning' | 'critical';
  statusReason: string;
  telemetrySeries: Array<{
    offsetMinutesAgo: number;
    voltage: number;
    current: number;
    temperature: number;
    power: number;
    stateOfCharge?: number;
    cellDeltaMv?: number;
    fanRpm?: number;
    notes: string;
  }>;
}

const DEMO_EQUIPMENT_SPECS: DemoEquipmentSpec[] = [
  {
    idSuffix: 'bess_01',
    assetCode: 'DEMO-BESS-01',
    equipmentName: '[DEMO · SIMULATED] LFP BESS Cabinet — Rack 3 Thermal Case',
    equipmentType: 'Battery Management System',
    manufacturer: 'FieldFix Demo Energy Systems',
    model: 'FF-LFP-512V-DEMO',
    installationLocation: 'Demo Microgrid Pad A (SIMULATED)',
    nominalVoltageV: 512,
    maxVoltageV: 584,
    ratedPowerKw: 120,
    maxCurrentA: 240,
    operatingTempMinC: 0,
    operatingTempMaxC: 45,
    operationalStatus: 'warning',
    statusReason: 'SIMULATED demo thermal ramp and cell delta spread for 5-agent walkthrough.',
    telemetrySeries: [
      {
        offsetMinutesAgo: 45,
        voltage: 526.4,
        current: 112.0,
        temperature: 36.2,
        power: 58.9,
        stateOfCharge: 78,
        cellDeltaMv: 24,
        fanRpm: 1850,
        notes: 'SIMULATED demo baseline reading (normal envelope).',
      },
      {
        offsetMinutesAgo: 20,
        voltage: 521.8,
        current: 148.5,
        temperature: 47.6,
        power: 77.5,
        stateOfCharge: 71,
        cellDeltaMv: 68,
        fanRpm: 1120,
        notes: 'SIMULATED demo warming trend with rising cell voltage delta and fan RPM drop.',
      },
      {
        offsetMinutesAgo: 2,
        voltage: 517.2,
        current: 164.0,
        temperature: 56.4,
        power: 84.8,
        stateOfCharge: 64,
        cellDeltaMv: 118,
        fanRpm: 620,
        notes: 'SIMULATED demo thermal & cell-imbalance anomaly above 45 °C rated operating limit.',
      },
    ],
  },
  {
    idSuffix: 'inv_04',
    assetCode: 'DEMO-INV-04',
    equipmentName: '[DEMO · SIMULATED] String Inverter #4 — Nominal Baseline',
    equipmentType: 'Inverter',
    manufacturer: 'FieldFix Demo Solar',
    model: 'FF-INV-100K-DEMO',
    installationLocation: 'Demo Inverter Skid North (SIMULATED)',
    nominalVoltageV: 800,
    maxVoltageV: 1000,
    ratedPowerKw: 100,
    maxCurrentA: 150,
    operatingTempMinC: -10,
    operatingTempMaxC: 60,
    operationalStatus: 'operational',
    statusReason: 'SIMULATED nominal inverter operation for baseline comparison.',
    telemetrySeries: [
      {
        offsetMinutesAgo: 30,
        voltage: 812.0,
        current: 84.5,
        temperature: 41.2,
        power: 68.6,
        notes: 'SIMULATED nominal midday inverter reading.',
      },
      {
        offsetMinutesAgo: 3,
        voltage: 818.4,
        current: 88.2,
        temperature: 42.6,
        power: 72.1,
        notes: 'SIMULATED steady inverter output within thermal envelope.',
      },
    ],
  },
  {
    idSuffix: 'pv_02',
    assetCode: 'DEMO-PV-02',
    equipmentName: '[DEMO · SIMULATED] Solar PV Array String B — Nominal',
    equipmentType: 'Solar PV',
    manufacturer: 'FieldFix Demo Photovoltaics',
    model: 'FF-PV-550W-DEMO',
    installationLocation: 'Demo South Roof Array (SIMULATED)',
    nominalVoltageV: 760,
    maxVoltageV: 1000,
    ratedPowerKw: 65,
    maxCurrentA: 90,
    operatingTempMinC: -20,
    operatingTempMaxC: 75,
    operationalStatus: 'operational',
    statusReason: 'SIMULATED healthy solar string baseline.',
    telemetrySeries: [
      {
        offsetMinutesAgo: 5,
        voltage: 768.2,
        current: 61.4,
        temperature: 46.8,
        power: 47.2,
        notes: 'SIMULATED healthy solar PV string reading.',
      },
    ],
  },
];

function buildUserDemoEquipmentId(uid: string, idSuffix: string): string {
  const uidTag = crypto.createHash('sha256').update(uid).digest('hex').slice(0, 8);
  return `demo_${uidTag}_${idSuffix}`;
}

function isDemoRecordForUser(uid: string, equipmentId?: string, docId?: string): boolean {
  const uidTag = crypto.createHash('sha256').update(uid).digest('hex').slice(0, 8);
  const expectedPrefix = `demo_${uidTag}_`;
  const eq = String(equipmentId || '');
  const id = String(docId || '');
  return (
    eq.startsWith(expectedPrefix) ||
    id.startsWith(expectedPrefix) ||
    id.startsWith(`tel_demo_${uidTag}_`)
  );
}

export function createPhase7Router(): Router {
  const router = Router();

  const orchestratorLimiter = createRateLimiter({
    windowMs: 60_000,
    maxRequests: 12,
    keyPrefix: 'phase7_orch',
    message: '5-Agent Orchestrator rate limit reached (12 runs/min per user). Please retry shortly.',
  });

  const demoMutationLimiter = createRateLimiter({
    windowMs: 60_000,
    maxRequests: 10,
    keyPrefix: 'phase7_demo',
    message: 'Demo seed/reset rate limit reached. Please retry shortly.',
  });

  // ---------------------------------------------------------------------------
  // POST /api/orchestrator/run — Centralized 5-Agent End-to-End Pipeline
  // ---------------------------------------------------------------------------
  router.post(
    '/orchestrator/run',
    requireFirebaseAuth,
    orchestratorLimiter,
    async (req: Request, res: Response) => {
      const user = req.firebaseUser!;
      const parsed = orchestratorRunSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({
          error: {
            code: 'VALIDATION_ERROR',
            message: parsed.error.issues[0]?.message || 'Invalid orchestrator request payload.',
            details: parsed.error.issues,
          },
        });
      }

      try {
        const result = await runFullFiveAgentPipeline({
          idToken: user.idToken,
          ownerUid: user.uid,
          equipmentId: parsed.data.equipmentId,
          excludeSimulated: parsed.data.excludeSimulated,
          staleThresholdSeconds: parsed.data.staleThresholdSeconds,
          includeAiSynthesis: parsed.data.includeAiSynthesis,
          forceRegenerate: parsed.data.forceRegenerate,
          uploadedDocsOnly: parsed.data.uploadedDocsOnly,
          generateWorkOrderDraft: parsed.data.generateWorkOrderDraft,
        });
        return res.status(200).json(result);
      } catch (err) {
        return sendError(res, err);
      }
    }
  );

  // ---------------------------------------------------------------------------
  // GET /api/system/overview — Unified Smart Command Center Aggregated State
  // ---------------------------------------------------------------------------
  router.get('/system/overview', requireFirebaseAuth, async (req: Request, res: Response) => {
    const user = req.firebaseUser!;

    try {
      const [
        userRole,
        rawEquipment,
        rawFaults,
        rawDiagnostics,
        rawRecommendations,
        rawWorkOrders,
        rawHistory,
        rawAgentRuns,
      ] = await Promise.all([
        resolveAuthorizedUserRole(user),
        queryOwnedCollection<Record<string, unknown>>(user.idToken, 'equipment', user.uid, 150),
        queryOwnedCollection<Record<string, unknown>>(user.idToken, 'faultEvents', user.uid, 150),
        queryOwnedCollection<Record<string, unknown>>(user.idToken, 'diagnosticReports', user.uid, 100),
        queryOwnedCollection<Record<string, unknown>>(user.idToken, 'maintenanceRecommendations', user.uid, 150),
        queryOwnedCollection<Record<string, unknown>>(user.idToken, 'workOrders', user.uid, 150),
        queryOwnedCollection<Record<string, unknown>>(user.idToken, 'maintenanceHistory', user.uid, 150),
        queryOwnedCollection<Record<string, unknown>>(user.idToken, 'agentRuns', user.uid, 100),
      ]);

      const faults = rawFaults.map((f) => normalizeStoredFaultEvent(f));
      const activeFaults = faults.filter(
        (f) => f.eventStatus !== 'RESOLVED' && f.eventStatus !== 'FALSE_POSITIVE'
      );
      const diagnostics = sortByIsoDesc(
        rawDiagnostics.map((d) => normalizeStoredDiagnosticReport(d)),
        (d) => d.createdAt || d.generatedAt
      );
      const recommendations = rawRecommendations.map((r) => normalizeStoredRecommendation(r));
      const workOrders = rawWorkOrders.map((w) => normalizeStoredWorkOrder(w));
      const history = rawHistory.map((h) => normalizeStoredMaintenanceHistory(h));
      const recentRuns = sortByIsoDesc(rawAgentRuns, (r) => String(r.createdAt || '')).slice(0, 15);

      const maintenanceOverview = computeMaintenanceOverview({
        recommendations,
        workOrders,
        maintenanceHistory: history,
      });

      const uidTag = crypto.createHash('sha256').update(user.uid).digest('hex').slice(0, 8);
      const demoEquipmentCount = rawEquipment.filter((eq) =>
        String(eq.id || eq.equipmentId || '').startsWith(`demo_${uidTag}_`)
      ).length;

      const ragDocs = ragStore.listDocuments({ ownerUid: user.uid, includeSamples: true });

      return res.json({
        generatedAt: new Date().toISOString(),
        currentUserRole: userRole,
        counts: {
          equipmentTotal: rawEquipment.length,
          demoEquipmentCount,
          realEquipmentCount: rawEquipment.length - demoEquipmentCount,
          activeFaultsCount: activeFaults.length,
          criticalFaultsCount: activeFaults.filter((f) => f.severity === 'CRITICAL').length,
          diagnosticsCount: diagnostics.length,
          pendingRecommendationsCount: maintenanceOverview.pendingRecommendationsCount,
          pendingApprovalsCount: maintenanceOverview.pendingApprovalsCount,
          activeWorkOrdersCount:
            maintenanceOverview.approvedWorkOrdersCount +
            maintenanceOverview.inProgressWorkOrdersCount,
          completedMaintenanceCount: maintenanceOverview.completedMaintenanceCount,
          ragDocumentsCount: ragDocs.length,
          recentAgentRunsCount: recentRuns.length,
        },
        maintenanceOverview,
        recentAgentRuns: recentRuns.map((r) => ({
          runId: String(r.runId || r.id),
          agentName: String(r.agentName || ''),
          equipmentId: String(r.equipmentId || ''),
          status: String(r.status || ''),
          outcomeCode: String(r.outcomeCode || ''),
          durationMs: typeof r.durationMs === 'number' ? r.durationMs : null,
          createdAt: String(r.createdAt || ''),
        })),
      });
    } catch (err) {
      return sendError(res, err);
    }
  });

  // ---------------------------------------------------------------------------
  // POST /api/demo/seed — Idempotently Seed Clearly Tagged SIMULATED Demo Data
  // ---------------------------------------------------------------------------
  router.post(
    '/demo/seed',
    requireFirebaseAuth,
    demoMutationLimiter,
    async (req: Request, res: Response) => {
      const user = req.firebaseUser!;

      try {
        const createdEquipmentIds: string[] = [];
        const existingEquipmentIds: string[] = [];
        let createdTelemetryCount = 0;

        for (const spec of DEMO_EQUIPMENT_SPECS) {
          const equipmentId = buildUserDemoEquipmentId(user.uid, spec.idSuffix);
          const existing = await getFirestoreDocument<Record<string, unknown>>(
            user.idToken,
            'equipment',
            equipmentId
          );

          if (!existing) {
            await createFirestoreDocument(
              user.idToken,
              'equipment',
              equipmentId,
              {
                equipmentId,
                ownerUid: user.uid,
                assetCode: spec.assetCode,
                name: spec.equipmentName,
                equipmentName: spec.equipmentName,
                category: mapEquipmentTypeToCategory(spec.equipmentType),
                equipmentType: spec.equipmentType,
                manufacturer: spec.manufacturer,
                model: spec.model,
                installationLocation: spec.installationLocation,
                nominalVoltageV: spec.nominalVoltageV,
                maxVoltageV: spec.maxVoltageV,
                ratedPowerKw: spec.ratedPowerKw,
                maxCurrentA: spec.maxCurrentA,
                operatingTempMinC: spec.operatingTempMinC,
                operatingTempMaxC: spec.operatingTempMaxC,
                operationalStatus: spec.operationalStatus,
                healthStatus: mapStatusToHealthStatus(spec.operationalStatus),
                statusReason: spec.statusReason,
                provenance: 'simulated',
                dataSource: 'SIMULATED',
              },
              ['createdAt', 'updatedAt']
            );
            createdEquipmentIds.push(equipmentId);
          } else {
            existingEquipmentIds.push(equipmentId);
          }

          // Seed clearly tagged SIMULATED telemetry records (fresh timestamps so monitoring treats them as fresh)
          const nowMs = Date.now();
          for (let i = 0; i < spec.telemetrySeries.length; i += 1) {
            const point = spec.telemetrySeries[i];
            const tsIso = new Date(nowMs - point.offsetMinutesAgo * 60_000).toISOString();

            const rawBody: Record<string, unknown> = {
              equipmentId,
              timestamp: tsIso,
              dataSource: 'SIMULATED',
              voltage: point.voltage,
              current: point.current,
              temperature: point.temperature,
              power: point.power,
              ...(point.stateOfCharge !== undefined ? { stateOfCharge: point.stateOfCharge } : {}),
              ...(point.cellDeltaMv !== undefined ? { cellDeltaMv: point.cellDeltaMv } : {}),
              ...(point.fanRpm !== undefined ? { fanRpm: point.fanRpm } : {}),
              notes: point.notes,
            };

            const outcome = validateAndNormalizeTelemetry({
              rawBody,
              ownerUid: user.uid,
              equipmentType: spec.equipmentType,
              equipmentSpecs: {
                nominalVoltageV: spec.nominalVoltageV,
                maxVoltageV: spec.maxVoltageV,
                ratedPowerKw: spec.ratedPowerKw,
                maxCurrentA: spec.maxCurrentA,
                operatingTempMinC: spec.operatingTempMinC,
                operatingTempMaxC: spec.operatingTempMaxC,
              },
            });
            if (!outcome.ok) continue;

            const n = outcome.normalized;
            const docPayload: Record<string, unknown> = {
              telemetryId: n.telemetryId,
              ...(n.eventId ? { eventId: n.eventId } : {}),
              ownerUid: user.uid,
              equipmentId: n.equipmentId,
              equipmentType: n.equipmentType,
              timestamp: n.timestamp,
              receivedAt: n.receivedAt,
              dataSource: n.dataSource,
              isSimulated: true,
              readings: n.readings,
              units: n.units,
              ...(n.originalUnits ? { originalUnits: n.originalUnits } : {}),
              ...(n.originalReadings ? { originalReadings: n.originalReadings } : {}),
              ...(n.unitConversions.length > 0 ? { unitConversions: n.unitConversions } : {}),
              validationStatus: n.validationStatus,
              ...(n.validationNotes.length > 0 ? { validationNotes: n.validationNotes } : {}),
              ...(n.notes ? { notes: n.notes } : {}),
              ...(n.voltage !== undefined ? { voltage: n.voltage } : {}),
              ...(n.current !== undefined ? { current: n.current } : {}),
              ...(n.temperature !== undefined ? { temperature: n.temperature } : {}),
              ...(n.power !== undefined ? { power: n.power } : {}),
              ...(n.stateOfCharge !== undefined ? { stateOfCharge: n.stateOfCharge } : {}),
              ...(n.cellDeltaMv !== undefined ? { cellDeltaMv: n.cellDeltaMv } : {}),
            };

            try {
              await createFirestoreDocument(
                user.idToken,
                'telemetry',
                n.telemetryId,
                docPayload,
                ['createdAt']
              );
              createdTelemetryCount += 1;
            } catch (telErr) {
              if (telErr instanceof FirestoreRestError && telErr.code === 'ALREADY_EXISTS') {
                // Idempotent seed: skip exact duplicate telemetry timestamp
                continue;
              }
              throw telErr;
            }
          }
        }

        const primaryDemoEquipmentId = buildUserDemoEquipmentId(user.uid, 'bess_01');

        return res.status(201).json({
          mode: 'SIMULATED_DEMO',
          provenance: 'SIMULATED',
          primaryDemoEquipmentId,
          createdEquipmentIds,
          existingEquipmentIds,
          createdTelemetryCount,
          notice:
            'Seeded clearly tagged [DEMO · SIMULATED] equipment and telemetry records. Real user records are untouched. Run the 5-Agent Pipeline on DEMO-BESS-01 to demonstrate full Monitoring -> Fault Detection -> Diagnostic -> Troubleshooting -> Maintenance Recommendation -> Pending Approval workflow.',
        });
      } catch (err) {
        return sendError(res, err);
      }
    }
  );

  // ---------------------------------------------------------------------------
  // POST /api/demo/reset — Safe Demo-Only Cleanup (NEVER touches real records)
  // ---------------------------------------------------------------------------
  router.post(
    '/demo/reset',
    requireFirebaseAuth,
    demoMutationLimiter,
    async (req: Request, res: Response) => {
      const user = req.firebaseUser!;
      const parsed = demoResetConfirmSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({
          error: {
            code: 'CONFIRMATION_REQUIRED',
            message: 'Demo reset requires explicit { confirmDemoReset: true } confirmation.',
          },
        });
      }

      try {
        const userRole = await resolveAuthorizedUserRole(user);
        const deletedCounts: Record<string, number> = {
          telemetry: 0,
          equipment: 0,
          faultEvents: 0,
          monitoringResults: 0,
          diagnosticReports: 0,
          troubleshootingGuides: 0,
          maintenanceRecommendations: 0,
          workOrders: 0,
          reports: 0,
          agentRuns: 0,
        };
        let skippedImmutableCount = 0;

        // 1. Always delete user-owned demo_* telemetry first (owner delete allowed by rules)
        const ownedTelemetry = await queryOwnedCollection<Record<string, unknown>>(
          user.idToken,
          'telemetry',
          user.uid,
          300
        );
        for (const doc of ownedTelemetry) {
          if (isDemoRecordForUser(user.uid, String(doc.equipmentId || ''), String(doc.id || ''))) {
            const removed = await deleteFirestoreDocument(user.idToken, 'telemetry', doc.id);
            if (removed) deletedCounts.telemetry += 1;
          }
        }

        // 2. For admin users, clean up demo_* derived agent records (never touches real user records or immutable maintenanceHistory/auditLogs)
        const adminCleanableCollections = [
          'troubleshootingGuides',
          'diagnosticReports',
          'maintenanceRecommendations',
          'workOrders',
          'faultEvents',
          'monitoringResults',
          'equipmentHealthAssessments',
          'predictiveInsights',
          'equipmentAnalyticsSnapshots',
          'reports',
          'agentRuns',
        ] as const;

        for (const col of adminCleanableCollections) {
          const docs = await queryOwnedCollection<Record<string, unknown>>(
            user.idToken,
            col,
            user.uid,
            250
          );
          for (const doc of docs) {
            if (!isDemoRecordForUser(user.uid, String(doc.equipmentId || doc.assetId || ''), doc.id)) {
              continue;
            }
            if (userRole === 'admin') {
              try {
                const removed = await deleteFirestoreDocument(user.idToken, col, doc.id);
                if (removed) deletedCounts[col] += 1;
              } catch {
                skippedImmutableCount += 1;
              }
            } else {
              skippedImmutableCount += 1;
            }
          }
        }

        // 3. Delete user-owned demo_* equipment records (owner delete allowed by rules)
        const ownedEquipment = await queryOwnedCollection<Record<string, unknown>>(
          user.idToken,
          'equipment',
          user.uid,
          150
        );
        for (const doc of ownedEquipment) {
          if (isDemoRecordForUser(user.uid, String(doc.equipmentId || doc.id || ''), doc.id)) {
            const removed = await deleteFirestoreDocument(user.idToken, 'equipment', doc.id);
            if (removed) deletedCounts.equipment += 1;
          }
        }

        return res.json({
          resetCompleted: true,
          userRole,
          deletedCounts,
          skippedImmutableCount,
          preservedCollections: ['maintenanceHistory', 'auditLogs', 'all non-demo user records'],
          notice:
            skippedImmutableCount > 0
              ? `Removed demo equipment and telemetry records. ${skippedImmutableCount} immutable agent/governance record(s) were preserved per Firestore security rules. Real user records were never modified.`
              : 'Removed all user-scoped demo records cleanly. Real user records, immutable maintenance history, and audit logs were never modified.',
        });
      } catch (err) {
        return sendError(res, err);
      }
    }
  );

  return router;
}
