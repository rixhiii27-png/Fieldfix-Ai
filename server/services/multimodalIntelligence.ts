import crypto from 'crypto';
import { ai, extractGeminiErrorMessage, GEMINI_MODELS, isGeminiConfigured, withGeminiTimeout } from '../gemini.ts';
import { ragStore } from '../ragStore.ts';
import { hydrateOwnedKnowledgeDocuments } from './knowledgeService.ts';
import { createFirestoreDocument, getFirestoreDocument, queryOwnedCollection } from './firestoreRest.ts';
import { sanitizeSafeGuidanceList } from './troubleshootingAgent.ts';

export type MultimodalImageCategory =
  | 'solar_panel'
  | 'inverter_display'
  | 'equipment_label'
  | 'bms_screen'
  | 'warning_indicator'
  | 'maintenance_photo'
  | 'other';

export interface EquipmentImageAnalysisResult {
  analysisId: string;
  ownerUid: string;
  equipmentId?: string;
  equipmentName?: string;
  imageCategory: MultimodalImageCategory;
  imageReference: {
    fileName: string;
    mimeType: string;
    sizeBytes: number;
    sha256: string;
    imageCategory: MultimodalImageCategory;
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

export interface ParsedErrorLogSummary {
  totalLines: number;
  timestamps: string[];
  equipmentIdentifiers: string[];
  warningCategories: string[];
  eventSequence: Array<{
    lineNumber: number;
    timestamp: string | null;
    severity: string;
    code?: string;
    message: string;
  }>;
  availableMeasurements: Array<{
    metric: string;
    value: string;
    lineNumber: number;
  }>;
  repeatedWarnings: Array<{
    pattern: string;
    count: number;
  }>;
  missingFields: string[];
}

export interface IdentifiedErrorCodeItem {
  code: string;
  occurrences: number;
  manufacturerScope: string;
  documentedMeaning: string;
  sourceCitation?: string;
  scopeWarning: string;
}

export interface ErrorLogAnalysisResult {
  analysisId: string;
  ownerUid: string;
  equipmentId?: string;
  equipmentName?: string;
  manufacturer: string;
  model: string;
  parsedLogSummary: ParsedErrorLogSummary;
  identifiedErrorCodes: IdentifiedErrorCodeItem[];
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

const ALLOWED_IMAGE_MIMES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const BASE64_PATTERN = /^[A-Za-z0-9+/=\s]+$/;

function buildAnalysisId(prefix: string): string {
  return `${prefix}_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`
    .replace(/[^a-zA-Z0-9_-]/g, '_')
    .slice(0, 120);
}

export function verifyImageMagicBytes(buf: Buffer, mime: string): boolean {
  if (buf.length < 12) return false;
  if (mime === 'image/jpeg') {
    return buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
  }
  if (mime === 'image/png') {
    return (
      buf[0] === 0x89 &&
      buf[1] === 0x50 &&
      buf[2] === 0x4e &&
      buf[3] === 0x47
    );
  }
  if (mime === 'image/webp') {
    return (
      buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
      buf.subarray(8, 12).toString('ascii') === 'WEBP'
    );
  }
  return false;
}

export async function analyzeEquipmentImage(params: {
  idToken: string;
  ownerUid: string;
  imageBase64: string;
  imageMime: string;
  fileName?: string;
  imageCategory?: MultimodalImageCategory;
  equipmentId?: string;
  technicianContext?: string;
}): Promise<EquipmentImageAnalysisResult> {
  const normalizedMime = (params.imageMime || 'image/jpeg').split(';')[0].trim().toLowerCase();
  if (!ALLOWED_IMAGE_MIMES.has(normalizedMime)) {
    const err = new Error(
      `Unsupported image format "${normalizedMime}". Only JPEG, PNG, and WebP photographs are accepted.`
    ) as Error & { status: number; code: string };
    err.status = 400;
    err.code = 'UNSUPPORTED_IMAGE_MIME';
    throw err;
  }

  const cleanedB64 = String(params.imageBase64 || '').replace(/\s+/g, '');
  if (!cleanedB64 || cleanedB64.length > 8_000_000 || !BASE64_PATTERN.test(cleanedB64)) {
    const err = new Error('Uploaded image payload is missing, invalid base64, or exceeds 5.5 MB.') as Error & {
      status: number;
      code: string;
    };
    err.status = cleanedB64.length > 8_000_000 ? 413 : 400;
    err.code = 'INVALID_IMAGE_PAYLOAD';
    throw err;
  }

  const imageBuf = Buffer.from(cleanedB64, 'base64');
  if (!verifyImageMagicBytes(imageBuf, normalizedMime)) {
    const err = new Error(
      `Image binary header does not match declared MIME type "${normalizedMime}".`
    ) as Error & { status: number; code: string };
    err.status = 400;
    err.code = 'IMAGE_MAGIC_MISMATCH';
    throw err;
  }

  // Verify linked equipment ownership if equipmentId provided
  let equipmentContext: EquipmentImageAnalysisResult['relevantEquipmentContext'] = {};
  if (params.equipmentId && params.equipmentId.trim()) {
    const eqDoc = await getFirestoreDocument<Record<string, unknown>>(
      params.idToken,
      'equipment',
      params.equipmentId.trim()
    );
    if (!eqDoc) {
      const err = new Error(`Equipment '${params.equipmentId}' not found.`) as Error & {
        status: number;
        code: string;
      };
      err.status = 404;
      err.code = 'EQUIPMENT_NOT_FOUND';
      throw err;
    }
    if (String(eqDoc.ownerUid || '') !== params.ownerUid) {
      const err = new Error('Access denied: you do not own this equipment.') as Error & {
        status: number;
        code: string;
      };
      err.status = 403;
      err.code = 'FORBIDDEN';
      throw err;
    }
    equipmentContext = {
      equipmentId: params.equipmentId.trim(),
      equipmentName: String(eqDoc.equipmentName || eqDoc.name || 'Selected Equipment'),
      equipmentType: String(eqDoc.equipmentType || ''),
      manufacturer: String(eqDoc.manufacturer || 'Unspecified OEM'),
      model: String(eqDoc.model || 'Standard Unit'),
      operationalStatus: String(eqDoc.operationalStatus || ''),
    };
  }

  const sha256 = crypto.createHash('sha256').update(imageBuf).digest('hex');
  const category: MultimodalImageCategory = params.imageCategory || 'other';
  const analysisId = buildAnalysisId('img');
  const nowIso = new Date().toISOString();

  const imageReference = {
    fileName: (params.fileName || `upload_${category}.${normalizedMime.split('/')[1] || 'jpg'}`).slice(0, 140),
    mimeType: normalizedMime,
    sizeBytes: imageBuf.length,
    sha256,
    imageCategory: category,
  };

  const persistAnalysis = async (record: EquipmentImageAnalysisResult) => {
    try {
      await createFirestoreDocument(
        params.idToken,
        'multimodalAnalyses',
        analysisId,
        {
          ...record,
          ownerUid: params.ownerUid,
        },
        ['createdAt']
      );
    } catch (persistErr) {
      console.error(
        'Multimodal image analysis Firestore save warning:',
        persistErr instanceof Error ? persistErr.message : String(persistErr)
      );
    }
  };

  if (!isGeminiConfigured()) {
    const unavailableResult: EquipmentImageAnalysisResult = {
      analysisId,
      ownerUid: params.ownerUid,
      ...(equipmentContext.equipmentId ? { equipmentId: equipmentContext.equipmentId } : {}),
      ...(equipmentContext.equipmentName ? { equipmentName: equipmentContext.equipmentName } : {}),
      imageCategory: category,
      imageReference,
      imageQualityAdequacy: 'UNREADABLE',
      observedVisibleFeatures: [
        'Visual content could not be inspected because GEMINI_API_KEY is not configured on the server.',
      ],
      possibleAbnormalities: [],
      readableTextOrErrorCodes: [],
      relevantEquipmentContext: equipmentContext,
      evidenceLimitations: [
        'Automated vision analysis is unavailable without server-side GEMINI_API_KEY configuration.',
        'Exterior photographs cannot confirm internal electrical values, insulation resistance, or internal cell health.',
      ],
      recommendedNextAssessment: [
        'Perform a safe perimeter visual check by qualified personnel without opening energized enclosures.',
      ],
      escalationRequirement: {
        required: false,
        reason: 'Automated visual inspection did not execute; human review required if fault symptoms are present.',
        qualificationRequired: 'Authorized site operations or qualified electrical technician',
      },
      aiSynthesisStatus: 'UNAVAILABLE',
      geminiModelUsed: GEMINI_MODELS.reasoning,
      aiErrorNotice: 'GEMINI_API_KEY is not configured on the server.',
      timestamp: nowIso,
    };
    await persistAnalysis(unavailableResult);
    return unavailableResult;
  }

  try {
    const interaction = await withGeminiTimeout(
      ai.interactions.create({
        model: GEMINI_MODELS.reasoning,
        system_instruction: `You are FieldFix AI's Industrial Equipment Image Intelligence Engine for Solar PV, Inverters, LFP Batteries, and BMS cabinets.
NON-NEGOTIABLE EVIDENCE & SAFETY RULES:
1. STRICT VISUAL VS INFERRED SEPARATION:
   - observedVisibleFeatures: ONLY what is directly visible in the photograph (e.g., dust accumulation, crack line on glass, illuminated red LED, crisp LCD characters).
   - possibleAbnormalities: cautious, non-definitive possibilities based strictly on visible clues. NEVER assert an image proves internal electrical faults, internal LFP cell imbalance, busbar torque, or insulation resistance.
2. OCR & ERROR CODE HONESTY:
   - readableTextOrErrorCodes: transcribe ONLY clearly legible text, nameplate serials, voltage/model markings, or fault codes. If blurry, cropped, occluded, or illegible, DO NOT guess—state "unreadable/blurred" in evidenceLimitations.
3. IMAGE QUALITY GATE:
   - imageQualityAdequacy: set "ADEQUATE", "LOW_CLARITY" (blur, glare, distance), or "UNREADABLE" (blank, dark, off-subject, too blurry). If LOW_CLARITY or UNREADABLE, explicitly explain why in evidenceLimitations and recommend capturing a clearer exterior photo from outside safety boundaries.
4. ZERO CONFIDENCE NUMBERS: NEVER include confidence or severity percentages (no "85% certain").
5. HAZARDOUS SAFETY BOUNDARY: NEVER output instructions to dismantle batteries, open enclosures, touch energized terminals, or bypass interlocks. Flag escalationRequirement.required = true whenever scorching, thermal discoloration, swelling, fluid leakage, broken PV glass, warning LEDs, or error codes appear.`,
        input: [
          {
            type: 'image',
            mime_type: normalizedMime,
            data: cleanedB64,
          },
          {
            type: 'text',
            text: `Analyze this "${category}" image.
Linked Equipment Context: ${JSON.stringify(equipmentContext)}
Operator Note: ${(params.technicianContext || 'None').slice(0, 400)}

Return strict JSON matching the schema.`,
          },
        ],
        generation_config: { thinking_level: 'medium' },
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: {
            type: 'object',
            properties: {
              imageQualityAdequacy: { type: 'string', enum: ['ADEQUATE', 'LOW_CLARITY', 'UNREADABLE'] },
              observedVisibleFeatures: { type: 'array', items: { type: 'string' } },
              possibleAbnormalities: { type: 'array', items: { type: 'string' } },
              readableTextOrErrorCodes: { type: 'array', items: { type: 'string' } },
              evidenceLimitations: { type: 'array', items: { type: 'string' } },
              recommendedNextAssessment: { type: 'array', items: { type: 'string' } },
              escalationRequired: { type: 'boolean' },
              escalationReason: { type: 'string' },
              qualificationRequired: { type: 'string' },
            },
            required: [
              'imageQualityAdequacy',
              'observedVisibleFeatures',
              'possibleAbnormalities',
              'readableTextOrErrorCodes',
              'evidenceLimitations',
              'recommendedNextAssessment',
              'escalationRequired',
              'escalationReason',
              'qualificationRequired',
            ],
          },
        },
        store: false,
      }),
      35_000,
      'Equipment image intelligence'
    );

    const parsed = JSON.parse(interaction.output_text || '{}') as Record<string, unknown>;
    const rawSafeNext = Array.isArray(parsed.recommendedNextAssessment)
      ? parsed.recommendedNextAssessment.map((v) => String(v))
      : [];
    const filteredSafeNext = sanitizeSafeGuidanceList(rawSafeNext, 8, 280);
    if (filteredSafeNext.length === 0) {
      filteredSafeNext.push(
        'Keep outside electrical arc-flash and battery enclosure boundaries; log visual observation and assign qualified inspection.'
      );
    }

    const qualityRaw = String(parsed.imageQualityAdequacy || 'LOW_CLARITY');
    const imageQualityAdequacy: EquipmentImageAnalysisResult['imageQualityAdequacy'] =
      qualityRaw === 'ADEQUATE' || qualityRaw === 'LOW_CLARITY' || qualityRaw === 'UNREADABLE'
        ? qualityRaw
        : 'LOW_CLARITY';

    const evidenceLimitations = sanitizeSafeGuidanceList(
      [
        ...(Array.isArray(parsed.evidenceLimitations)
          ? parsed.evidenceLimitations.map((v) => String(v))
          : []),
        'Exterior visual inspection cannot verify internal electrical voltage, current, cell imbalance, or insulation resistance.',
      ],
      10,
      280
    );

    const completed: EquipmentImageAnalysisResult = {
      analysisId,
      ownerUid: params.ownerUid,
      ...(equipmentContext.equipmentId ? { equipmentId: equipmentContext.equipmentId } : {}),
      ...(equipmentContext.equipmentName ? { equipmentName: equipmentContext.equipmentName } : {}),
      imageCategory: category,
      imageReference,
      imageQualityAdequacy,
      observedVisibleFeatures: sanitizeSafeGuidanceList(
        Array.isArray(parsed.observedVisibleFeatures)
          ? parsed.observedVisibleFeatures.map((v) => String(v))
          : [],
        10,
        280
      ),
      possibleAbnormalities: sanitizeSafeGuidanceList(
        Array.isArray(parsed.possibleAbnormalities)
          ? parsed.possibleAbnormalities.map((v) => String(v))
          : [],
        10,
        280
      ),
      readableTextOrErrorCodes: sanitizeSafeGuidanceList(
        Array.isArray(parsed.readableTextOrErrorCodes)
          ? parsed.readableTextOrErrorCodes.map((v) => String(v))
          : [],
        14,
        160
      ),
      relevantEquipmentContext: equipmentContext,
      evidenceLimitations,
      recommendedNextAssessment: filteredSafeNext,
      escalationRequirement: {
        required: Boolean(parsed.escalationRequired),
        reason: String(
          parsed.escalationReason ||
            'Escalate to qualified electrical/BESS maintenance personnel before any physical inspection.'
        ).slice(0, 320),
        qualificationRequired: String(
          parsed.qualificationRequired || 'Qualified Solar PV / BESS electrical technician'
        ).slice(0, 180),
      },
      aiSynthesisStatus: 'COMPLETED',
      geminiModelUsed: GEMINI_MODELS.reasoning,
      timestamp: nowIso,
    };

    await persistAnalysis(completed);
    return completed;
  } catch (err) {
    const mapped = extractGeminiErrorMessage(err);
    const failedResult: EquipmentImageAnalysisResult = {
      analysisId,
      ownerUid: params.ownerUid,
      ...(equipmentContext.equipmentId ? { equipmentId: equipmentContext.equipmentId } : {}),
      ...(equipmentContext.equipmentName ? { equipmentName: equipmentContext.equipmentName } : {}),
      imageCategory: category,
      imageReference,
      imageQualityAdequacy: 'LOW_CLARITY',
      observedVisibleFeatures: [
        'Image binary validated successfully, but automated Gemini visual interpretation could not complete.',
      ],
      possibleAbnormalities: [],
      readableTextOrErrorCodes: [],
      relevantEquipmentContext: equipmentContext,
      evidenceLimitations: [
        `Visual AI synthesis status: ${mapped.status === 429 ? 'UNAVAILABLE (Quota Limit)' : 'FAILED'} — ${mapped.message}`,
        'Inspect original photograph directly by qualified personnel.',
      ],
      recommendedNextAssessment: [
        'Review photograph manually and retain external safety perimeter until qualified assessment is completed.',
      ],
      escalationRequirement: {
        required: true,
        reason: 'Automated image analysis unavailable; manual review required if abnormality is suspected.',
        qualificationRequired: 'Qualified site operations / electrical technician',
      },
      aiSynthesisStatus: mapped.status === 429 ? 'UNAVAILABLE' : 'FAILED',
      geminiModelUsed: GEMINI_MODELS.reasoning,
      aiErrorNotice: mapped.message.slice(0, 360),
      timestamp: nowIso,
    };
    await persistAnalysis(failedResult);
    return failedResult;
  }
}

/**
 * Deterministic structured log parser for inverter/BMS/PV event exports.
 * Operates reliably without LLM dependence to extract timestamps, equipment IDs,
 * error codes, repeated warnings, available measurements, and missing fields.
 */
export function parseStructuredErrorLog(rawLogs: string): ParsedErrorLogSummary {
  const lines = String(rawLogs || '')
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.length > 0)
    .slice(0, 250);

  const timestamps = new Set<string>();
  const equipmentIds = new Set<string>();
  const warningCategories = new Set<string>();
  const codeCounts = new Map<string, number>();
  const measurements: ParsedErrorLogSummary['availableMeasurements'] = [];
  const eventSequence: ParsedErrorLogSummary['eventSequence'] = [];

  const tsRegex = /\b(\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:\.\d+)?Z?)\b/;
  const eqIdRegex = /\b((?:INV|BESS|BMS|PV|STR|RACK|MOD|PACK)[-_]?\d{1,4})\b/gi;
  const codeRegex =
    /(?:FAULT_CODE|ERROR_CODE|ADVISORY_CODE|CODE|ERR|FAULT|ALARM|WARN)\s*[=:]\s*([A-Z0-9_-]{2,20})|\b(E-\d{2,5}|FLT[-_]\d{2,5}|ALM[-_]\d{2,5}|BMS_[A-Z0-9_]{2,20})\b/gi;
  const metricRegex =
    /\b([a-zA-Z_]{2,24})\s*[=:]\s*(-?\d+(?:\.\d+)?\s*(?:mV|V|kV|A|kW|W|C|°C|%|RPM|Hz|mΩ)?)\b/gi;

