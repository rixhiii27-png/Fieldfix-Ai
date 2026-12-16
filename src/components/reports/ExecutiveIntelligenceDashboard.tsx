import React, { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  AlertOctagon,
  BarChart3,
  CheckCircle2,
  Clock,
  Download,
  FileText,
  Filter,
  Loader2,
  RefreshCw,
  ShieldAlert,
  Wrench,
} from 'lucide-react';
import { downloadPhase10ReportPdfApi, fetchExecutiveAnalyticsApi } from '../../lib/apiClient';
import type {
  Phase10AnalyticsFilters,
  Phase10ExecutiveAnalyticsResponse,
  Phase10ReportType,
  Phase2EquipmentType,
  SavedEquipmentRecord,
} from '../../types/fieldfix';

interface ExecutiveIntelligenceDashboardProps {
  isAuthenticated: boolean;
  savedEquipment: SavedEquipmentRecord[];
  onOpenReportInCentre: (reportId: string) => void;
  onJumpToReportsCentre: () => void;
}

const CATEGORIES: Phase2EquipmentType[] = [
  'Solar PV',
  'Inverter',
  'LFP Battery',
  'Battery Management System',
];

const REPORT_TYPES: Phase10ReportType[] = [
  'EQUIPMENT_HEALTH_REPORT',
  'FAULT_INVESTIGATION_REPORT',
  'PREVENTIVE_MAINTENANCE_REPORT',
  'COMPLETED_WORK_ORDER_REPORT',
  'TELEMETRY_ANALYSIS_REPORT',
  'PERIODIC_MAINTENANCE_SUMMARY',
  'EXECUTIVE_OPERATIONAL_REPORT',
];

