import crypto from 'crypto';
import { ai, extractGeminiErrorMessage, GEMINI_MODELS, isGeminiConfigured, withGeminiTimeout } from '../gemini.ts';
import { ragStore } from '../ragStore.ts';
import { hydrateOwnedKnowledgeDocuments } from './knowledgeService.ts';
import {
  createFirestoreDocument,
  getFirestoreDocument,
  queryOwnedCollection,
} from './firestoreRest.ts';
import {
  normalizeStoredFaultEvent,
  type FaultSeverity,
  type Phase4FaultEvent,
} from './faultDetectionAgent.ts';
import {
  buildEquipmentContextFromDoc,
  type MonitoringEquipmentContext,
  type MonitoringResult,
  type NormalizedTelemetryItem,
} from './monitoringAgent.ts';
import { normalizeStoredTelemetryRecord } from './telemetryValidation.ts';
import type { Phase2DataSource, Phase2EquipmentType } from '../validation/phase2Schemas.ts';
import type { DiagnosticStatus } from '../validation/phase5Schemas.ts';

export type EvidenceLabel =
  | 'CONFIRMED_OBSERVATION'
  | 'POSSIBLE_CAUSE'
  | 'INSUFFICIENT_EVIDENCE'
  | 'REQUIRES_TECHNICIAN_INSPECTION'
  | 'ESCALATED';

export type QualitativeEvidenceLevel = 'LIMITED' | 'MODERATE' | 'CORROBORATED';

