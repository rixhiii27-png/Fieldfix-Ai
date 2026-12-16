import crypto from 'crypto';
import {
  createFirestoreDocument,
  getFirestoreDocument,
  queryOwnedCollection,
} from './firestoreRest.ts';
import {
  ALLOWED_FIELDS_BY_EQUIPMENT_TYPE,
  CANONICAL_UNITS,
  normalizeStoredTelemetryRecord,
} from './telemetryValidation.ts';
import {
  mapCategoryToEquipmentType,
  mapProvenanceToDataSource,
  type Phase2DataSource,
  type Phase2EquipmentType,
} from '../validation/phase2Schemas.ts';

export const DEFAULT_STALE_THRESHOLD_SECONDS = 300; // 5 minutes
export const MIN_BASELINE_SAMPLES = 3;

export type DataQualityStatus = 'GOOD' | 'DEGRADED' | 'STALE' | 'INVALID' | 'NO_DATA';

export type MonitoringStatus =
  | 'NOMINAL'
  | 'ATTENTION'
  | 'ABNORMAL'
  | 'STALE_DATA'
  | 'INSUFFICIENT_DATA'
  | 'INSUFFICIENT_CONFIGURATION';

export type ConfigurationStatus = 'COMPLETE' | 'PARTIAL' | 'MISSING';

export interface EquipmentSpecsSnapshot {
  nominalVoltageV?: number;
  maxVoltageV?: number;
  ratedPowerKw?: number;
  maxCurrentA?: number;
  operatingTempMinC?: number;
  operatingTempMaxC?: number;
}

export interface MonitoringEquipmentContext {
  equipmentId: string;
  ownerUid: string;
  equipmentName: string;
  equipmentType: Phase2EquipmentType;
  manufacturer: string;
  model: string;
  installationLocation: string;
  operationalStatus: 'operational' | 'warning' | 'critical' | 'offline' | 'maintenance';
  dataSource: Phase2DataSource;
  specs: EquipmentSpecsSnapshot;
}

export interface ObservedConditionItem {
  metric: string;
  value: number | string;
  unit: string;
  status: 'WITHIN_SPEC' | 'APPROACHING_SPEC' | 'OUT_OF_SPEC' | 'UNCONFIGURED_SPEC' | 'STATUS_ALERT' | 'OBSERVED';
  specReference?: string;
  detail: string;
}

