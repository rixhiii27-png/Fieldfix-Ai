import crypto from 'crypto';
import { ai, extractGeminiErrorMessage, GEMINI_MODELS, isGeminiConfigured, withGeminiTimeout } from '../gemini.ts';
import { ragStore } from '../ragStore.ts';
import {
  createFirestoreDocument,
  getFirestoreDocument,
  queryOwnedCollection,
} from './firestoreRest.ts';
import {
  buildEquipmentContextFromDoc,
  DEFAULT_STALE_THRESHOLD_SECONDS,
  type EquipmentSpecsSnapshot,
  type MonitoringEquipmentContext,
  type NormalizedTelemetryItem,
} from './monitoringAgent.ts';
import {
  normalizeStoredFaultEvent,
  type Phase4FaultEvent,
} from './faultDetectionAgent.ts';
import {
  ALLOWED_FIELDS_BY_EQUIPMENT_TYPE,
  CANONICAL_UNITS,
  normalizeStoredTelemetryRecord,
} from './telemetryValidation.ts';
import type { Phase2DataSource, Phase2EquipmentType } from '../validation/phase2Schemas.ts';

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

export interface TimeSeriesPoint {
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
  timeSeries: TimeSeriesPoint[];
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
    sourceType: 'TELEMETRY_TREND' | 'FAULT_HISTORY' | 'MAINTENANCE_HISTORY' | 'DIAGNOSTIC' | 'DOCUMENTATION';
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
  specs: EquipmentSpecsSnapshot;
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
  equipment: MonitoringEquipmentContext & { assetCode: string };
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

const METRIC_LABELS: Record<string, string> = {
  voltageV: 'PV Array Voltage',
  currentA: 'PV Array Current',
  powerW: 'PV Output Power',
  panelTemperatureC: 'Panel Temperature',
  inputVoltageV: 'DC Input Voltage',
  outputVoltageV: 'AC Output Voltage',
  outputCurrentA: 'Output Current',
  outputPowerW: 'Output Power',
  temperatureC: 'Equipment Temperature',
  packVoltageV: 'Battery Pack Voltage',
  packCurrentA: 'Pack Current',
  stateOfChargePercent: 'State of Charge (SoC)',
  'cellVoltageSummary.deltaMv': 'Cell Voltage Delta',
  'cellVoltageSummary.minCellV': 'Min Cell Voltage',
  'cellVoltageSummary.maxCellV': 'Max Cell Voltage',
  'temperatureSummary.maxC': 'Max BMS Sensor Temp',
  'temperatureSummary.avgC': 'Avg BMS Sensor Temp',
  'temperatureSummary.minC': 'Min BMS Sensor Temp',
};

const EXPECTED_METRICS_BY_TYPE: Record<Phase2EquipmentType, string[]> = {
  'Solar PV': ['voltageV', 'currentA', 'powerW', 'panelTemperatureC'],
  Inverter: ['inputVoltageV', 'outputVoltageV', 'outputCurrentA', 'outputPowerW', 'temperatureC'],
  'LFP Battery': ['packVoltageV', 'packCurrentA', 'stateOfChargePercent', 'temperatureC'],
  'Battery Management System': [
    'packVoltageV',
    'packCurrentA',
    'stateOfChargePercent',
    'cellVoltageSummary.deltaMv',
    'temperatureSummary.maxC',
  ],
};

const REQUIRED_SPECS_BY_TYPE: Record<Phase2EquipmentType, Array<keyof EquipmentSpecsSnapshot>> = {
  'Solar PV': ['maxVoltageV', 'ratedPowerKw', 'operatingTempMaxC'],
  Inverter: ['maxVoltageV', 'ratedPowerKw', 'maxCurrentA', 'operatingTempMaxC'],
  'LFP Battery': ['maxVoltageV', 'maxCurrentA', 'operatingTempMinC', 'operatingTempMaxC'],
  'Battery Management System': ['maxVoltageV', 'maxCurrentA', 'operatingTempMinC', 'operatingTempMaxC'],
};

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function round4(n: number): number {
  return Math.round(n * 10000) / 10000;
}

function makeSafeId(prefix: string, equipmentId: string): string {
  const cleanEq = equipmentId.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 36);
  const rand = crypto.randomBytes(3).toString('hex');
  return `${prefix}_${cleanEq}_${Date.now().toString(36)}_${rand}`.slice(0, 120);
}

function extractFlatNumericMetrics(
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
      if (typeof ts.avgC === 'number' && Number.isFinite(ts.avgC)) {
        out['temperatureSummary.avgC'] = ts.avgC;
      }
      if (typeof ts.minC === 'number' && Number.isFinite(ts.minC)) {
        out['temperatureSummary.minC'] = ts.minC;
      }
    }
  }
  return out;
}

function resolveMetricUnit(metric: string, unitsMap: Record<string, string>): string {
  if (unitsMap[metric]) return unitsMap[metric];
  if (CANONICAL_UNITS[metric]) return CANONICAL_UNITS[metric];
  if (metric.endsWith('deltaMv')) return 'mV';
  if (metric.endsWith('CellV') || metric.endsWith('VoltageV')) return 'V';
  if (metric.endsWith('CurrentA')) return 'A';
  if (metric.endsWith('PowerW')) return 'W';
  if (metric.endsWith('C')) return 'C';
  if (metric.includes('Percent')) return '%';
  return '';
}

function isPointAbnormalForSpec(
  metric: string,
  val: number,
  specs: EquipmentSpecsSnapshot
): boolean {
  if (
    metric === 'voltageV' ||
    metric === 'inputVoltageV' ||
    metric === 'outputVoltageV' ||
    metric === 'packVoltageV'
  ) {
    return specs.maxVoltageV !== undefined && val > specs.maxVoltageV;
  }
  if (metric === 'currentA' || metric === 'outputCurrentA' || metric === 'packCurrentA') {
    return specs.maxCurrentA !== undefined && Math.abs(val) > specs.maxCurrentA;
  }
  if (metric === 'powerW' || metric === 'outputPowerW') {
    return specs.ratedPowerKw !== undefined && val > specs.ratedPowerKw * 1000;
  }
  if (
    metric === 'panelTemperatureC' ||
    metric === 'temperatureC' ||
    metric === 'temperatureSummary.maxC'
  ) {
    if (specs.operatingTempMaxC !== undefined && val > specs.operatingTempMaxC) return true;
    if (specs.operatingTempMinC !== undefined && val < specs.operatingTempMinC) return true;
  }
  return false;
}

