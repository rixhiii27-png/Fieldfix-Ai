import crypto from 'crypto';
import { ai, GEMINI_MODELS, isGeminiConfigured, withGeminiTimeout } from '../gemini.ts';
import {
  createFirestoreDocument,
  FirestoreRestError,
  queryOwnedCollection,
  updateFirestoreDocument,
} from './firestoreRest.ts';
import {
  MIN_BASELINE_SAMPLES,
  runMonitoringAgentForEquipment,
  type EquipmentSpecsSnapshot,
  type MonitoringEquipmentContext,
  type MonitoringResult,
  type NormalizedTelemetryItem,
} from './monitoringAgent.ts';
import type { Phase2DataSource, Phase2EquipmentType } from '../validation/phase2Schemas.ts';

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

export interface AiFaultInterpretation {
  summary: string;
  patternExplanation: string;
  additionalLimitations: string[];
  modelUsed: string;
  disclaimer: string;
}

export interface Phase4FaultEvent {
  faultId: string;
  dedupeKey: string;
  ownerUid: string;
  equipmentId: string;
  equipmentName: string;
  equipmentType: Phase2EquipmentType;
  monitoringId: string;
  detectedAt: string;
  lastObservedAt: string;
  observationCount: number;
  faultCategory: string;
  severity: FaultSeverity;
  eventStatus: FaultEventStatus;
  /** Legacy compatibility alias mapped from eventStatus */
  status: 'open' | 'acknowledged' | 'resolved';
  observation: string;
  supportingEvidence: string[];
  affectedMeasurements: string[];
  detectionMethod: FaultDetectionMethod;
  limitations: string[];
  safetyGuidance: string;
  aiInterpretation?: AiFaultInterpretation;
  dataSource: Phase2DataSource;
  isSimulated: boolean;
  detectionSource: string;
  statusReason?: string;
  resolutionEvidence?: string;
  createdAt: string;
  updatedAt: string;
}

export interface CandidateFaultFinding {
  dedupeKey: string;
  faultCategory: string;
  severity: FaultSeverity;
  observation: string;
  supportingEvidence: string[];
  affectedMeasurements: string[];
  detectionMethod: FaultDetectionMethod;
  limitations: string[];
  safetyGuidance: string;
  requiresElectricalBatterySafetyNotice: boolean;
}

export interface FaultDetectionEvaluationResult {
  outcomeCode: FaultDetectionOutcomeCode;
  equipmentId: string;
  equipmentName: string;
  equipmentType: Phase2EquipmentType;
  monitoringId: string;
  evaluatedAt: string;
  dataSource: Phase2DataSource | 'NONE';
  isSimulated: boolean;
  candidates: CandidateFaultFinding[];
  limitations: string[];
  summary: string;
}

const SAFETY_ESCALATION_CRITICAL =
  'SAFETY NOTICE: Keep clear of energized Solar PV DC conductors, inverters, and LFP battery/BMS enclosures. Do NOT attempt physical electrical repair, enclosure entry, or battery handling. Escalate immediately to qualified, authorized electrical/BESS maintenance personnel following official site and OEM lockout procedures.';

const SAFETY_ESCALATION_ELECTRICAL =
  'SAFETY NOTICE: Observed condition involves energized electrical or battery thermal parameters. Maintain safe clearance, avoid physical intervention on live circuits or battery packs, and escalate inspection to qualified, authorized personnel.';

const SAFETY_NOTICE_STANDARD =
  'Standard monitoring notice: Verify telemetry provenance, check instrumentation connectivity remotely, and log observations before dispatching authorized technicians.';

export function mapEventStatusToLegacyStatus(
  eventStatus: FaultEventStatus
): 'open' | 'acknowledged' | 'resolved' {
  if (eventStatus === 'RESOLVED' || eventStatus === 'FALSE_POSITIVE') return 'resolved';
  if (eventStatus === 'INVESTIGATING' || eventStatus === 'ESCALATED') return 'acknowledged';
  return 'open';
}

export function mapLegacyStatusToEventStatus(status?: string): FaultEventStatus {
  const upper = (status || '').toUpperCase();
  if (
    upper === 'OBSERVED' ||
    upper === 'INVESTIGATING' ||
    upper === 'ESCALATED' ||
    upper === 'RESOLVED' ||
    upper === 'FALSE_POSITIVE'
  ) {
    return upper as FaultEventStatus;
  }
  if (status === 'resolved') return 'RESOLVED';
  if (status === 'acknowledged') return 'INVESTIGATING';
  return 'OBSERVED';
}

export function normalizeSeverityUppercase(raw?: string): FaultSeverity {
  const upper = (raw || '').toUpperCase();
  if (
    upper === 'INFORMATIONAL' ||
    upper === 'LOW' ||
    upper === 'MEDIUM' ||
    upper === 'HIGH' ||
    upper === 'CRITICAL'
  ) {
    return upper as FaultSeverity;
  }
  return 'MEDIUM';
}

export function buildFaultDedupeKey(params: {
  ownerUid: string;
  equipmentId: string;
  faultCategory: string;
  primaryMetric: string;
  dataSource: Phase2DataSource;
}): string {
  const canonical = [
    params.ownerUid,
    params.equipmentId,
    params.faultCategory.toUpperCase(),
    params.primaryMetric,
    params.dataSource,
  ].join('|');
  return crypto.createHash('sha256').update(canonical).digest('hex').slice(0, 24);
}