export interface DiagnosticEvidenceItem {
  label: 'CONFIRMED_OBSERVATION';
  sourceType:
    | 'FAULT_EVENT'
    | 'TELEMETRY'
    | 'MONITORING_AGENT'
    | 'EQUIPMENT_SPEC'
    | 'HISTORICAL_FAULT'
    | 'MULTIMODAL_IMAGE'
    | 'ERROR_LOG';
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
  // Phase 5 canonical fields
  diagnosticId: string;
  reportId: string; // Backward-compatible alias for Phase 2 schema
  dedupeKey: string;
  ownerUid: string;
  equipmentId: string;
  equipmentName: string;
  equipmentCategory: Phase2EquipmentType;
  manufacturer: string;
  model: string;
  faultEventId: string;
  faultId: string; // Backward-compatible alias for Phase 2 schema
  faultCategory: string;
  faultSeverity: FaultSeverity;
  monitoringId?: string;
  dataSource: Phase2DataSource | 'NONE';
  isSimulated: boolean;
  observedCondition: string;
  diagnosticSummary: string; // Backward-compatible alias
  evidence: DiagnosticEvidenceItem[];
  evidenceReferences: string[]; // Compact summary list for backward compatibility
  possibleCauses: DiagnosticPossibleCause[];
  missingInformation: string[];
  diagnosticLimitations: string[];
  limitations: string[]; // Backward-compatible alias
  recommendedNextAssessment: string;
  recommendedNextAction: string; // Backward-compatible alias
  escalationRequired: boolean;
  safetyEscalationRequired: boolean; // Backward-compatible alias
  escalationReason?: string;
  technicalReferences: DiagnosticTechnicalReference[];
  documentationStatus: 'DOCUMENTED_MATCH_FOUND' | 'SAMPLE_REFERENCE_ONLY' | 'NO_RELEVANT_DOCUMENTATION';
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

export interface DiagnosticInputBundle {
  ownerUid: string;
  equipment: MonitoringEquipmentContext;
  manufacturer: string;
  model: string;
  faultEvent: Phase4FaultEvent;
  latestMonitoring: MonitoringResult | null;
  telemetryHistory: NormalizedTelemetryItem[];
  previousFaultEvents: Phase4FaultEvent[];
  retrievedDocuments: DiagnosticTechnicalReference[];
  recentImageAnalyses?: Array<{
    analysisId: string;
    imageCategory: string;
    imageQualityAdequacy: string;
    observedVisibleFeatures: string[];
    readableTextOrErrorCodes: string[];
    timestamp: string;
  }>;
  recentErrorLogAnalyses?: Array<{
    analysisId: string;
    identifiedErrorCodes: Array<{ code: string; documentedMeaning: string }>;
    supportingEvidence: string[];
    timestamp: string;
  }>;
  uploadedDocsOnly?: boolean;
}

export interface GeminiDiagnosticSynthesis {
  additionalPossibleCauses: Array<{
    title: string;
    explanation: string;
    qualitativeEvidenceLevel: QualitativeEvidenceLevel;
    supportingEvidence: string[];
    missingEvidence: string[];
    citedDocTitle?: string;
  }>;
  additionalMissingInformation: string[];
  additionalLimitations: string[];
  recommendedNextAssessment?: string;
}

export type DiagnosticGeminiInvoker = (
  promptPayload: string,
  allowedDocTitles: string[]
) => Promise<{ synthesis: GeminiDiagnosticSynthesis; modelUsed: string }>;

const SAFETY_ESCALATION_FAULT_PATTERNS = [
  'OVERVOLTAGE',
  'OVERCURRENT',
  'THERMAL',
  'OVERTEMP',
  'BATTERY_THERMAL_CURRENT_CORRELATION',
  'BMS_REPORTED_PROTECTION_OR_FAULT',
  'UNDER_TEMPERATURE',
  'CELL_IMBALANCE',
  'INSULATION',
  'GROUND',
  'ARC',
];

const UNSUPPORTED_CERTAINTY_PATTERNS = [
  /\b\d{1,3}(?:\.\d+)?\s*%\s*(?:confidence|certainty|probability|likelihood|sure)\b/gi,
  /\bconfirmed root cause\b/gi,
  /\b100%\s*(?:confirmed|certain|caused)\b/gi,
  /\bdefinitely caused by\b/gi,
  /\bproves? without doubt\b/gi,
];

const HAZARDOUS_ACTION_PATTERNS = [
  /\bopen\s+(?:the\s+)?(?:enclosure|cabinet|inverter|panel|pack|cover|housing)\b/i,
  /\b(?:dismantle|disassemble|pry open|puncture)\s+(?:the\s+)?(?:battery|pack|cell|module)\b/i,
  /\b(?:bypass|defeat|override|disable|short[- ]?circuit)\s+(?:the\s+)?(?:interlock|bms|protection|breaker|fuse|safety)\b/i,
  /\b(?:probe|touch|tighten|re-?wire|disconnect|replace)\s+(?:live|energized|high[- ]?voltage|dc bus)\b/i,
];

export function sanitizeDiagnosticText(raw: string, maxLen = 600): string {
  let clean = raw.replace(/\s+/g, ' ').trim();
  for (const rx of UNSUPPORTED_CERTAINTY_PATTERNS) {
    clean = clean.replace(rx, 'possible contributing factor (unconfirmed without authorized inspection)');
  }
  if (HAZARDOUS_ACTION_PATTERNS.some((rx) => rx.test(clean))) {
    return 'Requires authorized technician assessment under official OEM lockout procedures; keep clear of energized electrical or battery equipment.';
  }
  return clean.slice(0, maxLen);
}

export function buildDiagnosticDedupeKey(params: {
  ownerUid: string;
  faultEventId: string;
  faultLastObservedAt: string;
  observationCount: number;
  latestTelemetryId: string;
  uploadedDocsOnly: boolean;
}): string {
  const raw = [
    params.ownerUid,
    params.faultEventId,
    params.faultLastObservedAt,
    String(params.observationCount),
    params.latestTelemetryId,
    params.uploadedDocsOnly ? 'uploaded_only' : 'all_docs',
  ].join('|');
  return crypto.createHash('sha256').update(raw).digest('hex').slice(0, 32);
}

export function buildDeterministicDiagnosticId(dedupeKey: string, suffix?: string): string {
  const base = `diag_${dedupeKey.slice(0, 22)}`;
  return suffix ? `${base}_${suffix}` : base;
}

function getConfiguredSpecsSummary(specs: MonitoringEquipmentContext['specs']): {
  configuredKeys: string[];
  missingCoreKeys: string[];
} {
  const allKeys: Array<keyof MonitoringEquipmentContext['specs']> = [
    'nominalVoltageV',
    'maxVoltageV',
    'ratedPowerKw',
    'maxCurrentA',
    'operatingTempMinC',
    'operatingTempMaxC',
  ];
  const configuredKeys = allKeys.filter(
    (k) => typeof specs[k] === 'number' && Number.isFinite(specs[k])
  );
  const missingCoreKeys = allKeys.filter((k) => !configuredKeys.includes(k));
  return { configuredKeys, missingCoreKeys };
}

function mapEquipmentTypeToRagCategory(equipmentType: Phase2EquipmentType): string | undefined {
  if (equipmentType === 'Solar PV' || equipmentType === 'Inverter') return 'solar_inverter';
  if (equipmentType === 'LFP Battery' || equipmentType === 'Battery Management System') {
    return 'bms_service';
  }
  return undefined;
}

export async function retrieveTechnicalDocumentationForFault(params: {
  idToken?: string;
  ownerUid?: string;
  equipmentType: Phase2EquipmentType;
  manufacturer: string;
  model: string;
  faultCategory: string;
  observation: string;
  affectedMeasurements?: string[];
  uploadedDocsOnly?: boolean;
}): Promise<DiagnosticTechnicalReference[]> {
  if (params.idToken && params.ownerUid) {
    await hydrateOwnedKnowledgeDocuments({
      idToken: params.idToken,
      ownerUid: params.ownerUid,
    }).catch(() => []);
  }

  const queryParts = [
    params.equipmentType,
    params.manufacturer && params.manufacturer !== 'Unspecified OEM' ? params.manufacturer : '',
    params.model && params.model !== 'Standard Unit' ? params.model : '',
    params.faultCategory.replace(/_/g, ' '),
    (params.affectedMeasurements || []).join(' '),
    params.observation.slice(0, 180),
  ].filter(Boolean);

  const query = queryParts.join(' ');
  const { results, usedSemanticEmbeddings } = await ragStore.search(query, {
    ownerUid: params.ownerUid,
    equipmentTypeFilter: params.equipmentType,
    manufacturerFilter: params.manufacturer,
    equipmentModelFilter: params.model,
    uploadedDocsOnly: params.uploadedDocsOnly,
    topK: 4,
  });
  const preferredCategory = mapEquipmentTypeToRagCategory(params.equipmentType);
  const minThreshold = usedSemanticEmbeddings ? 0.36 : 0.24;

  const filtered = results.filter((r) => {
    if (r.score < minThreshold) return false;
    if (params.uploadedDocsOnly && r.sourceType !== 'uploaded') return false;
    return true;
  });

  // Sort uploaded documents first, then manufacturer/category alignment, then relevance score
  const sorted = [...filtered].sort((a, b) => {
    if (a.sourceType !== b.sourceType) {
      return a.sourceType === 'uploaded' ? -1 : 1;
    }
    const aCatMatch =
      preferredCategory &&
      a.docTitle.toLowerCase().includes(preferredCategory === 'bms_service' ? 'bms' : 'solar')
        ? 1
        : 0;
    const bCatMatch =
      preferredCategory &&
      b.docTitle.toLowerCase().includes(preferredCategory === 'bms_service' ? 'bms' : 'solar')
        ? 1
        : 0;
    if (aCatMatch !== bCatMatch) return bCatMatch - aCatMatch;
    return b.score - a.score;
  });

  return sorted.slice(0, 4).map((r) => ({
    docId: r.docId,
    docTitle: r.docTitle,
    section: `p.${r.pageNumber} · ${r.section}`,
    sourceType: r.sourceType,
    sourceLabel:
      r.sourceType === 'uploaded'
        ? `USER UPLOADED DOCUMENT (${r.manufacturer} ${r.equipmentModel})`
        : 'SAMPLE DEMONSTRATION REFERENCE (NOT OEM-VERIFIED FOR THIS UNIT)',
    excerpt: r.excerpt.slice(0, 380),
    relevanceScore: r.score,
    // Never falsely claim a sample demo or unverified upload is OEM-approved
    isManufacturerApproved: false,
  }));
}

/**
 * Pure deterministic Diagnostic Agent reasoning core.
 * Strictly separates confirmed observations from possible causes, never fabricates
 * sensor readings, OEM specs, numerical confidence percentages, or RAG citations.
 */
export function evaluateDiagnosticEvidence(
  bundle: DiagnosticInputBundle,
  options?: {
    aiSynthesis?: GeminiDiagnosticSynthesis | null;
    aiSynthesisStatus?: DiagnosticReportRecord['aiSynthesisStatus'];
    geminiModelUsed?: string;
    aiErrorNotice?: string;
    nowIso?: string;
    dedupeKey?: string;
    diagnosticId?: string;
  }
): DiagnosticReportRecord {
  const nowIso = options?.nowIso || new Date().toISOString();
  const { equipment, faultEvent, latestMonitoring, telemetryHistory, previousFaultEvents, retrievedDocuments } =
    bundle;

  const sortedTelemetryAsc = [...telemetryHistory]
    .filter((r) => Number.isFinite(Date.parse(r.timestamp || '')))
    .sort((a, b) => Date.parse(a.timestamp) - Date.parse(b.timestamp));
  const latestTelemetry = sortedTelemetryAsc[sortedTelemetryAsc.length - 1] || null;
  const validTelemetryCount = sortedTelemetryAsc.filter((r) => r.validationStatus !== 'FLAGGED').length;

  const dedupeKey =
    options?.dedupeKey ||
    buildDiagnosticDedupeKey({
      ownerUid: bundle.ownerUid,
      faultEventId: faultEvent.faultId,
      faultLastObservedAt: faultEvent.lastObservedAt || faultEvent.detectedAt,
      observationCount: faultEvent.observationCount || 1,
      latestTelemetryId: latestTelemetry?.telemetryId || 'none',
      uploadedDocsOnly: Boolean(bundle.uploadedDocsOnly),
    });
  const diagnosticId = options?.diagnosticId || buildDeterministicDiagnosticId(dedupeKey);

  // 1. Confirmed observations (strictly grounded in stored records)
  const evidence: DiagnosticEvidenceItem[] = [];
  evidence.push({
    label: 'CONFIRMED_OBSERVATION',
    sourceType: 'FAULT_EVENT',
    referenceId: faultEvent.faultId,
    timestamp: faultEvent.lastObservedAt || faultEvent.detectedAt,
    statement: `Fault event "${faultEvent.faultCategory}" (${faultEvent.severity}, status=${faultEvent.eventStatus}, observations=${faultEvent.observationCount}) detected via ${faultEvent.detectionMethod}: ${faultEvent.observation}`,
  });

  for (const evLine of (faultEvent.supportingEvidence || []).slice(0, 5)) {
    evidence.push({
      label: 'CONFIRMED_OBSERVATION',
      sourceType: 'FAULT_EVENT',
      referenceId: faultEvent.faultId,
      timestamp: faultEvent.lastObservedAt || faultEvent.detectedAt,
      statement: evLine.slice(0, 320),
    });
  }

  if (latestMonitoring) {
    evidence.push({
      label: 'CONFIRMED_OBSERVATION',
      sourceType: 'MONITORING_AGENT',
      referenceId: latestMonitoring.monitoringId,
      timestamp: latestMonitoring.monitoringTimestamp,
      statement: `Monitoring Agent recorded status=${latestMonitoring.monitoringStatus}, dataQuality=${latestMonitoring.dataQualityStatus}, configStatus=${latestMonitoring.configurationStatus}, dataSource=${latestMonitoring.dataSource} across ${latestMonitoring.historySummary?.totalRecordsAnalyzed ?? sortedTelemetryAsc.length} telemetry record(s).`,
    });
  }

  if (latestTelemetry) {
    const readingPairs = Object.entries(latestTelemetry.readings || {})
      .slice(0, 6)
      .map(([k, v]) => `${k}=${typeof v === 'object' ? JSON.stringify(v) : String(v)}`)
      .join(', ');
    evidence.push({
      label: 'CONFIRMED_OBSERVATION',
      sourceType: 'TELEMETRY',
      referenceId: latestTelemetry.telemetryId,
      timestamp: latestTelemetry.timestamp,
      statement: `Latest stored telemetry (${latestTelemetry.dataSource}, validation=${latestTelemetry.validationStatus}): ${readingPairs || 'empty readings'}.`,
    });
  }

  const { configuredKeys, missingCoreKeys } = getConfiguredSpecsSummary(equipment.specs || {});
  if (configuredKeys.length > 0) {
    const specsRecord = equipment.specs as Record<string, unknown>;
    const specSummary = configuredKeys
      .map((k) => `${k}=${String(specsRecord[k])}`)
      .join(', ');
    evidence.push({
      label: 'CONFIRMED_OBSERVATION',
      sourceType: 'EQUIPMENT_SPEC',
      referenceId: equipment.equipmentId,
      statement: `Configured equipment specifications on record: ${specSummary}.`,
    });
  }

  const otherPriorFaults = previousFaultEvents.filter((f) => f.faultId !== faultEvent.faultId);
  if (otherPriorFaults.length > 0) {
    evidence.push({
      label: 'CONFIRMED_OBSERVATION',
      sourceType: 'HISTORICAL_FAULT',
      referenceId: otherPriorFaults[0].faultId,
      timestamp: otherPriorFaults[0].lastObservedAt || otherPriorFaults[0].detectedAt,
      statement: `${otherPriorFaults.length} prior fault event(s) exist on this equipment (most recent: ${otherPriorFaults[0].faultCategory}, severity=${otherPriorFaults[0].severity}, status=${otherPriorFaults[0].eventStatus}).`,
    });
  }

  for (const imgEv of (bundle.recentImageAnalyses || []).slice(0, 2)) {
    const visibleText =
      imgEv.readableTextOrErrorCodes.length > 0
        ? ` Readable text/codes: ${imgEv.readableTextOrErrorCodes.slice(0, 4).join(', ')}.`
        : '';
    evidence.push({
      label: 'CONFIRMED_OBSERVATION',
      sourceType: 'MULTIMODAL_IMAGE',
      referenceId: imgEv.analysisId,
      timestamp: imgEv.timestamp,
      statement: `Equipment image analysis (${imgEv.imageCategory}, quality=${imgEv.imageQualityAdequacy}): ${imgEv.observedVisibleFeatures.slice(0, 2).join('; ') || 'No visible anomalies recorded'}.${visibleText}`.slice(0, 340),
    });
  }

  for (const logEv of (bundle.recentErrorLogAnalyses || []).slice(0, 2)) {
    const codeStr = logEv.identifiedErrorCodes
      .slice(0, 3)
      .map((c) => c.code)
      .join(', ');
    evidence.push({
      label: 'CONFIRMED_OBSERVATION',
      sourceType: 'ERROR_LOG',
      referenceId: logEv.analysisId,
      timestamp: logEv.timestamp,
      statement: `Structured error log analysis (${codeStr ? `codes: ${codeStr}` : 'no fault codes'}): ${logEv.supportingEvidence.slice(0, 2).join('; ')}`.slice(0, 340),
    });
  }

  // 2. Missing information & diagnostic limitations
  const missingInformation: string[] = [];
  const diagnosticLimitations: string[] = [...(faultEvent.limitations || [])];

  if (faultEvent.isSimulated || faultEvent.dataSource === 'SIMULATED') {
    diagnosticLimitations.push(
      'Source telemetry is marked SIMULATED; diagnostic findings validate analytical workflow and do not represent live physical hardware measurements.'
    );
  }
  if (!latestTelemetry || validTelemetryCount === 0) {
    missingInformation.push(
      'No valid telemetry records are currently stored for this equipment to corroborate the fault event.'
    );
    diagnosticLimitations.push(
      'Telemetry history is missing or flagged; root-cause hypotheses cannot be corroborated from live measurements.'
    );
  } else if (validTelemetryCount < 3) {
    missingInformation.push(
      `Only ${validTelemetryCount} valid telemetry sample(s) exist; additional historical samples (>= 3) are needed to distinguish transient events from sustained trends.`
    );
  }

  if (latestMonitoring?.missingMeasurements && latestMonitoring.missingMeasurements.length > 0) {
    missingInformation.push(
      `Missing expected equipment measurements: ${latestMonitoring.missingMeasurements.join(', ')}.`
    );
  }

  if (configuredKeys.length === 0) {
    missingInformation.push(
      'Manufacturer operating specifications (voltage, current, power, temperature limits) are not configured on this equipment record.'
    );
    diagnosticLimitations.push(
      'Without configured OEM specifications, FieldFix AI cannot verify whether readings exceed manufacturer limits and will not invent universal thresholds.'
    );
  } else if (missingCoreKeys.length > 0) {
    missingInformation.push(
      `Additional OEM specifications not configured on this asset: ${missingCoreKeys.join(', ')}.`
    );
  }

  if (!bundle.manufacturer || bundle.manufacturer === 'Unspecified OEM' || !bundle.model || bundle.model === 'Standard Unit') {
    missingInformation.push(
      'Exact equipment manufacturer and model designation are incomplete; OEM-specific fault code lookup cannot be confirmed.'
    );
  }

  missingInformation.push(
    'On-site physical/visual inspection records and calibrated instrumentation verification by qualified personnel are not available to software-only telemetry analysis.'
  );

  // 3. Documentation status & honest citation framing
  const hasUploadedDoc = retrievedDocuments.some((d) => d.sourceType === 'uploaded');
  const hasSampleDoc = retrievedDocuments.some((d) => d.sourceType === 'sample_demo');
  let documentationStatus: DiagnosticReportRecord['documentationStatus'] = 'NO_RELEVANT_DOCUMENTATION';
  let documentationNotice =
    'No supporting technical documentation was found in the indexed knowledge base for this fault condition. FieldFix AI will not invent manufacturer recommendations or fabricate citations.';

  if (hasUploadedDoc) {
    documentationStatus = 'DOCUMENTED_MATCH_FOUND';
    documentationNotice =
      'Relevant passages were retrieved from user-uploaded technical documentation. Verify that the uploaded manual matches the exact installed hardware revision before acting.';
  } else if (hasSampleDoc) {
    documentationStatus = 'SAMPLE_REFERENCE_ONLY';
    documentationNotice =
      'Only pre-loaded sample demonstration references matched this query (no user-uploaded OEM manual matched). Sample references are illustrative only and are NOT manufacturer-approved guidance for your specific hardware.';
    diagnosticLimitations.push(
      'No user-uploaded OEM manual matched this equipment/fault; cited excerpts come from sample demonstration documents only.'
    );
  } else {
    missingInformation.push(
      'Relevant manufacturer service manual or OEM fault reference document has not been uploaded to the Technical Knowledge Engine.'
    );
    diagnosticLimitations.push(
      'No relevant technical documentation found in the indexed library; diagnostic explanations rely solely on stored telemetry and configured specs.'
    );
  }

  // 4. Deterministic plausible explanations (strictly POSSIBLE_CAUSE, never confirmed root cause)
  const possibleCauses: DiagnosticPossibleCause[] = [];
  const catUpper = (faultEvent.faultCategory || '').toUpperCase();
  const topDocCitation = retrievedDocuments[0]
    ? `${retrievedDocuments[0].docTitle} · ${retrievedDocuments[0].section} (${retrievedDocuments[0].sourceType === 'uploaded' ? 'Uploaded' : 'Sample Demo Ref'})`
    : undefined;
  const hasMultiSampleEvidence = validTelemetryCount >= 2 || (faultEvent.observationCount || 1) >= 2;
  const baseEvidenceLevel: QualitativeEvidenceLevel =
    validTelemetryCount === 0
      ? 'LIMITED'
      : hasMultiSampleEvidence && configuredKeys.length > 0
        ? 'CORROBORATED'
        : 'MODERATE';

  if (catUpper.includes('STALE_TELEMETRY')) {
    possibleCauses.push({
      label: 'POSSIBLE_CAUSE',
      title: 'Telemetry communication interruption or data logger delay',
      explanation:
        'Stored telemetry timestamps have not updated within the configured recency window. This may reflect gateway/network dropout, paused manual logging, or a sleeping data collector rather than an active equipment failure.',
      qualitativeEvidenceLevel: 'MODERATE',
      supportingEvidence: faultEvent.supportingEvidence.slice(0, 3),
      missingEvidence: [
        'Gateway connectivity logs and verification of whether telemetry ingestion is actively scheduled.',
      ],
      sourceBasis: 'TELEMETRY_AND_SPECS',
    });
    possibleCauses.push({
      label: 'POSSIBLE_CAUSE',
      title: 'Equipment offline, standby, or scheduled maintenance state',
      explanation:
        'Equipment in nighttime standby (Solar PV) or planned shutdown stops emitting active operating telemetry.',
      qualitativeEvidenceLevel: 'LIMITED',
      supportingEvidence: [`Equipment operationalStatus=${equipment.operationalStatus || 'unspecified'}.`],
      missingEvidence: ['Site operator confirmation of equipment operational schedule and local status LEDs.'],
      sourceBasis: 'TELEMETRY_AND_SPECS',
    });
  } else if (catUpper.includes('OVERVOLTAGE') || catUpper.includes('OVER_VOLTAGE')) {
    possibleCauses.push({
      label: 'POSSIBLE_CAUSE',
      title: 'Operating voltage exceeding configured equipment limit',
      explanation:
        'Measured voltage exceeded the configured maxVoltageV limit on record. Possible contributing factors include cold-temperature open-circuit voltage rise (Solar PV), grid/AC bus voltage excursion (Inverter), or charger/regulator voltage overshoot (LFP Battery/BMS).',
      qualitativeEvidenceLevel: baseEvidenceLevel,
      supportingEvidence: faultEvent.supportingEvidence.slice(0, 3),
      missingEvidence: [
        'Ambient temperature conditions and upstream grid/charger voltage logs.',
        'Authorized technician verification with calibrated metering against OEM datasheet.',
      ],
      sourceBasis: topDocCitation ? 'DOCUMENTED_REFERENCE' : 'TELEMETRY_AND_SPECS',
      ...(topDocCitation ? { documentCitation: topDocCitation } : {}),
    });
    possibleCauses.push({
      label: 'POSSIBLE_CAUSE',
      title: 'Voltage sensor calibration drift or misconfigured OEM specification',
      explanation:
        'A single-sensor scaling error or an understated maxVoltageV value entered in the asset registry could produce an apparent overvoltage event even when physical voltage is within OEM tolerances.',
      qualitativeEvidenceLevel: 'LIMITED',
      supportingEvidence: [`Detection method: ${faultEvent.detectionMethod}; dataSource=${faultEvent.dataSource}.`],
      missingEvidence: ['Verification of asset maxVoltageV against the physical nameplate and secondary meter reading.'],
      sourceBasis: 'TELEMETRY_AND_SPECS',
    });
  } else if (
    catUpper.includes('THERMAL') ||
    catUpper.includes('OVERTEMP') ||
    catUpper.includes('OVER_TEMP') ||
    catUpper.includes('UNDER_TEMPERATURE')
  ) {
    possibleCauses.push({
      label: 'POSSIBLE_CAUSE',
      title: 'Thermal management degradation, airflow obstruction, or elevated ambient load',
      explanation:
        'Observed temperature readings breached or trended toward configured thermal limits. Possible contributors include blocked enclosure ventilation, HVAC/fan degradation, high sustained charge/discharge current, or elevated ambient temperature.',
      qualitativeEvidenceLevel: baseEvidenceLevel,
      supportingEvidence: faultEvent.supportingEvidence.slice(0, 3),
      missingEvidence: [
        'Ambient enclosure room temperature and cooling fan/HVAC status telemetry.',
        'Authorized thermal imaging survey from a safe standoff distance.',
      ],
      sourceBasis: topDocCitation ? 'DOCUMENTED_REFERENCE' : 'TELEMETRY_AND_SPECS',
      ...(topDocCitation ? { documentCitation: topDocCitation } : {}),
    });
    possibleCauses.push({
      label: 'POSSIBLE_CAUSE',
      title: 'Internal electrical resistance rise, cell imbalance, or thermistor fault',
      explanation:
        'In LFP battery racks or power electronics, localized heating can be associated with high-resistance connections, imbalanced cells, or a malfunctioning temperature sensor. Physical verification is strictly restricted to qualified personnel.',
      qualitativeEvidenceLevel: hasMultiSampleEvidence ? 'MODERATE' : 'LIMITED',
      supportingEvidence: faultEvent.supportingEvidence.slice(0, 3),
      missingEvidence: [
        'Multi-sensor temperature comparison across neighboring racks/modules and full BMS event history.',
      ],
      sourceBasis: topDocCitation ? 'DOCUMENTED_REFERENCE' : 'TELEMETRY_AND_SPECS',
      ...(topDocCitation ? { documentCitation: topDocCitation } : {}),
    });
  } else if (catUpper.includes('BMS_REPORTED') || catUpper.includes('CELL_IMBALANCE')) {
    possibleCauses.push({
      label: 'POSSIBLE_CAUSE',
      title: 'Active BMS protection interlock or cell voltage divergence',
      explanation:
        'The Battery Management System reported a protection/fault state or diverging cell delta-mV trend. Possible causes include uneven cell aging, passive balancing saturation, high-rate load cycling, or a cell sensing harness anomaly.',
      qualitativeEvidenceLevel: baseEvidenceLevel,
      supportingEvidence: faultEvent.supportingEvidence.slice(0, 3),
      missingEvidence: [
        'Complete cell-level voltage table and full BMS diagnostic register export.',
        'Manufacturer BMS service manual matching the exact firmware/hardware version.',
      ],
      sourceBasis: topDocCitation ? 'DOCUMENTED_REFERENCE' : 'TELEMETRY_AND_SPECS',
      ...(topDocCitation ? { documentCitation: topDocCitation } : {}),
    });
    possibleCauses.push({
      label: 'POSSIBLE_CAUSE',
      title: 'Correlated thermal or current operating boundary violation',
      explanation:
        'BMS protection states frequently trigger when pack current continues during over-temperature or under-temperature conditions.',
      qualitativeEvidenceLevel: hasMultiSampleEvidence ? 'MODERATE' : 'LIMITED',
      supportingEvidence: faultEvent.supportingEvidence.slice(0, 3),
      missingEvidence: ['Recent charge/discharge dispatch commands and inverter-BMS CAN communication logs.'],
      sourceBasis: 'TELEMETRY_AND_SPECS',
    });
  } else if (
    catUpper.includes('DISCREPANCY') ||
    catUpper.includes('POWER') ||
    catUpper.includes('OVERCURRENT') ||
    catUpper.includes('OVER_CURRENT')
  ) {
    possibleCauses.push({
      label: 'POSSIBLE_CAUSE',
      title: 'Power/current operating anomaly or cross-measurement telemetry mismatch',
      explanation:
        'Reported power, voltage, and current measurements diverged beyond expected physical consistency or exceeded configured ratings. Possible factors include power factor/reactive load variance (AC inverter), partial shading/MPPT tracking lag (Solar PV), or asynchronous sensor sampling.',
      qualitativeEvidenceLevel: baseEvidenceLevel,
      supportingEvidence: faultEvent.supportingEvidence.slice(0, 3),
      missingEvidence: [
        'Synchronized meter timestamps, power factor readings, and CT/shunt calibration records.',
      ],
      sourceBasis: topDocCitation ? 'DOCUMENTED_REFERENCE' : 'TELEMETRY_AND_SPECS',
      ...(topDocCitation ? { documentCitation: topDocCitation } : {}),
    });
    possibleCauses.push({
      label: 'POSSIBLE_CAUSE',
      title: 'Telemetry scaling, unit configuration, or CT polarity/ratio mismatch',
      explanation:
        'Incorrect sensor multiplier configuration in the telemetry gateway can cause reported power to disagree with voltage multiplied by current.',
      qualitativeEvidenceLevel: 'LIMITED',
      supportingEvidence: [`Affected measurements: ${(faultEvent.affectedMeasurements || []).join(', ') || 'unspecified'}.`],
      missingEvidence: ['Telemetry gateway scaling configuration audit and comparison with revenue meter.'],
      sourceBasis: 'TELEMETRY_AND_SPECS',
    });
  } else if (catUpper.includes('SUDDEN_BASELINE_DEVIATION')) {
    possibleCauses.push({
      label: 'POSSIBLE_CAUSE',
      title: 'Sudden operational or environmental change (within configured limits)',
      explanation:
        'A rapid shift relative to the recent statistical baseline occurred, which may reflect normal cloud transients (Solar PV), scheduled battery dispatch changes, or load step transitions rather than a hardware fault.',
      qualitativeEvidenceLevel: 'LIMITED',
      supportingEvidence: faultEvent.supportingEvidence.slice(0, 3),
      missingEvidence: [
        'Site irradiance/weather logs, dispatch schedules, and confirmation of whether readings stabilize on subsequent intervals.',
      ],
      sourceBasis: 'TELEMETRY_AND_SPECS',
    });
    possibleCauses.push({
      label: 'POSSIBLE_CAUSE',
      title: 'Transient sensor spike or telemetry ingestion glitch',
      explanation:
        'An isolated outlier reading can occur during telemetry polling hiccups or manual data-entry typos.',
      qualitativeEvidenceLevel: 'LIMITED',
      supportingEvidence: [`Data source: ${faultEvent.dataSource}; observationCount=${faultEvent.observationCount}.`],
      missingEvidence: ['Subsequent telemetry samples to confirm whether the deviation persists.'],
      sourceBasis: 'TELEMETRY_AND_SPECS',
    });
  } else {
    possibleCauses.push({
      label: 'POSSIBLE_CAUSE',
      title: `Equipment anomaly requiring qualified review (${faultEvent.faultCategory})`,
      explanation:
        'Available telemetry and fault-detection evidence indicate an abnormal operating observation, but software telemetry alone cannot confirm a single physical root cause.',
      qualitativeEvidenceLevel: validTelemetryCount > 0 ? 'MODERATE' : 'LIMITED',
      supportingEvidence: faultEvent.supportingEvidence.slice(0, 3),
      missingEvidence: [
        'OEM diagnostic logs, full historical telemetry context, and authorized field technician inspection.',
      ],
      sourceBasis: topDocCitation ? 'DOCUMENTED_REFERENCE' : 'TELEMETRY_AND_SPECS',
      ...(topDocCitation ? { documentCitation: topDocCitation } : {}),
    });
  }

  // 5. Merge optional Gemini synthesis strictly under anti-hallucination & citation verification guardrails
  const allowedDocTitles = new Set(retrievedDocuments.map((d) => d.docTitle.toLowerCase()));
  if (options?.aiSynthesis) {
    for (const aiCause of (options.aiSynthesis.additionalPossibleCauses || []).slice(0, 3)) {
      const title = sanitizeDiagnosticText(String(aiCause.title || ''), 140);
      const explanation = sanitizeDiagnosticText(String(aiCause.explanation || ''), 480);
      if (!title || !explanation) continue;
      // Avoid duplicating existing deterministic titles
      if (possibleCauses.some((c) => c.title.toLowerCase() === title.toLowerCase())) continue;

      // Verify any cited document actually exists in retrievedDocuments (never allow fabricated citations)
      let verifiedCitation: string | undefined;
      if (aiCause.citedDocTitle && allowedDocTitles.has(aiCause.citedDocTitle.trim().toLowerCase())) {
        const matchedDoc = retrievedDocuments.find(
          (d) => d.docTitle.toLowerCase() === aiCause.citedDocTitle!.trim().toLowerCase()
        );
        if (matchedDoc) {
          verifiedCitation = `${matchedDoc.docTitle} · ${matchedDoc.section} (${matchedDoc.sourceType === 'uploaded' ? 'Uploaded' : 'Sample Demo Ref'})`;
        }
      }

      const qualLevel: QualitativeEvidenceLevel =
        aiCause.qualitativeEvidenceLevel === 'CORROBORATED' ||
        aiCause.qualitativeEvidenceLevel === 'MODERATE' ||
        aiCause.qualitativeEvidenceLevel === 'LIMITED'
          ? aiCause.qualitativeEvidenceLevel
          : 'LIMITED';

      possibleCauses.push({
        label: 'POSSIBLE_CAUSE',
        title,
        explanation: `[AI Interpretation] ${explanation}`,
        qualitativeEvidenceLevel: validTelemetryCount === 0 ? 'LIMITED' : qualLevel,
        supportingEvidence: (aiCause.supportingEvidence || [])
          .slice(0, 4)
          .map((s) => sanitizeDiagnosticText(String(s), 220))
          .filter(Boolean),
        missingEvidence: (aiCause.missingEvidence || [])
          .slice(0, 4)
          .map((s) => sanitizeDiagnosticText(String(s), 220))
          .filter(Boolean),
        sourceBasis: 'AI_INTERPRETATION',
        ...(verifiedCitation ? { documentCitation: verifiedCitation } : {}),
      });
    }

    for (const m of (options.aiSynthesis.additionalMissingInformation || []).slice(0, 3)) {
      const cleanM = sanitizeDiagnosticText(String(m), 240);
      if (cleanM && !missingInformation.includes(cleanM)) {
        missingInformation.push(cleanM);
      }
    }
    for (const l of (options.aiSynthesis.additionalLimitations || []).slice(0, 3)) {
      const cleanL = sanitizeDiagnosticText(String(l), 240);
      if (cleanL && !diagnosticLimitations.includes(cleanL)) {
        diagnosticLimitations.push(cleanL);
      }
    }
  }

  if (options?.aiErrorNotice) {
    diagnosticLimitations.push(
      `AI diagnostic synthesis notice: ${options.aiErrorNotice} Deterministic evidence analysis was preserved without fabricating AI output.`
    );
  }

  // 6. Escalation & Diagnostic Status determination
  const isCriticalOrHigh = faultEvent.severity === 'CRITICAL' || faultEvent.severity === 'HIGH';
  const isHazardPattern = SAFETY_ESCALATION_FAULT_PATTERNS.some((p) => catUpper.includes(p));
  const escalationRequired =
    isCriticalOrHigh ||
    faultEvent.eventStatus === 'ESCALATED' ||
    (isHazardPattern && faultEvent.severity !== 'INFORMATIONAL' && faultEvent.severity !== 'LOW');

  let escalationReason: string | undefined;
  if (escalationRequired) {
    escalationReason = `Fault "${faultEvent.faultCategory}" (${faultEvent.severity}) involves high-severity or energized electrical/battery thermal parameters. Keep clear of equipment enclosures and escalate to qualified, authorized electrical/BESS personnel.`;
  }

  const hasInsufficientEvidence =
    validTelemetryCount === 0 ||
    (configuredKeys.length === 0 && !catUpper.includes('STALE_TELEMETRY') && !catUpper.includes('BMS_REPORTED'));

  let status: DiagnosticStatus;
  if (escalationRequired) {
    status = 'ESCALATED';
  } else if (hasInsufficientEvidence) {
    status = 'INSUFFICIENT_EVIDENCE';
  } else if (possibleCauses.length > 0 && (faultEvent.severity === 'MEDIUM' || validTelemetryCount < 3)) {
    status = 'REQUIRES_TECHNICIAN_INSPECTION';
  } else if (possibleCauses.length > 0) {
    status = 'POSSIBLE_CAUSE';
  } else {
    status = 'CONFIRMED_OBSERVATION';
  }

  const defaultNextAssessment = escalationRequired
    ? 'Maintain safe clearance from energized Solar PV, inverter, and LFP battery/BMS enclosures. Escalate immediately to qualified, authorized maintenance personnel to review telemetry logs, verify OEM limits, and perform authorized on-site inspection.'
    : hasInsufficientEvidence
      ? 'Collect validated telemetry samples, populate OEM operating specifications on the equipment record, and upload the official manufacturer manual before re-running diagnostics; have a qualified technician investigate if abnormal conditions are suspected.'
      : 'Review the confirmed telemetry observations alongside the listed possible causes, verify equipment nameplate specifications and site operational logs remotely, and schedule an authorized technician inspection if the condition persists.';

  const recommendedNextAssessment =
    options?.aiSynthesis?.recommendedNextAssessment && !escalationRequired
      ? sanitizeDiagnosticText(options.aiSynthesis.recommendedNextAssessment, 600)
      : defaultNextAssessment;

  const observedCondition = `[CONFIRMED_OBSERVATION] ${faultEvent.equipmentName || equipment.equipmentName} (${equipment.equipmentType}) — ${faultEvent.faultCategory} (${faultEvent.severity}): ${faultEvent.observation}`;

  const boundedEvidence = evidence.slice(0, 12);
  const boundedCauses = possibleCauses.slice(0, 6);
  const boundedMissing = Array.from(new Set(missingInformation)).slice(0, 10);
  const boundedLimitations = Array.from(new Set(diagnosticLimitations)).slice(0, 10);
  const boundedDocs = retrievedDocuments.slice(0, 4);

  const diagnosticSummary = `${observedCondition} Status: ${status}. ${boundedCauses.length} plausible explanation(s) identified (non-definitive); ${boundedMissing.length} missing information item(s) logged.`.slice(
    0,
    1900
  );

  return {
    diagnosticId,
    reportId: diagnosticId,
    dedupeKey,
    ownerUid: bundle.ownerUid,
    equipmentId: equipment.equipmentId,
    equipmentName: equipment.equipmentName,
    equipmentCategory: equipment.equipmentType,
    manufacturer: bundle.manufacturer || 'Unspecified OEM',
    model: bundle.model || 'Standard Unit',
    faultEventId: faultEvent.faultId,
    faultId: faultEvent.faultId,
    faultCategory: faultEvent.faultCategory,
    faultSeverity: faultEvent.severity,
    ...(latestMonitoring?.monitoringId ? { monitoringId: latestMonitoring.monitoringId } : {}),
    dataSource: faultEvent.dataSource || latestTelemetry?.dataSource || 'NONE',
    isSimulated: Boolean(faultEvent.isSimulated || latestTelemetry?.isSimulated),
    observedCondition: observedCondition.slice(0, 950),
    diagnosticSummary,
    evidence: boundedEvidence,
    evidenceReferences: boundedEvidence.map((e) => `[${e.sourceType}:${e.referenceId}] ${e.statement.slice(0, 180)}`),
    possibleCauses: boundedCauses,
    missingInformation: boundedMissing,
    diagnosticLimitations: boundedLimitations,
    limitations: boundedLimitations,
    recommendedNextAssessment: recommendedNextAssessment.slice(0, 1100),
    recommendedNextAction: recommendedNextAssessment.slice(0, 1100),
    escalationRequired,
    safetyEscalationRequired: escalationRequired,
    ...(escalationReason ? { escalationReason } : {}),
    technicalReferences: boundedDocs,
    documentationStatus,
    documentationNotice,
    status,
    aiSynthesisStatus: options?.aiSynthesisStatus || 'SKIPPED',
    ...(options?.geminiModelUsed ? { geminiModelUsed: options.geminiModelUsed } : {}),
    ...(options?.aiErrorNotice ? { aiErrorNotice: options.aiErrorNotice.slice(0, 350) } : {}),
    inputReferences: {
      faultEventId: faultEvent.faultId,
      equipmentId: equipment.equipmentId,
      ...(latestMonitoring?.monitoringId ? { monitoringId: latestMonitoring.monitoringId } : {}),
      telemetryIds: sortedTelemetryAsc.slice(-8).map((t) => t.telemetryId),
      previousFaultIds: otherPriorFaults.slice(0, 5).map((f) => f.faultId),
      documentIds: boundedDocs.map((d) => d.docId),
    },
    createdByAgent: 'Diagnostic Agent',
    generatedAt: nowIso,
    createdAt: nowIso,
  };
}

export const defaultDiagnosticGeminiInvoker: DiagnosticGeminiInvoker = async (
  promptPayload: string,
  allowedDocTitles: string[]
) => {
  const interaction = await withGeminiTimeout(
    ai.interactions.create({
      model: GEMINI_MODELS.reasoning,
      system_instruction: `You are FieldFix AI's Diagnostic Agent for Solar PV, Solar Inverters, LFP Batteries, and Battery Management Systems (BMS).
STRICT ENGINEERING & SAFETY RULES:
1. Analyze ONLY the verified telemetry, fault event evidence, equipment specs, and retrieved technical passages provided in the input.
2. NEVER invent sensor readings, equipment specifications, manufacturer operating limits, fault codes, or numerical confidence percentages (never output "% confidence").
3. NEVER present a possible cause as a confirmed root cause. Every hypothesis is a non-definitive POSSIBLE_CAUSE.
4. ONLY cite document titles verbatim from this exact allowlist: ${allowedDocTitles.length > 0 ? allowedDocTitles.join(' | ') : 'NONE (do not cite any document)'}. If the allowlist is NONE, leave citedDocTitle empty.
5. SAFETY BOUNDARY: Never generate physical electrical repair steps, opening energized cabinets, dismantling battery packs, or bypassing protections.`,
      input: promptPayload,
      generation_config: { thinking_level: 'low' },
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: {
          type: 'object',
          properties: {
            additionalPossibleCauses: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  title: { type: 'string' },
                  explanation: { type: 'string' },
                  qualitativeEvidenceLevel: {
                    type: 'string',
                    enum: ['LIMITED', 'MODERATE', 'CORROBORATED'],
                  },
                  supportingEvidence: { type: 'array', items: { type: 'string' } },
                  missingEvidence: { type: 'array', items: { type: 'string' } },
                  citedDocTitle: { type: 'string' },
                },
                required: [
                  'title',
                  'explanation',
                  'qualitativeEvidenceLevel',
                  'supportingEvidence',
                  'missingEvidence',
                ],
              },
            },
            additionalMissingInformation: { type: 'array', items: { type: 'string' } },
            additionalLimitations: { type: 'array', items: { type: 'string' } },
            recommendedNextAssessment: { type: 'string' },
          },
          required: [
            'additionalPossibleCauses',
            'additionalMissingInformation',
            'additionalLimitations',
          ],
        },
      },
      store: false,
    }),
    30_000,
    'Diagnostic synthesis'
  );

  const parsed = JSON.parse(interaction.output_text || '{}') as GeminiDiagnosticSynthesis;
  return {
    synthesis: {
      additionalPossibleCauses: Array.isArray(parsed.additionalPossibleCauses)
        ? parsed.additionalPossibleCauses
        : [],
      additionalMissingInformation: Array.isArray(parsed.additionalMissingInformation)
        ? parsed.additionalMissingInformation
        : [],
      additionalLimitations: Array.isArray(parsed.additionalLimitations)
        ? parsed.additionalLimitations
        : [],
      recommendedNextAssessment:
        typeof parsed.recommendedNextAssessment === 'string'
          ? parsed.recommendedNextAssessment
          : undefined,
    },
    modelUsed: GEMINI_MODELS.reasoning,
  };
};