  lines.forEach((line, idx) => {
    const lineNum = idx + 1;
    const tsMatch = line.match(tsRegex);
    const ts = tsMatch ? tsMatch[1] : null;
    if (ts) timestamps.add(ts);

    for (const eqMatch of line.matchAll(eqIdRegex)) {
      equipmentIds.add(eqMatch[1].toUpperCase());
    }

    let firstCode: string | undefined;
    for (const cm of line.matchAll(codeRegex)) {
      const code = (cm[1] || cm[2] || '').toUpperCase().trim();
      if (!code || /^\d+$/.test(code) && code.length < 2) continue;
      if (!firstCode) firstCode = code;
      codeCounts.set(code, (codeCounts.get(code) || 0) + 1);
    }

    const upper = line.toUpperCase();
    let severity = 'INFO';
    if (/\b(CRIT|CRITICAL|FATAL|EMERGENCY|TRIP|SHUTDOWN)\b/.test(upper)) severity = 'CRITICAL';
    else if (/\b(ERR|ERROR|FAULT|FAIL|OVP|UVP|OTP)\b/.test(upper)) severity = 'ERROR';
    else if (/\b(WARN|WARNING|ADVISORY|DERATE|ALERT)\b/.test(upper)) severity = 'WARNING';

    if (upper.includes('TEMP') || upper.includes('THERMAL') || upper.includes('HEATSINK')) {
      warningCategories.add('THERMAL');
    }
    if (upper.includes('INSUL') || upper.includes('GROUND') || upper.includes('RISO')) {
      warningCategories.add('INSULATION_OR_GROUND');
    }
    if (upper.includes('CELL') || upper.includes('DELTA') || upper.includes('BMS')) {
      warningCategories.add('BMS_CELL_OR_PROTECTION');
    }
    if (upper.includes('VOLT') || upper.includes('OVP') || upper.includes('UVP')) {
      warningCategories.add('VOLTAGE');
    }
    if (upper.includes('CURR') || upper.includes('MPPT') || upper.includes('STRING')) {
      warningCategories.add('CURRENT_OR_STRING');
    }
    if (upper.includes('FAN') || upper.includes('AIRFLOW') || upper.includes('HVAC')) {
      warningCategories.add('COOLING_AIRFLOW');
    }

    for (const mm of line.matchAll(metricRegex)) {
      const key = mm[1];
      if (['FAULT_CODE', 'ERROR_CODE', 'ADVISORY_CODE', 'CODE'].includes(key.toUpperCase())) continue;
      if (measurements.length < 24) {
        measurements.push({
          metric: key,
          value: mm[2].trim(),
          lineNumber: lineNum,
        });
      }
    }

    if (eventSequence.length < 30) {
      eventSequence.push({
        lineNumber: lineNum,
        timestamp: ts,
        severity,
        ...(firstCode ? { code: firstCode } : {}),
        message: line.slice(0, 220),
      });
    }
  });

