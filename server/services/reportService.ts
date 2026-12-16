import crypto from 'crypto';
import { ai, extractGeminiErrorMessage, GEMINI_MODELS, isGeminiConfigured, withGeminiTimeout } from '../gemini.ts';
import {
  createFirestoreDocument,
  getFirestoreDocument,
  queryOwnedCollection,
} from './firestoreRest.ts';
import {
  fetchOwnedOperationalDataset,
  getExecutiveAnalytics,
  type Phase10ReportType,
} from './executiveAnalyticsService.ts';
import { buildEquipmentContextFromDoc, type NormalizedTelemetryItem } from './monitoringAgent.ts';
import { normalizeStoredFaultEvent } from './faultDetectionAgent.ts';
import { normalizeStoredDiagnosticReport } from './diagnosticAgent.ts';
import { normalizeStoredRecommendation } from './maintenanceAgent.ts';
import { normalizeStoredMaintenanceHistory, normalizeStoredWorkOrder } from './workOrderService.ts';
import { normalizeStoredTelemetryRecord } from './telemetryValidation.ts';
import {
  computeEquipmentHealthAssessment,
  computeEquipmentTrendAnalytics,
} from './predictiveAnalyticsService.ts';
import {
  generateAndStoreReportPdf,
  resolveAuthorizedPdfFilePath,
  type PdfChartSeries,
  type ReportPdfDocumentInput,
} from './pdfReportGenerator.ts';
import type { Phase2DataSource } from '../validation/phase2Schemas.ts';

export interface GenerateReportInput {
  idToken: string;
  ownerUid: string;
  generatedBy: string;
  reportType: Phase10ReportType;
  equipmentId?: string;
  faultId?: string;
  workOrderId?: string;
  from?: string;
  to?: string;
  includeAiSummary?: boolean;
  excludeSimulated?: boolean;
  customTitle?: string;
  simulatePdfFailure?: boolean;
}

export interface StoredOperationalReport {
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
  reportPayload: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
}

const REPORT_TITLES: Record<Phase10ReportType, string> = {
  EQUIPMENT_HEALTH_REPORT: 'Equipment Health Intelligence Report',
  FAULT_INVESTIGATION_REPORT: 'Fault Investigation & Diagnostic Report',
  PREVENTIVE_MAINTENANCE_REPORT: 'Preventive Maintenance & Compliance Report',
  COMPLETED_WORK_ORDER_REPORT: 'Completed Work Order Verification Report',
  TELEMETRY_ANALYSIS_REPORT: 'Telemetry & Trend Analysis Report',
  PERIODIC_MAINTENANCE_SUMMARY: 'Periodic Maintenance Operations Summary',
  EXECUTIVE_OPERATIONAL_REPORT: 'Executive Operational Intelligence Report',
};

function parseDateFilter(iso?: string, isEnd?: boolean): number | null {
  if (!iso || !iso.trim()) return null;
  const raw = iso.trim();
  const parsed = /^\d{4}-\d{2}-\d{2}$/.test(raw)
    ? Date.parse(`${raw}T${isEnd ? '23:59:59.999Z' : '00:00:00.000Z'}`)
    : Date.parse(raw);
  return Number.isFinite(parsed) ? parsed : null;
}

function inDateRange(iso: string | undefined, fromMs: number | null, toMs: number | null): boolean {
  if (fromMs === null && toMs === null) return true;
  if (!iso) return false;
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return false;
  if (fromMs !== null && ts < fromMs) return false;
  if (toMs !== null && ts > toMs) return false;
  return true;
}

function buildApiError(status: number, code: string, message: string): Error & { status: number; code: string } {
  const err = new Error(message) as Error & { status: number; code: string };
  err.status = status;
  err.code = code;
  return err;
}

function deriveOverallProvenance(
  sources: Set<Phase2DataSource>
): 'SIMULATED' | 'MANUAL_ENTRY' | 'INGESTED_PAYLOAD' | 'MIXED' | 'NONE' {
  if (sources.size === 0) return 'NONE';
  if (sources.size === 1) {
    const only = Array.from(sources)[0];
    return only;
  }
  return 'MIXED';
}

