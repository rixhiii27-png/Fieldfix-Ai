import crypto from 'crypto';
import type { AuthenticatedFirebaseUser } from '../middleware/firebaseAuth.ts';
import {
  commitFirestoreBatch,
  createFirestoreDocument,
  getFirestoreDocument,
  queryOwnedCollection,
} from './firestoreRest.ts';
import type {
  MaintenancePriority,
  MaintenanceRecommendationRecord,
} from './maintenanceAgent.ts';
import type {
  WorkOrderApprovalStatus,
  WorkOrderWorkStatus,
} from '../validation/phase6Schemas.ts';

export type AuthorizedUserRole = 'technician' | 'manager' | 'admin';

const BOOTSTRAP_ADMIN_EMAIL = 'rixhiii27@gmail.com';

export interface Phase6WorkOrderRecord {
  workOrderId: string;
  orderCode: string;
  ownerUid: string;
  equipmentId: string;
  equipmentName: string;
  recommendationId?: string;
  faultEventId?: string;
  diagnosticId?: string;
  troubleshootingGuideId?: string;
  title: string;
  description: string;
  evidenceSummary: string;
  priority: MaintenancePriority;
  requiredQualifications: string[];
  requiredDocumentation: string[];
  safetyWarnings: string[];
  proposedDate?: string;
  assignedTechnicianId?: string;
  assignedTechnicianName?: string;
  createdBy: string;
  approvalStatus: WorkOrderApprovalStatus;
  workStatus: WorkOrderWorkStatus;
  approvedBy?: string;
  approvedByName?: string;
  approvedAt?: string;
  rejectionReason?: string;
  completionNotes?: string;
  completedBy?: string;
  completedAt?: string;
  createdAt: string;
  updatedAt: string;
}

export interface Phase6MaintenanceHistoryRecord {
  historyId: string;
  ownerUid: string;
  equipmentId: string;
  equipmentName?: string;
  workOrderId: string;
  technicianId: string;
  completedBy: string;
  maintenanceType: string;
  workSummary: string;
  maintenanceDescription: string;
  completionNotes: string;
  completedAt: string;
  completionStatus: 'completed' | 'verified' | 'escalated' | 'cancelled';
  supportingDocuments: string[];
  relatedFaultEvents: string[];
  createdAt: string;
}

export interface AuditLogRecord {
  auditId: string;
  ownerUid: string;
  userId: string;
  userRole: AuthorizedUserRole;
  action: string;
  resourceType: 'WORK_ORDER' | 'MAINTENANCE_RECOMMENDATION' | 'MAINTENANCE_HISTORY';
  resourceId: string;
  previousStatus: string;
  newStatus: string;
  notes?: string;
  timestamp: string;
  createdAt: string;
}

function makeHttpError(status: number, code: string, message: string): Error & {
  status: number;
  code: string;
} {
  const err = new Error(message) as Error & { status: number; code: string };
  err.status = status;
  err.code = code;
  return err;
}

