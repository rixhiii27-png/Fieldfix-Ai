import { getAuthHeader } from './firebase';
import type {
  AgentPipelineStageStatus,
  DiagnosticReportRecord,
  DiagnosticRunResponse,
  FaultDetectionRunResponse,
  FaultEventStatus,
  LatestTelemetryResponse,
  MaintenanceAgentRunResponse,
  MaintenanceHistoryRecord,
  MaintenanceOverviewMetrics,
  MaintenancePriority,
  MaintenanceRecommendationStatus,
  MonitoringResultRecord,
  PaginationMeta,
  Phase2DataSource,
  Phase2EquipmentType,
  Phase6AuditLogRecord,
  Phase6MaintenanceHistoryRecord,
  Phase6RecommendationRecord,
  Phase6WorkOrderRecord,
  SavedEquipmentRecord,
  StoredFaultEventRecord,
  StoredTelemetryRecord,
  TelemetryFreshness,
  TelemetryHistoryResponse,
  TroubleshootingGuideRecord,
  TroubleshootingRunResponse,
  UserProfileRecord,
  UserRole,
} from '../types/fieldfix';

export class ApiRequestError extends Error {
  status: number;
  code: string;
  details?: unknown;

  constructor(status: number, code: string, message: string, details?: unknown) {
    super(message);
    this.name = 'ApiRequestError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

async function apiFetch<T>(url: string, init: RequestInit = {}): Promise<T> {
  const authHeaders = await getAuthHeader();
  const res = await fetch(url, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...authHeaders,
      ...(init.headers || {}),
    },
  });

  let payload: unknown = null;
  try {
    payload = await res.json();
  } catch {
    payload = null;
  }

  if (!res.ok) {
    const errObj =
      payload && typeof payload === 'object' && 'error' in payload
        ? (payload as { error: string | { code?: string; message?: string; details?: unknown } }).error
        : null;

    if (typeof errObj === 'string') {
      throw new ApiRequestError(res.status, 'API_ERROR', errObj);
    }
    if (errObj && typeof errObj === 'object') {
      throw new ApiRequestError(
        res.status,
        errObj.code || 'API_ERROR',
        errObj.message || `Request failed with HTTP ${res.status}`,
        errObj.details
      );
    }
    throw new ApiRequestError(res.status, 'API_ERROR', `Request failed with HTTP ${res.status}`);
  }

  return payload as T;
}

export async function fetchCurrentUserProfile(): Promise<UserProfileRecord> {
  const data = await apiFetch<{ user: UserProfileRecord }>('/api/auth/me', { method: 'GET' });
  return data.user;
}

export async function fetchSavedEquipment(params?: {
  limit?: number;
  offset?: number;
  equipmentType?: Phase2EquipmentType;
  dataSource?: Phase2DataSource;
  operationalStatus?: SavedEquipmentRecord['operationalStatus'];
  excludeSimulated?: boolean;
}): Promise<{ equipment: SavedEquipmentRecord[]; pagination: PaginationMeta }> {
  const qs = new URLSearchParams();
  if (params?.limit) qs.set('limit', String(params.limit));
  if (params?.offset) qs.set('offset', String(params.offset));
  if (params?.equipmentType) qs.set('equipmentType', params.equipmentType);
  if (params?.dataSource) qs.set('dataSource', params.dataSource);
  if (params?.operationalStatus) qs.set('operationalStatus', params.operationalStatus);
  if (params?.excludeSimulated) qs.set('excludeSimulated', 'true');
  const suffix = qs.toString() ? `?${qs.toString()}` : '';
  return apiFetch<{ equipment: SavedEquipmentRecord[]; pagination: PaginationMeta }>(
    `/api/equipment${suffix}`,
    { method: 'GET' }
  );
}