export interface DiagnosticRunOutcome {
  runId: string;
  diagnosticReport: DiagnosticReportRecord;
  deduplicated: boolean;
  durationMs: number;
}

/**
 * Full Diagnostic Agent Firestore Orchestrator:
 * 1. Retrieves stored Fault Event & verifies ownership.
 * 2. Retrieves Equipment, latest MonitoringResult, bounded Telemetry history, & previous Fault Events.
 * 3. Deduplicates repeated requests against unchanged fault/telemetry state (unless forceRegenerate).
 * 4. Queries Technical Knowledge Engine (RAG) without fabricating citations.
 * 5. Runs deterministic diagnostic engine + optional grounded Gemini synthesis (reporting any AI failure honestly).
 * 6. Persists immutable DiagnosticReport to `/diagnosticReports/{diagnosticId}` and audit run to `/agentRuns/{runId}`.
 */
export async function runDiagnosticAgentForFaultEvent(params: {
  idToken: string;
  ownerUid: string;
  faultEventId: string;
  includeAiSynthesis?: boolean;
  forceRegenerate?: boolean;
  uploadedDocsOnly?: boolean;
  geminiInvoker?: DiagnosticGeminiInvoker;
}): Promise<DiagnosticRunOutcome> {
  const startedAt = Date.now();
  const runId = `run_diag_${Date.now().toString(36)}_${crypto.randomBytes(2).toString('hex')}`;

  // 1. Retrieve original fault event
  const rawFault = await getFirestoreDocument<Record<string, unknown>>(
    params.idToken,
    'faultEvents',
    params.faultEventId
  );
  if (!rawFault) {
    const err = new Error(`Fault event '${params.faultEventId}' was not found.`);
    (err as Error & { status?: number; code?: string }).status = 404;
    (err as Error & { status?: number; code?: string }).code = 'FAULT_EVENT_NOT_FOUND';
    throw err;
  }
  if (rawFault.ownerUid !== params.ownerUid) {
    const err = new Error('You do not have permission to diagnose this fault event.');
    (err as Error & { status?: number; code?: string }).status = 403;
    (err as Error & { status?: number; code?: string }).code = 'FORBIDDEN';
    throw err;
  }

  const faultEvent = normalizeStoredFaultEvent(rawFault);

  // 2. Retrieve & verify equipment ownership
  const rawEquipment = await getFirestoreDocument<Record<string, unknown>>(
    params.idToken,
    'equipment',
    faultEvent.equipmentId
  );
  if (!rawEquipment) {
    const err = new Error(`Equipment '${faultEvent.equipmentId}' referenced by fault event was not found.`);
    (err as Error & { status?: number; code?: string }).status = 404;
    (err as Error & { status?: number; code?: string }).code = 'EQUIPMENT_NOT_FOUND';
    throw err;
  }
  if (rawEquipment.ownerUid !== params.ownerUid) {
    const err = new Error('You do not have permission to access this equipment.');
    (err as Error & { status?: number; code?: string }).status = 403;
    (err as Error & { status?: number; code?: string }).code = 'FORBIDDEN';
    throw err;
  }

  const equipment = buildEquipmentContextFromDoc(rawEquipment);
  const manufacturer = typeof rawEquipment.manufacturer === 'string' ? rawEquipment.manufacturer : 'Unspecified OEM';
  const model = typeof rawEquipment.model === 'string' ? rawEquipment.model : 'Standard Unit';

  // 3. Collect telemetry history, monitoring result, and prior fault events
  const [rawTelemetry, rawFaults, rawMonitoringDoc, rawDiagnostics] = await Promise.all([
    queryOwnedCollection<Record<string, unknown>>(params.idToken, 'telemetry', params.ownerUid, 200),
    queryOwnedCollection<Record<string, unknown>>(params.idToken, 'faultEvents', params.ownerUid, 100),
    faultEvent.monitoringId
      ? getFirestoreDocument<Record<string, unknown>>(
          params.idToken,
          'monitoringResults',
          faultEvent.monitoringId
        ).catch(() => null)
      : Promise.resolve(null),
    queryOwnedCollection<Record<string, unknown>>(params.idToken, 'diagnosticReports', params.ownerUid, 100),
  ]);

  const telemetryHistory: NormalizedTelemetryItem[] = rawTelemetry
    .filter((r) => r.equipmentId === equipment.equipmentId)
    .map((r) => normalizeStoredTelemetryRecord(r, equipment.equipmentType))
    .map((r) => ({
      telemetryId: r.telemetryId,
      equipmentId: r.equipmentId,
      equipmentType: r.equipmentType,
      timestamp: r.timestamp,
      receivedAt: r.receivedAt,
      createdAt: r.createdAt,
      dataSource: r.dataSource,
      isSimulated: r.isSimulated,
      readings: r.readings,
      units: r.units,
      validationStatus:
        r.validationStatus === 'VALID' ||
        r.validationStatus === 'VALID_WITH_WARNINGS' ||
        r.validationStatus === 'FLAGGED'
          ? r.validationStatus
          : 'FLAGGED',
      validationNotes: r.validationNotes,
      ...(r.notes ? { notes: r.notes } : {}),
    }));

  const sortedTelemetryAsc = [...telemetryHistory]
    .filter((r) => Number.isFinite(Date.parse(r.timestamp || '')))
    .sort((a, b) => Date.parse(a.timestamp) - Date.parse(b.timestamp));
  const latestTelemetryId = sortedTelemetryAsc[sortedTelemetryAsc.length - 1]?.telemetryId || 'none';

  const dedupeKey = buildDiagnosticDedupeKey({
    ownerUid: params.ownerUid,
    faultEventId: faultEvent.faultId,
    faultLastObservedAt: faultEvent.lastObservedAt || faultEvent.detectedAt,
    observationCount: faultEvent.observationCount || 1,
    latestTelemetryId,
    uploadedDocsOnly: Boolean(params.uploadedDocsOnly),
  });

  // 4. Duplicate diagnostic prevention (return existing report for unchanged state unless forceRegenerate)
  if (!params.forceRegenerate) {
    const existingMatch = rawDiagnostics.find(
      (d) =>
        (d.faultEventId === faultEvent.faultId || d.faultId === faultEvent.faultId) &&
        d.dedupeKey === dedupeKey
    );
    if (existingMatch) {
      return {
        runId,
        diagnosticReport: normalizeStoredDiagnosticReport(existingMatch),
        deduplicated: true,
        durationMs: Date.now() - startedAt,
      };
    }
  }

  let latestMonitoring: MonitoringResult | null = null;
  if (rawMonitoringDoc && rawMonitoringDoc.ownerUid === params.ownerUid) {
    latestMonitoring = rawMonitoringDoc as unknown as MonitoringResult;
  } else {
    const rawMonList = await queryOwnedCollection<Record<string, unknown>>(
      params.idToken,
      'monitoringResults',
      params.ownerUid,
      50
    );
    const eqMons = rawMonList
      .filter((m) => m.equipmentId === equipment.equipmentId)
      .sort(
        (a, b) =>
          (Date.parse(String(b.monitoringTimestamp || b.createdAt || '')) || 0) -
          (Date.parse(String(a.monitoringTimestamp || a.createdAt || '')) || 0)
      );
    if (eqMons[0]) {
      latestMonitoring = eqMons[0] as unknown as MonitoringResult;
    }
  }

  const previousFaultEvents = rawFaults
    .filter((f) => f.equipmentId === equipment.equipmentId)
    .map((f) => normalizeStoredFaultEvent(f))
    .sort(
      (a, b) =>
        (Date.parse(b.lastObservedAt || b.detectedAt || '') || 0) -
        (Date.parse(a.lastObservedAt || a.detectedAt || '') || 0)
    );

  // 5. Retrieve relevant technical documentation via Phase 8 RAG + recent multimodal/error-log analyses
  const [retrievedDocuments, rawImageAnalyses, rawErrorLogAnalyses] = await Promise.all([
    retrieveTechnicalDocumentationForFault({
      idToken: params.idToken,
      ownerUid: params.ownerUid,
      equipmentType: equipment.equipmentType,
      manufacturer,
      model,
      faultCategory: faultEvent.faultCategory,
      observation: faultEvent.observation,
      affectedMeasurements: faultEvent.affectedMeasurements || [],
      uploadedDocsOnly: params.uploadedDocsOnly,
    }),
    queryOwnedCollection<Record<string, unknown>>(
      params.idToken,
      'multimodalAnalyses',
      params.ownerUid,
      20
    ).catch(() => []),
    queryOwnedCollection<Record<string, unknown>>(
      params.idToken,
      'errorLogAnalyses',
      params.ownerUid,
      20
    ).catch(() => []),
  ]);

  const recentImageAnalyses = rawImageAnalyses
    .filter((a) => String(a.equipmentId || '') === equipment.equipmentId)
    .sort(
      (a, b) =>
        (Date.parse(String(b.timestamp || b.createdAt || '')) || 0) -
        (Date.parse(String(a.timestamp || a.createdAt || '')) || 0)
    )
    .slice(0, 2)
    .map((a) => ({
      analysisId: String(a.analysisId || a.id || ''),
      imageCategory: String(a.imageCategory || 'other'),
      imageQualityAdequacy: String(a.imageQualityAdequacy || 'ADEQUATE'),
      observedVisibleFeatures: Array.isArray(a.observedVisibleFeatures)
        ? (a.observedVisibleFeatures as string[])
        : [],
      readableTextOrErrorCodes: Array.isArray(a.readableTextOrErrorCodes)
        ? (a.readableTextOrErrorCodes as string[])
        : [],
      timestamp: String(a.timestamp || a.createdAt || ''),
    }));

  const recentErrorLogAnalyses = rawErrorLogAnalyses
    .filter((a) => String(a.equipmentId || '') === equipment.equipmentId)
    .sort(
      (a, b) =>
        (Date.parse(String(b.timestamp || b.createdAt || '')) || 0) -
        (Date.parse(String(a.timestamp || a.createdAt || '')) || 0)
    )
    .slice(0, 2)
    .map((a) => ({
      analysisId: String(a.analysisId || a.id || ''),
      identifiedErrorCodes: Array.isArray(a.identifiedErrorCodes)
        ? (a.identifiedErrorCodes as Array<{ code: string; documentedMeaning: string }>)
        : [],
      supportingEvidence: Array.isArray(a.supportingEvidence)
        ? (a.supportingEvidence as string[])
        : [],
      timestamp: String(a.timestamp || a.createdAt || ''),
    }));

  const bundle: DiagnosticInputBundle = {
    ownerUid: params.ownerUid,
    equipment,
    manufacturer,
    model,
    faultEvent,
    latestMonitoring,
    telemetryHistory,
    previousFaultEvents,
    retrievedDocuments,
    recentImageAnalyses,
    recentErrorLogAnalyses,
    uploadedDocsOnly: params.uploadedDocsOnly,
  };

  // 6. Optional server-side Gemini synthesis with honest failure reporting
  let aiSynthesis: GeminiDiagnosticSynthesis | null = null;
  let aiSynthesisStatus: DiagnosticReportRecord['aiSynthesisStatus'] = 'SKIPPED';
  let geminiModelUsed: string | undefined;
  let aiErrorNotice: string | undefined;

  if (params.includeAiSynthesis !== false) {
    const invoker = params.geminiInvoker || defaultDiagnosticGeminiInvoker;
    if (!params.geminiInvoker && !isGeminiConfigured()) {
      aiSynthesisStatus = 'UNAVAILABLE';
      aiErrorNotice = 'GEMINI_API_KEY is not configured on the server; diagnostic report generated using deterministic evidence analysis only.';
    } else {
      try {
        const promptPayload = JSON.stringify(
          {
            equipment: {
              equipmentId: equipment.equipmentId,
              equipmentName: equipment.equipmentName,
              equipmentType: equipment.equipmentType,
              manufacturer,
              model,
              configuredSpecs: equipment.specs,
            },
            faultEvent: {
              faultId: faultEvent.faultId,
              faultCategory: faultEvent.faultCategory,
              severity: faultEvent.severity,
              eventStatus: faultEvent.eventStatus,
              observation: faultEvent.observation,
              supportingEvidence: faultEvent.supportingEvidence,
              affectedMeasurements: faultEvent.affectedMeasurements,
              detectionMethod: faultEvent.detectionMethod,
              dataSource: faultEvent.dataSource,
              isSimulated: faultEvent.isSimulated,
            },
            recentTelemetry: sortedTelemetryAsc.slice(-5).map((t) => ({
              telemetryId: t.telemetryId,
              timestamp: t.timestamp,
              dataSource: t.dataSource,
              validationStatus: t.validationStatus,
              readings: t.readings,
            })),
            monitoringSummary: latestMonitoring
              ? {
                  monitoringId: latestMonitoring.monitoringId,
                  monitoringStatus: latestMonitoring.monitoringStatus,
                  dataQualityStatus: latestMonitoring.dataQualityStatus,
                  configurationStatus: latestMonitoring.configurationStatus,
                  missingMeasurements: latestMonitoring.missingMeasurements,
                  missingSpecifications: latestMonitoring.missingSpecifications,
                }
              : null,
            retrievedDocumentation: retrievedDocuments.map((d) => ({
              docTitle: d.docTitle,
              section: d.section,
              sourceLabel: d.sourceLabel,
              excerpt: d.excerpt,
            })),
          },
          null,
          2
        ).slice(0, 12000);

        const aiRes = await invoker(
          promptPayload,
          retrievedDocuments.map((d) => d.docTitle)
        );
        aiSynthesis = aiRes.synthesis;
        geminiModelUsed = aiRes.modelUsed;
        aiSynthesisStatus = 'COMPLETED';
      } catch (err) {
        const mapped = extractGeminiErrorMessage(err);
        aiSynthesisStatus = 'FAILED';
        aiErrorNotice = mapped.message;
      }
    }
  }

  const uniqueSuffix = params.forceRegenerate
    ? crypto.randomBytes(2).toString('hex')
    : undefined;
  let diagnosticId = buildDeterministicDiagnosticId(dedupeKey, uniqueSuffix);
  if (rawDiagnostics.some((d) => d.id === diagnosticId || d.diagnosticId === diagnosticId)) {
    diagnosticId = buildDeterministicDiagnosticId(dedupeKey, crypto.randomBytes(3).toString('hex'));
  }

  const report = evaluateDiagnosticEvidence(bundle, {
    aiSynthesis,
    aiSynthesisStatus,
    geminiModelUsed,
    aiErrorNotice,
    dedupeKey,
    diagnosticId,
  });

  // 7. Persist immutable DiagnosticReport in Firestore
  const firestoreDoc: Record<string, unknown> = {
    diagnosticId: report.diagnosticId,
    reportId: report.reportId,
    dedupeKey: report.dedupeKey,
    ownerUid: report.ownerUid,
    equipmentId: report.equipmentId,
    equipmentName: report.equipmentName,
    equipmentCategory: report.equipmentCategory,
    manufacturer: report.manufacturer,
    model: report.model,
    faultEventId: report.faultEventId,
    faultId: report.faultId,
    faultCategory: report.faultCategory,
    faultSeverity: report.faultSeverity,
    ...(report.monitoringId ? { monitoringId: report.monitoringId } : {}),
    dataSource: report.dataSource,
    isSimulated: report.isSimulated,
    observedCondition: report.observedCondition,
    diagnosticSummary: report.diagnosticSummary,
    evidence: report.evidence,
    evidenceReferences: report.evidenceReferences,
    possibleCauses: report.possibleCauses,
    missingInformation: report.missingInformation,
    diagnosticLimitations: report.diagnosticLimitations,
    limitations: report.limitations,
    recommendedNextAssessment: report.recommendedNextAssessment,
    recommendedNextAction: report.recommendedNextAction,
    escalationRequired: report.escalationRequired,
    safetyEscalationRequired: report.safetyEscalationRequired,
    ...(report.escalationReason ? { escalationReason: report.escalationReason } : {}),
    technicalReferences: report.technicalReferences,
    documentationStatus: report.documentationStatus,
    documentationNotice: report.documentationNotice,
    status: report.status,
    aiSynthesisStatus: report.aiSynthesisStatus,
    ...(report.geminiModelUsed ? { geminiModelUsed: report.geminiModelUsed } : {}),
    ...(report.aiErrorNotice ? { aiErrorNotice: report.aiErrorNotice } : {}),
    inputReferences: report.inputReferences,
    createdByAgent: report.createdByAgent,
    generatedAt: report.generatedAt,
  };

  const saved = await createFirestoreDocument<Record<string, unknown>>(
    params.idToken,
    'diagnosticReports',
    report.diagnosticId,
    firestoreDoc,
    ['createdAt']
  );

  const durationMs = Date.now() - startedAt;

  // 8. Record genuine execution metadata in /agentRuns/{runId}
  await createFirestoreDocument<Record<string, unknown>>(
    params.idToken,
    'agentRuns',
    runId,
    {
      runId,
      ownerUid: params.ownerUid,
      agentName: 'Diagnostic Agent',
      equipmentId: equipment.equipmentId,
      ...(report.monitoringId ? { monitoringId: report.monitoringId } : {}),
      faultEventId: faultEvent.faultId,
      diagnosticId: report.diagnosticId,
      status: 'COMPLETED',
      outcomeCode: report.status,
      dataSource: report.dataSource,
      recordsAnalyzed: sortedTelemetryAsc.length,
      usedAiInterpretation: report.aiSynthesisStatus === 'COMPLETED',
      ...(report.aiErrorNotice ? { errorMessage: report.aiErrorNotice.slice(0, 350) } : {}),
      durationMs,
    },
    ['createdAt']
  ).catch((auditErr) => {
    console.error('Diagnostic Agent run audit log warning:', auditErr instanceof Error ? auditErr.message : String(auditErr));
  });

  return {
    runId,
    diagnosticReport: normalizeStoredDiagnosticReport(saved),
    deduplicated: false,
    durationMs,
  };
}

