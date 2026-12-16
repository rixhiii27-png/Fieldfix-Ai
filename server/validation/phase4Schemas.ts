import { z } from 'zod';
import { DATA_SOURCES } from './phase2Schemas.ts';

const safeIdRegex = /^[a-zA-Z0-9_-]{1,128}$/;

export const FAULT_SEVERITIES = [
  'INFORMATIONAL',
  'LOW',
  'MEDIUM',
  'HIGH',
  'CRITICAL',
] as const;

export const FAULT_EVENT_STATUSES = [
  'OBSERVED',
  'INVESTIGATING',
  'ESCALATED',
  'RESOLVED',
  'FALSE_POSITIVE',
] as const;

export const runMonitoringSchema = z
  .object({
    equipmentId: z.string().regex(safeIdRegex, 'A valid equipmentId is required.'),
    excludeSimulated: z.boolean().optional(),
    staleThresholdSeconds: z.number().int().min(30).max(86400).optional(),
  })
  .strict();

export const runFaultDetectionSchema = z
  .object({
    equipmentId: z.string().regex(safeIdRegex, 'A valid equipmentId is required.'),
    excludeSimulated: z.boolean().optional(),
    staleThresholdSeconds: z.number().int().min(30).max(86400).optional(),
    includeAiInterpretation: z.boolean().optional(),
  })
  .strict();

export const faultEventQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(25),
  offset: z.coerce.number().int().min(0).max(1000).default(0),
  equipmentId: z.string().regex(safeIdRegex).optional(),
  severity: z.string().trim().max(32).optional(),
  eventStatus: z.enum(FAULT_EVENT_STATUSES).optional(),
  status: z.string().trim().max(32).optional(),
  dataSource: z.enum(DATA_SOURCES).optional(),
  excludeSimulated: z
    .union([z.literal('true'), z.literal('false'), z.boolean()])
    .transform((v) => v === true || v === 'true')
    .optional(),
  includeLegacyAnomalies: z
    .union([z.literal('true'), z.literal('false'), z.boolean()])
    .transform((v) => v === true || v === 'true')
    .optional(),
});

export const updateFaultEventStatusSchema = z
  .object({
    eventStatus: z.enum(FAULT_EVENT_STATUSES),
    statusReason: z.string().trim().min(3).max(400).optional(),
    resolutionEvidence: z.string().trim().min(8).max(800).optional(),
  })
  .strict()
  .refine(
    (body) =>
      body.eventStatus !== 'RESOLVED' ||
      (typeof body.resolutionEvidence === 'string' && body.resolutionEvidence.trim().length >= 8),
    {
      message:
        'Marking a fault event as RESOLVED requires supporting resolutionEvidence (minimum 8 characters). Events cannot be resolved without evidence.',
      path: ['resolutionEvidence'],
    }
  );
