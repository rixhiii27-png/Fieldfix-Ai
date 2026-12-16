import { z } from 'zod';

const safeIdRegex = /^[a-zA-Z0-9_-]{1,128}$/;
const isoDateOrDateTimeRegex = /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2}))?$/;

export const RECOMMENDATION_CATEGORIES = [
  'PREVENTIVE_MAINTENANCE',
  'CONDITION_BASED_MAINTENANCE',
  'RECURRING_FAULT_REVIEW',
  'DOCUMENTATION_REVIEW',
  'TECHNICIAN_INSPECTION',
  'SAFETY_ESCALATION',
] as const;

export type MaintenanceRecommendationCategory = (typeof RECOMMENDATION_CATEGORIES)[number];

export const MAINTENANCE_PRIORITIES = ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'] as const;
export type MaintenancePriority = (typeof MAINTENANCE_PRIORITIES)[number];

export const RECOMMENDATION_STATUSES = [
  'PENDING_REVIEW',
  'SCHEDULED',
  'CONVERTED_TO_WORK_ORDER',
  'DISMISSED',
  'COMPLETED',
] as const;
export type MaintenanceRecommendationStatus = (typeof RECOMMENDATION_STATUSES)[number];

export const WORK_ORDER_APPROVAL_STATUSES = [
  'PENDING_APPROVAL',
  'APPROVED',
  'REJECTED',
] as const;
export type WorkOrderApprovalStatus = (typeof WORK_ORDER_APPROVAL_STATUSES)[number];

export const WORK_ORDER_WORK_STATUSES = [
  'DRAFT',
  'PENDING_APPROVAL',
  'APPROVED',
  'ASSIGNED',
  'IN_PROGRESS',
  'COMPLETED',
  'REJECTED',
  'CANCELLED',
  'ON_HOLD',
] as const;
export type WorkOrderWorkStatus = (typeof WORK_ORDER_WORK_STATUSES)[number];

export const runMaintenanceAgentSchema = z
  .object({
    equipmentId: z
      .string()
      .trim()
      .regex(safeIdRegex, 'equipmentId must be 1–128 alphanumeric, underscore, or hyphen characters.'),
    diagnosticId: z
      .string()
      .trim()
      .regex(safeIdRegex, 'diagnosticId must be a valid ID.')
      .optional(),
    faultEventId: z
      .string()
      .trim()
      .regex(safeIdRegex, 'faultEventId must be a valid ID.')
      .optional(),
    troubleshootingGuideId: z
      .string()
      .trim()
      .regex(safeIdRegex, 'troubleshootingGuideId must be a valid ID.')
      .optional(),
    generateWorkOrderDraft: z.boolean().optional().default(true),
    includeAiSynthesis: z.boolean().optional().default(true),
    forceRegenerate: z.boolean().optional().default(false),
    uploadedDocsOnly: z.boolean().optional().default(false),
    configuredIntervalDays: z.number().int().min(1).max(3650).optional(),
  })
  .strict();

export const updateRecommendationStatusSchema = z
  .object({
    status: z.enum(RECOMMENDATION_STATUSES),
    suggestedReviewDate: z
      .string()
      .trim()
      .regex(isoDateOrDateTimeRegex, 'suggestedReviewDate must be an ISO date (YYYY-MM-DD) or timestamp.')
      .optional(),
    notes: z.string().trim().max(400).optional(),
  })
  .strict();

export const createWorkOrderSchema = z
  .object({
    equipmentId: z.string().trim().regex(safeIdRegex, 'equipmentId must be a valid ID.'),
    recommendationId: z.string().trim().regex(safeIdRegex).optional(),
    faultEventId: z.string().trim().regex(safeIdRegex).optional(),
    diagnosticId: z.string().trim().regex(safeIdRegex).optional(),
    troubleshootingGuideId: z.string().trim().regex(safeIdRegex).optional(),
    title: z.string().trim().min(4, 'Title must be at least 4 characters.').max(180),
    description: z.string().trim().min(10, 'Description must be at least 10 characters.').max(1500),
    evidenceSummary: z.string().trim().max(1500).optional(),
    priority: z.enum(MAINTENANCE_PRIORITIES).default('MEDIUM'),
    requiredQualifications: z.array(z.string().trim().min(2).max(200)).max(8).optional(),
    requiredDocumentation: z.array(z.string().trim().min(2).max(240)).max(8).optional(),
    safetyWarnings: z.array(z.string().trim().min(2).max(300)).max(8).optional(),
    proposedDate: z
      .string()
      .trim()
      .regex(isoDateOrDateTimeRegex, 'proposedDate must be YYYY-MM-DD or ISO timestamp.')
      .optional(),
    submitForApproval: z.boolean().optional().default(true),
  })
  .strict();

export const approveWorkOrderSchema = z
  .object({
    notes: z.string().trim().max(500).optional(),
    proposedDate: z
      .string()
      .trim()
      .regex(isoDateOrDateTimeRegex, 'proposedDate must be YYYY-MM-DD or ISO timestamp.')
      .optional(),
  })
  .strict();

export const rejectWorkOrderSchema = z
  .object({
    reason: z.string().trim().min(5, 'Rejection reason must be at least 5 characters.').max(500),
  })
  .strict();

export const assignWorkOrderSchema = z
  .object({
    assignedTechnicianId: z
      .string()
      .trim()
      .min(2, 'Technician identifier or name must be at least 2 characters.')
      .max(128),
    assignedTechnicianName: z.string().trim().min(2).max(120).optional(),
    proposedDate: z
      .string()
      .trim()
      .regex(isoDateOrDateTimeRegex, 'proposedDate must be YYYY-MM-DD or ISO timestamp.')
      .optional(),
    notes: z.string().trim().max(400).optional(),
  })
  .strict();

export const updateWorkOrderStatusSchema = z
  .object({
    workStatus: z.enum(['PENDING_APPROVAL', 'IN_PROGRESS', 'ON_HOLD', 'CANCELLED']),
    notes: z.string().trim().max(500).optional(),
    proposedDate: z
      .string()
      .trim()
      .regex(isoDateOrDateTimeRegex, 'proposedDate must be YYYY-MM-DD or ISO timestamp.')
      .optional(),
  })
  .strict();

export const completeWorkOrderSchema = z
  .object({
    maintenanceType: z
      .enum([
        'PREVENTIVE_MAINTENANCE',
        'CONDITION_BASED_MAINTENANCE',
        'RECURRING_FAULT_REVIEW',
        'TECHNICIAN_INSPECTION',
        'SAFETY_ESCALATION',
        'CORRECTIVE_MAINTENANCE',
      ])
      .default('TECHNICIAN_INSPECTION'),
    workSummary: z
      .string()
      .trim()
      .min(10, 'Work performed summary must be at least 10 characters.')
      .max(1500),
    completionNotes: z
      .string()
      .trim()
      .min(5, 'Completion notes must be at least 5 characters.')
      .max(1500),
    technicianId: z.string().trim().min(2).max(128).optional(),
    supportingDocuments: z.array(z.string().trim().min(1).max(240)).max(10).optional().default([]),
    completedAt: z
      .string()
      .trim()
      .regex(isoDateOrDateTimeRegex, 'completedAt must be a valid ISO timestamp.')
      .optional(),
  })
  .strict();

export const phase6PaginationSchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(30),
  offset: z.coerce.number().int().min(0).max(5000).default(0),
});