export function normalizeStoredWorkOrder(raw: Record<string, unknown>): Phase6WorkOrderRecord {
  const workOrderId = String(raw.workOrderId || raw.id || '');
  const rawPriority = String(raw.priorityLevel || raw.priority || 'MEDIUM').toUpperCase();
  const priority: MaintenancePriority =
    rawPriority === 'CRITICAL' ||
    rawPriority === 'HIGH' ||
    rawPriority === 'MEDIUM' ||
    rawPriority === 'LOW'
      ? rawPriority
      : 'MEDIUM';

  const rawApproval = String(raw.workApprovalStatus || raw.approvalStatus || 'PENDING_APPROVAL').toUpperCase();
  const approvalStatus: WorkOrderApprovalStatus =
    rawApproval === 'APPROVED'
      ? 'APPROVED'
      : rawApproval === 'REJECTED'
        ? 'REJECTED'
        : 'PENDING_APPROVAL';

  const rawWorkStatus = String(raw.workStatus || '').toUpperCase();
  let workStatus: WorkOrderWorkStatus;
  if (
    [
      'DRAFT',
      'PENDING_APPROVAL',
      'APPROVED',
      'ASSIGNED',
      'IN_PROGRESS',
      'COMPLETED',
      'REJECTED',
      'CANCELLED',
      'ON_HOLD',
    ].includes(rawWorkStatus)
  ) {
    workStatus = rawWorkStatus as WorkOrderWorkStatus;
  } else {
    const legacy = String(raw.status || 'open').toLowerCase();
    if (legacy === 'completed') workStatus = 'COMPLETED';
    else if (legacy === 'in_progress') workStatus = 'IN_PROGRESS';
    else if (approvalStatus === 'APPROVED') workStatus = 'APPROVED';
    else if (approvalStatus === 'REJECTED') workStatus = 'REJECTED';
    else workStatus = 'PENDING_APPROVAL';
  }

  return {
    workOrderId,
    orderCode: String(raw.orderCode || `WO-${workOrderId.slice(-5).toUpperCase()}`),
    ownerUid: String(raw.ownerUid || ''),
    equipmentId: String(raw.equipmentId || raw.assetId || ''),
    equipmentName: String(raw.equipmentName || raw.assetName || raw.equipmentId || 'Unknown Equipment'),
    ...(typeof raw.recommendationId === 'string' && raw.recommendationId
      ? { recommendationId: raw.recommendationId }
      : {}),
    ...(typeof raw.faultEventId === 'string' && raw.faultEventId
      ? { faultEventId: raw.faultEventId }
      : {}),
    ...(typeof raw.diagnosticId === 'string' && raw.diagnosticId
      ? { diagnosticId: raw.diagnosticId }
      : {}),
    ...(typeof raw.troubleshootingGuideId === 'string' && raw.troubleshootingGuideId
      ? { troubleshootingGuideId: raw.troubleshootingGuideId }
      : {}),
    title: String(raw.title || 'Maintenance Work Order'),
    description: String(raw.description || raw.taskDescription || ''),
    evidenceSummary: String(raw.evidenceSummary || ''),
    priority,
    requiredQualifications: Array.isArray(raw.requiredQualifications)
      ? (raw.requiredQualifications as string[])
      : [],
    requiredDocumentation: Array.isArray(raw.requiredDocumentation)
      ? (raw.requiredDocumentation as string[])
      : [],
    safetyWarnings: Array.isArray(raw.safetyWarnings) ? (raw.safetyWarnings as string[]) : [],
    ...(typeof raw.proposedDate === 'string' && raw.proposedDate
      ? { proposedDate: raw.proposedDate }
      : typeof raw.dueDate === 'string' && raw.dueDate
        ? { proposedDate: raw.dueDate }
        : {}),
    ...(typeof raw.assignedTechnicianId === 'string' && raw.assignedTechnicianId
      ? { assignedTechnicianId: raw.assignedTechnicianId }
      : typeof raw.assignedTechnician === 'string' && raw.assignedTechnician
        ? { assignedTechnicianId: raw.assignedTechnician }
        : {}),
    ...(typeof raw.assignedTechnicianName === 'string' && raw.assignedTechnicianName
      ? { assignedTechnicianName: raw.assignedTechnicianName }
      : {}),
    createdBy: String(raw.createdBy || (raw.source === 'agent_proposal' ? 'Maintenance Agent' : 'Operator')),
    approvalStatus,
    workStatus,
    ...(typeof raw.approvedBy === 'string' && raw.approvedBy ? { approvedBy: raw.approvedBy } : {}),
    ...(typeof raw.approvedByName === 'string' && raw.approvedByName
      ? { approvedByName: raw.approvedByName }
      : {}),
    ...(typeof raw.approvedAt === 'string' && raw.approvedAt ? { approvedAt: raw.approvedAt } : {}),
    ...(typeof raw.rejectionReason === 'string' && raw.rejectionReason
      ? { rejectionReason: raw.rejectionReason }
      : {}),
    ...(typeof raw.completionNotes === 'string' && raw.completionNotes
      ? { completionNotes: raw.completionNotes }
      : {}),
    ...(typeof raw.completedBy === 'string' && raw.completedBy
      ? { completedBy: raw.completedBy }
      : {}),
    ...(typeof raw.completedAt === 'string' && raw.completedAt
      ? { completedAt: raw.completedAt }
      : {}),
    createdAt: String(raw.createdAt || new Date().toISOString()),
    updatedAt: String(raw.updatedAt || raw.createdAt || new Date().toISOString()),
  };
}

export function normalizeStoredMaintenanceHistory(
  raw: Record<string, unknown>
): Phase6MaintenanceHistoryRecord {
  return {
    historyId: String(raw.historyId || raw.id || ''),
    ownerUid: String(raw.ownerUid || ''),
    equipmentId: String(raw.equipmentId || ''),
    ...(typeof raw.equipmentName === 'string' ? { equipmentName: raw.equipmentName } : {}),
    workOrderId: String(raw.workOrderId || ''),
    technicianId: String(raw.technicianId || raw.completedBy || ''),
    completedBy: String(raw.completedBy || raw.technicianId || ''),
    maintenanceType: String(raw.maintenanceType || 'MAINTENANCE'),
    workSummary: String(raw.workSummary || raw.maintenanceDescription || ''),
    maintenanceDescription: String(raw.maintenanceDescription || raw.workSummary || ''),
    completionNotes: String(raw.completionNotes || ''),
    completedAt: String(raw.completedAt || raw.createdAt || ''),
    completionStatus:
      raw.completionStatus === 'verified' ||
      raw.completionStatus === 'escalated' ||
      raw.completionStatus === 'cancelled'
        ? raw.completionStatus
        : 'completed',
    supportingDocuments: Array.isArray(raw.supportingDocuments)
      ? (raw.supportingDocuments as string[])
      : [],
    relatedFaultEvents: Array.isArray(raw.relatedFaultEvents)
      ? (raw.relatedFaultEvents as string[])
      : [],
    createdAt: String(raw.createdAt || new Date().toISOString()),
  };
}

