import { Router, type Request, type Response } from 'express';
import { requireFirebaseAuth } from '../middleware/firebaseAuth.ts';
import { createRateLimiter } from '../middleware/rateLimit.ts';
import {
  FirestoreRestError,
  getFirestoreDocument,
  queryOwnedCollection,
} from '../services/firestoreRest.ts';
import {
  normalizeStoredDiagnosticReport,
  runDiagnosticAgentForFaultEvent,
} from '../services/diagnosticAgent.ts';
import {
  normalizeStoredTroubleshootingGuide,
  runTroubleshootingAgentForDiagnostic,
} from '../services/troubleshootingAgent.ts';
import {
  phase5PaginationSchema,
  runDiagnosticSchema,
  runTroubleshootingSchema,
} from '../validation/phase5Schemas.ts';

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
  console.error('[Phase 5 API Error]', err);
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

export function createPhase5Router(): Router {
  const router = Router();

  const diagnosticRunLimiter = createRateLimiter({
    windowMs: 60_000,
    maxRequests: 20,
    keyPrefix: 'agent_diag_run',
    message: 'Diagnostic Agent rate limit reached (20 runs/min per user). Please retry shortly.',
  });

  const troubleshootingRunLimiter = createRateLimiter({
    windowMs: 60_000,
    maxRequests: 20,
    keyPrefix: 'agent_trb_run',
    message: 'Troubleshooting Agent rate limit reached (20 runs/min per user). Please retry shortly.',
  });

  // ---------------------------------------------------------------------------
  // POST /api/agents/diagnostic/run — Run Diagnostic Agent on a stored Fault Event
  // ---------------------------------------------------------------------------
  router.post(
    '/agents/diagnostic/run',
    requireFirebaseAuth,
    diagnosticRunLimiter,
    async (req: Request, res: Response) => {
      const user = req.firebaseUser!;
      const parsed = runDiagnosticSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({
          error: {
            code: 'VALIDATION_ERROR',
            message: parsed.error.issues[0]?.message || 'Invalid Diagnostic Agent request payload.',
            details: parsed.error.issues,
          },
        });
      }

      try {
        const outcome = await runDiagnosticAgentForFaultEvent({
          idToken: user.idToken,
          ownerUid: user.uid,
          faultEventId: parsed.data.faultEventId,
          includeAiSynthesis: parsed.data.includeAiSynthesis,
          forceRegenerate: parsed.data.forceRegenerate,
          uploadedDocsOnly: parsed.data.uploadedDocsOnly,
        });

        return res.status(outcome.deduplicated ? 200 : 201).json({
          runId: outcome.runId,
          agentName: 'Diagnostic Agent',
          deduplicated: outcome.deduplicated,
          durationMs: outcome.durationMs,
          diagnosticReport: outcome.diagnosticReport,
        });
      } catch (err) {
        return sendError(res, err);
      }
    }
  );

  // ---------------------------------------------------------------------------
  // GET /api/diagnostics/:diagnosticId — Retrieve a single Diagnostic Report
  // ---------------------------------------------------------------------------
  router.get('/diagnostics/:diagnosticId', requireFirebaseAuth, async (req: Request, res: Response) => {
    const user = req.firebaseUser!;
    const diagnosticId = String(req.params.diagnosticId || '');
    if (!safeIdRegex.test(diagnosticId)) {
      return res.status(400).json({
        error: {
          code: 'INVALID_ID',
          message: 'Diagnostic report ID format is invalid.',
        },
      });
    }

    try {
      const doc = await getFirestoreDocument<Record<string, unknown>>(
        user.idToken,
        'diagnosticReports',
        diagnosticId
      );
      if (!doc) {
        return res.status(404).json({
          error: {
            code: 'DIAGNOSTIC_REPORT_NOT_FOUND',
            message: `Diagnostic report '${diagnosticId}' was not found.`,
          },
        });
      }
      if (doc.ownerUid !== user.uid) {
        return res.status(403).json({
          error: {
            code: 'FORBIDDEN',
            message: 'You do not have permission to access this diagnostic report.',
          },
        });
      }

      return res.json({
        diagnosticReport: normalizeStoredDiagnosticReport(doc),
      });
    } catch (err) {
      return sendError(res, err);
    }
  });

  // ---------------------------------------------------------------------------
  // GET /api/equipment/:equipmentId/diagnostics — List Diagnostic Reports for an equipment
  // ---------------------------------------------------------------------------
  router.get(
    '/equipment/:equipmentId/diagnostics',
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

      const pageParsed = phase5PaginationSchema.safeParse(req.query);
      if (!pageParsed.success) {
        return res.status(400).json({
          error: {
            code: 'VALIDATION_ERROR',
            message: 'Invalid pagination query parameters.',
            details: pageParsed.error.issues,
          },
        });
      }

      try {
        const eq = await getFirestoreDocument<Record<string, unknown>>(
          user.idToken,
          'equipment',
          equipmentId
        );
        if (!eq) {
          return res.status(404).json({
            error: {
              code: 'EQUIPMENT_NOT_FOUND',
              message: `Equipment '${equipmentId}' was not found.`,
            },
          });
        }
        if (eq.ownerUid !== user.uid) {
          return res.status(403).json({
            error: {
              code: 'FORBIDDEN',
              message: 'You do not have permission to view diagnostic reports for this equipment.',
            },
          });
        }

        const rawReports = await queryOwnedCollection<Record<string, unknown>>(
          user.idToken,
          'diagnosticReports',
          user.uid,
          200
        );

        const filtered = sortByIsoDesc(
          rawReports
            .filter((r) => r.equipmentId === equipmentId)
            .map((r) => normalizeStoredDiagnosticReport(r)),
          (r) => r.createdAt || r.generatedAt
        );

        const { limit, offset } = pageParsed.data;
        const paged = filtered.slice(offset, offset + limit);

        return res.json({
          equipmentId,
          diagnosticReports: paged,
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
  // GET /api/fault-events/:faultId/diagnostic — Retrieve latest Diagnostic Report for a fault event
  // ---------------------------------------------------------------------------
  router.get(
    '/fault-events/:faultId/diagnostic',
    requireFirebaseAuth,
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

      try {
        const faultDoc = await getFirestoreDocument<Record<string, unknown>>(
          user.idToken,
          'faultEvents',
          faultId
        );
        if (!faultDoc) {
          return res.status(404).json({
            error: {
              code: 'FAULT_EVENT_NOT_FOUND',
              message: `Fault event '${faultId}' was not found.`,
            },
          });
        }
        if (faultDoc.ownerUid !== user.uid) {
          return res.status(403).json({
            error: {
              code: 'FORBIDDEN',
              message: 'You do not have permission to view diagnostics for this fault event.',
            },
          });
        }

        const rawReports = await queryOwnedCollection<Record<string, unknown>>(
          user.idToken,
          'diagnosticReports',
          user.uid,
          200
        );

        const matched = sortByIsoDesc(
          rawReports
            .filter((r) => r.faultEventId === faultId || r.faultId === faultId)
            .map((r) => normalizeStoredDiagnosticReport(r)),
          (r) => r.createdAt || r.generatedAt
        );

        return res.json({
          faultEventId: faultId,
          diagnosticReport: matched[0] || null,
          historyCount: matched.length,
        });
      } catch (err) {
        return sendError(res, err);
      }
    }
  );

  // ---------------------------------------------------------------------------
  // POST /api/agents/troubleshooting/run — Generate safe Troubleshooting Guide from Diagnostic Report
  // ---------------------------------------------------------------------------
  router.post(
    '/agents/troubleshooting/run',
    requireFirebaseAuth,
    troubleshootingRunLimiter,
    async (req: Request, res: Response) => {
      const user = req.firebaseUser!;
      const parsed = runTroubleshootingSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({
          error: {
            code: 'VALIDATION_ERROR',
            message:
              parsed.error.issues[0]?.message || 'Invalid Troubleshooting Agent request payload.',
            details: parsed.error.issues,
          },
        });
      }

      try {
        const outcome = await runTroubleshootingAgentForDiagnostic({
          idToken: user.idToken,
          ownerUid: user.uid,
          diagnosticId: parsed.data.diagnosticId,
          includeAiSynthesis: parsed.data.includeAiSynthesis,
          forceRegenerate: parsed.data.forceRegenerate,
          uploadedDocsOnly: parsed.data.uploadedDocsOnly,
        });

        return res.status(outcome.deduplicated ? 200 : 201).json({
          runId: outcome.runId,
          agentName: 'Troubleshooting Agent',
          deduplicated: outcome.deduplicated,
          durationMs: outcome.durationMs,
          troubleshootingGuide: outcome.troubleshootingGuide,
        });
      } catch (err) {
        return sendError(res, err);
      }
    }
  );

  // ---------------------------------------------------------------------------
  // GET /api/troubleshooting/:guideId — Retrieve a single Troubleshooting Guide
  // ---------------------------------------------------------------------------
  router.get('/troubleshooting/:guideId', requireFirebaseAuth, async (req: Request, res: Response) => {
    const user = req.firebaseUser!;
    const guideId = String(req.params.guideId || '');
    if (!safeIdRegex.test(guideId)) {
      return res.status(400).json({
        error: {
          code: 'INVALID_ID',
          message: 'Troubleshooting guide ID format is invalid.',
        },
      });
    }

    try {
      const doc = await getFirestoreDocument<Record<string, unknown>>(
        user.idToken,
        'troubleshootingGuides',
        guideId
      );
      if (!doc) {
        return res.status(404).json({
          error: {
            code: 'TROUBLESHOOTING_GUIDE_NOT_FOUND',
            message: `Troubleshooting guide '${guideId}' was not found.`,
          },
        });
      }
      if (doc.ownerUid !== user.uid) {
        return res.status(403).json({
          error: {
            code: 'FORBIDDEN',
            message: 'You do not have permission to access this troubleshooting guide.',
          },
        });
      }

      return res.json({
        troubleshootingGuide: normalizeStoredTroubleshootingGuide(doc),
      });
    } catch (err) {
      return sendError(res, err);
    }
  });

  // ---------------------------------------------------------------------------
  // GET /api/equipment/:equipmentId/troubleshooting — List Troubleshooting Guides for an equipment
  // ---------------------------------------------------------------------------
  router.get(
    '/equipment/:equipmentId/troubleshooting',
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

      const pageParsed = phase5PaginationSchema.safeParse(req.query);
      if (!pageParsed.success) {
        return res.status(400).json({
          error: {
            code: 'VALIDATION_ERROR',
            message: 'Invalid pagination query parameters.',
            details: pageParsed.error.issues,
          },
        });
      }

      try {
        const eq = await getFirestoreDocument<Record<string, unknown>>(
          user.idToken,
          'equipment',
          equipmentId
        );
        if (!eq) {
          return res.status(404).json({
            error: {
              code: 'EQUIPMENT_NOT_FOUND',
              message: `Equipment '${equipmentId}' was not found.`,
            },
          });
        }
        if (eq.ownerUid !== user.uid) {
          return res.status(403).json({
            error: {
              code: 'FORBIDDEN',
              message: 'You do not have permission to view troubleshooting guides for this equipment.',
            },
          });
        }

        const rawGuides = await queryOwnedCollection<Record<string, unknown>>(
          user.idToken,
          'troubleshootingGuides',
          user.uid,
          200
        );

        const filtered = sortByIsoDesc(
          rawGuides
            .filter((g) => g.equipmentId === equipmentId)
            .map((g) => normalizeStoredTroubleshootingGuide(g)),
          (g) => g.createdAt
        );

        const { limit, offset } = pageParsed.data;
        const paged = filtered.slice(offset, offset + limit);

        return res.json({
          equipmentId,
          troubleshootingGuides: paged,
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

  return router;
}