export function normalizeStoredDiagnosticReport(raw: Record<string, unknown>): DiagnosticReportRecord {
  const diagnosticId = String(raw.diagnosticId || raw.reportId || raw.id || '');
  const faultEventId = String(raw.faultEventId || raw.faultId || '');
  const limitations = Array.isArray(raw.diagnosticLimitations)
    ? raw.diagnosticLimitations.map(String)
    : Array.isArray(raw.limitations)
      ? raw.limitations.map(String)
      : [];
  const escalationRequired = Boolean(raw.escalationRequired ?? raw.safetyEscalationRequired);
  const recommendedNextAssessment = String(
    raw.recommendedNextAssessment || raw.recommendedNextAction || ''
  );

  return {
    diagnosticId,
    reportId: diagnosticId,
    dedupeKey: String(raw.dedupeKey || ''),
    ownerUid: String(raw.ownerUid || ''),
    equipmentId: String(raw.equipmentId || ''),
    equipmentName: String(raw.equipmentName || raw.equipmentId || 'Equipment'),
    equipmentCategory: (typeof raw.equipmentCategory === 'string'
      ? raw.equipmentCategory
      : 'Solar PV') as Phase2EquipmentType,
    manufacturer: String(raw.manufacturer || 'Unspecified OEM'),
    model: String(raw.model || 'Standard Unit'),
    faultEventId,
    faultId: faultEventId,
    faultCategory: String(raw.faultCategory || 'Fault Event'),
    faultSeverity: (typeof raw.faultSeverity === 'string'
      ? raw.faultSeverity
      : 'MEDIUM') as FaultSeverity,
    ...(typeof raw.monitoringId === 'string' ? { monitoringId: raw.monitoringId } : {}),
    dataSource: (typeof raw.dataSource === 'string' ? raw.dataSource : 'NONE') as
      | Phase2DataSource
      | 'NONE',
    isSimulated: Boolean(raw.isSimulated),
    observedCondition: String(raw.observedCondition || raw.diagnosticSummary || ''),
    diagnosticSummary: String(raw.diagnosticSummary || raw.observedCondition || ''),
    evidence: Array.isArray(raw.evidence) ? (raw.evidence as DiagnosticEvidenceItem[]) : [],
    evidenceReferences: Array.isArray(raw.evidenceReferences)
      ? raw.evidenceReferences.map(String)
      : [],
    possibleCauses: Array.isArray(raw.possibleCauses)
      ? (raw.possibleCauses as DiagnosticPossibleCause[])
      : [],
    missingInformation: Array.isArray(raw.missingInformation)
      ? raw.missingInformation.map(String)
      : [],
    diagnosticLimitations: limitations,
    limitations,
    recommendedNextAssessment,
    recommendedNextAction: recommendedNextAssessment,
    escalationRequired,
    safetyEscalationRequired: escalationRequired,
    ...(typeof raw.escalationReason === 'string' ? { escalationReason: raw.escalationReason } : {}),
    technicalReferences: Array.isArray(raw.technicalReferences)
      ? (raw.technicalReferences as DiagnosticTechnicalReference[])
      : [],
    documentationStatus: (typeof raw.documentationStatus === 'string'
      ? raw.documentationStatus
      : 'NO_RELEVANT_DOCUMENTATION') as DiagnosticReportRecord['documentationStatus'],
    documentationNotice: String(
      raw.documentationNotice ||
        'No supporting technical documentation was found in the indexed library.'
    ),
    status: (typeof raw.status === 'string'
      ? raw.status
      : escalationRequired
        ? 'ESCALATED'
        : 'REQUIRES_TECHNICIAN_INSPECTION') as DiagnosticStatus,
    aiSynthesisStatus: (typeof raw.aiSynthesisStatus === 'string'
      ? raw.aiSynthesisStatus
      : 'SKIPPED') as DiagnosticReportRecord['aiSynthesisStatus'],
    ...(typeof raw.geminiModelUsed === 'string' ? { geminiModelUsed: raw.geminiModelUsed } : {}),
    ...(typeof raw.aiErrorNotice === 'string' ? { aiErrorNotice: raw.aiErrorNotice } : {}),
    inputReferences:
      raw.inputReferences && typeof raw.inputReferences === 'object'
        ? (raw.inputReferences as DiagnosticReportRecord['inputReferences'])
        : {
            faultEventId,
            equipmentId: String(raw.equipmentId || ''),
            telemetryIds: [],
            previousFaultIds: [],
            documentIds: [],
          },
    createdByAgent: 'Diagnostic Agent',
    generatedAt: String(raw.generatedAt || raw.createdAt || new Date().toISOString()),
    createdAt: String(raw.createdAt || raw.generatedAt || new Date().toISOString()),
  };
}