export function buildDeterministicFaultId(dedupeKey: string, epochTag?: string): string {
  const suffix = epochTag ? `_${epochTag}` : '';
  return `flt_${dedupeKey}${suffix}`.slice(0, 120);
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function getNumericMetricFromRecord(
  equipmentType: Phase2EquipmentType,
  rec: NormalizedTelemetryItem,
  metric: string
): number | undefined {
  const r = rec.readings;
  if (typeof r[metric] === 'number' && Number.isFinite(r[metric])) {
    return r[metric] as number;
  }
  if (equipmentType === 'Battery Management System') {
    if (metric === 'temperatureSummary.maxC') {
      const ts = r.temperatureSummary as Record<string, unknown> | undefined;
      if (ts && typeof ts.maxC === 'number') return ts.maxC;
    }
    if (metric === 'temperatureSummary.minC') {
      const ts = r.temperatureSummary as Record<string, unknown> | undefined;
      if (ts && typeof ts.minC === 'number') return ts.minC;
    }
    if (metric === 'cellVoltageSummary.deltaMv') {
      const cvs = r.cellVoltageSummary as Record<string, unknown> | undefined;
      if (cvs && typeof cvs.deltaMv === 'number') return cvs.deltaMv;
    }
  }
  return undefined;
}

function countConsecutiveSpecViolations(
  equipmentType: Phase2EquipmentType,
  sortedHistoryAsc: NormalizedTelemetryItem[],
  metric: string,
  predicate: (val: number) => boolean
): { consecutiveCount: number; recentCount: number; recentWindow: number; offendingTelemetryIds: string[] } {
  const recentSlice = sortedHistoryAsc.slice(-6);
  let consecutiveCount = 0;
  const offendingTelemetryIds: string[] = [];

  for (let i = sortedHistoryAsc.length - 1; i >= 0; i--) {
    const val = getNumericMetricFromRecord(equipmentType, sortedHistoryAsc[i], metric);
    if (val !== undefined && predicate(val)) {
      consecutiveCount += 1;
      offendingTelemetryIds.push(sortedHistoryAsc[i].telemetryId);
    } else {
      break;
    }
  }

  let recentCount = 0;
  for (const item of recentSlice) {
    const val = getNumericMetricFromRecord(equipmentType, item, metric);
    if (val !== undefined && predicate(val)) {
      recentCount += 1;
    }
  }

  return {
    consecutiveCount,
    recentCount,
    recentWindow: recentSlice.length,
    offendingTelemetryIds: offendingTelemetryIds.slice(0, 6),
  };
}

function isMonotonicRisingTrend(values: number[], minDeltaTotal: number): boolean {
  if (values.length < 4) return false;
  let risingSteps = 0;
  for (let i = 1; i < values.length; i++) {
    if (values[i] > values[i - 1]) risingSteps += 1;
    else if (values[i] < values[i - 1] - 0.1) return false;
  }
  return risingSteps >= values.length - 1 && values[values.length - 1] - values[0] >= minDeltaTotal;
}

/**
 * Pure deterministic Fault Detection Agent engine.
 * Consumes the MonitoringResult produced by the Monitoring Agent + sorted history
 * and evaluates Rule-Based, Trend-Based, and Multi-Measurement Correlation checks
 * strictly against configured OEM specifications and documented physical relationships.
 */
export function evaluateFaultCandidates(params: {
  monitoringResult: MonitoringResult;
  equipment: MonitoringEquipmentContext;
  telemetryHistory: NormalizedTelemetryItem[];
}): FaultDetectionEvaluationResult {
  const { monitoringResult, equipment, telemetryHistory } = params;
  const evaluatedAt = new Date().toISOString();
  const specs: EquipmentSpecsSnapshot = equipment.specs || {};
  const limitations: string[] = [...monitoringResult.limitations];

  // Sort valid-timestamp telemetry chronologically ascending
  const sortedAsc = [...telemetryHistory]
    .filter((r) => Number.isFinite(Date.parse(r.timestamp || '')))
    .sort((a, b) => Date.parse(a.timestamp) - Date.parse(b.timestamp));

  // Gate 1: No valid telemetry or invalid latest telemetry
  if (!monitoringResult.latestTelemetry || monitoringResult.dataQualityStatus === 'NO_DATA') {
    return {
      outcomeCode: 'INSUFFICIENT_DATA',
      equipmentId: equipment.equipmentId,
      equipmentName: equipment.equipmentName,
      equipmentType: equipment.equipmentType,
      monitoringId: monitoringResult.monitoringId,
      evaluatedAt,
      dataSource: monitoringResult.dataSource,
      isSimulated: monitoringResult.isSimulated,
      candidates: [],
      limitations: [
        ...limitations,
        'Fault detection abstained: no valid telemetry readings are available in Firestore for this equipment.',
      ],
      summary: `INSUFFICIENT_DATA: No stored telemetry available to evaluate ${equipment.equipmentName}.`,
    };
  }

  if (monitoringResult.dataQualityStatus === 'INVALID') {
    return {
      outcomeCode: 'INSUFFICIENT_DATA',
      equipmentId: equipment.equipmentId,
      equipmentName: equipment.equipmentName,
      equipmentType: equipment.equipmentType,
      monitoringId: monitoringResult.monitoringId,
      evaluatedAt,
      dataSource: monitoringResult.dataSource,
      isSimulated: monitoringResult.isSimulated,
      candidates: [],
      limitations: [
        ...limitations,
        'Fault detection abstained: latest telemetry failed structural/timestamp quality checks.',
      ],
      summary: `INSUFFICIENT_DATA: Latest telemetry for ${equipment.equipmentName} is invalid and cannot support fault classification.`,
    };
  }

  const latest = monitoringResult.latestTelemetry;
  const dataSource: Phase2DataSource = latest.dataSource;
  const candidates: CandidateFaultFinding[] = [];
  const seenKeys = new Set<string>();

  const pushCandidate = (c: CandidateFaultFinding) => {
    if (seenKeys.has(c.dedupeKey)) return;
    seenKeys.add(c.dedupeKey);
    candidates.push(c);
  };

  // Helper to evaluate a configured upper/lower spec violation with persistence (Rule + Trend)
  const checkSpecLimit = (opts: {
    metric: string;
    category: string;
    limitValue: number;
    limitName: string;
    unit: string;
    direction: 'ABOVE' | 'BELOW';
    absValue?: boolean;
    electricalOrThermalRisk: boolean;
  }) => {
    const rawVal = getNumericMetricFromRecord(
      equipment.equipmentType,
      sortedAsc[sortedAsc.length - 1],
      opts.metric
    );
    if (rawVal === undefined) return;
    const compareVal = opts.absValue ? Math.abs(rawVal) : rawVal;
    const violated =
      opts.direction === 'ABOVE' ? compareVal > opts.limitValue : compareVal < opts.limitValue;
    if (!violated) return;

    const persistence = countConsecutiveSpecViolations(
      equipment.equipmentType,
      sortedAsc,
      opts.metric,
      (v) => {
        const cv = opts.absValue ? Math.abs(v) : v;
        return opts.direction === 'ABOVE' ? cv > opts.limitValue : cv < opts.limitValue;
      }
    );

    const exceedRatio =
      opts.limitValue !== 0
        ? Math.abs(compareVal - opts.limitValue) / Math.abs(opts.limitValue)
        : 0;
    const isPersistent = persistence.consecutiveCount >= 2 || persistence.recentCount >= 3;

    // Transparent severity rules based strictly on configured specs + persistence
    let severity: FaultSeverity = 'MEDIUM';
    if (opts.electricalOrThermalRisk && (exceedRatio >= 0.1 || persistence.consecutiveCount >= 3)) {
      severity = 'CRITICAL';
    } else if (isPersistent) {
      severity = 'HIGH';
    } else if (exceedRatio >= 0.15) {
      severity = 'HIGH';
    } else {
      severity = 'MEDIUM';
    }

    const detectionMethod: FaultDetectionMethod = isPersistent ? 'RULE_AND_TREND' : 'RULE_BASED';
    const dedupeKey = buildFaultDedupeKey({
      ownerUid: equipment.ownerUid,
      equipmentId: equipment.equipmentId,
      faultCategory: opts.category,
      primaryMetric: opts.metric,
      dataSource,
    });

    const findingLimitations: string[] = [];
    if (!isPersistent) {
      findingLimitations.push(
        'Observed in a single reading so far; confirm persistence across subsequent readings or verify sensor calibration before concluding a sustained equipment fault.'
      );
    }
    if (dataSource === 'SIMULATED') {
      findingLimitations.push(
        'Derived from SIMULATED telemetry data; does not represent live connected hardware.'
      );
    }
    findingLimitations.push(
      'Telemetry limit exceedance indicates an abnormal operating condition relative to configured specifications, not a confirmed internal component failure.'
    );

    pushCandidate({
      dedupeKey,
      faultCategory: opts.category,
      severity,
      observation: `${opts.metric} measured ${rawVal} ${opts.unit} (${opts.direction === 'ABOVE' ? 'exceeds' : 'below'} configured ${opts.limitName} of ${opts.limitValue} ${opts.unit})${
        isPersistent
          ? ` persistently across ${persistence.consecutiveCount} consecutive reading(s) (${persistence.recentCount}/${persistence.recentWindow} recent records).`
          : ' in the latest reading.'
      }`,
      supportingEvidence: [
        `Monitoring run: ${monitoringResult.monitoringId} at ${monitoringResult.monitoringTimestamp}`,
        `Latest telemetry ${latest.telemetryId} (${latest.timestamp}, source=${dataSource}): ${opts.metric}=${rawVal} ${opts.unit}`,
        `Configured equipment spec on ${equipment.equipmentId}: ${opts.limitName}=${opts.limitValue} ${opts.unit}`,
        `Persistence check: ${persistence.consecutiveCount} consecutive exceedance(s), ${persistence.recentCount} of last ${persistence.recentWindow} reading(s) out of spec.`,
      ],
      affectedMeasurements: [opts.metric],
      detectionMethod,
      limitations: findingLimitations,
      safetyGuidance:
        severity === 'CRITICAL'
          ? SAFETY_ESCALATION_CRITICAL
          : opts.electricalOrThermalRisk
            ? SAFETY_ESCALATION_ELECTRICAL
            : SAFETY_NOTICE_STANDARD,
      requiresElectricalBatterySafetyNotice: opts.electricalOrThermalRisk,
    });
  };

  // -------------------------------------------------------------------------
  // A. RULE-BASED + TREND-BASED DETECTION AGAINST CONFIGURED OEM SPECS
  // -------------------------------------------------------------------------
  if (equipment.equipmentType === 'Solar PV') {
    if (specs.maxVoltageV !== undefined) {
      checkSpecLimit({
        metric: 'voltageV',
        category: 'SOLAR_PV_OVERVOLTAGE',
        limitValue: specs.maxVoltageV,
        limitName: 'maxVoltageV',
        unit: 'V',
        direction: 'ABOVE',
        electricalOrThermalRisk: true,
      });
    }
    if (specs.maxCurrentA !== undefined) {
      checkSpecLimit({
        metric: 'currentA',
        category: 'SOLAR_PV_OVERCURRENT',
        limitValue: specs.maxCurrentA,
        limitName: 'maxCurrentA',
        unit: 'A',
        direction: 'ABOVE',
        absValue: true,
        electricalOrThermalRisk: true,
      });
    }
    if (specs.ratedPowerKw !== undefined) {
      checkSpecLimit({
        metric: 'powerW',
        category: 'SOLAR_PV_OVERPOWER',
        limitValue: round2(specs.ratedPowerKw * 1000),
        limitName: 'ratedPowerW',
        unit: 'W',
        direction: 'ABOVE',
        electricalOrThermalRisk: false,
      });
    }
    if (specs.operatingTempMaxC !== undefined) {
      checkSpecLimit({
        metric: 'panelTemperatureC',
        category: 'SOLAR_PV_OVERTEMPERATURE',
        limitValue: specs.operatingTempMaxC,
        limitName: 'operatingTempMaxC',
        unit: 'C',
        direction: 'ABOVE',
        electricalOrThermalRisk: true,
      });
    }
    if (specs.operatingTempMinC !== undefined) {
      checkSpecLimit({
        metric: 'panelTemperatureC',
        category: 'SOLAR_PV_UNDERTEMPERATURE',
        limitValue: specs.operatingTempMinC,
        limitName: 'operatingTempMinC',
        unit: 'C',
        direction: 'BELOW',
        electricalOrThermalRisk: false,
      });
    }
  } else if (equipment.equipmentType === 'Inverter') {
    if (specs.maxVoltageV !== undefined) {
      checkSpecLimit({
        metric: 'inputVoltageV',
        category: 'INVERTER_DC_INPUT_OVERVOLTAGE',
        limitValue: specs.maxVoltageV,
        limitName: 'maxVoltageV',
        unit: 'V',
        direction: 'ABOVE',
        electricalOrThermalRisk: true,
      });
      checkSpecLimit({
        metric: 'outputVoltageV',
        category: 'INVERTER_AC_OUTPUT_OVERVOLTAGE',
        limitValue: specs.maxVoltageV,
        limitName: 'maxVoltageV',
        unit: 'V',
        direction: 'ABOVE',
        electricalOrThermalRisk: true,
      });
    }
    if (specs.maxCurrentA !== undefined) {
      checkSpecLimit({
        metric: 'outputCurrentA',
        category: 'INVERTER_OVERCURRENT',
        limitValue: specs.maxCurrentA,
        limitName: 'maxCurrentA',
        unit: 'A',
        direction: 'ABOVE',
        absValue: true,
        electricalOrThermalRisk: true,
      });
    }
    if (specs.ratedPowerKw !== undefined) {
      checkSpecLimit({
        metric: 'outputPowerW',
        category: 'INVERTER_OVERPOWER',
        limitValue: round2(specs.ratedPowerKw * 1000),
        limitName: 'ratedPowerW',
        unit: 'W',
        direction: 'ABOVE',
        electricalOrThermalRisk: true,
      });
    }
    if (specs.operatingTempMaxC !== undefined) {
      checkSpecLimit({
        metric: 'temperatureC',
        category: 'INVERTER_OVERTEMPERATURE',
        limitValue: specs.operatingTempMaxC,
        limitName: 'operatingTempMaxC',
        unit: 'C',
        direction: 'ABOVE',
        electricalOrThermalRisk: true,
      });
    }
    if (specs.operatingTempMinC !== undefined) {
      checkSpecLimit({
        metric: 'temperatureC',
        category: 'INVERTER_UNDERTEMPERATURE',
        limitValue: specs.operatingTempMinC,
        limitName: 'operatingTempMinC',
        unit: 'C',
        direction: 'BELOW',
        electricalOrThermalRisk: false,
      });
    }
  } else if (equipment.equipmentType === 'LFP Battery') {
    if (specs.maxVoltageV !== undefined) {
      checkSpecLimit({
        metric: 'packVoltageV',
        category: 'LFP_BATTERY_OVERVOLTAGE',
        limitValue: specs.maxVoltageV,
        limitName: 'maxVoltageV',
        unit: 'V',
        direction: 'ABOVE',
        electricalOrThermalRisk: true,
      });
    }
    if (specs.maxCurrentA !== undefined) {
      checkSpecLimit({
        metric: 'packCurrentA',
        category: 'LFP_BATTERY_OVERCURRENT',
        limitValue: specs.maxCurrentA,
        limitName: 'maxCurrentA',
        unit: 'A',
        direction: 'ABOVE',
        absValue: true,
        electricalOrThermalRisk: true,
      });
    }
    if (specs.operatingTempMaxC !== undefined) {
      checkSpecLimit({
        metric: 'temperatureC',
        category: 'LFP_BATTERY_OVERTEMPERATURE',
        limitValue: specs.operatingTempMaxC,
        limitName: 'operatingTempMaxC',
        unit: 'C',
        direction: 'ABOVE',
        electricalOrThermalRisk: true,
      });
    }
    if (specs.operatingTempMinC !== undefined) {
      checkSpecLimit({
        metric: 'temperatureC',
        category: 'LFP_BATTERY_LOW_TEMPERATURE',
        limitValue: specs.operatingTempMinC,
        limitName: 'operatingTempMinC',
        unit: 'C',
        direction: 'BELOW',
        electricalOrThermalRisk: true,
      });
    }
  } else if (equipment.equipmentType === 'Battery Management System') {
    if (specs.maxVoltageV !== undefined) {
      checkSpecLimit({
        metric: 'packVoltageV',
        category: 'BMS_PACK_OVERVOLTAGE',
        limitValue: specs.maxVoltageV,
        limitName: 'maxVoltageV',
        unit: 'V',
        direction: 'ABOVE',
        electricalOrThermalRisk: true,
      });
    }
    if (specs.maxCurrentA !== undefined) {
      checkSpecLimit({
        metric: 'packCurrentA',
        category: 'BMS_PACK_OVERCURRENT',
        limitValue: specs.maxCurrentA,
        limitName: 'maxCurrentA',
        unit: 'A',
        direction: 'ABOVE',
        absValue: true,
        electricalOrThermalRisk: true,
      });
    }
    if (specs.operatingTempMaxC !== undefined) {
      checkSpecLimit({
        metric: 'temperatureSummary.maxC',
        category: 'BMS_THERMAL_LIMIT_EXCEEDED',
        limitValue: specs.operatingTempMaxC,
        limitName: 'operatingTempMaxC',
        unit: 'C',
        direction: 'ABOVE',
        electricalOrThermalRisk: true,
      });
    }
    if (specs.operatingTempMinC !== undefined) {
      checkSpecLimit({
        metric: 'temperatureSummary.minC',
        category: 'BMS_LOW_TEMPERATURE_LIMIT',
        limitValue: specs.operatingTempMinC,
        limitName: 'operatingTempMinC',
        unit: 'C',
        direction: 'BELOW',
        electricalOrThermalRisk: true,
      });
    }

    // Explicit BMS self-reported fault/alarm status (does not require guessing thresholds)
    const bmsAlertCond = monitoringResult.observedConditions.find(
      (c) => c.metric === 'bmsStatus' && c.status === 'STATUS_ALERT'
    );
    if (bmsAlertCond) {
      const hasThermalOrVoltageSpecBreach = candidates.some((c) =>
        c.faultCategory.startsWith('BMS_')
      );
      const dedupeKey = buildFaultDedupeKey({
        ownerUid: equipment.ownerUid,
        equipmentId: equipment.equipmentId,
        faultCategory: 'BMS_REPORTED_PROTECTION_OR_FAULT',
        primaryMetric: 'bmsStatus',
        dataSource,
      });
      pushCandidate({
        dedupeKey,
        faultCategory: 'BMS_REPORTED_PROTECTION_OR_FAULT',
        severity: hasThermalOrVoltageSpecBreach ? 'CRITICAL' : 'HIGH',
        observation: `BMS explicitly reported status "${bmsAlertCond.value}" in telemetry ${latest.telemetryId}${
          hasThermalOrVoltageSpecBreach
            ? ', corroborated by concurrent configured specification exceedance(s).'
            : '.'
        }`,
        supportingEvidence: [
          `Monitoring run: ${monitoringResult.monitoringId}`,
          `Telemetry ${latest.telemetryId} (${latest.timestamp}, source=${dataSource}): bmsStatus="${bmsAlertCond.value}"`,
          ...(hasThermalOrVoltageSpecBreach
            ? ['Concurrent out-of-spec BMS electrical/thermal reading detected in the same monitoring evaluation.']
            : []),
        ],
        affectedMeasurements: ['bmsStatus'],
        detectionMethod: hasThermalOrVoltageSpecBreach
          ? 'MULTI_MEASUREMENT_CORRELATION'
          : 'RULE_BASED',
        limitations: [
          'BMS status string reflects controller-reported state; exact sub-module root cause requires authorized OEM diagnostic log review.',
          ...(dataSource === 'SIMULATED'
            ? ['Derived from SIMULATED telemetry data; does not represent live connected hardware.']
            : []),
        ],
        safetyGuidance: SAFETY_ESCALATION_CRITICAL,
        requiresElectricalBatterySafetyNotice: true,
      });
    }
  }

  // -------------------------------------------------------------------------
  // B. MULTI-MEASUREMENT CORRELATION (PHYSICALLY DOCUMENTED RELATIONSHIPS ONLY)
  // -------------------------------------------------------------------------
  const latestRec = sortedAsc[sortedAsc.length - 1];

  // B1. Solar PV: P = V * I physical power consistency check + thermal/power correlation
  if (equipment.equipmentType === 'Solar PV') {
    const v = getNumericMetricFromRecord('Solar PV', latestRec, 'voltageV');
    const a = getNumericMetricFromRecord('Solar PV', latestRec, 'currentA');
    const p = getNumericMetricFromRecord('Solar PV', latestRec, 'powerW');
    if (v !== undefined && a !== undefined && p !== undefined) {
      const expectedW = round2(v * a);
      const maxRef = Math.max(Math.abs(expectedW), Math.abs(p));
      if (maxRef >= 25 && Math.abs(p - expectedW) / maxRef >= 0.25) {
        const dedupeKey = buildFaultDedupeKey({
          ownerUid: equipment.ownerUid,
          equipmentId: equipment.equipmentId,
          faultCategory: 'SOLAR_PV_POWER_MEASUREMENT_DISCREPANCY',
          primaryMetric: 'powerW',
          dataSource,
        });
        pushCandidate({
          dedupeKey,
          faultCategory: 'SOLAR_PV_POWER_MEASUREMENT_DISCREPANCY',
          severity: 'MEDIUM',
          observation: `Reported Solar PV powerW (${p} W) diverges by more than 25% from electrical product voltageV × currentA (${v} V × ${a} A = ${expectedW} W).`,
          supportingEvidence: [
            `Telemetry ${latest.telemetryId} (${latest.timestamp}): voltageV=${v} V, currentA=${a} A, powerW=${p} W`,
            `Physical DC power identity check: V × I = ${expectedW} W vs reported ${p} W`,
          ],
          affectedMeasurements: ['voltageV', 'currentA', 'powerW'],
          detectionMethod: 'MULTI_MEASUREMENT_CORRELATION',
          limitations: [
            'Power discrepancy may result from asynchronous sensor sampling, meter calibration drift, or telemetry rounding rather than a PV module fault.',
          ],
          safetyGuidance: SAFETY_NOTICE_STANDARD,
          requiresElectricalBatterySafetyNotice: false,
        });
      }
    }
  }

  // B2. Inverter: Output active power cannot physically exceed apparent power (V * I) by >15%
  if (equipment.equipmentType === 'Inverter') {
    const ov = getNumericMetricFromRecord('Inverter', latestRec, 'outputVoltageV');
    const oa = getNumericMetricFromRecord('Inverter', latestRec, 'outputCurrentA');
    const op = getNumericMetricFromRecord('Inverter', latestRec, 'outputPowerW');
    if (ov !== undefined && oa !== undefined && op !== undefined && ov > 0 && oa > 0) {
      const apparentVA = round2(ov * oa);
      if (apparentVA >= 50 && op > apparentVA * 1.15) {
        const dedupeKey = buildFaultDedupeKey({
          ownerUid: equipment.ownerUid,
          equipmentId: equipment.equipmentId,
          faultCategory: 'INVERTER_POWER_CONSISTENCY_ANOMALY',
          primaryMetric: 'outputPowerW',
          dataSource,
        });
        pushCandidate({
          dedupeKey,
          faultCategory: 'INVERTER_POWER_CONSISTENCY_ANOMALY',
          severity: 'MEDIUM',
          observation: `Reported Inverter outputPowerW (${op} W) exceeds single-phase apparent power V × I (${apparentVA} VA) by more than 15%.`,
          supportingEvidence: [
            `Telemetry ${latest.telemetryId}: outputVoltageV=${ov} V, outputCurrentA=${oa} A, outputPowerW=${op} W`,
            `Apparent power reference: ${ov} × ${oa} = ${apparentVA} VA`,
          ],
          affectedMeasurements: ['outputVoltageV', 'outputCurrentA', 'outputPowerW'],
          detectionMethod: 'MULTI_MEASUREMENT_CORRELATION',
          limitations: [
            'If this inverter is a three-phase unit reporting line-to-neutral voltage with total three-phase power, adjust metering configuration accordingly.',
          ],
          safetyGuidance: SAFETY_NOTICE_STANDARD,
          requiresElectricalBatterySafetyNotice: false,
        });
      }
    }
  }

  // B3. LFP Battery / BMS: Active current flowing while temperature is outside configured thermal operating range
  if (
    (equipment.equipmentType === 'LFP Battery' ||
      equipment.equipmentType === 'Battery Management System') &&
    (specs.operatingTempMaxC !== undefined || specs.operatingTempMinC !== undefined)
  ) {
    const tempMetric =
      equipment.equipmentType === 'LFP Battery' ? 'temperatureC' : 'temperatureSummary.maxC';
    const tempVal = getNumericMetricFromRecord(equipment.equipmentType, latestRec, tempMetric);
    const currentVal = getNumericMetricFromRecord(equipment.equipmentType, latestRec, 'packCurrentA');

    const overMaxTemp =
      specs.operatingTempMaxC !== undefined &&
      tempVal !== undefined &&
      tempVal > specs.operatingTempMaxC;
    const underMinTemp =
      specs.operatingTempMinC !== undefined &&
      tempVal !== undefined &&
      tempVal < specs.operatingTempMinC;

    if ((overMaxTemp || underMinTemp) && currentVal !== undefined && Math.abs(currentVal) >= 1) {
      const dedupeKey = buildFaultDedupeKey({
        ownerUid: equipment.ownerUid,
        equipmentId: equipment.equipmentId,
        faultCategory: 'BATTERY_THERMAL_CURRENT_CORRELATION',
        primaryMetric: tempMetric,
        dataSource,
      });
      pushCandidate({
        dedupeKey,
        faultCategory: 'BATTERY_THERMAL_CURRENT_CORRELATION',
        severity: 'CRITICAL',
        observation: `Active battery current (${currentVal} A) observed simultaneously with ${tempMetric} (${tempVal} °C) outside configured thermal operating envelope (${
          overMaxTemp
            ? `> max ${specs.operatingTempMaxC} °C`
            : `< min ${specs.operatingTempMinC} °C`
        }).`,
        supportingEvidence: [
          `Telemetry ${latest.telemetryId} (${latest.timestamp}, source=${dataSource}): ${tempMetric}=${tempVal} °C, packCurrentA=${currentVal} A`,
          `Configured thermal bounds on ${equipment.equipmentId}: min=${specs.operatingTempMinC ?? 'unconfigured'} °C, max=${specs.operatingTempMaxC ?? 'unconfigured'} °C`,
        ],
        affectedMeasurements: [tempMetric, 'packCurrentA'],
        detectionMethod: 'MULTI_MEASUREMENT_CORRELATION',
        limitations: [
          'Combined thermal exceedance and active current requires immediate qualified safety evaluation; automated monitoring cannot verify enclosure cooling or physical cell condition.',
          ...(dataSource === 'SIMULATED'
            ? ['Derived from SIMULATED telemetry data; does not represent live connected hardware.']
            : []),
        ],
        safetyGuidance: SAFETY_ESCALATION_CRITICAL,
        requiresElectricalBatterySafetyNotice: true,
      });
    }
  }

  // -------------------------------------------------------------------------
  // C. TREND-BASED DETECTION (SUSTAINED DRIFT & STATISTICAL BASELINE SHIFTS)
  // -------------------------------------------------------------------------
  if (monitoringResult.historySummary.hasSufficientBaseline) {
    // C1. Sustained monotonic rising temperature or BMS cell voltage delta across >= 4 recent points
    const recent4 = sortedAsc.slice(-4);
    const tempMetricForType =
      equipment.equipmentType === 'Solar PV'
        ? 'panelTemperatureC'
        : equipment.equipmentType === 'Battery Management System'
          ? 'temperatureSummary.maxC'
          : 'temperatureC';

    const tempSeries = recent4
      .map((r) => getNumericMetricFromRecord(equipment.equipmentType, r, tempMetricForType))
      .filter((v): v is number => v !== undefined);

    if (tempSeries.length >= 4 && isMonotonicRisingTrend(tempSeries, 5)) {
      const dedupeKey = buildFaultDedupeKey({
        ownerUid: equipment.ownerUid,
        equipmentId: equipment.equipmentId,
        faultCategory: 'SUSTAINED_THERMAL_RISE_TREND',
        primaryMetric: tempMetricForType,
        dataSource,
      });
      const approachingOrExceeded =
        specs.operatingTempMaxC !== undefined &&
        tempSeries[tempSeries.length - 1] >= specs.operatingTempMaxC * 0.9;
      pushCandidate({
        dedupeKey,
        faultCategory: 'SUSTAINED_THERMAL_RISE_TREND',
        severity: approachingOrExceeded ? 'HIGH' : 'MEDIUM',
        observation: `Sustained monotonic increase in ${tempMetricForType} across the last ${tempSeries.length} readings (${tempSeries[0]} °C -> ${tempSeries[tempSeries.length - 1]} °C, +${round2(
          tempSeries[tempSeries.length - 1] - tempSeries[0]
        )} °C).`,
        supportingEvidence: [
          `Recent ${tempSeries.length} telemetry values for ${tempMetricForType}: [${tempSeries.join(', ')}] °C`,
          `Monitoring run: ${monitoringResult.monitoringId}`,
        ],
        affectedMeasurements: [tempMetricForType],
        detectionMethod: 'TREND_BASED',
        limitations: [
          'Ambient temperature and load profile changes can contribute to monotonic heating; verify site ambient conditions and load history.',
        ],
        safetyGuidance: approachingOrExceeded
          ? SAFETY_ESCALATION_ELECTRICAL
          : SAFETY_NOTICE_STANDARD,
        requiresElectricalBatterySafetyNotice: approachingOrExceeded,
      });
    }

    // C2. BMS cell voltage delta rising trend (trend-only; no invented universal mV ceiling)
    if (equipment.equipmentType === 'Battery Management System') {
      const deltaSeries = recent4
        .map((r) => getNumericMetricFromRecord('Battery Management System', r, 'cellVoltageSummary.deltaMv'))
        .filter((v): v is number => v !== undefined);
      if (deltaSeries.length >= 4 && isMonotonicRisingTrend(deltaSeries, 15)) {
        const dedupeKey = buildFaultDedupeKey({
          ownerUid: equipment.ownerUid,
          equipmentId: equipment.equipmentId,
          faultCategory: 'BMS_CELL_IMBALANCE_DRIFT_TREND',
          primaryMetric: 'cellVoltageSummary.deltaMv',
          dataSource,
        });
        pushCandidate({
          dedupeKey,
          faultCategory: 'BMS_CELL_IMBALANCE_DRIFT_TREND',
          severity: 'MEDIUM',
          observation: `BMS cell voltage spread (deltaMv) rose monotonically across the last ${deltaSeries.length} readings (${deltaSeries[0]} mV -> ${deltaSeries[deltaSeries.length - 1]} mV).`,
          supportingEvidence: [
            `Recent ${deltaSeries.length} cellVoltageSummary.deltaMv readings: [${deltaSeries.join(', ')}] mV`,
            `Monitoring run: ${monitoringResult.monitoringId}`,
          ],
          affectedMeasurements: ['cellVoltageSummary.deltaMv'],
          detectionMethod: 'TREND_BASED',
          limitations: [
            'Detected via monotonic trend increase rather than a universal mV cutoff; compare against the OEM BMS cell balancing tolerance in the manufacturer manual.',
          ],
          safetyGuidance: SAFETY_ESCALATION_ELECTRICAL,
          requiresElectricalBatterySafetyNotice: true,
        });
      }
    }

    // C3. Unusual sudden shift vs historical baseline (only if not already captured by a spec rule for that metric)
    for (const ch of monitoringResult.detectedChanges.filter((c) => c.isUnusual)) {
      const alreadyCovered = candidates.some((c) => c.affectedMeasurements.includes(ch.metric));
      if (alreadyCovered) continue;

      const dedupeKey = buildFaultDedupeKey({
        ownerUid: equipment.ownerUid,
        equipmentId: equipment.equipmentId,
        faultCategory: 'SUDDEN_BASELINE_DEVIATION',
        primaryMetric: ch.metric,
        dataSource,
      });
      pushCandidate({
        dedupeKey,
        faultCategory: 'SUDDEN_BASELINE_DEVIATION',
        severity: 'LOW',
        observation: `Sudden change observed in ${ch.metric}: moved from prior ${ch.previousValue} to ${ch.currentValue} (baseline mean=${ch.baselineMean}, delta=${ch.delta}${
          ch.zScore !== undefined ? `, z-score=${ch.zScore}` : ''
        }).`,
        supportingEvidence: [
          `Monitoring run: ${monitoringResult.monitoringId}`,
          `Telemetry ${latest.telemetryId} (${latest.timestamp}, source=${dataSource})`,
          ch.basis,
        ],
        affectedMeasurements: [ch.metric],
        detectionMethod: 'TREND_BASED',
        limitations: [
          'Statistical baseline shift from a single recent observation may reflect normal irradiance/load steps; wait for repeated readings before escalating as a confirmed fault.',
        ],
        safetyGuidance: SAFETY_NOTICE_STANDARD,
        requiresElectricalBatterySafetyNotice: false,
      });
    }
  }

  // -------------------------------------------------------------------------
  // D. STALE TELEMETRY DETECTION (Rule-Based Operational Visibility Alert)
  // -------------------------------------------------------------------------
  if (monitoringResult.historySummary.isStale) {
    const dedupeKey = buildFaultDedupeKey({
      ownerUid: equipment.ownerUid,
      equipmentId: equipment.equipmentId,
      faultCategory: 'STALE_TELEMETRY_DATA',
      primaryMetric: 'timestamp',
      dataSource,
    });
    pushCandidate({
      dedupeKey,
      faultCategory: 'STALE_TELEMETRY_DATA',
      severity: 'INFORMATIONAL',
      observation: `Latest telemetry for ${equipment.equipmentName} is stale (${monitoringResult.historySummary.ageSeconds}s old, recorded at ${latest.timestamp}).`,
      supportingEvidence: [
        `Monitoring run: ${monitoringResult.monitoringId} at ${monitoringResult.monitoringTimestamp}`,
        `Latest telemetry ${latest.telemetryId} timestamp=${latest.timestamp}`,
      ],
      affectedMeasurements: ['timestamp'],
      detectionMethod: 'RULE_BASED',
      limitations: [
        'Stale telemetry reflects data ingestion recency only; FieldFix AI does not assume a live physical hardware outage from delayed manual or simulated submissions.',
      ],
      safetyGuidance: SAFETY_NOTICE_STANDARD,
      requiresElectricalBatterySafetyNotice: false,
    });
  }

  // Gate 2: If no anomalies were found AND equipment specifications are missing, explicitly return INSUFFICIENT_CONFIGURATION
  if (candidates.length === 0 && monitoringResult.configurationStatus === 'MISSING') {
    return {
      outcomeCode: 'INSUFFICIENT_CONFIGURATION',
      equipmentId: equipment.equipmentId,
      equipmentName: equipment.equipmentName,
      equipmentType: equipment.equipmentType,
      monitoringId: monitoringResult.monitoringId,
      evaluatedAt,
      dataSource,
      isSimulated: monitoringResult.isSimulated,
      candidates: [],
      limitations: [
        ...limitations,
        `Cannot evaluate equipment operating limits because no manufacturer specifications are configured on ${equipment.equipmentName} (missing: ${monitoringResult.missingSpecifications.join(', ')}). Configure OEM specifications via PUT /api/equipment/:id.`,
      ],
      summary: `INSUFFICIENT_CONFIGURATION: Configure manufacturer specifications (${monitoringResult.missingSpecifications.join(', ')}) for ${equipment.equipmentName} before running limit-based fault detection.`,
    };
  }

  if (candidates.length === 0) {
    return {
      outcomeCode: 'NOMINAL',
      equipmentId: equipment.equipmentId,
      equipmentName: equipment.equipmentName,
      equipmentType: equipment.equipmentType,
      monitoringId: monitoringResult.monitoringId,
      evaluatedAt,
      dataSource,
      isSimulated: monitoringResult.isSimulated,
      candidates: [],
      limitations,
      summary: `No supported abnormal conditions detected for ${equipment.equipmentName} based on ${monitoringResult.historySummary.validRecordsCount} valid telemetry record(s) and configured specifications.`,
    };
  }

  return {
    outcomeCode: 'ANOMALIES_DETECTED',
    equipmentId: equipment.equipmentId,
    equipmentName: equipment.equipmentName,
    equipmentType: equipment.equipmentType,
    monitoringId: monitoringResult.monitoringId,
    evaluatedAt,
    dataSource,
    isSimulated: monitoringResult.isSimulated,
    candidates,
    limitations,
    summary: `Detected ${candidates.length} supported abnormal condition(s) on ${equipment.equipmentName} from Monitoring run ${monitoringResult.monitoringId}.`,
  };
}

/**
 * Optional Gemini AI-Assisted Interpretation layer.
 * Explains already-validated deterministic findings in structured JSON without
 * ever inventing readings, limits, confidence percentages, or repair instructions.
 */
async function generateAiInterpretation(params: {
  equipment: MonitoringEquipmentContext;
  monitoringResult: MonitoringResult;
  candidates: CandidateFaultFinding[];
}): Promise<AiFaultInterpretation | null> {
  if (!isGeminiConfigured() || params.candidates.length === 0) {
    return null;
  }

  const evidencePacket = {
    equipment: {
      equipmentId: params.equipment.equipmentId,
      equipmentName: params.equipment.equipmentName,
      equipmentType: params.equipment.equipmentType,
      manufacturer: params.equipment.manufacturer,
      model: params.equipment.model,
      operationalStatus: params.equipment.operationalStatus,
      configuredSpecs: params.equipment.specs,
      missingSpecifications: params.monitoringResult.missingSpecifications,
    },
    monitoring: {
      monitoringId: params.monitoringResult.monitoringId,
      monitoringTimestamp: params.monitoringResult.monitoringTimestamp,
      dataSource: params.monitoringResult.dataSource,
      dataQualityStatus: params.monitoringResult.dataQualityStatus,
      latestTelemetry: params.monitoringResult.latestTelemetry,
      detectedChanges: params.monitoringResult.detectedChanges.slice(0, 6),
      missingMeasurements: params.monitoringResult.missingMeasurements,
      historySummary: params.monitoringResult.historySummary,
    },
    validatedFindings: params.candidates.map((c) => ({
      faultCategory: c.faultCategory,
      severity: c.severity,
      detectionMethod: c.detectionMethod,
      observation: c.observation,
      affectedMeasurements: c.affectedMeasurements,
      supportingEvidence: c.supportingEvidence,
    })),
  };

  const interaction = await withGeminiTimeout(
    ai.interactions.create({
      model: GEMINI_MODELS.reasoning,
      system_instruction: `You are FieldFix AI's Fault Detection Explanation Assistant for Solar PV, Inverters, LFP Batteries, and Battery Management Systems.
STRICT INTEGRITY & SAFETY RULES:
1. Explain ONLY the already-validated telemetry observations and configured specifications supplied in the input JSON.
2. NEVER invent sensor readings, manufacturer operating limits, fault codes, or numerical confidence percentages.
3. NEVER claim a confirmed internal hardware component failure from telemetry alone — frame interpretations strictly as observed patterns and possible considerations requiring qualified verification.
4. Preserve data provenance honestly (clearly mention if dataSource is SIMULATED vs MANUAL_ENTRY vs INGESTED_PAYLOAD).
5. STRICT SAFETY BOUNDARY: NEVER provide electrical repair steps, live troubleshooting instructions, enclosure opening guidance, or battery handling procedures. For electrical or battery anomalies, reinforce keeping clear and escalating to qualified, authorized personnel.`,
      input: `Provide a concise, strictly evidence-grounded JSON interpretation of these validated Fault Detection Agent findings:\n${JSON.stringify(evidencePacket)}`,
      generation_config: { thinking_level: 'low' },
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: {
          type: 'object',
          properties: {
            summary: { type: 'string' },
            patternExplanation: { type: 'string' },
            additionalLimitations: { type: 'array', items: { type: 'string' } },
          },
          required: ['summary', 'patternExplanation', 'additionalLimitations'],
        },
      },
      store: false,
    }),
    30_000,
    'Fault detection explanation'
  );

  const parsed = JSON.parse(interaction.output_text || '{}') as {
    summary?: string;
    patternExplanation?: string;
    additionalLimitations?: string[];
  };

  if (!parsed.summary || !parsed.patternExplanation) {
    return null;
  }

  return {
    summary: String(parsed.summary).slice(0, 600),
    patternExplanation: String(parsed.patternExplanation).slice(0, 1000),
    additionalLimitations: Array.isArray(parsed.additionalLimitations)
      ? parsed.additionalLimitations.map((s) => String(s).slice(0, 260)).slice(0, 5)
      : [],
    modelUsed: GEMINI_MODELS.reasoning,
    disclaimer:
      'AI-assisted pattern explanation derived strictly from validated telemetry and configured specifications; does not override deterministic fault rules.',
  };
}

