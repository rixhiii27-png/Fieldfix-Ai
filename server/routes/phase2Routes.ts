import crypto from 'crypto';
import { Router, type Request, type Response } from 'express';
import { requireFirebaseAuth } from '../middleware/firebaseAuth.ts';
import { createRateLimiter } from '../middleware/rateLimit.ts';
import {
  createFirestoreDocument,
  FirestoreRestError,
  getFirestoreDocument,
  queryOwnedCollection,
  updateFirestoreDocument,
} from '../services/firestoreRest.ts';
import {
  ALLOWED_FIELDS_BY_EQUIPMENT_TYPE,
  normalizeStoredTelemetryRecord,
  parseRequestedReadingFields,
  validateAndNormalizeTelemetry,
} from '../services/telemetryValidation.ts';
import {
  createEquipmentSchema,
  mapCategoryToEquipmentType,
  mapDataSourceToProvenance,
  mapEquipmentTypeToCategory,
  mapOperationalToHealth,
  mapProvenanceToDataSource,
  paginationQuerySchema,
  telemetryQuerySchema,
  updateEquipmentSchema,
  updateEquipmentStatusSchema,
  type Phase2EquipmentType,
} from '../validation/phase2Schemas.ts';

const safeIdRegex = /^[a-zA-Z0-9_-]{1,128}$/;
const STALE_READING_THRESHOLD_SECONDS = 300; // 5 minutes: readings older than this are marked stale

function sanitizeId(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120);
}

function sendError(res: Response, err: unknown) {
  if (err instanceof FirestoreRestError) {
    return res.status(err.status).json({
      error: {
        code: err.code,
        message: err.message,
      },
    });
  }
  console.error('[Phase 2 API Error]', err);
  return res.status(500).json({
    error: {
      code: 'INTERNAL_SERVER_ERROR',
      message: 'An unexpected error occurred while processing the request.',
    },
  });
}

function normalizeEquipmentRecord(raw: Record<string, unknown>) {
  const equipmentType =
    typeof raw.equipmentType === 'string'
      ? (raw.equipmentType as Phase2EquipmentType)
      : mapCategoryToEquipmentType(typeof raw.category === 'string' ? raw.category : undefined);

  const dataSource =
    typeof raw.dataSource === 'string'
      ? raw.dataSource
      : mapProvenanceToDataSource(typeof raw.provenance === 'string' ? raw.provenance : undefined);

  const equipmentName =
    typeof raw.equipmentName === 'string'
      ? raw.equipmentName
      : typeof raw.name === 'string'
        ? raw.name
        : 'Unnamed Equipment';

  const operationalStatus =
    typeof raw.operationalStatus === 'string'
      ? raw.operationalStatus
      : raw.healthStatus === 'critical'
        ? 'critical'
        : raw.healthStatus === 'warning'
          ? 'warning'
          : 'operational';

  return {
    equipmentId: String(raw.equipmentId || raw.id || ''),
    ownerUid: String(raw.ownerUid || ''),
    siteId: typeof raw.siteId === 'string' ? raw.siteId : undefined,
    assetCode:
      typeof raw.assetCode === 'string'
        ? raw.assetCode
        : String(raw.equipmentId || raw.id || '').toUpperCase().slice(0, 16),
    equipmentName,
    equipmentType,
    category:
      typeof raw.category === 'string' ? raw.category : mapEquipmentTypeToCategory(equipmentType),
    manufacturer: typeof raw.manufacturer === 'string' ? raw.manufacturer : 'Unspecified OEM',
    model: typeof raw.model === 'string' ? raw.model : 'Standard Unit',
    installationLocation:
      typeof raw.installationLocation === 'string'
        ? raw.installationLocation
        : 'Helios West Solar & BESS Park',
    nominalVoltageV: typeof raw.nominalVoltageV === 'number' ? raw.nominalVoltageV : undefined,
    maxVoltageV: typeof raw.maxVoltageV === 'number' ? raw.maxVoltageV : undefined,
    ratedPowerKw: typeof raw.ratedPowerKw === 'number' ? raw.ratedPowerKw : undefined,
    maxCurrentA: typeof raw.maxCurrentA === 'number' ? raw.maxCurrentA : undefined,
    operatingTempMinC: typeof raw.operatingTempMinC === 'number' ? raw.operatingTempMinC : undefined,
    operatingTempMaxC: typeof raw.operatingTempMaxC === 'number' ? raw.operatingTempMaxC : undefined,
    operationalStatus,
    statusReason: typeof raw.statusReason === 'string' ? raw.statusReason : undefined,
    healthStatus:
      typeof raw.healthStatus === 'string'
        ? raw.healthStatus
        : mapOperationalToHealth(
            operationalStatus as 'operational' | 'warning' | 'critical' | 'offline' | 'maintenance'
          ),
    dataSource,
    isSimulated: dataSource === 'SIMULATED',
    provenance:
      typeof raw.provenance === 'string'
        ? raw.provenance
        : mapDataSourceToProvenance(dataSource as 'SIMULATED' | 'MANUAL_ENTRY' | 'INGESTED_PAYLOAD'),
    supportedTelemetryFields: [...ALLOWED_FIELDS_BY_EQUIPMENT_TYPE[equipmentType]],
    createdAt: typeof raw.createdAt === 'string' ? raw.createdAt : new Date().toISOString(),
    updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : new Date().toISOString(),
  };
}

