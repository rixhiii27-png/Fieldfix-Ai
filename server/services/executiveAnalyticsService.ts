import { queryOwnedCollection } from './firestoreRest.ts';
import { buildEquipmentContextFromDoc } from './monitoringAgent.ts';
import { normalizeStoredFaultEvent, type Phase4FaultEvent } from './faultDetectionAgent.ts';
import { normalizeStoredDiagnosticReport } from './diagnosticAgent.ts';
import { normalizeStoredRecommendation } from './maintenanceAgent.ts';
import {
  normalizeStoredMaintenanceHistory,
  normalizeStoredWorkOrder,
} from './workOrderService.ts';
import { normalizeStoredTelemetryRecord } from './telemetryValidation.ts';
import type { Phase2EquipmentType } from '../validation/phase2Schemas.ts';

export type Phase10ReportType =
  | 'EQUIPMENT_HEALTH_REPORT'
  | 'FAULT_INVESTIGATION_REPORT'
  | 'PREVENTIVE_MAINTENANCE_REPORT'
  | 'COMPLETED_WORK_ORDER_REPORT'
  | 'TELEMETRY_ANALYSIS_REPORT'
  | 'PERIODIC_MAINTENANCE_SUMMARY'
  | 'EXECUTIVE_OPERATIONAL_REPORT';

export interface OperationalAnalyticsFilters {
  from?: string;
  to?: string;
  category?: Phase2EquipmentType;
  equipmentId?: string;
  severity?: 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';
  priority?: 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';
  workOrderStatus?: string;
  reportType?: Phase10ReportType;
  excludeSimulated?: boolean;
}

export interface OwnedOperationalDataset {
  equipmentRaw: Array<Record<string, unknown>>;
  equipmentContexts: Array<ReturnType<typeof buildEquipmentContextFromDoc>>;
  telemetryNormalized: Array<ReturnType<typeof normalizeStoredTelemetryRecord>>;
  faults: Phase4FaultEvent[];
  diagnostics: Array<ReturnType<typeof normalizeStoredDiagnosticReport>>;
  troubleshootingGuides: Array<Record<string, unknown>>;
  recommendations: Array<ReturnType<typeof normalizeStoredRecommendation>>;
  workOrders: Array<ReturnType<typeof normalizeStoredWorkOrder>>;
  maintenanceHistory: Array<ReturnType<typeof normalizeStoredMaintenanceHistory>>;
  reports: Array<Record<string, unknown>>;
  assessments: Array<Record<string, unknown>>;
  predictiveInsights: Array<Record<string, unknown>>;
}

export async function fetchOwnedOperationalDataset(
  idToken: string,
  ownerUid: string
): Promise<OwnedOperationalDataset> {
  const [
    equipmentRaw,
    telemetryRaw,
    faultsRaw,
    diagnosticsRaw,
    troubleshootingRaw,
    recommendationsRaw,
    workOrdersRaw,
    historyRaw,
    reportsRaw,
    assessmentsRaw,
    insightsRaw,
  ] = await Promise.all([
    queryOwnedCollection<Record<string, unknown>>(idToken, 'equipment', ownerUid, 200),
    queryOwnedCollection<Record<string, unknown>>(idToken, 'telemetry', ownerUid, 500),
    queryOwnedCollection<Record<string, unknown>>(idToken, 'faultEvents', ownerUid, 250),
    queryOwnedCollection<Record<string, unknown>>(idToken, 'diagnosticReports', ownerUid, 200),
    queryOwnedCollection<Record<string, unknown>>(idToken, 'troubleshootingGuides', ownerUid, 200),
    queryOwnedCollection<Record<string, unknown>>(
      idToken,
      'maintenanceRecommendations',
      ownerUid,
      200
    ),
    queryOwnedCollection<Record<string, unknown>>(idToken, 'workOrders', ownerUid, 250),
    queryOwnedCollection<Record<string, unknown>>(idToken, 'maintenanceHistory', ownerUid, 250),
    queryOwnedCollection<Record<string, unknown>>(idToken, 'reports', ownerUid, 150),
    queryOwnedCollection<Record<string, unknown>>(
      idToken,
      'equipmentHealthAssessments',
      ownerUid,
      150
    ),
    queryOwnedCollection<Record<string, unknown>>(idToken, 'predictiveInsights', ownerUid, 150),
  ]);

  const equipmentContexts = equipmentRaw.map((doc) => buildEquipmentContextFromDoc(doc));
  const eqTypeMap = new Map(equipmentContexts.map((eq) => [eq.equipmentId, eq.equipmentType]));

  return {
    equipmentRaw,
    equipmentContexts,
    telemetryNormalized: telemetryRaw.map((doc) =>
      normalizeStoredTelemetryRecord(
        doc,
        eqTypeMap.get(String(doc.equipmentId || '')) || 'Solar PV'
      )
    ),
    faults: faultsRaw.map((doc) => normalizeStoredFaultEvent(doc)),
    diagnostics: diagnosticsRaw.map((doc) => normalizeStoredDiagnosticReport(doc)),
    troubleshootingGuides: troubleshootingRaw,
    recommendations: recommendationsRaw.map((doc) => normalizeStoredRecommendation(doc)),
    workOrders: workOrdersRaw.map((doc) => normalizeStoredWorkOrder(doc)),
    maintenanceHistory: historyRaw.map((doc) => normalizeStoredMaintenanceHistory(doc)),
    reports: reportsRaw,
    assessments: assessmentsRaw,
    predictiveInsights: insightsRaw,
  };
}

