import { z } from 'zod';

const safeIdSchema = z
  .string()
  .trim()
  .min(1, 'Identifier is required.')
  .max(128, 'Identifier cannot exceed 128 characters.')
  .regex(/^[a-zA-Z0-9_-]+$/, 'Identifier may only contain letters, numbers, hyphens, and underscores.');

export const DIAGNOSTIC_STATUSES = [
  'CONFIRMED_OBSERVATION',
  'POSSIBLE_CAUSE',
  'INSUFFICIENT_EVIDENCE',
  'REQUIRES_TECHNICIAN_INSPECTION',
  'ESCALATED',
] as const;

export type DiagnosticStatus = (typeof DIAGNOSTIC_STATUSES)[number];

export const TROUBLESHOOTING_STATUSES = [
  'READY_FOR_REVIEW',
  'INSUFFICIENT_EVIDENCE',
  'REQUIRES_TECHNICIAN_INSPECTION',
  'ESCALATED',
] as const;

export type TroubleshootingStatus = (typeof TROUBLESHOOTING_STATUSES)[number];

export const runDiagnosticSchema = z
  .object({
    faultEventId: safeIdSchema,
    includeAiSynthesis: z.boolean().optional().default(true),
    forceRegenerate: z.boolean().optional().default(false),
    uploadedDocsOnly: z.boolean().optional().default(false),
  })
  .strict();

export const runTroubleshootingSchema = z
  .object({
    diagnosticId: safeIdSchema,
    includeAiSynthesis: z.boolean().optional().default(true),
    forceRegenerate: z.boolean().optional().default(false),
    uploadedDocsOnly: z.boolean().optional().default(false),
  })
  .strict();

export const phase5PaginationSchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(25),
  offset: z.coerce.number().int().min(0).max(5000).default(0),
});