function sortByDateDesc<T>(items: T[], getDate: (item: T) => string | undefined): T[] {
  return [...items].sort((a, b) => {
    const ta = Date.parse(getDate(a) || '') || 0;
    const tb = Date.parse(getDate(b) || '') || 0;
    return tb - ta;
  });
}

function sortByDateAsc<T>(items: T[], getDate: (item: T) => string | undefined): T[] {
  return [...items].sort((a, b) => {
    const ta = Date.parse(getDate(a) || '') || 0;
    const tb = Date.parse(getDate(b) || '') || 0;
    return ta - tb;
  });
}

function computeFreshness(timestampIso: string) {
  const tsMs = Date.parse(timestampIso);
  if (Number.isNaN(tsMs)) {
    return { ageSeconds: null, isStale: true, freshnessNotice: 'Timestamp unavailable.' };
  }
  const ageSeconds = Math.max(0, Math.round((Date.now() - tsMs) / 1000));
  const isStale = ageSeconds > STALE_READING_THRESHOLD_SECONDS;
  const freshnessNotice = isStale
    ? `Stale reading (${ageSeconds}s old; exceeds ${STALE_READING_THRESHOLD_SECONDS}s recency window — not live streaming hardware).`
    : `Recorded ${ageSeconds}s ago.`;
  return { ageSeconds, isStale, freshnessNotice };
}

