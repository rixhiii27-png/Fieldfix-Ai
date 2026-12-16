import crypto from 'crypto';
import { z } from 'zod';
import {
  DATA_SOURCES,
  EQUIPMENT_TYPES,
  type Phase2DataSource,
  type Phase2EquipmentType,
} from '../validation/phase2Schemas.ts';

export type TelemetryValidationStatus = 'VALID' | 'VALID_WITH_WARNINGS' | 'FLAGGED';

export interface CellVoltageSummary {
  minCellV?: number;
  maxCellV?: number;
  deltaMv?: number;
  cellCount?: number;
}

export interface TemperatureSummary {
  minC?: number;
  maxC?: number;
  avgC?: number;
}

export interface SolarPvReadings {
  voltageV?: number;
  currentA?: number;
  powerW?: number;
  panelTemperatureC?: number;
}

export interface InverterReadings {
  inputVoltageV?: number;
  outputVoltageV?: number;
  outputCurrentA?: number;
  outputPowerW?: number;
  temperatureC?: number;
}

export interface LfpBatteryReadings {
  packVoltageV?: number;
  packCurrentA?: number;
  temperatureC?: number;
  stateOfChargePercent?: number;
}

export interface BmsReadings {
  packVoltageV?: number;
  packCurrentA?: number;
  stateOfChargePercent?: number;
  cellVoltageSummary?: CellVoltageSummary;
  temperatureSummary?: TemperatureSummary;
  bmsStatus?: string;
}

export type EquipmentTelemetryReadings =
  | SolarPvReadings
  | InverterReadings
  | LfpBatteryReadings
  | BmsReadings;

export interface EquipmentSpecBounds {
  nominalVoltageV?: number;
  maxVoltageV?: number;
  ratedPowerKw?: number;
  maxCurrentA?: number;
  operatingTempMinC?: number;
  operatingTempMaxC?: number;
}

export interface NormalizedTelemetryResult {
  telemetryId: string;
  eventId?: string;
  dedupeKey: string;
  equipmentId: string;
  equipmentType: Phase2EquipmentType;
  timestamp: string;
  receivedAt: string;
  dataSource: Phase2DataSource;
  isSimulated: boolean;
  readings: Record<string, unknown>;
  units: Record<string, string>;
  originalUnits?: Record<string, string>;
  originalReadings?: Record<string, unknown>;
  unitConversions: string[];
  validationStatus: TelemetryValidationStatus;
  validationNotes: string[];
  notes?: string;
  // Backward-compatible summary metrics (populated only when directly derivable)
  voltage?: number;
  current?: number;
  temperature?: number;
  power?: number;
  stateOfCharge?: number;
  cellDeltaMv?: number;
}

export interface TelemetryValidationFailure {
  ok: false;
  status: number;
  code: string;
  message: string;
  details?: string[];
}

export interface TelemetryValidationSuccess {
  ok: true;
  normalized: NormalizedTelemetryResult;
}

export type TelemetryValidationOutcome = TelemetryValidationSuccess | TelemetryValidationFailure;

const safeIdRegex = /^[a-zA-Z0-9_-]{1,128}$/;