function checkSpecStatusForValue(
  metric: string,
  val: number,
  unit: string,
  specs: EquipmentSpecsSnapshot
): SpecComparisonItem {
  if (
    metric === 'voltageV' ||
    metric === 'inputVoltageV' ||
    metric === 'outputVoltageV' ||
    metric === 'packVoltageV'
  ) {
    if (specs.maxVoltageV !== undefined && val > specs.maxVoltageV) {
      return {
        metric,
        latestValue: val,
        unit: unit || 'V',
        status: 'OUT_OF_SPEC',
        configuredRange: `max ${specs.maxVoltageV} V`,
        detail: `${metric} (${val} V) exceeds configured maxVoltageV (${specs.maxVoltageV} V).`,
      };
    }
    if (specs.maxVoltageV !== undefined && specs.maxVoltageV > 0 && val >= specs.maxVoltageV * 0.95) {
      return {
        metric,
        latestValue: val,
        unit: unit || 'V',
        status: 'APPROACHING_SPEC',
        configuredRange: `max ${specs.maxVoltageV} V`,
        detail: `${metric} (${val} V) is within 5% of configured maxVoltageV (${specs.maxVoltageV} V).`,
      };
    }
    if (specs.maxVoltageV !== undefined || specs.nominalVoltageV !== undefined) {
      const parts = [
        specs.nominalVoltageV !== undefined ? `nom ${specs.nominalVoltageV} V` : '',
        specs.maxVoltageV !== undefined ? `max ${specs.maxVoltageV} V` : '',
      ].filter(Boolean);
      return {
        metric,
        latestValue: val,
        unit: unit || 'V',
        status: 'WITHIN_SPEC',
        configuredRange: parts.join(' / '),
        detail: `${metric} (${val} V) is within configured equipment voltage specification.`,
      };
    }
    return {
      metric,
      latestValue: val,
      unit: unit || 'V',
      status: 'UNCONFIGURED_SPEC',
      configuredRange: 'Not configured',
      detail: `No maxVoltageV/nominalVoltageV configured; recorded ${val} V without universal threshold assumptions.`,
    };
  }

  if (metric === 'currentA' || metric === 'outputCurrentA' || metric === 'packCurrentA') {
    const absVal = Math.abs(val);
    if (specs.maxCurrentA !== undefined && absVal > specs.maxCurrentA) {
      return {
        metric,
        latestValue: val,
        unit: unit || 'A',
        status: 'OUT_OF_SPEC',
        configuredRange: `max ${specs.maxCurrentA} A`,
        detail: `|${metric}| (${absVal} A) exceeds configured maxCurrentA (${specs.maxCurrentA} A).`,
      };
    }
    if (specs.maxCurrentA !== undefined && specs.maxCurrentA > 0 && absVal >= specs.maxCurrentA * 0.92) {
      return {
        metric,
        latestValue: val,
        unit: unit || 'A',
        status: 'APPROACHING_SPEC',
        configuredRange: `max ${specs.maxCurrentA} A`,
        detail: `|${metric}| (${absVal} A) is approaching configured maxCurrentA (${specs.maxCurrentA} A).`,
      };
    }
    if (specs.maxCurrentA !== undefined) {
      return {
        metric,
        latestValue: val,
        unit: unit || 'A',
        status: 'WITHIN_SPEC',
        configuredRange: `max ${specs.maxCurrentA} A`,
        detail: `${metric} (${val} A) is within configured maxCurrentA (${specs.maxCurrentA} A).`,
      };
    }
    return {
      metric,
      latestValue: val,
      unit: unit || 'A',
      status: 'UNCONFIGURED_SPEC',
      configuredRange: 'Not configured',
      detail: `No maxCurrentA configured; recorded ${val} A.`,
    };
  }

  if (metric === 'powerW' || metric === 'outputPowerW') {
    const ratedW = specs.ratedPowerKw !== undefined ? round2(specs.ratedPowerKw * 1000) : undefined;
    if (ratedW !== undefined && val > ratedW) {
      return {
        metric,
        latestValue: val,
        unit: unit || 'W',
        status: 'OUT_OF_SPEC',
        configuredRange: `rated max ${ratedW} W (${specs.ratedPowerKw} kW)`,
        detail: `${metric} (${val} W) exceeds configured ratedPowerKw (${ratedW} W).`,
      };
    }
    if (ratedW !== undefined) {
      return {
        metric,
        latestValue: val,
        unit: unit || 'W',
        status: ratedW > 0 && val >= ratedW * 0.95 ? 'APPROACHING_SPEC' : 'WITHIN_SPEC',
        configuredRange: `rated ${ratedW} W`,
        detail: `${metric} (${val} W) compared against configured rated power (${ratedW} W).`,
      };
    }
    return {
      metric,
      latestValue: val,
      unit: unit || 'W',
      status: 'UNCONFIGURED_SPEC',
      configuredRange: 'Not configured',
      detail: `No ratedPowerKw configured; recorded ${val} W.`,
    };
  }

  if (
    metric === 'panelTemperatureC' ||
    metric === 'temperatureC' ||
    metric === 'temperatureSummary.maxC' ||
    metric === 'temperatureSummary.minC'
  ) {
    if (specs.operatingTempMaxC !== undefined && val > specs.operatingTempMaxC) {
      return {
        metric,
        latestValue: val,
        unit: unit || 'C',
        status: 'OUT_OF_SPEC',
        configuredRange: `${specs.operatingTempMinC ?? '?'} to ${specs.operatingTempMaxC} C`,
        detail: `${metric} (${val} C) exceeds configured operatingTempMaxC (${specs.operatingTempMaxC} C).`,
      };
    }
    if (specs.operatingTempMinC !== undefined && val < specs.operatingTempMinC) {
      return {
        metric,
        latestValue: val,
        unit: unit || 'C',
        status: 'OUT_OF_SPEC',
        configuredRange: `${specs.operatingTempMinC} to ${specs.operatingTempMaxC ?? '?'} C`,
        detail: `${metric} (${val} C) is below configured operatingTempMinC (${specs.operatingTempMinC} C).`,
      };
    }
    if (
      specs.operatingTempMaxC !== undefined &&
      specs.operatingTempMaxC > 0 &&
      val >= specs.operatingTempMaxC - 4
    ) {
      return {
        metric,
        latestValue: val,
        unit: unit || 'C',
        status: 'APPROACHING_SPEC',
        configuredRange: `${specs.operatingTempMinC ?? '?'} to ${specs.operatingTempMaxC} C`,
        detail: `${metric} (${val} C) is within 4 C of configured operatingTempMaxC (${specs.operatingTempMaxC} C).`,
      };
    }
    if (specs.operatingTempMaxC !== undefined || specs.operatingTempMinC !== undefined) {
      return {
        metric,
        latestValue: val,
        unit: unit || 'C',
        status: 'WITHIN_SPEC',
        configuredRange: `${specs.operatingTempMinC ?? '-'} to ${specs.operatingTempMaxC ?? '-'} C`,
        detail: `${metric} (${val} C) is within configured temperature envelope.`,
      };
    }
    return {
      metric,
      latestValue: val,
      unit: unit || 'C',
      status: 'UNCONFIGURED_SPEC',
      configuredRange: 'Not configured',
      detail: `No operatingTempMinC/MaxC configured; recorded ${val} C.`,
    };
  }

  return {
    metric,
    latestValue: val,
    unit,
    status: 'UNCONFIGURED_SPEC',
    configuredRange: 'Observed operational parameter',
    detail: `Recorded ${metric} = ${val}${unit ? ` ${unit}` : ''}.`,
  };
}

function resolveWindowBounds(
  window: AnalyticsTimeWindow,
  customFrom?: string,
  customTo?: string,
  nowMs = Date.now()
): { fromMs: number; toMs: number; fromIso: string; toIso: string } {
  if (window === 'custom' && customFrom) {
    const parsedFrom = Date.parse(customFrom);
    const parsedTo = customTo ? Date.parse(customTo) : nowMs;
    if (Number.isFinite(parsedFrom) && Number.isFinite(parsedTo) && parsedFrom <= parsedTo) {
      return {
        fromMs: parsedFrom,
        toMs: parsedTo,
        fromIso: new Date(parsedFrom).toISOString(),
        toIso: new Date(parsedTo).toISOString(),
      };
    }
  }
  const durationMs =
    window === '24h'
      ? 24 * 3600_000
      : window === '30d'
        ? 30 * 24 * 3600_000
        : 7 * 24 * 3600_000;
  return {
    fromMs: nowMs - durationMs,
    toMs: nowMs,
    fromIso: new Date(nowMs - durationMs).toISOString(),
    toIso: new Date(nowMs).toISOString(),
  };
}

function computeLinearSlopePerHour(points: Array<{ tsMs: number; val: number }>): number | null {
  if (points.length < 2) return null;
  const t0 = points[0].tsMs;
  const spanHours = (points[points.length - 1].tsMs - t0) / 3_600_000;
  if (spanHours < 1 / 60) return null; // Less than 1 minute span -> avoid noisy slopes

  const xs = points.map((p) => (p.tsMs - t0) / 3_600_000);
  const ys = points.map((p) => p.val);
  const meanX = xs.reduce((a, b) => a + b, 0) / xs.length;
  const meanY = ys.reduce((a, b) => a + b, 0) / ys.length;

  let num = 0;
  let den = 0;
  for (let i = 0; i < xs.length; i++) {
    num += (xs[i] - meanX) * (ys[i] - meanY);
    den += (xs[i] - meanX) ** 2;
  }
  if (den <= 1e-9) return null;
  return round4(num / den);
}

/**
 * Pure deterministic Time-Series Analytics Engine.
 */