function parseTimeBounds(from?: string, to?: string): { fromMs: number | null; toMs: number | null } {
  let fromMs: number | null = null;
  let toMs: number | null = null;
  if (from && from.trim()) {
    const raw = from.trim();
    const parsed = /^\d{4}-\d{2}-\d{2}$/.test(raw)
      ? Date.parse(`${raw}T00:00:00.000Z`)
      : Date.parse(raw);
    if (Number.isFinite(parsed)) fromMs = parsed;
  }
  if (to && to.trim()) {
    const raw = to.trim();
    const parsed = /^\d{4}-\d{2}-\d{2}$/.test(raw)
      ? Date.parse(`${raw}T23:59:59.999Z`)
      : Date.parse(raw);
    if (Number.isFinite(parsed)) toMs = parsed;
  }
  return { fromMs, toMs };
}

function isWithinRange(iso: string | undefined, fromMs: number | null, toMs: number | null): boolean {
  if (fromMs === null && toMs === null) return true;
  if (!iso) return false;
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return false;
  if (fromMs !== null && ts < fromMs) return false;
  if (toMs !== null && ts > toMs) return false;
  return true;
}

export function isWorkOrderOverdue(
  wo: ReturnType<typeof normalizeStoredWorkOrder>,
  nowMs = Date.now()
): boolean {
  if (['COMPLETED', 'REJECTED', 'CANCELLED'].includes(wo.workStatus)) return false;
  const target = wo.proposedDate;
  if (!target || !target.trim()) return false;
  const raw = target.trim();
  const dueMs = /^\d{4}-\d{2}-\d{2}$/.test(raw)
    ? Date.parse(`${raw}T23:59:59.999Z`)
    : Date.parse(raw);
  return Number.isFinite(dueMs) && dueMs < nowMs;
}

function normalizePriorityFilter(p?: string): string | undefined {
  if (!p) return undefined;
  return p.trim().toUpperCase();
}

