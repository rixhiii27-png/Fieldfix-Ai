import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { requireFirebaseAuth } from '../middleware/firebaseAuth.ts';
import { createRateLimiter } from '../middleware/rateLimit.ts';
import { FirestoreRestError, queryOwnedCollection } from '../services/firestoreRest.ts';
import {
  assessAndPersistEquipmentIntelligence,
  getDigitalTwinStateForEquipment,
  getEquipmentIntelligenceBundle,
  type AnalyticsTimeWindow,
} from '../services/predictiveAnalyticsService.ts';
import { normalizeStoredFaultEvent } from '../services/faultDetectionAgent.ts';
import { buildEquipmentContextFromDoc } from '../services/monitoringAgent.ts';
import type { Phase2DataSource } from '../validation/phase2Schemas.ts';

const safeIdRegex = /^[a-zA-Z0-9_-]{1,128}$/;

const trendsQuerySchema = z
  .object({
    window: z.enum(['24h', '7d', '30d', 'custom']).optional().default('7d'),
    from: z.string().trim().max(64).optional(),
    to: z.string().trim().max(64).optional(),
    dataSource: z.enum(['SIMULATED', 'MANUAL_ENTRY', 'INGESTED_PAYLOAD']).optional(),
    excludeSimulated: z
      .enum(['true', 'false'])
      .optional()
      .transform((v) => v === 'true'),
    staleThresholdSeconds: z
      .string()
      .optional()
      .transform((v) => (v ? Number(v) : undefined))
      .refine((v) => v === undefined || (Number.isFinite(v) && v >= 60 && v <= 2_592_000), {
        message: 'staleThresholdSeconds must be between 60 and 2592000.',
      }),
  })
  .strict();

const assessBodySchema = z
  .object({
    window: z.enum(['24h', '7d', '30d', 'custom']).optional().default('7d'),
    from: z.string().trim().max(64).optional(),
    to: z.string().trim().max(64).optional(),
    excludeSimulated: z.boolean().optional().default(false),
    includeAiExplanation: z.boolean().optional().default(true),
  })
  .strict();

function sendError(res: Response, err: unknown) {
  if (err instanceof FirestoreRestError) {
    return res.status(err.status).json({
      error: { code: err.code, message: err.message },
    });
  }
  const typed = err as Error & { status?: number; code?: string };
  if (typeof typed?.status === 'number' && typed.status >= 400 && typed.status < 600) {
    return res.status(typed.status).json({
      error: { code: typed.code || 'REQUEST_ERROR', message: typed.message || 'Request failed.' },
    });
  }
  console.error('[Phase 9 API Error]', err);
  return res.status(500).json({
    error: {
      code: 'INTERNAL_SERVER_ERROR',
      message: 'An unexpected error occurred while processing the request.',
    },
  });
}