  const repeatedWarnings: ParsedErrorLogSummary['repeatedWarnings'] = [];
  for (const [code, count] of codeCounts.entries()) {
    if (count >= 2) {
      repeatedWarnings.push({ pattern: `Error/Fault code ${code}`, count });
    }
  }

  // Detect missing diagnostic fields
  const missingFields: string[] = [];
  if (timestamps.size === 0) missingFields.push('ISO timestamps on log events');
  if (equipmentIds.size === 0) missingFields.push('Explicit equipment / inverter / BMS identifier');
  if (codeCounts.size === 0) missingFields.push('Explicit manufacturer fault or error code');
  if (measurements.length === 0) missingFields.push('Quantitative operating measurements (voltage, current, temp)');
  missingFields.push('Manufacturer & exact firmware/hardware model verification on log header');

  return {
    totalLines: lines.length,
    timestamps: Array.from(timestamps).slice(0, 20),
    equipmentIdentifiers: Array.from(equipmentIds).slice(0, 10),
    warningCategories: Array.from(warningCategories),
    eventSequence,
    availableMeasurements: measurements,
    repeatedWarnings,
    missingFields,
  };
}

export async function analyzeErrorLog(params: {
  idToken: string;
  ownerUid: string;
  rawLogs: string;
  equipmentId?: string;
  manufacturer?: string;
  model?: string;
  includeAiSynthesis?: boolean;
}): Promise<ErrorLogAnalysisResult> {
  if (!params.rawLogs || params.rawLogs.trim().length < 8) {
    const err = new Error('Provide raw error log text (minimum 8 characters) to analyze.') as Error & {
      status: number;
      code: string;
    };
    err.status = 400;
    err.code = 'EMPTY_ERROR_LOG';
    throw err;
  }

  await hydrateOwnedKnowledgeDocuments({
    idToken: params.idToken,
    ownerUid: params.ownerUid,
  });

  let equipmentName: string | undefined;
  let manufacturer = (params.manufacturer || '').trim();
  let model = (params.model || '').trim();
  let equipmentTypeFilter: string | undefined;

  if (params.equipmentId && params.equipmentId.trim()) {
    const eqDoc = await getFirestoreDocument<Record<string, unknown>>(
      params.idToken,
      'equipment',
      params.equipmentId.trim()
    );
    if (!eqDoc) {
      const err = new Error(`Equipment '${params.equipmentId}' not found.`) as Error & {
        status: number;
        code: string;
      };
      err.status = 404;
      err.code = 'EQUIPMENT_NOT_FOUND';
      throw err;
    }
    if (String(eqDoc.ownerUid || '') !== params.ownerUid) {
      const err = new Error('Access denied: you do not own this equipment.') as Error & {
        status: number;
        code: string;
      };
      err.status = 403;
      err.code = 'FORBIDDEN';
      throw err;
    }
    equipmentName = String(eqDoc.equipmentName || eqDoc.name || 'Selected Equipment');
    equipmentTypeFilter = String(eqDoc.equipmentType || '');
    if (!manufacturer) manufacturer = String(eqDoc.manufacturer || '');
    if (!model) model = String(eqDoc.model || '');
  }

  const effectiveMfr = manufacturer || 'Unspecified OEM';
  const effectiveModel = model || 'Unspecified Model';
  const parsed = parseStructuredErrorLog(params.rawLogs);

  // Extract unique error codes
  const codeOccurrenceMap = new Map<string, number>();
  for (const ev of parsed.eventSequence) {
    if (ev.code) {
      codeOccurrenceMap.set(ev.code, (codeOccurrenceMap.get(ev.code) || 0) + 1);
    }
  }

  const ragSeed = [
    effectiveMfr !== 'Unspecified OEM' ? effectiveMfr : '',
    effectiveModel !== 'Unspecified Model' ? effectiveModel : '',
    Array.from(codeOccurrenceMap.keys()).join(' '),
    parsed.warningCategories.join(' '),
  ]
    .filter(Boolean)
    .join(' ');

  const searchRes = await ragStore.search(ragSeed || params.rawLogs.slice(0, 220), {
    ownerUid: params.ownerUid,
    equipmentTypeFilter,
    manufacturerFilter: effectiveMfr !== 'Unspecified OEM' ? effectiveMfr : undefined,
    equipmentModelFilter: effectiveModel !== 'Unspecified Model' ? effectiveModel : undefined,
    topK: 5,
  });

  const relevantTechnicalReferences: ErrorLogAnalysisResult['relevantTechnicalReferences'] =
    searchRes.results.map((r) => ({
      documentId: r.docId,
      title: r.docTitle,
      manufacturer: r.manufacturer,
      equipmentModel: r.equipmentModel,
      pageNumber: r.pageNumber,
      sectionHeading: r.section,
      sourceType: r.sourceType,
      excerpt: r.excerpt.slice(0, 320),
    }));

  // Map each error code strictly scoping definitions to matching manufacturer/model docs
  const identifiedErrorCodes: IdentifiedErrorCodeItem[] = [];
  for (const [code, occurrences] of codeOccurrenceMap.entries()) {
    const exactMatchRef = searchRes.results.find((r) => {
      const codeHit = r.excerpt.toUpperCase().includes(code.toUpperCase());
      if (!codeHit) return false;
      if (effectiveMfr !== 'Unspecified OEM') {
        const refMfrLower = r.manufacturer.toLowerCase();
        const targetLower = effectiveMfr.toLowerCase();
        // Do NOT claim another manufacturer's uploaded manual defines this OEM's code!
        if (r.sourceType === 'uploaded' && !refMfrLower.includes(targetLower) && !targetLower.includes(refMfrLower)) {
          return false;
        }
      }
      return true;
    });

    if (exactMatchRef) {
      identifiedErrorCodes.push({
        code,
        occurrences,
        manufacturerScope:
          exactMatchRef.sourceType === 'sample_demo'
            ? `SAMPLE REFERENCE ONLY (${exactMatchRef.manufacturer})`
            : `${exactMatchRef.manufacturer} (${exactMatchRef.equipmentModel})`,
        documentedMeaning: exactMatchRef.excerpt.slice(0, 280),
        sourceCitation: `${exactMatchRef.docTitle} · p.${exactMatchRef.pageNumber} · ${exactMatchRef.section}`,
        scopeWarning:
          exactMatchRef.sourceType === 'sample_demo'
            ? 'Defined only in FieldFix sample demonstration guide — confirm against the actual equipment OEM manual.'
            : 'Verify exact firmware/revision applicability in OEM service documentation.',
      });
    } else {
      identifiedErrorCodes.push({
        code,
        occurrences,
        manufacturerScope: `${effectiveMfr} / ${effectiveModel}`,
        documentedMeaning: `No verified definition found in ${effectiveMfr === 'Unspecified OEM' ? 'uploaded' : effectiveMfr} documentation.`,
        scopeWarning:
          'FieldFix AI does not assume fault codes share identical meanings across manufacturers or models.',
      });
    }
  }

  const supportingEvidence: string[] = [
    `Parsed ${parsed.totalLines} log line(s); timestamps detected: ${parsed.timestamps.length}; identifiers: ${parsed.equipmentIdentifiers.join(', ') || 'none'}.`,
    ...parsed.repeatedWarnings.map((rw) => `Repeated warning: ${rw.pattern} occurred ${rw.count} times.`),
    ...parsed.availableMeasurements
      .slice(0, 5)
      .map((m) => `Log line ${m.lineNumber} measurement: ${m.metric}=${m.value}`),
  ];

  const diagnosticLimitations: string[] = [
    'Text error logs represent discrete event snapshots and may omit preceding transient conditions or sensor calibration state.',
    ...(effectiveMfr === 'Unspecified OEM'
      ? ['Manufacturer/model not specified; cross-OEM fault code equivalence cannot be assumed.']
      : []),
  ];

  const missingInformation = [...parsed.missingFields];
  const hasHazardousCat =
    parsed.warningCategories.includes('THERMAL') ||
    parsed.warningCategories.includes('INSULATION_OR_GROUND') ||
    parsed.warningCategories.includes('BMS_CELL_OR_PROTECTION') ||
    parsed.eventSequence.some((e) => e.severity === 'CRITICAL');

  const escalationRequirement = {
    required: hasHazardousCat,
    reason: hasHazardousCat
      ? 'Log contains thermal, insulation/ground, BMS protection, or CRITICAL fault indicators. Keep clear of energized enclosures and escalate to qualified electrical/BESS personnel.'
      : 'Review log findings alongside live/validated telemetry and manufacturer manuals before dispatching maintenance.',
  };

  let possibleExplanations: string[] = [];
  let aiSynthesisStatus: ErrorLogAnalysisResult['aiSynthesisStatus'] = 'SKIPPED';
  let aiErrorNotice: string | undefined;

  if (params.includeAiSynthesis !== false && isGeminiConfigured()) {
    try {
      const interaction = await withGeminiTimeout(
        ai.interactions.create({
          model: GEMINI_MODELS.reasoning,
          system_instruction: `You are FieldFix AI's Structured Error Log Intelligence engine.
STRICT GROUNDING & OEM ISOLATION RULES:
1. Analyze ONLY the parsed log sequence, measurements, and manufacturer-scoped citations below.
2. NEVER assume a fault code from Manufacturer A means the same thing on Manufacturer B. If an error code has no OEM-matched manual definition, state that it is unverified.
3. NEVER invent missing timestamps, readings, or numerical confidence scores.
4. NEVER generate physical electrical repair or battery dismantling instructions.`,
          input: `Equipment: ${equipmentName || 'Unspecified'} | Manufacturer: ${effectiveMfr} | Model: ${effectiveModel}
Parsed Log Sequence: ${JSON.stringify(parsed.eventSequence.slice(0, 20))}
Measurements: ${JSON.stringify(parsed.availableMeasurements)}
OEM-Scoped Citations: ${JSON.stringify(identifiedErrorCodes)}
Raw Excerpt: ${params.rawLogs.slice(0, 2500)}`,
          generation_config: { thinking_level: 'low' },
          response_format: {
            type: 'text',
            mime_type: 'application/json',
            schema: {
              type: 'object',
              properties: {
                possibleExplanations: { type: 'array', items: { type: 'string' } },
                additionalMissingInfo: { type: 'array', items: { type: 'string' } },
              },
              required: ['possibleExplanations', 'additionalMissingInfo'],
            },
          },
          store: false,
        }),
        30_000,
        'Error log analysis'
      );

      const aiParsed = JSON.parse(interaction.output_text || '{}') as {
        possibleExplanations?: unknown[];
        additionalMissingInfo?: unknown[];
      };
      possibleExplanations = sanitizeSafeGuidanceList(
        Array.isArray(aiParsed.possibleExplanations)
          ? aiParsed.possibleExplanations.map((v) => String(v))
          : [],
        8,
        320
      );
      const extraMissing = sanitizeSafeGuidanceList(
        Array.isArray(aiParsed.additionalMissingInfo)
          ? aiParsed.additionalMissingInfo.map((v) => String(v))
          : [],
        5,
        240
      );
      for (const m of extraMissing) {
        if (!missingInformation.includes(m)) missingInformation.push(m);
      }
      aiSynthesisStatus = 'COMPLETED';
    } catch (err) {
      const mapped = extractGeminiErrorMessage(err);
      aiSynthesisStatus = mapped.status === 429 ? 'UNAVAILABLE' : 'FAILED';
      aiErrorNotice = mapped.message.slice(0, 360);
      diagnosticLimitations.push(
        `AI synthesis unavailable (${mapped.message}); structured deterministic parser and RAG lookup remain intact.`
      );
    }
  }

  if (possibleExplanations.length === 0) {
    if (identifiedErrorCodes.length > 0) {
      possibleExplanations.push(
        ...identifiedErrorCodes.map(
          (c) =>
            `Observed code ${c.code} (${c.occurrences}x) [${c.manufacturerScope}]: ${c.documentedMeaning.slice(0, 180)}`
        )
      );
    } else if (parsed.warningCategories.length > 0) {
      possibleExplanations.push(
        `Log events involve ${parsed.warningCategories.join(', ')} subsystem indicators; correlate with calibrated telemetry and OEM manual.`
      );
    } else {
      possibleExplanations.push(
        'Insufficient structured fault codes in log excerpt to isolate a specific subsystem anomaly.'
      );
    }
  }

  const analysisId = buildAnalysisId('log');
  const nowIso = new Date().toISOString();

  const result: ErrorLogAnalysisResult = {
    analysisId,
    ownerUid: params.ownerUid,
    ...(params.equipmentId ? { equipmentId: params.equipmentId.trim() } : {}),
    ...(equipmentName ? { equipmentName } : {}),
    manufacturer: effectiveMfr,
    model: effectiveModel,
    parsedLogSummary: parsed,
    identifiedErrorCodes,
    supportingEvidence,
    possibleExplanations,
    missingInformation: missingInformation.slice(0, 10),
    diagnosticLimitations,
    relevantTechnicalReferences: relevantTechnicalReferences.slice(0, 6),
    escalationRequirement,
    aiSynthesisStatus,
    geminiModelUsed: GEMINI_MODELS.reasoning,
    ...(aiErrorNotice ? { aiErrorNotice } : {}),
    timestamp: nowIso,
  };

  try {
    await createFirestoreDocument(
      params.idToken,
      'errorLogAnalyses',
      analysisId,
      {
        analysisId,
        ownerUid: params.ownerUid,
        ...(result.equipmentId ? { equipmentId: result.equipmentId } : {}),
        ...(result.equipmentName ? { equipmentName: result.equipmentName } : {}),
        manufacturer: result.manufacturer,
        model: result.model,
        parsedLogSummary: {
          totalLines: parsed.totalLines,
          timestampsCount: parsed.timestamps.length,
          equipmentIdentifiers: parsed.equipmentIdentifiers,
          warningCategories: parsed.warningCategories,
          repeatedWarningsCount: parsed.repeatedWarnings.length,
          measurementsCount: parsed.availableMeasurements.length,
        },
        identifiedErrorCodes: result.identifiedErrorCodes.slice(0, 12),
        supportingEvidence: result.supportingEvidence.slice(0, 12),
        possibleExplanations: result.possibleExplanations.slice(0, 10),
        missingInformation: result.missingInformation.slice(0, 10),
        diagnosticLimitations: result.diagnosticLimitations.slice(0, 10),
        relevantTechnicalReferences: result.relevantTechnicalReferences.slice(0, 5),
        escalationRequirement: result.escalationRequirement,
        aiSynthesisStatus: result.aiSynthesisStatus,
        geminiModelUsed: result.geminiModelUsed,
        ...(result.aiErrorNotice ? { aiErrorNotice: result.aiErrorNotice } : {}),
        timestamp: nowIso,
      },
      ['createdAt']
    );
  } catch (persistErr) {
    console.error(
      'Error log analysis Firestore save warning:',
      persistErr instanceof Error ? persistErr.message : String(persistErr)
    );
  }

  return result;
}

export async function listAuthorizedMultimodalHistory(params: {
  idToken: string;
  ownerUid: string;
}): Promise<{
  imageAnalyses: Array<Record<string, unknown>>;
  errorLogAnalyses: Array<Record<string, unknown>>;
}> {
  const [imageAnalyses, errorLogAnalyses] = await Promise.all([
    queryOwnedCollection<Record<string, unknown>>(
      params.idToken,
      'multimodalAnalyses',
      params.ownerUid,
      40
    ),
    queryOwnedCollection<Record<string, unknown>>(
      params.idToken,
      'errorLogAnalyses',
      params.ownerUid,
      40
    ),
  ]);

  const sortDesc = (items: Array<Record<string, unknown>>) =>
    [...items].sort(
      (a, b) =>
        (Date.parse(String(b.timestamp || b.createdAt || '')) || 0) -
        (Date.parse(String(a.timestamp || a.createdAt || '')) || 0)
    );

  return {
    imageAnalyses: sortDesc(imageAnalyses),
    errorLogAnalyses: sortDesc(errorLogAnalyses),
  };
}