const SEVERITY_RANK: Record<FaultSeverity, number> = {
  INFORMATIONAL: 0,
  LOW: 1,
  MEDIUM: 2,
  HIGH: 3,
  CRITICAL: 4,
};

export interface FaultDetectionRunOutput {
  runId: string;
  outcomeCode: FaultDetectionOutcomeCode;
  summary: string;
  monitoringResult: MonitoringResult;
  faultEvents: Phase4FaultEvent[];
  createdCount: number;
  updatedCount: number;
  deduplicatedCount: number;
  usedAiInterpretation: boolean;
  aiNotice?: string;
  limitations: string[];
}

/**
 * Full Monitoring Agent -> Fault Detection Agent coordinated handoff:
 * 1. Runs Monitoring Agent for the authorized equipment (retrieving real Firestore telemetry).
 * 2. Feeds the structured MonitoringResult into evaluateFaultCandidates().
 * 3. Optionally attaches structured Gemini AI interpretation when anomalies are supported.
 * 4. Deduplicates against existing unresolved faultEvents in Firestore:
 *    - Updates existing active fault event (incrementing observationCount & refreshing evidence)
 *    - Or creates a new fault event document in /faultEvents/{faultId}
 * 5. Logs agent execution metadata in /agentRuns/{runId}.
 */