function filterDataset(
  dataset: OwnedOperationalDataset,
  filters: OperationalAnalyticsFilters
) {
  const { fromMs, toMs } = parseTimeBounds(filters.from, filters.to);
  const priorityFilter = normalizePriorityFilter(filters.priority);
  const statusFilter = filters.workOrderStatus?.trim().toUpperCase();

  // Equipment filter (category + equipmentId + excludeSimulated)
  const matchingEquipment = dataset.equipmentContexts.filter((eq, idx) => {
    const raw = dataset.equipmentRaw[idx];
    if (filters.category && eq.equipmentType !== filters.category) return false;
    if (filters.equipmentId && eq.equipmentId !== filters.equipmentId) return false;
    if (
      filters.excludeSimulated &&
      (raw?.dataSource === 'SIMULATED' || raw?.provenance === 'simulated')
    ) {
      return false;
    }
    return true;
  });

  const allowedEquipmentIds = new Set(matchingEquipment.map((e) => e.equipmentId));
  const hasEquipmentConstraint = Boolean(filters.category || filters.equipmentId || filters.excludeSimulated);

  const equipmentMatches = (eqId?: string) => {
    if (!hasEquipmentConstraint) return true;
    if (!eqId) return false;
    return allowedEquipmentIds.has(eqId);
  };

  const telemetry = dataset.telemetryNormalized.filter((t) => {
    if (!equipmentMatches(t.equipmentId)) return false;
    if (filters.excludeSimulated && (t.isSimulated || t.dataSource === 'SIMULATED')) return false;
    if (!isWithinRange(t.timestamp || t.receivedAt, fromMs, toMs)) return false;
    return true;
  });

  const faults = dataset.faults.filter((f) => {
    if (!equipmentMatches(f.equipmentId)) return false;
    if (filters.excludeSimulated && (f.isSimulated || f.dataSource === 'SIMULATED')) return false;
    if (filters.severity && f.severity !== filters.severity) return false;
    if (!isWithinRange(f.detectedAt || f.lastObservedAt || f.createdAt, fromMs, toMs)) return false;
    return true;
  });

  const diagnostics = dataset.diagnostics.filter((d) => {
    if (!equipmentMatches(d.equipmentId)) return false;
    if (!isWithinRange(d.generatedAt || d.createdAt, fromMs, toMs)) return false;
    return true;
  });

  const recommendations = dataset.recommendations.filter((r) => {
    if (!equipmentMatches(r.equipmentId)) return false;
    if (priorityFilter && r.priority.toUpperCase() !== priorityFilter) return false;
    if (!isWithinRange(r.createdAt, fromMs, toMs)) return false;
    return true;
  });

  const nowMs = Date.now();
  const workOrders = dataset.workOrders.filter((w) => {
    if (!equipmentMatches(w.equipmentId)) return false;
    if (priorityFilter && w.priority.toUpperCase() !== priorityFilter) return false;
    if (statusFilter) {
      if (statusFilter === 'OVERDUE') {
        if (!isWorkOrderOverdue(w, nowMs)) return false;
      } else if (w.workStatus !== statusFilter && w.approvalStatus !== statusFilter) {
        return false;
      }
    }
    if (!isWithinRange(w.createdAt || w.updatedAt, fromMs, toMs)) return false;
    return true;
  });

  const maintenanceHistory = dataset.maintenanceHistory.filter((h) => {
    if (!equipmentMatches(h.equipmentId)) return false;
    if (!isWithinRange(h.completedAt || h.createdAt, fromMs, toMs)) return false;
    return true;
  });

  const reports = dataset.reports.filter((rep) => {
    const repEqId = typeof rep.equipmentId === 'string' ? rep.equipmentId : undefined;
    if (filters.equipmentId && repEqId !== filters.equipmentId) return false;
    if (filters.category && rep.equipmentCategory !== filters.category) return false;
    if (filters.reportType && rep.reportType !== filters.reportType) return false;
    if (filters.excludeSimulated && rep.containsSimulatedData === true) return false;
    if (!isWithinRange(String(rep.generatedAt || rep.createdAt || ''), fromMs, toMs)) return false;
    return true;
  });

  return {
    matchingEquipment,
    telemetry,
    faults,
    diagnostics,
    recommendations,
    workOrders,
    maintenanceHistory,
    reports,
  };
}

function buildDailyBucketCounts<T>(
  items: T[],
  getIso: (item: T) => string | undefined,
  classify?: (item: T, bucket: Record<string, number>) => void
): Array<{ date: string; count: number; breakdown: Record<string, number> }> {
  const map = new Map<string, { count: number; breakdown: Record<string, number> }>();
  for (const item of items) {
    const iso = getIso(item);
    if (!iso) continue;
    const ms = Date.parse(iso);
    if (!Number.isFinite(ms)) continue;
    const day = new Date(ms).toISOString().slice(0, 10);
    const entry = map.get(day) || { count: 0, breakdown: {} };
    entry.count += 1;
    if (classify) classify(item, entry.breakdown);
    map.set(day, entry);
  }
  return Array.from(map.entries())
    .sort((a, b) => a[0].localeCompare(b[0]))
    .slice(-30)
    .map(([date, data]) => ({ date, count: data.count, breakdown: data.breakdown }));
}