export function normalizeStoredOperationalReport(raw: Record<string, unknown>): StoredOperationalReport {
  return {
    reportId: String(raw.reportId || raw.id || ''),
    reportCode: String(raw.reportCode || ''),
    ownerUid: String(raw.ownerUid || ''),
    reportType: (raw.reportType as Phase10ReportType) || 'EXECUTIVE_OPERATIONAL_REPORT',
    title: String(raw.title || 'Maintenance Report'),
    ...(typeof raw.equipmentId === 'string' && raw.equipmentId ? { equipmentId: raw.equipmentId } : {}),
    ...(typeof raw.equipmentName === 'string' && raw.equipmentName ? { equipmentName: raw.equipmentName } : {}),
    ...(typeof raw.equipmentCategory === 'string' && raw.equipmentCategory
      ? { equipmentCategory: raw.equipmentCategory }
      : {}),
    ...(typeof raw.equipmentModel === 'string' && raw.equipmentModel ? { equipmentModel: raw.equipmentModel } : {}),
    ...(typeof raw.faultId === 'string' && raw.faultId ? { faultId: raw.faultId } : {}),
    ...(typeof raw.workOrderId === 'string' && raw.workOrderId ? { workOrderId: raw.workOrderId } : {}),
    reportingPeriod:
      raw.reportingPeriod && typeof raw.reportingPeriod === 'object'
        ? (raw.reportingPeriod as { from?: string; to?: string; label: string })
        : { label: 'All Recorded History' },
    dataProvenance:
      (raw.dataProvenance as StoredOperationalReport['dataProvenance']) || 'NONE',
    containsSimulatedData: Boolean(raw.containsSimulatedData),
    sourceRecordReferences: Array.isArray(raw.sourceRecordReferences)
      ? raw.sourceRecordReferences.map((s) => String(s))
      : [],
    sourceCounts:
      raw.sourceCounts && typeof raw.sourceCounts === 'object'
        ? (raw.sourceCounts as Record<string, number>)
        : {},
    executiveSummary: String(raw.executiveSummary || ''),
    aiSummaryStatus:
      (raw.aiSummaryStatus as StoredOperationalReport['aiSummaryStatus']) || 'SKIPPED',
    ...(typeof raw.aiGeneratedSummary === 'string' ? { aiGeneratedSummary: raw.aiGeneratedSummary } : {}),
    ...(typeof raw.aiModelUsed === 'string' ? { aiModelUsed: raw.aiModelUsed } : {}),
    ...(typeof raw.aiErrorNotice === 'string' ? { aiErrorNotice: raw.aiErrorNotice } : {}),
    limitations: Array.isArray(raw.limitations) ? raw.limitations.map((l) => String(l)) : [],
    generatedBy: String(raw.generatedBy || ''),
    generatedAt: String(raw.generatedAt || raw.createdAt || ''),
    fileStorageReference: String(raw.fileStorageReference || 'NONE'),
    fileSizeBytes: typeof raw.fileSizeBytes === 'number' ? raw.fileSizeBytes : 0,
    ...(typeof raw.pdfSha256 === 'string' ? { pdfSha256: raw.pdfSha256 } : {}),
    reportStatus: (raw.reportStatus as StoredOperationalReport['reportStatus']) || 'COMPLETED',
    ...(typeof raw.failureReason === 'string' ? { failureReason: raw.failureReason } : {}),
    dataSnapshotVersion: String(raw.dataSnapshotVersion || ''),
    reportPayload:
      raw.reportPayload && typeof raw.reportPayload === 'object'
        ? (raw.reportPayload as Record<string, unknown>)
        : {},
    createdAt: String(raw.createdAt || raw.generatedAt || ''),
    updatedAt: String(raw.updatedAt || raw.generatedAt || ''),
  };
}