export async function runFaultDetectionHandoff(params: {
  idToken: string;
  ownerUid: string;
  equipmentId: string;
  excludeSimulated?: boolean;
  staleThresholdSeconds?: number;
  includeAiInterpretation?: boolean;
}): Promise<FaultDetectionRunOutput | null> {
  const startedAt = Date.now();

  // Step 1: Genuine Monitoring Agent execution & handoff
  const monOutcome = await runMonitoringAgentForEquipment({
    idToken: params.idToken,
    ownerUid: params.ownerUid,
    equipmentId: params.equipmentId,
    excludeSimulated: params.excludeSimulated,
    staleThresholdSeconds: params.staleThresholdSeconds,
    persist: true,
  });

  if (!monOutcome) {
    return null;
  }

  const { equipment, telemetryHistory, monitoringResult } = monOutcome;

  // Step 2: Deterministic Fault Detection evaluation
  const evaluation = evaluateFaultCandidates({
    monitoringResult,
    equipment,
    telemetryHistory,
  });

  // Step 3: Optional AI-assisted explanation (strictly additive; never blocks deterministic detection)
  let aiInterpretation: AiFaultInterpretation | undefined;
  let aiNotice: string | undefined;
  const shouldRunAi =
    params.includeAiInterpretation !== false && evaluation.candidates.length > 0;

  if (shouldRunAi) {
    if (!isGeminiConfigured()) {
      aiNotice =
        'Gemini AI interpretation skipped (GEMINI_API_KEY not configured on server); deterministic fault detection completed normally.';
    } else {
      try {
        const res = await generateAiInterpretation({
          equipment,
          monitoringResult,
          candidates: evaluation.candidates,
        });
        if (res) {
          aiInterpretation = res;
        }
      } catch (aiErr) {
        aiNotice = `AI-assisted interpretation unavailable (${
          aiErr instanceof Error ? aiErr.message.slice(0, 140) : 'upstream error'
        }); deterministic fault events were persisted normally.`;
      }
    }
  }

  // Step 4: Persist deduplicated fault events in /faultEvents/{faultId}
  const persistedFaults: Phase4FaultEvent[] = [];
  let createdCount = 0;
  let updatedCount = 0;

  if (evaluation.candidates.length > 0 && evaluation.dataSource !== 'NONE') {
    const existingDocs = await queryOwnedCollection<Record<string, unknown>>(
      params.idToken,
      'faultEvents',
      params.ownerUid,
      200
    );

    const activeByDedupe = new Map<string, Record<string, unknown>>();
    for (const doc of existingDocs) {
      if (doc.equipmentId !== equipment.equipmentId) continue;
      const evStatus = mapLegacyStatusToEventStatus(
        typeof doc.eventStatus === 'string' ? doc.eventStatus : String(doc.status || '')
      );
      if (evStatus === 'RESOLVED' || evStatus === 'FALSE_POSITIVE') continue;
      if (typeof doc.dedupeKey === 'string' && doc.dedupeKey) {
        activeByDedupe.set(doc.dedupeKey, doc);
      }
    }

    const nowIso = new Date().toISOString();

    for (const cand of evaluation.candidates) {
      const mergedLimitations = Array.from(
        new Set([
          ...cand.limitations,
          ...(aiInterpretation?.additionalLimitations || []),
        ])
      ).slice(0, 8);

      const finalMethod: FaultDetectionMethod = aiInterpretation
        ? 'CORRELATED_WITH_AI_INTERPRETATION'
        : cand.detectionMethod;

      const existingActive = activeByDedupe.get(cand.dedupeKey);

      if (existingActive) {
        // Update existing unresolved fault event instead of spawning a duplicate alert
        const existingId = String(existingActive.faultId || existingActive.id);
        const existingSeverity = normalizeSeverityUppercase(String(existingActive.severity || 'MEDIUM'));
        const nextSeverity =
          SEVERITY_RANK[cand.severity] >= SEVERITY_RANK[existingSeverity]
            ? cand.severity
            : existingSeverity;
        const nextCount =
          (typeof existingActive.observationCount === 'number'
            ? existingActive.observationCount
            : 1) + 1;

        const updateFields: Record<string, unknown> = {
          monitoringId: monitoringResult.monitoringId,
          lastObservedAt: nowIso,
          observationCount: nextCount,
          severity: nextSeverity,
          observation: cand.observation.slice(0, 1000),
          description: cand.observation.slice(0, 1000),
          supportingEvidence: cand.supportingEvidence.slice(0, 12),
          evidence: cand.supportingEvidence.join(' | ').slice(0, 1200),
          affectedMeasurements: cand.affectedMeasurements.slice(0, 8),
          detectionMethod: finalMethod,
          limitations: mergedLimitations,
          safetyGuidance: cand.safetyGuidance.slice(0, 600),
          ...(aiInterpretation ? { aiInterpretation } : {}),
        };

        const updatedDoc = await updateFirestoreDocument<Record<string, unknown>>(
          params.idToken,
          'faultEvents',
          existingId,
          updateFields,
          ['updatedAt']
        );
        updatedCount += 1;
        persistedFaults.push(normalizeStoredFaultEvent(updatedDoc));
      } else {
        // Create new discrete fault event document with deterministic ID
        // If an earlier resolved fault used the base ID, append a short recurrence timestamp tag
        const baseId = buildDeterministicFaultId(cand.dedupeKey);
        const alreadyExistsResolved = existingDocs.some(
          (d) => String(d.faultId || d.id) === baseId
        );
        const faultId = alreadyExistsResolved
          ? buildDeterministicFaultId(cand.dedupeKey, Date.now().toString(36))
          : baseId;

        const newDocPayload: Record<string, unknown> = {
          faultId,
          dedupeKey: cand.dedupeKey,
          ownerUid: params.ownerUid,
          equipmentId: equipment.equipmentId,
          equipmentName: equipment.equipmentName,
          equipmentType: equipment.equipmentType,
          monitoringId: monitoringResult.monitoringId,
          detectedAt: nowIso,
          lastObservedAt: nowIso,
          observationCount: 1,
          faultCategory: cand.faultCategory,
          severity: cand.severity,
          eventStatus: 'OBSERVED',
          status: 'open',
          observation: cand.observation.slice(0, 1000),
          description: cand.observation.slice(0, 1000),
          supportingEvidence: cand.supportingEvidence.slice(0, 12),
          evidence: cand.supportingEvidence.join(' | ').slice(0, 1200),
          affectedMeasurements: cand.affectedMeasurements.slice(0, 8),
          detectionMethod: finalMethod,
          limitations: mergedLimitations,
          safetyGuidance: cand.safetyGuidance.slice(0, 600),
          ...(aiInterpretation ? { aiInterpretation } : {}),
          dataSource: evaluation.dataSource,
          isSimulated: evaluation.isSimulated,
          detectionSource: 'Fault Detection Agent',
        };

        try {
          const createdDoc = await createFirestoreDocument<Record<string, unknown>>(
            params.idToken,
            'faultEvents',
            faultId,
            newDocPayload,
            ['createdAt', 'updatedAt']
          );
          createdCount += 1;
          persistedFaults.push(normalizeStoredFaultEvent(createdDoc));
        } catch (writeErr) {
          // Concurrent idempotency fallback: if another request created the exact same faultId concurrently
          if (writeErr instanceof FirestoreRestError && writeErr.code === 'ALREADY_EXISTS') {
            const retried = await updateFirestoreDocument<Record<string, unknown>>(
              params.idToken,
              'faultEvents',
              faultId,
              {
                monitoringId: monitoringResult.monitoringId,
                lastObservedAt: nowIso,
                observationCount: 2,
                supportingEvidence: cand.supportingEvidence.slice(0, 12),
                evidence: cand.supportingEvidence.join(' | ').slice(0, 1200),
              },
              ['updatedAt']
            );
            updatedCount += 1;
            persistedFaults.push(normalizeStoredFaultEvent(retried));
          } else {
            throw writeErr;
          }
        }
      }
    }
  }

  // Step 5: Record agent execution metadata in /agentRuns/{runId}
  const runId = `run_flt_${Date.now().toString(36)}_${crypto.randomBytes(2).toString('hex')}`;
  await createFirestoreDocument<Record<string, unknown>>(
    params.idToken,
    'agentRuns',
    runId,
    {
      runId,
      ownerUid: params.ownerUid,
      agentName: 'Fault Detection Agent',
      equipmentId: equipment.equipmentId,
      monitoringId: monitoringResult.monitoringId,
      status: 'COMPLETED',
      outcomeCode: evaluation.outcomeCode,
      dataSource: monitoringResult.dataSource,
      recordsAnalyzed: monitoringResult.historySummary.totalRecordsAnalyzed,
      faultsCreated: createdCount,
      faultsUpdated: updatedCount,
      usedAiInterpretation: Boolean(aiInterpretation),
      durationMs: Math.max(1, Date.now() - startedAt),
    },
    ['createdAt']
  ).catch((metaErr) => {
    console.warn('Non-blocking agentRuns metadata write warning:', metaErr);
  });

  return {
    runId,
    outcomeCode: evaluation.outcomeCode,
    summary: evaluation.summary,
    monitoringResult,
    faultEvents: persistedFaults,
    createdCount,
    updatedCount,
    deduplicatedCount: updatedCount,
    usedAiInterpretation: Boolean(aiInterpretation),
    ...(aiNotice ? { aiNotice } : {}),
    limitations: evaluation.limitations,
  };
}