export function computeEquipmentTrendAnalytics(params: {
  equipment: MonitoringEquipmentContext;
  telemetryHistory: NormalizedTelemetryItem[];
  window?: AnalyticsTimeWindow;
  from?: string;
  to?: string;
  dataSourceFilter?: Phase2DataSource;
  excludeSimulated?: boolean;
  staleThresholdSeconds?: number;
  nowMs?: number;
}): TelemetryTrendAnalyticsResult {
  const nowMs = params.nowMs ?? Date.now();
  const timeWindow: AnalyticsTimeWindow = params.window || '7d';
  const staleThresholdSeconds = params.staleThresholdSeconds ?? DEFAULT_STALE_THRESHOLD_SECONDS;
  const bounds = resolveWindowBounds(timeWindow, params.from, params.to, nowMs);
  const limitations: string[] = [];
  const qualityIssues: string[] = [];

  const missingSpecifications = REQUIRED_SPECS_BY_TYPE[params.equipment.equipmentType].filter(
    (k) => typeof params.equipment.specs[k] !== 'number' || !Number.isFinite(params.equipment.specs[k])
  );
  if (missingSpecifications.length > 0) {
    limitations.push(
      `MISSING_SPECIFICATIONS: Equipment lacks configured ${missingSpecifications.join(', ')}. Analytics do not substitute universal thresholds.`
    );
  }

  let invalidTimestampCount = 0;
  const validInWindow: Array<{ record: NormalizedTelemetryItem; tsMs: number }> = [];

  for (const item of params.telemetryHistory) {
    if (params.excludeSimulated && item.isSimulated) continue;
    if (params.dataSourceFilter && item.dataSource !== params.dataSourceFilter) continue;

    const tsMs = Date.parse(item.timestamp || '');
    if (!Number.isFinite(tsMs)) {
      invalidTimestampCount += 1;
      continue;
    }
    if (tsMs >= bounds.fromMs && tsMs <= bounds.toMs + 60_000) {
      validInWindow.push({ record: item, tsMs });
    }
  }

  validInWindow.sort((a, b) => a.tsMs - b.tsMs);

  const dataSourcesPresent = Array.from(
    new Set(validInWindow.map((v) => v.record.dataSource))
  ) as Phase2DataSource[];
  const containsSimulatedData = validInWindow.some((v) => v.record.isSimulated);
  const mixedSourcesWarning =
    dataSourcesPresent.length > 1
      ? `Window combines multiple data sources (${dataSourcesPresent.join(', ')}). Interpret simulated and real/manual entries separately.`
      : null;

  if (mixedSourcesWarning) limitations.push(mixedSourcesWarning);
  if (invalidTimestampCount > 0) {
    qualityIssues.push(`${invalidTimestampCount} record(s) omitted due to invalid timestamp.`);
  }

  // Largest gap calculation
  let largestGapMinutes: number | null = null;
  for (let i = 1; i < validInWindow.length; i++) {
    const gapMin = round2((validInWindow[i].tsMs - validInWindow[i - 1].tsMs) / 60_000);
    if (largestGapMinutes === null || gapMin > largestGapMinutes) {
      largestGapMinutes = gapMin;
    }
  }
  if (largestGapMinutes !== null && largestGapMinutes > 180) {
    limitations.push(
      `Telemetry series contains a ${largestGapMinutes}-minute reporting gap; linear trend rates span intermittent readings.`
    );
  }

  const expectedMetrics = EXPECTED_METRICS_BY_TYPE[params.equipment.equipmentType];
  let totalExpectedSlots = 0;
  let totalMissingSlots = 0;
  let validCount = 0;
  let warningCount = 0;
  let flaggedCount = 0;

  const metricBuckets = new Map<string, Array<{ tsMs: number; val: number; abnormal: boolean; unit: string }>>();
  const timeSeries: TimeSeriesPoint[] = [];

  for (const { record, tsMs } of validInWindow) {
    if (record.validationStatus === 'VALID') validCount += 1;
    else if (record.validationStatus === 'VALID_WITH_WARNINGS') warningCount += 1;
    else flaggedCount += 1;

    const extracted = extractFlatNumericMetrics(params.equipment.equipmentType, record.readings);
    for (const expKey of expectedMetrics) {
      totalExpectedSlots += 1;
      if (extracted[expKey] === undefined) totalMissingSlots += 1;
    }

    for (const [metric, val] of Object.entries(extracted)) {
      const unit = resolveMetricUnit(metric, record.units);
      const abnormal =
        record.validationStatus === 'FLAGGED' ||
        isPointAbnormalForSpec(metric, val, params.equipment.specs);
      const arr = metricBuckets.get(metric) || [];
      arr.push({ tsMs, val, abnormal, unit });
      metricBuckets.set(metric, arr);
    }

    timeSeries.push({
      telemetryId: record.telemetryId,
      timestamp: new Date(tsMs).toISOString(),
      dataSource: record.dataSource,
      isSimulated: record.isSimulated,
      validationStatus: record.validationStatus,
      metrics: extracted,
      ...(typeof record.readings.bmsStatus === 'string' ? { bmsStatus: record.readings.bmsStatus } : {}),
    });
  }

  const metricStats: MetricTrendStat[] = [];
  for (const [metric, pts] of metricBuckets.entries()) {
    if (pts.length === 0) continue;
    const vals = pts.map((p) => p.val);
    const min = round2(Math.min(...vals));
    const max = round2(Math.max(...vals));
    const average = round2(vals.reduce((a, b) => a + b, 0) / vals.length);
    const earliest = round2(vals[0]);
    const latest = round2(vals[vals.length - 1]);
    const delta = round2(latest - earliest);
    const deltaPercent = Math.abs(earliest) >= 0.5 ? round2((delta / Math.abs(earliest)) * 100) : null;
    const slopePerHour = computeLinearSlopePerHour(pts.map((p) => ({ tsMs: p.tsMs, val: p.val })));
    const abnormalCount = pts.filter((p) => p.abnormal).length;

    let trendDirection: MetricTrendStat['trendDirection'] = 'INSUFFICIENT_DATA';
    if (pts.length >= 2) {
      const relThreshold = Math.max(0.5, Math.abs(average) * 0.015);
      if (Math.abs(delta) <= relThreshold) {
        trendDirection = 'STABLE';
      } else {
        trendDirection = delta > 0 ? 'RISING' : 'FALLING';
      }
    }

    metricStats.push({
      metric,
      label: METRIC_LABELS[metric] || metric,
      unit: pts[0].unit,
      sampleCount: pts.length,
      min,
      max,
      average,
      latest,
      earliest,
      delta,
      deltaPercent,
      slopePerHour,
      trendDirection,
      abnormalCount,
      repeatedAbnormal: abnormalCount >= 2,
    });
  }

  const latestEntry = validInWindow[validInWindow.length - 1] || null;
  const latestTimestamp = latestEntry ? new Date(latestEntry.tsMs).toISOString() : null;
  const ageSeconds = latestEntry ? Math.max(0, Math.round((nowMs - latestEntry.tsMs) / 1000)) : null;
  const isStale = ageSeconds === null ? true : ageSeconds > staleThresholdSeconds;

  if (validInWindow.length === 0) {
    limitations.push(
      `No telemetry records found inside the selected ${timeWindow} window (${bounds.fromIso} to ${bounds.toIso}).`
    );
  } else if (isStale) {
    qualityIssues.push(
      `Latest reading is stale (${ageSeconds}s old vs ${staleThresholdSeconds}s freshness threshold).`
    );
  }
  if (flaggedCount > 0) {
    qualityIssues.push(`${flaggedCount} reading(s) in window carried validationStatus=FLAGGED.`);
  }

  const missingMeasurementRate =
    totalExpectedSlots > 0 ? round2(totalMissingSlots / totalExpectedSlots) : 1;

  const qualityStatus: TelemetryTrendAnalyticsResult['sensorQuality']['status'] =
    validInWindow.length === 0
      ? 'NO_DATA'
      : isStale
        ? 'STALE'
        : qualityIssues.length > 0 || missingMeasurementRate > 0.15
          ? 'DEGRADED'
          : 'GOOD';

  const specComparisons: SpecComparisonItem[] = [];
  if (latestEntry) {
    const latestMetrics = extractFlatNumericMetrics(
      params.equipment.equipmentType,
      latestEntry.record.readings
    );
    for (const [metric, val] of Object.entries(latestMetrics)) {
      specComparisons.push(
        checkSpecStatusForValue(
          metric,
          val,
          resolveMetricUnit(metric, latestEntry.record.units),
          params.equipment.specs
        )
      );
    }
    if (
      params.equipment.equipmentType === 'Battery Management System' &&
      typeof latestEntry.record.readings.bmsStatus === 'string'
    ) {
      const statusText = latestEntry.record.readings.bmsStatus.trim();
      const upper = statusText.toUpperCase();
      const isAlert =
        upper.includes('FAULT') ||
        upper.includes('ALARM') ||
        upper.includes('PROTECT') ||
        upper.includes('TRIP') ||
        upper.includes('ERROR') ||
        upper.includes('CRITICAL');
      specComparisons.push({
        metric: 'bmsStatus',
        latestValue: statusText,
        unit: 'status',
        status: isAlert ? 'STATUS_ALERT' : 'WITHIN_SPEC',
        configuredRange: 'BMS operating status',
        detail: isAlert
          ? `BMS reports protection/fault status: "${statusText}".`
          : `BMS reports normal operating status: "${statusText}".`,
      });
    }
  }

  return {
    snapshotId: makeSafeId('snap', params.equipment.equipmentId),
    equipmentId: params.equipment.equipmentId,
    equipmentName: params.equipment.equipmentName,
    equipmentType: params.equipment.equipmentType,
    timeWindow,
    fromTimestamp: bounds.fromIso,
    toTimestamp: bounds.toIso,
    sampleCount: validInWindow.length,
    totalOwnedRecordsForEquipment: params.telemetryHistory.length,
    dataSourcesPresent,
    containsSimulatedData,
    mixedSourcesWarning,
    metricStats: metricStats.slice(0, 14),
    sensorQuality: {
      status: qualityStatus,
      totalInWindow: validInWindow.length,
      validCount,
      warningCount,
      flaggedCount,
      invalidTimestampCount,
      missingMeasurementRate,
      largestGapMinutes,
      staleThresholdSeconds,
      latestTimestamp,
      ageSeconds,
      isStale,
      issues: qualityIssues.slice(0, 10),
    },
    specComparisons: specComparisons.slice(0, 14),
    missingSpecifications,
    timeSeries,
    limitations: limitations.slice(0, 12),
    generatedAt: new Date(nowMs).toISOString(),
  };
}

/**
 * Pure deterministic Equipment Health Intelligence evaluator.
 */