export function normalizeStoredAuditLog(raw: Record<string, unknown>): AuditLogRecord {
  return {
    auditId: String(raw.auditId || raw.id || ''),
    ownerUid: String(raw.ownerUid || ''),
    userId: String(raw.userId || ''),
    userRole:
      raw.userRole === 'admin' || raw.userRole === 'manager' ? raw.userRole : 'technician',
    action: String(raw.action || ''),
    resourceType:
      raw.resourceType === 'MAINTENANCE_RECOMMENDATION' ||
      raw.resourceType === 'MAINTENANCE_HISTORY'
        ? raw.resourceType
        : 'WORK_ORDER',
    resourceId: String(raw.resourceId || ''),
    previousStatus: String(raw.previousStatus || ''),
    newStatus: String(raw.newStatus || ''),
    ...(typeof raw.notes === 'string' && raw.notes ? { notes: raw.notes } : {}),
    timestamp: String(raw.timestamp || raw.createdAt || ''),
    createdAt: String(raw.createdAt || raw.timestamp || ''),
  };
}

/**
 * Resolves authoritative user role from Firestore /users/{uid} (never trusting client headers).
 * Bootstrapped admin email always resolves to 'admin'.
 */
export async function resolveAuthorizedUserRole(
  user: AuthenticatedFirebaseUser
): Promise<AuthorizedUserRole> {
  if (user.email && user.email.toLowerCase() === BOOTSTRAP_ADMIN_EMAIL) {
    return 'admin';
  }
  const profile = await getFirestoreDocument<Record<string, unknown>>(
    user.idToken,
    'users',
    user.uid
  ).catch(() => null);
  const role = String(profile?.role || '').toLowerCase();
  if (role === 'admin') return 'admin';
  if (role === 'manager') return 'manager';
  return 'technician';
}

/**
 * Pure RBAC + State-Machine Guard: Approving or Rejecting a Work Order.
 * CRITICAL: AI agents can NEVER approve or reject their own work orders.
 * Only an authenticated human with role 'manager' or 'admin' may approve/reject.
 */
export function assertHumanApprovalAllowed(params: {
  actorType: 'HUMAN' | 'AI_AGENT';
  userRole: AuthorizedUserRole;
  currentApprovalStatus: WorkOrderApprovalStatus;
  currentWorkStatus: WorkOrderWorkStatus;
  action: 'APPROVE' | 'REJECT';
}): void {
  if (params.actorType !== 'HUMAN') {
    throw makeHttpError(
      403,
      'AI_APPROVAL_FORBIDDEN',
      'AI agents are strictly prohibited from approving or rejecting work orders. Human authorization is required.'
    );
  }
  if (params.userRole !== 'manager' && params.userRole !== 'admin') {
    throw makeHttpError(
      403,
      'INSUFFICIENT_ROLE',
      `Role '${params.userRole}' is not permitted to ${params.action.toLowerCase()} work orders. Manager or Admin role is required.`
    );
  }
  if (params.currentApprovalStatus !== 'PENDING_APPROVAL') {
    throw makeHttpError(
      409,
      'INVALID_STATE_TRANSITION',
      `Work order approval status is already '${params.currentApprovalStatus}' and cannot be ${params.action.toLowerCase()}d again.`
    );
  }
  if (params.currentWorkStatus !== 'DRAFT' && params.currentWorkStatus !== 'PENDING_APPROVAL') {
    throw makeHttpError(
      409,
      'INVALID_STATE_TRANSITION',
      `Work order in state '${params.currentWorkStatus}' cannot be ${params.action.toLowerCase()}d.`
    );
  }
}

/**
 * Pure RBAC + State-Machine Guard: Assigning a Technician.
 */
export function assertTechnicianAssignmentAllowed(params: {
  actorType: 'HUMAN' | 'AI_AGENT';
  userRole: AuthorizedUserRole;
  currentApprovalStatus: WorkOrderApprovalStatus;
  currentWorkStatus: WorkOrderWorkStatus;
}): void {
  if (params.actorType !== 'HUMAN') {
    throw makeHttpError(
      403,
      'AI_ASSIGNMENT_FORBIDDEN',
      'AI agents cannot assign technicians to work orders.'
    );
  }
  if (params.userRole !== 'manager' && params.userRole !== 'admin') {
    throw makeHttpError(
      403,
      'INSUFFICIENT_ROLE',
      `Role '${params.userRole}' cannot assign technicians. Manager or Admin role is required.`
    );
  }
  if (params.currentApprovalStatus !== 'APPROVED') {
    throw makeHttpError(
      409,
      'WORK_ORDER_NOT_APPROVED',
      'A work order must be APPROVED by an authorized human before assigning a technician.'
    );
  }
  if (!['APPROVED', 'ASSIGNED', 'ON_HOLD'].includes(params.currentWorkStatus)) {
    throw makeHttpError(
      409,
      'INVALID_STATE_TRANSITION',
      `Cannot assign technician while work order status is '${params.currentWorkStatus}'.`
    );
  }
}

/**
 * Pure RBAC + State-Machine Guard: Status Transition (excluding approve/reject/complete).
 */