export function normalizeStoredFaultEvent(raw: Record<string, unknown>): Phase4FaultEvent {
  const eventStatus = mapLegacyStatusToEventStatus(
    typeof raw.eventStatus === 'string' ? raw.eventStatus : String(raw.status || '')
  );
  const severity = normalizeSeverityUppercase(String(raw.severity || 'MEDIUM'));
  const dataSource: Phase2DataSource =
    raw.dataSource === 'MANUAL_ENTRY' || raw.dataSource === 'INGESTED_PAYLOAD'
      ? raw.dataSource
      : 'SIMULATED';

  const supportingEvidence = Array.isArray(raw.supportingEvidence)
    ? raw.supportingEvidence.map((e) => String(e))
    : typeof raw.evidence === 'string' && raw.evidence
      ? [raw.evidence]
      : [];

  const affectedMeasurements = Array.isArray(raw.affectedMeasurements)
    ? raw.affectedMeasurements.map((m) => String(m))
    : [];

  const limitations = Array.isArray(raw.limitations)
    ? raw.limitations.map((l) => String(l))
    : [];

  return {
    faultId: String(raw.faultId || raw.id || ''),
    dedupeKey: typeof raw.dedupeKey === 'string' ? raw.dedupeKey : '',
    ownerUid: String(raw.ownerUid || ''),
    equipmentId: String(raw.equipmentId || ''),
    equipmentName: typeof raw.equipmentName === 'string' ? raw.equipmentName : String(raw.equipmentId || ''),
    equipmentType: (typeof raw.equipmentType === 'string'
      ? raw.equipmentType
      : 'Battery Management System') as Phase2EquipmentType,
    monitoringId: typeof raw.monitoringId === 'string' ? raw.monitoringId : '',
    detectedAt: String(raw.detectedAt || raw.createdAt || ''),
    lastObservedAt: String(raw.lastObservedAt || raw.detectedAt || raw.createdAt || ''),
    observationCount: typeof raw.observationCount === 'number' ? raw.observationCount : 1,
    faultCategory: String(raw.faultCategory || 'EQUIPMENT_ANOMALY'),
    severity,
    eventStatus,
    status: mapEventStatusToLegacyStatus(eventStatus),
    observation: String(raw.observation || raw.description || ''),
    supportingEvidence,
    affectedMeasurements,
    detectionMethod: (typeof raw.detectionMethod === 'string'
      ? raw.detectionMethod
      : 'RULE_BASED') as FaultDetectionMethod,
    limitations,
    safetyGuidance:
      typeof raw.safetyGuidance === 'string' && raw.safetyGuidance
        ? raw.safetyGuidance
        : severity === 'CRITICAL' || severity === 'HIGH'
          ? SAFETY_ESCALATION_CRITICAL
          : SAFETY_NOTICE_STANDARD,
    ...(raw.aiInterpretation && typeof raw.aiInterpretation === 'object'
      ? { aiInterpretation: raw.aiInterpretation as AiFaultInterpretation }
      : {}),
    dataSource,
    isSimulated: typeof raw.isSimulated === 'boolean' ? raw.isSimulated : dataSource === 'SIMULATED',
    detectionSource: String(raw.detectionSource || 'Fault Detection Agent'),
    ...(typeof raw.statusReason === 'string' ? { statusReason: raw.statusReason } : {}),
    ...(typeof raw.resolutionEvidence === 'string' ? { resolutionEvidence: raw.resolutionEvidence } : {}),
    createdAt: String(raw.createdAt || ''),
    updatedAt: String(raw.updatedAt || raw.createdAt || ''),
  };
}
