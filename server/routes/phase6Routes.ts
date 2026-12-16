import crypto from 'crypto';
import { Router, type Request, type Response } from 'express';
import { requireFirebaseAuth } from '../middleware/firebaseAuth.ts';
import { createRateLimiter } from '../middleware/rateLimit.ts';
import {
  commitFirestoreBatch,
  FirestoreRestError,
  getFirestoreDocument,
  queryOwnedCollection,
} from '../services/firestoreRest.ts';
import {
  normalizeStoredRecommendation,
  runMaintenanceAgentForEquipment,
} from '../services/maintenanceAgent.ts';
import {
  approveWorkOrderAction,
  assignWorkOrderAction,
  completeWorkOrderAction,
  computeMaintenanceOverview,
  createWorkOrderDraft,
  listAuditLogsForOwner,
  normalizeStoredMaintenanceHistory,
  normalizeStoredWorkOrder,
  rejectWorkOrderAction,
  resolveAuthorizedUserRole,
  updateWorkOrderStatusAction,
} from '../services/workOrderService.ts';
import {
  approveWorkOrderSchema,
  assignWorkOrderSchema,
  completeWorkOrderSchema,
  createWorkOrderSchema,
  phase6PaginationSchema,
  rejectWorkOrderSchema,
  runMaintenanceAgentSchema,
  updateRecommendationStatusSchema,
  updateWorkOrderStatusSchema,
} from '../validation/phase6Schemas.ts';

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
  console.error('[Phase 6 API Error]', err);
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