export function assertWorkOrderStatusTransitionAllowed(params: {
  actorType: 'HUMAN' | 'AI_AGENT';
  userRole: AuthorizedUserRole;
  userId: string;
  workOrder: Phase6WorkOrderRecord;
  nextStatus: 'PENDING_APPROVAL' | 'IN_PROGRESS' | 'ON_HOLD' | 'CANCELLED';
}): void {
  if (params.actorType !== 'HUMAN') {
    throw makeHttpError(403, 'AI_TRANSITION_FORBIDDEN', 'AI agents cannot alter work order status.');
  }

  const cur = params.workOrder.workStatus;
  if (['COMPLETED', 'REJECTED', 'CANCELLED'].includes(cur)) {
    throw makeHttpError(
      409,
      'TERMINAL_STATE_LOCKED',
      `Work order is already in terminal state '${cur}' and cannot be transitioned.`
    );
  }

  if (params.nextStatus === 'PENDING_APPROVAL') {
    if (cur !== 'DRAFT') {
      throw makeHttpError(
        409,
        'INVALID_STATE_TRANSITION',
        `Only DRAFT work orders can be submitted to PENDING_APPROVAL (current: '${cur}').`
      );
    }
    return;
  }

  if (params.nextStatus === 'CANCELLED') {
    if (params.userRole !== 'manager' && params.userRole !== 'admin') {
      throw makeHttpError(
        403,
        'INSUFFICIENT_ROLE',
        'Only a Manager or Admin can cancel a work order.'
      );
    }
    return;
  }

  // IN_PROGRESS or ON_HOLD require prior human approval
  if (params.workOrder.approvalStatus !== 'APPROVED') {
    throw makeHttpError(
      409,
      'WORK_ORDER_NOT_APPROVED',
      `Cannot transition to '${params.nextStatus}' until the work order has been APPROVED by a manager or admin.`
    );
  }

  const isPrivileged = params.userRole === 'manager' || params.userRole === 'admin';
  const isAssignedTech =
    Boolean(params.workOrder.assignedTechnicianId) &&
    params.workOrder.assignedTechnicianId === params.userId;

  if (!isPrivileged && !isAssignedTech && params.workOrder.ownerUid !== params.userId) {
    throw makeHttpError(
      403,
      'INSUFFICIENT_ROLE',
      'Only an authorized Manager/Admin or the assigned technician can update active work progress.'
    );
  }
}

/**
 * Pure RBAC + State-Machine Guard: Completing a Work Order and Creating Maintenance History.
 */
export function assertHumanCompletionAllowed(params: {
  actorType: 'HUMAN' | 'AI_AGENT';
  userRole: AuthorizedUserRole;
  userId: string;
  workOrder: Phase6WorkOrderRecord;
}): void {
  if (params.actorType !== 'HUMAN') {
    throw makeHttpError(
      403,
      'AI_COMPLETION_FORBIDDEN',
      'AI agents cannot mark work orders completed or fabricate maintenance history.'
    );
  }
  if (params.workOrder.approvalStatus !== 'APPROVED') {
    throw makeHttpError(
      409,
      'WORK_ORDER_NOT_APPROVED',
      'Unapproved or draft work orders cannot be completed. Explicit human approval is required first.'
    );
  }
  if (!['APPROVED', 'ASSIGNED', 'IN_PROGRESS'].includes(params.workOrder.workStatus)) {
    throw makeHttpError(
      409,
      'INVALID_STATE_TRANSITION',
      `Work order in state '${params.workOrder.workStatus}' cannot be marked completed.`
    );
  }
  const isPrivileged = params.userRole === 'manager' || params.userRole === 'admin';
  const isAssignedTech =
    Boolean(params.workOrder.assignedTechnicianId) &&
    params.workOrder.assignedTechnicianId === params.userId;
  if (!isPrivileged && !isAssignedTech) {
    throw makeHttpError(
      403,
      'INSUFFICIENT_ROLE',
      'Completion requires an authorized Manager/Admin or the assigned technician.'
    );
  }
}