export function createPhase2Router(): Router {
  const router = Router();

  const equipmentWriteLimiter = createRateLimiter({
    windowMs: 60_000,
    maxRequests: 30,
    keyPrefix: 'eq_write',
    message: 'Too many equipment write requests in the last minute. Please try again shortly.',
  });

  const telemetryIngestLimiter = createRateLimiter({
    windowMs: 60_000,
    maxRequests: 60,
    keyPrefix: 'tel_ingest',
    message: 'Telemetry ingestion rate limit exceeded (60 readings/min per user). Please retry shortly.',
  });

  // ---------------------------------------------------------------------------
  // GET /api/auth/me — Retrieve or bootstrap authenticated user profile
  // ---------------------------------------------------------------------------
  router.get('/auth/me', requireFirebaseAuth, async (req: Request, res: Response) => {
    const user = req.firebaseUser!;
    try {
      let profile = await getFirestoreDocument<Record<string, unknown>>(
        user.idToken,
        'users',
        user.uid
      );

      if (!profile) {
        profile = await createFirestoreDocument<Record<string, unknown>>(
          user.idToken,
          'users',
          user.uid,
          {
            uid: user.uid,
            email: user.email.slice(0, 254),
            displayName: user.displayName.slice(0, 120),
            role: 'technician',
            displayPersona: 'manager',
            activeSiteId: sanitizeId(`site_helios_${user.uid.slice(0, 10)}`),
          },
          ['createdAt', 'updatedAt']
        );
      }

      return res.json({
        user: {
          uid: String(profile.uid || user.uid),
          displayName: String(profile.displayName || user.displayName),
          email: String(profile.email || user.email),
          role: typeof profile.role === 'string' ? profile.role : 'technician',
          displayPersona: profile.displayPersona === 'technician' ? 'technician' : 'manager',
          activeSiteId: typeof profile.activeSiteId === 'string' ? profile.activeSiteId : undefined,
          createdAt: profile.createdAt,
          updatedAt: profile.updatedAt,
        },
      });
    } catch (err) {
      return sendError(res, err);
    }
  });

  // ---------------------------------------------------------------------------
  // GET /api/equipment — List caller-owned equipment with pagination & filters
  // ---------------------------------------------------------------------------
  router.get('/equipment', requireFirebaseAuth, async (req: Request, res: Response) => {
    const user = req.firebaseUser!;
    const pageParsed = paginationQuerySchema.safeParse(req.query);
    if (!pageParsed.success) {
      return res.status(400).json({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Invalid pagination parameters.',
          details: pageParsed.error.issues,
        },
      });
    }

    const { limit, offset } = pageParsed.data;
    const typeFilter = typeof req.query.equipmentType === 'string' ? req.query.equipmentType.trim() : '';
    const sourceFilter = typeof req.query.dataSource === 'string' ? req.query.dataSource.trim() : '';
    const statusFilter = typeof req.query.operationalStatus === 'string' ? req.query.operationalStatus.trim() : '';
    const excludeSimulated = req.query.excludeSimulated === 'true';

    try {
      const rawDocs = await queryOwnedCollection<Record<string, unknown>>(
        user.idToken,
        'equipment',
        user.uid,
        250
      );

      let items = rawDocs.map(normalizeEquipmentRecord);
      if (typeFilter) {
        items = items.filter((item) => item.equipmentType === typeFilter);
      }
      if (sourceFilter) {
        items = items.filter((item) => item.dataSource === sourceFilter);
      }
      if (statusFilter) {
        items = items.filter((item) => item.operationalStatus === statusFilter);
      }
      if (excludeSimulated) {
        items = items.filter((item) => item.dataSource !== 'SIMULATED');
      }
      items = sortByDateDesc(items, (i) => i.updatedAt || i.createdAt);

      const total = items.length;
      const paged = items.slice(offset, offset + limit);

      return res.json({
        equipment: paged,
        pagination: {
          limit,
          offset,
          total,
          hasMore: offset + paged.length < total,
        },
      });
    } catch (err) {
      return sendError(res, err);
    }
  });

  // ---------------------------------------------------------------------------
  // POST /api/equipment — Register new equipment record in Firestore
  // ---------------------------------------------------------------------------
  router.post(
    '/equipment',
    requireFirebaseAuth,
    equipmentWriteLimiter,
    async (req: Request, res: Response) => {
      const user = req.firebaseUser!;
      const parsed = createEquipmentSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({
          error: {
            code: 'VALIDATION_ERROR',
            message: 'Invalid equipment registration payload.',
            details: parsed.error.issues,
          },
        });
      }

      const input = parsed.data;
      const equipmentId = sanitizeId(
        input.equipmentId ||
          `eq_${user.uid.slice(0, 8)}_${Date.now().toString(36)}_${crypto.randomBytes(2).toString('hex')}`
      );
      const assetCode = (
        input.assetCode ||
        `${input.equipmentType
          .split(' ')
          .map((w) => w[0])
          .join('')
          .toUpperCase()}-${Date.now().toString().slice(-4)}`
      ).slice(0, 48);

      const category = mapEquipmentTypeToCategory(input.equipmentType);
      const provenance = mapDataSourceToProvenance(input.dataSource);
      const healthStatus = mapOperationalToHealth(input.operationalStatus);

      try {
        const created = await createFirestoreDocument<Record<string, unknown>>(
          user.idToken,
          'equipment',
          equipmentId,
          {
            equipmentId,
            ownerUid: user.uid,
            siteId: input.siteId || sanitizeId(`site_helios_${user.uid.slice(0, 10)}`),
            assetCode,
            name: input.equipmentName,
            equipmentName: input.equipmentName,
            category,
            equipmentType: input.equipmentType,
            manufacturer: input.manufacturer,
            model: input.model,
            installationLocation: input.installationLocation,
            ...(input.nominalVoltageV !== undefined ? { nominalVoltageV: input.nominalVoltageV } : {}),
            ...(input.maxVoltageV !== undefined ? { maxVoltageV: input.maxVoltageV } : {}),
            ...(input.ratedPowerKw !== undefined ? { ratedPowerKw: input.ratedPowerKw } : {}),
            ...(input.maxCurrentA !== undefined ? { maxCurrentA: input.maxCurrentA } : {}),
            ...(input.operatingTempMinC !== undefined ? { operatingTempMinC: input.operatingTempMinC } : {}),
            ...(input.operatingTempMaxC !== undefined ? { operatingTempMaxC: input.operatingTempMaxC } : {}),
            healthStatus,
            operationalStatus: input.operationalStatus,
            ...(input.statusReason ? { statusReason: input.statusReason } : {}),
            provenance,
            dataSource: input.dataSource,
          },
          ['createdAt', 'updatedAt']
        );

        return res.status(201).json({
          equipment: normalizeEquipmentRecord(created),
        });
      } catch (err) {
        return sendError(res, err);
      }
    }
  );

  // ---------------------------------------------------------------------------
  // GET /api/equipment/:id — Retrieve single equipment record (ownership checked)
  // ---------------------------------------------------------------------------
  router.get('/equipment/:id', requireFirebaseAuth, async (req: Request, res: Response) => {
    const user = req.firebaseUser!;
    const equipmentId = String(req.params.id || '');
    if (!safeIdRegex.test(equipmentId)) {
      return res.status(400).json({
        error: {
          code: 'INVALID_ID',
          message: 'Equipment ID format is invalid.',
        },
      });
    }

    try {
      const doc = await getFirestoreDocument<Record<string, unknown>>(
        user.idToken,
        'equipment',
        equipmentId
      );
      if (!doc) {
        return res.status(404).json({
          error: {
            code: 'NOT_FOUND',
            message: 'Equipment record not found.',
          },
        });
      }
      if (doc.ownerUid !== user.uid) {
        return res.status(403).json({
          error: {
            code: 'FORBIDDEN',
            message: 'You do not have permission to access this equipment record.',
          },
        });
      }

      return res.json({
        equipment: normalizeEquipmentRecord(doc),
      });
    } catch (err) {
      return sendError(res, err);
    }
  });

  // ---------------------------------------------------------------------------
  // PUT /api/equipment/:id — Update equipment record (ownership + schema validated)
  // ---------------------------------------------------------------------------
  router.put(
    '/equipment/:id',
    requireFirebaseAuth,
    equipmentWriteLimiter,
    async (req: Request, res: Response) => {
      const user = req.firebaseUser!;
      const equipmentId = String(req.params.id || '');
      if (!safeIdRegex.test(equipmentId)) {
        return res.status(400).json({
          error: {
            code: 'INVALID_ID',
            message: 'Equipment ID format is invalid.',
          },
        });
      }

      const parsed = updateEquipmentSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({
          error: {
            code: 'VALIDATION_ERROR',
            message: 'Invalid equipment update payload.',
            details: parsed.error.issues,
          },
        });
      }

      try {
        const existing = await getFirestoreDocument<Record<string, unknown>>(
          user.idToken,
          'equipment',
          equipmentId
        );
        if (!existing) {
          return res.status(404).json({
            error: {
              code: 'NOT_FOUND',
              message: 'Equipment record not found.',
            },
          });
        }
        if (existing.ownerUid !== user.uid) {
          return res.status(403).json({
            error: {
              code: 'FORBIDDEN',
              message: 'You do not have permission to update this equipment record.',
            },
          });
        }

        const input = parsed.data;
        const updatePayload: Record<string, unknown> = {};
        if (input.equipmentName !== undefined) {
          updatePayload.equipmentName = input.equipmentName;
          updatePayload.name = input.equipmentName;
        }
        if (input.equipmentType !== undefined) {
          updatePayload.equipmentType = input.equipmentType;
          updatePayload.category = mapEquipmentTypeToCategory(input.equipmentType);
        }
        if (input.manufacturer !== undefined) updatePayload.manufacturer = input.manufacturer;
        if (input.model !== undefined) updatePayload.model = input.model;
        if (input.installationLocation !== undefined) {
          updatePayload.installationLocation = input.installationLocation;
        }
        if (input.nominalVoltageV !== undefined) updatePayload.nominalVoltageV = input.nominalVoltageV;
        if (input.maxVoltageV !== undefined) updatePayload.maxVoltageV = input.maxVoltageV;
        if (input.ratedPowerKw !== undefined) updatePayload.ratedPowerKw = input.ratedPowerKw;
        if (input.maxCurrentA !== undefined) updatePayload.maxCurrentA = input.maxCurrentA;
        if (input.operatingTempMinC !== undefined) updatePayload.operatingTempMinC = input.operatingTempMinC;
        if (input.operatingTempMaxC !== undefined) updatePayload.operatingTempMaxC = input.operatingTempMaxC;
        if (input.operationalStatus !== undefined) {
          updatePayload.operationalStatus = input.operationalStatus;
          updatePayload.healthStatus = mapOperationalToHealth(input.operationalStatus);
        }
        if (input.statusReason !== undefined) updatePayload.statusReason = input.statusReason;
        if (input.dataSource !== undefined) {
          updatePayload.dataSource = input.dataSource;
          updatePayload.provenance = mapDataSourceToProvenance(input.dataSource);
        }

        const updated = await updateFirestoreDocument<Record<string, unknown>>(
          user.idToken,
          'equipment',
          equipmentId,
          updatePayload,
          ['updatedAt']
        );

        return res.json({
          equipment: normalizeEquipmentRecord(updated),
        });
      } catch (err) {
        return sendError(res, err);
      }
    }
  );

  // ---------------------------------------------------------------------------
  // PATCH /api/equipment/:id/status — Update equipment operational status
  // ---------------------------------------------------------------------------
  router.patch(
    '/equipment/:id/status',
    requireFirebaseAuth,
    equipmentWriteLimiter,
    async (req: Request, res: Response) => {
      const user = req.firebaseUser!;
      const equipmentId = String(req.params.id || '');
      if (!safeIdRegex.test(equipmentId)) {
        return res.status(400).json({
          error: {
            code: 'INVALID_ID',
            message: 'Equipment ID format is invalid.',
          },
        });
      }

      const parsed = updateEquipmentStatusSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({
          error: {
            code: 'VALIDATION_ERROR',
            message: 'Invalid operational status payload.',
            details: parsed.error.issues,
          },
        });
      }

      try {
        const existing = await getFirestoreDocument<Record<string, unknown>>(
          user.idToken,
          'equipment',
          equipmentId
        );
        if (!existing) {
          return res.status(404).json({
            error: {
              code: 'NOT_FOUND',
              message: 'Equipment record not found.',
            },
          });
        }
        if (existing.ownerUid !== user.uid) {
          return res.status(403).json({
            error: {
              code: 'FORBIDDEN',
              message: 'You do not have permission to update this equipment status.',
            },
          });
        }

        const updatePayload: Record<string, unknown> = {
          operationalStatus: parsed.data.operationalStatus,
          healthStatus: mapOperationalToHealth(parsed.data.operationalStatus),
        };
        if (parsed.data.statusReason !== undefined) {
          updatePayload.statusReason = parsed.data.statusReason;
        }

        const updated = await updateFirestoreDocument<Record<string, unknown>>(
          user.idToken,
          'equipment',
          equipmentId,
          updatePayload,
          ['updatedAt']
        );

        return res.json({
          equipment: normalizeEquipmentRecord(updated),
          statusUpdatedAt: updated.updatedAt,
        });
      } catch (err) {
        return sendError(res, err);
      }
    }
  );

  // ---------------------------------------------------------------------------
  // POST /api/telemetry — Phase 3 Validated, Normalized Telemetry Ingestion
  // ---------------------------------------------------------------------------
  router.post(
    '/telemetry',
    requireFirebaseAuth,
    telemetryIngestLimiter,
    async (req: Request, res: Response) => {
      const user = req.firebaseUser!;
      const rawEquipmentId =
        req.body && typeof req.body === 'object' && typeof req.body.equipmentId === 'string'
          ? req.body.equipmentId.trim()
          : '';

      if (!safeIdRegex.test(rawEquipmentId)) {
        return res.status(400).json({
          error: {
            code: 'INVALID_EQUIPMENT_ID',
            message: 'A valid equipmentId (1-128 alphanumeric, _ or - characters) is required.',
          },
        });
      }

      try {
        // 1. Authorize access & verify target equipment exists
        const equipmentDoc = await getFirestoreDocument<Record<string, unknown>>(
          user.idToken,
          'equipment',
          rawEquipmentId
        );
        if (!equipmentDoc) {
          return res.status(404).json({
            error: {
              code: 'EQUIPMENT_NOT_FOUND',
              message: `Equipment '${rawEquipmentId}' was not found.`,
            },
          });
        }
        if (equipmentDoc.ownerUid !== user.uid) {
          return res.status(403).json({
            error: {
              code: 'FORBIDDEN',
              message: 'You do not have permission to ingest telemetry for this equipment.',
            },
          });
        }

        const normalizedEq = normalizeEquipmentRecord(equipmentDoc);

        // 2. Validate payload, equipment-type compatibility, units, timestamps, and spec bounds
        const outcome = validateAndNormalizeTelemetry({
          rawBody: req.body,
          ownerUid: user.uid,
          equipmentType: normalizedEq.equipmentType,
          equipmentSpecs: {
            nominalVoltageV: normalizedEq.nominalVoltageV,
            maxVoltageV: normalizedEq.maxVoltageV,
            ratedPowerKw: normalizedEq.ratedPowerKw,
            maxCurrentA: normalizedEq.maxCurrentA,
            operatingTempMinC: normalizedEq.operatingTempMinC,
            operatingTempMaxC: normalizedEq.operatingTempMaxC,
          },
        });

        if (!outcome.ok) {
          return res.status(outcome.status).json({
            error: {
              code: outcome.code,
              message: outcome.message,
              ...(outcome.details ? { details: outcome.details } : {}),
            },
          });
        }

        const n = outcome.normalized;

        // 3. Persist as a discrete document in /telemetry/{telemetryId}
        // Firestore precondition (exists: false) guarantees atomic duplicate detection
        const docPayload: Record<string, unknown> = {
          telemetryId: n.telemetryId,
          ...(n.eventId ? { eventId: n.eventId } : {}),
          ownerUid: user.uid,
          equipmentId: n.equipmentId,
          equipmentType: n.equipmentType,
          timestamp: n.timestamp,
          receivedAt: n.receivedAt,
          dataSource: n.dataSource,
          isSimulated: n.isSimulated,
          readings: n.readings,
          units: n.units,
          ...(n.originalUnits ? { originalUnits: n.originalUnits } : {}),
          ...(n.originalReadings ? { originalReadings: n.originalReadings } : {}),
          ...(n.unitConversions.length > 0 ? { unitConversions: n.unitConversions } : {}),
          validationStatus: n.validationStatus,
          ...(n.validationNotes.length > 0 ? { validationNotes: n.validationNotes } : {}),
          ...(n.notes ? { notes: n.notes } : {}),
          ...(n.voltage !== undefined ? { voltage: n.voltage } : {}),
          ...(n.current !== undefined ? { current: n.current } : {}),
          ...(n.temperature !== undefined ? { temperature: n.temperature } : {}),
          ...(n.power !== undefined ? { power: n.power } : {}),
          ...(n.stateOfCharge !== undefined ? { stateOfCharge: n.stateOfCharge } : {}),
          ...(n.cellDeltaMv !== undefined ? { cellDeltaMv: n.cellDeltaMv } : {}),
        };

        try {
          const saved = await createFirestoreDocument<Record<string, unknown>>(
            user.idToken,
            'telemetry',
            n.telemetryId,
            docPayload,
            ['createdAt']
          );

          return res.status(201).json({
            telemetry: normalizeStoredTelemetryRecord(saved, normalizedEq.equipmentType),
            dataSourceNotice:
              n.dataSource === 'SIMULATED'
                ? 'Stored as SIMULATED telemetry (isolated from production data; not a live hardware connection).'
                : n.dataSource === 'MANUAL_ENTRY'
                  ? 'Stored as MANUAL_ENTRY inspection telemetry.'
                  : 'Stored as INGESTED_PAYLOAD telemetry (validated HTTP payload).',
          });
        } catch (writeErr) {
          if (writeErr instanceof FirestoreRestError && writeErr.code === 'ALREADY_EXISTS') {
            const existingDup = await getFirestoreDocument<Record<string, unknown>>(
              user.idToken,
              'telemetry',
              n.telemetryId
            ).catch(() => null);

            return res.status(409).json({
              error: {
                code: 'DUPLICATE_TELEMETRY',
                message: n.eventId
                  ? `Duplicate telemetry rejected: eventId "${n.eventId}" has already been ingested for equipment "${n.equipmentId}".`
                  : `Duplicate telemetry rejected: an identical reading at "${n.timestamp}" has already been stored for equipment "${n.equipmentId}".`,
                existingTelemetryId: n.telemetryId,
                existingReceivedAt: existingDup?.receivedAt || existingDup?.createdAt || null,
              },
            });
          }
          throw writeErr;
        }
      } catch (err) {
        return sendError(res, err);
      }
    }
  );

  // Helper shared by /telemetry, /latest, and /history
  async function loadAuthorizedEquipmentAndReadings(
    req: Request,
    res: Response
  ): Promise<{
    equipment: ReturnType<typeof normalizeEquipmentRecord>;
    readings: ReturnType<typeof normalizeStoredTelemetryRecord>[];
    query: {
      limit: number;
      offset: number;
      from?: string;
      to?: string;
      dataSource?: string;
      excludeSimulated?: boolean;
      order?: 'asc' | 'desc';
    };
  } | null> {
    const user = req.firebaseUser!;
    const equipmentId = String(req.params.id || '');
    if (!safeIdRegex.test(equipmentId)) {
      res.status(400).json({
        error: { code: 'INVALID_ID', message: 'Equipment ID format is invalid.' },
      });
      return null;
    }

    const qParsed = telemetryQuerySchema.safeParse(req.query);
    if (!qParsed.success) {
      res.status(400).json({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Invalid telemetry query parameters.',
          details: qParsed.error.issues,
        },
      });
      return null;
    }

    const equipmentDoc = await getFirestoreDocument<Record<string, unknown>>(
      user.idToken,
      'equipment',
      equipmentId
    );
    if (!equipmentDoc) {
      res.status(404).json({
        error: { code: 'EQUIPMENT_NOT_FOUND', message: 'Equipment record not found.' },
      });
      return null;
    }
    if (equipmentDoc.ownerUid !== user.uid) {
      res.status(403).json({
        error: {
          code: 'FORBIDDEN',
          message: 'You do not have permission to access telemetry for this equipment.',
        },
      });
      return null;
    }

    const equipment = normalizeEquipmentRecord(equipmentDoc);
    const fieldsParsed = parseRequestedReadingFields(equipment.equipmentType, qParsed.data.fields);
    if (!fieldsParsed.ok) {
      res.status(400).json({
        error: { code: 'INVALID_FIELD_SELECTION', message: fieldsParsed.message },
      });
      return null;
    }

    // Bounded fetch (max 300 docs) scoped strictly to caller's ownerUid so Firestore rules enforce ownership
    const rawReadings = await queryOwnedCollection<Record<string, unknown>>(
      user.idToken,
      'telemetry',
      user.uid,
      300
    );

    const fromMs = qParsed.data.from ? Date.parse(qParsed.data.from) : null;
    const toMs = qParsed.data.to ? Date.parse(qParsed.data.to) : null;

    const filtered = rawReadings
      .filter((r) => r.equipmentId === equipmentId)
      .map((r) => normalizeStoredTelemetryRecord(r, equipment.equipmentType, fieldsParsed.fields))
      .filter((r) => {
        if (qParsed.data.dataSource && r.dataSource !== qParsed.data.dataSource) return false;
        if (qParsed.data.excludeSimulated && r.isSimulated) return false;
        const tsMs = Date.parse(r.timestamp || r.createdAt || '');
        if (fromMs !== null && (!Number.isFinite(tsMs) || tsMs < fromMs)) return false;
        if (toMs !== null && (!Number.isFinite(tsMs) || tsMs > toMs)) return false;
        return true;
      });

    return {
      equipment,
      readings: filtered,
      query: qParsed.data,
    };
  }

  // ---------------------------------------------------------------------------
  // GET /api/equipment/:id/telemetry — Retrieve telemetry with filtering, field selection & pagination
  // ---------------------------------------------------------------------------
  router.get('/equipment/:id/telemetry', requireFirebaseAuth, async (req: Request, res: Response) => {
    try {
      const loaded = await loadAuthorizedEquipmentAndReadings(req, res);
      if (!loaded) return;

      const { equipment, readings, query } = loaded;
      const ordered =
        query.order === 'asc'
          ? sortByDateAsc(readings, (r) => r.timestamp || r.createdAt)
          : sortByDateDesc(readings, (r) => r.timestamp || r.createdAt);

      const total = ordered.length;
      const paged = ordered.slice(query.offset, query.offset + query.limit);
      const newest = sortByDateDesc(readings, (r) => r.timestamp || r.createdAt)[0] || null;

      return res.json({
        equipmentId: equipment.equipmentId,
        equipmentType: equipment.equipmentType,
        latestTimestamp: newest ? newest.timestamp : null,
        freshness: newest ? computeFreshness(newest.timestamp) : null,
        telemetry: paged,
        pagination: {
          limit: query.limit,
          offset: query.offset,
          total,
          hasMore: query.offset + paged.length < total,
        },
      });
    } catch (err) {
      return sendError(res, err);
    }
  });

  // ---------------------------------------------------------------------------
  // GET /api/equipment/:id/latest — Retrieve latest valid reading with freshness & dataSource
  // ---------------------------------------------------------------------------
  router.get('/equipment/:id/latest', requireFirebaseAuth, async (req: Request, res: Response) => {
    try {
      const loaded = await loadAuthorizedEquipmentAndReadings(req, res);
      if (!loaded) return;

      const { equipment, readings } = loaded;
      const orderedDesc = sortByDateDesc(readings, (r) => r.timestamp || r.createdAt);
      const latest = orderedDesc[0] || null;

      if (!latest) {
        return res.json({
          equipmentId: equipment.equipmentId,
          equipmentName: equipment.equipmentName,
          equipmentType: equipment.equipmentType,
          operationalStatus: equipment.operationalStatus,
          latest: null,
          freshness: null,
          message: 'No stored telemetry readings available for this equipment yet.',
        });
      }

      return res.json({
        equipmentId: equipment.equipmentId,
        equipmentName: equipment.equipmentName,
        equipmentType: equipment.equipmentType,
        operationalStatus: equipment.operationalStatus,
        dataSource: latest.dataSource,
        isSimulated: latest.isSimulated,
        timestamp: latest.timestamp,
        receivedAt: latest.receivedAt,
        freshness: computeFreshness(latest.timestamp),
        latest,
      });
    } catch (err) {
      return sendError(res, err);
    }
  });

  // ---------------------------------------------------------------------------
  // GET /api/equipment/:id/history — Retrieve chronological historical telemetry records
  // ---------------------------------------------------------------------------
  router.get('/equipment/:id/history', requireFirebaseAuth, async (req: Request, res: Response) => {
    try {
      const loaded = await loadAuthorizedEquipmentAndReadings(req, res);
      if (!loaded) return;

      const { equipment, readings, query } = loaded;
      const chronological =
        query.order === 'desc'
          ? sortByDateDesc(readings, (r) => r.timestamp || r.createdAt)
          : sortByDateAsc(readings, (r) => r.timestamp || r.createdAt);

      const total = chronological.length;
      const paged = chronological.slice(query.offset, query.offset + query.limit);

      return res.json({
        equipmentId: equipment.equipmentId,
        equipmentName: equipment.equipmentName,
        equipmentType: equipment.equipmentType,
        order: query.order || 'asc',
        timeRange: {
          from: query.from || null,
          to: query.to || null,
        },
        history: paged,
        pagination: {
          limit: query.limit,
          offset: query.offset,
          total,
          hasMore: query.offset + paged.length < total,
        },
      });
    } catch (err) {
      return sendError(res, err);
    }
  });

  // NOTE: /api/fault-events, /api/fault-events/:faultId, and /api/fault-events/:faultId/status
  // are served by createPhase4Router() in server/routes/phase4Routes.ts to avoid duplicate routes.

  // ---------------------------------------------------------------------------
  // GET /api/maintenance-history — Retrieve immutable maintenance history records
  // ---------------------------------------------------------------------------
  router.get('/maintenance-history', requireFirebaseAuth, async (req: Request, res: Response) => {
    const user = req.firebaseUser!;
    const pageParsed = paginationQuerySchema.safeParse(req.query);
    if (!pageParsed.success) {
      return res.status(400).json({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Invalid pagination parameters.',
          details: pageParsed.error.issues,
        },
      });
    }

    const { limit, offset } = pageParsed.data;
    const equipmentFilter = typeof req.query.equipmentId === 'string' ? req.query.equipmentId.trim() : '';
    const workOrderFilter = typeof req.query.workOrderId === 'string' ? req.query.workOrderId.trim() : '';

    try {
      let records = await queryOwnedCollection<Record<string, unknown>>(
        user.idToken,
        'maintenanceHistory',
        user.uid,
        250
      );

      if (equipmentFilter) {
        records = records.filter((r) => r.equipmentId === equipmentFilter);
      }
      if (workOrderFilter) {
        records = records.filter((r) => r.workOrderId === workOrderFilter);
      }

      records = sortByDateDesc(records, (r) => String(r.createdAt || ''));

      const total = records.length;
      const paged = records.slice(offset, offset + limit);

      return res.json({
        maintenanceHistory: paged,
        pagination: {
          limit,
          offset,
          total,
          hasMore: offset + paged.length < total,
        },
      });
    } catch (err) {
      return sendError(res, err);
    }
  });

  return router;
}
