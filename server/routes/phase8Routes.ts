import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { requireFirebaseAuth } from '../middleware/firebaseAuth.ts';
import { createRateLimiter } from '../middleware/rateLimit.ts';
import { FirestoreRestError } from '../services/firestoreRest.ts';
import {
  getAuthorizedKnowledgeDocumentDetail,
  getAuthorizedKnowledgeQuery,
  listAuthorizedKnowledgeDocuments,
  listAuthorizedKnowledgeQueries,
  queryKnowledgeEngine,
  reindexAuthorizedKnowledgeDocument,
  uploadAndIndexKnowledgeDocument,
} from '../services/knowledgeService.ts';
import {
  analyzeEquipmentImage,
  analyzeErrorLog,
  listAuthorizedMultimodalHistory,
} from '../services/multimodalIntelligence.ts';

const safeIdRegex = /^[a-zA-Z0-9_-]{1,128}$/;

const analyzeImageSchema = z
  .object({
    imageBase64: z.string().min(16, 'Image payload is required.'),
    imageMime: z.enum(['image/jpeg', 'image/png', 'image/webp']),
    fileName: z.string().trim().min(1).max(160).optional(),
    imageCategory: z
      .enum([
        'solar_panel',
        'inverter_display',
        'equipment_label',
        'bms_screen',
        'warning_indicator',
        'maintenance_photo',
        'other',
      ])
      .optional()
      .default('other'),
    equipmentId: z.string().trim().regex(safeIdRegex, 'Invalid equipmentId format.').optional(),
    technicianContext: z.string().trim().max(600).optional(),
  })
  .strict();

const analyzeErrorLogSchema = z
  .object({
    rawLogs: z.string().trim().min(8, 'Error log text must be at least 8 characters.').max(60_000),
    equipmentId: z.string().trim().regex(safeIdRegex, 'Invalid equipmentId format.').optional(),
    manufacturer: z.string().trim().max(120).optional(),
    model: z.string().trim().max(120).optional(),
    includeAiSynthesis: z.boolean().optional().default(true),
  })
  .strict();

const knowledgeUploadSchema = z
  .object({
    title: z.string().trim().min(2, 'Document title must be at least 2 characters.').max(180),
    manufacturer: z.string().trim().max(120).optional(),
    equipmentModel: z.string().trim().max(120).optional(),
    equipmentType: z
      .enum(['Solar PV', 'Inverter', 'LFP Battery', 'Battery Management System', 'General'])
      .optional()
      .default('General'),
    documentType: z
      .enum([
        'oem_manual',
        'service_bulletin',
        'datasheet',
        'error_code_table',
        'troubleshooting_guide',
        'safety_standard',
        'maintenance_checklist',
        'other',
      ])
      .optional()
      .default('oem_manual'),
    category: z
      .enum(['solar_inverter', 'bms_service', 'safety_reference', 'custom'])
      .optional(),
    version: z.string().trim().max(48).optional(),
    fileName: z.string().trim().max(180).optional(),
    mimeType: z.string().trim().max(120).optional(),
    format: z.enum(['pdf', 'txt', 'md', 'csv', 'docx']).optional(),
    contentText: z.string().max(150_000).optional(),
    pdfBase64: z.string().max(8_000_000).optional(),
    fileBase64: z.string().max(8_000_000).optional(),
  })
  .strict();

const knowledgeQuerySchema = z
  .object({
    query: z.string().trim().min(2, 'Enter a question at least 2 characters long.').max(1200),
    equipmentId: z.string().trim().regex(safeIdRegex, 'Invalid equipmentId format.').optional(),
    manufacturer: z.string().trim().max(120).optional(),
    equipmentModel: z.string().trim().max(120).optional(),
    categoryFilter: z.string().trim().max(40).optional(),
    selectedDocumentIds: z
      .array(z.string().trim().regex(safeIdRegex, 'Invalid documentId format.'))
      .max(15)
      .optional(),
    topK: z.number().int().min(1).max(8).optional().default(5),
  })
  .strict();

function sendPhase8Error(res: Response, err: unknown) {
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
  console.error('[Phase 8 API Error]', err);
  return res.status(500).json({
    error: {
      code: 'INTERNAL_SERVER_ERROR',
      message: 'An unexpected error occurred while processing the request.',
    },
  });
}