export interface DetectedChangeItem {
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

export interface MonitoringEvidenceReference {
  type: 'equipment' | 'telemetry' | 'spec' | 'history';
  id: string;
  timestamp?: string;
  summary: string;
}

export interface MonitoringLatestTelemetrySummary {
  telemetryId: string;
  timestamp: string;
  receivedAt: string;
  dataSource: Phase2DataSource;
  isSimulated: boolean;
  validationStatus: 'VALID' | 'VALID_WITH_WARNINGS' | 'FLAGGED';
  readings: Record<string, unknown>;
  units: Record<string, string>;
  notes?: string;
}

export interface MonitoringHistorySummary {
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
}

export interface MonitoringResult {
  monitoringId: string;
  ownerUid: string;
  equipmentId: string;
  equipmentName: string;
  equipmentType: Phase2EquipmentType;
  operationalStatus: MonitoringEquipmentContext['operationalStatus'];
  monitoringTimestamp: string;
  latestTelemetry: MonitoringLatestTelemetrySummary | null;
  dataSource: Phase2DataSource | 'NONE';
  isSimulated: boolean;
  dataQualityStatus: DataQualityStatus;
  dataQualityIssues: string[];
  observedConditions: ObservedConditionItem[];
  detectedChanges: DetectedChangeItem[];
  missingMeasurements: string[];
  monitoringStatus: MonitoringStatus;
  configurationStatus: ConfigurationStatus;
  configuredSpecs: EquipmentSpecsSnapshot;
  missingSpecifications: string[];
  historySummary: MonitoringHistorySummary;
  evidenceReferences: MonitoringEvidenceReference[];
  limitations: string[];
  createdAt?: string;
}

export interface NormalizedTelemetryItem {
  telemetryId: string;
  equipmentId: string;
  equipmentType: Phase2EquipmentType;
  timestamp: string;
  receivedAt: string;
  createdAt: string;
  dataSource: Phase2DataSource;
  isSimulated: boolean;
  readings: Record<string, unknown>;
  units: Record<string, string>;
  validationStatus: 'VALID' | 'VALID_WITH_WARNINGS' | 'FLAGGED';
  validationNotes: string[];
  notes?: string;
}

export interface MonitoringEvaluationInput {
  equipment: MonitoringEquipmentContext;
  telemetryHistory: NormalizedTelemetryItem[]; // Any order; sorted internally
  nowMs?: number;
  staleThresholdSeconds?: number;
}

const REQUIRED_SPEC_KEYS_BY_TYPE: Record<Phase2EquipmentType, Array<keyof EquipmentSpecsSnapshot>> = {
  'Solar PV': ['maxVoltageV', 'operatingTempMaxC'],
  Inverter: ['maxVoltageV', 'ratedPowerKw', 'operatingTempMaxC'],
  'LFP Battery': ['maxVoltageV', 'maxCurrentA', 'operatingTempMinC', 'operatingTempMaxC'],
  'Battery Management System': ['maxVoltageV', 'operatingTempMinC', 'operatingTempMaxC'],
};

const CORE_MEASUREMENTS_BY_TYPE: Record<Phase2EquipmentType, readonly string[]> = {
  'Solar PV': ['voltageV', 'currentA', 'powerW', 'panelTemperatureC'],
  Inverter: ['inputVoltageV', 'outputVoltageV', 'outputCurrentA', 'outputPowerW', 'temperatureC'],
  'LFP Battery': ['packVoltageV', 'packCurrentA', 'temperatureC', 'stateOfChargePercent'],
  'Battery Management System': [
    'packVoltageV',
    'packCurrentA',
    'stateOfChargePercent',
    'cellVoltageSummary',
    'temperatureSummary',
    'bmsStatus',
  ],
};

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function extractNumericMetrics(
  equipmentType: Phase2EquipmentType,
  readings: Record<string, unknown>
): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [k, v] of Object.entries(readings)) {
    if (typeof v === 'number' && Number.isFinite(v)) {
      out[k] = v;
    }
  }
  if (equipmentType === 'Battery Management System') {
    const cvs = readings.cellVoltageSummary as Record<string, unknown> | undefined;
    if (cvs && typeof cvs === 'object') {
      if (typeof cvs.deltaMv === 'number' && Number.isFinite(cvs.deltaMv)) {
        out['cellVoltageSummary.deltaMv'] = cvs.deltaMv;
      }
      if (typeof cvs.minCellV === 'number' && Number.isFinite(cvs.minCellV)) {
        out['cellVoltageSummary.minCellV'] = cvs.minCellV;
      }
      if (typeof cvs.maxCellV === 'number' && Number.isFinite(cvs.maxCellV)) {
        out['cellVoltageSummary.maxCellV'] = cvs.maxCellV;
      }
    }
    const ts = readings.temperatureSummary as Record<string, unknown> | undefined;
    if (ts && typeof ts === 'object') {
      if (typeof ts.maxC === 'number' && Number.isFinite(ts.maxC)) {
        out['temperatureSummary.maxC'] = ts.maxC;
      }
      if (typeof ts.minC === 'number' && Number.isFinite(ts.minC)) {
        out['temperatureSummary.minC'] = ts.minC;
      }
      if (typeof ts.avgC === 'number' && Number.isFinite(ts.avgC)) {
        out['temperatureSummary.avgC'] = ts.avgC;
      }
    }
  }
  return out;
}

function metricUnit(metric: string, unitsMap: Record<string, string>): string {
  if (unitsMap[metric]) return unitsMap[metric];
  if (CANONICAL_UNITS[metric]) return CANONICAL_UNITS[metric];
  if (metric.endsWith('deltaMv')) return 'mV';
  if (metric.endsWith('CellV') || metric.endsWith('VoltageV')) return 'V';
  if (metric.endsWith('C')) return 'C';
  return '';
}

function evaluateSpecConfiguration(
  equipmentType: Phase2EquipmentType,
  specs: EquipmentSpecsSnapshot
): { status: ConfigurationStatus; missingSpecs: string[]; configuredCount: number } {
  const requiredKeys = REQUIRED_SPEC_KEYS_BY_TYPE[equipmentType];
  const allSpecKeys: Array<keyof EquipmentSpecsSnapshot> = [
    'nominalVoltageV',
    'maxVoltageV',
    'ratedPowerKw',
    'maxCurrentA',
    'operatingTempMinC',
    'operatingTempMaxC',
  ];

  const configuredCount = allSpecKeys.filter((k) => typeof specs[k] === 'number' && Number.isFinite(specs[k])).length;
  const missingSpecs = requiredKeys.filter((k) => typeof specs[k] !== 'number' || !Number.isFinite(specs[k]));

  if (configuredCount === 0) {
    return { status: 'MISSING', missingSpecs, configuredCount };
  }
  if (missingSpecs.length > 0) {
    return { status: 'PARTIAL', missingSpecs, configuredCount };
  }
  return { status: 'COMPLETE', missingSpecs: [], configuredCount };
}

function isBmsAlertStatus(rawStatus: string): boolean {
  const upper = rawStatus.trim().toUpperCase();
  return (
    upper.includes('FAULT') ||
    upper.includes('ALARM') ||
    upper.includes('PROTECT') ||
    upper.includes('TRIP') ||
    upper.includes('ERROR') ||
    upper.includes('OVERTEMP') ||
    upper.includes('OVERVOLT') ||
    upper.includes('UNDERVOLT') ||
    upper.includes('OVERCURR') ||
    upper.includes('CRITICAL')
  );
}