export async function getExecutiveAnalytics(
  idToken: string,
  ownerUid: string,
  filters: OperationalAnalyticsFilters
) {
  const dataset = await fetchOwnedOperationalDataset(idToken, ownerUid);
  const filtered = filterDataset(dataset, filters);
  const nowMs = Date.now();
  const staleThresholdMs = 300_000;

  // Map telemetry timestamps per equipment
  const latestTelemetryByEq = new Map<string, number>();
  let simulatedTelemetryCount = 0;
  let realTelemetryCount = 0;

  for (const t of filtered.telemetry) {
    const ts = Date.parse(t.timestamp || t.receivedAt || '');
    if (Number.isFinite(ts)) {
      const prev = latestTelemetryByEq.get(t.equipmentId) || 0;
      if (ts > prev) latestTelemetryByEq.set(t.equipmentId, ts);
    }
    if (t.isSimulated || t.dataSource === 'SIMULATED') {
      simulatedTelemetryCount += 1;
    } else {
      realTelemetryCount += 1;
    }
  }

  const byCategory: Record<string, number> = {
    'Solar PV': 0,
    Inverter: 0,
    'LFP Battery': 0,
    'Battery Management System': 0,
  };
  const byOperationalStatus: Record<string, number> = {
    operational: 0,
    warning: 0,
    critical: 0,
    offline: 0,
    maintenance: 0,
  };

  let simulatedEquipmentCount = 0;
  let realEquipmentCount = 0;
  let withFreshTelemetryCount = 0;
  let withStaleTelemetryCount = 0;
  let withoutTelemetryCount = 0;

  const eqIdsWithAssessments = new Set(
    dataset.assessments.map((a) => String(a.equipmentId || '')).filter(Boolean)
  );
  let needingPredictiveAssessmentCount = 0;

  for (const eq of filtered.matchingEquipment) {
    const raw = dataset.equipmentRaw.find(
      (r) => String(r.equipmentId || r.id || '') === eq.equipmentId
    );
    byCategory[eq.equipmentType] = (byCategory[eq.equipmentType] || 0) + 1;
    byOperationalStatus[eq.operationalStatus] =
      (byOperationalStatus[eq.operationalStatus] || 0) + 1;

    if (raw?.dataSource === 'SIMULATED' || raw?.provenance === 'simulated') {
      simulatedEquipmentCount += 1;
    } else {
      realEquipmentCount += 1;
    }

    const latestTs = latestTelemetryByEq.get(eq.equipmentId);
    if (!latestTs) {
      withoutTelemetryCount += 1;
    } else if (nowMs - latestTs > staleThresholdMs) {
      withStaleTelemetryCount += 1;
    } else {
      withFreshTelemetryCount += 1;
    }

    if (!eqIdsWithAssessments.has(eq.equipmentId)) {
      needingPredictiveAssessmentCount += 1;
    }
  }

  const openFaults = filtered.faults.filter(
    (f) => f.eventStatus !== 'RESOLVED' && f.eventStatus !== 'FALSE_POSITIVE'
  );
  const resolvedFaults = filtered.faults.filter((f) => f.eventStatus === 'RESOLVED');
  const falsePositiveFaults = filtered.faults.filter(
    (f) => f.eventStatus === 'FALSE_POSITIVE'
  );

  const bySeverity: Record<'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL', number> = {
    LOW: 0,
    MEDIUM: 0,
    HIGH: 0,
    CRITICAL: 0,
  };
  const categoryCountMap = new Map<string, number>();
  const faultsWithDiagnosticIds = new Set(
    filtered.diagnostics.map((d) => d.faultEventId).filter(Boolean)
  );
  let faultsWithDiagnostics = 0;

  for (const f of filtered.faults) {
    if (
      f.severity === 'LOW' ||
      f.severity === 'MEDIUM' ||
      f.severity === 'HIGH' ||
      f.severity === 'CRITICAL'
    ) {
      bySeverity[f.severity] = (bySeverity[f.severity] || 0) + 1;
    } else {
      bySeverity.LOW = (bySeverity.LOW || 0) + 1;
    }
    categoryCountMap.set(f.faultCategory, (categoryCountMap.get(f.faultCategory) || 0) + 1);
    if (faultsWithDiagnosticIds.has(f.faultId)) faultsWithDiagnostics += 1;
  }

  const recurringFaultCategories = Array.from(categoryCountMap.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 6)
    .map(([category, count]) => ({ category, count }));

  const pendingRecommendationsCount = filtered.recommendations.filter(
    (r) => r.status === 'PENDING_REVIEW'
  ).length;
  const pendingApprovalWorkOrdersCount = filtered.workOrders.filter(
    (w) =>
      w.approvalStatus === 'PENDING_APPROVAL' &&
      !['CANCELLED', 'REJECTED', 'COMPLETED'].includes(w.workStatus)
  ).length;
  const approvedWorkOrdersCount = filtered.workOrders.filter(
    (w) =>
      w.approvalStatus === 'APPROVED' &&
      ['APPROVED', 'ASSIGNED'].includes(w.workStatus)
  ).length;
  const assignedWorkOrdersCount = filtered.workOrders.filter(
    (w) => w.workStatus === 'ASSIGNED'
  ).length;
  const inProgressWorkOrdersCount = filtered.workOrders.filter(
    (w) => w.workStatus === 'IN_PROGRESS'
  ).length;
  const completedWorkOrders = filtered.workOrders.filter(
    (w) => w.workStatus === 'COMPLETED'
  );
  const rejectedWorkOrdersCount = filtered.workOrders.filter(
    (w) => w.workStatus === 'REJECTED' || w.approvalStatus === 'REJECTED'
  ).length;
  const overdueWorkOrders = filtered.workOrders.filter((w) => isWorkOrderOverdue(w, nowMs));

  // Resolution time computed strictly from persisted completed work orders
  const resolutionDurationsHours: number[] = [];
  for (const wo of completedWorkOrders) {
    const startMs = Date.parse(wo.createdAt || '');
    const endMs = Date.parse(wo.completedAt || wo.updatedAt || '');
    if (Number.isFinite(startMs) && Number.isFinite(endMs) && endMs >= startMs) {
      resolutionDurationsHours.push((endMs - startMs) / 3_600_000);
    }
  }
  const averageResolutionTimeHours =
    resolutionDurationsHours.length > 0
      ? Number(
          (
            resolutionDurationsHours.reduce((sum, v) => sum + v, 0) /
            resolutionDurationsHours.length
          ).toFixed(2)
        )
      : null;

  const actionableWorkOrdersCount = filtered.workOrders.filter(
    (w) => !['REJECTED', 'CANCELLED'].includes(w.workStatus)
  ).length;
  const maintenanceCompletionRate =
    actionableWorkOrdersCount > 0
      ? Number(((completedWorkOrders.length / actionableWorkOrdersCount) * 100).toFixed(1))
      : null;

  // Most frequently faulted equipment
  const issueCountByEq = new Map<
    string,
    { equipmentId: string; equipmentName: string; faultsCount: number; criticalCount: number; openWorkOrders: number }
  >();
  for (const eq of filtered.matchingEquipment) {
    issueCountByEq.set(eq.equipmentId, {
      equipmentId: eq.equipmentId,
      equipmentName: eq.equipmentName,
      faultsCount: 0,
      criticalCount: 0,
      openWorkOrders: 0,
    });
  }
  for (const f of filtered.faults) {
    const row = issueCountByEq.get(f.equipmentId);
    if (row) {
      row.faultsCount += 1;
      if (f.severity === 'CRITICAL') row.criticalCount += 1;
    }
  }
  for (const w of filtered.workOrders) {
    if (!['COMPLETED', 'REJECTED', 'CANCELLED'].includes(w.workStatus)) {
      const row = issueCountByEq.get(w.equipmentId);
      if (row) row.openWorkOrders += 1;
    }
  }
  const topRecurringEquipmentIssues = Array.from(issueCountByEq.values())
    .filter((r) => r.faultsCount > 0 || r.openWorkOrders > 0)
    .sort((a, b) => b.faultsCount + b.openWorkOrders - (a.faultsCount + a.openWorkOrders))
    .slice(0, 6);

  const sortedFaults = [...filtered.faults].sort(
    (a, b) =>
      (Date.parse(b.lastObservedAt || b.detectedAt || '') || 0) -
      (Date.parse(a.lastObservedAt || a.detectedAt || '') || 0)
  );
  const sortedHistory = [...filtered.maintenanceHistory].sort(
    (a, b) =>
      (Date.parse(b.completedAt || b.createdAt || '') || 0) -
      (Date.parse(a.completedAt || a.createdAt || '') || 0)
  );
  const sortedReports = [...filtered.reports].sort(
    (a, b) =>
      (Date.parse(String(b.generatedAt || b.createdAt || '')) || 0) -
      (Date.parse(String(a.generatedAt || a.createdAt || '')) || 0)
  );

  const hasAnyData =
    filtered.matchingEquipment.length > 0 ||
    filtered.faults.length > 0 ||
    filtered.workOrders.length > 0 ||
    filtered.reports.length > 0;

  return {
    generatedAt: new Date().toISOString(),
    appliedFilters: filters,
    hasAnyData,
    emptyStateNotice: hasAnyData
      ? null
      : 'No persisted equipment, fault, or maintenance records match the current filter criteria.',
    dataProvenance: {
      containsSimulatedData: simulatedEquipmentCount > 0 || simulatedTelemetryCount > 0,
      simulatedEquipmentCount,
      realEquipmentCount,
      simulatedTelemetryCount,
      realTelemetryCount,
    },
    equipmentOverview: {
      totalMonitored: filtered.matchingEquipment.length,
      byCategory,
      byOperationalStatus,
      healthyCount: byOperationalStatus.operational || 0,
      warningCount: byOperationalStatus.warning || 0,
      criticalOrFaultCount: byOperationalStatus.critical || 0,
      offlineOrMaintenanceCount:
        (byOperationalStatus.offline || 0) + (byOperationalStatus.maintenance || 0),
      needingPredictiveAssessmentCount,
      withFreshTelemetryCount,
      withStaleTelemetryCount,
      withoutTelemetryCount,
    },
    faultIntelligence: {
      totalFaults: filtered.faults.length,
      openFaultsCount: openFaults.length,
      resolvedFaultsCount: resolvedFaults.length,
      falsePositiveCount: falsePositiveFaults.length,
      bySeverity,
      recurringFaultCategories,
      diagnosticCoverage: {
        faultsWithDiagnostics,
        faultsWithoutDiagnostics: Math.max(0, filtered.faults.length - faultsWithDiagnostics),
        coverageRatio:
          filtered.faults.length > 0
            ? Number((faultsWithDiagnostics / filtered.faults.length).toFixed(2))
            : null,
      },
      recentFaults: sortedFaults.slice(0, 8),
      faultTimeline: buildDailyBucketCounts(
        filtered.faults,
        (f) => f.detectedAt || f.createdAt,
        (f, b) => {
          b[f.severity] = (b[f.severity] || 0) + 1;
        }
      ),
    },
    maintenanceIntelligence: {
      totalRecommendations: filtered.recommendations.length,
      pendingRecommendationsCount,
      totalWorkOrders: filtered.workOrders.length,
      pendingApprovalWorkOrdersCount,
      approvedWorkOrdersCount,
      assignedWorkOrdersCount,
      inProgressWorkOrdersCount,
      completedWorkOrdersCount: completedWorkOrders.length,
      rejectedWorkOrdersCount,
      overdueWorkOrdersCount: overdueWorkOrders.length,
      maintenanceHistoryCount: filtered.maintenanceHistory.length,
      recentCompletedWork: sortedHistory.slice(0, 8),
      overdueWorkOrders: overdueWorkOrders.slice(0, 8),
    },
    operationalAnalytics: {
      averageResolutionTimeHours,
      resolutionSampleCount: resolutionDurationsHours.length,
      maintenanceCompletionRate,
      telemetryTotalInScope: filtered.telemetry.length,
      telemetryCoverageRatio:
        filtered.matchingEquipment.length > 0
          ? Number(
              (
                (filtered.matchingEquipment.length - withoutTelemetryCount) /
                filtered.matchingEquipment.length
              ).toFixed(2)
            )
          : null,
      telemetryActivityTimeline: buildDailyBucketCounts(
        filtered.telemetry,
        (t) => t.timestamp || t.receivedAt,
        (t, b) => {
          const k = t.isSimulated || t.dataSource === 'SIMULATED' ? 'SIMULATED' : 'REAL_OR_MANUAL';
          b[k] = (b[k] || 0) + 1;
        }
      ),
      faultTrendsByDay: buildDailyBucketCounts(
        filtered.faults,
        (f) => f.detectedAt || f.createdAt,
        (f, b) => {
          b[f.severity] = (b[f.severity] || 0) + 1;
        }
      ),
      completionTrendsByDay: buildDailyBucketCounts(
        filtered.maintenanceHistory,
        (h) => h.completedAt || h.createdAt
      ),
      topRecurringEquipmentIssues,
    },
    reportsSummary: {
      totalReports: filtered.reports.length,
      completedReports: filtered.reports.filter((r) => r.reportStatus === 'COMPLETED').length,
      failedReports: filtered.reports.filter((r) => r.reportStatus === 'FAILED').length,
      recentReports: sortedReports.slice(0, 6).map((r) => ({
        reportId: String(r.reportId || r.id || ''),
        reportCode: String(r.reportCode || ''),
        reportType: String(r.reportType || ''),
        title: String(r.title || ''),
        equipmentId: r.equipmentId ? String(r.equipmentId) : undefined,
        equipmentName: r.equipmentName ? String(r.equipmentName) : undefined,
        reportStatus: String(r.reportStatus || 'COMPLETED'),
        dataProvenance: String(r.dataProvenance || 'NONE'),
        generatedAt: String(r.generatedAt || r.createdAt || ''),
        fileSizeBytes: typeof r.fileSizeBytes === 'number' ? r.fileSizeBytes : 0,
      })),
    },
    pendingActions: {
      pendingApprovals: filtered.workOrders
        .filter(
          (w) =>
            w.approvalStatus === 'PENDING_APPROVAL' &&
            !['CANCELLED', 'REJECTED', 'COMPLETED'].includes(w.workStatus)
        )
        .slice(0, 6),
      unresolvedCriticalOrHighFaults: openFaults
        .filter((f) => f.severity === 'CRITICAL' || f.severity === 'HIGH')
        .slice(0, 6),
      overdueWorkOrders: overdueWorkOrders.slice(0, 6),
    },
  };
}