export const ALLOWED_FIELDS_BY_EQUIPMENT_TYPE: Record<Phase2EquipmentType, readonly string[]> = {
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

export const CANONICAL_UNITS: Record<string, string> = {
  voltageV: 'V',
  currentA: 'A',
  powerW: 'W',
  panelTemperatureC: 'C',
  inputVoltageV: 'V',
  outputVoltageV: 'V',
  outputCurrentA: 'A',
  outputPowerW: 'W',
  temperatureC: 'C',
  packVoltageV: 'V',
  packCurrentA: 'A',
  stateOfChargePercent: '%',
  cellVoltageSummary: 'V/mV',
  temperatureSummary: 'C',
  bmsStatus: 'status',
};

type UnitConverter = {
  canonicalUnit: string;
  convert: (v: number) => number;
  note: (field: string, fromUnit: string, orig: number, conv: number) => string;
};

// Explicit documented unit conversions ONLY. Any other unit string is strictly rejected.
const SUPPORTED_UNIT_CONVERSIONS: Record<string, Record<string, UnitConverter>> = {
  V: {
    V: { canonicalUnit: 'V', convert: (v) => v, note: () => '' },
    mV: {
      canonicalUnit: 'V',
      convert: (v) => round4(v / 1000),
      note: (f, u, o, c) => `${f}: converted ${o} ${u} -> ${c} V (÷1000)`,
    },
    kV: {
      canonicalUnit: 'V',
      convert: (v) => round4(v * 1000),
      note: (f, u, o, c) => `${f}: converted ${o} ${u} -> ${c} V (×1000)`,
    },
  },
  A: {
    A: { canonicalUnit: 'A', convert: (v) => v, note: () => '' },
    mA: {
      canonicalUnit: 'A',
      convert: (v) => round4(v / 1000),
      note: (f, u, o, c) => `${f}: converted ${o} ${u} -> ${c} A (÷1000)`,
    },
  },
  W: {
    W: { canonicalUnit: 'W', convert: (v) => v, note: () => '' },
    kW: {
      canonicalUnit: 'W',
      convert: (v) => round4(v * 1000),
      note: (f, u, o, c) => `${f}: converted ${o} ${u} -> ${c} W (×1000)`,
    },
  },
  C: {
    C: { canonicalUnit: 'C', convert: (v) => v, note: () => '' },
    '°C': { canonicalUnit: 'C', convert: (v) => v, note: () => '' },
    F: {
      canonicalUnit: 'C',
      convert: (v) => round2(((v - 32) * 5) / 9),
      note: (f, u, o, c) => `${f}: converted ${o} °${u} -> ${c} °C`,
    },
    '°F': {
      canonicalUnit: 'C',
      convert: (v) => round2(((v - 32) * 5) / 9),
      note: (f, u, o, c) => `${f}: converted ${o} ${u} -> ${c} °C`,
    },
  },
  '%': {
    '%': { canonicalUnit: '%', convert: (v) => v, note: () => '' },
    percent: { canonicalUnit: '%', convert: (v) => v, note: () => '' },
  },
};

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function round4(n: number): number {
  return Math.round(n * 10000) / 10000;
}

const cellVoltageSummarySchema = z
  .object({
    minCellV: z.number().finite().min(0, 'minCellV cannot be negative.').optional(),
    maxCellV: z.number().finite().min(0, 'maxCellV cannot be negative.').optional(),
    deltaMv: z.number().finite().min(0, 'deltaMv cannot be negative.').optional(),
    cellCount: z.number().int().min(1).max(10000).optional(),
  })
  .strict()
  .refine(
    (s) => Object.keys(s).length > 0,
    'cellVoltageSummary must include at least one valid field (minCellV, maxCellV, deltaMv, cellCount).'
  )
  .refine(
    (s) => s.minCellV === undefined || s.maxCellV === undefined || s.maxCellV >= s.minCellV,
    'cellVoltageSummary.maxCellV cannot be less than minCellV.'
  );

const temperatureSummarySchema = z
  .object({
    minC: z.number().finite().min(-273.15, 'minC cannot be below absolute zero (-273.15 C).').optional(),
    maxC: z.number().finite().min(-273.15, 'maxC cannot be below absolute zero (-273.15 C).').optional(),
    avgC: z.number().finite().min(-273.15, 'avgC cannot be below absolute zero (-273.15 C).').optional(),
  })
  .strict()
  .refine(
    (s) => Object.keys(s).length > 0,
    'temperatureSummary must include at least one valid field (minC, maxC, avgC).'
  )
  .refine(
    (s) => s.minC === undefined || s.maxC === undefined || s.maxC >= s.minC,
    'temperatureSummary.maxC cannot be less than minC.'
  );

const solarPvReadingsSchema = z
  .object({
    voltageV: z.number().finite().min(0, 'voltageV cannot be negative.').optional(),
    currentA: z.number().finite().optional(),
    powerW: z.number().finite().optional(),
    panelTemperatureC: z.number().finite().min(-273.15, 'panelTemperatureC cannot be below absolute zero.').optional(),
  })
  .strict();

const inverterReadingsSchema = z
  .object({
    inputVoltageV: z.number().finite().min(0, 'inputVoltageV cannot be negative.').optional(),
    outputVoltageV: z.number().finite().min(0, 'outputVoltageV cannot be negative.').optional(),
    outputCurrentA: z.number().finite().optional(),
    outputPowerW: z.number().finite().optional(),
    temperatureC: z.number().finite().min(-273.15, 'temperatureC cannot be below absolute zero.').optional(),
  })
  .strict();

const lfpBatteryReadingsSchema = z
  .object({
    packVoltageV: z.number().finite().min(0, 'packVoltageV cannot be negative.').optional(),
    packCurrentA: z.number().finite().optional(),
    temperatureC: z.number().finite().min(-273.15, 'temperatureC cannot be below absolute zero.').optional(),
    stateOfChargePercent: z
      .number()
      .finite()
      .min(0, 'stateOfChargePercent must be between 0 and 100.')
      .max(100, 'stateOfChargePercent must be between 0 and 100.')
      .optional(),
  })
  .strict();

const bmsReadingsSchema = z
  .object({
    packVoltageV: z.number().finite().min(0, 'packVoltageV cannot be negative.').optional(),
    packCurrentA: z.number().finite().optional(),
    stateOfChargePercent: z
      .number()
      .finite()
      .min(0, 'stateOfChargePercent must be between 0 and 100.')
      .max(100, 'stateOfChargePercent must be between 0 and 100.')
      .optional(),
    cellVoltageSummary: cellVoltageSummarySchema.optional(),
    temperatureSummary: temperatureSummarySchema.optional(),
    bmsStatus: z.string().trim().min(1).max(64).optional(),
  })
  .strict();

// Envelope schema supporting Phase 3 structured `{ readings, units, eventId }`
// AND backward-compatible Phase 2 flat payloads (`voltage`, `current`, `temperature`, ...).
const phase3EnvelopeSchema = z
  .object({
    equipmentId: z.string().regex(safeIdRegex, 'Valid equipmentId (1-128 alphanumeric, _ or -) is required.'),
    dataSource: z.enum(DATA_SOURCES, {
      error: `dataSource must be one of: ${DATA_SOURCES.join(', ')}.`,
    }),
    timestamp: z.string().trim().min(8).max(64).optional(),
    eventId: z
      .string()
      .trim()
      .regex(/^[a-zA-Z0-9_.:-]{2,120}$/, 'eventId must be 2-120 alphanumeric, _, ., :, or - characters.')
      .optional(),
    readings: z.record(z.string(), z.unknown()).optional(),
    units: z.record(z.string(), z.string().trim().min(1).max(24)).optional(),
    notes: z.string().trim().max(600).optional(),
    // Legacy Phase 2 flat compatibility keys (mapped into readings when `readings` is omitted)
    voltage: z.number().finite().optional(),
    current: z.number().finite().optional(),
    temperature: z.number().finite().optional(),
    power: z.number().finite().optional(),
    stateOfCharge: z.number().finite().optional(),
    cellDeltaMv: z.number().finite().optional(),
    fanRpm: z.number().finite().optional(),
  })
  .strict();

export function normalizeTimestamp(raw?: string): { ok: true; iso: string } | { ok: false; message: string } {
  const nowMs = Date.now();
  if (raw === undefined) {
    return { ok: true, iso: new Date(nowMs).toISOString() };
  }

  // Enforce strict ISO-8601 shape (date + time) to avoid ambiguous locale strings
  const isoPattern = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,6})?)?(Z|[+-]\d{2}:\d{2})$/;
  if (!isoPattern.test(raw)) {
    return {
      ok: false,
      message: 'timestamp must be a valid ISO-8601 UTC/offset string (e.g. "2026-12-16T10:30:00Z").',
    };
  }

  const parsedMs = Date.parse(raw);
  if (Number.isNaN(parsedMs)) {
    return { ok: false, message: 'timestamp could not be parsed as a valid date.' };
  }

  const minAllowedMs = Date.parse('2000-01-01T00:00:00Z');
  const maxFutureDriftMs = 15 * 60 * 1000; // Allow up to 15 min clock skew
  if (parsedMs < minAllowedMs) {
    return { ok: false, message: 'timestamp cannot be earlier than 2000-01-01T00:00:00Z.' };
  }
  if (parsedMs > nowMs + maxFutureDriftMs) {
    return {
      ok: false,
      message: 'timestamp cannot be more than 15 minutes in the future relative to server UTC time.',
    };
  }

  return { ok: true, iso: new Date(parsedMs).toISOString() };
}