/**
 * Pure deterministic Monitoring Agent evaluation engine.
 * Processes validated equipment records + historical Firestore telemetry to emit
 * an explainable, evidence-backed MonitoringResult without inventing missing data or OEM specs.
 */
export function evaluateMonitoringState(input: MonitoringEvaluationInput): MonitoringResult {
  const { equipment, telemetryHistory } = input;
  const nowMs = input.nowMs ?? Date.now();
  const staleThresholdSeconds = input.staleThresholdSeconds ?? DEFAULT_STALE_THRESHOLD_SECONDS;
  const monitoringTimestamp = new Date(nowMs).toISOString();
  const monitoringId = `mon_${equipment.equipmentId.slice(0, 24)}_${nowMs.toString(36)}_${crypto
    .randomBytes(2)
    .toString('hex')}`;

  const specConfig = evaluateSpecConfiguration(equipment.equipmentType, equipment.specs);
  const evidenceReferences: MonitoringEvidenceReference[] = [
    {
      type: 'equipment',
      id: equipment.equipmentId,
      summary: `${equipment.equipmentName} (${equipment.equipmentType}, ${equipment.manufacturer} ${equipment.model}, status=${equipment.operationalStatus})`,
    },
  ];

  if (specConfig.configuredCount > 0) {
    const specPairs = Object.entries(equipment.specs)
      .filter(([, v]) => typeof v === 'number' && Number.isFinite(v))
      .map(([k, v]) => `${k}=${v}`);
    evidenceReferences.push({
      type: 'spec',
      id: `${equipment.equipmentId}:specs`,
      summary: `Configured OEM specifications: ${specPairs.join(', ')}`,
    });
  }

  const limitations: string[] = [];
  const dataQualityIssues: string[] = [];
  const observedConditions: ObservedConditionItem[] = [];
  const detectedChanges: DetectedChangeItem[] = [];

  if (specConfig.status === 'MISSING') {
    limitations.push(
      `No manufacturer operating specifications are configured for ${equipment.equipmentName}. Required for ${equipment.equipmentType}: ${specConfig.missingSpecs.join(', ')}.`
    );
  } else if (specConfig.status === 'PARTIAL') {
    limitations.push(
      `Partial OEM specification coverage. Missing recommended limits: ${specConfig.missingSpecs.join(', ')}. Limits are never invented for unconfigured parameters.`
    );
  }

  // Filter out completely malformed timestamps while tracking them as data quality issues
  const invalidTimestampRecords: NormalizedTelemetryItem[] = [];
  const validTimestampRecords: Array<{ record: NormalizedTelemetryItem; tsMs: number }> = [];

  for (const rec of telemetryHistory) {
    const parsedMs = Date.parse(rec.timestamp || '');
    if (!Number.isFinite(parsedMs)) {
      invalidTimestampRecords.push(rec);
    } else if (parsedMs > nowMs + 15 * 60_000) {
      invalidTimestampRecords.push(rec);
      dataQualityIssues.push(
        `Telemetry record ${rec.telemetryId} has a future timestamp (${rec.timestamp}) exceeding 15-minute clock-skew tolerance.`
      );
    } else {
      validTimestampRecords.push({ record: rec, tsMs: parsedMs });
    }
  }

  if (invalidTimestampRecords.length > 0) {
    dataQualityIssues.push(
      `${invalidTimestampRecords.length} telemetry record(s) contained invalid or out-of-window timestamps and were excluded from trend baseline calculations.`
    );
  }

  // Chronological ascending sort
  validTimestampRecords.sort((a, b) => a.tsMs - b.tsMs);

  // Detect duplicate timestamps & large gaps (> 60 minutes) in history
  let duplicateTimestampCount = 0;
  let largeGapCount = 0;
  for (let i = 1; i < validTimestampRecords.length; i++) {
    const gapMs = validTimestampRecords[i].tsMs - validTimestampRecords[i - 1].tsMs;
    if (gapMs === 0) duplicateTimestampCount += 1;
    if (gapMs > 60 * 60_000) largeGapCount += 1;
  }
  if (duplicateTimestampCount > 0) {
    dataQualityIssues.push(
      `Detected ${duplicateTimestampCount} timestamp collision(s) across historical telemetry records.`
    );
  }
  if (largeGapCount > 0) {
    limitations.push(
      `Historical telemetry contains ${largeGapCount} recording gap(s) exceeding 60 minutes; trend rates may not reflect continuous operation.`
    );
  }

  const sourceMix = Array.from(new Set(validTimestampRecords.map((r) => r.record.dataSource)));
  if (sourceMix.length > 1) {
    limitations.push(
      `Historical window mixes multiple data sources (${sourceMix.join(', ')}). Compare simulated vs manual/ingested readings carefully.`
    );
  }

  // Case 1: No valid telemetry records at all
  if (validTimestampRecords.length === 0) {
    const qualityStatus: DataQualityStatus =
      invalidTimestampRecords.length > 0 ? 'INVALID' : 'NO_DATA';
    const expectedFields = [...CORE_MEASUREMENTS_BY_TYPE[equipment.equipmentType]];
    limitations.push(
      'No valid telemetry records exist in Firestore for this equipment. Monitoring cannot evaluate equipment operating conditions until readings are ingested.'
    );

    return {
      monitoringId,
      ownerUid: equipment.ownerUid,
      equipmentId: equipment.equipmentId,
      equipmentName: equipment.equipmentName,
      equipmentType: equipment.equipmentType,
      operationalStatus: equipment.operationalStatus,
      monitoringTimestamp,
      latestTelemetry: null,
      dataSource: 'NONE',
      isSimulated: equipment.dataSource === 'SIMULATED',
      dataQualityStatus: qualityStatus,
      dataQualityIssues:
        dataQualityIssues.length > 0
          ? dataQualityIssues
          : ['No telemetry readings stored for this equipment yet.'],
      observedConditions: [],
      detectedChanges: [],
      missingMeasurements: expectedFields,
      monitoringStatus: 'INSUFFICIENT_DATA',
      configurationStatus: specConfig.status,
      configuredSpecs: equipment.specs,
      missingSpecifications: specConfig.missingSpecs,
      historySummary: {
        totalRecordsAnalyzed: telemetryHistory.length,
        validRecordsCount: 0,
        flaggedRecordsCount: 0,
        baselineSampleCount: 0,
        hasSufficientBaseline: false,
        oldestTimestamp: null,
        newestTimestamp: null,
        ageSeconds: null,
        isStale: true,
        sourceMix: [],
      },
      evidenceReferences,
      limitations,
    };
  }

  const latestEntry = validTimestampRecords[validTimestampRecords.length - 1];
  const latest = latestEntry.record;
  const ageSeconds = Math.max(0, Math.round((nowMs - latestEntry.tsMs) / 1000));
  const isStale = ageSeconds > staleThresholdSeconds;

  evidenceReferences.push({
    type: 'telemetry',
    id: latest.telemetryId,
    timestamp: latest.timestamp,
    summary: `Latest reading (${latest.dataSource}, validation=${latest.validationStatus}, age=${ageSeconds}s)`,
  });

  // Track flagged / invalid readings across history
  const flaggedRecords = validTimestampRecords.filter(
    (r) => r.record.validationStatus === 'FLAGGED'
  );
  const latestHasEmptyReadings =
    !latest.readings || Object.keys(latest.readings).length === 0;

  if (latestHasEmptyReadings) {
    dataQualityIssues.push(
      `Latest telemetry document ${latest.telemetryId} contains no measurement fields.`
    );
  }
  if (latest.validationStatus === 'FLAGGED') {
    dataQualityIssues.push(
      `Latest telemetry ${latest.telemetryId} is marked FLAGGED${
        latest.validationNotes.length > 0 ? `: ${latest.validationNotes.join('; ')}` : '.'
      }`
    );
  } else if (latest.validationStatus === 'VALID_WITH_WARNINGS') {
    dataQualityIssues.push(
      `Latest telemetry ${latest.telemetryId} has validation warnings${
        latest.validationNotes.length > 0 ? `: ${latest.validationNotes.join('; ')}` : '.'
      }`
    );
  }
  if (isStale) {
    dataQualityIssues.push(
      `Telemetry is stale: latest reading is ${ageSeconds}s old (threshold: ${staleThresholdSeconds}s).`
    );
  }

  // Identify missing expected measurements for this equipment category (never fabricate values)
  const expectedFields = CORE_MEASUREMENTS_BY_TYPE[equipment.equipmentType];
  const missingMeasurements = expectedFields.filter(
    (field) => latest.readings[field] === undefined || latest.readings[field] === null
  );
  if (missingMeasurements.length > 0) {
    limitations.push(
      `Latest reading omits expected ${equipment.equipmentType} measurement(s): ${missingMeasurements.join(', ')}. Unmeasured parameters were not estimated.`
    );
  }

  // Evaluate observed conditions strictly against configured OEM specs (no invented thresholds)
  const latestMetrics = extractNumericMetrics(equipment.equipmentType, latest.readings);
  const specs = equipment.specs;
  let hasOutOfSpec = false;
  let hasApproachingSpec = false;
  let hasBmsStatusAlert = false;

  const evaluateMetricAgainstSpec = (
    metric: string,
    val: number,
    unit: string,
    opts: { max?: number; min?: number; nominal?: number; maxLabel?: string; minLabel?: string }
  ): ObservedConditionItem => {
    if (opts.max !== undefined && val > opts.max) {
      hasOutOfSpec = true;
      return {
        metric,
        value: val,
        unit,
        status: 'OUT_OF_SPEC',
        specReference: `${opts.maxLabel || 'max'}=${opts.max} ${unit}`,
        detail: `${metric} (${val} ${unit}) exceeds configured maximum limit (${opts.max} ${unit}).`,
      };
    }
    if (opts.min !== undefined && val < opts.min) {
      hasOutOfSpec = true;
      return {
        metric,
        value: val,
        unit,
        status: 'OUT_OF_SPEC',
        specReference: `${opts.minLabel || 'min'}=${opts.min} ${unit}`,
        detail: `${metric} (${val} ${unit}) is below configured minimum limit (${opts.min} ${unit}).`,
      };
    }
    if (opts.max !== undefined && opts.max > 0 && val >= opts.max * 0.95) {
      hasApproachingSpec = true;
      return {
        metric,
        value: val,
        unit,
        status: 'APPROACHING_SPEC',
        specReference: `${opts.maxLabel || 'max'}=${opts.max} ${unit}`,
        detail: `${metric} (${val} ${unit}) is within 5% of configured upper limit (${opts.max} ${unit}).`,
      };
    }
    if (opts.max !== undefined || opts.min !== undefined || opts.nominal !== undefined) {
      const refParts: string[] = [];
      if (opts.min !== undefined) refParts.push(`min=${opts.min}`);
      if (opts.nominal !== undefined) refParts.push(`nom=${opts.nominal}`);
      if (opts.max !== undefined) refParts.push(`max=${opts.max}`);
      return {
        metric,
        value: val,
        unit,
        status: 'WITHIN_SPEC',
        specReference: `${refParts.join(', ')} ${unit}`.trim(),
        detail: `${metric} (${val} ${unit}) is within configured equipment specification.`,
      };
    }
    return {
      metric,
      value: val,
      unit,
      status: 'UNCONFIGURED_SPEC',
      detail: `${metric} recorded at ${val} ${unit}; no OEM operating limit configured on this equipment.`,
    };
  };

  for (const [metric, val] of Object.entries(latestMetrics)) {
    const unit = metricUnit(metric, latest.units);
    if (
      metric === 'voltageV' ||
      metric === 'inputVoltageV' ||
      metric === 'outputVoltageV' ||
      metric === 'packVoltageV'
    ) {
      observedConditions.push(
        evaluateMetricAgainstSpec(metric, val, unit || 'V', {
          max: specs.maxVoltageV,
          nominal: specs.nominalVoltageV,
          maxLabel: 'maxVoltageV',
        })
      );
    } else if (metric === 'currentA' || metric === 'outputCurrentA' || metric === 'packCurrentA') {
      const absVal = Math.abs(val);
      const cond = evaluateMetricAgainstSpec(metric, absVal, unit || 'A', {
        max: specs.maxCurrentA,
        maxLabel: 'maxCurrentA',
      });
      cond.value = val;
      if (cond.status === 'OUT_OF_SPEC') {
        cond.detail = `|${metric}| (${absVal} A, raw ${val} A) exceeds configured maxCurrentA (${specs.maxCurrentA} A).`;
      }
      observedConditions.push(cond);
    } else if (metric === 'powerW' || metric === 'outputPowerW') {
      const maxW = specs.ratedPowerKw !== undefined ? round2(specs.ratedPowerKw * 1000) : undefined;
      observedConditions.push(
        evaluateMetricAgainstSpec(metric, val, unit || 'W', {
          max: maxW,
          maxLabel: 'ratedPowerW',
        })
      );
    } else if (
      metric === 'panelTemperatureC' ||
      metric === 'temperatureC' ||
      metric === 'temperatureSummary.maxC' ||
      metric === 'temperatureSummary.minC'
    ) {
      observedConditions.push(
        evaluateMetricAgainstSpec(metric, val, unit || 'C', {
          min: specs.operatingTempMinC,
          max: specs.operatingTempMaxC,
          minLabel: 'operatingTempMinC',
          maxLabel: 'operatingTempMaxC',
        })
      );
    } else {
      observedConditions.push({
        metric,
        value: val,
        unit,
        status: 'OBSERVED',
        detail: `Observed ${metric} = ${val}${unit ? ` ${unit}` : ''}.`,
      });
    }
  }

  // Evaluate explicit BMS status string if present
  if (
    equipment.equipmentType === 'Battery Management System' &&
    typeof latest.readings.bmsStatus === 'string'
  ) {
    const bmsStatusStr = latest.readings.bmsStatus.trim();
    const isAlert = isBmsAlertStatus(bmsStatusStr);
    if (isAlert) hasBmsStatusAlert = true;
    observedConditions.push({
      metric: 'bmsStatus',
      value: bmsStatusStr,
      unit: 'status',
      status: isAlert ? 'STATUS_ALERT' : 'OBSERVED',
      detail: isAlert
        ? `BMS explicitly reports protection/fault state: "${bmsStatusStr}".`
        : `BMS reports status "${bmsStatusStr}".`,
    });
  }

  // Trend & Baseline Comparison (only when >= MIN_BASELINE_SAMPLES prior readings exist)
  const priorRecords = validTimestampRecords.slice(0, -1);
  const hasSufficientBaseline = priorRecords.length >= MIN_BASELINE_SAMPLES;

  if (!hasSufficientBaseline) {
    limitations.push(
      `Historical baseline unavailable: only ${priorRecords.length} prior valid reading(s) exist (minimum ${MIN_BASELINE_SAMPLES} required for statistical baseline comparison).`
    );
  } else {
    evidenceReferences.push({
      type: 'history',
      id: `${equipment.equipmentId}:history:${priorRecords.length}`,
      timestamp: priorRecords[0].record.timestamp,
      summary: `Historical baseline across ${priorRecords.length} prior readings (${priorRecords[0].record.timestamp} to ${priorRecords[priorRecords.length - 1].record.timestamp})`,
    });

    for (const [metric, currentVal] of Object.entries(latestMetrics)) {
      const priorVals: number[] = [];
      for (const entry of priorRecords) {
        const m = extractNumericMetrics(equipment.equipmentType, entry.record.readings);
        if (typeof m[metric] === 'number') {
          priorVals.push(m[metric]);
        }
      }
      if (priorVals.length < MIN_BASELINE_SAMPLES) continue;

      const prevVal = priorVals[priorVals.length - 1];
      const mean = priorVals.reduce((acc, v) => acc + v, 0) / priorVals.length;
      const variance =
        priorVals.reduce((acc, v) => acc + (v - mean) ** 2, 0) / priorVals.length;
      const stdDev = Math.sqrt(variance);
      const delta = round2(currentVal - prevVal);
      const deltaFromMean = currentVal - mean;
      const deltaPercent =
        Math.abs(mean) >= 1 ? round2((deltaFromMean / Math.abs(mean)) * 100) : undefined;
      const zScore = stdDev >= 0.05 ? round2(deltaFromMean / stdDev) : undefined;

      const isUnusualByZ =
        zScore !== undefined &&
        Math.abs(zScore) >= 2.5 &&
        Math.abs(deltaFromMean) >= 1 &&
        (deltaPercent === undefined || Math.abs(deltaPercent) >= 5);
      const isUnusualByPct =
        stdDev < 0.05 &&
        deltaPercent !== undefined &&
        Math.abs(deltaPercent) >= 20 &&
        Math.abs(deltaFromMean) >= 2;
      const isUnusual = isUnusualByZ || isUnusualByPct;

      const direction: DetectedChangeItem['direction'] =
        Math.abs(delta) < 0.01 ? 'STABLE' : delta > 0 ? 'INCREASE' : 'DECREASE';

      detectedChanges.push({
        metric,
        previousValue: round2(prevVal),
        currentValue: round2(currentVal),
        baselineMean: round2(mean),
        baselineStdDev: round2(stdDev),
        delta,
        ...(deltaPercent !== undefined ? { deltaPercent } : {}),
        ...(zScore !== undefined ? { zScore } : {}),
        direction,
        isUnusual,
        basis: isUnusual
          ? `Deviates significantly from ${priorVals.length}-sample baseline (mean=${round2(mean)}, sd=${round2(stdDev)}${
              zScore !== undefined ? `, z=${zScore}` : ''
            }).`
          : `Compared against ${priorVals.length}-sample historical baseline (mean=${round2(mean)}, sd=${round2(stdDev)}).`,
      });
    }
  }

  // Determine overall DataQualityStatus
  let dataQualityStatus: DataQualityStatus = 'GOOD';
  if (latestHasEmptyReadings || (latest.validationStatus === 'FLAGGED' && Object.keys(latestMetrics).length === 0)) {
    dataQualityStatus = 'INVALID';
  } else if (isStale) {
    dataQualityStatus = 'STALE';
  } else if (
    dataQualityIssues.length > 0 ||
    missingMeasurements.length > 0 ||
    latest.validationStatus !== 'VALID'
  ) {
    dataQualityStatus = 'DEGRADED';
  }

  // Determine overall MonitoringStatus transparently
  const hasUnusualChange = detectedChanges.some((c) => c.isUnusual);
  let monitoringStatus: MonitoringStatus = 'NOMINAL';

  if (dataQualityStatus === 'INVALID') {
    monitoringStatus = 'INSUFFICIENT_DATA';
  } else if (hasOutOfSpec || hasBmsStatusAlert || latest.validationStatus === 'FLAGGED') {
    monitoringStatus = 'ABNORMAL';
  } else if (isStale) {
    monitoringStatus = 'STALE_DATA';
  } else if (specConfig.status === 'MISSING' && !hasUnusualChange) {
    monitoringStatus = 'INSUFFICIENT_CONFIGURATION';
  } else if (
    hasApproachingSpec ||
    hasUnusualChange ||
    equipment.operationalStatus === 'warning' ||
    equipment.operationalStatus === 'critical'
  ) {
    monitoringStatus = 'ATTENTION';
  }

  const latestSummary: MonitoringLatestTelemetrySummary = {
    telemetryId: latest.telemetryId,
    timestamp: latest.timestamp,
    receivedAt: latest.receivedAt,
    dataSource: latest.dataSource,
    isSimulated: latest.isSimulated,
    validationStatus: latest.validationStatus,
    readings: latest.readings,
    units: latest.units,
    ...(latest.notes ? { notes: latest.notes } : {}),
  };

  return {
    monitoringId,
    ownerUid: equipment.ownerUid,
    equipmentId: equipment.equipmentId,
    equipmentName: equipment.equipmentName,
    equipmentType: equipment.equipmentType,
    operationalStatus: equipment.operationalStatus,
    monitoringTimestamp,
    latestTelemetry: latestSummary,
    dataSource: latest.dataSource,
    isSimulated: latest.isSimulated,
    dataQualityStatus,
    dataQualityIssues: dataQualityIssues.slice(0, 12),
    observedConditions: observedConditions.slice(0, 12),
    detectedChanges: detectedChanges.slice(0, 12),
    missingMeasurements: missingMeasurements.slice(0, 12),
    monitoringStatus,
    configurationStatus: specConfig.status,
    configuredSpecs: equipment.specs,
    missingSpecifications: specConfig.missingSpecs,
    historySummary: {
      totalRecordsAnalyzed: telemetryHistory.length,
      validRecordsCount: validTimestampRecords.length,
      flaggedRecordsCount: flaggedRecords.length,
      baselineSampleCount: priorRecords.length,
      hasSufficientBaseline,
      oldestTimestamp: validTimestampRecords[0]?.record.timestamp || null,
      newestTimestamp: latest.timestamp,
      ageSeconds,
      isStale,
      sourceMix,
    },
    evidenceReferences: evidenceReferences.slice(0, 16),
    limitations: limitations.slice(0, 12),
  };
}