export function createPhase6Router(): Router {
  const router = Router();

  const maintenanceRunLimiter = createRateLimiter({
    windowMs: 60_000,
    maxRequests: 20,
    keyPrefix: 'agent_mnt_run',
    message: 'Maintenance Agent rate limit reached (20 runs/min per user). Please retry shortly.',
  });

  const workOrderMutationLimiter = createRateLimiter({
    windowMs: 60_000,
    maxRequests: 40,
    keyPrefix: 'wo_mutate',
    message: 'Work order modification rate limit reached. Please retry shortly.',
  });

  // ---------------------------------------------------------------------------
  // POST /api/agents/maintenance/run — Run Maintenance Agent on persisted data
  // ---------------------------------------------------------------------------
  router.post(
    '/agents/maintenance/run',
    requireFirebaseAuth,
    maintenanceRunLimiter,
    async (req: Request, res: Response) => {
      const user = req.firebaseUser!;
      const parsed = runMaintenanceAgentSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({
          error: {
            code: 'VALIDATION_ERROR',
            message:
              parsed.error.issues[0]?.message || 'Invalid Maintenance Agent request payload.',
            details: parsed.error.issues,
          },
        });
      }

      try {
        const outcome = await runMaintenanceAgentForEquipment({
          idToken: user.idToken,
          ownerUid: user.uid,
          equipmentId: parsed.data.equipmentId,
          diagnosticId: parsed.data.diagnosticId,
          faultEventId: parsed.data.faultEventId,
          troubleshootingGuideId: parsed.data.troubleshootingGuideId,
          generateWorkOrderDraft: parsed.data.generateWorkOrderDraft,
          includeAiSynthesis: parsed.data.includeAiSynthesis,
          forceRegenerate: parsed.data.forceRegenerate,
          uploadedDocsOnly: parsed.data.uploadedDocsOnly,
          configuredIntervalDays: parsed.data.configuredIntervalDays,
        });

        return res.status(outcome.deduplicated ? 200 : 201).json({
          runId: outcome.runId,
          agentName: 'Maintenance Agent',
          deduplicated: outcome.deduplicated,
          durationMs: outcome.durationMs,
          recommendation: outcome.recommendation,
          workOrderDraft: outcome.workOrderDraft
            ? normalizeStoredWorkOrder(outcome.workOrderDraft)
            : null,
          workOrderDraftNotice: outcome.workOrderDraftNotice,
        });
      } catch (err) {
        return sendError(res, err);
      }
    }
  );

  // ---------------------------------------------------------------------------
  // GET /api/maintenance/recommendations — List recommendations + scheduling overview
  // ---------------------------------------------------------------------------
  router.get('/maintenance/recommendations', requireFirebaseAuth, async (req: Request, res: Response) => {
    const user = req.firebaseUser!;
    const pageParsed = phase6PaginationSchema.safeParse(req.query);
    if (!pageParsed.success) {
      return res.status(400).json({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Invalid pagination query parameters.',
          details: pageParsed.error.issues,
        },
      });
    }

    const equipmentFilter = typeof req.query.equipmentId === 'string' ? req.query.equipmentId.trim() : '';
    const priorityFilter = typeof req.query.priority === 'string' ? req.query.priority.trim().toUpperCase() : '';
    const statusFilter = typeof req.query.status === 'string' ? req.query.status.trim().toUpperCase() : '';

    try {
      const [rawRecs, rawWos, rawHist] = await Promise.all([
        queryOwnedCollection<Record<string, unknown>>(
          user.idToken,
          'maintenanceRecommendations',
          user.uid,
          200
        ),
        queryOwnedCollection<Record<string, unknown>>(user.idToken, 'workOrders', user.uid, 200),
        queryOwnedCollection<Record<string, unknown>>(
          user.idToken,
          'maintenanceHistory',
          user.uid,
          200
        ),
      ]);

      const allRecs = sortByIsoDesc(
        rawRecs.map((r) => normalizeStoredRecommendation(r)),
        (r) => r.createdAt
      );
      const allWos = rawWos.map((w) => normalizeStoredWorkOrder(w));
      const allHist = rawHist.map((h) => normalizeStoredMaintenanceHistory(h));

      const filtered = allRecs.filter((r) => {
        if (equipmentFilter && r.equipmentId !== equipmentFilter) return false;
        if (priorityFilter && r.priority !== priorityFilter) return false;
        if (statusFilter && r.status !== statusFilter) return false;
        return true;
      });

      const { limit, offset } = pageParsed.data;
      const paged = filtered.slice(offset, offset + limit);

      return res.json({
        recommendations: paged,
        overview: computeMaintenanceOverview({
          recommendations: allRecs,
          workOrders: allWos,
          maintenanceHistory: allHist,
        }),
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
  });

  // ---------------------------------------------------------------------------
  // GET /api/maintenance/recommendations/:recommendationId
  // ---------------------------------------------------------------------------
  router.get(
    '/maintenance/recommendations/:recommendationId',
    requireFirebaseAuth,
    async (req: Request, res: Response) => {
      const user = req.firebaseUser!;
      const recommendationId = String(req.params.recommendationId || '');
      if (!safeIdRegex.test(recommendationId)) {
        return res.status(400).json({
          error: { code: 'INVALID_ID', message: 'Recommendation ID format is invalid.' },
        });
      }

      try {
        const doc = await getFirestoreDocument<Record<string, unknown>>(
          user.idToken,
          'maintenanceRecommendations',
          recommendationId
        );
        if (!doc) {
          return res.status(404).json({
            error: {
              code: 'RECOMMENDATION_NOT_FOUND',
              message: `Maintenance recommendation '${recommendationId}' was not found.`,
            },
          });
        }
        if (doc.ownerUid !== user.uid) {
          return res.status(403).json({
            error: {
              code: 'FORBIDDEN',
              message: 'You do not have permission to access this recommendation.',
            },
          });
        }

        return res.json({
          recommendation: normalizeStoredRecommendation(doc),
        });
      } catch (err) {
        return sendError(res, err);
      }
    }
  );

  // ---------------------------------------------------------------------------
  // PATCH /api/maintenance/recommendations/:recommendationId/status
  // ---------------------------------------------------------------------------
  router.patch(
    '/maintenance/recommendations/:recommendationId/status',
    requireFirebaseAuth,
    workOrderMutationLimiter,
    async (req: Request, res: Response) => {
      const user = req.firebaseUser!;
      const recommendationId = String(req.params.recommendationId || '');
      if (!safeIdRegex.test(recommendationId)) {
        return res.status(400).json({
          error: { code: 'INVALID_ID', message: 'Recommendation ID format is invalid.' },
        });
      }

      const parsed = updateRecommendationStatusSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({
          error: {
            code: 'VALIDATION_ERROR',
            message: parsed.error.issues[0]?.message || 'Invalid status update payload.',
            details: parsed.error.issues,
          },
        });
      }

      try {
        const role = await resolveAuthorizedUserRole(user);
        if (role !== 'manager' && role !== 'admin') {
          return res.status(403).json({
            error: {
              code: 'INSUFFICIENT_ROLE',
              message: 'Only authorized managers or admins can update maintenance recommendation status.',
            },
          });
        }

        const existing = await getFirestoreDocument<Record<string, unknown>>(
          user.idToken,
          'maintenanceRecommendations',
          recommendationId
        );
        if (!existing) {
          return res.status(404).json({
            error: {
              code: 'RECOMMENDATION_NOT_FOUND',
              message: `Maintenance recommendation '${recommendationId}' was not found.`,
            },
          });
        }
        if (existing.ownerUid !== user.uid) {
          return res.status(403).json({
            error: {
              code: 'FORBIDDEN',
              message: 'You do not have permission to modify this recommendation.',
            },
          });
        }

        const prevStatus = String(existing.status || 'PENDING_REVIEW');
        const nextApproval =
          parsed.data.status === 'DISMISSED'
            ? 'rejected'
            : parsed.data.status === 'PENDING_REVIEW'
              ? 'pending'
              : 'approved';

        const auditId = `aud_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
        await commitFirestoreBatch(user.idToken, [
          {
            type: 'update',
            collection: 'maintenanceRecommendations',
            docId: recommendationId,
            updates: {
              status: parsed.data.status,
              approvalStatus: nextApproval,
              ...(parsed.data.suggestedReviewDate
                ? { suggestedReviewDate: parsed.data.suggestedReviewDate }
                : {}),
            },
            serverTimestampFields: ['updatedAt'],
          },
          {
            type: 'create',
            collection: 'auditLogs',
            docId: auditId,
            data: {
              auditId,
              ownerUid: user.uid,
              userId: user.uid,
              userRole: role,
              action: `RECOMMENDATION_STATUS_${parsed.data.status}`,
              resourceType: 'MAINTENANCE_RECOMMENDATION',
              resourceId: recommendationId,
              previousStatus: prevStatus,
              newStatus: parsed.data.status,
              ...(parsed.data.notes ? { notes: parsed.data.notes } : {}),
              timestamp: new Date().toISOString(),
            },
            serverTimestampFields: ['createdAt'],
          },
        ]);

        const updated = await getFirestoreDocument<Record<string, unknown>>(
          user.idToken,
          'maintenanceRecommendations',
          recommendationId
        );
        return res.json({
          recommendation: updated ? normalizeStoredRecommendation(updated) : null,
          auditId,
        });
      } catch (err) {
        return sendError(res, err);
      }
    }
  );

  // ---------------------------------------------------------------------------
  // GET /api/equipment/:equipmentId/maintenance — Equipment maintenance hub summary
  // ---------------------------------------------------------------------------
  router.get(
    '/equipment/:equipmentId/maintenance',
    requireFirebaseAuth,
    async (req: Request, res: Response) => {
      const user = req.firebaseUser!;
      const equipmentId = String(req.params.equipmentId || '');
      if (!safeIdRegex.test(equipmentId)) {
        return res.status(400).json({
          error: { code: 'INVALID_ID', message: 'Equipment ID format is invalid.' },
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
            error: { code: 'EQUIPMENT_NOT_FOUND', message: `Equipment '${equipmentId}' was not found.` },
          });
        }
        if (eq.ownerUid !== user.uid) {
          return res.status(403).json({
            error: {
              code: 'FORBIDDEN',
              message: 'You do not have permission to view maintenance data for this equipment.',
            },
          });
        }

        const [rawRecs, rawWos, rawHist] = await Promise.all([
          queryOwnedCollection<Record<string, unknown>>(
            user.idToken,
            'maintenanceRecommendations',
            user.uid,
            150
          ),
          queryOwnedCollection<Record<string, unknown>>(user.idToken, 'workOrders', user.uid, 150),
          queryOwnedCollection<Record<string, unknown>>(
            user.idToken,
            'maintenanceHistory',
            user.uid,
            150
          ),
        ]);

        const recommendations = sortByIsoDesc(
          rawRecs
            .filter((r) => r.equipmentId === equipmentId)
            .map((r) => normalizeStoredRecommendation(r)),
          (r) => r.createdAt
        );
        const workOrders = sortByIsoDesc(
          rawWos
            .filter((w) => w.equipmentId === equipmentId || w.assetId === equipmentId)
            .map((w) => normalizeStoredWorkOrder(w)),
          (w) => w.updatedAt || w.createdAt
        );
        const maintenanceHistory = sortByIsoDesc(
          rawHist
            .filter((h) => h.equipmentId === equipmentId)
            .map((h) => normalizeStoredMaintenanceHistory(h)),
          (h) => h.completedAt || h.createdAt
        );

        return res.json({
          equipmentId,
          equipmentName: String(eq.equipmentName || eq.name || equipmentId),
          overview: computeMaintenanceOverview({
            recommendations,
            workOrders,
            maintenanceHistory,
          }),
          recommendations,
          workOrders,
          maintenanceHistory,
        });
      } catch (err) {
        return sendError(res, err);
      }
    }
  );

  // ---------------------------------------------------------------------------
  // POST /api/work-orders — Create a Work Order Draft (never auto-approved)
  // ---------------------------------------------------------------------------
  router.post(
    '/work-orders',
    requireFirebaseAuth,
    workOrderMutationLimiter,
    async (req: Request, res: Response) => {
      const user = req.firebaseUser!;
      const parsed = createWorkOrderSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({
          error: {
            code: 'VALIDATION_ERROR',
            message: parsed.error.issues[0]?.message || 'Invalid work order payload.',
            details: parsed.error.issues,
          },
        });
      }

      try {
        const userRole = await resolveAuthorizedUserRole(user);
        const created = await createWorkOrderDraft({
          user,
          userRole,
          ...parsed.data,
        });
        return res.status(201).json(created);
      } catch (err) {
        return sendError(res, err);
      }
    }
  );

  // ---------------------------------------------------------------------------
  // GET /api/work-orders — List owned Work Orders with filters & overview
  // ---------------------------------------------------------------------------
  router.get('/work-orders', requireFirebaseAuth, async (req: Request, res: Response) => {
    const user = req.firebaseUser!;
    const pageParsed = phase6PaginationSchema.safeParse(req.query);
    if (!pageParsed.success) {
      return res.status(400).json({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Invalid pagination query parameters.',
          details: pageParsed.error.issues,
        },
      });
    }

    const equipmentFilter = typeof req.query.equipmentId === 'string' ? req.query.equipmentId.trim() : '';
    const approvalFilter =
      typeof req.query.approvalStatus === 'string' ? req.query.approvalStatus.trim().toUpperCase() : '';
    const statusFilter =
      typeof req.query.workStatus === 'string' ? req.query.workStatus.trim().toUpperCase() : '';
    const priorityFilter =
      typeof req.query.priority === 'string' ? req.query.priority.trim().toUpperCase() : '';

    try {
      const [userRole, rawWos, rawRecs, rawHist] = await Promise.all([
        resolveAuthorizedUserRole(user),
        queryOwnedCollection<Record<string, unknown>>(user.idToken, 'workOrders', user.uid, 200),
        queryOwnedCollection<Record<string, unknown>>(
          user.idToken,
          'maintenanceRecommendations',
          user.uid,
          200
        ),
        queryOwnedCollection<Record<string, unknown>>(
          user.idToken,
          'maintenanceHistory',
          user.uid,
          200
        ),
      ]);

      const allWos = sortByIsoDesc(
        rawWos.map((w) => normalizeStoredWorkOrder(w)),
        (w) => w.updatedAt || w.createdAt
      );
      const filtered = allWos.filter((w) => {
        if (equipmentFilter && w.equipmentId !== equipmentFilter) return false;
        if (approvalFilter && w.approvalStatus !== approvalFilter) return false;
        if (statusFilter && w.workStatus !== statusFilter) return false;
        if (priorityFilter && w.priority !== priorityFilter) return false;
        return true;
      });

      const { limit, offset } = pageParsed.data;
      const paged = filtered.slice(offset, offset + limit);

      return res.json({
        currentUserRole: userRole,
        workOrders: paged,
        overview: computeMaintenanceOverview({
          recommendations: rawRecs.map((r) => normalizeStoredRecommendation(r)),
          workOrders: allWos,
          maintenanceHistory: rawHist.map((h) => normalizeStoredMaintenanceHistory(h)),
        }),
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
  });

  // ---------------------------------------------------------------------------
  // GET /api/work-orders/:workOrderId — Single Work Order + Audit Trail
  // ---------------------------------------------------------------------------
  router.get('/work-orders/:workOrderId', requireFirebaseAuth, async (req: Request, res: Response) => {
    const user = req.firebaseUser!;
    const workOrderId = String(req.params.workOrderId || '');
    if (!safeIdRegex.test(workOrderId)) {
      return res.status(400).json({
        error: { code: 'INVALID_ID', message: 'Work order ID format is invalid.' },
      });
    }

    try {
      const doc = await getFirestoreDocument<Record<string, unknown>>(
        user.idToken,
        'workOrders',
        workOrderId
      );
      if (!doc) {
        return res.status(404).json({
          error: { code: 'WORK_ORDER_NOT_FOUND', message: `Work order '${workOrderId}' was not found.` },
        });
      }
      if (doc.ownerUid !== user.uid) {
        return res.status(403).json({
          error: { code: 'FORBIDDEN', message: 'You do not have permission to view this work order.' },
        });
      }

      const [userRole, auditLogs] = await Promise.all([
        resolveAuthorizedUserRole(user),
        listAuditLogsForOwner(user, workOrderId),
      ]);

      return res.json({
        currentUserRole: userRole,
        workOrder: normalizeStoredWorkOrder(doc),
        auditLogs,
      });
    } catch (err) {
      return sendError(res, err);
    }
  });

  // ---------------------------------------------------------------------------
  // PATCH /api/work-orders/:workOrderId/approve — Manager/Admin Human Approval
  // ---------------------------------------------------------------------------
  router.patch(
    '/work-orders/:workOrderId/approve',
    requireFirebaseAuth,
    workOrderMutationLimiter,
    async (req: Request, res: Response) => {
      const user = req.firebaseUser!;
      const workOrderId = String(req.params.workOrderId || '');
      if (!safeIdRegex.test(workOrderId)) {
        return res.status(400).json({
          error: { code: 'INVALID_ID', message: 'Work order ID format is invalid.' },
        });
      }

      const parsed = approveWorkOrderSchema.safeParse(req.body || {});
      if (!parsed.success) {
        return res.status(400).json({
          error: {
            code: 'VALIDATION_ERROR',
            message: parsed.error.issues[0]?.message || 'Invalid approval payload.',
            details: parsed.error.issues,
          },
        });
      }

      try {
        const userRole = await resolveAuthorizedUserRole(user);
        const result = await approveWorkOrderAction({
          user,
          userRole,
          workOrderId,
          notes: parsed.data.notes,
          proposedDate: parsed.data.proposedDate,
        });
        return res.json(result);
      } catch (err) {
        return sendError(res, err);
      }
    }
  );

  // ---------------------------------------------------------------------------
  // PATCH /api/work-orders/:workOrderId/reject — Manager/Admin Human Rejection
  // ---------------------------------------------------------------------------
  router.patch(
    '/work-orders/:workOrderId/reject',
    requireFirebaseAuth,
    workOrderMutationLimiter,
    async (req: Request, res: Response) => {
      const user = req.firebaseUser!;
      const workOrderId = String(req.params.workOrderId || '');
      if (!safeIdRegex.test(workOrderId)) {
        return res.status(400).json({
          error: { code: 'INVALID_ID', message: 'Work order ID format is invalid.' },
        });
      }

      const parsed = rejectWorkOrderSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({
          error: {
            code: 'VALIDATION_ERROR',
            message: parsed.error.issues[0]?.message || 'Rejection reason is required.',
            details: parsed.error.issues,
          },
        });
      }

      try {
        const userRole = await resolveAuthorizedUserRole(user);
        const result = await rejectWorkOrderAction({
          user,
          userRole,
          workOrderId,
          reason: parsed.data.reason,
        });
        return res.json(result);
      } catch (err) {
        return sendError(res, err);
      }
    }
  );

  // ---------------------------------------------------------------------------
  // PATCH /api/work-orders/:workOrderId/assign — Manager/Admin Technician Assignment
  // ---------------------------------------------------------------------------
  router.patch(
    '/work-orders/:workOrderId/assign',
    requireFirebaseAuth,
    workOrderMutationLimiter,
    async (req: Request, res: Response) => {
      const user = req.firebaseUser!;
      const workOrderId = String(req.params.workOrderId || '');
      if (!safeIdRegex.test(workOrderId)) {
        return res.status(400).json({
          error: { code: 'INVALID_ID', message: 'Work order ID format is invalid.' },
        });
      }

      const parsed = assignWorkOrderSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({
          error: {
            code: 'VALIDATION_ERROR',
            message: parsed.error.issues[0]?.message || 'Invalid technician assignment payload.',
            details: parsed.error.issues,
          },
        });
      }

      try {
        const userRole = await resolveAuthorizedUserRole(user);
        const result = await assignWorkOrderAction({
          user,
          userRole,
          workOrderId,
          ...parsed.data,
        });
        return res.json(result);
      } catch (err) {
        return sendError(res, err);
      }
    }
  );

  // ---------------------------------------------------------------------------
  // PATCH /api/work-orders/:workOrderId/status — Authorized Status Update
  // ---------------------------------------------------------------------------
  router.patch(
    '/work-orders/:workOrderId/status',
    requireFirebaseAuth,
    workOrderMutationLimiter,
    async (req: Request, res: Response) => {
      const user = req.firebaseUser!;
      const workOrderId = String(req.params.workOrderId || '');
      if (!safeIdRegex.test(workOrderId)) {
        return res.status(400).json({
          error: { code: 'INVALID_ID', message: 'Work order ID format is invalid.' },
        });
      }

      const parsed = updateWorkOrderStatusSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({
          error: {
            code: 'VALIDATION_ERROR',
            message:
              parsed.error.issues[0]?.message ||
              'Invalid status transition. To mark COMPLETED, use POST /api/work-orders/:workOrderId/completion.',
            details: parsed.error.issues,
          },
        });
      }

      try {
        const userRole = await resolveAuthorizedUserRole(user);
        const result = await updateWorkOrderStatusAction({
          user,
          userRole,
          workOrderId,
          ...parsed.data,
        });
        return res.json(result);
      } catch (err) {
        return sendError(res, err);
      }
    }
  );

  // ---------------------------------------------------------------------------
  // POST /api/work-orders/:workOrderId/completion — Human Completion -> History + Audit
  // ---------------------------------------------------------------------------
  router.post(
    '/work-orders/:workOrderId/completion',
    requireFirebaseAuth,
    workOrderMutationLimiter,
    async (req: Request, res: Response) => {
      const user = req.firebaseUser!;
      const workOrderId = String(req.params.workOrderId || '');
      if (!safeIdRegex.test(workOrderId)) {
        return res.status(400).json({
          error: { code: 'INVALID_ID', message: 'Work order ID format is invalid.' },
        });
      }

      const parsed = completeWorkOrderSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({
          error: {
            code: 'VALIDATION_ERROR',
            message: parsed.error.issues[0]?.message || 'Invalid work order completion payload.',
            details: parsed.error.issues,
          },
        });
      }

      try {
        const userRole = await resolveAuthorizedUserRole(user);
        const result = await completeWorkOrderAction({
          user,
          userRole,
          workOrderId,
          ...parsed.data,
        });
        return res.status(201).json(result);
      } catch (err) {
        return sendError(res, err);
      }
    }
  );

  // ---------------------------------------------------------------------------
  // GET /api/equipment/:equipmentId/maintenance-history — Equipment Maintenance History
  // ---------------------------------------------------------------------------
  router.get(
    '/equipment/:equipmentId/maintenance-history',
    requireFirebaseAuth,
    async (req: Request, res: Response) => {
      const user = req.firebaseUser!;
      const equipmentId = String(req.params.equipmentId || '');
      if (!safeIdRegex.test(equipmentId)) {
        return res.status(400).json({
          error: { code: 'INVALID_ID', message: 'Equipment ID format is invalid.' },
        });
      }

      const pageParsed = phase6PaginationSchema.safeParse(req.query);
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
            error: { code: 'EQUIPMENT_NOT_FOUND', message: `Equipment '${equipmentId}' was not found.` },
          });
        }
        if (eq.ownerUid !== user.uid) {
          return res.status(403).json({
            error: {
              code: 'FORBIDDEN',
              message: 'You do not have permission to access maintenance history for this equipment.',
            },
          });
        }

        const rawHistory = await queryOwnedCollection<Record<string, unknown>>(
          user.idToken,
          'maintenanceHistory',
          user.uid,
          200
        );
        const filtered = sortByIsoDesc(
          rawHistory
            .filter((h) => h.equipmentId === equipmentId)
            .map((h) => normalizeStoredMaintenanceHistory(h)),
          (h) => h.completedAt || h.createdAt
        );

        const { limit, offset } = pageParsed.data;
        const paged = filtered.slice(offset, offset + limit);

        return res.json({
          equipmentId,
          maintenanceHistory: paged,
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
  // GET /api/audit-logs — Owner-scoped immutable audit trail
  // ---------------------------------------------------------------------------
  router.get('/audit-logs', requireFirebaseAuth, async (req: Request, res: Response) => {
    const user = req.firebaseUser!;
    const resourceId = typeof req.query.resourceId === 'string' ? req.query.resourceId.trim() : undefined;
    if (resourceId && !safeIdRegex.test(resourceId)) {
      return res.status(400).json({
        error: { code: 'INVALID_ID', message: 'resourceId filter format is invalid.' },
      });
    }

    try {
      const auditLogs = await listAuditLogsForOwner(user, resourceId);
      return res.json({
        auditLogs: auditLogs.slice(0, 100),
        total: auditLogs.length,
      });
    } catch (err) {
      return sendError(res, err);
    }
  });

  // ---------------------------------------------------------------------------
  // GET /api/agents/runs — Genuine Five-Agent Execution Activity Feed
  // ---------------------------------------------------------------------------
  router.get('/agents/runs', requireFirebaseAuth, async (req: Request, res: Response) => {
    const user = req.firebaseUser!;
    const equipmentFilter = typeof req.query.equipmentId === 'string' ? req.query.equipmentId.trim() : '';

    try {
      const [rawRuns, rawWos] = await Promise.all([
        queryOwnedCollection<Record<string, unknown>>(user.idToken, 'agentRuns', user.uid, 200),
        queryOwnedCollection<Record<string, unknown>>(user.idToken, 'workOrders', user.uid, 120),
      ]);

      const runs = sortByIsoDesc(
        rawRuns.filter((r) => (!equipmentFilter ? true : r.equipmentId === equipmentFilter)),
        (r) => String(r.createdAt || '')
      );

      const pendingApprovals = rawWos
        .map((w) => normalizeStoredWorkOrder(w))
        .filter(
          (w) =>
            (!equipmentFilter || w.equipmentId === equipmentFilter) &&
            w.approvalStatus === 'PENDING_APPROVAL' &&
            !['CANCELLED', 'REJECTED'].includes(w.workStatus)
        );

      const agentNames = [
        'Monitoring Agent',
        'Fault Detection Agent',
        'Diagnostic Agent',
        'Troubleshooting Agent',
        'Maintenance Agent',
      ] as const;

      const pipelineStatus = agentNames.map((name) => {
        const latest = runs.find((r) => r.agentName === name) || null;
        let state: 'IDLE' | 'COMPLETED' | 'FAILED' | 'WAITING_FOR_APPROVAL' = 'IDLE';
        if (latest) {
          state = latest.status === 'FAILED' ? 'FAILED' : 'COMPLETED';
        }
        if (name === 'Maintenance Agent' && pendingApprovals.length > 0 && state !== 'FAILED') {
          state = 'WAITING_FOR_APPROVAL';
        }
        return {
          agentName: name,
          state,
          lastRunId: latest ? String(latest.runId || latest.id) : null,
          lastRunAt: latest ? String(latest.createdAt || '') : null,
          equipmentId: latest ? String(latest.equipmentId || '') : null,
          outcomeCode: latest ? String(latest.outcomeCode || '') : null,
          errorMessage: latest && typeof latest.errorMessage === 'string' ? latest.errorMessage : null,
          durationMs: latest && typeof latest.durationMs === 'number' ? latest.durationMs : null,
          pendingApprovalsCount: name === 'Maintenance Agent' ? pendingApprovals.length : 0,
        };
      });

      return res.json({
        pipelineStatus,
        recentRuns: runs.slice(0, 30),
      });
    } catch (err) {
      return sendError(res, err);
    }
  });

  return router;
}