export const ExecutiveIntelligenceDashboard: React.FC<ExecutiveIntelligenceDashboardProps> = ({
  isAuthenticated,
  savedEquipment,
  onOpenReportInCentre,
  onJumpToReportsCentre,
}) => {
  const [filters, setFilters] = useState<Phase10AnalyticsFilters>({});
  const [data, setData] = useState<Phase10ExecutiveAnalyticsResponse | null>(null);
  const [loading, setLoading] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const loadExecutive = useCallback(async () => {
    if (!isAuthenticated) return;
    setLoading(true);
    setErrorMsg(null);
    try {
      const res = await fetchExecutiveAnalyticsApi(filters);
      setData(res);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to load executive analytics.');
    } finally {
      setLoading(false);
    }
  }, [isAuthenticated, filters]);

  useEffect(() => {
    loadExecutive();
  }, [loadExecutive]);

  if (!isAuthenticated) {
    return (
      <div className="ff-panel rounded-lg p-8 text-center space-y-2">
        <BarChart3 className="w-7 h-7 text-[#A9927D] mx-auto" />
        <h3 className="font-display text-base font-semibold text-[#F2F4F3]">
          Sign in to View Executive Operational Intelligence
        </h3>
        <p className="text-xs text-[#A9927D] max-w-md mx-auto">
          Executive metrics aggregate strictly from your persisted Cloud Firestore equipment,
          telemetry, fault, work order, and report records.
        </p>
      </div>
    );
  }

  const updateFilter = <K extends keyof Phase10AnalyticsFilters>(
    key: K,
    val: Phase10AnalyticsFilters[K] | ''
  ) => {
    setFilters((prev) => {
      const next = { ...prev };
      if (val === '' || val === undefined || val === false) {
        delete next[key];
      } else {
        next[key] = val as Phase10AnalyticsFilters[K];
      }
      return next;
    });
  };

  const controlClass =
    'mt-1 w-full rounded bg-[#0A0908] border border-[#5E503F]/60 px-2 py-1.5 text-xs text-[#F2F4F3] focus:outline-none focus:border-[#A9927D]';

  return (
    <div className="space-y-6">
      {/* Multi-Filter Analytics Bar */}
      <div className="ff-panel rounded-lg p-4 sm:p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-[#5E503F]/50">
          <div className="flex items-center gap-2">
            <Filter className="w-4 h-4 text-[#A9927D]" />
            <h2 className="font-display text-sm font-semibold text-[#F2F4F3]">
              Executive Intelligence Filters
            </h2>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setFilters({})}
              className="px-2.5 py-1 rounded bg-[#0A0908] border border-[#5E503F]/55 text-[11px] text-[#A9927D] hover:text-[#F2F4F3] hover:border-[#A9927D] cursor-pointer"
            >
              Reset All
            </button>
            <button
              type="button"
              onClick={loadExecutive}
              disabled={loading}
              className="ff-btn-secondary px-2.5 py-1 text-[11px] inline-flex items-center gap-1 cursor-pointer"
            >
              <RefreshCw className={`w-3 h-3 ${loading ? 'animate-spin' : ''}`} /> Refresh
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-7 gap-2.5">
          <label className="block">
            <span className="font-mono-tabular text-[10px] text-[#8A7A68]">From Date</span>
            <input
              type="date"
              value={filters.from || ''}
              onChange={(e) => updateFilter('from', e.target.value)}
              className={controlClass}
            />
          </label>
          <label className="block">
            <span className="font-mono-tabular text-[10px] text-[#8A7A68]">To Date</span>
            <input
              type="date"
              value={filters.to || ''}
              onChange={(e) => updateFilter('to', e.target.value)}
              className={controlClass}
            />
          </label>
          <label className="block">
            <span className="font-mono-tabular text-[10px] text-[#8A7A68]">Category</span>
            <select
              value={filters.category || ''}
              onChange={(e) => updateFilter('category', e.target.value as Phase2EquipmentType | '')}
              className={controlClass}
            >
              <option value="">All Categories</option>
              {CATEGORIES.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </label>
          <label className="block">
            <span className="font-mono-tabular text-[10px] text-[#8A7A68]">Equipment</span>
            <select
              value={filters.equipmentId || ''}
              onChange={(e) => updateFilter('equipmentId', e.target.value)}
              className={controlClass}
            >
              <option value="">All Equipment</option>
              {savedEquipment.map((eq) => (
                <option key={eq.equipmentId} value={eq.equipmentId}>
                  {eq.assetCode}
                </option>
              ))}
            </select>
          </label>
          <label className="block">
            <span className="font-mono-tabular text-[10px] text-[#8A7A68]">Fault Severity</span>
            <select
              value={filters.severity || ''}
              onChange={(e) =>
                updateFilter(
                  'severity',
                  e.target.value as 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL' | ''
                )
              }
              className={controlClass}
            >
              <option value="">All Severities</option>
              <option value="CRITICAL">CRITICAL</option>
              <option value="HIGH">HIGH</option>
              <option value="MEDIUM">MEDIUM</option>
              <option value="LOW">LOW</option>
            </select>
          </label>
          <label className="block">
            <span className="font-mono-tabular text-[10px] text-[#8A7A68]">Work Order Status</span>
            <select
              value={filters.workOrderStatus || ''}
              onChange={(e) => updateFilter('workOrderStatus', e.target.value)}
              className={controlClass}
            >
              <option value="">All Statuses</option>
              <option value="PENDING_APPROVAL">PENDING_APPROVAL</option>
              <option value="APPROVED">APPROVED</option>
              <option value="ASSIGNED">ASSIGNED</option>
              <option value="IN_PROGRESS">IN_PROGRESS</option>
              <option value="COMPLETED">COMPLETED</option>
              <option value="OVERDUE">OVERDUE</option>
            </select>
          </label>
          <label className="block">
            <span className="font-mono-tabular text-[10px] text-[#8A7A68]">Report Type</span>
            <select
              value={filters.reportType || ''}
              onChange={(e) => updateFilter('reportType', e.target.value as Phase10ReportType | '')}
              className={controlClass}
            >
              <option value="">All Report Types</option>
              {REPORT_TYPES.map((rt) => (
                <option key={rt} value={rt}>
                  {rt.replace(/_/g, ' ')}
                </option>
              ))}
            </select>
          </label>
        </div>

        <label className="inline-flex items-center gap-2 text-xs text-[#A9927D] cursor-pointer pt-1">
          <input
            type="checkbox"
            checked={Boolean(filters.excludeSimulated)}
            onChange={(e) => updateFilter('excludeSimulated', e.target.checked)}
            className="accent-[#49111C]"
          />
          <span>Exclude SIMULATED equipment &amp; telemetry records</span>
        </label>
      </div>

      {errorMsg && (
        <div className="p-3 rounded-md bg-[#49111C]/35 border border-[#C84B59]/50 text-xs text-[#F2F4F3]">
          {errorMsg}
        </div>
      )}

      {loading && !data ? (
        <div className="ff-panel rounded-lg p-12 text-center text-xs text-[#A9927D] flex items-center justify-center gap-2">
          <Loader2 className="w-4 h-4 animate-spin text-[#A9927D]" /> Computing operational analytics
          from persisted records...
        </div>
      ) : data && !data.hasAnyData ? (
        <div className="ff-panel rounded-lg p-10 text-center space-y-2">
          <BarChart3 className="w-7 h-7 text-[#8A7A68] mx-auto" />
          <p className="text-sm font-medium text-[#F2F4F3]">{data.emptyStateNotice}</p>
          <p className="text-xs text-[#A9927D]">
            Adjust or reset filters above, or register equipment and telemetry in Smart Command
            Center.
          </p>
        </div>
      ) : (
        data && (
          <>
            {data.dataProvenance.containsSimulatedData && (
              <div className="p-3 rounded-md bg-[#C68B45]/10 border border-[#C68B45]/45 text-xs text-[#C68B45] flex flex-wrap items-center justify-between gap-2">
                <span className="flex items-center gap-2">
                  <ShieldAlert className="w-4 h-4 shrink-0" />
                  Dataset includes {data.dataProvenance.simulatedEquipmentCount} SIMULATED equipment
                  &amp; {data.dataProvenance.simulatedTelemetryCount} SIMULATED telemetry reading(s)
                  alongside {data.dataProvenance.realTelemetryCount} real/manual reading(s).
                </span>
              </div>
            )}

            {/* 4 Executive Summary Cards */}
            <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
              <div className="ff-panel rounded-lg p-4 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="font-mono-tabular text-[11px] uppercase text-[#A9927D]">
                    Equipment Fleet
                  </span>
                  <Activity className="w-4 h-4 text-[#A9927D]" />
                </div>
                <p className="font-mono-tabular text-2xl font-bold text-[#F2F4F3]">
                  {data.equipmentOverview.totalMonitored}
                </p>
                <p className="text-xs text-[#A9927D]">
                  {data.equipmentOverview.healthyCount} healthy · {data.equipmentOverview.warningCount}{' '}
                  warning · {data.equipmentOverview.criticalOrFaultCount} critical
                </p>
                <p className="font-mono-tabular text-[10px] text-[#8A7A68]">
                  {data.equipmentOverview.needingPredictiveAssessmentCount} needing predictive
                  assessment
                </p>
              </div>

              <div className="ff-panel rounded-lg p-4 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="font-mono-tabular text-[11px] uppercase text-[#C68B45]">
                    Fault Intelligence
                  </span>
                  <AlertOctagon className="w-4 h-4 text-[#C68B45]" />
                </div>
                <p className="font-mono-tabular text-2xl font-bold text-[#F2F4F3]">
                  {data.faultIntelligence.openFaultsCount}{' '}
                  <span className="text-sm font-normal text-[#A9927D]">
                    open / {data.faultIntelligence.totalFaults} total
                  </span>
                </p>
                <p className="text-xs text-[#A9927D]">
                  {data.faultIntelligence.bySeverity.CRITICAL} critical ·{' '}
                  {data.faultIntelligence.bySeverity.HIGH} high ·{' '}
                  {data.faultIntelligence.resolvedFaultsCount} resolved
                </p>
                <p className="font-mono-tabular text-[10px] text-[#8A7A68]">
                  Diagnostic coverage:{' '}
                  {data.faultIntelligence.diagnosticCoverage.coverageRatio !== null
                    ? `${Math.round(data.faultIntelligence.diagnosticCoverage.coverageRatio * 100)}%`
                    : 'No faults'}
                </p>
              </div>

              <div className="ff-panel rounded-lg p-4 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="font-mono-tabular text-[11px] uppercase text-[#6B9E78]">
                    Maintenance Lifecycle
                  </span>
                  <Wrench className="w-4 h-4 text-[#6B9E78]" />
                </div>
                <p className="font-mono-tabular text-2xl font-bold text-[#F2F4F3]">
                  {data.maintenanceIntelligence.totalWorkOrders}{' '}
                  <span className="text-sm font-normal text-[#A9927D]">work orders</span>
                </p>
                <p className="text-xs text-[#A9927D]">
                  {data.maintenanceIntelligence.pendingApprovalWorkOrdersCount} pending approval ·{' '}
                  {data.maintenanceIntelligence.inProgressWorkOrdersCount} in progress ·{' '}
                  {data.maintenanceIntelligence.completedWorkOrdersCount} completed
                </p>
                <p
                  className={`font-mono-tabular text-[10px] ${
                    data.maintenanceIntelligence.overdueWorkOrdersCount > 0
                      ? 'text-[#E07A86]'
                      : 'text-[#8A7A68]'
                  }`}
                >
                  Overdue work orders: {data.maintenanceIntelligence.overdueWorkOrdersCount}
                </p>
              </div>

              <div className="ff-panel rounded-lg p-4 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="font-mono-tabular text-[11px] uppercase text-[#A9927D]">
                    Operational Efficiency
                  </span>
                  <Clock className="w-4 h-4 text-[#A9927D]" />
                </div>
                <p className="font-mono-tabular text-2xl font-bold text-[#F2F4F3]">
                  {data.operationalAnalytics.maintenanceCompletionRate !== null
                    ? `${data.operationalAnalytics.maintenanceCompletionRate}%`
                    : 'N/A'}
                </p>
                <p className="text-xs text-[#A9927D]">
                  Avg resolution:{' '}
                  {data.operationalAnalytics.averageResolutionTimeHours !== null
                    ? `${data.operationalAnalytics.averageResolutionTimeHours} hrs`
                    : 'No completed WO duration'}
                </p>
                <p className="font-mono-tabular text-[10px] text-[#8A7A68]">
                  Reports generated: {data.reportsSummary.totalReports} (
                  {data.reportsSummary.completedReports} completed)
                </p>
              </div>
            </div>

            {/* Middle Charts Row: Category Breakdown & Daily Fault/Telemetry Activity */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              <div className="ff-panel rounded-lg p-5 space-y-4">
                <h3 className="font-display text-sm font-semibold text-[#F2F4F3]">
                  Equipment Distribution &amp; Fault Severity
                </h3>
                <div className="space-y-3">
                  {Object.entries(data.equipmentOverview.byCategory).map(([cat, count]) => {
                    const max = Math.max(1, data.equipmentOverview.totalMonitored);
                    const pct = Math.round((count / max) * 100);
                    return (
                      <div key={cat} className="space-y-1">
                        <div className="flex justify-between text-xs">
                          <span className="text-[#A9927D]">{cat}</span>
                          <span className="font-mono-tabular text-[#F2F4F3]">{count}</span>
                        </div>
                        <div className="h-2 rounded-sm bg-[#0A0908] border border-[#5E503F]/50 overflow-hidden">
                          <div
                            className="h-full bg-[#A9927D]"
                            style={{ width: `${pct}%` }}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>

                <div className="pt-3 border-t border-[#5E503F]/50 space-y-2">
                  <p className="font-mono-tabular text-[11px] uppercase text-[#8A7A68]">
                    Fault Severity Breakdown
                  </p>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                    {(['CRITICAL', 'HIGH', 'MEDIUM', 'LOW'] as const).map((sev) => (
                      <div
                        key={sev}
                        className="p-2.5 rounded bg-[#0A0908] border border-[#5E503F]/50 text-center"
                      >
                        <p className="font-mono-tabular text-[10px] text-[#8A7A68]">{sev}</p>
                        <p
                          className={`mt-1 font-mono-tabular text-base font-bold ${
                            sev === 'CRITICAL'
                              ? 'text-[#C84B59]'
                              : sev === 'HIGH'
                                ? 'text-[#C68B45]'
                                : 'text-[#F2F4F3]'
                          }`}
                        >
                          {data.faultIntelligence.bySeverity[sev] || 0}
                        </p>
                      </div>
                    ))}
                  </div>
                </div>
              </div>

              <div className="ff-panel rounded-lg p-5 space-y-4">
                <h3 className="font-display text-sm font-semibold text-[#F2F4F3]">
                  Telemetry &amp; Fault Trend Timeline (Daily Persisted Buckets)
                </h3>
                {data.operationalAnalytics.telemetryActivityTimeline.length === 0 &&
                data.operationalAnalytics.faultTrendsByDay.length === 0 ? (
                  <p className="text-xs text-[#8A7A68] py-8 text-center">
                    No timestamped telemetry or fault records exist in this filtered window.
                  </p>
                ) : (
                  <div className="space-y-4">
                    <div>
                      <p className="font-mono-tabular text-[10px] uppercase text-[#A9927D] mb-1.5">
                        Telemetry Readings Per Day (
                        {data.operationalAnalytics.telemetryTotalInScope} total)
                      </p>
                      <div className="flex items-end gap-1.5 h-24 p-2 rounded bg-[#0A0908] border border-[#5E503F]/50">
                        {data.operationalAnalytics.telemetryActivityTimeline.slice(-14).map((b) => {
                          const maxC = Math.max(
                            1,
                            ...data.operationalAnalytics.telemetryActivityTimeline.map((x) => x.count)
                          );
                          const hPct = Math.max(12, Math.round((b.count / maxC) * 100));
                          return (
                            <div
                              key={b.date}
                              className="flex-1 flex flex-col items-center justify-end h-full group"
                              title={`${b.date}: ${b.count} readings`}
                            >
                              <div
                                className="w-full rounded-t-[2px] bg-[#A9927D]/85 hover:bg-[#F2F4F3] transition-colors"
                                style={{ height: `${hPct}%` }}
                              />
                              <span className="font-mono-tabular text-[9px] text-[#8A7A68] mt-1 truncate max-w-full">
                                {b.date.slice(5)}
                              </span>
                            </div>
                          );
                        })}
                      </div>
                    </div>

                    {data.operationalAnalytics.topRecurringEquipmentIssues.length > 0 && (
                      <div className="space-y-1.5">
                        <p className="font-mono-tabular text-[10px] uppercase text-[#C68B45]">
                          Most Frequently Faulted / Active Equipment
                        </p>
                        <div className="divide-y divide-[#5E503F]/40">
                          {data.operationalAnalytics.topRecurringEquipmentIssues
                            .slice(0, 4)
                            .map((item) => (
                              <div
                                key={item.equipmentId}
                                className="py-1.5 flex justify-between text-xs"
                              >
                                <span className="text-[#F2F4F3] truncate pr-2">
                                  {item.equipmentName}
                                </span>
                                <span className="font-mono-tabular text-[#C68B45] shrink-0">
                                  {item.faultsCount} faults · {item.openWorkOrders} open WOs
                                </span>
                              </div>
                            ))}
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>

            {/* Bottom Row: Pending Actions & Recent Reports */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              <div className="ff-panel rounded-lg p-5 space-y-3">
                <h3 className="font-display text-sm font-semibold text-[#F2F4F3] flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 text-[#C68B45]" />
                  Pending Operational Actions
                </h3>
                <div className="space-y-2 text-xs">
                  {data.pendingActions.pendingApprovals.length === 0 &&
                  data.pendingActions.unresolvedCriticalOrHighFaults.length === 0 &&
                  data.pendingActions.overdueWorkOrders.length === 0 ? (
                    <p className="text-[#8A7A68] py-3">
                      No pending approvals, critical faults, or overdue work orders in this filter
                      scope.
                    </p>
                  ) : (
                    <>
                      {data.pendingActions.pendingApprovals.map((w) => (
                        <div
                          key={w.workOrderId}
                          className="p-2.5 rounded bg-[#0A0908] border border-[#5E503F]/50"
                        >
                          <span className="font-mono-tabular text-[10px] text-[#C68B45]">
                            PENDING APPROVAL · {w.orderCode}
                          </span>
                          <p className="text-[#F2F4F3] font-medium mt-0.5">{w.title}</p>
                        </div>
                      ))}
                      {data.pendingActions.unresolvedCriticalOrHighFaults.map((f) => (
                        <div
                          key={f.faultId}
                          className="p-2.5 rounded bg-[#49111C]/25 border border-[#C84B59]/45"
                        >
                          <span className="font-mono-tabular text-[10px] text-[#E07A86]">
                            {f.severity} FAULT · {f.faultCategory}
                          </span>
                          <p className="text-[#F2F4F3] mt-0.5 line-clamp-2">{f.observation}</p>
                        </div>
                      ))}
                      {data.pendingActions.overdueWorkOrders.map((w) => (
                        <div
                          key={`overdue-${w.workOrderId}`}
                          className="p-2.5 rounded bg-[#49111C]/25 border border-[#C84B59]/45"
                        >
                          <span className="font-mono-tabular text-[10px] text-[#E07A86]">
                            OVERDUE WORK ORDER · Due {w.proposedDate}
                          </span>
                          <p className="text-[#F2F4F3] mt-0.5">
                            {w.orderCode}: {w.title}
                          </p>
                        </div>
                      ))}
                    </>
                  )}
                </div>
              </div>

              <div className="ff-panel rounded-lg p-5 space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="font-display text-sm font-semibold text-[#F2F4F3] flex items-center gap-2">
                    <FileText className="w-4 h-4 text-[#A9927D]" />
                    Recent Maintenance Reports
                  </h3>
                  <button
                    type="button"
                    onClick={onJumpToReportsCentre}
                    className="font-mono-tabular text-[11px] text-[#A9927D] hover:text-[#F2F4F3] underline cursor-pointer"
                  >
                    Open Reports Centre →
                  </button>
                </div>

                {data.reportsSummary.recentReports.length === 0 ? (
                  <p className="text-xs text-[#8A7A68] py-3">
                    No generated PDF reports yet. Open Reports Centre to generate your first
                    evidence-based report.
                  </p>
                ) : (
                  <div className="divide-y divide-[#5E503F]/40">
                    {data.reportsSummary.recentReports.map((rep) => (
                      <div
                        key={rep.reportId}
                        className="py-2.5 flex items-center justify-between gap-2"
                      >
                        <button
                          type="button"
                          onClick={() => onOpenReportInCentre(rep.reportId)}
                          className="text-left min-w-0 flex-1 cursor-pointer group"
                        >
                          <p className="text-xs font-medium text-[#F2F4F3] group-hover:text-[#A9927D] truncate transition-colors">
                            {rep.title}
                          </p>
                          <p className="font-mono-tabular text-[10px] text-[#8A7A68]">
                            {rep.reportCode} · {rep.reportStatus} ·{' '}
                            {new Date(rep.generatedAt).toLocaleString()}
                          </p>
                        </button>
                        {rep.reportStatus === 'COMPLETED' && (
                          <button
                            type="button"
                            onClick={() =>
                              downloadPhase10ReportPdfApi(rep.reportId, `${rep.reportCode}.pdf`)
                            }
                            className="p-2 rounded bg-[#0A0908] border border-[#5E503F]/55 text-[#A9927D] hover:border-[#A9927D] hover:text-[#F2F4F3] shrink-0 cursor-pointer"
                            title="Download PDF"
                          >
                            <Download className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </>
        )
      )}
    </div>
  );
};
