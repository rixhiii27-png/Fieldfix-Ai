import { Router, type Request, type Response } from 'express';
import { requireFirebaseAuth } from '../middleware/firebaseAuth.ts';
import { createRateLimiter } from '../middleware/rateLimit.ts';
import {
  FirestoreRestError,
  getFirestoreDocument,
  queryOwnedCollection,
  updateFirestoreDocument,
} from '../services/firestoreRest.ts';
import {
  mapEventStatusToLegacyStatus,
  mapLegacyStatusToEventStatus,
  normalizeSeverityUppercase,
  normalizeStoredFaultEvent,
  runFaultDetectionHandoff,
} from '../services/faultDetectionAgent.ts';
import { runMonitoringAgentForEquipment } from '../services/monitoringAgent.ts';
import { mapProvenanceToDataSource, paginationQuerySchema } from '../validation/phase2Schemas.ts';
import {
  faultEventQuerySchema,
  runFaultDetectionSchema,
  runMonitoringSchema,
  updateFaultEventStatusSchema,
} from '../validation/phase4Schemas.ts';

const safeIdRegex = /^[a-zA-Z0-9_-]{1,128}$/;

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
  console.error('[Phase 4 API Error]', err);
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

export function createPhase4Router(): Router {
  const router = Router();

  const monitoringRunLimiter = createRateLimiter({
    windowMs: 60_000,
    maxRequests: 30,
    keyPrefix: 'agent_mon_run',
    message: 'Monitoring Agent rate limit reached (30 runs/min per user). Please retry shortly.',
  });

  const faultDetectionRunLimiter = createRateLimiter({
    windowMs: 60_000,
    maxRequests: 20,
    keyPrefix: 'agent_flt_run',
    message: 'Fault Detection Agent rate limit reached (20 runs/min per user). Please retry shortly.',
  });

  const faultStatusLimiter = createRateLimiter({
    windowMs: 60_000,
    maxRequests: 40,
    keyPrefix: 'flt_status_patch',
    message: 'Too many fault status updates in the last minute. Please retry shortly.',
  });

  // ---------------------------------------------------------------------------
  // POST /api/agents/monitoring/run — Execute Monitoring Agent for an equipment
  // ---------------------------------------------------------------------------
  router.post(
    '/agents/monitoring/run',
    requireFirebaseAuth,
    monitoringRunLimiter,
    async (req: Request, res: Response) => {
      const user = req.firebaseUser!;
      const parsed = runMonitoringSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({
          error: {
            code: 'VALIDATION_ERROR',
            message: 'Invalid Monitoring Agent run payload.',
            details: parsed.error.issues,
          },
        });
      }

      try {
        const outcome = await runMonitoringAgentForEquipment({
          idToken: user.idToken,
          ownerUid: user.uid,
          equipmentId: parsed.data.equipmentId,
          excludeSimulated: parsed.data.excludeSimulated,
          staleThresholdSeconds: parsed.data.staleThresholdSeconds,
          persist: true,
        });

        if (!outcome) {
          return res.status(404).json({
            error: {
              code: 'EQUIPMENT_NOT_FOUND',
              message: `Equipment '${parsed.data.equipmentId}' was not found.`,
            },
          });
        }

        return res.status(201).json({
          runId: outcome.runId,
          agentName: 'Monitoring Agent',
          monitoringResult: outcome.monitoringResult,
        });
      } catch (err) {
        return sendError(res, err);
      }
    }
  );

  // ---------------------------------------------------------------------------
  // GET /api/agents/monitoring/:equipmentId — Retrieve latest & historical monitoring results
  // ---------------------------------------------------------------------------
  router.get(
    '/agents/monitoring/:equipmentId',
    requireFirebaseAuth,
    async (req: Request, res: Response) => {
      const user = req.firebaseUser!;
      const equipmentId = String(req.params.equipmentId || '');
      if (!safeIdRegex.test(equipmentId)) {
        return res.status(400).json({
          error: {
            code: 'INVALID_ID',
            message: 'Equipment ID format is invalid.',
          },
        });
      }

      const pageParsed = paginationQuerySchema.safeParse(req.query);
      if (!pageParsed.success) {
        return res.status(400).json({
          error: {
            code: 'VALIDATION_ERROR',
            message: 'Invalid pagination parameters.',
            details: pageParsed.error.issues,
          },
        });
      }

      try {
        const equipmentDoc = await getFirestoreDocument<Record<string, unknown>>(
          user.idToken,
          'equipment',
          equipmentId
        );
        if (!equipmentDoc) {
          return res.status(404).json({
            error: {
              code: 'EQUIPMENT_NOT_FOUND',
              message: 'Equipment record not found.',
            },
          });
        }
        if (equipmentDoc.ownerUid !== user.uid) {
          return res.status(403).json({
            error: {
              code: 'FORBIDDEN',
              message: 'You do not have permission to view monitoring results for this equipment.',
            },
          });
        }

        const rawResults = await queryOwnedCollection<Record<string, unknown>>(
          user.idToken,
          'monitoringResults',
          user.uid,
          200
        );

        const filtered = sortByIsoDesc(
          rawResults.filter((r) => r.equipmentId === equipmentId),
          (r) => String(r.monitoringTimestamp || r.createdAt || '')
        );

        const { limit, offset } = pageParsed.data;
        const paged = filtered.slice(offset, offset + limit);

        return res.json({
          equipmentId,
          latestMonitoring: filtered[0] || null,
          history: paged,
          pagination: {
            limit,
            offset,
            total: filtered.length,
            hasMore: offset + paged.length < filtered.length,
          },
        });
      } catch (err) {
        return sendError(res, err);
      }
    }
  );

  // ---------------------------------------------------------------------------
  // POST /api/agents/fault-detection/run — Genuine Monitoring -> Fault Detection handoff
  // ---------------------------------------------------------------------------
  router.post(
    '/agents/fault-detection/run',
    requireFirebaseAuth,
    faultDetectionRunLimiter,
    async (req: Request, res: Response) => {
      const user = req.firebaseUser!;
      const parsed = runFaultDetectionSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({
          error: {
            code: 'VALIDATION_ERROR',
            message: 'Invalid Fault Detection Agent run payload.',
            details: parsed.error.issues,
          },
        });
      }

      try {
        const result = await runFaultDetectionHandoff({
          idToken: user.idToken,
          ownerUid: user.uid,
          equipmentId: parsed.data.equipmentId,
          excludeSimulated: parsed.data.excludeSimulated,
          staleThresholdSeconds: parsed.data.staleThresholdSeconds,
          includeAiInterpretation: parsed.data.includeAiInterpretation,
        });

        if (!result) {
          return res.status(404).json({
            error: {
              code: 'EQUIPMENT_NOT_FOUND',
              message: `Equipment '${parsed.data.equipmentId}' was not found.`,
            },
          });
        }

        return res.status(200).json({
          runId: result.runId,
          agentPipeline: ['Monitoring Agent', 'Fault Detection Agent'],
          outcomeCode: result.outcomeCode,
          summary: result.summary,
          monitoringResult: result.monitoringResult,
          faultEvents: result.faultEvents,
          createdCount: result.createdCount,
          updatedCount: result.updatedCount,
          deduplicatedCount: result.deduplicatedCount,
          usedAiInterpretation: result.usedAiInterpretation,
          ...(result.aiNotice ? { aiNotice: result.aiNotice } : {}),
          limitations: result.limitations,
        });
      } catch (err) {
        return sendError(res, err);
      }
    }
  );

  // ---------------------------------------------------------------------------
  // GET /api/fault-events — Retrieve stored fault events with filtering & pagination
  // ---------------------------------------------------------------------------
  router.get('/fault-events', requireFirebaseAuth, async (req: Request, res: Response) => {
    const user = req.firebaseUser!;
    const qParsed = faultEventQuerySchema.safeParse(req.query);
    if (!qParsed.success) {
      return res.status(400).json({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Invalid fault-events query parameters.',
          details: qParsed.error.issues,
        },
      });
    }

    const q = qParsed.data;

    try {
      const faultDocs = await queryOwnedCollection<Record<string, unknown>>(
        user.idToken,
        'faultEvents',
        user.uid,
        200
      );

      let normalized = faultDocs.map((doc) => ({
        ...normalizeStoredFaultEvent(doc),
        // Preserve legacy display fields for existing Phase 2 UI widgets
        description: String(doc.observation || doc.description || ''),
        evidence: Array.isArray(doc.supportingEvidence)
          ? doc.supportingEvidence.join(' · ')
          : String(doc.evidence || ''),
        sourceCollection: 'faultEvents',
      }));

      // Optionally include legacy Phase 1/2 anomalies collection when requested
      if (q.includeLegacyAnomalies) {
        const anomalyDocs = await queryOwnedCollection<Record<string, unknown>>(
          user.idToken,
          'anomalies',
          user.uid,
          100
        );
        const mappedAnoms = anomalyDocs.map((a) => {
          const evStatus = mapLegacyStatusToEventStatus(String(a.status || 'open'));
          const dataSource = mapProvenanceToDataSource(
            typeof a.provenance === 'string' ? a.provenance : undefined
          );
          const evidenceText =
            [
              a.observedValue ? `Observed: ${a.observedValue}` : '',
              a.thresholdValue ? `Limit: ${a.thresholdValue}` : '',
            ]
              .filter(Boolean)
              .join(' · ') || 'Deterministic monitoring rule';
          return {
            faultId: String(a.id),
            dedupeKey: '',
            ownerUid: String(a.ownerUid || user.uid),
            equipmentId: String(a.assetId || ''),
            equipmentName: String(a.assetCode || a.assetId || ''),
            equipmentType: 'Battery Management System' as const,
            monitoringId: '',
            detectedAt: String(a.createdAt || ''),
            lastObservedAt: String(a.updatedAt || a.createdAt || ''),
            observationCount: 1,
            faultCategory: String(a.ruleTriggered || 'Equipment Anomaly'),
            severity: normalizeSeverityUppercase(String(a.severity || 'MEDIUM')),
            eventStatus: evStatus,
            status: mapEventStatusToLegacyStatus(evStatus),
            observation: String(a.summary || ''),
            description: String(a.summary || ''),
            supportingEvidence: [evidenceText],
            evidence: evidenceText,
            affectedMeasurements: [],
            detectionMethod: 'RULE_BASED' as const,
            limitations: ['Legacy simulated anomaly log record.'],
            safetyGuidance:
              'Keep clear of energized solar/battery enclosures and escalate to qualified personnel.',
            dataSource,
            isSimulated: dataSource === 'SIMULATED',
            detectionSource: 'Legacy Anomaly Rule',
            createdAt: String(a.createdAt || ''),
            updatedAt: String(a.updatedAt || a.createdAt || ''),
            sourceCollection: 'anomalies',
          };
        });
        normalized = [...normalized, ...mappedAnoms];
      }

      if (q.equipmentId) {
        normalized = normalized.filter((item) => item.equipmentId === q.equipmentId);
      }
      if (q.severity) {
        const targetSev = q.severity.toUpperCase();
        normalized = normalized.filter((item) => item.severity.toUpperCase() === targetSev);
      }
      if (q.eventStatus) {
        normalized = normalized.filter((item) => item.eventStatus === q.eventStatus);
      } else if (q.status) {
        const targetStatus = q.status.toUpperCase();
        normalized = normalized.filter(
          (item) =>
            item.eventStatus.toUpperCase() === targetStatus ||
            item.status.toUpperCase() === targetStatus
        );
      }
      if (q.dataSource) {
        normalized = normalized.filter((item) => item.dataSource === q.dataSource);
      }
      if (q.excludeSimulated) {
        normalized = normalized.filter((item) => !item.isSimulated);
      }

      normalized = sortByIsoDesc(
        normalized,
        (item) => item.lastObservedAt || item.detectedAt || item.createdAt
      );

      const total = normalized.length;
      const paged = normalized.slice(q.offset, q.offset + q.limit);

      return res.json({
        faultEvents: paged,
        pagination: {
          limit: q.limit,
          offset: q.offset,
          total,
          hasMore: q.offset + paged.length < total,
        },
      });
    } catch (err) {
      return sendError(res, err);
    }
  });

  // ---------------------------------------------------------------------------
  // GET /api/fault-events/:faultId — Retrieve single authorized fault event
  // ---------------------------------------------------------------------------
  router.get('/fault-events/:faultId', requireFirebaseAuth, async (req: Request, res: Response) => {
    const user = req.firebaseUser!;
    const faultId = String(req.params.faultId || '');
    if (!safeIdRegex.test(faultId)) {
      return res.status(400).json({
        error: {
          code: 'INVALID_ID',
          message: 'Fault event ID format is invalid.',
        },
      });
    }

    try {
      const doc = await getFirestoreDocument<Record<string, unknown>>(
        user.idToken,
        'faultEvents',
        faultId
      );
      if (!doc) {
        return res.status(404).json({
          error: {
            code: 'FAULT_EVENT_NOT_FOUND',
            message: `Fault event '${faultId}' was not found.`,
          },
        });
      }
      if (doc.ownerUid !== user.uid) {
        return res.status(403).json({
          error: {
            code: 'FORBIDDEN',
            message: 'You do not have permission to access this fault event.',
          },
        });
      }

      return res.json({
        faultEvent: normalizeStoredFaultEvent(doc),
      });
    } catch (err) {
      return sendError(res, err);
    }
  });

  // ---------------------------------------------------------------------------
  // PATCH /api/fault-events/:faultId/status — Update fault event workflow status
  // ---------------------------------------------------------------------------
  router.patch(
    '/fault-events/:faultId/status',
    requireFirebaseAuth,
    faultStatusLimiter,
    async (req: Request, res: Response) => {
      const user = req.firebaseUser!;
      const faultId = String(req.params.faultId || '');
      if (!safeIdRegex.test(faultId)) {
        return res.status(400).json({
          error: {
            code: 'INVALID_ID',
            message: 'Fault event ID format is invalid.',
          },
        });
      }

      const parsed = updateFaultEventStatusSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({
          error: {
            code: 'VALIDATION_ERROR',
            message:
              parsed.error.issues[0]?.message || 'Invalid fault event status transition payload.',
            details: parsed.error.issues,
          },
        });
      }

      try {
        const existing = await getFirestoreDocument<Record<string, unknown>>(
          user.idToken,
          'faultEvents',
          faultId
        );
        if (!existing) {
          return res.status(404).json({
            error: {
              code: 'FAULT_EVENT_NOT_FOUND',
              message: `Fault event '${faultId}' was not found.`,
            },
          });
        }
        if (existing.ownerUid !== user.uid) {
          return res.status(403).json({
            error: {
              code: 'FORBIDDEN',
              message: 'You do not have permission to update this fault event.',
            },
          });
        }

        const currentStatus = mapLegacyStatusToEventStatus(
          typeof existing.eventStatus === 'string'
            ? existing.eventStatus
            : String(existing.status || '')
        );
        if (currentStatus === 'RESOLVED' || currentStatus === 'FALSE_POSITIVE') {
          return res.status(409).json({
            error: {
              code: 'TERMINAL_STATE_LOCKED',
              message: `Fault event '${faultId}' is already in terminal status '${currentStatus}' and cannot be modified.`,
            },
          });
        }

        const nextEventStatus = parsed.data.eventStatus;
        const updatePayload: Record<string, unknown> = {
          eventStatus: nextEventStatus,
          status: mapEventStatusToLegacyStatus(nextEventStatus),
          ...(parsed.data.statusReason ? { statusReason: parsed.data.statusReason } : {}),
          ...(parsed.data.resolutionEvidence
            ? { resolutionEvidence: parsed.data.resolutionEvidence }
            : {}),
        };

        const updated = await updateFirestoreDocument<Record<string, unknown>>(
          user.idToken,
          'faultEvents',
          faultId,
          updatePayload,
          ['updatedAt']
        );

        return res.json({
          faultEvent: normalizeStoredFaultEvent(updated),
        });
      } catch (err) {
        return sendError(res, err);
      }
    }
  );

  return router;
}