export async function getFaultAnalytics(
  idToken: string,
  ownerUid: string,
  filters: OperationalAnalyticsFilters
) {
  const exec = await getExecutiveAnalytics(idToken, ownerUid, filters);
  const dataset = await fetchOwnedOperationalDataset(idToken, ownerUid);
  const filtered = filterDataset(dataset, filters);

  const byStatus: Record<string, number> = {};
  for (const f of filtered.faults) {
    byStatus[f.eventStatus] = (byStatus[f.eventStatus] || 0) + 1;
  }

  return {
    generatedAt: exec.generatedAt,
    appliedFilters: filters,
    totalFaults: exec.faultIntelligence.totalFaults,
    openFaultsCount: exec.faultIntelligence.openFaultsCount,
    resolvedFaultsCount: exec.faultIntelligence.resolvedFaultsCount,
    falsePositiveCount: exec.faultIntelligence.falsePositiveCount,
    bySeverity: exec.faultIntelligence.bySeverity,
    byStatus,
    recurringFaultCategories: exec.faultIntelligence.recurringFaultCategories,
    diagnosticCoverage: exec.faultIntelligence.diagnosticCoverage,
    faultTimeline: exec.faultIntelligence.faultTimeline,
    faults: filtered.faults
      .sort(
        (a, b) =>
          (Date.parse(b.lastObservedAt || b.detectedAt || '') || 0) -
          (Date.parse(a.lastObservedAt || a.detectedAt || '') || 0)
      )
      .slice(0, 50),
  };
}

