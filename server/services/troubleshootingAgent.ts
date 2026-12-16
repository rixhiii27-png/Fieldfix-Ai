import crypto from 'crypto';
import { ai, extractGeminiErrorMessage, GEMINI_MODELS, isGeminiConfigured, withGeminiTimeout } from '../gemini.ts';
import {
  createFirestoreDocument,
  getFirestoreDocument,
  queryOwnedCollection,
} from './firestoreRest.ts';
import {
  normalizeStoredDiagnosticReport,
  retrieveTechnicalDocumentationForFault,
  type DiagnosticReportRecord,
  type DiagnosticTechnicalReference,
} from './diagnosticAgent.ts';
import {
  normalizeStoredFaultEvent,
  type Phase4FaultEvent,
} from './faultDetectionAgent.ts';
import type { Phase2EquipmentType } from '../validation/phase2Schemas.ts';
import type { TroubleshootingStatus } from '../validation/phase5Schemas.ts';

export interface TroubleshootingAssessmentGuidance {
  initialAssessment: string[];
  safeVisualObservations: string[];
  operatorQuestions: string[];
  preventiveConsiderations: string[];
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
  assessmentGuidance: TroubleshootingAssessmentGuidance;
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

export interface GeminiTroubleshootingSynthesis {
  additionalInitialAssessment: string[];
  additionalInformationToVerify: string[];
  additionalSafeVisualObservations: string[];
  additionalOperatorQuestions: string[];
  additionalPreventiveConsiderations: string[];
}

export type TroubleshootingGeminiInvoker = (
  promptPayload: string
) => Promise<{ synthesis: GeminiTroubleshootingSynthesis; modelUsed: string }>;

const PROHIBITED_HAZARD_PATTERNS: RegExp[] = [
  /\bopen\s+(?:the\s+)?(?:[a-z0-9-]+\s+){0,2}(?:enclosure|cabinet|inverter|combiner|panel|battery|pack|cover|housing|door)\b/i,
  /\b(?:remove|unscrew|unbolt)\s+(?:the\s+)?(?:[a-z0-9-]+\s+){0,2}(?:cover|panel|lid|shield|guard)\b/i,
  /\b(?:dismantle|disassemble|take apart|pry|puncture|open)\s+(?:the\s+)?(?:[a-z0-9-]+\s+){0,2}(?:battery|lfp|cell|module|pack)\b/i,
  /\b(?:bypass|defeat|override|disable|jumper|short)\s+(?:the\s+)?(?:[a-z0-9-]+\s+){0,2}(?:interlock|bms|protection|breaker|fuse|relay|safety|trip)\b/i,
  /\b(?:touch|probe|test|measure directly|tighten|loosen|re-?terminate|rewire|disconnect|replace)\s+(?:the\s+)?(?:[a-z0-9-]+\s+){0,2}(?:live|energized|high[- ]?voltage|dc\s+(?:bus|busbar|terminal|terminals)|busbar|terminal|terminals|cable|breaker|fuse)\b/i,
  /\bwork(?:ing)?\s+on\s+(?:live|energized|high[- ]?voltage)\b/i,
  /\breset\s+(?:the\s+)?(?:[a-z0-9-]+\s+){0,2}(?:breaker|protection|bms)\s+repeatedly\b/i,
];

export function containsHazardousInstruction(text: string): boolean {
  return PROHIBITED_HAZARD_PATTERNS.some((rx) => rx.test(text));
}

export function sanitizeSafeGuidanceList(items: string[], maxItems = 8, maxLen = 280): string[] {
  const out: string[] = [];
  for (const raw of items) {
    const clean = String(raw || '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, maxLen);
    if (!clean) continue;
    if (containsHazardousInstruction(clean)) continue;
    if (!out.some((existing) => existing.toLowerCase() === clean.toLowerCase())) {
      out.push(clean);
    }
    if (out.length >= maxItems) break;
  }
  return out;
}

export function buildTroubleshootingDedupeKey(params: {
  ownerUid: string;
  diagnosticId: string;
  faultEventId: string;
  uploadedDocsOnly: boolean;
}): string {
  const raw = [
    params.ownerUid,
    params.diagnosticId,
    params.faultEventId,
    params.uploadedDocsOnly ? 'uploaded_only' : 'all_docs',
  ].join('|');
  return crypto.createHash('sha256').update(raw).digest('hex').slice(0, 32);
}

export function buildDeterministicGuideId(dedupeKey: string, suffix?: string): string {
  const base = `guide_${dedupeKey.slice(0, 22)}`;
  return suffix ? `${base}_${suffix}` : base;
}

function getQualificationsForCategory(category: Phase2EquipmentType): string[] {
  if (category === 'LFP Battery' || category === 'Battery Management System') {
    return [
      'Qualified, authorized Energy Storage / BESS technician trained in LFP battery thermal safety and OEM BMS procedures.',
      'Licensed commercial electrical technician authorized for site lockout/tagout (LOTO) and arc-flash boundary enforcement.',
      'Do NOT allow unqualified personnel to approach, open, handle, or reset battery enclosures.',
    ];
  }
  if (category === 'Inverter') {
    return [
      'Licensed electrician or OEM-certified solar inverter service engineer qualified for high-voltage DC and AC grid-tied systems.',
      'Authorized site operations personnel for remote telemetry and SCADA log verification only (no physical enclosure entry).',
    ];
  }
  return [
    'Licensed solar PV electrical technician (e.g., NABCEP/local statutory electrical certification) trained in high-voltage DC array safety.',
    'Authorized operations staff for remote monitoring, shade/weather log review, and safe perimeter observation only.',
  ];
}

/**
 * Pure deterministic Troubleshooting Agent guidance generator.
 * Converts a DiagnosticReport into safe, non-hazardous guidance across all 8 required
 * categories, strictly enforcing industrial electrical & battery safety boundaries.
 */
export function buildDeterministicTroubleshootingGuide(params: {
  ownerUid: string;
  diagnosticReport: DiagnosticReportRecord;
  faultEvent?: Phase4FaultEvent | null;
  documentationReferences?: DiagnosticTechnicalReference[];
  aiSynthesis?: GeminiTroubleshootingSynthesis | null;
  aiSynthesisStatus?: TroubleshootingGuideRecord['aiSynthesisStatus'];
  geminiModelUsed?: string;
  aiErrorNotice?: string;
  dedupeKey?: string;
  guideId?: string;
  nowIso?: string;
  uploadedDocsOnly?: boolean;
}): TroubleshootingGuideRecord {
  const { diagnosticReport } = params;
  const nowIso = params.nowIso || new Date().toISOString();
  const docs = (params.documentationReferences ?? diagnosticReport.technicalReferences ?? []).slice(0, 4);
  const category = diagnosticReport.equipmentCategory;

  const dedupeKey =
    params.dedupeKey ||
    buildTroubleshootingDedupeKey({
      ownerUid: params.ownerUid,
      diagnosticId: diagnosticReport.diagnosticId,
      faultEventId: diagnosticReport.faultEventId,
      uploadedDocsOnly: Boolean(params.uploadedDocsOnly),
    });
  const guideId = params.guideId || buildDeterministicGuideId(dedupeKey);

  const isInsufficient = diagnosticReport.status === 'INSUFFICIENT_EVIDENCE';
  const escalationRequired =
    diagnosticReport.escalationRequired ||
    diagnosticReport.status === 'ESCALATED' ||
    diagnosticReport.faultSeverity === 'CRITICAL' ||
    diagnosticReport.faultSeverity === 'HIGH';

  const status: TroubleshootingStatus = escalationRequired
    ? 'ESCALATED'
    : isInsufficient
      ? 'INSUFFICIENT_EVIDENCE'
      : diagnosticReport.status === 'REQUIRES_TECHNICIAN_INSPECTION'
        ? 'REQUIRES_TECHNICIAN_INSPECTION'
        : 'READY_FOR_REVIEW';

  // 1. Mandatory non-negotiable industrial safety warnings
  const safetyWarnings: string[] = [
    'KEEP CLEAR of energized Solar PV DC conductors, inverter enclosures, and LFP battery/BMS cabinets whenever electrical or thermal anomalies are suspected.',
    'Do NOT open energized electrical equipment, work on high-voltage systems, handle or dismantle battery packs, or bypass/defeat any electrical or BMS safety interlock.',
    'All physical diagnostics, lockout/tagout (LOTO), isolation, and repair work must be performed exclusively by qualified, authorized personnel following official site and OEM procedures.',
  ];
  if (escalationRequired) {
    safetyWarnings.unshift(
      `IMMEDIATE ESCALATION REQUIRED (${diagnosticReport.faultSeverity}): Stop non-specialist assessment immediately, maintain safe perimeter clearance, and notify authorized electrical/BESS emergency and maintenance personnel.`
    );
  }
  if (isInsufficient) {
    safetyWarnings.push(
      'INSUFFICIENT EVIDENCE NOTICE: Available telemetry/specifications are incomplete. A qualified technician must investigate before drawing operational conclusions.'
    );
  }

  // 2. Initial assessment (strictly non-hazardous)
  const initialAssessment: string[] = [
    `Review the confirmed observation from Diagnostic Report ${diagnosticReport.diagnosticId}: ${diagnosticReport.observedCondition.slice(0, 220)}`,
    `Confirm telemetry data provenance (${diagnosticReport.dataSource}${diagnosticReport.isSimulated ? ' — simulated test record, not live field hardware' : ''}) before dispatching emergency field response.`,
    escalationRequired
      ? 'Establish and maintain a safe standoff perimeter around the affected asset and escalate immediately to qualified, authorized electrical/BESS specialists.'
      : 'Verify via remote monitoring/SCADA whether the abnormal condition is ongoing, intermittent, or already returning toward configured operating limits.',
  ];
  if (isInsufficient) {
    initialAssessment.push(
      'Because evidence is insufficient, do NOT guess root cause or clear alarms blindly; escalate to a qualified technician for controlled investigation.'
    );
  }

  // 3. Information to verify
  const informationToVerify: string[] = [
    `Verify equipment nameplate details (${diagnosticReport.manufacturer} / ${diagnosticReport.model}) and confirm configured OEM operating limits in the FieldFix AI asset registry match official datasheets.`,
    'Export recent SCADA/BMS/inverter event logs and timestamps covering at least 30 minutes before and after the detected fault event.',
    ...diagnosticReport.missingInformation.slice(0, 4),
  ];

  // 4. Safe visual observations from an appropriate distance (strictly non-contact, outside enclosures)
  const safeVisualObservations: string[] =
    category === 'LFP Battery' || category === 'Battery Management System'
      ? [
          'From outside the safety perimeter, observe external cabinet status indicators/beacons without opening doors or touching enclosures.',
          'Observe from a safe distance for any visible smoke, vapor, abnormal odor, external condensation/leaks, or unusual alarm/fan sounds — if ANY are noticed, evacuate the area immediately and follow site emergency protocol.',
          'Check externally whether room HVAC/ventilation intakes appear obstructed without approaching energized racks.',
        ]
      : category === 'Inverter'
        ? [
            'From a safe standoff distance, note any external LCD fault code or indicator LED color without opening the inverter cover or touching conduits.',
            'Observe externally whether air intake/exhaust vents appear blocked by debris or dust and listen from a safe distance for abnormal cooling fan noise.',
            'Check for any external signs of heat discoloration, odor, or arcing sound — if detected, keep clear immediately and escalate.',
          ]
        : [
            'From a safe ground-level standoff distance, visually check the Solar PV array for obvious external shading, heavy soiling, snow cover, or weather damage without touching frames, modules, or DC cabling.',
            'Confirm site weather/irradiance conditions (e.g., sudden cold-clear sky spikes or passing cloud edges) during the fault timestamp.',
            'Check externally for any visible smoke, scorching, or animal/debris intrusion around combiner areas — keep clear and escalate immediately if observed.',
          ];

  // 5. Questions to ask the equipment operator
  const operatorQuestions: string[] = [
    'Were any planned switching operations, firmware updates, setpoint adjustments, or maintenance activities underway near the fault timestamp?',
    'Have local SCADA, inverter, or BMS alarms repeated on this equipment or adjacent units over the last 7 days?',
    'Were there sudden site load changes, grid disturbances, or extreme ambient temperature/weather shifts when the condition started?',
    'Is the current OEM service manual and commissioning datasheet for this exact equipment revision available for the responding technician?',
  ];

  // 6. Qualification requirements
  const qualificationRequirements = getQualificationsForCategory(category);

  // 7. Escalation conditions (when work MUST stop immediately)
  const escalationConditions: string[] = [
    'STOP and escalate immediately if any smoke, unusual odor, hissing/arcing sound, visible heat distortion, or swelling is observed from a safe distance.',
    'STOP and escalate immediately if temperature readings continue rising or exceed configured operating limits while electrical current remains active.',
    'STOP and escalate immediately if the BMS reports active protection/trip/fault states or if high-voltage DC/AC overvoltage exceeds configured limits.',
    'STOP and escalate to a qualified technician whenever telemetry is invalid, OEM operating limits are unknown, or safe status cannot be verified remotely.',
  ];

  // 8. Preventive considerations (high-level, non-Phase-6 maintenance planning)
  const preventiveConsiderations: string[] = [
    'Maintain complete, nameplate-verified OEM operating limits in the FieldFix AI asset registry so Monitoring and Fault Detection checks remain accurate.',
    'Upload the official manufacturer manual for this hardware revision to the Technical Knowledge Engine so future diagnostics cite verified OEM sections.',
    'Document the verified field inspection outcome and attach resolution evidence before closing the fault event.',
  ];

  // Merge optional AI synthesis strictly through the hard safety filter
  if (params.aiSynthesis) {
    initialAssessment.push(
      ...sanitizeSafeGuidanceList(params.aiSynthesis.additionalInitialAssessment || [], 2).map(
        (s) => `[AI Guidance] ${s}`
      )
    );
    informationToVerify.push(
      ...sanitizeSafeGuidanceList(params.aiSynthesis.additionalInformationToVerify || [], 2)
    );
    safeVisualObservations.push(
      ...sanitizeSafeGuidanceList(params.aiSynthesis.additionalSafeVisualObservations || [], 2)
    );
    operatorQuestions.push(
      ...sanitizeSafeGuidanceList(params.aiSynthesis.additionalOperatorQuestions || [], 2)
    );
    preventiveConsiderations.push(
      ...sanitizeSafeGuidanceList(params.aiSynthesis.additionalPreventiveConsiderations || [], 2)
    );
  }

  const documentationNotice =
    docs.length === 0
      ? 'No supporting technical documentation was found in the indexed library. Do not assume guidance is manufacturer-approved; consult the official OEM manual for this equipment.'
      : docs.some((d) => d.sourceType === 'uploaded')
        ? 'Consult the referenced user-uploaded technical document sections below and verify exact model/revision alignment before field action.'
        : 'Only sample demonstration references matched in the library (no uploaded OEM manual). Treat references as illustrative only and consult official manufacturer documentation.';

  return {
    guideId,
    dedupeKey,
    ownerUid: params.ownerUid,
    equipmentId: diagnosticReport.equipmentId,
    equipmentName: diagnosticReport.equipmentName,
    equipmentCategory: category,
    diagnosticId: diagnosticReport.diagnosticId,
    faultEventId: diagnosticReport.faultEventId,
    faultCategory: diagnosticReport.faultCategory,
    faultSeverity: diagnosticReport.faultSeverity,
    assessmentGuidance: {
      initialAssessment: sanitizeSafeGuidanceList(initialAssessment, 6, 320),
      safeVisualObservations: sanitizeSafeGuidanceList(safeVisualObservations, 5, 320),
      operatorQuestions: sanitizeSafeGuidanceList(operatorQuestions, 6, 280),
      preventiveConsiderations: sanitizeSafeGuidanceList(preventiveConsiderations, 5, 280),
    },
    informationToVerify: sanitizeSafeGuidanceList(informationToVerify, 8, 300),
    documentationReferences: docs,
    documentationNotice,
    qualificationRequirements: qualificationRequirements.slice(0, 5),
    safetyWarnings: safetyWarnings.slice(0, 6),
    escalationConditions: escalationConditions.slice(0, 6),
    escalationRequired,
    status,
    aiSynthesisStatus: params.aiSynthesisStatus || 'SKIPPED',
    ...(params.geminiModelUsed ? { geminiModelUsed: params.geminiModelUsed } : {}),
    ...(params.aiErrorNotice ? { aiErrorNotice: params.aiErrorNotice.slice(0, 350) } : {}),
    inputReferences: {
      diagnosticId: diagnosticReport.diagnosticId,
      faultEventId: diagnosticReport.faultEventId,
      equipmentId: diagnosticReport.equipmentId,
      documentIds: docs.map((d) => d.docId),
    },
    createdByAgent: 'Troubleshooting Agent',
    createdAt: nowIso,
  };
}

export const defaultTroubleshootingGeminiInvoker: TroubleshootingGeminiInvoker = async (
  promptPayload: string
) => {
  const interaction = await withGeminiTimeout(
    ai.interactions.create({
      model: GEMINI_MODELS.reasoning,
      system_instruction: `You are FieldFix AI's Troubleshooting Agent for Solar PV, Inverters, LFP Batteries, and Battery Management Systems (BMS).
ABSOLUTE SAFETY RULES (NEVER VIOLATE):
1. NEVER generate instructions for opening energized electrical enclosures, working on high-voltage circuits, handling or dismantling battery packs, bypassing/defeating safety interlocks or BMS protections, or performing hazardous electrical repairs.
2. Provide ONLY safe, non-hazardous assessment guidance, remote/data verification checks, safe standoff visual observations, operator questions, and high-level preventive documentation considerations.
3. Never invent manufacturer specifications, fault codes, or OEM approval claims. Never output numerical confidence scores.
4. When evidence is insufficient or electrical/battery hazards are suspected, clearly direct users to keep clear and escalate to qualified, authorized personnel.`,
      input: promptPayload,
      generation_config: { thinking_level: 'low' },
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: {
          type: 'object',
          properties: {
            additionalInitialAssessment: { type: 'array', items: { type: 'string' } },
            additionalInformationToVerify: { type: 'array', items: { type: 'string' } },
            additionalSafeVisualObservations: { type: 'array', items: { type: 'string' } },
            additionalOperatorQuestions: { type: 'array', items: { type: 'string' } },
            additionalPreventiveConsiderations: { type: 'array', items: { type: 'string' } },
          },
          required: [
            'additionalInitialAssessment',
            'additionalInformationToVerify',
            'additionalSafeVisualObservations',
            'additionalOperatorQuestions',
            'additionalPreventiveConsiderations',
          ],
        },
      },
      store: false,
    }),
    30_000,
    'Troubleshooting synthesis'
  );

  const parsed = JSON.parse(interaction.output_text || '{}') as GeminiTroubleshootingSynthesis;
  return {
    synthesis: {
      additionalInitialAssessment: Array.isArray(parsed.additionalInitialAssessment)
        ? parsed.additionalInitialAssessment
        : [],
      additionalInformationToVerify: Array.isArray(parsed.additionalInformationToVerify)
        ? parsed.additionalInformationToVerify
        : [],
      additionalSafeVisualObservations: Array.isArray(parsed.additionalSafeVisualObservations)
        ? parsed.additionalSafeVisualObservations
        : [],
      additionalOperatorQuestions: Array.isArray(parsed.additionalOperatorQuestions)
        ? parsed.additionalOperatorQuestions
        : [],
      additionalPreventiveConsiderations: Array.isArray(parsed.additionalPreventiveConsiderations)
        ? parsed.additionalPreventiveConsiderations
        : [],
    },
    modelUsed: GEMINI_MODELS.reasoning,
  };
};

export interface TroubleshootingRunOutcome {
  runId: string;
  troubleshootingGuide: TroubleshootingGuideRecord;
  deduplicated: boolean;
  durationMs: number;
}

/**
 * Full Troubleshooting Agent Firestore Orchestrator:
 * 1. Retrieves actual persisted Diagnostic Report from `/diagnosticReports/{diagnosticId}` & verifies ownership.
 * 2. Verifies parent equipment ownership & retrieves original fault event.
 * 3. Deduplicates repeated requests for the same diagnostic report unless forceRegenerate.
 * 4. Runs deterministic safety-first Troubleshooting Agent + optional Gemini synthesis (hard-filtered for hazards).
 * 5. Persists TroubleshootingGuide in `/troubleshootingGuides/{guideId}` and execution metadata in `/agentRuns/{runId}`.
 */
export async function runTroubleshootingAgentForDiagnostic(params: {
  idToken: string;
  ownerUid: string;
  diagnosticId: string;
  includeAiSynthesis?: boolean;
  forceRegenerate?: boolean;
  uploadedDocsOnly?: boolean;
  geminiInvoker?: TroubleshootingGeminiInvoker;
}): Promise<TroubleshootingRunOutcome> {
  const startedAt = Date.now();
  const runId = `run_trb_${Date.now().toString(36)}_${crypto.randomBytes(2).toString('hex')}`;

  // 1. Retrieve persisted diagnostic report
  const rawDiag = await getFirestoreDocument<Record<string, unknown>>(
    params.idToken,
    'diagnosticReports',
    params.diagnosticId
  );
  if (!rawDiag) {
    const err = new Error(`Diagnostic report '${params.diagnosticId}' was not found.`);
    (err as Error & { status?: number; code?: string }).status = 404;
    (err as Error & { status?: number; code?: string }).code = 'DIAGNOSTIC_REPORT_NOT_FOUND';
    throw err;
  }
  if (rawDiag.ownerUid !== params.ownerUid) {
    const err = new Error('You do not have permission to generate troubleshooting guidance for this diagnostic report.');
    (err as Error & { status?: number; code?: string }).status = 403;
    (err as Error & { status?: number; code?: string }).code = 'FORBIDDEN';
    throw err;
  }

  const diagnosticReport = normalizeStoredDiagnosticReport(rawDiag);

  // 2. Verify equipment ownership and retrieve original fault event & existing guides
  const [rawEquipment, rawFault, rawGuides] = await Promise.all([
    getFirestoreDocument<Record<string, unknown>>(
      params.idToken,
      'equipment',
      diagnosticReport.equipmentId
    ),
    diagnosticReport.faultEventId
      ? getFirestoreDocument<Record<string, unknown>>(
          params.idToken,
          'faultEvents',
          diagnosticReport.faultEventId
        ).catch(() => null)
      : Promise.resolve(null),
    queryOwnedCollection<Record<string, unknown>>(
      params.idToken,
      'troubleshootingGuides',
      params.ownerUid,
      100
    ),
  ]);

  if (!rawEquipment) {
    const err = new Error(`Equipment '${diagnosticReport.equipmentId}' was not found.`);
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

  const dedupeKey = buildTroubleshootingDedupeKey({
    ownerUid: params.ownerUid,
    diagnosticId: diagnosticReport.diagnosticId,
    faultEventId: diagnosticReport.faultEventId,
    uploadedDocsOnly: Boolean(params.uploadedDocsOnly),
  });

  if (!params.forceRegenerate) {
    const existingGuide = rawGuides.find(
      (g) => g.diagnosticId === diagnosticReport.diagnosticId && g.dedupeKey === dedupeKey
    );
    if (existingGuide) {
      return {
        runId,
        troubleshootingGuide: normalizeStoredTroubleshootingGuide(existingGuide),
        deduplicated: true,
        durationMs: Date.now() - startedAt,
      };
    }
  }

  const faultEvent =
    rawFault && rawFault.ownerUid === params.ownerUid ? normalizeStoredFaultEvent(rawFault) : null;

  // Reuse diagnostic technical references or query RAG if none attached yet
  let docs = diagnosticReport.technicalReferences;
  if (params.uploadedDocsOnly) {
    docs = docs.filter((d) => d.sourceType === 'uploaded');
  }
  if (docs.length === 0) {
    docs = await retrieveTechnicalDocumentationForFault({
      equipmentType: diagnosticReport.equipmentCategory,
      manufacturer: diagnosticReport.manufacturer,
      model: diagnosticReport.model,
      faultCategory: diagnosticReport.faultCategory,
      observation: diagnosticReport.observedCondition,
      affectedMeasurements: faultEvent?.affectedMeasurements || [],
      uploadedDocsOnly: params.uploadedDocsOnly,
    });
  }

  // Optional Gemini synthesis with honest failure reporting & hard safety filtering
  let aiSynthesis: GeminiTroubleshootingSynthesis | null = null;
  let aiSynthesisStatus: TroubleshootingGuideRecord['aiSynthesisStatus'] = 'SKIPPED';
  let geminiModelUsed: string | undefined;
  let aiErrorNotice: string | undefined;

  if (params.includeAiSynthesis !== false) {
    const invoker = params.geminiInvoker || defaultTroubleshootingGeminiInvoker;
    if (!params.geminiInvoker && !isGeminiConfigured()) {
      aiSynthesisStatus = 'UNAVAILABLE';
      aiErrorNotice =
        'GEMINI_API_KEY is not configured on the server; troubleshooting guidance generated using deterministic safety protocols only.';
    } else {
      try {
        const promptPayload = JSON.stringify(
          {
            diagnosticReport: {
              diagnosticId: diagnosticReport.diagnosticId,
              equipmentName: diagnosticReport.equipmentName,
              equipmentCategory: diagnosticReport.equipmentCategory,
              manufacturer: diagnosticReport.manufacturer,
              model: diagnosticReport.model,
              observedCondition: diagnosticReport.observedCondition,
              possibleCauses: diagnosticReport.possibleCauses,
              missingInformation: diagnosticReport.missingInformation,
              diagnosticLimitations: diagnosticReport.diagnosticLimitations,
              escalationRequired: diagnosticReport.escalationRequired,
              status: diagnosticReport.status,
            },
            documentationReferences: docs.map((d) => ({
              docTitle: d.docTitle,
              section: d.section,
              sourceLabel: d.sourceLabel,
              excerpt: d.excerpt,
            })),
          },
          null,
          2
        ).slice(0, 10000);

        const aiRes = await invoker(promptPayload);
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
  let guideId = buildDeterministicGuideId(dedupeKey, uniqueSuffix);
  if (rawGuides.some((g) => g.id === guideId || g.guideId === guideId)) {
    guideId = buildDeterministicGuideId(dedupeKey, crypto.randomBytes(3).toString('hex'));
  }

  const guide = buildDeterministicTroubleshootingGuide({
    ownerUid: params.ownerUid,
    diagnosticReport,
    faultEvent,
    documentationReferences: docs,
    aiSynthesis,
    aiSynthesisStatus,
    geminiModelUsed,
    aiErrorNotice,
    dedupeKey,
    guideId,
    uploadedDocsOnly: params.uploadedDocsOnly,
  });

  const firestoreDoc: Record<string, unknown> = {
    guideId: guide.guideId,
    dedupeKey: guide.dedupeKey,
    ownerUid: guide.ownerUid,
    equipmentId: guide.equipmentId,
    equipmentName: guide.equipmentName,
    equipmentCategory: guide.equipmentCategory,
    diagnosticId: guide.diagnosticId,
    faultEventId: guide.faultEventId,
    faultCategory: guide.faultCategory,
    faultSeverity: guide.faultSeverity,
    assessmentGuidance: guide.assessmentGuidance,
    informationToVerify: guide.informationToVerify,
    documentationReferences: guide.documentationReferences,
    documentationNotice: guide.documentationNotice,
    qualificationRequirements: guide.qualificationRequirements,
    safetyWarnings: guide.safetyWarnings,
    escalationConditions: guide.escalationConditions,
    escalationRequired: guide.escalationRequired,
    status: guide.status,
    aiSynthesisStatus: guide.aiSynthesisStatus,
    ...(guide.geminiModelUsed ? { geminiModelUsed: guide.geminiModelUsed } : {}),
    ...(guide.aiErrorNotice ? { aiErrorNotice: guide.aiErrorNotice } : {}),
    inputReferences: guide.inputReferences,
    createdByAgent: guide.createdByAgent,
  };

  const saved = await createFirestoreDocument<Record<string, unknown>>(
    params.idToken,
    'troubleshootingGuides',
    guide.guideId,
    firestoreDoc,
    ['createdAt']
  );

  const durationMs = Date.now() - startedAt;

  // Record genuine execution metadata in /agentRuns/{runId}
  await createFirestoreDocument<Record<string, unknown>>(
    params.idToken,
    'agentRuns',
    runId,
    {
      runId,
      ownerUid: params.ownerUid,
      agentName: 'Troubleshooting Agent',
      equipmentId: diagnosticReport.equipmentId,
      faultEventId: diagnosticReport.faultEventId,
      diagnosticId: diagnosticReport.diagnosticId,
      guideId: guide.guideId,
      status: 'COMPLETED',
      outcomeCode: guide.status,
      dataSource: diagnosticReport.dataSource,
      usedAiInterpretation: guide.aiSynthesisStatus === 'COMPLETED',
      ...(guide.aiErrorNotice ? { errorMessage: guide.aiErrorNotice.slice(0, 350) } : {}),
      durationMs,
    },
    ['createdAt']
  ).catch((auditErr) => {
    console.error('Troubleshooting Agent run audit log warning:', auditErr instanceof Error ? auditErr.message : String(auditErr));
  });

  return {
    runId,
    troubleshootingGuide: normalizeStoredTroubleshootingGuide(saved),
    deduplicated: false,
    durationMs,
  };
}

export function normalizeStoredTroubleshootingGuide(
  raw: Record<string, unknown>
): TroubleshootingGuideRecord {
  const guideId = String(raw.guideId || raw.id || '');
  const ag = (raw.assessmentGuidance && typeof raw.assessmentGuidance === 'object'
    ? raw.assessmentGuidance
    : {}) as Record<string, unknown>;

  return {
    guideId,
    dedupeKey: String(raw.dedupeKey || ''),
    ownerUid: String(raw.ownerUid || ''),
    equipmentId: String(raw.equipmentId || ''),
    equipmentName: String(raw.equipmentName || raw.equipmentId || 'Equipment'),
    equipmentCategory: (typeof raw.equipmentCategory === 'string'
      ? raw.equipmentCategory
      : 'Solar PV') as Phase2EquipmentType,
    diagnosticId: String(raw.diagnosticId || ''),
    faultEventId: String(raw.faultEventId || ''),
    faultCategory: String(raw.faultCategory || 'Fault Event'),
    faultSeverity: String(raw.faultSeverity || 'MEDIUM'),
    assessmentGuidance: {
      initialAssessment: Array.isArray(ag.initialAssessment)
        ? ag.initialAssessment.map(String)
        : [],
      safeVisualObservations: Array.isArray(ag.safeVisualObservations)
        ? ag.safeVisualObservations.map(String)
        : [],
      operatorQuestions: Array.isArray(ag.operatorQuestions)
        ? ag.operatorQuestions.map(String)
        : [],
      preventiveConsiderations: Array.isArray(ag.preventiveConsiderations)
        ? ag.preventiveConsiderations.map(String)
        : [],
    },
    informationToVerify: Array.isArray(raw.informationToVerify)
      ? raw.informationToVerify.map(String)
      : [],
    documentationReferences: Array.isArray(raw.documentationReferences)
      ? (raw.documentationReferences as DiagnosticTechnicalReference[])
      : [],
    documentationNotice: String(
      raw.documentationNotice ||
        'No supporting technical documentation was found in the indexed library.'
    ),
    qualificationRequirements: Array.isArray(raw.qualificationRequirements)
      ? raw.qualificationRequirements.map(String)
      : [],
    safetyWarnings: Array.isArray(raw.safetyWarnings) ? raw.safetyWarnings.map(String) : [],
    escalationConditions: Array.isArray(raw.escalationConditions)
      ? raw.escalationConditions.map(String)
      : [],
    escalationRequired: Boolean(raw.escalationRequired),
    status: (typeof raw.status === 'string'
      ? raw.status
      : 'READY_FOR_REVIEW') as TroubleshootingStatus,
    aiSynthesisStatus: (typeof raw.aiSynthesisStatus === 'string'
      ? raw.aiSynthesisStatus
      : 'SKIPPED') as TroubleshootingGuideRecord['aiSynthesisStatus'],
    ...(typeof raw.geminiModelUsed === 'string' ? { geminiModelUsed: raw.geminiModelUsed } : {}),
    ...(typeof raw.aiErrorNotice === 'string' ? { aiErrorNotice: raw.aiErrorNotice } : {}),
    inputReferences:
      raw.inputReferences && typeof raw.inputReferences === 'object'
        ? (raw.inputReferences as TroubleshootingGuideRecord['inputReferences'])
        : {
            diagnosticId: String(raw.diagnosticId || ''),
            faultEventId: String(raw.faultEventId || ''),
            equipmentId: String(raw.equipmentId || ''),
            documentIds: [],
          },
    createdByAgent: 'Troubleshooting Agent',
    createdAt: String(raw.createdAt || new Date().toISOString()),
  };
}