function formatZodError(err: z.ZodError) {
  return {
    error: {
      code: 'VALIDATION_ERROR',
      message: err.issues[0]?.message || 'Request validation failed.',
      details: err.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
    },
  };
}

export function createPhase8Router(): Router {
  const router = Router();
  const phase8AiLimiter = createRateLimiter({
    windowMs: 60_000,
    maxRequests: 30,
    keyPrefix: 'phase8_ai',
    message: 'Phase 8 AI analysis rate limit reached (30 requests/min per user). Please retry shortly.',
  });
  const phase8ReadLimiter = createRateLimiter({
    windowMs: 60_000,
    maxRequests: 90,
    keyPrefix: 'phase8_read',
    message: 'Knowledge read rate limit reached. Please retry shortly.',
  });

  // 1. Advanced Multimodal Image Intelligence
  router.post(
    '/multimodal/analyze-image',
    requireFirebaseAuth,
    phase8AiLimiter,
    async (req: Request, res: Response) => {
      const parsed = analyzeImageSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json(formatZodError(parsed.error));
      }
      try {
        const result = await analyzeEquipmentImage({
          idToken: req.firebaseUser!.idToken,
          ownerUid: req.firebaseUser!.uid,
          imageBase64: parsed.data.imageBase64,
          imageMime: parsed.data.imageMime,
          fileName: parsed.data.fileName,
          imageCategory: parsed.data.imageCategory,
          equipmentId: parsed.data.equipmentId,
          technicianContext: parsed.data.technicianContext,
        });
        return res.status(201).json(result);
      } catch (err) {
        return sendPhase8Error(res, err);
      }
    }
  );

  // 2. Structured Error Log Intelligence
  router.post(
    '/multimodal/analyze-error-log',
    requireFirebaseAuth,
    phase8AiLimiter,
    async (req: Request, res: Response) => {
      const parsed = analyzeErrorLogSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json(formatZodError(parsed.error));
      }
      try {
        const result = await analyzeErrorLog({
          idToken: req.firebaseUser!.idToken,
          ownerUid: req.firebaseUser!.uid,
          rawLogs: parsed.data.rawLogs,
          equipmentId: parsed.data.equipmentId,
          manufacturer: parsed.data.manufacturer,
          model: parsed.data.model,
          includeAiSynthesis: parsed.data.includeAiSynthesis,
        });
        return res.status(201).json(result);
      } catch (err) {
        return sendPhase8Error(res, err);
      }
    }
  );

  // 2B. List persisted image & error log analyses
  router.get(
    '/multimodal/history',
    requireFirebaseAuth,
    phase8ReadLimiter,
    async (req: Request, res: Response) => {
      try {
        const history = await listAuthorizedMultimodalHistory({
          idToken: req.firebaseUser!.idToken,
          ownerUid: req.firebaseUser!.uid,
        });
        return res.json(history);
      } catch (err) {
        return sendPhase8Error(res, err);
      }
    }
  );

  // 3. Upload & Index Technical Knowledge Document (PDF, DOCX, CSV, MD, TXT)
  router.post(
    '/knowledge/upload',
    requireFirebaseAuth,
    phase8AiLimiter,
    async (req: Request, res: Response) => {
      const parsed = knowledgeUploadSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json(formatZodError(parsed.error));
      }
      try {
        const result = await uploadAndIndexKnowledgeDocument({
          idToken: req.firebaseUser!.idToken,
          ownerUid: req.firebaseUser!.uid,
          uploadedByEmail: req.firebaseUser!.email,
          title: parsed.data.title,
          manufacturer: parsed.data.manufacturer,
          equipmentModel: parsed.data.equipmentModel,
          equipmentType: parsed.data.equipmentType,
          documentType: parsed.data.documentType,
          category: parsed.data.category,
          version: parsed.data.version,
          fileName: parsed.data.fileName,
          mimeType: parsed.data.mimeType,
          format: parsed.data.format,
          contentText: parsed.data.contentText,
          pdfBase64: parsed.data.pdfBase64,
          fileBase64: parsed.data.fileBase64,
        });
        return res.status(result.duplicateDetected ? 200 : 201).json(result);
      } catch (err) {
        return sendPhase8Error(res, err);
      }
    }
  );

  // 4. List authorized Technical Knowledge Documents (owner-uploaded + built-in sample refs)
  router.get(
    '/knowledge/documents',
    requireFirebaseAuth,
    phase8ReadLimiter,
    async (req: Request, res: Response) => {
      try {
        const includeSamples = req.query.includeSamples !== 'false';
        const documents = await listAuthorizedKnowledgeDocuments({
          idToken: req.firebaseUser!.idToken,
          ownerUid: req.firebaseUser!.uid,
          includeSamples,
        });
        return res.json({ documents });
      } catch (err) {
        return sendPhase8Error(res, err);
      }
    }
  );

  // 5. Get single authorized Technical Document detail + page/section chunks
  router.get(
    '/knowledge/documents/:documentId',
    requireFirebaseAuth,
    phase8ReadLimiter,
    async (req: Request, res: Response) => {
      const docId = String(req.params.documentId || '').trim();
      if (!safeIdRegex.test(docId)) {
        return res.status(400).json({
          error: { code: 'INVALID_DOCUMENT_ID', message: 'Invalid documentId format.' },
        });
      }
      try {
        const detail = await getAuthorizedKnowledgeDocumentDetail({
          idToken: req.firebaseUser!.idToken,
          ownerUid: req.firebaseUser!.uid,
          documentId: docId,
        });
        return res.json(detail);
      } catch (err) {
        return sendPhase8Error(res, err);
      }
    }
  );

  // 6. Grounded RAG Query Engine
  router.post(
    '/knowledge/query',
    requireFirebaseAuth,
    phase8AiLimiter,
    async (req: Request, res: Response) => {
      const parsed = knowledgeQuerySchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json(formatZodError(parsed.error));
      }
      try {
        const result = await queryKnowledgeEngine({
          idToken: req.firebaseUser!.idToken,
          ownerUid: req.firebaseUser!.uid,
          query: parsed.data.query,
          equipmentId: parsed.data.equipmentId,
          manufacturer: parsed.data.manufacturer,
          equipmentModel: parsed.data.equipmentModel,
          categoryFilter: parsed.data.categoryFilter,
          selectedDocumentIds: parsed.data.selectedDocumentIds,
          topK: parsed.data.topK,
        });
        return res.json(result);
      } catch (err) {
        return sendPhase8Error(res, err);
      }
    }
  );

  // 6B. List persisted Knowledge Query history for current user
  router.get(
    '/knowledge/queries',
    requireFirebaseAuth,
    phase8ReadLimiter,
    async (req: Request, res: Response) => {
      try {
        const queries = await listAuthorizedKnowledgeQueries({
          idToken: req.firebaseUser!.idToken,
          ownerUid: req.firebaseUser!.uid,
          limit: 30,
        });
        return res.json({ queries });
      } catch (err) {
        return sendPhase8Error(res, err);
      }
    }
  );

  // 7. Get single persisted Knowledge Query by ID
  router.get(
    '/knowledge/queries/:queryId',
    requireFirebaseAuth,
    phase8ReadLimiter,
    async (req: Request, res: Response) => {
      const queryId = String(req.params.queryId || '').trim();
      if (!safeIdRegex.test(queryId)) {
        return res.status(400).json({
          error: { code: 'INVALID_QUERY_ID', message: 'Invalid queryId format.' },
        });
      }
      try {
        const queryRecord = await getAuthorizedKnowledgeQuery({
          idToken: req.firebaseUser!.idToken,
          ownerUid: req.firebaseUser!.uid,
          queryId,
        });
        return res.json({ query: queryRecord });
      } catch (err) {
        return sendPhase8Error(res, err);
      }
    }
  );

  // 8. Reindex an owned Technical Document (regenerates gemini-embedding-2 vectors & updates metadata)
  router.post(
    '/knowledge/reindex/:documentId',
    requireFirebaseAuth,
    phase8AiLimiter,
    async (req: Request, res: Response) => {
      const docId = String(req.params.documentId || '').trim();
      if (!safeIdRegex.test(docId)) {
        return res.status(400).json({
          error: { code: 'INVALID_DOCUMENT_ID', message: 'Invalid documentId format.' },
        });
      }
      try {
        const reindexed = await reindexAuthorizedKnowledgeDocument({
          idToken: req.firebaseUser!.idToken,
          ownerUid: req.firebaseUser!.uid,
          documentId: docId,
        });
        return res.json(reindexed);
      } catch (err) {
        return sendPhase8Error(res, err);
      }
    }
  );

  return router;
}