function makeAuditDoc(params: {
  ownerUid: string;
  userId: string;
  userRole: AuthorizedUserRole;
  action: string;
  resourceType: AuditLogRecord['resourceType'];
  resourceId: string;
  previousStatus: string;
  newStatus: string;
  notes?: string;
}): { auditId: string; data: Record<string, unknown> } {
  const auditId = `aud_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
  return {
    auditId,
    data: {
      auditId,
      ownerUid: params.ownerUid,
      userId: params.userId,
      userRole: params.userRole,
      action: params.action,
      resourceType: params.resourceType,
      resourceId: params.resourceId,
      previousStatus: params.previousStatus,
      newStatus: params.newStatus,
      ...(params.notes ? { notes: params.notes.slice(0, 500) } : {}),
      timestamp: new Date().toISOString(),
    },
  };
}

/**
 * Creates a new Work Order Draft (strictly unapproved; records audit log atomically).
 */
export async function createWorkOrderDraft(params: {
  user: AuthenticatedFirebaseUser;
  userRole: AuthorizedUserRole;
  equipmentId: string;
  recommendationId?: string;
  faultEventId?: string;
  diagnosticId?: string;
  troubleshootingGuideId?: string;
  title: string;
  description: string;
  evidenceSummary?: string;
  priority: MaintenancePriority;
  requiredQualifications?: string[];
  requiredDocumentation?: string[];
  safetyWarnings?: string[];
  proposedDate?: string;
  submitForApproval?: boolean;
}): Promise<{ workOrder: Phase6WorkOrderRecord; auditId: string }> {
  const eq = await getFirestoreDocument<Record<string, unknown>>(
    params.user.idToken,
    'equipment',
    params.equipmentId
  );
  if (!eq) {
    throw makeHttpError(404, 'EQUIPMENT_NOT_FOUND', `Equipment '${params.equipmentId}' was not found.`);
  }
  if (eq.ownerUid !== params.user.uid) {
    throw makeHttpError(403, 'FORBIDDEN', 'You do not have permission to create work orders for this equipment.');
  }

  const equipmentName = String(eq.equipmentName || eq.name || params.equipmentId);
  const workOrderId = `wo_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
  const orderCode = `WO-${String(Date.now()).slice(-5)}`;
  const initialWorkStatus: WorkOrderWorkStatus =
    params.submitForApproval === false ? 'DRAFT' : 'PENDING_APPROVAL';

  const woPayload: Record<string, unknown> = {
    workOrderId,
    orderCode,
    ownerUid: params.user.uid,
    equipmentId: params.equipmentId,
    assetId: params.equipmentId,
    equipmentName,
    assetName: equipmentName,
    ...(params.recommendationId ? { recommendationId: params.recommendationId } : {}),
    ...(params.faultEventId ? { faultEventId: params.faultEventId } : {}),
    ...(params.diagnosticId ? { diagnosticId: params.diagnosticId } : {}),
    ...(params.troubleshootingGuideId
      ? { troubleshootingGuideId: params.troubleshootingGuideId }
      : {}),
    title: params.title,
    description: params.description,
    evidenceSummary: params.evidenceSummary || 'Operator-submitted maintenance case.',
    priority: params.priority.toLowerCase(),
    priorityLevel: params.priority,
    requiredQualifications: params.requiredQualifications || ['Authorized Renewable Energy Technician'],
    requiredDocumentation: params.requiredDocumentation || [],
    safetyWarnings:
      params.safetyWarnings && params.safetyWarnings.length > 0
        ? params.safetyWarnings
        : [
            'Verify LOTO and OEM safety documentation before any physical intervention. Never bypass electrical or BMS protections.',
          ],
    ...(params.proposedDate
      ? { proposedDate: params.proposedDate, dueDate: params.proposedDate }
      : {}),
    createdBy: params.user.displayName || params.user.email || params.user.uid,
    approvalStatus: 'pending',
    workApprovalStatus: 'PENDING_APPROVAL',
    workStatus: initialWorkStatus,
    status: 'open',
    source: params.recommendationId ? 'agent_proposal' : 'manual',
    assignedRole: 'manager',
  };

  const audit = makeAuditDoc({
    ownerUid: params.user.uid,
    userId: params.user.uid,
    userRole: params.userRole,
    action: 'WORK_ORDER_CREATED',
    resourceType: 'WORK_ORDER',
    resourceId: workOrderId,
    previousStatus: 'NONE',
    newStatus: initialWorkStatus,
    notes: `Work order ${orderCode} created for ${equipmentName}.`,
  });

  await commitFirestoreBatch(params.user.idToken, [
    {
      type: 'create',
      collection: 'workOrders',
      docId: workOrderId,
      data: woPayload,
      serverTimestampFields: ['createdAt', 'updatedAt'],
    },
    {
      type: 'create',
      collection: 'auditLogs',
      docId: audit.auditId,
      data: audit.data,
      serverTimestampFields: ['createdAt'],
    },
  ]);

  const saved = await getFirestoreDocument<Record<string, unknown>>(
    params.user.idToken,
    'workOrders',
    workOrderId
  );
  if (!saved) {
    throw makeHttpError(500, 'READ_AFTER_WRITE_FAILED', 'Work order created but could not be read back.');
  }

  return {
    workOrder: normalizeStoredWorkOrder(saved),
    auditId: audit.auditId,
  };
}

async function loadOwnedWorkOrder(
  user: AuthenticatedFirebaseUser,
  workOrderId: string
): Promise<Phase6WorkOrderRecord> {
  const doc = await getFirestoreDocument<Record<string, unknown>>(
    user.idToken,
    'workOrders',
    workOrderId
  );
  if (!doc) {
    throw makeHttpError(404, 'WORK_ORDER_NOT_FOUND', `Work order '${workOrderId}' was not found.`);
  }
  if (doc.ownerUid !== user.uid) {
    throw makeHttpError(403, 'FORBIDDEN', 'You do not have permission to access this work order.');
  }
  return normalizeStoredWorkOrder(doc);
}

/**
 * Atomic Human Approval (Manager/Admin ONLY).
 */