export function buildEquipmentContextFromDoc(doc: Record<string, unknown>): MonitoringEquipmentContext {
  const equipmentType =
    typeof doc.equipmentType === 'string'
      ? (doc.equipmentType as Phase2EquipmentType)
      : mapCategoryToEquipmentType(typeof doc.category === 'string' ? doc.category : undefined);
  const dataSource =
    typeof doc.dataSource === 'string'
      ? (doc.dataSource as Phase2DataSource)
      : mapProvenanceToDataSource(typeof doc.provenance === 'string' ? doc.provenance : undefined);

  const specs: EquipmentSpecsSnapshot = {};
  if (typeof doc.nominalVoltageV === 'number') specs.nominalVoltageV = doc.nominalVoltageV;
  if (typeof doc.maxVoltageV === 'number') specs.maxVoltageV = doc.maxVoltageV;
  if (typeof doc.ratedPowerKw === 'number') specs.ratedPowerKw = doc.ratedPowerKw;
  if (typeof doc.maxCurrentA === 'number') specs.maxCurrentA = doc.maxCurrentA;
  if (typeof doc.operatingTempMinC === 'number') specs.operatingTempMinC = doc.operatingTempMinC;
  if (typeof doc.operatingTempMaxC === 'number') specs.operatingTempMaxC = doc.operatingTempMaxC;

  return {
    equipmentId: String(doc.equipmentId || doc.id || ''),
    ownerUid: String(doc.ownerUid || ''),
    equipmentName: String(doc.equipmentName || doc.name || 'Unnamed Equipment'),
    equipmentType,
    manufacturer: String(doc.manufacturer || 'Unspecified OEM'),
    model: String(doc.model || 'Standard Unit'),
    installationLocation: String(doc.installationLocation || 'Site'),
    operationalStatus: (
      typeof doc.operationalStatus === 'string' ? doc.operationalStatus : 'operational'
    ) as MonitoringEquipmentContext['operationalStatus'],
    dataSource,
    specs,
  };
}