function mapLegacyFlatPayloadToReadings(
  equipmentType: Phase2EquipmentType,
  env: z.infer<typeof phase3EnvelopeSchema>
): { readings: Record<string, unknown>; incompatibleErrors: string[] } {
  const readings: Record<string, unknown> = {};
  const incompatibleErrors: string[] = [];

  const isBatteryOrBms =
    equipmentType === 'LFP Battery' || equipmentType === 'Battery Management System';
  if (!isBatteryOrBms && env.stateOfCharge !== undefined) {
    incompatibleErrors.push(
      `stateOfCharge is incompatible with equipment category "${equipmentType}".`
    );
  }
  if (!isBatteryOrBms && env.cellDeltaMv !== undefined) {
    incompatibleErrors.push(
      `cellDeltaMv is incompatible with equipment category "${equipmentType}".`
    );
  }

  if (equipmentType === 'Solar PV') {
    if (env.voltage !== undefined) readings.voltageV = env.voltage;
    if (env.current !== undefined) readings.currentA = env.current;
    if (env.power !== undefined) readings.powerW = round2(env.power * 1000);
    if (env.temperature !== undefined) readings.panelTemperatureC = env.temperature;
  } else if (equipmentType === 'Inverter') {
    if (env.voltage !== undefined) readings.outputVoltageV = env.voltage;
    if (env.current !== undefined) readings.outputCurrentA = env.current;
    if (env.power !== undefined) readings.outputPowerW = round2(env.power * 1000);
    if (env.temperature !== undefined) readings.temperatureC = env.temperature;
  } else if (equipmentType === 'LFP Battery') {
    if (env.voltage !== undefined) readings.packVoltageV = env.voltage;
    if (env.current !== undefined) readings.packCurrentA = env.current;
    if (env.temperature !== undefined) readings.temperatureC = env.temperature;
    if (env.stateOfCharge !== undefined) readings.stateOfChargePercent = env.stateOfCharge;
  } else {
    if (env.voltage !== undefined) readings.packVoltageV = env.voltage;
    if (env.current !== undefined) readings.packCurrentA = env.current;
    if (env.stateOfCharge !== undefined) readings.stateOfChargePercent = env.stateOfCharge;
    if (env.cellDeltaMv !== undefined) readings.cellVoltageSummary = { deltaMv: env.cellDeltaMv };
    if (env.temperature !== undefined) readings.temperatureSummary = { maxC: env.temperature };
  }

  return { readings, incompatibleErrors };
}