export async function approveWorkOrderAction(params: {
  user: AuthenticatedFirebaseUser;
  userRole: AuthorizedUserRole;
  workOrderId: string;
  notes?: string;
  proposedDate?: string;
}): Promise<{ workOrder: Phase6WorkOrderRecord; auditId: string }> {
  const current = await loadOwnedWorkOrder(params.user, params.workOrderId);
  assertHumanApprovalAllowed({
    actorType: 'HUMAN',
    userRole: params.userRole,
    currentApprovalStatus: current.approvalStatus,
    currentWorkStatus: current.workStatus,
    action: 'APPROVE',
  });

  const audit = makeAuditDoc({
    ownerUid: current.ownerUid,
    userId: params.user.uid,
    userRole: params.userRole,
    action: 'WORK_ORDER_APPROVED',
    resourceType: 'WORK_ORDER',
    resourceId: current.workOrderId,
    previousStatus: current.workStatus,
    newStatus: 'APPROVED',
    notes: params.notes || `Approved by ${params.user.displayName} (${params.userRole}).`,
  });

  const updates: Record<string, unknown> = {
    approvalStatus: 'approved',
    workApprovalStatus: 'APPROVED',
    workStatus: 'APPROVED',
    approvedBy: params.user.uid,
    approvedByName: params.user.displayName || params.user.email,
    ...(params.proposedDate
      ? { proposedDate: params.proposedDate, dueDate: params.proposedDate }
      : {}),
  };

  await commitFirestoreBatch(params.user.idToken, [
    {
      type: 'update',
      collection: 'workOrders',
      docId: current.workOrderId,
      updates,
      serverTimestampFields: ['approvedAt', 'updatedAt'],
    },
    {
      type: 'create',
      collection: 'auditLogs',
      docId: audit.auditId,
      data: audit.data,
      serverTimestampFields: ['createdAt'],
    },
  ]);

  const updated = await loadOwnedWorkOrder(params.user, current.workOrderId);
  return { workOrder: updated, auditId: audit.auditId };
}

/**
 * Atomic Human Rejection (Manager/Admin ONLY).
 */
export async function rejectWorkOrderAction(params: {
  user: AuthenticatedFirebaseUser;
  userRole: AuthorizedUserRole;
  workOrderId: string;
  reason: string;
}): Promise<{ workOrder: Phase6WorkOrderRecord; auditId: string }> {
  const current = await loadOwnedWorkOrder(params.user, params.workOrderId);
  assertHumanApprovalAllowed({
    actorType: 'HUMAN',
    userRole: params.userRole,
    currentApprovalStatus: current.approvalStatus,
    currentWorkStatus: current.workStatus,
    action: 'REJECT',
  });

  const audit = makeAuditDoc({
    ownerUid: current.ownerUid,
    userId: params.user.uid,
    userRole: params.userRole,
    action: 'WORK_ORDER_REJECTED',
    resourceType: 'WORK_ORDER',
    resourceId: current.workOrderId,
    previousStatus: current.workStatus,
    newStatus: 'REJECTED',
    notes: params.reason,
  });

  await commitFirestoreBatch(params.user.idToken, [
    {
      type: 'update',
      collection: 'workOrders',
      docId: current.workOrderId,
      updates: {
        approvalStatus: 'rejected',
        workApprovalStatus: 'REJECTED',
        workStatus: 'REJECTED',
        approvedBy: params.user.uid,
        approvedByName: params.user.displayName || params.user.email,
        rejectionReason: params.reason,
      },
      serverTimestampFields: ['approvedAt', 'updatedAt'],
    },
    {
      type: 'create',
      collection: 'auditLogs',
      docId: audit.auditId,
      data: audit.data,
      serverTimestampFields: ['createdAt'],
    },
  ]);

  const updated = await loadOwnedWorkOrder(params.user, current.workOrderId);
  return { workOrder: updated, auditId: audit.auditId };
}

/**
 * Atomic Technician Assignment & Schedule Update (Manager/Admin ONLY, after approval).
 */
export async function assignWorkOrderAction(params: {
  user: AuthenticatedFirebaseUser;
  userRole: AuthorizedUserRole;
  workOrderId: string;
  assignedTechnicianId: string;
  assignedTechnicianName?: string;
  proposedDate?: string;
  notes?: string;
}): Promise<{ workOrder: Phase6WorkOrderRecord; auditId: string }> {
  const current = await loadOwnedWorkOrder(params.user, params.workOrderId);
  assertTechnicianAssignmentAllowed({
    actorType: 'HUMAN',
    userRole: params.userRole,
    currentApprovalStatus: current.approvalStatus,
    currentWorkStatus: current.workStatus,
  });

  const audit = makeAuditDoc({
    ownerUid: current.ownerUid,
    userId: params.user.uid,
    userRole: params.userRole,
    action: 'WORK_ORDER_ASSIGNED',
    resourceType: 'WORK_ORDER',
    resourceId: current.workOrderId,
    previousStatus: current.workStatus,
    newStatus: 'ASSIGNED',
    notes:
      params.notes ||
      `Assigned technician ${params.assignedTechnicianName || params.assignedTechnicianId}${params.proposedDate ? ` · Scheduled ${params.proposedDate}` : ''}.`,
  });

  await commitFirestoreBatch(params.user.idToken, [
    {
      type: 'update',
      collection: 'workOrders',
      docId: current.workOrderId,
      updates: {
        assignedTechnicianId: params.assignedTechnicianId,
        assignedTechnician: params.assignedTechnicianId,
        ...(params.assignedTechnicianName
          ? { assignedTechnicianName: params.assignedTechnicianName }
          : {}),
        workStatus: 'ASSIGNED',
        assignedRole: 'technician',
        ...(params.proposedDate
          ? { proposedDate: params.proposedDate, dueDate: params.proposedDate }
          : {}),
      },
      serverTimestampFields: ['updatedAt'],
    },
    {
      type: 'create',
      collection: 'auditLogs',
      docId: audit.auditId,
      data: audit.data,
      serverTimestampFields: ['createdAt'],
    },
  ]);

  const updated = await loadOwnedWorkOrder(params.user, current.workOrderId);
  return { workOrder: updated, auditId: audit.auditId };
}