export function createPhase9Router(): Router {
  const router = Router();

  const analyticsAssessLimiter = createRateLimiter({
    windowMs: 60_000,
    maxRequests: 24,
    keyPrefix: 'phase9_assess',
    message: 'Predictive assessment rate limit reached. Please retry shortly.',
  });

  // ---------------------------------------------------------------------------
  // GET /api/analytics/overview — Fleet-level Equipment Intelligence summary
  // ---------------------------------------------------------------------------
  router.get('/analytics/overview', requireFirebaseAuth, async (req: Request, res: Response) => {
    const user = req.firebaseUser!;

    try {
      const [rawEquipment, rawTelemetry, rawFaults, rawAssessments, rawInsights] = await Promise.all([
        queryOwnedCollection<Record<string, unknown>>(user.idToken, 'equipment', user.uid, 150),
        queryOwnedCollection<Record<string, unknown>>(user.idToken, 'telemetry', user.uid, 400),
        queryOwnedCollection<Record<string, unknown>>(user.idToken, 'faultEvents', user.uid, 200),
        queryOwnedCollection<Record<string, unknown>>(
          user.idToken,
          'equipmentHealthAssessments',
          user.uid,
          100
        ),
        queryOwnedCollection<Record<string, unknown>>(user.idToken, 'predictiveInsights', user.uid, 100),
      ]);

      const faults = rawFaults.map((f) => normalizeStoredFaultEvent(f));
      const activeFaults = faults.filter(
        (f) => f.eventStatus !== 'RESOLVED' && f.eventStatus !== 'FALSE_POSITIVE'
      );

      const telemetryByEquipment = new Map<string, number>();
      const latestTsByEquipment = new Map<string, number>();
      let simulatedReadingsCount = 0;
      let realOrManualReadingsCount = 0;

      for (const tel of rawTelemetry) {
        const eqId = String(tel.equipmentId || '');
        if (!eqId) continue;
        telemetryByEquipment.set(eqId, (telemetryByEquipment.get(eqId) || 0) + 1);
        const tsMs = Date.parse(String(tel.timestamp || tel.createdAt || ''));
        if (Number.isFinite(tsMs)) {
          const prev = latestTsByEquipment.get(eqId) || 0;
          if (tsMs > prev) latestTsByEquipment.set(eqId, tsMs);
        }
        if (tel.dataSource === 'SIMULATED' || tel.isSimulated === true) {
          simulatedReadingsCount += 1;
        } else {
          realOrManualReadingsCount += 1;
        }
      }

      const nowMs = Date.now();
      const staleThresholdMs = 300_000;
      let equipmentWithFreshTelemetry = 0;
      let equipmentWithStaleTelemetry = 0;
      let equipmentWithoutTelemetry = 0;

      const byCategory: Record<string, number> = {
        'Solar PV': 0,
        Inverter: 0,
        'LFP Battery': 0,
        'Battery Management System': 0,
      };

      for (const eqDoc of rawEquipment) {
        const ctx = buildEquipmentContextFromDoc(eqDoc);
        byCategory[ctx.equipmentType] = (byCategory[ctx.equipmentType] || 0) + 1;
        const latestMs = latestTsByEquipment.get(ctx.equipmentId);
        if (!latestMs) {
          equipmentWithoutTelemetry += 1;
        } else if (nowMs - latestMs > staleThresholdMs) {
          equipmentWithStaleTelemetry += 1;
        } else {
          equipmentWithFreshTelemetry += 1;
        }
      }

      const latestInsightByEq = new Map<string, Record<string, unknown>>();
      const sortedInsights = [...rawInsights].sort(
        (a, b) =>
          (Date.parse(String(b.generatedAt || b.createdAt || '')) || 0) -
          (Date.parse(String(a.generatedAt || a.createdAt || '')) || 0)
      );
      for (const ins of sortedInsights) {
        const eqId = String(ins.equipmentId || '');
        if (eqId && !latestInsightByEq.has(eqId)) latestInsightByEq.set(eqId, ins);
      }

      const attentionPredictiveCount = Array.from(latestInsightByEq.values()).filter((i) =>
        ['TREND_REQUIRES_REVIEW', 'RECURRING_FAULT_PATTERN', 'MAINTENANCE_ASSESSMENT_RECOMMENDED'].includes(
          String(i.outcome || '')
        )
      ).length;

      return res.json({
        generatedAt: new Date().toISOString(),
        equipmentTotal: rawEquipment.length,
        byCategory,
        telemetryCoverage: {
          totalReadings: rawTelemetry.length,
          simulatedReadingsCount,
          realOrManualReadingsCount,
          equipmentWithFreshTelemetry,
          equipmentWithStaleTelemetry,
          equipmentWithoutTelemetry,
        },
        faultSummary: {
          totalFaults: faults.length,
          activeFaultsCount: activeFaults.length,
          criticalFaultsCount: activeFaults.filter((f) => f.severity === 'CRITICAL').length,
        },
        persistedAssessmentsCount: rawAssessments.length,
        persistedInsightsCount: rawInsights.length,
        attentionPredictiveCount,
      });
    } catch (err) {
      return sendError(res, err);
    }
  });

  // ---------------------------------------------------------------------------
  // GET /api/analytics/predictive-insights — List persisted PredictiveInsights
  // ---------------------------------------------------------------------------
  router.get(
    '/analytics/predictive-insights',
    requireFirebaseAuth,
    async (req: Request, res: Response) => {
      const user = req.firebaseUser!;
      const equipmentIdFilter =
        typeof req.query.equipmentId === 'string' && req.query.equipmentId.trim()
          ? req.query.equipmentId.trim()
          : undefined;

      if (equipmentIdFilter && !safeIdRegex.test(equipmentIdFilter)) {
        return res.status(400).json({
          error: { code: 'INVALID_EQUIPMENT_ID', message: 'Invalid equipmentId query parameter.' },
        });
      }

      try {
        const raw = await queryOwnedCollection<Record<string, unknown>>(
          user.idToken,
          'predictiveInsights',
          user.uid,
          150
        );
        const filtered = raw
          .filter((item) => (equipmentIdFilter ? item.equipmentId === equipmentIdFilter : true))
          .sort(
            (a, b) =>
              (Date.parse(String(b.generatedAt || b.createdAt || '')) || 0) -
              (Date.parse(String(a.generatedAt || a.createdAt || '')) || 0)
          );

        return res.json({
          insights: filtered,
          total: filtered.length,
        });
      } catch (err) {
        return sendError(res, err);
      }
    }
  );

  // ---------------------------------------------------------------------------
  // GET /api/analytics/equipment/:equipmentId — Full Equipment Intelligence
  // ---------------------------------------------------------------------------
  router.get(
    '/analytics/equipment/:equipmentId',
    requireFirebaseAuth,
    async (req: Request, res: Response) => {
      const user = req.firebaseUser!;
      const equipmentId = req.params.equipmentId;
      if (!safeIdRegex.test(equipmentId)) {
        return res.status(400).json({
          error: { code: 'INVALID_EQUIPMENT_ID', message: 'Invalid equipmentId parameter.' },
        });
      }

      const parsedQuery = trendsQuerySchema.safeParse(req.query);
      if (!parsedQuery.success) {
        return res.status(400).json({
          error: {
            code: 'VALIDATION_ERROR',
            message: parsedQuery.error.issues[0]?.message || 'Invalid analytics query parameters.',
          },
        });
      }

      try {
        const bundle = await getEquipmentIntelligenceBundle({
          idToken: user.idToken,
          ownerUid: user.uid,
          equipmentId,
          window: parsedQuery.data.window as AnalyticsTimeWindow,
          from: parsedQuery.data.from,
          to: parsedQuery.data.to,
          dataSourceFilter: parsedQuery.data.dataSource as Phase2DataSource | undefined,
          excludeSimulated: parsedQuery.data.excludeSimulated,
          staleThresholdSeconds: parsedQuery.data.staleThresholdSeconds,
        });
        if (!bundle) {
          return res.status(404).json({
            error: {
              code: 'EQUIPMENT_NOT_FOUND',
              message: `Equipment '${equipmentId}' was not found.`,
            },
          });
        }
        return res.json(bundle);
      } catch (err) {
        return sendError(res, err);
      }
    }
  );

  // ---------------------------------------------------------------------------
  // GET /api/analytics/equipment/:equipmentId/trends — Time-Series & Stats
  // ---------------------------------------------------------------------------
  router.get(
    '/analytics/equipment/:equipmentId/trends',
    requireFirebaseAuth,
    async (req: Request, res: Response) => {
      const user = req.firebaseUser!;
      const equipmentId = req.params.equipmentId;
      if (!safeIdRegex.test(equipmentId)) {
        return res.status(400).json({
          error: { code: 'INVALID_EQUIPMENT_ID', message: 'Invalid equipmentId parameter.' },
        });
      }

      const parsedQuery = trendsQuerySchema.safeParse(req.query);
      if (!parsedQuery.success) {
        return res.status(400).json({
          error: {
            code: 'VALIDATION_ERROR',
            message: parsedQuery.error.issues[0]?.message || 'Invalid trend query parameters.',
          },
        });
      }

      try {
        const bundle = await getEquipmentIntelligenceBundle({
          idToken: user.idToken,
          ownerUid: user.uid,
          equipmentId,
          window: parsedQuery.data.window as AnalyticsTimeWindow,
          from: parsedQuery.data.from,
          to: parsedQuery.data.to,
          dataSourceFilter: parsedQuery.data.dataSource as Phase2DataSource | undefined,
          excludeSimulated: parsedQuery.data.excludeSimulated,
          staleThresholdSeconds: parsedQuery.data.staleThresholdSeconds,
        });
        if (!bundle) {
          return res.status(404).json({
            error: {
              code: 'EQUIPMENT_NOT_FOUND',
              message: `Equipment '${equipmentId}' was not found.`,
            },
          });
        }
        return res.json(bundle.analytics);
      } catch (err) {
        return sendError(res, err);
      }
    }
  );

  // ---------------------------------------------------------------------------
  // POST /api/analytics/equipment/:equipmentId/assess — Persist Assessment
  // ---------------------------------------------------------------------------
  router.post(
    '/analytics/equipment/:equipmentId/assess',
    requireFirebaseAuth,
    analyticsAssessLimiter,
    async (req: Request, res: Response) => {
      const user = req.firebaseUser!;
      const equipmentId = req.params.equipmentId;
      if (!safeIdRegex.test(equipmentId)) {
        return res.status(400).json({
          error: { code: 'INVALID_EQUIPMENT_ID', message: 'Invalid equipmentId parameter.' },
        });
      }

      const parsedBody = assessBodySchema.safeParse(req.body || {});
      if (!parsedBody.success) {
        return res.status(400).json({
          error: {
            code: 'VALIDATION_ERROR',
            message: parsedBody.error.issues[0]?.message || 'Invalid assessment request body.',
          },
        });
      }

      try {
        const bundle = await assessAndPersistEquipmentIntelligence({
          idToken: user.idToken,
          ownerUid: user.uid,
          equipmentId,
          window: parsedBody.data.window as AnalyticsTimeWindow,
          from: parsedBody.data.from,
          to: parsedBody.data.to,
          excludeSimulated: parsedBody.data.excludeSimulated,
          includeAiExplanation: parsedBody.data.includeAiExplanation,
        });
        if (!bundle) {
          return res.status(404).json({
            error: {
              code: 'EQUIPMENT_NOT_FOUND',
              message: `Equipment '${equipmentId}' was not found.`,
            },
          });
        }
        return res.status(201).json({
          persisted: true,
          assessmentId: bundle.healthAssessment.assessmentId,
          insightId: bundle.predictiveInsight.insightId,
          snapshotId: bundle.analytics.snapshotId,
          ...bundle,
        });
      } catch (err) {
        return sendError(res, err);
      }
    }
  );

  // ---------------------------------------------------------------------------
  // GET /api/digital-twin/:equipmentId — Synchronized 3D Digital Twin State
  // ---------------------------------------------------------------------------
  router.get(
    '/digital-twin/:equipmentId',
    requireFirebaseAuth,
    async (req: Request, res: Response) => {
      const user = req.firebaseUser!;
      const equipmentId = req.params.equipmentId;
      if (!safeIdRegex.test(equipmentId)) {
        return res.status(400).json({
          error: { code: 'INVALID_EQUIPMENT_ID', message: 'Invalid equipmentId parameter.' },
        });
      }

      const excludeSimulated = req.query.excludeSimulated === 'true';
      const staleThresholdRaw = req.query.staleThresholdSeconds
        ? Number(req.query.staleThresholdSeconds)
        : undefined;
      if (
        staleThresholdRaw !== undefined &&
        (!Number.isFinite(staleThresholdRaw) || staleThresholdRaw < 60 || staleThresholdRaw > 2_592_000)
      ) {
        return res.status(400).json({
          error: {
            code: 'VALIDATION_ERROR',
            message: 'staleThresholdSeconds must be between 60 and 2592000.',
          },
        });
      }

      try {
        const twinState = await getDigitalTwinStateForEquipment({
          idToken: user.idToken,
          ownerUid: user.uid,
          equipmentId,
          excludeSimulated,
          staleThresholdSeconds: staleThresholdRaw,
        });
        if (!twinState) {
          return res.status(404).json({
            error: {
              code: 'EQUIPMENT_NOT_FOUND',
              message: `Equipment '${equipmentId}' was not found.`,
            },
          });
        }
        return res.json(twinState);
      } catch (err) {
        return sendError(res, err);
      }
    }
  );

  return router;
}