function stableStringify(obj: unknown): string {
  if (obj === null || typeof obj !== 'object') {
    return JSON.stringify(obj);
  }
  if (Array.isArray(obj)) {
    return `[${obj.map(stableStringify).join(',')}]`;
  }
  const keys = Object.keys(obj as Record<string, unknown>).sort();
  return `{${keys
    .map((k) => `${JSON.stringify(k)}:${stableStringify((obj as Record<string, unknown>)[k])}`)
    .join(',')}}`;
}

/**
 * Validates, normalizes units/timestamps, verifies equipment category compatibility,
 * applies only documented equipment specification checks (never invented universal limits),
 * and produces a deterministic deduplication ID for Firestore storage.
 */
export function validateAndNormalizeTelemetry(params: {
  rawBody: unknown;
  ownerUid: string;
  equipmentType: Phase2EquipmentType;
  equipmentSpecs?: EquipmentSpecBounds;
}): TelemetryValidationOutcome {
  const { rawBody, ownerUid, equipmentType, equipmentSpecs } = params;

  if (!EQUIPMENT_TYPES.includes(equipmentType)) {
    return {
      ok: false,
      status: 400,
      code: 'UNSUPPORTED_EQUIPMENT_TYPE',
      message: `Equipment category "${String(equipmentType)}" is not supported.`,
    };
  }

  const envParsed = phase3EnvelopeSchema.safeParse(rawBody);
  if (!envParsed.success) {
    return {
      ok: false,
      status: 400,
      code: 'VALIDATION_ERROR',
      message: 'Telemetry payload failed structural validation.',
      details: envParsed.error.issues.map((i) => `${i.path.join('.') || 'body'}: ${i.message}`),
    };
  }

  const env = envParsed.data;
  const tsCheck = normalizeTimestamp(env.timestamp);
  if (!tsCheck.ok) {
    return {
      ok: false,
      status: 400,
      code: 'INVALID_TIMESTAMP',
      message: tsCheck.message,
    };
  }

  let rawReadings: Record<string, unknown>;
  if (env.readings !== undefined) {
    rawReadings = { ...env.readings };
  } else {
    const mapped = mapLegacyFlatPayloadToReadings(equipmentType, env);
    if (mapped.incompatibleErrors.length > 0) {
      return {
        ok: false,
        status: 400,
        code: 'EQUIPMENT_TYPE_MISMATCH',
        message: mapped.incompatibleErrors.join(' '),
        details: mapped.incompatibleErrors,
      };
    }
    rawReadings = mapped.readings;
  }

  const readingKeys = Object.keys(rawReadings);
  if (readingKeys.length === 0) {
    return {
      ok: false,
      status: 400,
      code: 'EMPTY_READINGS',
      message: `readings must include at least one valid measurement for equipment category "${equipmentType}".`,
    };
  }

  // Verify every field in readings is compatible with this equipment category
  const allowedFields = ALLOWED_FIELDS_BY_EQUIPMENT_TYPE[equipmentType];
  const incompatibleKeys = readingKeys.filter((k) => !allowedFields.includes(k));
  if (incompatibleKeys.length > 0) {
    return {
      ok: false,
      status: 400,
      code: 'EQUIPMENT_TYPE_MISMATCH',
      message: `Incompatible reading field(s) [${incompatibleKeys.join(', ')}] for equipment type "${equipmentType}". Allowed fields: ${allowedFields.join(', ')}.`,
      details: incompatibleKeys.map(
        (k) => `Field "${k}" is not valid for ${equipmentType} telemetry.`
      ),
    };
  }

  // Validate and convert explicit caller units (NEVER silently convert unknown units)
  const normalizedReadings: Record<string, unknown> = { ...rawReadings };
  const unitsOut: Record<string, string> = {};
  const originalUnits: Record<string, string> = {};
  const originalReadings: Record<string, unknown> = {};
  const unitConversions: string[] = [];

  if (env.units) {
    for (const [unitField, suppliedUnit] of Object.entries(env.units)) {
      if (!allowedFields.includes(unitField)) {
        return {
          ok: false,
          status: 400,
          code: 'INVALID_UNIT_FIELD',
          message: `Unit metadata references field "${unitField}" which is not valid for ${equipmentType}.`,
        };
      }
      const canonical = CANONICAL_UNITS[unitField];
      const convertersForKind = canonical ? SUPPORTED_UNIT_CONVERSIONS[canonical] : undefined;
      if (!convertersForKind) {
        if (suppliedUnit !== canonical) {
          return {
            ok: false,
            status: 400,
            code: 'UNSUPPORTED_UNIT',
            message: `Unsupported unit "${suppliedUnit}" for field "${unitField}". Expected "${canonical}".`,
          };
        }
        continue;
      }

      const converter = convertersForKind[suppliedUnit];
      if (!converter) {
        return {
          ok: false,
          status: 400,
          code: 'UNSUPPORTED_UNIT',
          message: `Unknown or unsupported unit "${suppliedUnit}" for "${unitField}". Supported units: ${Object.keys(convertersForKind).join(', ')}. Unknown units are never silently converted.`,
        };
      }

      const currentVal = normalizedReadings[unitField];
      if (typeof currentVal === 'number' && Number.isFinite(currentVal)) {
        const convertedVal = converter.convert(currentVal);
        if (suppliedUnit !== converter.canonicalUnit && suppliedUnit !== '°C' && suppliedUnit !== 'percent') {
          originalUnits[unitField] = suppliedUnit;
          originalReadings[unitField] = currentVal;
          normalizedReadings[unitField] = convertedVal;
          const noteText = converter.note(unitField, suppliedUnit, currentVal, convertedVal);
          if (noteText) unitConversions.push(noteText);
        }
      }
    }
  }

  // Validate normalized readings against category-specific Zod schema
  const categorySchema =
    equipmentType === 'Solar PV'
      ? solarPvReadingsSchema
      : equipmentType === 'Inverter'
        ? inverterReadingsSchema
        : equipmentType === 'LFP Battery'
          ? lfpBatteryReadingsSchema
          : bmsReadingsSchema;

  const schemaResult = categorySchema.safeParse(normalizedReadings);

  if (!schemaResult.success) {
    return {
      ok: false,
      status: 400,
      code: 'VALIDATION_ERROR',
      message: `Telemetry readings failed validation for "${equipmentType}".`,
      details: schemaResult.error.issues.map((issue) => `readings.${issue.path.join('.')}: ${issue.message}`),
    };
  }

  const validatedReadings: Record<string, unknown> = { ...(schemaResult.data as Record<string, unknown>) };

  // Compute canonical powerW for Solar PV if voltageV + currentA are present and powerW omitted
  if (
    equipmentType === 'Solar PV' &&
    typeof validatedReadings.voltageV === 'number' &&
    typeof validatedReadings.currentA === 'number' &&
    validatedReadings.powerW === undefined
  ) {
    validatedReadings.powerW = round2(validatedReadings.voltageV * validatedReadings.currentA);
  }

  // Compute BMS cell deltaMv if minCellV and maxCellV are both present and deltaMv omitted
  if (equipmentType === 'Battery Management System' && validatedReadings.cellVoltageSummary) {
    const cvs = { ...(validatedReadings.cellVoltageSummary as CellVoltageSummary) };
    if (
      cvs.minCellV !== undefined &&
      cvs.maxCellV !== undefined &&
      cvs.deltaMv === undefined
    ) {
      cvs.deltaMv = round2((cvs.maxCellV - cvs.minCellV) * 1000);
      validatedReadings.cellVoltageSummary = cvs;
    }
  }

  // Populate canonical unit metadata for every present reading
  for (const key of Object.keys(validatedReadings)) {
    if (CANONICAL_UNITS[key]) {
      unitsOut[key] = CANONICAL_UNITS[key];
    }
  }

  // Specification-based range validation ONLY against documented equipment specs (no invented universal limits)
  const validationNotes: string[] = [];
  let validationStatus: TelemetryValidationStatus = 'VALID';

  const specs = equipmentSpecs || {};
  const primaryVoltage = extractPrimaryVoltage(equipmentType, validatedReadings);
  const primaryCurrent = extractPrimaryCurrent(equipmentType, validatedReadings);
  const primaryPowerW = extractPrimaryPowerW(equipmentType, validatedReadings);
  const primaryTempC = extractPrimaryTempC(equipmentType, validatedReadings);

  if (specs.maxVoltageV !== undefined && primaryVoltage !== undefined && primaryVoltage > specs.maxVoltageV) {
    validationStatus = 'FLAGGED';
    validationNotes.push(
      `Measured voltage (${primaryVoltage} V) exceeds configured equipment maxVoltageV (${specs.maxVoltageV} V).`
    );
  } else if (
    specs.nominalVoltageV !== undefined &&
    specs.nominalVoltageV > 0 &&
    primaryVoltage !== undefined &&
    primaryVoltage > specs.nominalVoltageV * 1.25
  ) {
    validationStatus = 'VALID_WITH_WARNINGS';
    validationNotes.push(
      `Measured voltage (${primaryVoltage} V) is >25% above configured nominalVoltageV (${specs.nominalVoltageV} V).`
    );
  }

  if (
    specs.maxCurrentA !== undefined &&
    primaryCurrent !== undefined &&
    Math.abs(primaryCurrent) > specs.maxCurrentA
  ) {
    validationStatus = 'FLAGGED';
    validationNotes.push(
      `Measured current (${primaryCurrent} A) exceeds configured equipment maxCurrentA (${specs.maxCurrentA} A).`
    );
  }

  if (
    specs.ratedPowerKw !== undefined &&
    specs.ratedPowerKw > 0 &&
    primaryPowerW !== undefined &&
    Math.abs(primaryPowerW) > specs.ratedPowerKw * 1000 * 1.15
  ) {
    validationStatus = 'FLAGGED';
    validationNotes.push(
      `Measured power (${round2(primaryPowerW / 1000)} kW) exceeds 115% of configured ratedPowerKw (${specs.ratedPowerKw} kW).`
    );
  }

  if (specs.operatingTempMaxC !== undefined && primaryTempC !== undefined && primaryTempC > specs.operatingTempMaxC) {
    validationStatus = 'FLAGGED';
    validationNotes.push(
      `Measured temperature (${primaryTempC} °C) exceeds configured operatingTempMaxC (${specs.operatingTempMaxC} °C).`
    );
  }
  if (specs.operatingTempMinC !== undefined && primaryTempC !== undefined && primaryTempC < specs.operatingTempMinC) {
    validationStatus = 'FLAGGED';
    validationNotes.push(
      `Measured temperature (${primaryTempC} °C) is below configured operatingTempMinC (${specs.operatingTempMinC} °C).`
    );
  }

  if (unitConversions.length > 0 && validationStatus === 'VALID') {
    validationNotes.push(...unitConversions);
  }

  // Deterministic deduplication key:
  // - If caller passes eventId -> dedupe on (ownerUid, equipmentId, eventId)
  // - Otherwise -> dedupe on exact (ownerUid, equipmentId, timestamp, dataSource, canonical readings)
  const dedupeSeed = env.eventId
    ? `evt:${ownerUid}:${env.equipmentId}:${env.eventId}`
    : `fp:${ownerUid}:${env.equipmentId}:${tsCheck.iso}:${env.dataSource}:${stableStringify(validatedReadings)}`;
  const dedupeKey = crypto.createHash('sha256').update(dedupeSeed).digest('hex').slice(0, 24);
  const telemetryId = env.eventId ? `tel_evt_${dedupeKey}` : `tel_fp_${dedupeKey}`;

  const receivedAt = new Date().toISOString();
  const stateOfCharge =
    typeof validatedReadings.stateOfChargePercent === 'number'
      ? validatedReadings.stateOfChargePercent
      : undefined;
  const cellDeltaMv =
    validatedReadings.cellVoltageSummary &&
    typeof (validatedReadings.cellVoltageSummary as CellVoltageSummary).deltaMv === 'number'
      ? (validatedReadings.cellVoltageSummary as CellVoltageSummary).deltaMv
      : undefined;

  return {
    ok: true,
    normalized: {
      telemetryId,
      ...(env.eventId ? { eventId: env.eventId } : {}),
      dedupeKey,
      equipmentId: env.equipmentId,
      equipmentType,
      timestamp: tsCheck.iso,
      receivedAt,
      dataSource: env.dataSource,
      isSimulated: env.dataSource === 'SIMULATED',
      readings: validatedReadings,
      units: unitsOut,
      ...(Object.keys(originalUnits).length > 0 ? { originalUnits, originalReadings } : {}),
      unitConversions,
      validationStatus,
      validationNotes,
      ...(env.notes ? { notes: env.notes } : {}),
      ...(primaryVoltage !== undefined ? { voltage: primaryVoltage } : {}),
      ...(primaryCurrent !== undefined ? { current: primaryCurrent } : {}),
      ...(primaryTempC !== undefined ? { temperature: primaryTempC } : {}),
      ...(primaryPowerW !== undefined ? { power: round4(primaryPowerW / 1000) } : {}),
      ...(stateOfCharge !== undefined ? { stateOfCharge } : {}),
      ...(cellDeltaMv !== undefined ? { cellDeltaMv } : {}),
    },
  };
}