/**
 * Atomic Work Order Status Transition (PENDING_APPROVAL, IN_PROGRESS, ON_HOLD, CANCELLED).
 */
export async function updateWorkOrderStatusAction(params: {
  user: AuthenticatedFirebaseUser;
  userRole: AuthorizedUserRole;
  workOrderId: string;
  workStatus: 'PENDING_APPROVAL' | 'IN_PROGRESS' | 'ON_HOLD' | 'CANCELLED';
  notes?: string;
  proposedDate?: string;
}): Promise<{ workOrder: Phase6WorkOrderRecord; auditId: string }> {
  const current = await loadOwnedWorkOrder(params.user, params.workOrderId);
  assertWorkOrderStatusTransitionAllowed({
    actorType: 'HUMAN',
    userRole: params.userRole,
    userId: params.user.uid,
    workOrder: current,
    nextStatus: params.workStatus,
  });

  const legacyStatus =
    params.workStatus === 'IN_PROGRESS'
      ? 'in_progress'
      : params.workStatus === 'ON_HOLD'
        ? 'pending_verification'
        : 'open';

  const audit = makeAuditDoc({
    ownerUid: current.ownerUid,
    userId: params.user.uid,
    userRole: params.userRole,
    action: `WORK_ORDER_STATUS_${params.workStatus}`,
    resourceType: 'WORK_ORDER',
    resourceId: current.workOrderId,
    previousStatus: current.workStatus,
    newStatus: params.workStatus,
    notes: params.notes || `Status updated to ${params.workStatus}.`,
  });

  await commitFirestoreBatch(params.user.idToken, [
    {
      type: 'update',
      collection: 'workOrders',
      docId: current.workOrderId,
      updates: {
        workStatus: params.workStatus,
        status: legacyStatus,
        ...(params.proposedDate
          ? { proposedDate: params.proposedDate, dueDate: params.proposedDate }
          : {}),
      },
      serverTimestampFields: ['updatedAt'],
    },
    {
      type: 'create',
      collection: 'auditLogs',
      docId: audit.auditId,
      data: audit.data,
      serverTimestampFields: ['createdAt'],
    },
  ]);

  const updated = await loadOwnedWorkOrder(params.user, current.workOrderId);
  return { workOrder: updated, auditId: audit.auditId };
}

/**
 * Atomic Work Order Completion + Immutable Maintenance History Record + Audit Log.
 * Strictly requires an authorized human on an APPROVED work order.
 */