export function computeEquipmentHealthAssessment(params: {
  equipment: MonitoringEquipmentContext;
  analytics: TelemetryTrendAnalyticsResult;
  faultEvents: Phase4FaultEvent[];
  nowMs?: number;
}): EquipmentHealthAssessmentRecord {
  const nowMs = params.nowMs ?? Date.now();
  const { equipment, analytics, faultEvents } = params;
  const activeFaults = faultEvents.filter(
    (f) => f.eventStatus !== 'RESOLVED' && f.eventStatus !== 'FALSE_POSITIVE'
  );
  const criticalFaults = activeFaults.filter((f) => f.severity === 'CRITICAL');
  const highFaults = activeFaults.filter((f) => f.severity === 'HIGH');

  const categoryCounts = new Map<string, number>();
  for (const f of faultEvents) {
    categoryCounts.set(f.faultCategory, (categoryCounts.get(f.faultCategory) || 0) + 1);
  }
  const recurringFaultCategories = Array.from(categoryCounts.entries())
    .filter(([, count]) => count >= 2)
    .map(([cat]) => cat);

  const expectedMetrics = EXPECTED_METRICS_BY_TYPE[equipment.equipmentType];
  const latestPoint = analytics.timeSeries[analytics.timeSeries.length - 1] || null;
  const observedMetrics = latestPoint
    ? expectedMetrics.filter((m) => latestPoint.metrics[m] !== undefined)
    : [];
  const missingMetrics = expectedMetrics.filter((m) => !observedMetrics.includes(m));
  const completenessRatio =
    expectedMetrics.length > 0 ? round2(observedMetrics.length / expectedMetrics.length) : 0;

  const hasOutOfSpec = analytics.specComparisons.some(
    (s) => s.status === 'OUT_OF_SPEC' || s.status === 'STATUS_ALERT'
  );
  const hasApproachingSpec = analytics.specComparisons.some((s) => s.status === 'APPROACHING_SPEC');
  const hasRepeatedAbnormal = analytics.metricStats.some((m) => m.repeatedAbnormal);

  const missingInformation: string[] = [];
  if (analytics.sampleCount === 0) {
    missingInformation.push('No valid telemetry readings in selected window.');
  }
  if (missingMetrics.length > 0) {
    missingInformation.push(`Unmeasured parameters in latest reading: ${missingMetrics.join(', ')}.`);
  }
  if (analytics.missingSpecifications.length > 0) {
    missingInformation.push(
      `Missing OEM equipment specifications: ${analytics.missingSpecifications.join(', ')}.`
    );
  }
  if (analytics.sampleCount > 0 && analytics.sampleCount < 3) {
    missingInformation.push(
      `Only ${analytics.sampleCount} historical reading(s) available; minimum 3 required for baseline trend confidence.`
    );
  }

  const limitations = [...analytics.limitations];
  if (analytics.sensorQuality.isStale && analytics.sampleCount > 0) {
    limitations.push(
      `Latest telemetry is stale (${analytics.sensorQuality.ageSeconds}s old); health assessment may not reflect current physical state.`
    );
  }

  let overallCondition: HealthOverallCondition = 'NORMAL';
  if (analytics.sampleCount === 0) {
    overallCondition = 'DATA_UNAVAILABLE';
  } else if (criticalFaults.length > 0 || equipment.operationalStatus === 'critical') {
    overallCondition = 'CRITICAL_ESCALATION';
  } else if (hasOutOfSpec || activeFaults.length > 0) {
    overallCondition = 'FAULT_DETECTED';
  } else if (
    analytics.missingSpecifications.length >= REQUIRED_SPECS_BY_TYPE[equipment.equipmentType].length &&
    !hasRepeatedAbnormal
  ) {
    overallCondition = 'INSUFFICIENT_CONFIGURATION';
  } else if (
    hasApproachingSpec ||
    hasRepeatedAbnormal ||
    analytics.sensorQuality.isStale ||
    equipment.operationalStatus === 'warning'
  ) {
    overallCondition = 'ATTENTION_REQUIRED';
  }

  // Transparent configurable Health Index — omitted cleanly when telemetry is missing
  const weightsUsed = {
    specCompliance: 45,
    activeFaults: 30,
    trendStability: 15,
    dataCompleteness: 10,
  };

  let healthIndex: TransparentHealthIndex;
  if (analytics.sampleCount === 0) {
    healthIndex = {
      available: false,
      score: null,
      maxScore: 100,
      label: 'Insufficient Inputs',
      formulaDescription:
        'Weighted sum of Spec Compliance (45%), Active Fault Impact (30%), Trend Stability (15%), and Data Completeness (10%), minus staleness penalty. Omitted when no telemetry is stored.',
      weightsUsed,
      completenessPenalty: 0,
      componentBreakdown: {
        specComplianceScore: 0,
        faultPenaltyScore: 0,
        trendStabilityScore: 0,
        dataCompletenessScore: 0,
      },
      disclaimer:
        'Health index withheld: zero valid telemetry records exist in the selected window.',
    };
  } else {
    const outOfSpecCount = analytics.specComparisons.filter(
      (s) => s.status === 'OUT_OF_SPEC' || s.status === 'STATUS_ALERT'
    ).length;
    const approachingCount = analytics.specComparisons.filter(
      (s) => s.status === 'APPROACHING_SPEC'
    ).length;
    const specComplianceScore = Math.max(
      0,
      weightsUsed.specCompliance - outOfSpecCount * 20 - approachingCount * 8
    );

    const faultDeduction =
      criticalFaults.length * 25 +
      highFaults.length * 14 +
      Math.max(0, activeFaults.length - criticalFaults.length - highFaults.length) * 8;
    const faultPenaltyScore = Math.max(0, weightsUsed.activeFaults - faultDeduction);

    const unstableMetricCount = analytics.metricStats.filter((m) => m.repeatedAbnormal).length;
    const trendStabilityScore = Math.max(0, weightsUsed.trendStability - unstableMetricCount * 6);

    const dataCompletenessScore = Math.round(weightsUsed.dataCompleteness * completenessRatio);
    const completenessPenalty = analytics.sensorQuality.isStale ? 10 : 0;

    const rawTotal =
      specComplianceScore + faultPenaltyScore + trendStabilityScore + dataCompletenessScore - completenessPenalty;
    const score = Math.max(0, Math.min(100, Math.round(rawTotal)));

    const label =
      score >= 85
        ? 'Healthy Within Recorded Inputs'
        : score >= 65
          ? 'Monitor / Review Recommended'
          : score >= 40
            ? 'Degraded — Inspection Needed'
            : 'Critical Attention Required';

    healthIndex = {
      available: true,
      score,
      maxScore: 100,
      label,
      formulaDescription:
        '45 pts Spec Compliance (-20/out-of-spec, -8/approaching) + 30 pts Fault State (-25/critical, -14/high, -8/other) + 15 pts Trend Stability (-6/repeated abnormal) + 10 pts Telemetry Completeness - 10 pts if stale.',
      weightsUsed,
      completenessPenalty,
      componentBreakdown: {
        specComplianceScore,
        faultPenaltyScore,
        trendStabilityScore,
        dataCompletenessScore,
      },
      disclaimer:
        'Transparent operational index reflecting observed inputs only — NOT a failure probability, RUL, or manufacturer reliability guarantee.',
    };
  }

  const maintenanceReviewRequired =
    overallCondition === 'CRITICAL_ESCALATION' ||
    overallCondition === 'FAULT_DETECTED' ||
    overallCondition === 'ATTENTION_REQUIRED' ||
    recurringFaultCategories.length > 0;

  let recommendedReviewReason = 'Operating within available telemetry and configured specifications.';
  if (overallCondition === 'DATA_UNAVAILABLE') {
    recommendedReviewReason =
      'Ingest valid telemetry readings before assessing equipment condition or maintenance readiness.';
  } else if (overallCondition === 'CRITICAL_ESCALATION') {
    recommendedReviewReason =
      'Critical active fault or operational status requires immediate specialist perimeter review and human work-order escalation.';
  } else if (overallCondition === 'FAULT_DETECTED') {
    recommendedReviewReason =
      'Active fault events or out-of-spec readings observed; qualified technician inspection and diagnostic review advised.';
  } else if (overallCondition === 'ATTENTION_REQUIRED') {
    recommendedReviewReason = analytics.sensorQuality.isStale
      ? 'Telemetry feed is stale; restore/verify sensor reporting and confirm latest physical status.'
      : 'Approaching OEM limits or repeated abnormal measurements warrant preventive technician review.';
  } else if (overallCondition === 'INSUFFICIENT_CONFIGURATION') {
    recommendedReviewReason =
      'Configure manufacturer operating limits (voltage, current, power, temperature) so health monitoring can evaluate spec compliance.';
  }

  const latestSource: Phase2DataSource | 'NONE' =
    latestPoint?.dataSource || (analytics.dataSourcesPresent[0] ?? 'NONE');

  return {
    assessmentId: makeSafeId('health', equipment.equipmentId),
    ownerUid: equipment.ownerUid,
    equipmentId: equipment.equipmentId,
    equipmentName: equipment.equipmentName,
    equipmentType: equipment.equipmentType,
    manufacturer: equipment.manufacturer,
    model: equipment.model,
    overallCondition,
    healthIndex,
    dataCompleteness: {
      expectedMetricsCount: expectedMetrics.length,
      observedMetricsCount: observedMetrics.length,
      completenessRatio,
      missingMetrics,
      sampleCount: analytics.sampleCount,
      hasHistoricalBaseline: analytics.sampleCount >= 3,
    },
    telemetryFreshness: {
      latestTimestamp: analytics.sensorQuality.latestTimestamp,
      ageSeconds: analytics.sensorQuality.ageSeconds,
      isStale: analytics.sensorQuality.isStale,
      staleThresholdSeconds: analytics.sensorQuality.staleThresholdSeconds,
      freshnessStatus:
        analytics.sampleCount === 0
          ? 'NO_DATA'
          : analytics.sensorQuality.isStale
            ? 'STALE'
            : 'FRESH',
    },
    dataSourceSummary: {
      latestSource,
      containsSimulatedData: analytics.containsSimulatedData,
      sourcesPresent: analytics.dataSourcesPresent,
      provenanceNotice: analytics.containsSimulatedData
        ? 'Contains SIMULATED telemetry. Do not treat simulated readings as live field hardware proof.'
        : analytics.sampleCount === 0
          ? 'No telemetry records available.'
          : `Derived exclusively from ${analytics.dataSourcesPresent.join(', ')} records.`,
    },
    supportingMeasurements: analytics.specComparisons.slice(0, 12).map((s) => ({
      metric: s.metric,
      value: s.latestValue,
      unit: s.unit,
      status: s.status,
      specReference: s.configuredRange,
    })),
    historicalTrends: analytics.metricStats.slice(0, 12).map((m) => ({
      metric: m.metric,
      unit: m.unit,
      trendDirection: m.trendDirection,
      delta: m.delta,
      slopePerHour: m.slopePerHour,
      sampleCount: m.sampleCount,
      abnormalCount: m.abnormalCount,
    })),
    recentFaultSummary: {
      totalFaults: faultEvents.length,
      activeFaults: activeFaults.length,
      criticalFaults: criticalFaults.length,
      highFaults: highFaults.length,
      recurringFaultCategories,
      latestFaultAt: faultEvents[0]?.lastObservedAt || faultEvents[0]?.detectedAt || null,
    },
    missingInformation: missingInformation.slice(0, 12),
    limitations: limitations.slice(0, 12),
    maintenanceReviewRequired,
    recommendedReviewReason,
    assessedAt: new Date(nowMs).toISOString(),
  };
}

/**
 * Pure deterministic Predictive Maintenance Intelligence evaluator.
 * Strictly avoids fabricating RUL, failure dates, or fake confidence probabilities.
 */