function extractPrimaryVoltage(type: Phase2EquipmentType, r: Record<string, unknown>): number | undefined {
  if (type === 'Solar PV' && typeof r.voltageV === 'number') return r.voltageV;
  if (type === 'Inverter') {
    if (typeof r.outputVoltageV === 'number') return r.outputVoltageV;
    if (typeof r.inputVoltageV === 'number') return r.inputVoltageV;
  }
  if ((type === 'LFP Battery' || type === 'Battery Management System') && typeof r.packVoltageV === 'number') {
    return r.packVoltageV;
  }
  return undefined;
}

function extractPrimaryCurrent(type: Phase2EquipmentType, r: Record<string, unknown>): number | undefined {
  if (type === 'Solar PV' && typeof r.currentA === 'number') return r.currentA;
  if (type === 'Inverter' && typeof r.outputCurrentA === 'number') return r.outputCurrentA;
  if ((type === 'LFP Battery' || type === 'Battery Management System') && typeof r.packCurrentA === 'number') {
    return r.packCurrentA;
  }
  return undefined;
}

function extractPrimaryPowerW(type: Phase2EquipmentType, r: Record<string, unknown>): number | undefined {
  if (type === 'Solar PV' && typeof r.powerW === 'number') return r.powerW;
  if (type === 'Inverter' && typeof r.outputPowerW === 'number') return r.outputPowerW;
  if (
    (type === 'LFP Battery' || type === 'Battery Management System') &&
    typeof r.packVoltageV === 'number' &&
    typeof r.packCurrentA === 'number'
  ) {
    return round2(r.packVoltageV * r.packCurrentA);
  }
  return undefined;
}