export async function completeWorkOrderAction(params: {
  user: AuthenticatedFirebaseUser;
  userRole: AuthorizedUserRole;
  workOrderId: string;
  maintenanceType: string;
  workSummary: string;
  completionNotes: string;
  technicianId?: string;
  supportingDocuments?: string[];
  completedAt?: string;
}): Promise<{
  workOrder: Phase6WorkOrderRecord;
  maintenanceHistory: Phase6MaintenanceHistoryRecord;
  auditId: string;
}> {
  const current = await loadOwnedWorkOrder(params.user, params.workOrderId);
  assertHumanCompletionAllowed({
    actorType: 'HUMAN',
    userRole: params.userRole,
    userId: params.user.uid,
    workOrder: current,
  });

  const completedAtIso = params.completedAt || new Date().toISOString();
  const historyId = `hist_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
  const technicianId =
    params.technicianId ||
    current.assignedTechnicianId ||
    params.user.displayName ||
    params.user.email ||
    params.user.uid;

  const historyPayload: Record<string, unknown> = {
    historyId,
    ownerUid: current.ownerUid,
    equipmentId: current.equipmentId,
    equipmentName: current.equipmentName,
    workOrderId: current.workOrderId,
    technicianId,
    completedBy: params.user.displayName || params.user.email || params.user.uid,
    maintenanceType: params.maintenanceType,
    workSummary: params.workSummary,
    maintenanceDescription: `${params.workSummary} — Notes: ${params.completionNotes}`.slice(0, 1500),
    completionNotes: params.completionNotes,
    completedAt: completedAtIso,
    completionStatus: 'completed',
    supportingDocuments: (params.supportingDocuments || []).slice(0, 10),
    relatedFaultEvents: current.faultEventId ? [current.faultEventId] : [],
  };

  const audit = makeAuditDoc({
    ownerUid: current.ownerUid,
    userId: params.user.uid,
    userRole: params.userRole,
    action: 'WORK_ORDER_COMPLETED',
    resourceType: 'WORK_ORDER',
    resourceId: current.workOrderId,
    previousStatus: current.workStatus,
    newStatus: 'COMPLETED',
    notes: `Completed by ${params.user.displayName || params.user.uid}; maintenanceHistory ${historyId} recorded.`,
  });

  await commitFirestoreBatch(params.user.idToken, [
    {
      type: 'update',
      collection: 'workOrders',
      docId: current.workOrderId,
      updates: {
        workStatus: 'COMPLETED',
        status: 'completed',
        completionNotes: params.completionNotes,
        completedBy: params.user.uid,
        completedAt: completedAtIso,
      },
      serverTimestampFields: ['updatedAt'],
    },
    {
      type: 'create',
      collection: 'maintenanceHistory',
      docId: historyId,
      data: historyPayload,
      serverTimestampFields: ['createdAt'],
    },
    {
      type: 'create',
      collection: 'auditLogs',
      docId: audit.auditId,
      data: audit.data,
      serverTimestampFields: ['createdAt'],
    },
  ]);

  const [updatedWo, savedHistory] = await Promise.all([
    loadOwnedWorkOrder(params.user, current.workOrderId),
    getFirestoreDocument<Record<string, unknown>>(params.user.idToken, 'maintenanceHistory', historyId),
  ]);

  return {
    workOrder: updatedWo,
    maintenanceHistory: savedHistory
      ? normalizeStoredMaintenanceHistory(savedHistory)
      : normalizeStoredMaintenanceHistory({ ...historyPayload, createdAt: completedAtIso }),
    auditId: audit.auditId,
  };
}

/**
 * Computes genuine scheduling & overview metrics from persisted Firestore records.
 * Never fabricates due dates or scheduled counts.
 */
export function computeMaintenanceOverview(params: {
  recommendations: MaintenanceRecommendationRecord[];
  workOrders: Phase6WorkOrderRecord[];
  maintenanceHistory: Phase6MaintenanceHistoryRecord[];
  nowMs?: number;
}) {
  const nowMs = params.nowMs ?? Date.now();
  const isOverdueDate = (dateStr?: string | null) => {
    if (!dateStr) return false;
    const parsed = Date.parse(dateStr.length === 10 ? `${dateStr}T23:59:59Z` : dateStr);
    return Number.isFinite(parsed) && parsed < nowMs;
  };
  const isUpcomingDate = (dateStr?: string | null) => {
    if (!dateStr) return false;
    const parsed = Date.parse(dateStr.length === 10 ? `${dateStr}T23:59:59Z` : dateStr);
    return Number.isFinite(parsed) && parsed >= nowMs;
  };

  const pendingRecommendations = params.recommendations.filter(
    (r) => r.status === 'PENDING_REVIEW' || r.status === 'SCHEDULED'
  );
  const recurringIssues = params.recommendations.filter((r) => r.isRecurringIssue);
  const unresolvedHighPriority = params.workOrders.filter(
    (w) =>
      (w.priority === 'HIGH' || w.priority === 'CRITICAL') &&
      !['COMPLETED', 'REJECTED', 'CANCELLED'].includes(w.workStatus)
  );

  const pendingApprovals = params.workOrders.filter(
    (w) => w.approvalStatus === 'PENDING_APPROVAL' && !['CANCELLED', 'REJECTED'].includes(w.workStatus)
  );
  const approvedWorkOrders = params.workOrders.filter(
    (w) => w.workStatus === 'APPROVED' || w.workStatus === 'ASSIGNED'
  );
  const inProgressWorkOrders = params.workOrders.filter((w) => w.workStatus === 'IN_PROGRESS');
  const completedWorkOrders = params.workOrders.filter((w) => w.workStatus === 'COMPLETED');

  const overdueWorkOrders = params.workOrders.filter(
    (w) =>
      !['COMPLETED', 'REJECTED', 'CANCELLED'].includes(w.workStatus) &&
      isOverdueDate(w.proposedDate)
  );
  const overdueRecommendations = pendingRecommendations.filter((r) =>
    isOverdueDate(r.suggestedReviewDate)
  );
  const upcomingScheduled = params.workOrders.filter(
    (w) =>
      ['APPROVED', 'ASSIGNED', 'IN_PROGRESS'].includes(w.workStatus) &&
      isUpcomingDate(w.proposedDate)
  );

  return {
    totalRecommendations: params.recommendations.length,
    pendingRecommendationsCount: pendingRecommendations.length,
    pendingApprovalsCount: pendingApprovals.length,
    approvedWorkOrdersCount: approvedWorkOrders.length,
    inProgressWorkOrdersCount: inProgressWorkOrders.length,
    completedMaintenanceCount: Math.max(completedWorkOrders.length, params.maintenanceHistory.length),
    overdueTasksCount: overdueWorkOrders.length + overdueRecommendations.length,
    upcomingScheduledCount: upcomingScheduled.length,
    recurringEquipmentIssuesCount: recurringIssues.length,
    unresolvedHighPriorityCount: unresolvedHighPriority.length,
  };
}

export async function listAuditLogsForOwner(
  user: AuthenticatedFirebaseUser,
  resourceId?: string
): Promise<AuditLogRecord[]> {
  const raw = await queryOwnedCollection<Record<string, unknown>>(
    user.idToken,
    'auditLogs',
    user.uid,
    200
  );
  const mapped = raw
    .map((r) => normalizeStoredAuditLog(r))
    .filter((a) => (!resourceId ? true : a.resourceId === resourceId))
    .sort((a, b) => (Date.parse(b.timestamp || b.createdAt) || 0) - (Date.parse(a.timestamp || a.createdAt) || 0));
  return mapped;
}