export async function createSavedEquipment(payload: {
  equipmentId?: string;
  assetCode?: string;
  equipmentName: string;
  equipmentType: Phase2EquipmentType;
  manufacturer: string;
  model: string;
  installationLocation: string;
  nominalVoltageV?: number;
  maxVoltageV?: number;
  ratedPowerKw?: number;
  maxCurrentA?: number;
  operatingTempMinC?: number;
  operatingTempMaxC?: number;
  operationalStatus?: SavedEquipmentRecord['operationalStatus'];
  statusReason?: string;
  dataSource?: Phase2DataSource;
}): Promise<SavedEquipmentRecord> {
  const data = await apiFetch<{ equipment: SavedEquipmentRecord }>('/api/equipment', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
  return data.equipment;
}

export async function fetchEquipmentById(equipmentId: string): Promise<SavedEquipmentRecord> {
  const data = await apiFetch<{ equipment: SavedEquipmentRecord }>(
    `/api/equipment/${encodeURIComponent(equipmentId)}`,
    { method: 'GET' }
  );
  return data.equipment;
}

export async function updateSavedEquipment(
  equipmentId: string,
  payload: Partial<{
    equipmentName: string;
    equipmentType: Phase2EquipmentType;
    manufacturer: string;
    model: string;
    installationLocation: string;
    nominalVoltageV: number;
    maxVoltageV: number;
    ratedPowerKw: number;
    maxCurrentA: number;
    operatingTempMinC: number;
    operatingTempMaxC: number;
    operationalStatus: SavedEquipmentRecord['operationalStatus'];
    statusReason: string;
    dataSource: Phase2DataSource;
  }>
): Promise<SavedEquipmentRecord> {
  const data = await apiFetch<{ equipment: SavedEquipmentRecord }>(
    `/api/equipment/${encodeURIComponent(equipmentId)}`,
    {
      method: 'PUT',
      body: JSON.stringify(payload),
    }
  );
  return data.equipment;
}

export async function updateEquipmentStatus(
  equipmentId: string,
  operationalStatus: SavedEquipmentRecord['operationalStatus'],
  statusReason?: string
): Promise<SavedEquipmentRecord> {
  const data = await apiFetch<{ equipment: SavedEquipmentRecord }>(
    `/api/equipment/${encodeURIComponent(equipmentId)}/status`,
    {
      method: 'PATCH',
      body: JSON.stringify({
        operationalStatus,
        ...(statusReason ? { statusReason } : {}),
      }),
    }
  );
  return data.equipment;
}

export async function postStructuredTelemetry(payload: {
  equipmentId: string;
  dataSource: Phase2DataSource;
  timestamp?: string;
  eventId?: string;
  readings: Record<string, unknown>;
  units?: Record<string, string>;
  notes?: string;
}): Promise<{ telemetry: StoredTelemetryRecord; dataSourceNotice: string }> {
  return apiFetch<{ telemetry: StoredTelemetryRecord; dataSourceNotice: string }>('/api/telemetry', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

// Phase 2 backward-compatible flat telemetry helper
export async function postTelemetryReading(payload: {
  equipmentId: string;
  timestamp?: string;
  voltage: number;
  current: number;
  temperature: number;
  power?: number;
  stateOfCharge?: number;
  cellDeltaMv?: number;
  fanRpm?: number;
  dataSource: Phase2DataSource;
  notes?: string;
}): Promise<{ telemetry: StoredTelemetryRecord; dataSourceNotice: string }> {
  return apiFetch<{ telemetry: StoredTelemetryRecord; dataSourceNotice: string }>('/api/telemetry', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function fetchEquipmentTelemetry(
  equipmentId: string,
  params?: {
    limit?: number;
    offset?: number;
    from?: string;
    to?: string;
    dataSource?: Phase2DataSource;
    excludeSimulated?: boolean;
    fields?: string[];
    order?: 'asc' | 'desc';
  }
): Promise<{
  equipmentId: string;
  equipmentType?: Phase2EquipmentType;
  latestTimestamp?: string | null;
  freshness?: TelemetryFreshness | null;
  telemetry: StoredTelemetryRecord[];
  pagination: PaginationMeta;
}> {
  const qs = new URLSearchParams();
  if (params?.limit !== undefined) qs.set('limit', String(params.limit));
  if (params?.offset !== undefined) qs.set('offset', String(params.offset));
  if (params?.from) qs.set('from', params.from);
  if (params?.to) qs.set('to', params.to);
  if (params?.dataSource) qs.set('dataSource', params.dataSource);
  if (params?.excludeSimulated) qs.set('excludeSimulated', 'true');
  if (params?.fields && params.fields.length > 0) qs.set('fields', params.fields.join(','));
  if (params?.order) qs.set('order', params.order);
  const suffix = qs.toString() ? `?${qs.toString()}` : '';
  return apiFetch(
    `/api/equipment/${encodeURIComponent(equipmentId)}/telemetry${suffix}`,
    { method: 'GET' }
  );
}

export async function fetchEquipmentLatestTelemetry(
  equipmentId: string,
  params?: {
    dataSource?: Phase2DataSource;
    excludeSimulated?: boolean;
    fields?: string[];
  }
): Promise<LatestTelemetryResponse> {
  const qs = new URLSearchParams();
  if (params?.dataSource) qs.set('dataSource', params.dataSource);
  if (params?.excludeSimulated) qs.set('excludeSimulated', 'true');
  if (params?.fields && params.fields.length > 0) qs.set('fields', params.fields.join(','));
  const suffix = qs.toString() ? `?${qs.toString()}` : '';
  return apiFetch<LatestTelemetryResponse>(
    `/api/equipment/${encodeURIComponent(equipmentId)}/latest${suffix}`,
    { method: 'GET' }
  );
}

export async function fetchEquipmentTelemetryHistory(
  equipmentId: string,
  params?: {
    limit?: number;
    offset?: number;
    from?: string;
    to?: string;
    dataSource?: Phase2DataSource;
    excludeSimulated?: boolean;
    fields?: string[];
    order?: 'asc' | 'desc';
  }
): Promise<TelemetryHistoryResponse> {
  const qs = new URLSearchParams();
  if (params?.limit !== undefined) qs.set('limit', String(params.limit));
  if (params?.offset !== undefined) qs.set('offset', String(params.offset));
  if (params?.from) qs.set('from', params.from);
  if (params?.to) qs.set('to', params.to);
  if (params?.dataSource) qs.set('dataSource', params.dataSource);
  if (params?.excludeSimulated) qs.set('excludeSimulated', 'true');
  if (params?.fields && params.fields.length > 0) qs.set('fields', params.fields.join(','));
  if (params?.order) qs.set('order', params.order);
  const suffix = qs.toString() ? `?${qs.toString()}` : '';
  return apiFetch<TelemetryHistoryResponse>(
    `/api/equipment/${encodeURIComponent(equipmentId)}/history${suffix}`,
    { method: 'GET' }
  );
}

export async function fetchStoredFaultEvents(params?: {
  limit?: number;
  offset?: number;
  equipmentId?: string;
  severity?: string;
  eventStatus?: FaultEventStatus;
  status?: string;
  dataSource?: Phase2DataSource;
  excludeSimulated?: boolean;
  includeLegacyAnomalies?: boolean;
}): Promise<{ faultEvents: StoredFaultEventRecord[]; pagination: PaginationMeta }> {
  const qs = new URLSearchParams();
  if (params?.limit) qs.set('limit', String(params.limit));
  if (params?.offset) qs.set('offset', String(params.offset));
  if (params?.equipmentId) qs.set('equipmentId', params.equipmentId);
  if (params?.severity) qs.set('severity', params.severity);
  if (params?.eventStatus) qs.set('eventStatus', params.eventStatus);
  if (params?.status) qs.set('status', params.status);
  if (params?.dataSource) qs.set('dataSource', params.dataSource);
  if (params?.excludeSimulated) qs.set('excludeSimulated', 'true');
  if (params?.includeLegacyAnomalies) qs.set('includeLegacyAnomalies', 'true');
  const suffix = qs.toString() ? `?${qs.toString()}` : '';
  return apiFetch<{ faultEvents: StoredFaultEventRecord[]; pagination: PaginationMeta }>(
    `/api/fault-events${suffix}`,
    { method: 'GET' }
  );
}

export async function fetchFaultEventById(
  faultId: string
): Promise<{ faultEvent: StoredFaultEventRecord }> {
  return apiFetch<{ faultEvent: StoredFaultEventRecord }>(
    `/api/fault-events/${encodeURIComponent(faultId)}`,
    { method: 'GET' }
  );
}

export async function updateFaultEventStatus(
  faultId: string,
  payload: {
    eventStatus: FaultEventStatus;
    statusReason?: string;
    resolutionEvidence?: string;
  }
): Promise<{ faultEvent: StoredFaultEventRecord }> {
  return apiFetch<{ faultEvent: StoredFaultEventRecord }>(
    `/api/fault-events/${encodeURIComponent(faultId)}/status`,
    {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }
  );
}

export async function runMonitoringAgent(payload: {
  equipmentId: string;
  excludeSimulated?: boolean;
  staleThresholdSeconds?: number;
}): Promise<{
  runId: string;
  agentName: string;
  monitoringResult: MonitoringResultRecord;
}> {
  return apiFetch('/api/agents/monitoring/run', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function fetchEquipmentMonitoring(
  equipmentId: string,
  params?: { limit?: number; offset?: number }
): Promise<{
  equipmentId: string;
  latestMonitoring: MonitoringResultRecord | null;
  history: MonitoringResultRecord[];
  pagination: PaginationMeta;
}> {
  const qs = new URLSearchParams();
  if (params?.limit) qs.set('limit', String(params.limit));
  if (params?.offset) qs.set('offset', String(params.offset));
  const suffix = qs.toString() ? `?${qs.toString()}` : '';
  return apiFetch(`/api/agents/monitoring/${encodeURIComponent(equipmentId)}${suffix}`, {
    method: 'GET',
  });
}

export async function runFaultDetectionAgent(payload: {
  equipmentId: string;
  excludeSimulated?: boolean;
  staleThresholdSeconds?: number;
  includeAiInterpretation?: boolean;
}): Promise<FaultDetectionRunResponse> {
  return apiFetch<FaultDetectionRunResponse>('/api/agents/fault-detection/run', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function fetchStoredMaintenanceHistory(params?: {
  limit?: number;
  offset?: number;
  equipmentId?: string;
  workOrderId?: string;
}): Promise<{ maintenanceHistory: MaintenanceHistoryRecord[]; pagination: PaginationMeta }> {
  const qs = new URLSearchParams();
  if (params?.limit) qs.set('limit', String(params.limit));
  if (params?.offset) qs.set('offset', String(params.offset));
  if (params?.equipmentId) qs.set('equipmentId', params.equipmentId);
  if (params?.workOrderId) qs.set('workOrderId', params.workOrderId);
  const suffix = qs.toString() ? `?${qs.toString()}` : '';
  return apiFetch<{ maintenanceHistory: MaintenanceHistoryRecord[]; pagination: PaginationMeta }>(
    `/api/maintenance-history${suffix}`,
    { method: 'GET' }
  );
}

// ---------------------------------------------------------------------------
// Phase 5: Diagnostic Agent & Troubleshooting Agent API Client Helpers
// ---------------------------------------------------------------------------

export async function runDiagnosticAgent(payload: {
  faultEventId: string;
  includeAiSynthesis?: boolean;
  forceRegenerate?: boolean;
  uploadedDocsOnly?: boolean;
}): Promise<DiagnosticRunResponse> {
  return apiFetch<DiagnosticRunResponse>('/api/agents/diagnostic/run', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function fetchDiagnosticReportById(
  diagnosticId: string
): Promise<{ diagnosticReport: DiagnosticReportRecord }> {
  return apiFetch<{ diagnosticReport: DiagnosticReportRecord }>(
    `/api/diagnostics/${encodeURIComponent(diagnosticId)}`,
    { method: 'GET' }
  );
}

export async function fetchEquipmentDiagnostics(
  equipmentId: string,
  params?: { limit?: number; offset?: number }
): Promise<{
  equipmentId: string;
  diagnosticReports: DiagnosticReportRecord[];
  pagination: PaginationMeta;
}> {
  const qs = new URLSearchParams();
  if (params?.limit) qs.set('limit', String(params.limit));
  if (params?.offset) qs.set('offset', String(params.offset));
  const suffix = qs.toString() ? `?${qs.toString()}` : '';
  return apiFetch(`/api/equipment/${encodeURIComponent(equipmentId)}/diagnostics${suffix}`, {
    method: 'GET',
  });
}

export async function fetchFaultEventDiagnostic(faultId: string): Promise<{
  faultEventId: string;
  diagnosticReport: DiagnosticReportRecord | null;
  historyCount: number;
}> {
  return apiFetch(`/api/fault-events/${encodeURIComponent(faultId)}/diagnostic`, {
    method: 'GET',
  });
}

export async function runTroubleshootingAgent(payload: {
  diagnosticId: string;
  includeAiSynthesis?: boolean;
  forceRegenerate?: boolean;
  uploadedDocsOnly?: boolean;
}): Promise<TroubleshootingRunResponse> {
  return apiFetch<TroubleshootingRunResponse>('/api/agents/troubleshooting/run', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function fetchTroubleshootingGuideById(
  guideId: string
): Promise<{ troubleshootingGuide: TroubleshootingGuideRecord }> {
  return apiFetch<{ troubleshootingGuide: TroubleshootingGuideRecord }>(
    `/api/troubleshooting/${encodeURIComponent(guideId)}`,
    { method: 'GET' }
  );
}

export async function fetchEquipmentTroubleshooting(
  equipmentId: string,
  params?: { limit?: number; offset?: number }
): Promise<{
  equipmentId: string;
  troubleshootingGuides: TroubleshootingGuideRecord[];
  pagination: PaginationMeta;
}> {
  const qs = new URLSearchParams();
  if (params?.limit) qs.set('limit', String(params.limit));
  if (params?.offset) qs.set('offset', String(params.offset));
  const suffix = qs.toString() ? `?${qs.toString()}` : '';
  return apiFetch(`/api/equipment/${encodeURIComponent(equipmentId)}/troubleshooting${suffix}`, {
    method: 'GET',
  });
}

// ---------------------------------------------------------------------------
// Phase 6: Maintenance Agent, Work Order Governance & Five-Agent Activity APIs
// ---------------------------------------------------------------------------

export async function runMaintenanceAgent(payload: {
  equipmentId: string;
  diagnosticId?: string;
  faultEventId?: string;
  troubleshootingGuideId?: string;
  generateWorkOrderDraft?: boolean;
  includeAiSynthesis?: boolean;
  forceRegenerate?: boolean;
  uploadedDocsOnly?: boolean;
  configuredIntervalDays?: number;
}): Promise<MaintenanceAgentRunResponse> {
  return apiFetch<MaintenanceAgentRunResponse>('/api/agents/maintenance/run', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function fetchMaintenanceRecommendations(params?: {
  limit?: number;
  offset?: number;
  equipmentId?: string;
  priority?: MaintenancePriority;
  status?: MaintenanceRecommendationStatus;
}): Promise<{
  recommendations: Phase6RecommendationRecord[];
  overview: MaintenanceOverviewMetrics;
  pagination: PaginationMeta;
}> {
  const qs = new URLSearchParams();
  if (params?.limit) qs.set('limit', String(params.limit));
  if (params?.offset) qs.set('offset', String(params.offset));
  if (params?.equipmentId) qs.set('equipmentId', params.equipmentId);
  if (params?.priority) qs.set('priority', params.priority);
  if (params?.status) qs.set('status', params.status);
  const suffix = qs.toString() ? `?${qs.toString()}` : '';
  return apiFetch(`/api/maintenance/recommendations${suffix}`, { method: 'GET' });
}

export async function updateRecommendationStatus(
  recommendationId: string,
  payload: {
    status: MaintenanceRecommendationStatus;
    suggestedReviewDate?: string;
    notes?: string;
  }
): Promise<{ recommendation: Phase6RecommendationRecord | null; auditId: string }> {
  return apiFetch(
    `/api/maintenance/recommendations/${encodeURIComponent(recommendationId)}/status`,
    {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }
  );
}

export async function fetchEquipmentMaintenance(equipmentId: string): Promise<{
  equipmentId: string;
  equipmentName: string;
  overview: MaintenanceOverviewMetrics;
  recommendations: Phase6RecommendationRecord[];
  workOrders: Phase6WorkOrderRecord[];
  maintenanceHistory: Phase6MaintenanceHistoryRecord[];
}> {
  return apiFetch(`/api/equipment/${encodeURIComponent(equipmentId)}/maintenance`, {
    method: 'GET',
  });
}

export async function createPhase6WorkOrder(payload: {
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
  return apiFetch('/api/work-orders', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function fetchPhase6WorkOrders(params?: {
  limit?: number;
  offset?: number;
  equipmentId?: string;
  approvalStatus?: string;
  workStatus?: string;
  priority?: MaintenancePriority;
}): Promise<{
  currentUserRole: UserRole;
  workOrders: Phase6WorkOrderRecord[];
  overview: MaintenanceOverviewMetrics;
  pagination: PaginationMeta;
}> {
  const qs = new URLSearchParams();
  if (params?.limit) qs.set('limit', String(params.limit));
  if (params?.offset) qs.set('offset', String(params.offset));
  if (params?.equipmentId) qs.set('equipmentId', params.equipmentId);
  if (params?.approvalStatus) qs.set('approvalStatus', params.approvalStatus);
  if (params?.workStatus) qs.set('workStatus', params.workStatus);
  if (params?.priority) qs.set('priority', params.priority);
  const suffix = qs.toString() ? `?${qs.toString()}` : '';
  return apiFetch(`/api/work-orders${suffix}`, { method: 'GET' });
}

export async function fetchPhase6WorkOrderDetail(workOrderId: string): Promise<{
  currentUserRole: UserRole;
  workOrder: Phase6WorkOrderRecord;
  auditLogs: Phase6AuditLogRecord[];
}> {
  return apiFetch(`/api/work-orders/${encodeURIComponent(workOrderId)}`, { method: 'GET' });
}

export async function approvePhase6WorkOrder(
  workOrderId: string,
  payload?: { notes?: string; proposedDate?: string }
): Promise<{ workOrder: Phase6WorkOrderRecord; auditId: string }> {
  return apiFetch(`/api/work-orders/${encodeURIComponent(workOrderId)}/approve`, {
    method: 'PATCH',
    body: JSON.stringify(payload || {}),
  });
}

export async function rejectPhase6WorkOrder(
  workOrderId: string,
  payload: { reason: string }
): Promise<{ workOrder: Phase6WorkOrderRecord; auditId: string }> {
  return apiFetch(`/api/work-orders/${encodeURIComponent(workOrderId)}/reject`, {
    method: 'PATCH',
    body: JSON.stringify(payload),
  });
}

export async function assignPhase6WorkOrder(
  workOrderId: string,
  payload: {
    assignedTechnicianId: string;
    assignedTechnicianName?: string;
    proposedDate?: string;
    notes?: string;
  }
): Promise<{ workOrder: Phase6WorkOrderRecord; auditId: string }> {
  return apiFetch(`/api/work-orders/${encodeURIComponent(workOrderId)}/assign`, {
    method: 'PATCH',
    body: JSON.stringify(payload),
  });
}

export async function updatePhase6WorkOrderStatus(
  workOrderId: string,
  payload: {
    workStatus: 'PENDING_APPROVAL' | 'IN_PROGRESS' | 'ON_HOLD' | 'CANCELLED';
    notes?: string;
    proposedDate?: string;
  }
): Promise<{ workOrder: Phase6WorkOrderRecord; auditId: string }> {
  return apiFetch(`/api/work-orders/${encodeURIComponent(workOrderId)}/status`, {
    method: 'PATCH',
    body: JSON.stringify(payload),
  });
}

export async function completePhase6WorkOrder(
  workOrderId: string,
  payload: {
    maintenanceType: string;
    workSummary: string;
    completionNotes: string;
    technicianId?: string;
    supportingDocuments?: string[];
  }
): Promise<{
  workOrder: Phase6WorkOrderRecord;
  maintenanceHistory: Phase6MaintenanceHistoryRecord;
  auditId: string;
}> {
  return apiFetch(`/api/work-orders/${encodeURIComponent(workOrderId)}/completion`, {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function fetchEquipmentMaintenanceHistory(
  equipmentId: string,
  params?: { limit?: number; offset?: number }
): Promise<{
  equipmentId: string;
  maintenanceHistory: Phase6MaintenanceHistoryRecord[];
  pagination: PaginationMeta;
}> {
  const qs = new URLSearchParams();
  if (params?.limit) qs.set('limit', String(params.limit));
  if (params?.offset) qs.set('offset', String(params.offset));
  const suffix = qs.toString() ? `?${qs.toString()}` : '';
  return apiFetch(
    `/api/equipment/${encodeURIComponent(equipmentId)}/maintenance-history${suffix}`,
    { method: 'GET' }
  );
}

export async function fetchAuditLogs(resourceId?: string): Promise<{
  auditLogs: Phase6AuditLogRecord[];
  total: number;
}> {
  const suffix = resourceId ? `?resourceId=${encodeURIComponent(resourceId)}` : '';
  return apiFetch(`/api/audit-logs${suffix}`, { method: 'GET' });
}

export async function fetchAgentRuns(equipmentId?: string): Promise<{
  pipelineStatus: AgentPipelineStageStatus[];
  recentRuns: Array<Record<string, unknown>>;
}> {
  const suffix = equipmentId ? `?equipmentId=${encodeURIComponent(equipmentId)}` : '';
  return apiFetch(`/api/agents/runs${suffix}`, { method: 'GET' });
}

// =============================================================================
// Phase 7: Centralized 5-Agent Orchestrator, Unified Overview & Demo Mode APIs
// =============================================================================

export async function runFiveAgentOrchestrator(payload: {
  equipmentId: string;
  excludeSimulated?: boolean;
  staleThresholdSeconds?: number;
  includeAiSynthesis?: boolean;
  forceRegenerate?: boolean;
  uploadedDocsOnly?: boolean;
  generateWorkOrderDraft?: boolean;
}): Promise<import('../types/fieldfix').FiveAgentOrchestrationResponse> {
  return apiFetch('/api/orchestrator/run', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function fetchSystemOverview(): Promise<
  import('../types/fieldfix').SystemOverviewResponse
> {
  return apiFetch('/api/system/overview', { method: 'GET' });
}

export async function seedHackathonDemoData(): Promise<
  import('../types/fieldfix').DemoSeedResponse
> {
  return apiFetch('/api/demo/seed', {
    method: 'POST',
    body: JSON.stringify({}),
  });
}

export async function resetHackathonDemoData(): Promise<
  import('../types/fieldfix').DemoResetResponse
> {
  return apiFetch('/api/demo/reset', {
    method: 'POST',
    body: JSON.stringify({ confirmDemoReset: true }),
  });
}

// =============================================================================
// Phase 8: Advanced Multimodal Intelligence & Knowledge Engine (RAG) APIs
// =============================================================================

export async function analyzeEquipmentImageApi(payload: {
  imageBase64: string;
  imageMime: 'image/jpeg' | 'image/png' | 'image/webp';
  fileName?: string;
  imageCategory?: import('../types/fieldfix').Phase8ImageCategory;
  equipmentId?: string;
  technicianContext?: string;
}): Promise<import('../types/fieldfix').Phase8ImageAnalysisResult> {
  return apiFetch('/api/multimodal/analyze-image', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function analyzeErrorLogApi(payload: {
  rawLogs: string;
  equipmentId?: string;
  manufacturer?: string;
  model?: string;
  includeAiSynthesis?: boolean;
}): Promise<import('../types/fieldfix').Phase8ErrorLogAnalysisResult> {
  return apiFetch('/api/multimodal/analyze-error-log', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function fetchMultimodalHistoryApi(): Promise<{
  imageAnalyses: import('../types/fieldfix').Phase8ImageAnalysisResult[];
  errorLogAnalyses: import('../types/fieldfix').Phase8ErrorLogAnalysisResult[];
}> {
  return apiFetch('/api/multimodal/history', { method: 'GET' });
}

export async function uploadKnowledgeDocumentApi(payload: {
  title: string;
  manufacturer?: string;
  equipmentModel?: string;
  equipmentType?: Phase2EquipmentType | 'General';
  documentType?: import('../types/fieldfix').Phase8DocumentType;
  category?: 'solar_inverter' | 'bms_service' | 'safety_reference' | 'custom';
  version?: string;
  fileName?: string;
  mimeType?: string;
  format?: 'pdf' | 'txt' | 'md' | 'csv' | 'docx';
  contentText?: string;
  pdfBase64?: string;
  fileBase64?: string;
}): Promise<{
  document: import('../types/fieldfix').Phase8KnowledgeDocument;
  chunkCount: number;
  embeddedCount: number;
  duplicateDetected: boolean;
  versionIncremented: boolean;
  extractionQuality: 'HIGH' | 'MODERATE' | 'LOW_TEXT_WARNING' | 'FAILED';
  extractionWarning?: string;
  promptInjectionSanitizedCount: number;
}> {
  return apiFetch('/api/knowledge/upload', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function fetchKnowledgeDocumentsApi(includeSamples = true): Promise<{
  documents: import('../types/fieldfix').Phase8KnowledgeDocument[];
}> {
  return apiFetch(`/api/knowledge/documents?includeSamples=${includeSamples ? 'true' : 'false'}`, {
    method: 'GET',
  });
}

export async function fetchKnowledgeDocumentDetailApi(documentId: string): Promise<{
  document: import('../types/fieldfix').Phase8KnowledgeDocument;
  chunks: Array<{
    chunkId: string;
    pageNumber: number;
    sectionHeading: string;
    chunkIndex: number;
    content: string;
    hasEmbedding: boolean;
  }>;
}> {
  return apiFetch(`/api/knowledge/documents/${encodeURIComponent(documentId)}`, {
    method: 'GET',
  });
}

export async function queryKnowledgeEngineApi(payload: {
  query: string;
  equipmentId?: string;
  manufacturer?: string;
  equipmentModel?: string;
  categoryFilter?: string;
  selectedDocumentIds?: string[];
  topK?: number;
}): Promise<import('../types/fieldfix').Phase8KnowledgeQueryResult> {
  return apiFetch('/api/knowledge/query', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function fetchKnowledgeQueriesApi(): Promise<{
  queries: import('../types/fieldfix').Phase8KnowledgeQueryResult[];
}> {
  return apiFetch('/api/knowledge/queries', { method: 'GET' });
}

export async function fetchKnowledgeQueryByIdApi(queryId: string): Promise<{
  query: import('../types/fieldfix').Phase8KnowledgeQueryResult;
}> {
  return apiFetch(`/api/knowledge/queries/${encodeURIComponent(queryId)}`, {
    method: 'GET',
  });
}

export async function reindexKnowledgeDocumentApi(documentId: string): Promise<{
  document: import('../types/fieldfix').Phase8KnowledgeDocument;
  chunkCount: number;
  embeddedCount: number;
}> {
  return apiFetch(`/api/knowledge/reindex/${encodeURIComponent(documentId)}`, {
    method: 'POST',
    body: JSON.stringify({}),
  });
}

// =============================================================================
// Phase 9: Advanced Predictive Analytics, Health Intelligence & 3D Twin APIs
// =============================================================================

export async function fetchAnalyticsOverview(): Promise<
  import('../types/fieldfix').AnalyticsOverviewResponse
> {
  return apiFetch('/api/analytics/overview', { method: 'GET' });
}

export async function fetchEquipmentIntelligence(
  equipmentId: string,
  params?: {
    window?: import('../types/fieldfix').AnalyticsTimeWindow;
    from?: string;
    to?: string;
    dataSource?: Phase2DataSource;
    excludeSimulated?: boolean;
    staleThresholdSeconds?: number;
  }
): Promise<import('../types/fieldfix').EquipmentIntelligenceBundle> {
  const qs = new URLSearchParams();
  if (params?.window) qs.set('window', params.window);
  if (params?.from) qs.set('from', params.from);
  if (params?.to) qs.set('to', params.to);
  if (params?.dataSource) qs.set('dataSource', params.dataSource);
  if (params?.excludeSimulated) qs.set('excludeSimulated', 'true');
  if (params?.staleThresholdSeconds !== undefined) {
    qs.set('staleThresholdSeconds', String(params.staleThresholdSeconds));
  }
  const suffix = qs.toString() ? `?${qs.toString()}` : '';
  return apiFetch(`/api/analytics/equipment/${encodeURIComponent(equipmentId)}${suffix}`, {
    method: 'GET',
  });
}

export async function fetchEquipmentTrends(
  equipmentId: string,
  params?: {
    window?: import('../types/fieldfix').AnalyticsTimeWindow;
    from?: string;
    to?: string;
    dataSource?: Phase2DataSource;
    excludeSimulated?: boolean;
    staleThresholdSeconds?: number;
  }
): Promise<import('../types/fieldfix').TelemetryTrendAnalyticsResult> {
  const qs = new URLSearchParams();
  if (params?.window) qs.set('window', params.window);
  if (params?.from) qs.set('from', params.from);
  if (params?.to) qs.set('to', params.to);
  if (params?.dataSource) qs.set('dataSource', params.dataSource);
  if (params?.excludeSimulated) qs.set('excludeSimulated', 'true');
  if (params?.staleThresholdSeconds !== undefined) {
    qs.set('staleThresholdSeconds', String(params.staleThresholdSeconds));
  }
  const suffix = qs.toString() ? `?${qs.toString()}` : '';
  return apiFetch(`/api/analytics/equipment/${encodeURIComponent(equipmentId)}/trends${suffix}`, {
    method: 'GET',
  });
}

export async function assessEquipmentIntelligence(
  equipmentId: string,
  payload?: {
    window?: import('../types/fieldfix').AnalyticsTimeWindow;
    from?: string;
    to?: string;
    excludeSimulated?: boolean;
    includeAiExplanation?: boolean;
  }
): Promise<
  import('../types/fieldfix').EquipmentIntelligenceBundle & {
    persisted: boolean;
    assessmentId: string;
    insightId: string;
    snapshotId: string;
  }
> {
  return apiFetch(`/api/analytics/equipment/${encodeURIComponent(equipmentId)}/assess`, {
    method: 'POST',
    body: JSON.stringify(payload || {}),
  });
}

export async function fetchPredictiveInsights(equipmentId?: string): Promise<{
  insights: import('../types/fieldfix').PredictiveInsightRecord[];
  total: number;
}> {
  const suffix = equipmentId ? `?equipmentId=${encodeURIComponent(equipmentId)}` : '';
  return apiFetch(`/api/analytics/predictive-insights${suffix}`, { method: 'GET' });
}

export async function fetchDigitalTwinState(
  equipmentId: string,
  params?: { excludeSimulated?: boolean; staleThresholdSeconds?: number }
): Promise<import('../types/fieldfix').DigitalTwinStatePayload> {
  const qs = new URLSearchParams();
  if (params?.excludeSimulated) qs.set('excludeSimulated', 'true');
  if (params?.staleThresholdSeconds !== undefined) {
    qs.set('staleThresholdSeconds', String(params.staleThresholdSeconds));
  }
  const suffix = qs.toString() ? `?${qs.toString()}` : '';
  return apiFetch(`/api/digital-twin/${encodeURIComponent(equipmentId)}${suffix}`, {
    method: 'GET',
  });
}

// =============================================================================
// Phase 10: Automated Maintenance Reports, PDF Export & Executive Analytics
// =============================================================================

export async function generatePhase10ReportApi(payload: {
  reportType: import('../types/fieldfix').Phase10ReportType;
  equipmentId?: string;
  faultId?: string;
  workOrderId?: string;
  from?: string;
  to?: string;
  includeAiSummary?: boolean;
  excludeSimulated?: boolean;
  customTitle?: string;
}): Promise<{
  report: import('../types/fieldfix').Phase10ReportSnapshotRecord;
  downloadUrl: string;
}> {
  return apiFetch('/api/reports/generate', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function fetchPhase10ReportsApi(params?: {
  equipmentId?: string;
  reportType?: import('../types/fieldfix').Phase10ReportType;
  from?: string;
  to?: string;
  search?: string;
  limit?: number;
  offset?: number;
}): Promise<{
  reports: import('../types/fieldfix').Phase10ReportSnapshotRecord[];
  pagination: PaginationMeta;
}> {
  const qs = new URLSearchParams();
  if (params?.equipmentId) qs.set('equipmentId', params.equipmentId);
  if (params?.reportType) qs.set('reportType', params.reportType);
  if (params?.from) qs.set('from', params.from);
  if (params?.to) qs.set('to', params.to);
  if (params?.search) qs.set('search', params.search);
  if (params?.limit !== undefined) qs.set('limit', String(params.limit));
  if (params?.offset !== undefined) qs.set('offset', String(params.offset));
  const suffix = qs.toString() ? `?${qs.toString()}` : '';
  return apiFetch(`/api/reports${suffix}`, { method: 'GET' });
}

export async function fetchPhase10ReportByIdApi(reportId: string): Promise<{
  report: import('../types/fieldfix').Phase10ReportSnapshotRecord;
  downloadUrl: string;
}> {
  return apiFetch(`/api/reports/${encodeURIComponent(reportId)}`, { method: 'GET' });
}

export async function downloadPhase10ReportPdfApi(
  reportId: string,
  suggestedFileName?: string
): Promise<void> {
  const authHeaders = await getAuthHeader();
  const res = await fetch(`/api/reports/${encodeURIComponent(reportId)}/download`, {
    method: 'GET',
    headers: {
      ...authHeaders,
    },
  });
  if (!res.ok) {
    let errMsg = `PDF download failed (HTTP ${res.status})`;
    try {
      const json = await res.json();
      if (json?.error?.message) errMsg = json.error.message;
    } catch {
      // ignore non-json error body
    }
    throw new ApiRequestError(res.status, 'PDF_DOWNLOAD_FAILED', errMsg);
  }
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = suggestedFileName || `${reportId}.pdf`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

function buildPhase10AnalyticsQuery(
  filters?: import('../types/fieldfix').Phase10AnalyticsFilters
): string {
  const qs = new URLSearchParams();
  if (filters?.from) qs.set('from', filters.from);
  if (filters?.to) qs.set('to', filters.to);
  if (filters?.category) qs.set('category', filters.category);
  if (filters?.equipmentId) qs.set('equipmentId', filters.equipmentId);
  if (filters?.severity) qs.set('severity', filters.severity);
  if (filters?.priority) qs.set('priority', filters.priority);
  if (filters?.workOrderStatus) qs.set('workOrderStatus', filters.workOrderStatus);
  if (filters?.reportType) qs.set('reportType', filters.reportType);
  if (filters?.excludeSimulated) qs.set('excludeSimulated', 'true');
  return qs.toString() ? `?${qs.toString()}` : '';
}

export async function fetchExecutiveAnalyticsApi(
  filters?: import('../types/fieldfix').Phase10AnalyticsFilters
): Promise<import('../types/fieldfix').Phase10ExecutiveAnalyticsResponse> {
  return apiFetch(`/api/analytics/executive${buildPhase10AnalyticsQuery(filters)}`, {
    method: 'GET',
  });
}

export async function fetchFaultAnalyticsApi(
  filters?: import('../types/fieldfix').Phase10AnalyticsFilters
): Promise<Record<string, unknown>> {
  return apiFetch(`/api/analytics/faults${buildPhase10AnalyticsQuery(filters)}`, {
    method: 'GET',
  });
}

export async function fetchMaintenanceAnalyticsApi(
  filters?: import('../types/fieldfix').Phase10AnalyticsFilters
): Promise<Record<string, unknown>> {
  return apiFetch(`/api/analytics/maintenance${buildPhase10AnalyticsQuery(filters)}`, {
    method: 'GET',
  });
}

export async function fetchFleetEquipmentAnalyticsApi(
  filters?: import('../types/fieldfix').Phase10AnalyticsFilters
): Promise<{
  generatedAt: string;
  totalEquipment: number;
  equipment: Array<{
    equipmentId: string;
    assetCode: string;
    equipmentName: string;
    equipmentType: Phase2EquipmentType;
    manufacturer: string;
    model: string;
    operationalStatus: string;
    dataSource: string;
    telemetryCount: number;
    latestTelemetryAt: string | null;
    telemetryFreshness: string;
    totalFaultsCount: number;
    activeFaultsCount: number;
    criticalFaultsCount: number;
    openWorkOrdersCount: number;
    completedMaintenanceCount: number;
    latestCondition: string | null;
    latestHealthScore: number | null;
    latestPredictiveOutcome: string | null;
    needsAssessment: boolean;
  }>;
}> {
  return apiFetch(`/api/analytics/equipment${buildPhase10AnalyticsQuery(filters)}`, {
    method: 'GET',
  });
}