function extractPrimaryTempC(type: Phase2EquipmentType, r: Record<string, unknown>): number | undefined {
  if (type === 'Solar PV' && typeof r.panelTemperatureC === 'number') return r.panelTemperatureC;
  if ((type === 'Inverter' || type === 'LFP Battery') && typeof r.temperatureC === 'number') {
    return r.temperatureC;
  }
  if (type === 'Battery Management System' && r.temperatureSummary) {
    const ts = r.temperatureSummary as TemperatureSummary;
    if (typeof ts.maxC === 'number') return ts.maxC;
    if (typeof ts.avgC === 'number') return ts.avgC;
    if (typeof ts.minC === 'number') return ts.minC;
  }
  return undefined;
}

/**
 * Projects equipment-specific reading fields when ?fields=a,b is provided on retrieval APIs.
 * Rejects any requested field name that does not belong to the target equipment category.
 */
export function parseRequestedReadingFields(
  equipmentType: Phase2EquipmentType,
  rawFieldsParam?: string
): { ok: true; fields: string[] | null } | { ok: false; message: string } {
  if (!rawFieldsParam || !rawFieldsParam.trim()) {
    return { ok: true, fields: null };
  }
  const requested = Array.from(
    new Set(
      rawFieldsParam
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
    )
  );
  if (requested.length === 0) {
    return { ok: true, fields: null };
  }
  const allowed = ALLOWED_FIELDS_BY_EQUIPMENT_TYPE[equipmentType];
  const invalid = requested.filter((f) => !allowed.includes(f));
  if (invalid.length > 0) {
    return {
      ok: false,
      message: `Invalid field selection [${invalid.join(', ')}] for equipment type "${equipmentType}". Allowed fields: ${allowed.join(', ')}.`,
    };
  }
  return { ok: true, fields: requested };
}

