export type ModuleId =
  | 'hero'
  | 'command'
  | 'equipment'
  | 'telemetry'
  | 'agent'
  | 'multimodal'
  | 'monitoring'
  | 'knowledge'
  | 'analytics'
  | 'maintenance'
  | 'work_orders'
  | 'history'
  | 'reports'
  | 'settings';

export type UserPersona = 'technician' | 'manager';

export type DataProvenance = 'simulated' | 'manual' | 'hardware_payload';

export type AssetCategory = 'solar_array' | 'solar_inverter' | 'bms_cabinet';

export type HealthStatus = 'nominal' | 'warning' | 'critical';

export type Severity = 'low' | 'medium' | 'high' | 'critical';

export type SimulationScenarioId =
  | 'nominal'
  | 'bms_imbalance'
  | 'bms_thermal'
  | 'inverter_overheat'
  | 'cooling_degradation'
  | 'solar_drop';

export interface SubComponentInfo {
  id: string;
  assetId: string;
  name: string;
  code: string;
  subsystem: string;
  nominalRange: string;
  currentReadingLabel: string;
  status: HealthStatus;
}

export interface TelemetryPoint {
  timestamp: string;
  epochMs: number;
  provenance: DataProvenance;
  voltageV: number;
  currentA: number;
  powerKw: number;
  tempC: number;
  ambientTempC: number;
  cellDeltaMv: number;
  socPct: number;
  fanRpm: number;
  efficiencyPct: number;
  irradianceWm2: number;
  rackTempsC: number[]; // 6 BMS rack modules
  stringCurrentsA: [number, number]; // Solar String A & B
  notes?: string;
}

export interface EquipmentAsset {
  id: string;
  siteId: string;
  assetCode: string;
  name: string;
  category: AssetCategory;
  twinModel: 'bms' | 'solar';
  nominalVoltageV: number;
  ratedPowerKw: number;
  capacityLabel: string;
  healthStatus: HealthStatus;
  provenance: DataProvenance;
  latest: TelemetryPoint;
  history: TelemetryPoint[];
  components: SubComponentInfo[];
}

export interface AnomalyRecord {
  id: string;
  assetId: string;
  assetCode: string;
  assetName: string;
  componentId?: string;
  componentName?: string;
  ruleTriggered: string;
  ruleFormula: string;
  thresholdDisclaimer: string;
  severity: Severity;
  provenance: DataProvenance;
  observedValue: string;
  thresholdValue: string;
  status: 'open' | 'acknowledged' | 'resolved';
  summary: string;
  createdAt: string;
  updatedAt: string;
}

export interface TrendAnalysis {
  thermalSlopeCPerMin: number;
  cellDeltaSlopeMvPerMin: number;
  zScoreTemp: number;
  estimatedMinutesToThreshold: number | null;
  basisSummary: string;
}

export interface MultimodalDiagnosisResult {
  id: string;
  assetId: string;
  assetName: string;
  inputModalities: string[];
  rawLogExcerpt?: string;
  audioTranscript?: string;
  technicianNotes?: string;
  observableEvidence: string[];
  possibleExplanations: string[];
  missingInformation: string[];
  evidenceSources: string[];
  safeNextActions: string[];
  kbReferences: Array<{
    docTitle: string;
    section: string;
    sourceType: 'sample_demo' | 'uploaded';
    excerpt: string;
  }>;
  safetyEscalationRequired: boolean;
  safetyNotice: string;
  modelUsed: string;
  createdAt: string;
}

export interface KnowledgeDocItem {
  id: string;
  title: string;
  category: 'solar_inverter' | 'bms_service' | 'safety_reference' | 'custom';
  sourceType: 'sample_demo' | 'uploaded';
  disclaimer: string;
  chunkCount: number;
  createdAt: string;
}

export interface RagQueryResult {
  answer: string;
  documentedFacts: string[];
  aiInterpretation: string[];
  unavailableInfo: string[];
  grounded: boolean;
  abstained: boolean;
  modelUsed: string;
  chunks: Array<{
    docId: string;
    docTitle: string;
    section: string;
    sourceType: 'sample_demo' | 'uploaded';
    excerpt: string;
    score: number;
  }>;
}

export type SpecialistAgentRole =
  | 'Monitoring Agent'
  | 'Fault Detection Agent'
  | 'Diagnostic Agent'
  | 'Troubleshooting Agent'
  | 'Maintenance Agent';

export interface AgentToolTrace {
  stepIndex: number;
  agentRole: SpecialistAgentRole;
  toolName: string;
  args: Record<string, unknown>;
  outputSummary: string;
  durationMs: number;
}

export interface ProposedWorkOrderAction {
  proposalId: string;
  assetId: string;
  assetName: string;
  title: string;
  description: string;
  priority: Severity;
  assignedRole: UserPersona;
  checklistItems: Array<{ label: string; completed: boolean }>;
  safetyNote: string;
  status: 'pending' | 'approved' | 'dismissed';
}

export interface AgentTurn {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  agentRolesUsed?: SpecialistAgentRole[];
  toolTraces?: AgentToolTrace[];
  structuredFindings?: {
    documentedObservations: string[];
    possibleCauses: string[];
    safeNextSteps: string[];
    missingData: string[];
  };
  citations?: Array<{
    docTitle: string;
    section: string;
    sourceType: 'sample_demo' | 'uploaded';
  }>;
  proposedActions?: ProposedWorkOrderAction[];
  safetyEscalation?: string;
  modelUsed?: string;
  timestamp: string;
}

export interface WorkOrderChecklistItem {
  label: string;
  completed: boolean;
}

export interface WorkOrderRecord {
  id: string;
  orderCode: string;
  assetId: string;
  assetName: string;
  title: string;
  description: string;
  priority: Severity;
  status: 'open' | 'in_progress' | 'pending_verification' | 'completed';
  source: 'manual' | 'agent_proposal' | 'multimodal_diagnosis' | 'anomaly';
  assignedRole: UserPersona;
  linkedAnomalyId?: string;
  linkedDiagnosisId?: string;
  checklistItems: WorkOrderChecklistItem[];
  dueDate: string;
  createdAt: string;
  updatedAt: string;
}

export interface MaintenanceReportRecord {
  id: string;
  reportCode: string;
  reportType: 'incident_summary' | 'fleet_health' | 'maintenance_audit';
  title: string;
  executiveSummary: string;
  findingsMarkdown: string;
  recordCountsSummary: string;
  modelUsed?: string;
  createdAt: string;
}