export async function getMaintenanceAnalytics(
  idToken: string,
  ownerUid: string,
  filters: OperationalAnalyticsFilters
) {
  const exec = await getExecutiveAnalytics(idToken, ownerUid, filters);
  const dataset = await fetchOwnedOperationalDataset(idToken, ownerUid);
  const filtered = filterDataset(dataset, filters);

  const byPriority: Record<string, number> = {
    LOW: 0,
    MEDIUM: 0,
    HIGH: 0,
    CRITICAL: 0,
  };
  for (const w of filtered.workOrders) {
    byPriority[w.priority] = (byPriority[w.priority] || 0) + 1;
  }

  return {
    generatedAt: exec.generatedAt,
    appliedFilters: filters,
    summary: exec.maintenanceIntelligence,
    byPriority,
    averageResolutionTimeHours: exec.operationalAnalytics.averageResolutionTimeHours,
    maintenanceCompletionRate: exec.operationalAnalytics.maintenanceCompletionRate,
    completionTrendsByDay: exec.operationalAnalytics.completionTrendsByDay,
    recommendations: filtered.recommendations.slice(0, 40),
    workOrders: filtered.workOrders.slice(0, 40),
    maintenanceHistory: filtered.maintenanceHistory.slice(0, 40),
  };
}

export async function getEquipmentFleetAnalytics(
  idToken: string,
  ownerUid: string,
  filters: OperationalAnalyticsFilters
) {
  const dataset = await fetchOwnedOperationalDataset(idToken, ownerUid);
  const filtered = filterDataset(dataset, filters);
  const nowMs = Date.now();
  const staleThresholdMs = 300_000;

  const latestAssessmentByEq = new Map<string, Record<string, unknown>>();
  for (const a of [...dataset.assessments].sort(
    (x, y) =>
      (Date.parse(String(y.assessedAt || y.createdAt || '')) || 0) -
      (Date.parse(String(x.assessedAt || x.createdAt || '')) || 0)
  )) {
    const eqId = String(a.equipmentId || '');
    if (eqId && !latestAssessmentByEq.has(eqId)) latestAssessmentByEq.set(eqId, a);
  }

  const latestInsightByEq = new Map<string, Record<string, unknown>>();
  for (const ins of [...dataset.predictiveInsights].sort(
    (x, y) =>
      (Date.parse(String(y.generatedAt || y.createdAt || '')) || 0) -
      (Date.parse(String(x.generatedAt || x.createdAt || '')) || 0)
  )) {
    const eqId = String(ins.equipmentId || '');
    if (eqId && !latestInsightByEq.has(eqId)) latestInsightByEq.set(eqId, ins);
  }

  const items = filtered.matchingEquipment.map((eq) => {
    const eqTelemetry = filtered.telemetry.filter((t) => t.equipmentId === eq.equipmentId);
    const latestTs = eqTelemetry
      .map((t) => Date.parse(t.timestamp || t.receivedAt || ''))
      .filter((ms) => Number.isFinite(ms))
      .sort((a, b) => b - a)[0];

    const eqFaults = filtered.faults.filter((f) => f.equipmentId === eq.equipmentId);
    const activeFaults = eqFaults.filter(
      (f) => f.eventStatus !== 'RESOLVED' && f.eventStatus !== 'FALSE_POSITIVE'
    );
    const eqWos = filtered.workOrders.filter((w) => w.equipmentId === eq.equipmentId);
    const eqHist = filtered.maintenanceHistory.filter((h) => h.equipmentId === eq.equipmentId);

    const assessment = latestAssessmentByEq.get(eq.equipmentId);
    const insight = latestInsightByEq.get(eq.equipmentId);
    const raw = dataset.equipmentRaw.find(
      (r) => String(r.equipmentId || r.id || '') === eq.equipmentId
    );
    const healthIdx = assessment?.healthIndex as Record<string, unknown> | undefined;

    return {
      equipmentId: eq.equipmentId,
      assetCode: String(raw?.assetCode || eq.equipmentId),
      equipmentName: eq.equipmentName,
      equipmentType: eq.equipmentType,
      manufacturer: eq.manufacturer,
      model: eq.model,
      installationLocation: eq.installationLocation,
      operationalStatus: eq.operationalStatus,
      dataSource: String(raw?.dataSource || 'MANUAL_ENTRY'),
      telemetryCount: eqTelemetry.length,
      latestTelemetryAt: latestTs ? new Date(latestTs).toISOString() : null,
      telemetryFreshness: !latestTs
        ? 'NO_DATA'
        : nowMs - latestTs > staleThresholdMs
        ? 'STALE'
        : 'FRESH',
      totalFaultsCount: eqFaults.length,
      activeFaultsCount: activeFaults.length,
      criticalFaultsCount: activeFaults.filter((f) => f.severity === 'CRITICAL').length,
      openWorkOrdersCount: eqWos.filter(
        (w) => !['COMPLETED', 'REJECTED', 'CANCELLED'].includes(w.workStatus)
      ).length,
      completedMaintenanceCount: eqHist.length,
      latestCondition: assessment ? String(assessment.overallCondition || 'UNKNOWN') : null,
      latestHealthScore:
        healthIdx && typeof healthIdx.score === 'number' ? healthIdx.score : null,
      latestPredictiveOutcome: insight ? String(insight.outcome || '') : null,
      needsAssessment: !assessment,
    };
  });

  return {
    generatedAt: new Date().toISOString(),
    appliedFilters: filters,
    totalEquipment: items.length,
    equipment: items,
  };
}