export async function generateMaintenanceReport(
  input: GenerateReportInput
): Promise<StoredOperationalReport> {
  const fromMs = parseDateFilter(input.from, false);
  const toMs = parseDateFilter(input.to, true);
  if (fromMs !== null && toMs !== null && fromMs > toMs) {
    throw buildApiError(400, 'INVALID_DATE_RANGE', 'Reporting period start date must precede end date.');
  }

  let resolvedEquipmentId = input.equipmentId?.trim() || undefined;
  let resolvedFaultId = input.faultId?.trim() || undefined;
  let resolvedWorkOrderId = input.workOrderId?.trim() || undefined;

  // Verify explicitly referenced target entities exist and belong to the authenticated owner
  if (resolvedFaultId) {
    const fDoc = await getFirestoreDocument<Record<string, unknown>>(
      input.idToken,
      'faultEvents',
      resolvedFaultId
    );
    if (!fDoc) {
      throw buildApiError(404, 'FAULT_NOT_FOUND', `Fault event '${resolvedFaultId}' was not found.`);
    }
    if (String(fDoc.ownerUid || '') !== input.ownerUid) {
      throw buildApiError(403, 'FORBIDDEN', 'You do not have permission to report on this fault event.');
    }
    if (!resolvedEquipmentId && typeof fDoc.equipmentId === 'string') {
      resolvedEquipmentId = fDoc.equipmentId;
    }
  }

  if (resolvedWorkOrderId) {
    const wDoc = await getFirestoreDocument<Record<string, unknown>>(
      input.idToken,
      'workOrders',
      resolvedWorkOrderId
    );
    if (!wDoc) {
      throw buildApiError(404, 'WORK_ORDER_NOT_FOUND', `Work order '${resolvedWorkOrderId}' was not found.`);
    }
    if (String(wDoc.ownerUid || '') !== input.ownerUid) {
      throw buildApiError(403, 'FORBIDDEN', 'You do not have permission to report on this work order.');
    }
    if (!resolvedEquipmentId && typeof wDoc.equipmentId === 'string') {
      resolvedEquipmentId = wDoc.equipmentId;
    }
  }

  if (
    (input.reportType === 'EQUIPMENT_HEALTH_REPORT' ||
      input.reportType === 'TELEMETRY_ANALYSIS_REPORT') &&
    !resolvedEquipmentId
  ) {
    throw buildApiError(
      400,
      'EQUIPMENT_ID_REQUIRED',
      `${input.reportType} requires a target equipmentId.`
    );
  }

  if (resolvedEquipmentId) {
    const eqDoc = await getFirestoreDocument<Record<string, unknown>>(
      input.idToken,
      'equipment',
      resolvedEquipmentId
    );
    if (!eqDoc) {
      throw buildApiError(404, 'EQUIPMENT_NOT_FOUND', `Equipment '${resolvedEquipmentId}' was not found.`);
    }
    if (String(eqDoc.ownerUid || '') !== input.ownerUid) {
      throw buildApiError(403, 'FORBIDDEN', 'You do not have permission to access this equipment.');
    }
  }

  // Load owner's persisted dataset cleanly
  const dataset = await fetchOwnedOperationalDataset(input.idToken, input.ownerUid);

  const targetEquipmentCtx = resolvedEquipmentId
    ? dataset.equipmentContexts.find((e) => e.equipmentId === resolvedEquipmentId) || null
    : null;
  const targetEquipmentRaw = resolvedEquipmentId
    ? dataset.equipmentRaw.find((r) => String(r.equipmentId || r.id || '') === resolvedEquipmentId) ||
      null
    : null;

  const eqNameLookup = new Map(
    dataset.equipmentContexts.map((e) => [e.equipmentId, e.equipmentName])
  );

  // Filter records to scope & reporting period
  const telemetryRecords = dataset.telemetryNormalized.filter((t) => {
    if (resolvedEquipmentId && t.equipmentId !== resolvedEquipmentId) return false;
    if (input.excludeSimulated && (t.isSimulated || t.dataSource === 'SIMULATED')) return false;
    if (!inDateRange(t.timestamp || t.receivedAt, fromMs, toMs)) return false;
    return true;
  });

  const faultRecords = dataset.faults.filter((f) => {
    if (resolvedFaultId && f.faultId !== resolvedFaultId) return false;
    if (resolvedEquipmentId && f.equipmentId !== resolvedEquipmentId) return false;
    if (input.excludeSimulated && (f.isSimulated || f.dataSource === 'SIMULATED')) return false;
    if (!inDateRange(f.detectedAt || f.lastObservedAt || f.createdAt, fromMs, toMs)) return false;
    return true;
  });

  const diagnosticRecords = dataset.diagnostics.filter((d) => {
    if (resolvedFaultId && d.faultEventId !== resolvedFaultId) return false;
    if (resolvedEquipmentId && d.equipmentId !== resolvedEquipmentId) return false;
    if (!inDateRange(d.generatedAt || d.createdAt, fromMs, toMs)) return false;
    return true;
  });

  const recommendationRecords = dataset.recommendations.filter((r) => {
    if (resolvedEquipmentId && r.equipmentId !== resolvedEquipmentId) return false;
    if (!inDateRange(r.createdAt, fromMs, toMs)) return false;
    return true;
  });

  const workOrderRecords = dataset.workOrders.filter((w) => {
    if (resolvedWorkOrderId && w.workOrderId !== resolvedWorkOrderId) return false;
    if (resolvedEquipmentId && w.equipmentId !== resolvedEquipmentId) return false;
    if (!inDateRange(w.completedAt || w.createdAt || w.updatedAt, fromMs, toMs)) return false;
    return true;
  });

  const historyRecords = dataset.maintenanceHistory.filter((h) => {
    if (resolvedWorkOrderId && h.workOrderId !== resolvedWorkOrderId) return false;
    if (resolvedEquipmentId && h.equipmentId !== resolvedEquipmentId) return false;
    if (!inDateRange(h.completedAt || h.createdAt, fromMs, toMs)) return false;
    return true;
  });

  // Provenance calculation
  const sourcesPresent = new Set<Phase2DataSource>();
  let containsSimulatedData = false;
  if (
    targetEquipmentRaw &&
    (targetEquipmentRaw.dataSource === 'SIMULATED' || targetEquipmentRaw.provenance === 'simulated')
  ) {
    sourcesPresent.add('SIMULATED');
    containsSimulatedData = true;
  } else if (targetEquipmentCtx) {
    sourcesPresent.add(targetEquipmentCtx.dataSource);
  }
  for (const t of telemetryRecords) {
    sourcesPresent.add(t.dataSource);
    if (t.isSimulated || t.dataSource === 'SIMULATED') containsSimulatedData = true;
  }
  for (const f of faultRecords) {
    sourcesPresent.add(f.dataSource);
    if (f.isSimulated || f.dataSource === 'SIMULATED') containsSimulatedData = true;
  }
  const dataProvenance = deriveOverallProvenance(sourcesPresent);

  // Telemetry quantitative analytics & chart generation
  const metricStatsForPdf: ReportPdfDocumentInput['telemetrySection']['metricStats'] = [];
  const chartsForPdf: PdfChartSeries[] = [];
  const limitations: string[] = [];

  if (targetEquipmentCtx && telemetryRecords.length > 0) {
    const telItems: NormalizedTelemetryItem[] = telemetryRecords.map((r) => ({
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

    const trendAnalytics = computeEquipmentTrendAnalytics({
      equipment: targetEquipmentCtx,
      telemetryHistory: telItems,
      window: fromMs !== null || toMs !== null ? 'custom' : '30d',
      from: fromMs !== null ? new Date(fromMs).toISOString() : undefined,
      to: toMs !== null ? new Date(toMs).toISOString() : undefined,
      excludeSimulated: input.excludeSimulated,
    });

    const healthAssessment = computeEquipmentHealthAssessment({
      equipment: targetEquipmentCtx,
      analytics: trendAnalytics,
      faultEvents: faultRecords,
    });

    for (const st of trendAnalytics.metricStats) {
      metricStatsForPdf.push({
        metric: st.metric,
        unit: st.unit,
        sampleCount: st.sampleCount,
        min: st.min,
        average: st.average,
        max: st.max,
        latest: st.latest,
        trendDirection: st.trendDirection,
        specLimit: st.specLimitLabel || 'Unconfigured',
      });
    }

    // Build crisp vector charts for top metrics with >= 2 samples
    const orderedSeries = [...trendAnalytics.timeSeries].sort(
      (a, b) => Date.parse(a.timestamp) - Date.parse(b.timestamp)
    );
    const chartCandidateMetrics = ['temperature', 'voltage', 'power', 'cellDeltaMv', 'stateOfCharge'];
    for (const metricKey of chartCandidateMetrics) {
      if (chartsForPdf.length >= 2) break;
      const pts = orderedSeries
        .filter((p) => typeof p.metrics[metricKey] === 'number' && Number.isFinite(p.metrics[metricKey]))
        .slice(-30)
        .map((p) => ({
          timestamp: p.timestamp,
          value: p.metrics[metricKey],
        }));
      if (pts.length >= 2) {
        const statMeta = trendAnalytics.metricStats.find((s) => s.metric === metricKey);
        chartsForPdf.push({
          title: `${statMeta?.label || metricKey} Time-Series Trend`,
          metricLabel: metricKey,
          unit: statMeta?.unit || '',
          provenanceNote: `Source: ${trendAnalytics.dataSourcesPresent.join(', ') || 'Persisted Telemetry'} (${pts.length} samples plotted)`,
          points: pts,
        });
      }
    }

    limitations.push(...healthAssessment.limitations.slice(0, 6));
  } else if (telemetryRecords.length === 0) {
    limitations.push(
      'NO_TELEMETRY_RECORDS: No telemetry readings matched this equipment or reporting period. Quantitative telemetry trends and sensor charts are omitted.'
    );
  } else if (!targetEquipmentCtx && telemetryRecords.length > 0) {
    // Fleet-level telemetry summary across multiple assets
    const metricsByKey = new Map<string, number[]>();
    for (const t of telemetryRecords) {
      for (const [k, v] of Object.entries(t.readings || {})) {
        if (typeof v === 'number' && Number.isFinite(v)) {
          const arr = metricsByKey.get(k) || [];
          arr.push(v);
          metricsByKey.set(k, arr);
        }
      }
    }
    for (const [metric, vals] of metricsByKey.entries()) {
      if (vals.length === 0) continue;
      const sum = vals.reduce((a, b) => a + b, 0);
      metricStatsForPdf.push({
        metric,
        unit: metric === 'temperature' ? 'C' : metric === 'voltage' ? 'V' : metric === 'current' ? 'A' : metric === 'power' ? 'kW' : '',
        sampleCount: vals.length,
        min: Math.min(...vals),
        average: sum / vals.length,
        max: Math.max(...vals),
        latest: vals[0],
        trendDirection: 'FLEET_AGGREGATE',
        specLimit: 'Varies by asset nameplate',
      });
    }
  }

  if (faultRecords.length === 0) {
    limitations.push('NO_FAULT_EVENTS_IN_SCOPE: Zero fault events recorded for the selected equipment/period.');
  }
  if (workOrderRecords.length === 0) {
    limitations.push('NO_WORK_ORDERS_IN_SCOPE: Zero work orders recorded for the selected equipment/period.');
  }
  if (historyRecords.length === 0) {
    limitations.push('NO_COMPLETED_MAINTENANCE_HISTORY: Zero completed maintenance history records exist for this scope.');
  }
  if (
    input.reportType === 'COMPLETED_WORK_ORDER_REPORT' &&
    workOrderRecords.every((w) => w.workStatus !== 'COMPLETED') &&
    historyRecords.length === 0
  ) {
    limitations.push(
      'NO_COMPLETED_WORK_VERIFIED: Selected scope contains no verified COMPLETED work orders. Work orders remain open/pending approval.'
    );
  }

  // Executive analytics snapshot for fleet/executive reports
  let fleetBarChart: ReportPdfDocumentInput['barChart'] = null;
  if (
    input.reportType === 'EXECUTIVE_OPERATIONAL_REPORT' ||
    input.reportType === 'PERIODIC_MAINTENANCE_SUMMARY'
  ) {
    const exec = await getExecutiveAnalytics(input.idToken, input.ownerUid, {
      from: input.from,
      to: input.to,
      equipmentId: resolvedEquipmentId,
      excludeSimulated: input.excludeSimulated,
    });
    fleetBarChart = {
      title: 'Fault Severity & Work Order Status Distribution',
      items: [
        { label: 'Critical Faults', value: exec.faultIntelligence.bySeverity.CRITICAL, colorHex: '#DC2626' },
        { label: 'High Faults', value: exec.faultIntelligence.bySeverity.HIGH, colorHex: '#D97706' },
        { label: 'Open Faults Total', value: exec.faultIntelligence.openFaultsCount, colorHex: '#0284C7' },
        { label: 'Pending Approvals', value: exec.maintenanceIntelligence.pendingApprovalWorkOrdersCount, colorHex: '#CA8A04' },
        { label: 'Overdue Work Orders', value: exec.maintenanceIntelligence.overdueWorkOrdersCount, colorHex: '#B91C1C' },
        { label: 'Completed Maintenance', value: exec.maintenanceIntelligence.completedWorkOrdersCount, colorHex: '#059669' },
      ],
    };
  } else if (faultRecords.length > 0) {
    fleetBarChart = {
      title: 'Fault Events by Severity in Report Scope',
      items: [
        { label: 'CRITICAL', value: faultRecords.filter((f) => f.severity === 'CRITICAL').length, colorHex: '#DC2626' },
        { label: 'HIGH', value: faultRecords.filter((f) => f.severity === 'HIGH').length, colorHex: '#D97706' },
        { label: 'MEDIUM', value: faultRecords.filter((f) => f.severity === 'MEDIUM').length, colorHex: '#0284C7' },
        { label: 'LOW', value: faultRecords.filter((f) => f.severity === 'LOW').length, colorHex: '#64748B' },
      ],
    };
  }

  // Reporting period label
  const periodLabel =
    input.from || input.to
      ? `${input.from || 'Beginning'} to ${input.to || 'Present'}`
      : 'All Recorded History';
  const reportingPeriod = {
    ...(input.from ? { from: input.from } : {}),
    ...(input.to ? { to: input.to } : {}),
    label: periodLabel,
  };

  // Source record references & deterministic dataSnapshotVersion
  const refs: string[] = [];
  if (targetEquipmentCtx) refs.push(`equipment:${targetEquipmentCtx.equipmentId}`);
  for (const t of telemetryRecords.slice(0, 12)) refs.push(`telemetry:${t.telemetryId}`);
  for (const f of faultRecords.slice(0, 12)) refs.push(`fault:${f.faultId}`);
  for (const d of diagnosticRecords.slice(0, 8)) refs.push(`diagnostic:${d.diagnosticId}`);
  for (const r of recommendationRecords.slice(0, 8)) refs.push(`recommendation:${r.recommendationId}`);
  for (const w of workOrderRecords.slice(0, 10)) refs.push(`workOrder:${w.workOrderId}`);
  for (const h of historyRecords.slice(0, 10)) refs.push(`history:${h.historyId}`);
  const sourceRecordReferences = Array.from(new Set(refs)).slice(0, 58);

  const sourceCounts: Record<string, number> = {
    equipment: targetEquipmentCtx ? 1 : dataset.equipmentContexts.length,
    telemetry: telemetryRecords.length,
    faultEvents: faultRecords.length,
    diagnostics: diagnosticRecords.length,
    recommendations: recommendationRecords.length,
    workOrders: workOrderRecords.length,
    maintenanceHistory: historyRecords.length,
  };

  const nowIso = new Date().toISOString();
  const reportId = `rep_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
  const reportCode = `FFR-${nowIso.slice(2, 10).replace(/-/g, '')}-${crypto
    .randomBytes(2)
    .toString('hex')
    .toUpperCase()}`;

  const dataSnapshotVersion = crypto
    .createHash('sha256')
    .update(
      JSON.stringify({
        reportType: input.reportType,
        equipmentId: resolvedEquipmentId || 'FLEET',
        reportingPeriod,
        sourceCounts,
        sourceRecordReferences,
        generatedAt: nowIso,
      })
    )
    .digest('hex');

  const title = (
    input.customTitle?.trim() ||
    (targetEquipmentCtx
      ? `${REPORT_TITLES[input.reportType]} — ${targetEquipmentCtx.equipmentName}`
      : REPORT_TITLES[input.reportType])
  ).slice(0, 195);

  const totalRecordEvidence =
    telemetryRecords.length +
    faultRecords.length +
    diagnosticRecords.length +
    workOrderRecords.length +
    historyRecords.length;

  const executiveSummary =
    totalRecordEvidence === 0
      ? `No telemetry, fault, diagnostic, or maintenance records exist for ${targetEquipmentCtx ? targetEquipmentCtx.equipmentName : 'the selected fleet scope'} during reporting period "${periodLabel}". All counts remain at zero; no findings or completions were synthesized.`
      : `Factual synthesis for ${targetEquipmentCtx ? `${targetEquipmentCtx.equipmentName} (${targetEquipmentCtx.equipmentType})` : 'monitored fleet assets'} over period "${periodLabel}". Scope includes ${telemetryRecords.length} telemetry reading(s), ${faultRecords.length} fault event(s), ${diagnosticRecords.length} diagnostic report(s), ${workOrderRecords.length} work order(s), and ${historyRecords.length} completed maintenance record(s). Provenance: ${dataProvenance}.`;

  // Optional Grounded Gemini AI Summary
  let aiSummaryStatus: StoredOperationalReport['aiSummaryStatus'] = 'SKIPPED';
  let aiGeneratedSummary: string | undefined;
  let aiModelUsed: string | undefined;
  let aiErrorNotice: string | undefined;

  if (input.includeAiSummary !== false) {
    if (totalRecordEvidence === 0) {
      aiSummaryStatus = 'SKIPPED';
      aiErrorNotice =
        'Insufficient evidence: zero telemetry, fault, or maintenance records exist in scope. AI narrative skipped to avoid speculation.';
    } else if (!isGeminiConfigured()) {
      aiSummaryStatus = 'UNAVAILABLE';
      aiErrorNotice =
        'GEMINI_API_KEY is not configured on the server. Report reflects deterministic persisted records only.';
    } else {
      try {
        const promptInput = JSON.stringify({
          reportType: input.reportType,
          reportingPeriod,
          dataProvenance,
          containsSimulatedData,
          equipment: targetEquipmentCtx
            ? {
                equipmentId: targetEquipmentCtx.equipmentId,
                equipmentName: targetEquipmentCtx.equipmentName,
                equipmentType: targetEquipmentCtx.equipmentType,
                manufacturer: targetEquipmentCtx.manufacturer,
                model: targetEquipmentCtx.model,
                operationalStatus: targetEquipmentCtx.operationalStatus,
              }
            : { fleetEquipmentCount: dataset.equipmentContexts.length },
          sourceCounts,
          metricStats: metricStatsForPdf.slice(0, 6),
          faults: faultRecords.slice(0, 8).map((f) => ({
            faultId: f.faultId,
            category: f.faultCategory,
            severity: f.severity,
            status: f.eventStatus,
            observation: f.observation,
          })),
          diagnostics: diagnosticRecords.slice(0, 5).map((d) => ({
            diagnosticId: d.diagnosticId,
            summary: d.diagnosticSummary || d.observedCondition,
            hypotheses: d.possibleCauses.slice(0, 2).map((h) => h.title),
          })),
          workOrders: workOrderRecords.slice(0, 8).map((w) => ({
            orderCode: w.orderCode,
            title: w.title,
            approvalStatus: w.approvalStatus,
            workStatus: w.workStatus,
            completionNotes: w.completionNotes || null,
          })),
          historyCount: historyRecords.length,
          limitations: limitations.slice(0, 5),
        });

        const interaction = await withGeminiTimeout(
          ai.interactions.create({
            model: GEMINI_MODELS.reasoning,
            system_instruction: `You are FieldFix AI's Technical Maintenance Report Summarizer for Solar PV and LFP BESS operations.
NON-NEGOTIABLE GROUNDING RULES:
1. Summarize ONLY the JSON operational facts provided.
2. NEVER invent telemetry numbers, past repairs, work order completions, manager approvals, safety certifications, or OEM warranty endorsements.
3. Explicitly note when data is SIMULATED or when evidence is missing/incomplete.
4. Keep summary concise, objective, and engineering-grade (max 220 words).`,
            input: `Summarize this verified report snapshot for an engineering audience:\n${promptInput.slice(0, 7500)}`,
            generation_config: { thinking_level: 'low' },
            response_format: {
              type: 'text',
              mime_type: 'application/json',
              schema: {
                type: 'object',
                properties: {
                  aiExecutiveSummary: { type: 'string' },
                },
                required: ['aiExecutiveSummary'],
              },
            },
            store: false,
          }),
          25_000,
          'Phase 10 report executive summary'
        );

        const parsed = JSON.parse(interaction.output_text || '{}') as { aiExecutiveSummary?: string };
        if (parsed.aiExecutiveSummary && parsed.aiExecutiveSummary.trim()) {
          aiSummaryStatus = 'COMPLETED';
          aiGeneratedSummary = parsed.aiExecutiveSummary.trim().slice(0, 2800);
          aiModelUsed = GEMINI_MODELS.reasoning;
        } else {
          aiSummaryStatus = 'FAILED';
          aiErrorNotice = 'Gemini returned an empty summary payload.';
        }
      } catch (aiErr) {
        const mapped = extractGeminiErrorMessage(aiErr);
        aiSummaryStatus = mapped.status === 429 ? 'UNAVAILABLE' : 'FAILED';
        aiErrorNotice = mapped.message.slice(0, 380);
      }
    }
  }

  const recommendedEscalations: string[] = [];
  const openCriticalFaults = faultRecords.filter(
    (f) => f.eventStatus !== 'RESOLVED' && f.eventStatus !== 'FALSE_POSITIVE' && (f.severity === 'CRITICAL' || f.severity === 'HIGH')
  );
  if (openCriticalFaults.length > 0) {
    recommendedEscalations.push(
      `Escalate ${openCriticalFaults.length} unresolved HIGH/CRITICAL fault(s) to authorized Solar/BESS field engineering personnel.`
    );
  }
  const pendingApprovalWos = workOrderRecords.filter(
    (w) => w.approvalStatus === 'PENDING_APPROVAL' && !['CANCELLED', 'REJECTED', 'COMPLETED'].includes(w.workStatus)
  );
  if (pendingApprovalWos.length > 0) {
    recommendedEscalations.push(
      `${pendingApprovalWos.length} draft work order(s) await explicit human Manager/Admin review and approval before field execution.`
    );
  }
  if (recommendedEscalations.length === 0) {
    recommendedEscalations.push(
      'Continue scheduled non-intrusive monitoring and archive periodic reports per site maintenance governance.'
    );
  }

  const pdfInput: ReportPdfDocumentInput = {
    reportId,
    reportCode,
    reportType: input.reportType,
    title,
    ownerUid: input.ownerUid,
    generatedBy: input.generatedBy,
    generatedAt: nowIso,
    dataSnapshotVersion,
    reportingPeriod,
    dataProvenance,
    containsSimulatedData,
    equipmentSummary: targetEquipmentCtx
      ? {
          equipmentId: targetEquipmentCtx.equipmentId,
          equipmentName: targetEquipmentCtx.equipmentName,
          equipmentCategory: targetEquipmentCtx.equipmentType,
          manufacturer: targetEquipmentCtx.manufacturer,
          model: targetEquipmentCtx.model,
          installationLocation: targetEquipmentCtx.installationLocation,
          operationalStatus: targetEquipmentCtx.operationalStatus,
          specs: [
            {
              label: 'Nominal / Max Voltage',
              value:
                targetEquipmentCtx.specs.nominalVoltageV !== undefined
                  ? `${targetEquipmentCtx.specs.nominalVoltageV} V nominal / ${targetEquipmentCtx.specs.maxVoltageV ?? 'Unconfigured'} V max`
                  : 'Not configured',
            },
            {
              label: 'Rated Power / Max Current',
              value:
                targetEquipmentCtx.specs.ratedPowerKw !== undefined
                  ? `${targetEquipmentCtx.specs.ratedPowerKw} kW / ${targetEquipmentCtx.specs.maxCurrentA ?? 'Unconfigured'} A`
                  : 'Not configured',
            },
            {
              label: 'Operating Temperature Envelope',
              value:
                targetEquipmentCtx.specs.operatingTempMinC !== undefined &&
                targetEquipmentCtx.specs.operatingTempMaxC !== undefined
                  ? `${targetEquipmentCtx.specs.operatingTempMinC} °C to ${targetEquipmentCtx.specs.operatingTempMaxC} °C`
                  : 'Not configured',
            },
          ],
        }
      : null,
    executiveSummary,
    aiSummaryStatus,
    aiGeneratedSummary,
    aiModelUsed,
    aiErrorNotice,
    sourceCounts,
    sourceRecordReferences,
    telemetrySection: {
      notice:
        telemetryRecords.length > 0
          ? `Computed from ${telemetryRecords.length} persisted telemetry reading(s). Provenance: ${dataProvenance}.`
          : 'No telemetry records exist for this equipment or reporting period.',
      sampleCount: telemetryRecords.length,
      metricStats: metricStatsForPdf,
      charts: chartsForPdf,
    },
    faultsSection: {
      notice: `${faultRecords.length} fault event(s) matched the report scope and period.`,
      rows: faultRecords.slice(0, 60).map((f) => ({
        faultId: f.faultId,
        equipmentName: f.equipmentName || eqNameLookup.get(f.equipmentId) || f.equipmentId,
        category: f.faultCategory,
        severity: f.severity,
        status: f.eventStatus,
        detectedAt: f.detectedAt,
        observation: f.observation,
      })),
    },
    diagnosticsSection: {
      notice: `${diagnosticRecords.length} diagnostic report(s) matched this scope.`,
      items: diagnosticRecords.slice(0, 25).map((d) => ({
        diagnosticId: d.diagnosticId,
        faultEventId: d.faultEventId,
        summary: d.diagnosticSummary || d.observedCondition,
        hypotheses: d.possibleCauses
          .slice(0, 3)
          .map((c) => `${c.title} (${c.qualitativeEvidenceLevel})`),
        limitations: d.limitations.slice(0, 3),
        generatedAt: d.generatedAt,
      })),
    },
    maintenanceSection: {
      notice: `${recommendationRecords.length} recommendation(s), ${workOrderRecords.length} work order(s), and ${historyRecords.length} completed history record(s).`,
      recommendations: recommendationRecords.slice(0, 30).map((r) => ({
        recommendationId: r.recommendationId,
        priority: r.priority,
        category: r.category,
        status: r.status,
        summary: r.recommendation || r.suggestedAction,
      })),
      workOrders: workOrderRecords.slice(0, 40).map((w) => ({
        orderCode: w.orderCode,
        equipmentName: w.equipmentName || eqNameLookup.get(w.equipmentId) || w.equipmentId,
        title: w.title,
        priority: w.priority,
        approvalStatus: w.approvalStatus,
        workStatus: w.workStatus,
        assignedTo: w.assignedTechnicianName || 'Unassigned',
        dueDate: w.proposedDate || 'Not set',
        completionNotes: w.completionNotes || '',
      })),
      history: historyRecords.slice(0, 40).map((h) => ({
        historyId: h.historyId,
        workOrderId: h.workOrderId,
        equipmentName: h.equipmentName || eqNameLookup.get(h.equipmentId) || h.equipmentId,
        completedBy: h.completedBy,
        completedAt: h.completedAt || h.createdAt,
        status: h.completionStatus,
        summary: h.workSummary || h.maintenanceDescription,
        completionNotes: h.completionNotes || '',
      })),
    },
    barChart: fleetBarChart,
    limitations: Array.from(new Set(limitations)).slice(0, 18),
    recommendedEscalations,
  };

  // Compact immutable snapshot payload for instant historical UI previews
  const reportPayload: Record<string, unknown> = {
    equipmentSummary: pdfInput.equipmentSummary,
    sourceCounts,
    metricStats: metricStatsForPdf.slice(0, 10),
    charts: chartsForPdf.map((c) => ({
      title: c.title,
      metricLabel: c.metricLabel,
      unit: c.unit,
      provenanceNote: c.provenanceNote,
      points: c.points.slice(-20),
    })),
    faultsPreview: pdfInput.faultsSection.rows.slice(0, 12),
    diagnosticsPreview: pdfInput.diagnosticsSection.items.slice(0, 8),
    recommendationsPreview: pdfInput.maintenanceSection.recommendations.slice(0, 10),
    workOrdersPreview: pdfInput.maintenanceSection.workOrders.slice(0, 12),
    historyPreview: pdfInput.maintenanceSection.history.slice(0, 12),
    recommendedEscalations,
  };

  // Generate PDF and persist immutable Firestore snapshot
  let pdfMeta: {
    fileStorageReference: string;
    fileSizeBytes: number;
    pdfSha256?: string;
    reportStatus: 'COMPLETED' | 'FAILED';
    failureReason?: string;
  };

  try {
    const generatedPdf = await generateAndStoreReportPdf(pdfInput, {
      simulateFailure: input.simulatePdfFailure,
    });
    pdfMeta = {
      fileStorageReference: generatedPdf.fileStorageReference,
      fileSizeBytes: generatedPdf.fileSizeBytes,
      pdfSha256: generatedPdf.pdfSha256,
      reportStatus: 'COMPLETED',
    };
  } catch (pdfErr) {
    const reason =
      pdfErr instanceof Error ? pdfErr.message : 'PDF rendering/storage failed.';
    pdfMeta = {
      fileStorageReference: 'NONE',
      fileSizeBytes: 0,
      reportStatus: 'FAILED',
      failureReason: reason.slice(0, 480),
    };
  }

  const firestoreDocPayload: Record<string, unknown> = {
    reportId,
    reportCode,
    ownerUid: input.ownerUid,
    reportType: input.reportType,
    title,
    ...(resolvedEquipmentId ? { equipmentId: resolvedEquipmentId } : {}),
    ...(targetEquipmentCtx ? { equipmentName: targetEquipmentCtx.equipmentName.slice(0, 155) } : {}),
    ...(targetEquipmentCtx ? { equipmentCategory: targetEquipmentCtx.equipmentType } : {}),
    ...(targetEquipmentCtx ? { equipmentModel: targetEquipmentCtx.model.slice(0, 135) } : {}),
    ...(resolvedFaultId ? { faultId: resolvedFaultId } : {}),
    ...(resolvedWorkOrderId ? { workOrderId: resolvedWorkOrderId } : {}),
    reportingPeriod,
    dataProvenance,
    containsSimulatedData,
    sourceRecordReferences,
    sourceCounts,
    executiveSummary: executiveSummary.slice(0, 2900),
    aiSummaryStatus,
    ...(aiGeneratedSummary ? { aiGeneratedSummary } : {}),
    ...(aiModelUsed ? { aiModelUsed } : {}),
    ...(aiErrorNotice ? { aiErrorNotice } : {}),
    limitations: Array.from(new Set(limitations)).slice(0, 18),
    generatedBy: input.generatedBy.slice(0, 125),
    generatedAt: nowIso,
    fileStorageReference: pdfMeta.fileStorageReference,
    fileSizeBytes: pdfMeta.fileSizeBytes,
    ...(pdfMeta.pdfSha256 ? { pdfSha256: pdfMeta.pdfSha256 } : {}),
    reportStatus: pdfMeta.reportStatus,
    ...(pdfMeta.failureReason ? { failureReason: pdfMeta.failureReason } : {}),
    dataSnapshotVersion,
    reportPayload,
  };

  await createFirestoreDocument(
    input.idToken,
    'reports',
    reportId,
    firestoreDocPayload,
    ['createdAt', 'updatedAt']
  );

  const normalized = normalizeStoredOperationalReport({
    ...firestoreDocPayload,
    createdAt: nowIso,
    updatedAt: nowIso,
  });

  if (pdfMeta.reportStatus === 'FAILED') {
    const err = buildApiError(
      500,
      'PDF_GENERATION_FAILED',
      pdfMeta.failureReason || 'PDF report generation failed.'
    ) as Error & { status: number; code: string; report?: StoredOperationalReport };
    err.report = normalized;
    throw err;
  }

  return normalized;
}

export async function listOwnedReports(params: {
  idToken: string;
  ownerUid: string;
  equipmentId?: string;
  reportType?: string;
  from?: string;
  to?: string;
  search?: string;
  limit?: number;
  offset?: number;
}) {
  const raw = await queryOwnedCollection<Record<string, unknown>>(
    params.idToken,
    'reports',
    params.ownerUid,
    200
  );

  const fromMs = parseDateFilter(params.from, false);
  const toMs = parseDateFilter(params.to, true);
  const searchLower = params.search?.trim().toLowerCase() || '';

  const allNormalized = raw
    .map((r) => normalizeStoredOperationalReport(r))
    .sort(
      (a, b) =>
        (Date.parse(b.generatedAt || b.createdAt) || 0) -
        (Date.parse(a.generatedAt || a.createdAt) || 0)
    );

  const filtered = allNormalized.filter((r) => {
    if (params.equipmentId && r.equipmentId !== params.equipmentId) return false;
    if (params.reportType && r.reportType !== params.reportType) return false;
    if (!inDateRange(r.generatedAt || r.createdAt, fromMs, toMs)) return false;
    if (searchLower) {
      const hay = `${r.reportCode} ${r.title} ${r.equipmentName || ''} ${r.equipmentId || ''} ${r.reportType}`.toLowerCase();
      if (!hay.includes(searchLower)) return false;
    }
    return true;
  });

  const limit = Math.min(100, Math.max(1, params.limit ?? 30));
  const offset = Math.max(0, params.offset ?? 0);
  const paged = filtered.slice(offset, offset + limit);

  return {
    reports: paged,
    pagination: {
      limit,
      offset,
      total: filtered.length,
      hasMore: offset + paged.length < filtered.length,
    },
  };
}

export async function getAuthorizedReportById(params: {
  idToken: string;
  ownerUid: string;
  reportId: string;
}): Promise<StoredOperationalReport> {
  const doc = await getFirestoreDocument<Record<string, unknown>>(
    params.idToken,
    'reports',
    params.reportId
  );
  if (!doc) {
    throw buildApiError(404, 'REPORT_NOT_FOUND', `Report '${params.reportId}' was not found.`);
  }
  if (String(doc.ownerUid || '') !== params.ownerUid) {
    throw buildApiError(403, 'FORBIDDEN', 'You do not have permission to access this report.');
  }
  return normalizeStoredOperationalReport(doc);
}

export async function getAuthorizedReportPdfFile(params: {
  idToken: string;
  ownerUid: string;
  reportId: string;
}): Promise<{ report: StoredOperationalReport; filePath: string }> {
  const report = await getAuthorizedReportById(params);
  if (report.reportStatus !== 'COMPLETED') {
    throw buildApiError(
      409,
      'REPORT_PDF_UNAVAILABLE',
      report.failureReason || 'Report PDF generation did not complete successfully.'
    );
  }
  const filePath = resolveAuthorizedPdfFilePath(
    params.ownerUid,
    report.reportId,
    report.fileStorageReference
  );
  if (!filePath) {
    throw buildApiError(404, 'PDF_FILE_MISSING', 'Authorized PDF storage path could not be resolved.');
  }
  return { report, filePath };
}