export function computePredictiveInsight(params: {
  equipment: MonitoringEquipmentContext;
  analytics: TelemetryTrendAnalyticsResult;
  healthAssessment: EquipmentHealthAssessmentRecord;
  faultEvents: Phase4FaultEvent[];
  maintenanceHistory: Array<{
    historyId: string;
    workOrderId: string;
    maintenanceType: string;
    workSummary: string;
    completedAt: string;
  }>;
  diagnosticCount: number;
  nowMs?: number;
}): PredictiveInsightRecord {
  const nowMs = params.nowMs ?? Date.now();
  const { equipment, analytics, healthAssessment, faultEvents, maintenanceHistory } = params;

  const activeFaults = faultEvents.filter(
    (f) => f.eventStatus !== 'RESOLVED' && f.eventStatus !== 'FALSE_POSITIVE'
  );
  const maxObsCount = faultEvents.reduce((max, f) => Math.max(max, Number(f.observationCount || 1)), 0);
  const hasRecurringFaults =
    healthAssessment.recentFaultSummary.recurringFaultCategories.length > 0 || maxObsCount >= 3;

  const thermalStat = analytics.metricStats.find((m) =>
    ['temperatureC', 'panelTemperatureC', 'temperatureSummary.maxC'].includes(m.metric)
  );
  const deltaMvStat = analytics.metricStats.find((m) => m.metric === 'cellVoltageSummary.deltaMv');
  const powerStat = analytics.metricStats.find((m) => m.metric === 'powerW' || m.metric === 'outputPowerW');

  const adverseTrendSignals: string[] = [];
  if (
    thermalStat &&
    thermalStat.sampleCount >= 3 &&
    thermalStat.delta >= 4 &&
    thermalStat.trendDirection === 'RISING'
  ) {
    adverseTrendSignals.push(
      `${thermalStat.label} increased by +${thermalStat.delta} ${thermalStat.unit} across ${thermalStat.sampleCount} readings (latest ${thermalStat.latest} ${thermalStat.unit}).`
    );
  }
  if (deltaMvStat && deltaMvStat.sampleCount >= 3 && (deltaMvStat.latest >= 45 || deltaMvStat.delta >= 15)) {
    adverseTrendSignals.push(
      `BMS cell voltage delta reached ${deltaMvStat.latest} mV (delta ${deltaMvStat.delta >= 0 ? '+' : ''}${deltaMvStat.delta} mV across window).`
    );
  }
  if (powerStat && powerStat.sampleCount >= 3 && powerStat.deltaPercent !== null && powerStat.deltaPercent <= -20) {
    adverseTrendSignals.push(
      `${powerStat.label} declined ${powerStat.deltaPercent}% from ${powerStat.earliest} W to ${powerStat.latest} W across the selected window.`
    );
  }
  for (const stat of analytics.metricStats) {
    if (stat.repeatedAbnormal) {
      adverseTrendSignals.push(
        `${stat.label} recorded ${stat.abnormalCount} abnormal/out-of-spec observations in window.`
      );
    }
  }

  const outOfSpecItems = analytics.specComparisons.filter(
    (s) => s.status === 'OUT_OF_SPEC' || s.status === 'STATUS_ALERT'
  );
  const approachingItems = analytics.specComparisons.filter((s) => s.status === 'APPROACHING_SPEC');

  let outcome: PredictiveInsightOutcome = 'CONDITION_STABLE';
  const reasoning: string[] = [];

  if (analytics.sampleCount === 0 || (analytics.sampleCount < 3 && activeFaults.length === 0 && !hasRecurringFaults)) {
    outcome = 'INSUFFICIENT_DATA';
    reasoning.push(
      analytics.sampleCount === 0
        ? 'Zero valid telemetry readings exist in the selected analysis window.'
        : `Only ${analytics.sampleCount} telemetry point(s) available; at least 3 chronological readings are required to evaluate deterioration trends reliably.`
    );
  } else if (hasRecurringFaults) {
    outcome = 'RECURRING_FAULT_PATTERN';
    reasoning.push(
      `Observed recurring fault pattern (${faultEvents.length} recorded fault event(s); max observation count=${maxObsCount}; recurring categories: ${healthAssessment.recentFaultSummary.recurringFaultCategories.join(', ') || faultEvents[0]?.faultCategory || 'repeated fault'}).`
    );
  } else if (
    healthAssessment.overallCondition === 'CRITICAL_ESCALATION' ||
    outOfSpecItems.length > 0 ||
    activeFaults.some((f) => f.severity === 'CRITICAL' || f.severity === 'HIGH')
  ) {
    outcome = 'MAINTENANCE_ASSESSMENT_RECOMMENDED';
    reasoning.push(
      `Active fault or OEM specification exceedance detected (${outOfSpecItems.map((o) => o.metric).join(', ') || activeFaults[0]?.faultCategory || 'critical alert'}). Immediate qualified human maintenance assessment recommended.`
    );
  } else if (adverseTrendSignals.length > 0 || approachingItems.length > 0 || activeFaults.length > 0) {
    outcome = 'TREND_REQUIRES_REVIEW';
    for (const sig of adverseTrendSignals) reasoning.push(sig);
    for (const app of approachingItems) reasoning.push(app.detail);
    if (activeFaults.length > 0 && adverseTrendSignals.length === 0) {
      reasoning.push(`${activeFaults.length} open/investigating fault event(s) require engineering follow-up.`);
    }
  } else {
    outcome = 'CONDITION_STABLE';
    reasoning.push(
      `Analyzed ${analytics.sampleCount} reading(s) across ${analytics.metricStats.length} metric(s) with no recurring faults, out-of-spec exceedances, or adverse drift.`
    );
  }

  const supportingEvidence: PredictiveInsightRecord['supportingEvidence'] = [];
  for (const stat of analytics.metricStats.slice(0, 4)) {
    supportingEvidence.push({
      sourceType: 'TELEMETRY_TREND',
      referenceId: analytics.snapshotId,
      summary: `${stat.label}: min=${stat.min}, avg=${stat.average}, max=${stat.max} ${stat.unit} (trend=${stat.trendDirection}, delta=${stat.delta >= 0 ? '+' : ''}${stat.delta})`,
      timestamp: analytics.generatedAt,
    });
  }
  for (const f of faultEvents.slice(0, 3)) {
    supportingEvidence.push({
      sourceType: 'FAULT_HISTORY',
      referenceId: f.faultId,
      summary: `${f.faultCategory} [${f.severity}/${f.eventStatus}] (${f.observationCount}x): ${f.observation.slice(0, 140)}`,
      timestamp: f.lastObservedAt || f.detectedAt,
    });
  }
  for (const h of maintenanceHistory.slice(0, 2)) {
    supportingEvidence.push({
      sourceType: 'MAINTENANCE_HISTORY',
      referenceId: h.historyId,
      summary: `${h.maintenanceType}: ${h.workSummary.slice(0, 140)}`,
      timestamp: h.completedAt,
    });
  }

  const uncertaintyWarnings: string[] = [
    'Predictive assessment reflects observed historical patterns only and cannot predict exact component failure dates or Remaining Useful Life (RUL).',
  ];
  if (analytics.containsSimulatedData) {
    uncertaintyWarnings.push(
      'Input dataset includes SIMULATED telemetry; insights must not be treated as physical hardware diagnostics.'
    );
  }
  if (analytics.sensorQuality.isStale && analytics.sampleCount > 0) {
    uncertaintyWarnings.push(
      `Latest telemetry is ${analytics.sensorQuality.ageSeconds}s old; current physical state may differ.`
    );
  }
  if (params.diagnosticCount === 0 && faultEvents.length > 0) {
    uncertaintyWarnings.push('Fault events exist without a linked Diagnostic Agent report.');
  }

  const maintenanceActionNeeded =
    outcome === 'RECURRING_FAULT_PATTERN' ||
    outcome === 'MAINTENANCE_ASSESSMENT_RECOMMENDED' ||
    outcome === 'TREND_REQUIRES_REVIEW';

  const safetyEscalationRequired =
    healthAssessment.overallCondition === 'CRITICAL_ESCALATION' ||
    activeFaults.some((f) => f.severity === 'CRITICAL');

  let summary = '';
  if (outcome === 'INSUFFICIENT_DATA') {
    summary = `Insufficient historical telemetry for ${equipment.equipmentName} to establish a reliable predictive trend (${analytics.sampleCount} reading(s) in window).`;
  } else if (outcome === 'RECURRING_FAULT_PATTERN') {
    summary = `Recurring fault pattern observed on ${equipment.equipmentName}; engineering review of root-cause diagnostics and prior maintenance interventions is recommended.`;
  } else if (outcome === 'MAINTENANCE_ASSESSMENT_RECOMMENDED') {
    summary = `Maintenance assessment recommended for ${equipment.equipmentName} due to active specification exceedances or elevated fault conditions.`;
  } else if (outcome === 'TREND_REQUIRES_REVIEW') {
    summary = `Observed parameter drift or approaching specification margins on ${equipment.equipmentName} warrant preventive engineering review.`;
  } else {
    summary = `Operating telemetry for ${equipment.equipmentName} appears stable across ${analytics.sampleCount} validated sample(s) with no active fault escalation.`;
  }

  return {
    insightId: makeSafeId('pred', equipment.equipmentId),
    ownerUid: equipment.ownerUid,
    equipmentId: equipment.equipmentId,
    equipmentName: equipment.equipmentName,
    equipmentType: equipment.equipmentType,
    outcome,
    summary,
    reasoning: reasoning.slice(0, 10),
    supportingEvidence: supportingEvidence.slice(0, 12),
    limitations: healthAssessment.limitations.slice(0, 12),
    uncertaintyWarnings: uncertaintyWarnings.slice(0, 10),
    missingData: healthAssessment.missingInformation.slice(0, 10),
    dataSourceSummary: {
      sourcesPresent: analytics.dataSourcesPresent,
      containsSimulatedData: analytics.containsSimulatedData,
      sampleCount: analytics.sampleCount,
    },
    maintenanceActionNeeded,
    safetyEscalationRequired,
    aiExplanationStatus: 'SKIPPED',
    generatedAt: new Date(nowMs).toISOString(),
  };
}

function mapTypeToArchitecture(equipmentType: Phase2EquipmentType): DigitalTwinArchitecture {
  if (equipmentType === 'Solar PV') return 'solar_pv';
  if (equipmentType === 'Inverter') return 'inverter';
  if (equipmentType === 'LFP Battery') return 'lfp_battery';
  return 'bms';
}