export function normalizeStoredTelemetryRecord(
  raw: Record<string, unknown>,
  fallbackType: Phase2EquipmentType,
  selectedFields: string[] | null = null
) {
  const equipmentType =
    typeof raw.equipmentType === 'string' && EQUIPMENT_TYPES.includes(raw.equipmentType as Phase2EquipmentType)
      ? (raw.equipmentType as Phase2EquipmentType)
      : fallbackType;

  const dataSource =
    typeof raw.dataSource === 'string' && DATA_SOURCES.includes(raw.dataSource as Phase2DataSource)
      ? (raw.dataSource as Phase2DataSource)
      : 'SIMULATED';

  let readings: Record<string, unknown> =
    raw.readings && typeof raw.readings === 'object' && !Array.isArray(raw.readings)
      ? { ...(raw.readings as Record<string, unknown>) }
      : deriveReadingsFromLegacyDoc(raw, equipmentType);

  let units: Record<string, string> =
    raw.units && typeof raw.units === 'object' && !Array.isArray(raw.units)
      ? { ...(raw.units as Record<string, string>) }
      : buildUnitsForReadings(readings);

  if (selectedFields && selectedFields.length > 0) {
    const projectedReadings: Record<string, unknown> = {};
    const projectedUnits: Record<string, string> = {};
    for (const f of selectedFields) {
      if (readings[f] !== undefined) {
        projectedReadings[f] = readings[f];
      }
      if (units[f] !== undefined) {
        projectedUnits[f] = units[f];
      }
    }
    readings = projectedReadings;
    units = projectedUnits;
  }

  return {
    telemetryId: String(raw.telemetryId || raw.id || ''),
    ...(typeof raw.eventId === 'string' ? { eventId: raw.eventId } : {}),
    ownerUid: String(raw.ownerUid || ''),
    equipmentId: String(raw.equipmentId || ''),
    equipmentType,
    timestamp: String(raw.timestamp || raw.createdAt || ''),
    receivedAt: String(raw.receivedAt || raw.createdAt || ''),
    createdAt: String(raw.createdAt || ''),
    dataSource,
    isSimulated: typeof raw.isSimulated === 'boolean' ? raw.isSimulated : dataSource === 'SIMULATED',
    readings,
    units,
    ...(Array.isArray(raw.unitConversions) && raw.unitConversions.length > 0
      ? { unitConversions: raw.unitConversions }
      : {}),
    ...(raw.originalUnits && typeof raw.originalUnits === 'object'
      ? { originalUnits: raw.originalUnits }
      : {}),
    ...(raw.originalReadings && typeof raw.originalReadings === 'object'
      ? { originalReadings: raw.originalReadings }
      : {}),
    validationStatus:
      raw.validationStatus === 'FLAGGED' || raw.validationStatus === 'VALID_WITH_WARNINGS'
        ? raw.validationStatus
        : 'VALID',
    validationNotes: Array.isArray(raw.validationNotes) ? raw.validationNotes : [],
    ...(typeof raw.notes === 'string' ? { notes: raw.notes } : {}),
    // Keep Phase 2 flat summary fields for existing UI tables
    ...(typeof raw.voltage === 'number' ? { voltage: raw.voltage } : {}),
    ...(typeof raw.current === 'number' ? { current: raw.current } : {}),
    ...(typeof raw.temperature === 'number' ? { temperature: raw.temperature } : {}),
    ...(typeof raw.power === 'number' ? { power: raw.power } : {}),
    ...(typeof raw.stateOfCharge === 'number' ? { stateOfCharge: raw.stateOfCharge } : {}),
    ...(typeof raw.cellDeltaMv === 'number' ? { cellDeltaMv: raw.cellDeltaMv } : {}),
  };
}

