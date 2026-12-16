import fs from 'fs';
import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { requireFirebaseAuth } from '../middleware/firebaseAuth.ts';
import { createRateLimiter } from '../middleware/rateLimit.ts';
import { FirestoreRestError } from '../services/firestoreRest.ts';
import {
  getEquipmentFleetAnalytics,
  getExecutiveAnalytics,
  getFaultAnalytics,
  getMaintenanceAnalytics,
  type OperationalAnalyticsFilters,
  type Phase10ReportType,
} from '../services/executiveAnalyticsService.ts';
import {
  generateMaintenanceReport,
  getAuthorizedReportById,
  getAuthorizedReportPdfFile,
  listOwnedReports,
} from '../services/reportService.ts';
import type { Phase2EquipmentType } from '../validation/phase2Schemas.ts';

const safeIdRegex = /^[a-zA-Z0-9_-]{1,128}$/;

export const PHASE10_REPORT_TYPES = [
  'EQUIPMENT_HEALTH_REPORT',
  'FAULT_INVESTIGATION_REPORT',
  'PREVENTIVE_MAINTENANCE_REPORT',
  'COMPLETED_WORK_ORDER_REPORT',
  'TELEMETRY_ANALYSIS_REPORT',
  'PERIODIC_MAINTENANCE_SUMMARY',
  'EXECUTIVE_OPERATIONAL_REPORT',
] as const;

const generateReportBodySchema = z
  .object({
    reportType: z.enum(PHASE10_REPORT_TYPES),
    equipmentId: z
      .string()
      .trim()
      .regex(safeIdRegex, 'Invalid equipmentId format.')
      .optional(),
    faultId: z
      .string()
      .trim()
      .regex(safeIdRegex, 'Invalid faultId format.')
      .optional(),
    workOrderId: z
      .string()
      .trim()
      .regex(safeIdRegex, 'Invalid workOrderId format.')
      .optional(),
    from: z.string().trim().max(64).optional(),
    to: z.string().trim().max(64).optional(),
    includeAiSummary: z.boolean().optional().default(true),
    excludeSimulated: z.boolean().optional().default(false),
    customTitle: z.string().trim().max(180).optional(),
  })
  .strict();

const listReportsQuerySchema = z
  .object({
    equipmentId: z
      .string()
      .trim()
      .regex(safeIdRegex, 'Invalid equipmentId query parameter.')
      .optional(),
    reportType: z.enum(PHASE10_REPORT_TYPES).optional(),
    from: z.string().trim().max(64).optional(),
    to: z.string().trim().max(64).optional(),
    search: z.string().trim().max(120).optional(),
    limit: z
      .string()
      .optional()
      .transform((v) => (v ? Number(v) : 30))
      .refine((v) => Number.isFinite(v) && v >= 1 && v <= 100, {
        message: 'limit must be between 1 and 100.',
      }),
    offset: z
      .string()
      .optional()
      .transform((v) => (v ? Number(v) : 0))
      .refine((v) => Number.isFinite(v) && v >= 0 && v <= 10000, {
        message: 'offset must be >= 0.',
      }),
  })
  .strict();

const analyticsFilterQuerySchema = z
  .object({
    from: z.string().trim().max(64).optional(),
    to: z.string().trim().max(64).optional(),
    category: z
      .enum(['Solar PV', 'Inverter', 'LFP Battery', 'Battery Management System'])
      .optional(),
    equipmentId: z
      .string()
      .trim()
      .regex(safeIdRegex, 'Invalid equipmentId query parameter.')
      .optional(),
    severity: z.enum(['LOW', 'MEDIUM', 'HIGH', 'CRITICAL']).optional(),
    priority: z
      .enum(['low', 'medium', 'high', 'critical', 'LOW', 'MEDIUM', 'HIGH', 'CRITICAL'])
      .optional(),
    workOrderStatus: z.string().trim().max(40).optional(),
    reportType: z.enum(PHASE10_REPORT_TYPES).optional(),
    excludeSimulated: z
      .enum(['true', 'false'])
      .optional()
      .transform((v) => v === 'true'),
  })
  .strict();

function sendError(res: Response, err: unknown) {
  if (err instanceof FirestoreRestError) {
    return res.status(err.status).json({
      error: { code: err.code, message: err.message },
    });
  }
  const typed = err as Error & { status?: number; code?: string; report?: unknown };
  if (typeof typed?.status === 'number' && typed.status >= 400 && typed.status < 600) {
    return res.status(typed.status).json({
      error: {
        code: typed.code || 'REQUEST_ERROR',
        message: typed.message || 'Request failed.',
        ...(typed.report ? { report: typed.report } : {}),
      },
    });
  }
  console.error('[Phase 10 API Error]', err);
  return res.status(500).json({
    error: {
      code: 'INTERNAL_SERVER_ERROR',
      message: 'An unexpected error occurred while processing the request.',
    },
  });
}