function buildTwinComponentsForEquipment(params: {
  equipment: MonitoringEquipmentContext & { assetCode: string };
  latestTelemetry: NormalizedTelemetryItem | null;
  activeFaults: Phase4FaultEvent[];
  specComparisons: SpecComparisonItem[];
  isStale: boolean;
}): DigitalTwinComponentState[] {
  const { equipment, latestTelemetry, activeFaults, specComparisons, isStale } = params;
  const specMap = new Map(specComparisons.map((s) => [s.metric, s]));
  const readings = latestTelemetry ? extractFlatNumericMetrics(equipment.equipmentType, latestTelemetry.readings) : {};
  const noData = !latestTelemetry;

  const statusForMetric = (
    metricKey: string,
    faultKeywords: string[]
  ): DigitalTwinComponentState['status'] => {
    if (noData) return 'unavailable';
    const matchingFault = activeFaults.find((f) =>
      faultKeywords.some((kw) => f.faultCategory.toUpperCase().includes(kw))
    );
    if (matchingFault) {
      return matchingFault.severity === 'CRITICAL' ? 'critical' : 'warning';
    }
    const spec = specMap.get(metricKey);
    if (spec?.status === 'OUT_OF_SPEC' || spec?.status === 'STATUS_ALERT') return 'critical';
    if (spec?.status === 'APPROACHING_SPEC' || isStale) return 'warning';
    return 'nominal';
  };

  const labelForStatus = (st: DigitalTwinComponentState['status']): string => {
    if (st === 'critical') return 'Fault / Escalation';
    if (st === 'warning') return 'Attention Required';
    if (st === 'unavailable') return 'Data Unavailable';
    return 'Normal';
  };

  const fmt = (val: number | undefined, unit: string) =>
    val !== undefined ? `${val.toFixed(1)} ${unit}` : 'No reading';

  if (equipment.equipmentType === 'Solar PV') {
    const vStatus = statusForMetric('voltageV', ['VOLTAGE', 'STRING']);
    const tStatus = statusForMetric('panelTemperatureC', ['THERMAL', 'TEMP']);
    const pStatus = statusForMetric('powerW', ['POWER', 'DROP', 'YIELD']);
    return [
      {
        id: 'pv_string_a',
        name: 'PV String Array & Glass Surface',
        code: `${equipment.assetCode}-ARR`,
        subsystem: 'Solar PV Collector',
        status: pStatus,
        statusLabel: labelForStatus(pStatus),
        readingLabel: noData
          ? 'No telemetry'
          : `${fmt(readings.powerW, 'W')} · ${fmt(readings.currentA, 'A')}`,
        specRangeLabel: equipment.specs.ratedPowerKw ? `Rated ${equipment.specs.ratedPowerKw} kW` : 'Spec unconfigured',
      },
      {
        id: 'pv_string_b',
        name: 'DC String Combiner & Bus',
        code: `${equipment.assetCode}-DC`,
        subsystem: 'DC Collection',
        status: vStatus,
        statusLabel: labelForStatus(vStatus),
        readingLabel: noData ? 'No telemetry' : `${fmt(readings.voltageV, 'V')}`,
        specRangeLabel: equipment.specs.maxVoltageV ? `Max ${equipment.specs.maxVoltageV} V` : 'Spec unconfigured',
      },
      {
        id: 'dc_combiner',
        name: 'Panel Thermal Envelope',
        code: `${equipment.assetCode}-THM`,
        subsystem: 'Thermal Sensor',
        status: tStatus,
        statusLabel: labelForStatus(tStatus),
        readingLabel: noData ? 'No telemetry' : `${fmt(readings.panelTemperatureC, 'C')}`,
        specRangeLabel: equipment.specs.operatingTempMaxC
          ? `Max ${equipment.specs.operatingTempMaxC} C`
          : 'Spec unconfigured',
      },
    ];
  }

  if (equipment.equipmentType === 'Inverter') {
    const dcStatus = statusForMetric('inputVoltageV', ['INPUT', 'VOLTAGE']);
    const igbtStatus = statusForMetric('temperatureC', ['THERMAL', 'OVERTEMP', 'IGBT']);
    const acStatus = statusForMetric('outputPowerW', ['POWER', 'CURRENT', 'OUTPUT']);
    return [
      {
        id: 'inv_dc_stage',
        name: 'DC Input & MPPT Bus',
        code: `${equipment.assetCode}-DCIN`,
        subsystem: 'DC Input Stage',
        status: dcStatus,
        statusLabel: labelForStatus(dcStatus),
        readingLabel: noData ? 'No telemetry' : `${fmt(readings.inputVoltageV, 'V DC')}`,
        specRangeLabel: equipment.specs.maxVoltageV ? `Max ${equipment.specs.maxVoltageV} V` : 'Spec unconfigured',
      },
      {
        id: 'inv_igbt',
        name: 'IGBT Power Conversion & Heatsink',
        code: `${equipment.assetCode}-IGBT`,
        subsystem: 'Power Electronics',
        status: igbtStatus,
        statusLabel: labelForStatus(igbtStatus),
        readingLabel: noData ? 'No telemetry' : `${fmt(readings.temperatureC, 'C')}`,
        specRangeLabel: equipment.specs.operatingTempMaxC
          ? `Max ${equipment.specs.operatingTempMaxC} C`
          : 'Spec unconfigured',
      },
      {
        id: 'inv_ac_out',
        name: 'AC Grid Output & Breaker',
        code: `${equipment.assetCode}-AC`,
        subsystem: 'AC Interconnection',
        status: acStatus,
        statusLabel: labelForStatus(acStatus),
        readingLabel: noData
          ? 'No telemetry'
          : `${fmt(readings.outputPowerW, 'W')} · ${fmt(readings.outputVoltageV, 'V')}`,
        specRangeLabel: equipment.specs.ratedPowerKw ? `Rated ${equipment.specs.ratedPowerKw} kW` : 'Spec unconfigured',
      },
    ];
  }

  if (equipment.equipmentType === 'LFP Battery') {
    const vStatus = statusForMetric('packVoltageV', ['VOLTAGE', 'SOC']);
    const tStatus = statusForMetric('temperatureC', ['THERMAL', 'TEMP']);
    const cStatus = statusForMetric('packCurrentA', ['CURRENT', 'OVERCURRENT']);
    return [
      {
        id: 'lfp_pack_stack',
        name: 'LFP Cell Module Stack',
        code: `${equipment.assetCode}-STACK`,
        subsystem: 'Energy Storage Stack',
        status: vStatus,
        statusLabel: labelForStatus(vStatus),
        readingLabel: noData
          ? 'No telemetry'
          : `${fmt(readings.packVoltageV, 'V')} · ${fmt(readings.stateOfChargePercent, '% SoC')}`,
        specRangeLabel: equipment.specs.maxVoltageV ? `Max ${equipment.specs.maxVoltageV} V` : 'Spec unconfigured',
      },
      {
        id: 'lfp_thermal_plate',
        name: 'Pack Thermal Interface',
        code: `${equipment.assetCode}-THM`,
        subsystem: 'Thermal Management',
        status: tStatus,
        statusLabel: labelForStatus(tStatus),
        readingLabel: noData ? 'No telemetry' : `${fmt(readings.temperatureC, 'C')}`,
        specRangeLabel: equipment.specs.operatingTempMaxC
          ? `${equipment.specs.operatingTempMinC ?? '-'} to ${equipment.specs.operatingTempMaxC} C`
          : 'Spec unconfigured',
      },
      {
        id: 'lfp_hv_terminal',
        name: 'Pack Charge/Discharge Bus',
        code: `${equipment.assetCode}-BUS`,
        subsystem: 'DC Power Terminal',
        status: cStatus,
        statusLabel: labelForStatus(cStatus),
        readingLabel: noData ? 'No telemetry' : `${fmt(readings.packCurrentA, 'A')}`,
        specRangeLabel: equipment.specs.maxCurrentA ? `Max ${equipment.specs.maxCurrentA} A` : 'Spec unconfigured',
      },
    ];
  }

  // Battery Management System (BMS)
  const cellStatus = statusForMetric('cellVoltageSummary.deltaMv', ['CELL', 'IMBALANCE', 'BMS']);
  const thmStatus = statusForMetric('temperatureSummary.maxC', ['THERMAL', 'TEMP', 'CORRELATION']);
  const busStatus = statusForMetric('packVoltageV', ['VOLTAGE', 'CURRENT', 'PROTECTION', 'BMS']);
  const bmsRawStatus =
    latestTelemetry && typeof latestTelemetry.readings.bmsStatus === 'string'
      ? latestTelemetry.readings.bmsStatus
      : 'Unreported';

  return [
    {
      id: 'bms_master',
      name: 'BMS Master Controller & Protection Relay',
      code: `${equipment.assetCode}-CTRL`,
      subsystem: 'Protection & Telemetry',
      status: busStatus,
      statusLabel: labelForStatus(busStatus),
      readingLabel: noData
        ? 'No telemetry'
        : `${bmsRawStatus} · ${fmt(readings.packVoltageV, 'V')}`,
      specRangeLabel: equipment.specs.maxVoltageV ? `Max ${equipment.specs.maxVoltageV} V` : 'Spec unconfigured',
    },
    {
      id: 'bms_rack_3',
      name: 'Cell Balancing & Delta-V Monitor',
      code: `${equipment.assetCode}-CELL`,
      subsystem: 'Cell Voltage Supervision',
      status: cellStatus,
      statusLabel: labelForStatus(cellStatus),
      readingLabel: noData
        ? 'No telemetry'
        : `Delta ${fmt(readings['cellVoltageSummary.deltaMv'], 'mV')} · ${fmt(readings.stateOfChargePercent, '%')}`,
      specRangeLabel: 'Monitors cell divergence',
    },
    {
      id: 'bms_hvac',
      name: 'Cabinet Thermal Array & Cooling Unit',
      code: `${equipment.assetCode}-HVAC`,
      subsystem: 'Thermal Supervision',
      status: thmStatus,
      statusLabel: labelForStatus(thmStatus),
      readingLabel: noData ? 'No telemetry' : `Max ${fmt(readings['temperatureSummary.maxC'] ?? readings.temperatureC, 'C')}`,
      specRangeLabel: equipment.specs.operatingTempMaxC
        ? `Max ${equipment.specs.operatingTempMaxC} C`
        : 'Spec unconfigured',
    },
  ];
}