export interface MonitoringRunOutcome {
  equipment: MonitoringEquipmentContext;
  telemetryHistory: NormalizedTelemetryItem[];
  monitoringResult: MonitoringResult;
  runId: string;
}

/**
 * Full Monitoring Agent orchestration:
 * 1. Fetches authorized equipment document from Firestore.
 * 2. Fetches bounded historical telemetry for that equipment.
 * 3. Evaluates equipment conditions, data quality, staleness, and trend baselines.
 * 4. Persists discrete MonitoringResult in `/monitoringResults/{monitoringId}` and metadata in `/agentRuns/{runId}`.
 */
export async function runMonitoringAgentForEquipment(params: {
  idToken: string;
  ownerUid: string;
  equipmentId: string;
  excludeSimulated?: boolean;
  staleThresholdSeconds?: number;
  persist?: boolean;
}): Promise<MonitoringRunOutcome | null> {
  const startedAt = Date.now();
  const equipmentDoc = await getFirestoreDocument<Record<string, unknown>>(
    params.idToken,
    'equipment',
    params.equipmentId
  );
  if (!equipmentDoc) {
    return null;
  }
  if (equipmentDoc.ownerUid !== params.ownerUid) {
    const err = new Error('You do not have permission to monitor this equipment.');
    (err as Error & { status?: number; code?: string }).status = 403;
    (err as Error & { status?: number; code?: string }).code = 'FORBIDDEN';
    throw err;
  }

  const equipment = buildEquipmentContextFromDoc(equipmentDoc);

  // Bounded query strictly scoped to caller ownerUid (enforced by Firestore Security Rules)
  const rawTelemetry = await queryOwnedCollection<Record<string, unknown>>(
    params.idToken,
    'telemetry',
    params.ownerUid,
    300
  );

  const telemetryHistory: NormalizedTelemetryItem[] = rawTelemetry
    .filter((r) => r.equipmentId === equipment.equipmentId)
    .map((r) => normalizeStoredTelemetryRecord(r, equipment.equipmentType))
    .filter((r) => (params.excludeSimulated ? !r.isSimulated : true))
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

  const monitoringResult = evaluateMonitoringState({
    equipment,
    telemetryHistory,
    staleThresholdSeconds: params.staleThresholdSeconds,
  });

  const runId = `run_mon_${Date.now().toString(36)}_${crypto.randomBytes(2).toString('hex')}`;

  if (params.persist !== false) {
    // Store compact discrete MonitoringResult document (bounded lists, no unbounded arrays)
    const docPayload: Record<string, unknown> = {
      monitoringId: monitoringResult.monitoringId,
      ownerUid: params.ownerUid,
      equipmentId: monitoringResult.equipmentId,
      equipmentName: monitoringResult.equipmentName,
      equipmentType: monitoringResult.equipmentType,
      operationalStatus: monitoringResult.operationalStatus,
      monitoringTimestamp: monitoringResult.monitoringTimestamp,
      dataSource: monitoringResult.dataSource,
      isSimulated: monitoringResult.isSimulated,
      dataQualityStatus: monitoringResult.dataQualityStatus,
      dataQualityIssues: monitoringResult.dataQualityIssues.slice(0, 12),
      observedConditions: monitoringResult.observedConditions.slice(0, 12),
      detectedChanges: monitoringResult.detectedChanges.slice(0, 12),
      missingMeasurements: monitoringResult.missingMeasurements.slice(0, 12),
      monitoringStatus: monitoringResult.monitoringStatus,
      configurationStatus: monitoringResult.configurationStatus,
      missingSpecifications: monitoringResult.missingSpecifications.slice(0, 8),
      historySummary: monitoringResult.historySummary,
      evidenceReferences: monitoringResult.evidenceReferences.slice(0, 16),
      limitations: monitoringResult.limitations.slice(0, 12),
      ...(monitoringResult.latestTelemetry ? { latestTelemetry: monitoringResult.latestTelemetry } : {}),
    };

    const saved = await createFirestoreDocument<Record<string, unknown>>(
      params.idToken,
      'monitoringResults',
      monitoringResult.monitoringId,
      docPayload,
      ['createdAt']
    );
    monitoringResult.createdAt = String(saved.createdAt || monitoringResult.monitoringTimestamp);

    // Record compact agent execution metadata
    await createFirestoreDocument<Record<string, unknown>>(
      params.idToken,
      'agentRuns',
      runId,
      {
        runId,
        ownerUid: params.ownerUid,
        agentName: 'Monitoring Agent',
        equipmentId: monitoringResult.equipmentId,
        monitoringId: monitoringResult.monitoringId,
        status: 'COMPLETED',
        outcomeCode: monitoringResult.monitoringStatus,
        dataSource: monitoringResult.dataSource,
        recordsAnalyzed: monitoringResult.historySummary.totalRecordsAnalyzed,
        faultsCreated: 0,
        faultsUpdated: 0,
        usedAiInterpretation: false,
        durationMs: Math.max(1, Date.now() - startedAt),
      },
      ['createdAt']
    ).catch((metaErr) => {
      console.warn('Non-blocking agentRuns metadata write warning:', metaErr);
    });
  }

  return {
    equipment,
    telemetryHistory,
    monitoringResult,
    runId,
  };
}

export function getSupportedFieldsForMonitoring(equipmentType: Phase2EquipmentType): string[] {
  return [...ALLOWED_FIELDS_BY_EQUIPMENT_TYPE[equipmentType]];
}
