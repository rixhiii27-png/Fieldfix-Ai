import { z } from 'zod';

export const EQUIPMENT_TYPES = [
  'Solar PV',
  'Inverter',
  'LFP Battery',
  'Battery Management System',
] as const;

export type Phase2EquipmentType = (typeof EQUIPMENT_TYPES)[number];

export const DATA_SOURCES = ['SIMULATED', 'MANUAL_ENTRY', 'INGESTED_PAYLOAD'] as const;
export type Phase2DataSource = (typeof DATA_SOURCES)[number];

export const OPERATIONAL_STATUSES = [
  'operational',
  'warning',
  'critical',
  'offline',
  'maintenance',
] as const;

const safeIdRegex = /^[a-zA-Z0-9_-]{1,128}$/;

export function mapEquipmentTypeToCategory(
  equipmentType: Phase2EquipmentType
): 'solar_array' | 'solar_inverter' | 'lfp_battery' | 'bms_cabinet' {
  switch (equipmentType) {
    case 'Solar PV':
      return 'solar_array';
    case 'Inverter':
      return 'solar_inverter';
    case 'LFP Battery':
      return 'lfp_battery';
    case 'Battery Management System':
      return 'bms_cabinet';
  }
}

export function mapCategoryToEquipmentType(category?: string): Phase2EquipmentType {
  switch (category) {
    case 'solar_array':
      return 'Solar PV';
    case 'solar_inverter':
      return 'Inverter';
    case 'lfp_battery':
      return 'LFP Battery';
    case 'bms_cabinet':
    default:
      return 'Battery Management System';
  }
}

export function mapDataSourceToProvenance(
  source: Phase2DataSource
): 'simulated' | 'manual' | 'hardware_payload' {
  switch (source) {
    case 'SIMULATED':
      return 'simulated';
    case 'MANUAL_ENTRY':
      return 'manual';
    case 'INGESTED_PAYLOAD':
      return 'hardware_payload';
  }
}

export function mapProvenanceToDataSource(provenance?: string): Phase2DataSource {
  switch (provenance) {
    case 'manual':
      return 'MANUAL_ENTRY';
    case 'hardware_payload':
      return 'INGESTED_PAYLOAD';
    case 'simulated':
    default:
      return 'SIMULATED';
  }
}

export function mapOperationalToHealth(
  opStatus: (typeof OPERATIONAL_STATUSES)[number]
): 'nominal' | 'warning' | 'critical' {
  if (opStatus === 'critical' || opStatus === 'offline') return 'critical';
  if (opStatus === 'warning' || opStatus === 'maintenance') return 'warning';
  return 'nominal';
}

export const createEquipmentSchema = z
  .object({
    equipmentId: z.string().regex(safeIdRegex, 'equipmentId must be 1-128 alphanumeric, underscore, or hyphen chars.').optional(),
    siteId: z.string().regex(safeIdRegex, 'siteId must be a valid identifier.').optional(),
    assetCode: z.string().trim().min(1).max(48).optional(),
    equipmentName: z.string().trim().min(2, 'equipmentName must be at least 2 characters.').max(140),
    equipmentType: z.enum(EQUIPMENT_TYPES),
    manufacturer: z.string().trim().min(1, 'manufacturer is required.').max(120),
    model: z.string().trim().min(1, 'model is required.').max(120),
    installationLocation: z.string().trim().min(1, 'installationLocation is required.').max(180),
    nominalVoltageV: z.number().finite().min(0).max(5000).optional(),
    maxVoltageV: z.number().finite().min(0).max(5000).optional(),
    ratedPowerKw: z.number().finite().min(0).max(100000).optional(),
    maxCurrentA: z.number().finite().min(0).max(20000).optional(),
    operatingTempMinC: z.number().finite().min(-100).max(150).optional(),
    operatingTempMaxC: z.number().finite().min(-100).max(250).optional(),
    operationalStatus: z.enum(OPERATIONAL_STATUSES).default('operational'),
    statusReason: z.string().trim().max(300).optional(),
    dataSource: z.enum(DATA_SOURCES).default('MANUAL_ENTRY'),
  })
  .strict()
  .refine(
    (eq) =>
      eq.operatingTempMinC === undefined ||
      eq.operatingTempMaxC === undefined ||
      eq.operatingTempMaxC >= eq.operatingTempMinC,
    { message: 'operatingTempMaxC must be greater than or equal to operatingTempMinC.' }
  )
  .refine(
    (eq) =>
      eq.nominalVoltageV === undefined ||
      eq.maxVoltageV === undefined ||
      eq.maxVoltageV >= eq.nominalVoltageV,
    { message: 'maxVoltageV must be greater than or equal to nominalVoltageV.' }
  );