function buildFiltersFromQuery(q: z.infer<typeof analyticsFilterQuerySchema>): OperationalAnalyticsFilters {
  return {
    ...(q.from ? { from: q.from } : {}),
    ...(q.to ? { to: q.to } : {}),
    ...(q.category ? { category: q.category as Phase2EquipmentType } : {}),
    ...(q.equipmentId ? { equipmentId: q.equipmentId } : {}),
    ...(q.severity ? { severity: q.severity } : {}),
    ...(q.priority
      ? { priority: q.priority.toUpperCase() as 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL' }
      : {}),
    ...(q.workOrderStatus ? { workOrderStatus: q.workOrderStatus } : {}),
    ...(q.reportType ? { reportType: q.reportType as Phase10ReportType } : {}),
    ...(q.excludeSimulated ? { excludeSimulated: true } : {}),
  };
}

export function createPhase10Router(): Router {
  const router = Router();

  const reportGenLimiter = createRateLimiter({
    windowMs: 60_000,
    maxRequests: 15,
    keyPrefix: 'phase10_rep_gen',
    message: 'Report generation rate limit reached (15 reports/min per user). Please retry shortly.',
  });

  // ---------------------------------------------------------------------------
  // POST /api/reports/generate — Generate & Persist Evidence-Based Report + PDF
  // ---------------------------------------------------------------------------
  router.post(
    '/reports/generate',
    requireFirebaseAuth,
    reportGenLimiter,
    async (req: Request, res: Response) => {
      const user = req.firebaseUser!;
      const parsed = generateReportBodySchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({
          error: {
            code: 'VALIDATION_ERROR',
            message: parsed.error.issues[0]?.message || 'Invalid report generation payload.',
            details: parsed.error.issues,
          },
        });
      }

      try {
        const report = await generateMaintenanceReport({
          idToken: user.idToken,
          ownerUid: user.uid,
          generatedBy: user.email || user.uid,
          reportType: parsed.data.reportType,
          equipmentId: parsed.data.equipmentId,
          faultId: parsed.data.faultId,
          workOrderId: parsed.data.workOrderId,
          from: parsed.data.from,
          to: parsed.data.to,
          includeAiSummary: parsed.data.includeAiSummary,
          excludeSimulated: parsed.data.excludeSimulated,
          customTitle: parsed.data.customTitle,
        });

        return res.status(201).json({
          report,
          downloadUrl: `/api/reports/${encodeURIComponent(report.reportId)}/download`,
        });
      } catch (err) {
        return sendError(res, err);
      }
    }
  );

  // ---------------------------------------------------------------------------
  // GET /api/reports — Filterable Owned Report Archive
  // ---------------------------------------------------------------------------
  router.get('/reports', requireFirebaseAuth, async (req: Request, res: Response) => {
    const user = req.firebaseUser!;
    const parsed = listReportsQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      return res.status(400).json({
        error: {
          code: 'VALIDATION_ERROR',
          message: parsed.error.issues[0]?.message || 'Invalid report list query parameters.',
          details: parsed.error.issues,
        },
      });
    }

    try {
      const result = await listOwnedReports({
        idToken: user.idToken,
        ownerUid: user.uid,
        equipmentId: parsed.data.equipmentId,
        reportType: parsed.data.reportType,
        from: parsed.data.from,
        to: parsed.data.to,
        search: parsed.data.search,
        limit: parsed.data.limit,
        offset: parsed.data.offset,
      });
      return res.json(result);
    } catch (err) {
      return sendError(res, err);
    }
  });

  // ---------------------------------------------------------------------------
  // GET /api/reports/:reportId — Retrieve Immutable Report Snapshot
  // ---------------------------------------------------------------------------
  router.get('/reports/:reportId', requireFirebaseAuth, async (req: Request, res: Response) => {
    const user = req.firebaseUser!;
    const reportId = String(req.params.reportId || '');
    if (!safeIdRegex.test(reportId)) {
      return res.status(400).json({
        error: { code: 'INVALID_REPORT_ID', message: 'Invalid reportId parameter.' },
      });
    }

    try {
      const report = await getAuthorizedReportById({
        idToken: user.idToken,
        ownerUid: user.uid,
        reportId,
      });
      return res.json({
        report,
        downloadUrl: `/api/reports/${encodeURIComponent(report.reportId)}/download`,
      });
    } catch (err) {
      return sendError(res, err);
    }
  });

  // ---------------------------------------------------------------------------
  // GET /api/reports/:reportId/download — Stream Verified PDF File
  // ---------------------------------------------------------------------------
  router.get(
    '/reports/:reportId/download',
    requireFirebaseAuth,
    async (req: Request, res: Response) => {
      const user = req.firebaseUser!;
      const reportId = String(req.params.reportId || '');
      if (!safeIdRegex.test(reportId)) {
        return res.status(400).json({
          error: { code: 'INVALID_REPORT_ID', message: 'Invalid reportId parameter.' },
        });
      }

      try {
        const { report, filePath } = await getAuthorizedReportPdfFile({
          idToken: user.idToken,
          ownerUid: user.uid,
          reportId,
        });

        if (!fs.existsSync(filePath)) {
          return res.status(404).json({
            error: {
              code: 'PDF_FILE_NOT_FOUND',
              message: 'Generated PDF artifact was not found in authorized storage.',
            },
          });
        }

        const safeDownloadName = `${(report.reportCode || report.reportId).replace(/[^a-zA-Z0-9_-]/g, '_')}.pdf`;
        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader('Content-Disposition', `attachment; filename="${safeDownloadName}"`);
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.setHeader('Cache-Control', 'private, no-store');

        const stream = fs.createReadStream(filePath);
        stream.on('error', () => {
          if (!res.headersSent) {
            res.status(500).json({
              error: { code: 'PDF_STREAM_FAILED', message: 'Failed to stream PDF file.' },
            });
          }
        });
        return stream.pipe(res);
      } catch (err) {
        return sendError(res, err);
      }
    }
  );

  // ---------------------------------------------------------------------------
  // GET /api/analytics/executive — Executive Operational Intelligence Dashboard
  // ---------------------------------------------------------------------------
  router.get(
    '/analytics/executive',
    requireFirebaseAuth,
    async (req: Request, res: Response) => {
      const user = req.firebaseUser!;
      const parsed = analyticsFilterQuerySchema.safeParse(req.query);
      if (!parsed.success) {
        return res.status(400).json({
          error: {
            code: 'VALIDATION_ERROR',
            message: parsed.error.issues[0]?.message || 'Invalid analytics filter parameters.',
            details: parsed.error.issues,
          },
        });
      }

      try {
        const analytics = await getExecutiveAnalytics(
          user.idToken,
          user.uid,
          buildFiltersFromQuery(parsed.data)
        );
        return res.json(analytics);
      } catch (err) {
        return sendError(res, err);
      }
    }
  );

  // ---------------------------------------------------------------------------
  // GET /api/analytics/faults — Fault Intelligence Breakdown
  // ---------------------------------------------------------------------------
  router.get('/analytics/faults', requireFirebaseAuth, async (req: Request, res: Response) => {
    const user = req.firebaseUser!;
    const parsed = analyticsFilterQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      return res.status(400).json({
        error: {
          code: 'VALIDATION_ERROR',
          message: parsed.error.issues[0]?.message || 'Invalid fault analytics query parameters.',
          details: parsed.error.issues,
        },
      });
    }

    try {
      const result = await getFaultAnalytics(
        user.idToken,
        user.uid,
        buildFiltersFromQuery(parsed.data)
      );
      return res.json(result);
    } catch (err) {
      return sendError(res, err);
    }
  });

  // ---------------------------------------------------------------------------
  // GET /api/analytics/maintenance — Maintenance & Completion Analytics
  // ---------------------------------------------------------------------------
  router.get(
    '/analytics/maintenance',
    requireFirebaseAuth,
    async (req: Request, res: Response) => {
      const user = req.firebaseUser!;
      const parsed = analyticsFilterQuerySchema.safeParse(req.query);
      if (!parsed.success) {
        return res.status(400).json({
          error: {
            code: 'VALIDATION_ERROR',
            message:
              parsed.error.issues[0]?.message || 'Invalid maintenance analytics query parameters.',
            details: parsed.error.issues,
          },
        });
      }

      try {
        const result = await getMaintenanceAnalytics(
          user.idToken,
          user.uid,
          buildFiltersFromQuery(parsed.data)
        );
        return res.json(result);
      } catch (err) {
        return sendError(res, err);
      }
    }
  );

  // ---------------------------------------------------------------------------
  // GET /api/analytics/equipment — Filtered Fleet Equipment Breakdown
  // ---------------------------------------------------------------------------
  router.get(
    '/analytics/equipment',
    requireFirebaseAuth,
    async (req: Request, res: Response) => {
      const user = req.firebaseUser!;
      const parsed = analyticsFilterQuerySchema.safeParse(req.query);
      if (!parsed.success) {
        return res.status(400).json({
          error: {
            code: 'VALIDATION_ERROR',
            message:
              parsed.error.issues[0]?.message || 'Invalid equipment analytics query parameters.',
            details: parsed.error.issues,
          },
        });
      }

      try {
        const result = await getEquipmentFleetAnalytics(
          user.idToken,
          user.uid,
          buildFiltersFromQuery(parsed.data)
        );
        return res.json(result);
      } catch (err) {
        return sendError(res, err);
      }
    }
  );

  return router;
}