function deriveReadingsFromLegacyDoc(
  raw: Record<string, unknown>,
  equipmentType: Phase2EquipmentType
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (equipmentType === 'Solar PV') {
    if (typeof raw.voltage === 'number') out.voltageV = raw.voltage;
    if (typeof raw.current === 'number') out.currentA = raw.current;
    if (typeof raw.power === 'number') out.powerW = round2(raw.power * 1000);
    if (typeof raw.temperature === 'number') out.panelTemperatureC = raw.temperature;
  } else if (equipmentType === 'Inverter') {
    if (typeof raw.voltage === 'number') out.outputVoltageV = raw.voltage;
    if (typeof raw.current === 'number') out.outputCurrentA = raw.current;
    if (typeof raw.power === 'number') out.outputPowerW = round2(raw.power * 1000);
    if (typeof raw.temperature === 'number') out.temperatureC = raw.temperature;
  } else if (equipmentType === 'LFP Battery') {
    if (typeof raw.voltage === 'number') out.packVoltageV = raw.voltage;
    if (typeof raw.current === 'number') out.packCurrentA = raw.current;
    if (typeof raw.temperature === 'number') out.temperatureC = raw.temperature;
    if (typeof raw.stateOfCharge === 'number') out.stateOfChargePercent = raw.stateOfCharge;
  } else {
    if (typeof raw.voltage === 'number') out.packVoltageV = raw.voltage;
    if (typeof raw.current === 'number') out.packCurrentA = raw.current;
    if (typeof raw.stateOfCharge === 'number') out.stateOfChargePercent = raw.stateOfCharge;
    if (typeof raw.cellDeltaMv === 'number') out.cellVoltageSummary = { deltaMv: raw.cellDeltaMv };
    if (typeof raw.temperature === 'number') out.temperatureSummary = { maxC: raw.temperature };
  }
  return out;
}

function buildUnitsForReadings(readings: Record<string, unknown>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const k of Object.keys(readings)) {
    if (CANONICAL_UNITS[k]) out[k] = CANONICAL_UNITS[k];
  }
  return out;
}