export const updateEquipmentSchema = z
  .object({
    equipmentName: z.string().trim().min(2).max(140).optional(),
    equipmentType: z.enum(EQUIPMENT_TYPES).optional(),
    manufacturer: z.string().trim().min(1).max(120).optional(),
    model: z.string().trim().min(1).max(120).optional(),
    installationLocation: z.string().trim().min(1).max(180).optional(),
    nominalVoltageV: z.number().finite().min(0).max(5000).optional(),
    maxVoltageV: z.number().finite().min(0).max(5000).optional(),
    ratedPowerKw: z.number().finite().min(0).max(100000).optional(),
    maxCurrentA: z.number().finite().min(0).max(20000).optional(),
    operatingTempMinC: z.number().finite().min(-100).max(150).optional(),
    operatingTempMaxC: z.number().finite().min(-100).max(250).optional(),
    operationalStatus: z.enum(OPERATIONAL_STATUSES).optional(),
    statusReason: z.string().trim().max(300).optional(),
    dataSource: z.enum(DATA_SOURCES).optional(),
  })
  .strict()
  .refine((obj) => Object.keys(obj).length > 0, {
    message: 'At least one updatable equipment field must be provided.',
  })
  .refine(
    (eq) =>
      eq.operatingTempMinC === undefined ||
      eq.operatingTempMaxC === undefined ||
      eq.operatingTempMaxC >= eq.operatingTempMinC,
    { message: 'operatingTempMaxC must be greater than or equal to operatingTempMinC.' }
  );

export const updateEquipmentStatusSchema = z
  .object({
    operationalStatus: z.enum(OPERATIONAL_STATUSES),
    statusReason: z.string().trim().min(1).max(300).optional(),
  })
  .strict();

export const createTelemetrySchema = z
  .object({
    equipmentId: z.string().regex(safeIdRegex, 'Valid equipmentId is required.'),
    timestamp: z
      .string()
      .trim()
      .refine((v) => !Number.isNaN(Date.parse(v)), 'timestamp must be a valid ISO-8601 date string.')
      .optional(),
    voltage: z.number().finite().min(0, 'voltage must be >= 0 V.').max(2500, 'voltage exceeds safe bound (2500 V).'),
    current: z.number().finite().min(-2000, 'current below bound (-2000 A).').max(5000, 'current exceeds bound (5000 A).'),
    temperature: z.number().finite().min(-50, 'temperature below -50 C.').max(200, 'temperature above 200 C.'),
    power: z.number().finite().min(-10000).max(50000).optional(),
    stateOfCharge: z.number().finite().min(0, 'stateOfCharge must be 0-100%.').max(100, 'stateOfCharge must be 0-100%.').optional(),
    cellDeltaMv: z.number().finite().min(0).max(2000).optional(),
    fanRpm: z.number().finite().min(0).max(15000).optional(),
    dataSource: z.enum(DATA_SOURCES),
    notes: z.string().trim().max(600).optional(),
  })
  .strict();

export const paginationQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(25),
  offset: z.coerce.number().int().min(0).max(1000).default(0),
});

export const telemetryQuerySchema = z
  .object({
    limit: z.coerce.number().int().min(1).max(100).default(25),
    offset: z.coerce.number().int().min(0).max(1000).default(0),
    from: z
      .string()
      .trim()
      .refine((v) => !Number.isNaN(Date.parse(v)), 'from must be a valid ISO-8601 date string.')
      .optional(),
    to: z
      .string()
      .trim()
      .refine((v) => !Number.isNaN(Date.parse(v)), 'to must be a valid ISO-8601 date string.')
      .optional(),
    dataSource: z.enum(DATA_SOURCES).optional(),
    excludeSimulated: z
      .union([z.literal('true'), z.literal('false'), z.boolean()])
      .transform((v) => v === true || v === 'true')
      .optional(),
    fields: z.string().trim().max(300).optional(),
    order: z.enum(['asc', 'desc']).optional(),
  })
  .refine(
    (q) => !q.from || !q.to || Date.parse(q.from) <= Date.parse(q.to),
    { message: '"from" timestamp must be earlier than or equal to "to" timestamp.' }
  );

export function validateEquipmentTypeTelemetryFields(
  equipmentType: Phase2EquipmentType,
  payload: z.infer<typeof createTelemetrySchema>
): string[] {
  const errors: string[] = [];
  const supportsBatteryMetrics =
    equipmentType === 'LFP Battery' || equipmentType === 'Battery Management System';

  if (!supportsBatteryMetrics && payload.stateOfCharge !== undefined) {
    errors.push(
      `stateOfCharge is only applicable to LFP Battery or Battery Management System equipment (not ${equipmentType}).`
    );
  }
  if (!supportsBatteryMetrics && payload.cellDeltaMv !== undefined) {
    errors.push(
      `cellDeltaMv is only applicable to LFP Battery or Battery Management System equipment (not ${equipmentType}).`
    );
  }
  return errors;
}

export function evaluateTelemetryValidationStatus(
  equipmentType: Phase2EquipmentType,
  reading: { temperature: number; cellDeltaMv?: number; fanRpm?: number }
): 'VALID' | 'FLAGGED' {
  if (
    (equipmentType === 'LFP Battery' || equipmentType === 'Battery Management System') &&
    (reading.temperature >= 48 ||
      (reading.cellDeltaMv !== undefined && reading.cellDeltaMv >= 45) ||
      (reading.fanRpm !== undefined && reading.fanRpm > 0 && reading.fanRpm < 1450))
  ) {
    return 'FLAGGED';
  }
  if (equipmentType === 'Inverter' && reading.temperature >= 74) {
    return 'FLAGGED';
  }
  return 'VALID';
}