/**
 * Loads full Phase 9 intelligence bundle for an owned equipment asset from Firestore.
 */
export async function getEquipmentIntelligenceBundle(params: {
  idToken: string;
  ownerUid: string;
  equipmentId: string;
  window?: AnalyticsTimeWindow;
  from?: string;
  to?: string;
  dataSourceFilter?: Phase2DataSource;
  excludeSimulated?: boolean;
  staleThresholdSeconds?: number;
}): Promise<EquipmentIntelligenceBundle | null> {
  const equipmentDoc = await getFirestoreDocument<Record<string, unknown>>(
    params.idToken,
    'equipment',
    params.equipmentId
  );
  if (!equipmentDoc) return null;
  if (equipmentDoc.ownerUid !== params.ownerUid) {
    const err = new Error('You do not have permission to access analytics for this equipment.') as Error & {
      status?: number;
      code?: string;
    };
    err.status = 403;
    err.code = 'FORBIDDEN';
    throw err;
  }

  const baseContext = buildEquipmentContextFromDoc(equipmentDoc);
  const equipment = {
    ...baseContext,
    assetCode: String(equipmentDoc.assetCode || equipmentDoc.equipmentId || params.equipmentId),
  };

  const [rawTelemetry, rawFaults, rawHistory, rawDiagnostics] = await Promise.all([
    queryOwnedCollection<Record<string, unknown>>(params.idToken, 'telemetry', params.ownerUid, 350),
    queryOwnedCollection<Record<string, unknown>>(params.idToken, 'faultEvents', params.ownerUid, 150),
    queryOwnedCollection<Record<string, unknown>>(params.idToken, 'maintenanceHistory', params.ownerUid, 100),
    queryOwnedCollection<Record<string, unknown>>(params.idToken, 'diagnosticReports', params.ownerUid, 80),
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

  const faultEvents = rawFaults
    .filter((f) => f.equipmentId === equipment.equipmentId)
    .map((f) => normalizeStoredFaultEvent(f))
    .sort((a, b) => (Date.parse(b.lastObservedAt || b.detectedAt) || 0) - (Date.parse(a.lastObservedAt || a.detectedAt) || 0));

  const eqHistory = rawHistory
    .filter((h) => h.equipmentId === equipment.equipmentId)
    .map((h) => ({
      historyId: String(h.historyId || h.id),
      workOrderId: String(h.workOrderId || ''),
      maintenanceType: String(h.maintenanceType || 'MAINTENANCE'),
      workSummary: String(h.workSummary || h.maintenanceDescription || ''),
      completedBy: String(h.completedBy || 'Technician'),
      completionStatus: String(h.completionStatus || 'completed'),
      completedAt: String(h.completedAt || h.createdAt || ''),
    }))
    .sort((a, b) => (Date.parse(b.completedAt) || 0) - (Date.parse(a.completedAt) || 0));

  const diagnosticCount = rawDiagnostics.filter((d) => d.equipmentId === equipment.equipmentId).length;

  const analytics = computeEquipmentTrendAnalytics({
    equipment,
    telemetryHistory,
    window: params.window,
    from: params.from,
    to: params.to,
    dataSourceFilter: params.dataSourceFilter,
    excludeSimulated: params.excludeSimulated,
    staleThresholdSeconds: params.staleThresholdSeconds,
  });

  const healthAssessment = computeEquipmentHealthAssessment({
    equipment,
    analytics,
    faultEvents,
  });

  const predictiveInsight = computePredictiveInsight({
    equipment,
    analytics,
    healthAssessment,
    faultEvents,
    maintenanceHistory: eqHistory,
    diagnosticCount,
  });

  return {
    equipment,
    analytics,
    healthAssessment,
    predictiveInsight,
    faultTimeline: faultEvents.slice(0, 20).map((f) => ({
      faultId: f.faultId,
      faultCategory: f.faultCategory,
      severity: f.severity,
      eventStatus: f.eventStatus,
      observation: f.observation,
      observationCount: f.observationCount,
      detectedAt: f.detectedAt,
      lastObservedAt: f.lastObservedAt,
      isSimulated: f.isSimulated,
      dataSource: f.dataSource,
    })),
    maintenanceTimeline: eqHistory.slice(0, 20),
  };
}

/**
 * Persists Health Assessment, Predictive Insight, and Analytics Snapshot to Firestore
 * and optionally enriches predictive summary with a grounded Gemini narrative explanation.
 */
export async function assessAndPersistEquipmentIntelligence(params: {
  idToken: string;
  ownerUid: string;
  equipmentId: string;
  window?: AnalyticsTimeWindow;
  from?: string;
  to?: string;
  excludeSimulated?: boolean;
  includeAiExplanation?: boolean;
}): Promise<EquipmentIntelligenceBundle | null> {
  const bundle = await getEquipmentIntelligenceBundle({
    idToken: params.idToken,
    ownerUid: params.ownerUid,
    equipmentId: params.equipmentId,
    window: params.window,
    from: params.from,
    to: params.to,
    excludeSimulated: params.excludeSimulated,
  });
  if (!bundle) return null;

  const { equipment, analytics, healthAssessment, predictiveInsight } = bundle;

  // Optional Gemini explanation (strictly non-numeric, cannot invent RUL/failure dates)
  if (params.includeAiExplanation !== false) {
    if (!isGeminiConfigured()) {
      predictiveInsight.aiExplanationStatus = 'UNAVAILABLE';
    } else {
      try {
        const { results: ragMatches } = await ragStore.search(
          `${equipment.equipmentType} ${equipment.manufacturer} ${predictiveInsight.outcome} maintenance assessment`,
          { topK: 2 }
        );
        const prompt = JSON.stringify({
          equipment: {
            name: equipment.equipmentName,
            type: equipment.equipmentType,
            manufacturer: equipment.manufacturer,
            model: equipment.model,
          },
          outcome: predictiveInsight.outcome,
          overallCondition: healthAssessment.overallCondition,
          reasoning: predictiveInsight.reasoning,
          limitations: predictiveInsight.limitations,
          ragContext: ragMatches.map((m) => `${m.docTitle} (${m.section}): ${m.excerpt.slice(0, 200)}`),
        });

        const interaction = await withGeminiTimeout(
          ai.interactions.create({
            model: GEMINI_MODELS.reasoning,
            system_instruction:
              'Explain the provided predictive maintenance classification concisely for a solar/BESS engineer in 2-3 sentences. NEVER invent RUL, failure dates, probabilities, accuracy percentages, or physical high-voltage repair steps.',
            input: prompt,
            generation_config: { thinking_level: 'low' },
            store: false,
          }),
          20_000,
          'Predictive explanation'
        );
        const text = (interaction.output_text || '').trim();
        if (text) {
          predictiveInsight.aiExplanationText = text.slice(0, 1180);
          predictiveInsight.aiExplanationStatus = 'COMPLETED';
          predictiveInsight.geminiModelUsed = GEMINI_MODELS.reasoning;
        }
      } catch (err) {
        const mapped = extractGeminiErrorMessage(err);
        predictiveInsight.aiExplanationStatus = 'FAILED';
        predictiveInsight.uncertaintyWarnings = [
          ...predictiveInsight.uncertaintyWarnings,
          `Optional AI explanation unavailable: ${mapped.message.slice(0, 180)}`,
        ].slice(0, 10);
      }
    }
  }

  // Persist to Firestore in parallel (strictly honoring firestore.rules allowlists)
  const healthPayload: Record<string, unknown> = {
    assessmentId: healthAssessment.assessmentId,
    ownerUid: params.ownerUid,
    equipmentId: healthAssessment.equipmentId,
    equipmentName: healthAssessment.equipmentName.slice(0, 140),
    equipmentType: healthAssessment.equipmentType,
    overallCondition: healthAssessment.overallCondition,
    healthIndex: {
      available: healthAssessment.healthIndex.available,
      ...(healthAssessment.healthIndex.score !== null ? { score: healthAssessment.healthIndex.score } : {}),
      maxScore: healthAssessment.healthIndex.maxScore,
      label: healthAssessment.healthIndex.label,
      completenessPenalty: healthAssessment.healthIndex.completenessPenalty,
      disclaimer: healthAssessment.healthIndex.disclaimer.slice(0, 300),
    },
    dataCompleteness: healthAssessment.dataCompleteness,
    telemetryFreshness: healthAssessment.telemetryFreshness,
    dataSourceSummary: healthAssessment.dataSourceSummary,
    supportingMeasurements: healthAssessment.supportingMeasurements.slice(0, 12),
    historicalTrends: healthAssessment.historicalTrends.slice(0, 12),
    recentFaultSummary: healthAssessment.recentFaultSummary,
    missingInformation: healthAssessment.missingInformation.slice(0, 12),
    limitations: healthAssessment.limitations.slice(0, 12),
    maintenanceReviewRequired: healthAssessment.maintenanceReviewRequired,
    recommendedReviewReason: healthAssessment.recommendedReviewReason.slice(0, 600),
    assessedAt: healthAssessment.assessedAt,
  };

  const insightPayload: Record<string, unknown> = {
    insightId: predictiveInsight.insightId,
    ownerUid: params.ownerUid,
    equipmentId: predictiveInsight.equipmentId,
    equipmentName: predictiveInsight.equipmentName.slice(0, 140),
    equipmentType: predictiveInsight.equipmentType,
    outcome: predictiveInsight.outcome,
    summary: predictiveInsight.summary.slice(0, 1200),
    reasoning: predictiveInsight.reasoning.slice(0, 10),
    supportingEvidence: predictiveInsight.supportingEvidence.slice(0, 12),
    limitations: predictiveInsight.limitations.slice(0, 12),
    uncertaintyWarnings: predictiveInsight.uncertaintyWarnings.slice(0, 10),
    missingData: predictiveInsight.missingData.slice(0, 10),
    dataSourceSummary: predictiveInsight.dataSourceSummary,
    maintenanceActionNeeded: predictiveInsight.maintenanceActionNeeded,
    safetyEscalationRequired: predictiveInsight.safetyEscalationRequired,
    aiExplanationStatus: predictiveInsight.aiExplanationStatus,
    ...(predictiveInsight.aiExplanationText
      ? { aiExplanationText: predictiveInsight.aiExplanationText.slice(0, 1200) }
      : {}),
    ...(predictiveInsight.geminiModelUsed ? { geminiModelUsed: predictiveInsight.geminiModelUsed } : {}),
    generatedAt: predictiveInsight.generatedAt,
  };

  const snapshotPayload: Record<string, unknown> = {
    snapshotId: analytics.snapshotId,
    ownerUid: params.ownerUid,
    equipmentId: analytics.equipmentId,
    equipmentType: analytics.equipmentType,
    timeWindow: analytics.timeWindow,
    fromTimestamp: analytics.fromTimestamp,
    toTimestamp: analytics.toTimestamp,
    sampleCount: analytics.sampleCount,
    dataSourcesPresent: analytics.dataSourcesPresent.slice(0, 6),
    containsSimulatedData: analytics.containsSimulatedData,
    metricStats: analytics.metricStats.slice(0, 12),
    sensorQuality: {
      status: analytics.sensorQuality.status,
      totalInWindow: analytics.sensorQuality.totalInWindow,
      validCount: analytics.sensorQuality.validCount,
      warningCount: analytics.sensorQuality.warningCount,
      flaggedCount: analytics.sensorQuality.flaggedCount,
      missingMeasurementRate: analytics.sensorQuality.missingMeasurementRate,
      isStale: analytics.sensorQuality.isStale,
    },
    specComparisonSummary: analytics.specComparisons.slice(0, 12),
    limitations: analytics.limitations.slice(0, 12),
    generatedAt: analytics.generatedAt,
  };

  await Promise.all([
    createFirestoreDocument(
      params.idToken,
      'equipmentHealthAssessments',
      healthAssessment.assessmentId,
      healthPayload,
      ['createdAt']
    ),
    createFirestoreDocument(
      params.idToken,
      'predictiveInsights',
      predictiveInsight.insightId,
      insightPayload,
      ['createdAt']
    ),
    createFirestoreDocument(
      params.idToken,
      'equipmentAnalyticsSnapshots',
      analytics.snapshotId,
      snapshotPayload,
      ['createdAt']
    ),
  ]);

  healthAssessment.createdAt = healthAssessment.assessedAt;
  predictiveInsight.createdAt = predictiveInsight.generatedAt;

  return bundle;
}

/**
 * Synchronizes the Digital Twin state with live persisted equipment + telemetry + faults.
 */
export async function getDigitalTwinStateForEquipment(params: {
  idToken: string;
  ownerUid: string;
  equipmentId: string;
  excludeSimulated?: boolean;
  staleThresholdSeconds?: number;
}): Promise<DigitalTwinStatePayload | null> {
  const bundle = await getEquipmentIntelligenceBundle({
    idToken: params.idToken,
    ownerUid: params.ownerUid,
    equipmentId: params.equipmentId,
    window: '7d',
    excludeSimulated: params.excludeSimulated,
    staleThresholdSeconds: params.staleThresholdSeconds,
  });
  if (!bundle) return null;

  const { equipment, analytics, healthAssessment, predictiveInsight, faultTimeline } = bundle;
  const activeFaults = faultTimeline.filter(
    (f) => f.eventStatus !== 'RESOLVED' && f.eventStatus !== 'FALSE_POSITIVE'
  );
  const latestPoint = analytics.timeSeries[analytics.timeSeries.length - 1] || null;
  const latestTelemetryItem: NormalizedTelemetryItem | null = latestPoint
    ? {
        telemetryId: latestPoint.telemetryId,
        equipmentId: equipment.equipmentId,
        equipmentType: equipment.equipmentType,
        timestamp: latestPoint.timestamp,
        receivedAt: latestPoint.timestamp,
        createdAt: latestPoint.timestamp,
        dataSource: latestPoint.dataSource,
        isSimulated: latestPoint.isSimulated,
        readings: {
          ...latestPoint.metrics,
          ...(latestPoint.bmsStatus ? { bmsStatus: latestPoint.bmsStatus } : {}),
        },
        units: {},
        validationStatus: latestPoint.validationStatus,
        validationNotes: [],
      }
    : null;

  let visualState: DigitalTwinVisualState = 'NORMAL';
  let visualStateLabel = 'Normal / Operational';
  if (healthAssessment.overallCondition === 'DATA_UNAVAILABLE') {
    visualState = 'DATA_UNAVAILABLE';
    visualStateLabel = 'Data Unavailable';
  } else if (healthAssessment.overallCondition === 'CRITICAL_ESCALATION') {
    visualState = 'CRITICAL_ESCALATION';
    visualStateLabel = 'Critical Escalation';
  } else if (healthAssessment.overallCondition === 'FAULT_DETECTED') {
    visualState = 'FAULT_DETECTED';
    visualStateLabel = 'Fault Detected';
  } else if (
    healthAssessment.overallCondition === 'ATTENTION_REQUIRED' ||
    healthAssessment.overallCondition === 'INSUFFICIENT_CONFIGURATION'
  ) {
    visualState = 'ATTENTION_REQUIRED';
    visualStateLabel = analytics.sensorQuality.isStale
      ? 'Attention Required (Stale Telemetry)'
      : 'Attention Required';
  }

  const statusWarnings: string[] = [];
  if (analytics.containsSimulatedData) {
    statusWarnings.push('SIMULATED DATA: Telemetry shown on this 3D twin is marked as simulated.');
  }
  if (visualState === 'DATA_UNAVAILABLE') {
    statusWarnings.push('No valid telemetry readings are stored for this equipment.');
  } else if (analytics.sensorQuality.isStale) {
    statusWarnings.push(
      `Stale telemetry warning: latest reading is ${analytics.sensorQuality.ageSeconds}s old.`
    );
  }
  if (analytics.missingSpecifications.length > 0) {
    statusWarnings.push(
      `Missing OEM specs (${analytics.missingSpecifications.join(', ')}); threshold comparisons incomplete.`
    );
  }

  const components = buildTwinComponentsForEquipment({
    equipment,
    latestTelemetry: latestTelemetryItem,
    activeFaults: activeFaults.map((f) => ({
      faultId: f.faultId,
      dedupeKey: '',
      ownerUid: equipment.ownerUid,
      equipmentId: equipment.equipmentId,
      equipmentName: equipment.equipmentName,
      equipmentType: equipment.equipmentType,
      monitoringId: '',
      detectedAt: f.detectedAt,
      lastObservedAt: f.lastObservedAt,
      observationCount: f.observationCount,
      faultCategory: f.faultCategory,
      severity: f.severity as Phase4FaultEvent['severity'],
      eventStatus: f.eventStatus as Phase4FaultEvent['eventStatus'],
      status: 'open',
      observation: f.observation,
      supportingEvidence: [],
      affectedMeasurements: [],
      detectionMethod: 'RULE_BASED',
      limitations: [],
      safetyGuidance: '',
      detectionSource: 'Phase 4',
      dataSource: (f.dataSource as Phase2DataSource) || 'SIMULATED',
      isSimulated: f.isSimulated,
      createdAt: f.detectedAt,
      updatedAt: f.lastObservedAt,
    })),
    specComparisons: analytics.specComparisons,
    isStale: analytics.sensorQuality.isStale,
  });

  const latestUnits: Record<string, string> = {};
  if (latestPoint) {
    for (const metricKey of Object.keys(latestPoint.metrics)) {
      latestUnits[metricKey] = resolveMetricUnit(metricKey, {});
    }
  }

  return {
    equipmentId: equipment.equipmentId,
    assetCode: equipment.assetCode,
    equipmentName: equipment.equipmentName,
    equipmentType: equipment.equipmentType,
    manufacturer: equipment.manufacturer,
    model: equipment.model,
    installationLocation: equipment.installationLocation,
    operationalStatus: equipment.operationalStatus,
    twinArchitecture: mapTypeToArchitecture(equipment.equipmentType),
    visualState,
    visualStateLabel,
    isSimulated: analytics.containsSimulatedData || equipment.dataSource === 'SIMULATED',
    isStale: analytics.sensorQuality.isStale,
    dataSource: healthAssessment.dataSourceSummary.latestSource,
    lastUpdatedTimestamp: analytics.sensorQuality.latestTimestamp,
    ageSeconds: analytics.sensorQuality.ageSeconds,
    staleThresholdSeconds: analytics.sensorQuality.staleThresholdSeconds,
    // Strictly prevent healthy mechanical animations if faulted, critical, stale, or missing data
    animationsAllowed: visualState === 'NORMAL' && !analytics.sensorQuality.isStale,
    statusWarnings,
    specs: equipment.specs,
    missingSpecifications: analytics.missingSpecifications,
    latestReadings: latestTelemetryItem?.readings || {},
    latestUnits,
    components,
    activeFaultsCount: activeFaults.length,
    criticalFaultsCount: activeFaults.filter((f) => f.severity === 'CRITICAL').length,
    activeFaults: activeFaults.slice(0, 6).map((f) => ({
      faultId: f.faultId,
      faultCategory: f.faultCategory,
      severity: f.severity,
      eventStatus: f.eventStatus,
      observation: f.observation,
      detectedAt: f.detectedAt,
    })),
    healthAssessment,
    predictiveInsight,
    generatedAt: new Date().toISOString(),
  };
}

export function getSupportedMetricsForCategory(equipmentType: Phase2EquipmentType): string[] {
  return [...ALLOWED_FIELDS_BY_EQUIPMENT_TYPE[equipmentType]];
}