export interface PreventiveScheduleItem {
  id: string;
  assetId: string;
  assetName: string;
  task: string;
  cadence: string;
  nextDue: string;
  ownerRole: UserPersona;
  note: string;
}

// Phase 2: Firestore-backed persistent API models
export type Phase2EquipmentType =
  | 'Solar PV'
  | 'Inverter'
  | 'LFP Battery'
  | 'Battery Management System';

export type Phase2DataSource = 'SIMULATED' | 'MANUAL_ENTRY' | 'INGESTED_PAYLOAD';

export type UserRole = 'technician' | 'manager' | 'admin';

export interface UserProfileRecord {
  uid: string;
  displayName: string;
  email: string;
  role: UserRole;
  displayPersona: UserPersona;
  activeSiteId?: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface SavedEquipmentRecord {
  equipmentId: string;
  ownerUid: string;
  siteId?: string;
  assetCode: string;
  equipmentName: string;
  equipmentType: Phase2EquipmentType;
  category: string;
  manufacturer: string;
  model: string;
  installationLocation: string;
  nominalVoltageV?: number;
  maxVoltageV?: number;
  ratedPowerKw?: number;
  maxCurrentA?: number;
  operatingTempMinC?: number;
  operatingTempMaxC?: number;
  operationalStatus: 'operational' | 'warning' | 'critical' | 'offline' | 'maintenance';
  statusReason?: string;
  healthStatus: HealthStatus;
  dataSource: Phase2DataSource;
  isSimulated?: boolean;
  provenance: DataProvenance;
  supportedTelemetryFields?: string[];
  createdAt: string;
  updatedAt: string;
}

export interface TelemetryFreshness {
  ageSeconds: number | null;
  isStale: boolean;
  freshnessNotice: string;
}

export interface StoredTelemetryRecord {
  id?: string;
  telemetryId: string;
  eventId?: string;
  ownerUid: string;
  equipmentId: string;
  equipmentType?: Phase2EquipmentType;
  timestamp: string;
  receivedAt?: string;
  dataSource: Phase2DataSource;
  isSimulated?: boolean;
  readings?: Record<string, unknown>;
  units?: Record<string, string>;
  originalUnits?: Record<string, string>;
  originalReadings?: Record<string, unknown>;
  unitConversions?: string[];
  validationStatus: 'VALID' | 'VALID_WITH_WARNINGS' | 'FLAGGED';
  validationNotes?: string[];
  voltage?: number;
  current?: number;
  temperature?: number;
  power?: number;
  stateOfCharge?: number;
  cellDeltaMv?: number;
  fanRpm?: number;
  notes?: string;
  createdAt: string;
}

export interface LatestTelemetryResponse {
  equipmentId: string;
  equipmentName: string;
  equipmentType: Phase2EquipmentType;
  operationalStatus: SavedEquipmentRecord['operationalStatus'];
  dataSource?: Phase2DataSource;
  isSimulated?: boolean;
  timestamp?: string;
  receivedAt?: string;
  freshness: TelemetryFreshness | null;
  latest: StoredTelemetryRecord | null;
  message?: string;
}

export interface TelemetryHistoryResponse {
  equipmentId: string;
  equipmentName: string;
  equipmentType: Phase2EquipmentType;
  order: 'asc' | 'desc';
  timeRange: { from: string | null; to: string | null };
  history: StoredTelemetryRecord[];
  pagination: PaginationMeta;
}

export type FaultSeverity = 'INFORMATIONAL' | 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';

export type FaultEventStatus =
  | 'OBSERVED'
  | 'INVESTIGATING'
  | 'ESCALATED'
  | 'RESOLVED'
  | 'FALSE_POSITIVE';

export type FaultDetectionMethod =
  | 'RULE_BASED'
  | 'TREND_BASED'
  | 'MULTI_MEASUREMENT_CORRELATION'
  | 'RULE_AND_TREND'
  | 'CORRELATED_WITH_AI_INTERPRETATION';

export type FaultDetectionOutcomeCode =
  | 'ANOMALIES_DETECTED'
  | 'NOMINAL'
  | 'INSUFFICIENT_DATA'
  | 'INSUFFICIENT_CONFIGURATION';

export type DataQualityStatus = 'GOOD' | 'DEGRADED' | 'STALE' | 'INVALID' | 'NO_DATA';

export type MonitoringStatus =
  | 'NOMINAL'
  | 'ATTENTION'
  | 'ABNORMAL'
  | 'STALE_DATA'
  | 'INSUFFICIENT_DATA'
  | 'INSUFFICIENT_CONFIGURATION';

export interface AiFaultInterpretation {
  summary: string;
  patternExplanation: string;
  additionalLimitations: string[];
  modelUsed: string;
  disclaimer: string;
}

export interface MonitoringObservedCondition {
  metric: string;
  value: number | string;
  unit: string;
  status: string;
  specReference?: string;
  detail: string;
}

export interface MonitoringDetectedChange {
  metric: string;
  previousValue: number;
  currentValue: number;
  baselineMean?: number;
  baselineStdDev?: number;
  delta: number;
  deltaPercent?: number;
  zScore?: number;
  direction: 'INCREASE' | 'DECREASE' | 'STABLE';
  isUnusual: boolean;
  basis: string;
}

export interface MonitoringResultRecord {
  monitoringId: string;
  ownerUid: string;
  equipmentId: string;
  equipmentName: string;
  equipmentType: Phase2EquipmentType;
  operationalStatus: SavedEquipmentRecord['operationalStatus'];
  monitoringTimestamp: string;
  latestTelemetry: {
    telemetryId: string;
    timestamp: string;
    receivedAt: string;
    dataSource: Phase2DataSource;
    isSimulated: boolean;
    validationStatus: 'VALID' | 'VALID_WITH_WARNINGS' | 'FLAGGED';
    readings: Record<string, unknown>;
    units: Record<string, string>;
    notes?: string;
  } | null;
  dataSource: Phase2DataSource | 'NONE';
  isSimulated: boolean;
  dataQualityStatus: DataQualityStatus;
  dataQualityIssues: string[];
  observedConditions: MonitoringObservedCondition[];
  detectedChanges: MonitoringDetectedChange[];
  missingMeasurements: string[];
  monitoringStatus: MonitoringStatus;
  configurationStatus: 'COMPLETE' | 'PARTIAL' | 'MISSING';
  missingSpecifications: string[];
  historySummary: {
    totalRecordsAnalyzed: number;
    validRecordsCount: number;
    flaggedRecordsCount: number;
    baselineSampleCount: number;
    hasSufficientBaseline: boolean;
    oldestTimestamp: string | null;
    newestTimestamp: string | null;
    ageSeconds: number | null;
    isStale: boolean;
    sourceMix: Phase2DataSource[];
  };
  evidenceReferences: Array<{
    type: 'equipment' | 'telemetry' | 'spec' | 'history';
    id: string;
    timestamp?: string;
    summary: string;
  }>;
  limitations: string[];
  createdAt?: string;
}

export interface StoredFaultEventRecord {
  faultId: string;
  dedupeKey?: string;
  ownerUid: string;
  equipmentId: string;
  equipmentName?: string;
  equipmentType?: Phase2EquipmentType;
  monitoringId?: string;
  assetCode?: string;
  detectedAt: string;
  lastObservedAt?: string;
  observationCount?: number;
  faultCategory: string;
  severity: Severity | FaultSeverity;
  eventStatus?: FaultEventStatus;
  status: 'open' | 'acknowledged' | 'resolved';
  observation?: string;
  description: string;
  supportingEvidence?: string[];
  evidence: string;
  affectedMeasurements?: string[];
  detectionMethod?: FaultDetectionMethod;
  limitations?: string[];
  safetyGuidance?: string;
  aiInterpretation?: AiFaultInterpretation;
  detectionSource: string;
  dataSource?: Phase2DataSource;
  isSimulated?: boolean;
  statusReason?: string;
  resolutionEvidence?: string;
  createdAt: string;
  updatedAt?: string;
  sourceCollection?: string;
}

export interface FaultDetectionRunResponse {
  runId: string;
  agentPipeline: string[];
  outcomeCode: FaultDetectionOutcomeCode;
  summary: string;
  monitoringResult: MonitoringResultRecord;
  faultEvents: StoredFaultEventRecord[];
  createdCount: number;
  updatedCount: number;
  deduplicatedCount: number;
  usedAiInterpretation: boolean;
  aiNotice?: string;
  limitations: string[];
}

export interface MaintenanceHistoryRecord {
  historyId: string;
  ownerUid: string;
  equipmentId: string;
  workOrderId: string;
  maintenanceDescription: string;
  completedBy: string;
  completionStatus: 'completed' | 'verified' | 'escalated' | 'cancelled';
  createdAt: string;
}

export interface PaginationMeta {
  limit: number;
  offset: number;
  total: number;
  hasMore: boolean;
}

export type DiagnosticStatus =
  | 'CONFIRMED_OBSERVATION'
  | 'POSSIBLE_CAUSE'
  | 'INSUFFICIENT_EVIDENCE'
  | 'REQUIRES_TECHNICIAN_INSPECTION'
  | 'ESCALATED';

export type TroubleshootingStatus =
  | 'READY_FOR_REVIEW'
  | 'INSUFFICIENT_EVIDENCE'
  | 'REQUIRES_TECHNICIAN_INSPECTION'
  | 'ESCALATED';

export type QualitativeEvidenceLevel = 'LIMITED' | 'MODERATE' | 'CORROBORATED';

export interface DiagnosticEvidenceItem {
  label: 'CONFIRMED_OBSERVATION';
  sourceType: 'FAULT_EVENT' | 'TELEMETRY' | 'MONITORING_AGENT' | 'EQUIPMENT_SPEC' | 'HISTORICAL_FAULT';
  referenceId: string;
  timestamp?: string;
  statement: string;
}

export interface DiagnosticPossibleCause {
  label: 'POSSIBLE_CAUSE';
  title: string;
  explanation: string;
  qualitativeEvidenceLevel: QualitativeEvidenceLevel;
  supportingEvidence: string[];
  missingEvidence: string[];
  sourceBasis: 'TELEMETRY_AND_SPECS' | 'DOCUMENTED_REFERENCE' | 'AI_INTERPRETATION';
  documentCitation?: string;
}

export interface DiagnosticTechnicalReference {
  docId: string;
  docTitle: string;
  section: string;
  sourceType: 'uploaded' | 'sample_demo';
  sourceLabel: string;
  excerpt: string;
  relevanceScore: number;
  isManufacturerApproved: boolean;
}

export interface DiagnosticReportRecord {
  diagnosticId: string;
  reportId: string;
  dedupeKey: string;
  ownerUid: string;
  equipmentId: string;
  equipmentName: string;
  equipmentCategory: Phase2EquipmentType;
  manufacturer: string;
  model: string;
  faultEventId: string;
  faultId: string;
  faultCategory: string;
  faultSeverity: FaultSeverity;
  monitoringId?: string;
  dataSource: Phase2DataSource | 'NONE';
  isSimulated: boolean;
  observedCondition: string;
  diagnosticSummary: string;
  evidence: DiagnosticEvidenceItem[];
  evidenceReferences: string[];
  possibleCauses: DiagnosticPossibleCause[];
  missingInformation: string[];
  diagnosticLimitations: string[];
  limitations: string[];
  recommendedNextAssessment: string;
  recommendedNextAction: string;
  escalationRequired: boolean;
  safetyEscalationRequired: boolean;
  escalationReason?: string;
  technicalReferences: DiagnosticTechnicalReference[];
  documentationStatus:
    | 'DOCUMENTED_MATCH_FOUND'
    | 'SAMPLE_REFERENCE_ONLY'
    | 'NO_RELEVANT_DOCUMENTATION';
  documentationNotice: string;
  status: DiagnosticStatus;
  aiSynthesisStatus: 'COMPLETED' | 'SKIPPED' | 'UNAVAILABLE' | 'FAILED';
  geminiModelUsed?: string;
  aiErrorNotice?: string;
  inputReferences: {
    faultEventId: string;
    equipmentId: string;
    monitoringId?: string;
    telemetryIds: string[];
    previousFaultIds: string[];
    documentIds: string[];
  };
  createdByAgent: 'Diagnostic Agent';
  generatedAt: string;
  createdAt: string;
}

export interface TroubleshootingGuideRecord {
  guideId: string;
  dedupeKey: string;
  ownerUid: string;
  equipmentId: string;
  equipmentName: string;
  equipmentCategory: Phase2EquipmentType;
  diagnosticId: string;
  faultEventId: string;
  faultCategory: string;
  faultSeverity: string;
  assessmentGuidance: {
    initialAssessment: string[];
    safeVisualObservations: string[];
    operatorQuestions: string[];
    preventiveConsiderations: string[];
  };
  informationToVerify: string[];
  documentationReferences: DiagnosticTechnicalReference[];
  documentationNotice: string;
  qualificationRequirements: string[];
  safetyWarnings: string[];
  escalationConditions: string[];
  escalationRequired: boolean;
  status: TroubleshootingStatus;
  aiSynthesisStatus: 'COMPLETED' | 'SKIPPED' | 'UNAVAILABLE' | 'FAILED';
  geminiModelUsed?: string;
  aiErrorNotice?: string;
  inputReferences: {
    diagnosticId: string;
    faultEventId: string;
    equipmentId: string;
    documentIds: string[];
  };
  createdByAgent: 'Troubleshooting Agent';
  createdAt: string;
}

export interface DiagnosticRunResponse {
  runId: string;
  agentName: 'Diagnostic Agent';
  deduplicated: boolean;
  durationMs: number;
  diagnosticReport: DiagnosticReportRecord;
}

export interface TroubleshootingRunResponse {
  runId: string;
  agentName: 'Troubleshooting Agent';
  deduplicated: boolean;
  durationMs: number;
  troubleshootingGuide: TroubleshootingGuideRecord;
}

// ---------------------------------------------------------------------------
// Phase 6: Maintenance Agent, Predictive Maintenance & Work Order Governance
// ---------------------------------------------------------------------------

export type MaintenanceRecommendationCategory =
  | 'PREVENTIVE_MAINTENANCE'
  | 'CONDITION_BASED_MAINTENANCE'
  | 'TECHNICIAN_INSPECTION'
  | 'SAFETY_ESCALATION'
  | 'DOCUMENTATION_REVIEW'
  | 'RECURRING_FAULT_REVIEW';

export type MaintenancePriority = 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';

export type MaintenanceRecommendationStatus =
  | 'PENDING_REVIEW'
  | 'SCHEDULED'
  | 'IN_PROGRESS'
  | 'COMPLETED'
  | 'DISMISSED';

export type WorkOrderApprovalStatus = 'PENDING_APPROVAL' | 'APPROVED' | 'REJECTED';

export type WorkOrderWorkStatus =
  | 'DRAFT'
  | 'PENDING_APPROVAL'
  | 'APPROVED'
  | 'ASSIGNED'
  | 'IN_PROGRESS'
  | 'COMPLETED'
  | 'REJECTED'
  | 'CANCELLED'
  | 'ON_HOLD';

export interface MaintenanceEvidenceItem {
  sourceType:
    | 'DIAGNOSTIC_REPORT'
    | 'TROUBLESHOOTING_GUIDE'
    | 'FAULT_EVENT'
    | 'TELEMETRY'
    | 'MAINTENANCE_HISTORY'
    | 'DOCUMENTATION'
    | 'WORK_ORDER';
  referenceId: string;
  summary: string;
  timestamp?: string;
}

export interface Phase6RecommendationRecord {
  recommendationId: string;
  dedupeKey: string;
  ownerUid: string;
  equipmentId: string;
  equipmentName: string;
  equipmentCategory: Phase2EquipmentType;
  manufacturer: string;
  model: string;
  category: MaintenanceRecommendationCategory;
  priority: MaintenancePriority;
  reason: string;
  recommendation: string;
  evidence: MaintenanceEvidenceItem[];
  evidenceReferences: string[];
  relatedFaultEvents: string[];
  relatedDiagnostics: string[];
  relatedTroubleshootingGuides: string[];
  suggestedAction: string;
  recommendedAssessment: string;
  qualificationRequirements: string[];
  documentationReferences: DiagnosticTechnicalReference[];
  documentationNotice: string;
  safetyWarnings: string[];
  escalationRequired: boolean;
  requiresHumanReview: boolean;
  uncertaintyWarnings: string[];
  isRecurringIssue: boolean;
  recurringFaultCount: number;
  suggestedReviewDate: string | null;
  scheduleBasis: string;
  status: MaintenanceRecommendationStatus;
  approvalStatus: 'pending' | 'approved' | 'rejected';
  aiSynthesisStatus: 'COMPLETED' | 'SKIPPED' | 'UNAVAILABLE' | 'FAILED';
  geminiModelUsed?: string;
  aiErrorNotice?: string;
  distinctionNotice: string;
  createdByAgent: 'Maintenance Agent';
  createdAt: string;
  updatedAt: string;
}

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

export interface Phase6AuditLogRecord {
  auditId: string;
  ownerUid: string;
  userId: string;
  userRole: UserRole;
  action: string;
  resourceType: 'WORK_ORDER' | 'MAINTENANCE_RECOMMENDATION' | 'MAINTENANCE_HISTORY';
  resourceId: string;
  previousStatus: string;
  newStatus: string;
  notes?: string;
  timestamp: string;
  createdAt: string;
}

export interface MaintenanceOverviewMetrics {
  totalRecommendations: number;
  pendingRecommendationsCount: number;
  pendingApprovalsCount: number;
  approvedWorkOrdersCount: number;
  inProgressWorkOrdersCount: number;
  completedMaintenanceCount: number;
  overdueTasksCount: number;
  upcomingScheduledCount: number;
  recurringEquipmentIssuesCount: number;
  unresolvedHighPriorityCount: number;
}

export interface AgentPipelineStageStatus {
  agentName: SpecialistAgentRole;
  state: 'IDLE' | 'RUNNING' | 'COMPLETED' | 'FAILED' | 'WAITING_FOR_APPROVAL';
  lastRunId: string | null;
  lastRunAt: string | null;
  equipmentId: string | null;
  outcomeCode: string | null;
  errorMessage: string | null;
  durationMs: number | null;
  pendingApprovalsCount: number;
}

export interface MaintenanceAgentRunResponse {
  runId: string;
  agentName: 'Maintenance Agent';
  deduplicated: boolean;
  durationMs: number;
  recommendation: Phase6RecommendationRecord;
  workOrderDraft: Phase6WorkOrderRecord | null;
  workOrderDraftNotice: string;
}

export type OrchestratorStageStatus =
  | 'COMPLETED'
  | 'SKIPPED'
  | 'FAILED'
  | 'WAITING_FOR_APPROVAL';

export interface OrchestratorStageResult {
  stageOrder: number;
  agentName: SpecialistAgentRole;
  status: OrchestratorStageStatus;
  durationMs: number;
  runId: string | null;
  artifactId: string | null;
  artifactType:
    | 'monitoringResult'
    | 'faultEvent'
    | 'diagnosticReport'
    | 'troubleshootingGuide'
    | 'maintenanceRecommendation';
  summary: string;
  errorMessage?: string;
}

export interface FiveAgentOrchestrationResponse {
  orchestrationId: string;
  equipmentId: string;
  startedAt: string;
  completedAt: string;
  totalDurationMs: number;
  overallStatus: 'COMPLETED' | 'PARTIAL_FAILURE' | 'WAITING_FOR_APPROVAL' | 'FAILED';
  stages: OrchestratorStageResult[];
  artifacts: {
    monitoringId: string | null;
    monitoringStatus: string | null;
    faultEventIds: string[];
    primaryFaultEventId: string | null;
    primaryFaultSeverity: string | null;
    diagnosticId: string | null;
    diagnosticStatus: string | null;
    troubleshootingGuideId: string | null;
    troubleshootingStatus: string | null;
    recommendationId: string | null;
    recommendationPriority: string | null;
    workOrderDraftId: string | null;
    workOrderApprovalStatus: string | null;
  };
  humanApprovalRequired: boolean;
  summary: string;
}

export interface SystemOverviewResponse {
  generatedAt: string;
  currentUserRole: UserRole;
  counts: {
    equipmentTotal: number;
    demoEquipmentCount: number;
    realEquipmentCount: number;
    activeFaultsCount: number;
    criticalFaultsCount: number;
    diagnosticsCount: number;
    pendingRecommendationsCount: number;
    pendingApprovalsCount: number;
    activeWorkOrdersCount: number;
    completedMaintenanceCount: number;
    ragDocumentsCount: number;
    recentAgentRunsCount: number;
  };
  maintenanceOverview: MaintenanceOverviewMetrics;
  recentAgentRuns: Array<{
    runId: string;
    agentName: string;
    equipmentId: string;
    status: string;
    outcomeCode: string;
    durationMs: number | null;
    createdAt: string;
  }>;
}

export interface DemoSeedResponse {
  mode: 'SIMULATED_DEMO';
  provenance: 'SIMULATED';
  primaryDemoEquipmentId: string;
  createdEquipmentIds: string[];
  existingEquipmentIds: string[];
  createdTelemetryCount: number;
  notice: string;
}

export interface DemoResetResponse {
  resetCompleted: boolean;
  userRole: UserRole;
  deletedCounts: Record<string, number>;
  skippedImmutableCount: number;
  preservedCollections: string[];
  notice: string;
}

// ---------------------------------------------------------------------------
// Phase 8: Advanced Multimodal Intelligence & Grounded Knowledge Engine (RAG)
// ---------------------------------------------------------------------------

export type Phase8ImageCategory =
  | 'solar_panel'
  | 'inverter_display'
  | 'equipment_label'
  | 'bms_screen'
  | 'warning_indicator'
  | 'maintenance_photo'
  | 'other';

export interface Phase8ImageAnalysisResult {
  analysisId: string;
  ownerUid: string;
  equipmentId?: string;
  equipmentName?: string;
  imageCategory: Phase8ImageCategory;
  imageReference: {
    fileName: string;
    mimeType: string;
    sizeBytes: number;
    sha256: string;
    imageCategory: Phase8ImageCategory;
  };
  imageQualityAdequacy: 'ADEQUATE' | 'LOW_CLARITY' | 'UNREADABLE';
  observedVisibleFeatures: string[];
  possibleAbnormalities: string[];
  readableTextOrErrorCodes: string[];
  relevantEquipmentContext: {
    equipmentId?: string;
    equipmentName?: string;
    equipmentType?: string;
    manufacturer?: string;
    model?: string;
    operationalStatus?: string;
  };
  evidenceLimitations: string[];
  recommendedNextAssessment: string[];
  escalationRequirement: {
    required: boolean;
    reason: string;
    qualificationRequired: string;
  };
  aiSynthesisStatus: 'COMPLETED' | 'UNAVAILABLE' | 'FAILED';
  geminiModelUsed: string;
  aiErrorNotice?: string;
  timestamp: string;
}

export interface Phase8ErrorLogAnalysisResult {
  analysisId: string;
  ownerUid: string;
  equipmentId?: string;
  equipmentName?: string;
  manufacturer: string;
  model: string;
  parsedLogSummary: {
    totalLines: number;
    timestamps?: string[];
    timestampsCount?: number;
    equipmentIdentifiers: string[];
    warningCategories: string[];
    eventSequence?: Array<{
      lineNumber: number;
      timestamp: string | null;
      severity: string;
      code?: string;
      message: string;
    }>;
    availableMeasurements?: Array<{
      metric: string;
      value: string;
      lineNumber: number;
    }>;
    repeatedWarnings?: Array<{
      pattern: string;
      count: number;
    }>;
    missingFields?: string[];
  };
  identifiedErrorCodes: Array<{
    code: string;
    occurrences: number;
    manufacturerScope: string;
    documentedMeaning: string;
    sourceCitation?: string;
    scopeWarning: string;
  }>;
  supportingEvidence: string[];
  possibleExplanations: string[];
  missingInformation: string[];
  diagnosticLimitations: string[];
  relevantTechnicalReferences: Array<{
    documentId: string;
    title: string;
    manufacturer: string;
    equipmentModel: string;
    pageNumber: number;
    sectionHeading: string;
    sourceType: 'sample_demo' | 'uploaded';
    excerpt: string;
  }>;
  escalationRequirement: {
    required: boolean;
    reason: string;
  };
  aiSynthesisStatus: 'COMPLETED' | 'SKIPPED' | 'UNAVAILABLE' | 'FAILED';
  geminiModelUsed: string;
  aiErrorNotice?: string;
  timestamp: string;
}

export type Phase8DocumentType =
  | 'oem_manual'
  | 'service_bulletin'
  | 'datasheet'
  | 'error_code_table'
  | 'troubleshooting_guide'
  | 'safety_standard'
  | 'maintenance_checklist'
  | 'other';

export interface Phase8KnowledgeDocument {
  documentId: string;
  ownerUid: string;
  title: string;
  documentName: string;
  manufacturer: string;
  equipmentModel: string;
  equipmentType: Phase2EquipmentType | 'General';
  documentType: Phase8DocumentType;
  category: 'solar_inverter' | 'bms_service' | 'safety_reference' | 'custom';
  sourceType: 'sample_demo' | 'uploaded';
  version: string;
  contentHash: string;
  extractionQuality: 'HIGH' | 'MODERATE' | 'LOW_TEXT_WARNING' | 'FAILED';
  extractionWarning?: string;
  pageCount: number;
  chunkCount: number;
  embeddedCount: number;
  mimeType: string;
  fileSizeBytes: number;
  uploadedBy: string;
  documentStatus: 'uploaded' | 'indexed' | 'failed' | 'archived';
  storageReference: string;
  disclaimer: string;
  uploadedAt: string;
  createdAt: string;
  updatedAt: string;
}

export interface Phase8KnowledgeCitation {
  documentId: string;
  title: string;
  manufacturer: string;
  equipmentModel: string;
  equipmentType: Phase2EquipmentType | 'General';
  documentType: Phase8DocumentType;
  version: string;
  pageNumber: number;
  sectionHeading: string;
  sourceType: 'sample_demo' | 'uploaded';
  excerpt: string;
  score: number;
}

export interface Phase8KnowledgeQueryResult {
  queryId: string;
  ownerUid: string;
  equipmentId?: string;
  manufacturer?: string;
  equipmentModel?: string;
  selectedDocumentIds: string[];
  queryText: string;
  answer: string;
  documentedInformation: string[];
  aiInterpretation: string[];
  insufficientEvidence: string[];
  citations: Phase8KnowledgeCitation[];
  evidenceQuality: 'HIGH' | 'MODERATE' | 'LOW' | 'INSUFFICIENT';
  missingDocumentWarning?: string;
  abstained: boolean;
  modelUsed: string;
  aiSynthesisStatus: 'COMPLETED' | 'ABSTAINED' | 'UNAVAILABLE' | 'FAILED';
  aiErrorNotice?: string;
  usedSemanticEmbeddings?: boolean;
  timestamp: string;
}

// ---------------------------------------------------------------------------
// Phase 9: Advanced Predictive Analytics, Health Intelligence & 3D Twin
// ---------------------------------------------------------------------------

export type AnalyticsTimeWindow = '24h' | '7d' | '30d' | 'custom';

export type HealthOverallCondition =
  | 'NORMAL'
  | 'ATTENTION_REQUIRED'
  | 'FAULT_DETECTED'
  | 'CRITICAL_ESCALATION'
  | 'DATA_UNAVAILABLE'
  | 'INSUFFICIENT_CONFIGURATION';

export type PredictiveInsightOutcome =
  | 'CONDITION_STABLE'
  | 'TREND_REQUIRES_REVIEW'
  | 'RECURRING_FAULT_PATTERN'
  | 'MAINTENANCE_ASSESSMENT_RECOMMENDED'
  | 'INSUFFICIENT_DATA';

export type DigitalTwinArchitecture = 'solar_pv' | 'inverter' | 'lfp_battery' | 'bms';

export type DigitalTwinVisualState =
  | 'NORMAL'
  | 'ATTENTION_REQUIRED'
  | 'FAULT_DETECTED'
  | 'CRITICAL_ESCALATION'
  | 'DATA_UNAVAILABLE';

export interface MetricTrendStat {
  metric: string;
  label: string;
  unit: string;
  sampleCount: number;
  min: number;
  max: number;
  average: number;
  latest: number;
  earliest: number;
  delta: number;
  deltaPercent: number | null;
  slopePerHour: number | null;
  trendDirection: 'RISING' | 'FALLING' | 'STABLE' | 'INSUFFICIENT_DATA';
  abnormalCount: number;
  repeatedAbnormal: boolean;
  specLimitLabel?: string;
}

export interface SpecComparisonItem {
  metric: string;
  latestValue: number | string;
  unit: string;
  status: 'WITHIN_SPEC' | 'APPROACHING_SPEC' | 'OUT_OF_SPEC' | 'UNCONFIGURED_SPEC' | 'STATUS_ALERT';
  configuredRange: string;
  detail: string;
}

export interface AnalyticsTimeSeriesPoint {
  telemetryId: string;
  timestamp: string;
  dataSource: Phase2DataSource;
  isSimulated: boolean;
  validationStatus: 'VALID' | 'VALID_WITH_WARNINGS' | 'FLAGGED';
  metrics: Record<string, number>;
  bmsStatus?: string;
}

export interface TelemetryTrendAnalyticsResult {
  snapshotId: string;
  equipmentId: string;
  equipmentName: string;
  equipmentType: Phase2EquipmentType;
  timeWindow: AnalyticsTimeWindow;
  fromTimestamp: string;
  toTimestamp: string;
  sampleCount: number;
  totalOwnedRecordsForEquipment: number;
  dataSourcesPresent: Phase2DataSource[];
  containsSimulatedData: boolean;
  mixedSourcesWarning: string | null;
  metricStats: MetricTrendStat[];
  sensorQuality: {
    status: 'GOOD' | 'DEGRADED' | 'STALE' | 'NO_DATA';
    totalInWindow: number;
    validCount: number;
    warningCount: number;
    flaggedCount: number;
    invalidTimestampCount: number;
    missingMeasurementRate: number;
    largestGapMinutes: number | null;
    staleThresholdSeconds: number;
    latestTimestamp: string | null;
    ageSeconds: number | null;
    isStale: boolean;
    issues: string[];
  };
  specComparisons: SpecComparisonItem[];
  missingSpecifications: string[];
  timeSeries: AnalyticsTimeSeriesPoint[];
  limitations: string[];
  generatedAt: string;
}

export interface TransparentHealthIndex {
  available: boolean;
  score: number | null;
  maxScore: number;
  label: string;
  formulaDescription: string;
  weightsUsed: {
    specCompliance: number;
    activeFaults: number;
    trendStability: number;
    dataCompleteness: number;
  };
  completenessPenalty: number;
  componentBreakdown: {
    specComplianceScore: number;
    faultPenaltyScore: number;
    trendStabilityScore: number;
    dataCompletenessScore: number;
  };
  disclaimer: string;
}

export interface EquipmentHealthAssessmentRecord {
  assessmentId: string;
  ownerUid: string;
  equipmentId: string;
  equipmentName: string;
  equipmentType: Phase2EquipmentType;
  manufacturer: string;
  model: string;
  overallCondition: HealthOverallCondition;
  healthIndex: TransparentHealthIndex;
  dataCompleteness: {
    expectedMetricsCount: number;
    observedMetricsCount: number;
    completenessRatio: number;
    missingMetrics: string[];
    sampleCount: number;
    hasHistoricalBaseline: boolean;
  };
  telemetryFreshness: {
    latestTimestamp: string | null;
    ageSeconds: number | null;
    isStale: boolean;
    staleThresholdSeconds: number;
    freshnessStatus: 'FRESH' | 'STALE' | 'NO_DATA';
  };
  dataSourceSummary: {
    latestSource: Phase2DataSource | 'NONE';
    containsSimulatedData: boolean;
    sourcesPresent: Phase2DataSource[];
    provenanceNotice: string;
  };
  supportingMeasurements: Array<{
    metric: string;
    value: number | string;
    unit: string;
    status: string;
    specReference?: string;
  }>;
  historicalTrends: Array<{
    metric: string;
    unit: string;
    trendDirection: string;
    delta: number;
    slopePerHour: number | null;
    sampleCount: number;
    abnormalCount: number;
  }>;
  recentFaultSummary: {
    totalFaults: number;
    activeFaults: number;
    criticalFaults: number;
    highFaults: number;
    recurringFaultCategories: string[];
    latestFaultAt: string | null;
  };
  missingInformation: string[];
  limitations: string[];
  maintenanceReviewRequired: boolean;
  recommendedReviewReason: string;
  assessedAt: string;
  createdAt?: string;
}

export interface PredictiveInsightRecord {
  insightId: string;
  ownerUid: string;
  equipmentId: string;
  equipmentName: string;
  equipmentType: Phase2EquipmentType;
  outcome: PredictiveInsightOutcome;
  summary: string;
  reasoning: string[];
  supportingEvidence: Array<{
    sourceType:
      | 'TELEMETRY_TREND'
      | 'FAULT_HISTORY'
      | 'MAINTENANCE_HISTORY'
      | 'DIAGNOSTIC'
      | 'DOCUMENTATION';
    referenceId: string;
    summary: string;
    timestamp?: string;
  }>;
  limitations: string[];
  uncertaintyWarnings: string[];
  missingData: string[];
  dataSourceSummary: {
    sourcesPresent: Phase2DataSource[];
    containsSimulatedData: boolean;
    sampleCount: number;
  };
  maintenanceActionNeeded: boolean;
  safetyEscalationRequired: boolean;
  aiExplanationStatus: 'COMPLETED' | 'SKIPPED' | 'UNAVAILABLE' | 'FAILED';
  aiExplanationText?: string;
  geminiModelUsed?: string;
  generatedAt: string;
  createdAt?: string;
}

export interface DigitalTwinComponentState {
  id: string;
  name: string;
  code: string;
  subsystem: string;
  status: 'nominal' | 'warning' | 'critical' | 'unavailable';
  statusLabel: string;
  readingLabel: string;
  specRangeLabel: string;
}

export interface DigitalTwinStatePayload {
  equipmentId: string;
  assetCode: string;
  equipmentName: string;
  equipmentType: Phase2EquipmentType;
  manufacturer: string;
  model: string;
  installationLocation: string;
  operationalStatus: string;
  twinArchitecture: DigitalTwinArchitecture;
  visualState: DigitalTwinVisualState;
  visualStateLabel: string;
  isSimulated: boolean;
  isStale: boolean;
  dataSource: Phase2DataSource | 'NONE';
  lastUpdatedTimestamp: string | null;
  ageSeconds: number | null;
  staleThresholdSeconds: number;
  animationsAllowed: boolean;
  statusWarnings: string[];
  specs: {
    nominalVoltageV?: number;
    maxVoltageV?: number;
    ratedPowerKw?: number;
    maxCurrentA?: number;
    operatingTempMinC?: number;
    operatingTempMaxC?: number;
  };
  missingSpecifications: string[];
  latestReadings: Record<string, unknown>;
  latestUnits: Record<string, string>;
  components: DigitalTwinComponentState[];
  activeFaultsCount: number;
  criticalFaultsCount: number;
  activeFaults: Array<{
    faultId: string;
    faultCategory: string;
    severity: string;
    eventStatus: string;
    observation: string;
    detectedAt: string;
  }>;
  healthAssessment: EquipmentHealthAssessmentRecord;
  predictiveInsight: PredictiveInsightRecord;
  generatedAt: string;
}

export interface EquipmentIntelligenceBundle {
  equipment: {
    equipmentId: string;
    assetCode: string;
    ownerUid: string;
    equipmentName: string;
    equipmentType: Phase2EquipmentType;
    manufacturer: string;
    model: string;
    installationLocation: string;
    operationalStatus: string;
    dataSource: Phase2DataSource;
    specs: {
      nominalVoltageV?: number;
      maxVoltageV?: number;
      ratedPowerKw?: number;
      maxCurrentA?: number;
      operatingTempMinC?: number;
      operatingTempMaxC?: number;
    };
  };
  analytics: TelemetryTrendAnalyticsResult;
  healthAssessment: EquipmentHealthAssessmentRecord;
  predictiveInsight: PredictiveInsightRecord;
  faultTimeline: Array<{
    faultId: string;
    faultCategory: string;
    severity: string;
    eventStatus: string;
    observation: string;
    observationCount: number;
    detectedAt: string;
    lastObservedAt: string;
    isSimulated: boolean;
    dataSource: string;
  }>;
  maintenanceTimeline: Array<{
    historyId: string;
    workOrderId: string;
    maintenanceType: string;
    workSummary: string;
    completedBy: string;
    completionStatus: string;
    completedAt: string;
  }>;
}

export interface AnalyticsOverviewResponse {
  generatedAt: string;
  equipmentTotal: number;
  byCategory: Record<string, number>;
  telemetryCoverage: {
    totalReadings: number;
    simulatedReadingsCount: number;
    realOrManualReadingsCount: number;
    equipmentWithFreshTelemetry: number;
    equipmentWithStaleTelemetry: number;
    equipmentWithoutTelemetry: number;
  };
  faultSummary: {
    totalFaults: number;
    activeFaultsCount: number;
    criticalFaultsCount: number;
  };
  persistedAssessmentsCount: number;
  persistedInsightsCount: number;
  attentionPredictiveCount: number;
}

// ---------------------------------------------------------------------------
// Phase 10: Automated Maintenance Reports & Executive Intelligence Dashboard
// ---------------------------------------------------------------------------

export type Phase10ReportType =
  | 'EQUIPMENT_HEALTH_REPORT'
  | 'FAULT_INVESTIGATION_REPORT'
  | 'PREVENTIVE_MAINTENANCE_REPORT'
  | 'COMPLETED_WORK_ORDER_REPORT'
  | 'TELEMETRY_ANALYSIS_REPORT'
  | 'PERIODIC_MAINTENANCE_SUMMARY'
  | 'EXECUTIVE_OPERATIONAL_REPORT';

export interface Phase10ReportSnapshotRecord {
  reportId: string;
  reportCode: string;
  ownerUid: string;
  reportType: Phase10ReportType;
  title: string;
  equipmentId?: string;
  equipmentName?: string;
  equipmentCategory?: string;
  equipmentModel?: string;
  faultId?: string;
  workOrderId?: string;
  reportingPeriod: {
    from?: string;
    to?: string;
    label: string;
  };
  dataProvenance: 'SIMULATED' | 'MANUAL_ENTRY' | 'INGESTED_PAYLOAD' | 'MIXED' | 'NONE';
  containsSimulatedData: boolean;
  sourceRecordReferences: string[];
  sourceCounts: Record<string, number>;
  executiveSummary: string;
  aiSummaryStatus: 'COMPLETED' | 'SKIPPED' | 'UNAVAILABLE' | 'FAILED';
  aiGeneratedSummary?: string;
  aiModelUsed?: string;
  aiErrorNotice?: string;
  limitations: string[];
  generatedBy: string;
  generatedAt: string;
  fileStorageReference: string;
  fileSizeBytes: number;
  pdfSha256?: string;
  reportStatus: 'GENERATING' | 'COMPLETED' | 'FAILED';
  failureReason?: string;
  dataSnapshotVersion: string;
  reportPayload: {
    equipmentSummary?: {
      equipmentId: string;
      equipmentName: string;
      equipmentCategory: string;
      manufacturer: string;
      model: string;
      installationLocation: string;
      operationalStatus: string;
      specs: Array<{ label: string; value: string }>;
    } | null;
    sourceCounts?: Record<string, number>;
    metricStats?: Array<{
      metric: string;
      unit: string;
      sampleCount: number;
      min: number;
      average: number;
      max: number;
      latest: number;
      trendDirection: string;
      specLimit: string;
    }>;
    charts?: Array<{
      title: string;
      metricLabel: string;
      unit: string;
      provenanceNote: string;
      points: Array<{ timestamp: string; value: number }>;
    }>;
    faultsPreview?: Array<{
      faultId: string;
      equipmentName: string;
      category: string;
      severity: string;
      status: string;
      detectedAt: string;
      observation: string;
    }>;
    diagnosticsPreview?: Array<{
      diagnosticId: string;
      faultEventId: string;
      summary: string;
      hypotheses: string[];
      limitations: string[];
      generatedAt: string;
    }>;
    recommendationsPreview?: Array<{
      recommendationId: string;
      priority: string;
      category: string;
      status: string;
      summary: string;
    }>;
    workOrdersPreview?: Array<{
      orderCode: string;
      equipmentName: string;
      title: string;
      priority: string;
      approvalStatus: string;
      workStatus: string;
      assignedTo: string;
      dueDate: string;
      completionNotes: string;
    }>;
    historyPreview?: Array<{
      historyId: string;
      workOrderId: string;
      equipmentName: string;
      completedBy: string;
      completedAt: string;
      status: string;
      summary: string;
      completionNotes: string;
    }>;
    recommendedEscalations?: string[];
  };
  createdAt: string;
  updatedAt: string;
}

export interface Phase10AnalyticsFilters {
  from?: string;
  to?: string;
  category?: Phase2EquipmentType;
  equipmentId?: string;
  severity?: 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';
  priority?: 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';
  workOrderStatus?: string;
  reportType?: Phase10ReportType;
  excludeSimulated?: boolean;
}

export interface Phase10DailyBucket {
  date: string;
  count: number;
  breakdown: Record<string, number>;
}

export interface Phase10ExecutiveAnalyticsResponse {
  generatedAt: string;
  appliedFilters: Phase10AnalyticsFilters;
  hasAnyData: boolean;
  emptyStateNotice: string | null;
  dataProvenance: {
    containsSimulatedData: boolean;
    simulatedEquipmentCount: number;
    realEquipmentCount: number;
    simulatedTelemetryCount: number;
    realTelemetryCount: number;
  };
  equipmentOverview: {
    totalMonitored: number;
    byCategory: Record<string, number>;
    byOperationalStatus: Record<string, number>;
    healthyCount: number;
    warningCount: number;
    criticalOrFaultCount: number;
    offlineOrMaintenanceCount: number;
    needingPredictiveAssessmentCount: number;
    withFreshTelemetryCount: number;
    withStaleTelemetryCount: number;
    withoutTelemetryCount: number;
  };
  faultIntelligence: {
    totalFaults: number;
    openFaultsCount: number;
    resolvedFaultsCount: number;
    falsePositiveCount: number;
    bySeverity: Record<'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL', number>;
    recurringFaultCategories: Array<{ category: string; count: number }>;
    diagnosticCoverage: {
      faultsWithDiagnostics: number;
      faultsWithoutDiagnostics: number;
      coverageRatio: number | null;
    };
    recentFaults: StoredFaultEventRecord[];
    faultTimeline: Phase10DailyBucket[];
  };
  maintenanceIntelligence: {
    totalRecommendations: number;
    pendingRecommendationsCount: number;
    totalWorkOrders: number;
    pendingApprovalWorkOrdersCount: number;
    approvedWorkOrdersCount: number;
    assignedWorkOrdersCount: number;
    inProgressWorkOrdersCount: number;
    completedWorkOrdersCount: number;
    rejectedWorkOrdersCount: number;
    overdueWorkOrdersCount: number;
    maintenanceHistoryCount: number;
    recentCompletedWork: Phase6MaintenanceHistoryRecord[];
    overdueWorkOrders: Phase6WorkOrderRecord[];
  };
  operationalAnalytics: {
    averageResolutionTimeHours: number | null;
    resolutionSampleCount: number;
    maintenanceCompletionRate: number | null;
    telemetryTotalInScope: number;
    telemetryCoverageRatio: number | null;
    telemetryActivityTimeline: Phase10DailyBucket[];
    faultTrendsByDay: Phase10DailyBucket[];
    completionTrendsByDay: Phase10DailyBucket[];
    topRecurringEquipmentIssues: Array<{
      equipmentId: string;
      equipmentName: string;
      faultsCount: number;
      criticalCount: number;
      openWorkOrders: number;
    }>;
  };
  reportsSummary: {
    totalReports: number;
    completedReports: number;
    failedReports: number;
    recentReports: Array<{
      reportId: string;
      reportCode: string;
      reportType: string;
      title: string;
      equipmentId?: string;
      equipmentName?: string;
      reportStatus: string;
      dataProvenance: string;
      generatedAt: string;
      fileSizeBytes: number;
    }>;
  };
  pendingActions: {
    pendingApprovals: Phase6WorkOrderRecord[];
    unresolvedCriticalOrHighFaults: StoredFaultEventRecord[];
    overdueWorkOrders: Phase6WorkOrderRecord[];
  };
}


