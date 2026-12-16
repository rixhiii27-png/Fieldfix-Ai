import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  FileText,
  Filter,
  Loader2,
  Printer,
  RefreshCw,
  Search,
  ShieldAlert,
  Sparkles,
} from 'lucide-react';
import {
  downloadPhase10ReportPdfApi,
  fetchPhase10ReportByIdApi,
  fetchPhase10ReportsApi,
  fetchPhase6WorkOrders,
  fetchStoredFaultEvents,
  generatePhase10ReportApi,
} from '../../lib/apiClient';
import type {
  MaintenanceReportRecord,
  Phase10ReportSnapshotRecord,
  Phase10ReportType,
  Phase6WorkOrderRecord,
  SavedEquipmentRecord,
  StoredFaultEventRecord,
} from '../../types/fieldfix';
import { StatusBadge } from '../ui/StatusBadge';

interface ReportsCentrePanelProps {
  isAuthenticated: boolean;
  savedEquipment: SavedEquipmentRecord[];
  // Legacy local-demo props when unauthenticated
  legacyReports: MaintenanceReportRecord[];
  legacyAssetsCount: number;
  legacyAnomaliesCount: number;
  legacyDiagnosesCount: number;
  legacyWorkOrdersCount: number;
  legacyGenerating: boolean;
  legacyReportError: string | null;
  legacyReportType: MaintenanceReportRecord['reportType'];
  onLegacyReportTypeChange: (val: MaintenanceReportRecord['reportType']) => void;
  onGenerateLegacyReport: () => Promise<void>;
  preselectedReportId?: string | null;
}

const REPORT_TYPE_OPTIONS: Array<{
  value: Phase10ReportType;
  label: string;
  needsEquipment?: boolean;
  supportsFault?: boolean;
  supportsWorkOrder?: boolean;
}> = [
  { value: 'EQUIPMENT_HEALTH_REPORT', label: 'Equipment Health Report', needsEquipment: true },
  { value: 'FAULT_INVESTIGATION_REPORT', label: 'Fault Investigation Report', supportsFault: true },
  { value: 'PREVENTIVE_MAINTENANCE_REPORT', label: 'Preventive Maintenance Report' },
  { value: 'COMPLETED_WORK_ORDER_REPORT', label: 'Completed Work Order Report', supportsWorkOrder: true },
  { value: 'TELEMETRY_ANALYSIS_REPORT', label: 'Telemetry Analysis Report', needsEquipment: true },
  { value: 'PERIODIC_MAINTENANCE_SUMMARY', label: 'Periodic Maintenance Summary' },
  { value: 'EXECUTIVE_OPERATIONAL_REPORT', label: 'Executive Operational Report' },
];

export const ReportsCentrePanel: React.FC<ReportsCentrePanelProps> = ({
  isAuthenticated,
  savedEquipment,
  legacyReports,
  legacyAssetsCount,
  legacyAnomaliesCount,
  legacyDiagnosesCount,
  legacyWorkOrdersCount,
  legacyGenerating,
  legacyReportError,
  legacyReportType,
  onLegacyReportTypeChange,
  onGenerateLegacyReport,
  preselectedReportId,
}) => {
  // Phase 10 Authenticated Report Centre State
  const [reportType, setReportType] = useState<Phase10ReportType>('EQUIPMENT_HEALTH_REPORT');
  const [selectedEquipmentId, setSelectedEquipmentId] = useState<string>(
    savedEquipment[0]?.equipmentId || ''
  );
  const [selectedFaultId, setSelectedFaultId] = useState<string>('');
  const [selectedWorkOrderId, setSelectedWorkOrderId] = useState<string>('');
  const [fromDate, setFromDate] = useState<string>('');
  const [toDate, setToDate] = useState<string>('');
  const [includeAiSummary, setIncludeAiSummary] = useState<boolean>(true);
  const [excludeSimulated, setExcludeSimulated] = useState<boolean>(false);
  const [customTitle, setCustomTitle] = useState<string>('');

  const [generating, setGenerating] = useState<boolean>(false);
  const [downloadingId, setDownloadingId] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successNotice, setSuccessNotice] = useState<string | null>(null);

  const [reports, setReports] = useState<Phase10ReportSnapshotRecord[]>([]);
  const [loadingArchive, setLoadingArchive] = useState<boolean>(false);
  const [activeReport, setActiveReport] = useState<Phase10ReportSnapshotRecord | null>(null);

  // Archive filters
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [filterType, setFilterType] = useState<string>('');
  const [filterEquipmentId, setFilterEquipmentId] = useState<string>('');

  // Context pickers
  const [faultOptions, setFaultOptions] = useState<StoredFaultEventRecord[]>([]);
  const [workOrderOptions, setWorkOrderOptions] = useState<Phase6WorkOrderRecord[]>([]);

  // Unauthenticated legacy viewer state
  const [activeLegacyReport, setActiveLegacyReport] = useState<MaintenanceReportRecord | null>(
    legacyReports[0] || null
  );

  useEffect(() => {
    if (!selectedEquipmentId && savedEquipment.length > 0) {
      setSelectedEquipmentId(savedEquipment[0].equipmentId);
    }
  }, [savedEquipment, selectedEquipmentId]);

  useEffect(() => {
    if (!activeLegacyReport && legacyReports.length > 0) {
      setActiveLegacyReport(legacyReports[0]);
    }
  }, [legacyReports, activeLegacyReport]);

  const loadArchive = useCallback(async () => {
    if (!isAuthenticated) return;
    setLoadingArchive(true);
    try {
      const [repRes, faultRes, woRes] = await Promise.all([
        fetchPhase10ReportsApi({
          equipmentId: filterEquipmentId || undefined,
          reportType: (filterType as Phase10ReportType) || undefined,
          search: searchQuery.trim() || undefined,
          limit: 50,
        }),
        fetchStoredFaultEvents({ limit: 40 }),
        fetchPhase6WorkOrders({ limit: 40 }),
      ]);
      setReports(repRes.reports);
      setFaultOptions(faultRes.faultEvents);
      setWorkOrderOptions(woRes.workOrders);
      if (preselectedReportId) {
        const match = repRes.reports.find(
          (r: Phase10ReportSnapshotRecord) => r.reportId === preselectedReportId
        );
        if (match) setActiveReport(match);
      } else if (!activeReport && repRes.reports.length > 0) {
        setActiveReport(repRes.reports[0]);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to load reports archive.');
    } finally {
      setLoadingArchive(false);
    }
  }, [isAuthenticated, filterEquipmentId, filterType, searchQuery, preselectedReportId, activeReport]);

  useEffect(() => {
    loadArchive();
  }, [loadArchive]);

  useEffect(() => {
    if (!isAuthenticated || !preselectedReportId) return;
    fetchPhase10ReportByIdApi(preselectedReportId)
      .then((res) => setActiveReport(res.report))
      .catch(() => undefined);
  }, [isAuthenticated, preselectedReportId]);

  const handleGenerate = async (e: React.FormEvent) => {
    e.preventDefault();
    setGenerating(true);
    setErrorMsg(null);
    setSuccessNotice(null);
    try {
      const typeMeta = REPORT_TYPE_OPTIONS.find((t) => t.value === reportType);
      const res = await generatePhase10ReportApi({
        reportType,
        equipmentId:
          typeMeta?.needsEquipment || selectedEquipmentId
            ? selectedEquipmentId || undefined
            : undefined,
        faultId: typeMeta?.supportsFault && selectedFaultId ? selectedFaultId : undefined,
        workOrderId:
          typeMeta?.supportsWorkOrder && selectedWorkOrderId ? selectedWorkOrderId : undefined,
        from: fromDate || undefined,
        to: toDate || undefined,
        includeAiSummary,
        excludeSimulated,
        customTitle: customTitle.trim() || undefined,
      });
      setActiveReport(res.report);
      setReports((prev) => [res.report, ...prev.filter((r) => r.reportId !== res.report.reportId)]);
      setSuccessNotice(
        `Generated ${res.report.reportCode} (${(res.report.fileSizeBytes / 1024).toFixed(1)} KB PDF) with immutable snapshot ${res.report.dataSnapshotVersion.slice(0, 12)}.`
      );
      setCustomTitle('');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Report generation failed.');
    } finally {
      setGenerating(false);
    }
  };

  const handleDownloadPdf = async (rep: Phase10ReportSnapshotRecord) => {
    setDownloadingId(rep.reportId);
    setErrorMsg(null);
    try {
      await downloadPhase10ReportPdfApi(rep.reportId, `${rep.reportCode || rep.reportId}.pdf`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to download report PDF.');
    } finally {
      setDownloadingId(null);
    }
  };

  const handleSelectReport = async (rep: Phase10ReportSnapshotRecord) => {
    setActiveReport(rep);
    try {
      const detail = await fetchPhase10ReportByIdApi(rep.reportId);
      setActiveReport(detail.report);
    } catch {
      // Keep cached summary view if fetch fails
    }
  };

  const fieldClass =
    'mt-1 w-full rounded-md bg-[#0A0908] border border-[#5E503F]/60 px-3 py-2 text-xs text-[#F2F4F3] placeholder:text-[#8A7A68] focus:outline-none focus:border-[#A9927D]';

  // Unauthenticated Local Demo Fallback
  if (!isAuthenticated) {
    return (
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <div className="lg:col-span-4 space-y-5 no-print">
          <div className="ff-panel rounded-lg p-5 space-y-4">
            <div className="p-3 rounded-md bg-[#C68B45]/10 border border-[#C68B45]/45 text-xs text-[#F2F4F3]">
              Sign in with Google to generate persisted PDF maintenance reports, historical
              Firestore snapshots, and Executive Analytics. Unauthenticated mode runs local Markdown
              report synthesis only.
            </div>
            <h2 className="font-display text-base font-semibold text-[#F2F4F3] flex items-center gap-2">
              <FileText className="w-4 h-4 text-[#A9927D]" />
              Local Demo Report Generator
            </h2>
            <p className="text-xs text-[#A9927D] leading-relaxed">
              Synthesizes {legacyAssetsCount} local assets, {legacyAnomaliesCount} anomalies,{' '}
              {legacyDiagnosesCount} diagnoses, and {legacyWorkOrdersCount} work orders.
            </p>
            <select
              value={legacyReportType}
              onChange={(e) =>
                onLegacyReportTypeChange(e.target.value as MaintenanceReportRecord['reportType'])
              }
              className="w-full rounded-md bg-[#0A0908] border border-[#5E503F]/60 px-3 py-2 text-xs text-[#F2F4F3]"
            >
              <option value="fleet_health">Fleet Health Summary</option>
              <option value="incident_summary">Incident &amp; Anomaly Summary</option>
              <option value="maintenance_audit">Maintenance History Audit</option>
            </select>
            <button
              type="button"
              disabled={legacyGenerating}
              onClick={onGenerateLegacyReport}
              className="ff-btn-primary w-full px-4 py-2.5 text-xs disabled:opacity-50 cursor-pointer"
            >
              {legacyGenerating ? 'Synthesizing Report...' : 'Generate Local Markdown Report'}
            </button>
            {legacyReportError && (
              <p className="p-2.5 rounded-md bg-[#49111C]/35 border border-[#C84B59]/50 text-xs text-[#F2F4F3]">
                {legacyReportError}
              </p>
            )}
          </div>
        </div>

        <div className="lg:col-span-8">
          {!activeLegacyReport ? (
            <div className="ff-panel rounded-lg p-10 text-center text-xs text-[#A9927D]">
              Generate a local demo report or sign in for full PDF Reports Centre.
            </div>
          ) : (
            <div className="ff-panel rounded-lg p-6 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[#5E503F]/50">
                <div>
                  <p className="font-mono-tabular text-xs text-[#A9927D]">
                    {activeLegacyReport.reportCode}
                  </p>
                  <h3 className="font-display text-lg font-bold text-[#F2F4F3]">
                    {activeLegacyReport.title}
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="ff-btn-primary px-3 py-1.5 text-xs inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Printer className="w-3.5 h-3.5" /> Print
                </button>
              </div>
              <p className="text-sm text-[#F2F4F3]">{activeLegacyReport.executiveSummary}</p>
              <div className="text-xs text-[#A9927D] whitespace-pre-line">
                {activeLegacyReport.findingsMarkdown}
              </div>
            </div>
          )}
        </div>
      </div>
    );
  }

  const activeTypeMeta = REPORT_TYPE_OPTIONS.find((t) => t.value === reportType);

  return (
    <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
      {/* Left Rail: Generator & Immutable Archive */}
      <div className="xl:col-span-4 space-y-5 no-print">
        <form onSubmit={handleGenerate} className="ff-panel rounded-lg p-5 space-y-4">
          <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-[#5E503F]/50">
            <h2 className="font-display text-base font-semibold text-[#F2F4F3] flex items-center gap-2">
              <FileText className="w-4 h-4 text-[#A9927D]" />
              Reports Centre · PDF Generator
            </h2>
            <StatusBadge label="Evidence-Locked" tone="info" compact />
          </div>

          <label className="block">
            <span className="font-mono-tabular text-[11px] text-[#A9927D]">Report Type</span>
            <select
              value={reportType}
              onChange={(e) => setReportType(e.target.value as Phase10ReportType)}
              className={fieldClass}
            >
              {REPORT_TYPE_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </label>

          <label className="block">
            <span className="font-mono-tabular text-[11px] text-[#A9927D]">
              Target Equipment{' '}
              {activeTypeMeta?.needsEquipment ? '(Required)' : '(Optional Fleet Scope)'}
            </span>
            <select
              value={selectedEquipmentId}
              onChange={(e) => setSelectedEquipmentId(e.target.value)}
              required={Boolean(activeTypeMeta?.needsEquipment)}
              className={fieldClass}
            >
              {!activeTypeMeta?.needsEquipment && (
                <option value="">All Owned Fleet Equipment</option>
              )}
              {savedEquipment.map((eq) => (
                <option key={eq.equipmentId} value={eq.equipmentId}>
                  {eq.assetCode} — {eq.equipmentName} ({eq.equipmentType})
                </option>
              ))}
            </select>
          </label>

          {activeTypeMeta?.supportsFault && faultOptions.length > 0 && (
            <label className="block">
              <span className="font-mono-tabular text-[11px] text-[#A9927D]">
                Specific Fault Event (Optional)
              </span>
              <select
                value={selectedFaultId}
                onChange={(e) => setSelectedFaultId(e.target.value)}
                className={fieldClass}
              >
                <option value="">All Faults in Scope</option>
                {faultOptions.map((f) => (
                  <option key={f.faultId} value={f.faultId}>
                    [{f.severity}] {f.faultCategory} — {f.equipmentName || f.equipmentId}
                  </option>
                ))}
              </select>
            </label>
          )}

          {activeTypeMeta?.supportsWorkOrder && workOrderOptions.length > 0 && (
            <label className="block">
              <span className="font-mono-tabular text-[11px] text-[#A9927D]">
                Specific Work Order (Optional)
              </span>
              <select
                value={selectedWorkOrderId}
                onChange={(e) => setSelectedWorkOrderId(e.target.value)}
                className={fieldClass}
              >
                <option value="">All Work Orders in Scope</option>
                {workOrderOptions.map((w) => (
                  <option key={w.workOrderId} value={w.workOrderId}>
                    {w.orderCode} ({w.workStatus}) — {w.title}
                  </option>
                ))}
              </select>
            </label>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <label className="block">
              <span className="font-mono-tabular text-[11px] text-[#A9927D]">Period From</span>
              <input
                type="date"
                value={fromDate}
                onChange={(e) => setFromDate(e.target.value)}
                className={fieldClass}
              />
            </label>
            <label className="block">
              <span className="font-mono-tabular text-[11px] text-[#A9927D]">Period To</span>
              <input
                type="date"
                value={toDate}
                onChange={(e) => setToDate(e.target.value)}
                className={fieldClass}
              />
            </label>
          </div>

          <label className="block">
            <span className="font-mono-tabular text-[11px] text-[#A9927D]">
              Custom Report Title (Optional)
            </span>
            <input
              type="text"
              maxLength={160}
              value={customTitle}
              onChange={(e) => setCustomTitle(e.target.value)}
              placeholder="Defaults to formal report title"
              className={fieldClass}
            />
          </label>

          <div className="space-y-2 pt-1">
            <label className="flex items-center gap-2 text-xs text-[#A9927D] cursor-pointer">
              <input
                type="checkbox"
                checked={includeAiSummary}
                onChange={(e) => setIncludeAiSummary(e.target.checked)}
                className="accent-[#49111C]"
              />
              <span>Include Grounded AI Summary (Gemini, labeled separately)</span>
            </label>
            <label className="flex items-center gap-2 text-xs text-[#A9927D] cursor-pointer">
              <input
                type="checkbox"
                checked={excludeSimulated}
                onChange={(e) => setExcludeSimulated(e.target.checked)}
                className="accent-[#49111C]"
              />
              <span>Exclude SIMULATED telemetry &amp; demo faults</span>
            </label>
          </div>

          <button
            type="submit"
            disabled={generating}
            className="ff-btn-primary w-full px-4 py-2.5 text-xs disabled:opacity-50 inline-flex items-center justify-center gap-2 cursor-pointer"
          >
            {generating ? (
              <>
                <Loader2 className="w-3.5 h-3.5 animate-spin" /> Generating Report &amp; PDF...
              </>
            ) : (
              <>
                <Sparkles className="w-3.5 h-3.5" /> Generate Report &amp; PDF Snapshot
              </>
            )}
          </button>

          {errorMsg && (
            <div className="p-2.5 rounded-md bg-[#49111C]/35 border border-[#C84B59]/50 text-xs text-[#F2F4F3] flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 text-[#E07A86] shrink-0 mt-0.5" />
              <span>{errorMsg}</span>
            </div>
          )}

          {successNotice && (
            <div className="p-2.5 rounded-md bg-[#6B9E78]/12 border border-[#6B9E78]/45 text-xs text-[#F2F4F3] flex items-start gap-2">
              <CheckCircle2 className="w-4 h-4 text-[#6B9E78] shrink-0 mt-0.5" />
              <span>{successNotice}</span>
            </div>
          )}
        </form>

        {/* Report History Archive + Search & Filter */}
        <div className="ff-panel rounded-lg p-5 space-y-3">
          <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-[#5E503F]/50">
            <h3 className="font-display text-sm font-semibold text-[#F2F4F3]">
              Report History Archive ({reports.length})
            </h3>
            <button
              type="button"
              onClick={loadArchive}
              disabled={loadingArchive}
              className="p-1.5 rounded bg-[#0A0908] border border-[#5E503F]/55 text-[#A9927D] hover:text-[#F2F4F3] hover:border-[#A9927D] cursor-pointer"
              title="Refresh archive"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loadingArchive ? 'animate-spin' : ''}`} />
            </button>
          </div>

          <div className="space-y-2">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-[#8A7A68] absolute left-2.5 top-2.5" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search report code, equipment, title..."
                className="w-full rounded-md bg-[#0A0908] border border-[#5E503F]/60 pl-8 pr-3 py-1.5 text-xs text-[#F2F4F3] placeholder:text-[#8A7A68] focus:outline-none focus:border-[#A9927D]"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <select
                value={filterType}
                onChange={(e) => setFilterType(e.target.value)}
                className="rounded bg-[#0A0908] border border-[#5E503F]/60 px-2 py-1.5 text-[11px] text-[#F2F4F3]"
              >
                <option value="">All Report Types</option>
                {REPORT_TYPE_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>

              <select
                value={filterEquipmentId}
                onChange={(e) => setFilterEquipmentId(e.target.value)}
                className="rounded bg-[#0A0908] border border-[#5E503F]/60 px-2 py-1.5 text-[11px] text-[#F2F4F3]"
              >
                <option value="">All Equipment</option>
                {savedEquipment.map((eq) => (
                  <option key={eq.equipmentId} value={eq.equipmentId}>
                    {eq.assetCode}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {loadingArchive && reports.length === 0 ? (
            <p className="text-xs text-[#A9927D] py-4 text-center">Loading report history...</p>
          ) : reports.length === 0 ? (
            <div className="p-4 rounded bg-[#0A0908] border border-[#5E503F]/50 text-xs text-[#8A7A68] text-center">
              <Filter className="w-4 h-4 mx-auto mb-1 opacity-70" />
              No reports match the current archive filters.
            </div>
          ) : (
            <div className="space-y-1.5 max-h-[420px] overflow-y-auto pr-1">
              {reports.map((rep) => (
                <div
                  key={rep.reportId}
                  onClick={() => handleSelectReport(rep)}
                  className={`py-2.5 px-3 rounded cursor-pointer transition-colors border ${
                    activeReport?.reportId === rep.reportId
                      ? 'bg-[#49111C]/45 border-[#7A2334]'
                      : 'bg-[#0A0908]/60 border-[#5E503F]/35 hover:border-[#A9927D]/70 hover:bg-[#181412]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono-tabular text-[11px] text-[#A9927D] font-semibold">
                      {rep.reportCode}
                    </span>
                    <StatusBadge
                      label={rep.reportStatus}
                      tone={
                        rep.reportStatus === 'COMPLETED'
                          ? 'nominal'
                          : rep.reportStatus === 'FAILED'
                            ? 'critical'
                            : 'warning'
                      }
                      compact
                    />
                  </div>
                  <p className="mt-1 text-xs font-medium text-[#F2F4F3] truncate">{rep.title}</p>
                  <p className="mt-0.5 font-mono-tabular text-[10px] text-[#8A7A68]">
                    {rep.equipmentName || 'Fleet-Wide'} · {new Date(rep.generatedAt).toLocaleString()}
                  </p>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Right Workspace: Immutable Snapshot Preview & PDF Export */}
      <div className="xl:col-span-8">
        {!activeReport ? (
          <div className="ff-panel rounded-lg p-12 text-center space-y-2.5">
            <FileText className="w-8 h-8 text-[#A9927D] mx-auto" />
            <h3 className="font-display text-lg font-semibold text-[#F2F4F3]">
              Select or Generate an Evidence-Based Maintenance Report
            </h3>
            <p className="text-xs text-[#A9927D] max-w-lg mx-auto leading-relaxed">
              Every report builds an immutable snapshot from persisted Firestore equipment,
              telemetry, fault, diagnostic, work order, and completion records, accompanied by a
              downloadable multi-page PDF.
            </p>
          </div>
        ) : (
          <div className="ff-panel rounded-lg p-5 sm:p-7 space-y-6">
            {/* Report Header */}
            <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4 pb-5 border-b border-[#5E503F]/50">
              <div className="space-y-1.5">
                <div className="flex flex-wrap items-center gap-2 font-mono-tabular text-[11px]">
                  <span className="text-[#F2F4F3] font-semibold">{activeReport.reportCode}</span>
                  <span className="text-[#8A7A68]">·</span>
                  <span className="text-[#A9927D]">{activeReport.reportType}</span>
                  <span className="text-[#8A7A68]">·</span>
                  <span
                    className={
                      activeReport.containsSimulatedData ? 'text-[#C68B45]' : 'text-[#6B9E78]'
                    }
                  >
                    PROVENANCE: {activeReport.dataProvenance}
                  </span>
                </div>
                <h2 className="font-display text-xl sm:text-2xl font-bold text-[#F2F4F3]">
                  {activeReport.title}
                </h2>
                <p className="font-mono-tabular text-[11px] text-[#8A7A68]">
                  Period: {activeReport.reportingPeriod.label} · Generated{' '}
                  {new Date(activeReport.generatedAt).toLocaleString()} · Snapshot{' '}
                  {activeReport.dataSnapshotVersion.slice(0, 14)}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                {activeReport.reportStatus === 'COMPLETED' ? (
                  <button
                    type="button"
                    disabled={downloadingId === activeReport.reportId}
                    onClick={() => handleDownloadPdf(activeReport)}
                    className="ff-btn-primary px-4 py-2 text-xs inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                  >
                    {downloadingId === activeReport.reportId ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Download className="w-3.5 h-3.5" />
                    )}
                    Download PDF ({(activeReport.fileSizeBytes / 1024).toFixed(1)} KB)
                  </button>
                ) : (
                  <StatusBadge
                    label={`PDF Unavailable (${activeReport.reportStatus})`}
                    tone="critical"
                  />
                )}
              </div>
            </div>

            {activeReport.containsSimulatedData && (
              <div className="p-3 rounded-md bg-[#C68B45]/10 border border-[#C68B45]/45 text-xs text-[#C68B45] flex items-center gap-2">
                <ShieldAlert className="w-4 h-4 shrink-0" />
                <span>
                  Provenance Notice: This report contains SIMULATED demonstration records alongside
                  persisted operational data.
                </span>
              </div>
            )}

            {/* Source Scope KPI Strip */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div className="p-3 rounded-md bg-[#0A0908] border border-[#5E503F]/50">
                <p className="font-mono-tabular text-[10px] uppercase text-[#8A7A68]">Telemetry</p>
                <p className="mt-1 font-mono-tabular text-lg font-bold text-[#F2F4F3]">
                  {activeReport.sourceCounts?.telemetry ?? 0}
                </p>
              </div>
              <div className="p-3 rounded-md bg-[#0A0908] border border-[#5E503F]/50">
                <p className="font-mono-tabular text-[10px] uppercase text-[#8A7A68]">
                  Fault Events
                </p>
                <p className="mt-1 font-mono-tabular text-lg font-bold text-[#F2F4F3]">
                  {activeReport.sourceCounts?.faultEvents ?? 0}
                </p>
              </div>
              <div className="p-3 rounded-md bg-[#0A0908] border border-[#5E503F]/50">
                <p className="font-mono-tabular text-[10px] uppercase text-[#8A7A68]">
                  Work Orders
                </p>
                <p className="mt-1 font-mono-tabular text-lg font-bold text-[#F2F4F3]">
                  {activeReport.sourceCounts?.workOrders ?? 0}
                </p>
              </div>
              <div className="p-3 rounded-md bg-[#0A0908] border border-[#5E503F]/50">
                <p className="font-mono-tabular text-[10px] uppercase text-[#8A7A68]">
                  Completed Hist.
                </p>
                <p className="mt-1 font-mono-tabular text-lg font-bold text-[#6B9E78]">
                  {activeReport.sourceCounts?.maintenanceHistory ?? 0}
                </p>
              </div>
            </div>

            {/* Deterministic Executive Summary + Labeled AI Summary */}
            <div className="space-y-3">
              <div className="p-4 rounded-md bg-[#0A0908] border border-[#5E503F]/50">
                <p className="font-mono-tabular text-[10px] uppercase tracking-wider text-[#A9927D] mb-1.5">
                  Verified Operational Summary
                </p>
                <p className="text-xs sm:text-sm text-[#F2F4F3] leading-relaxed">
                  {activeReport.executiveSummary}
                </p>
              </div>

              <div className="p-4 rounded-md bg-[#181412] border border-[#7A2334]/70">
                <div className="flex flex-wrap items-center justify-between gap-2 mb-1.5">
                  <p className="font-mono-tabular text-[10px] uppercase tracking-wider text-[#D96B7D]">
                    AI-Generated Interpretation Summary ({activeReport.aiSummaryStatus})
                  </p>
                  {activeReport.aiModelUsed && (
                    <span className="font-mono-tabular text-[10px] text-[#8A7A68]">
                      Model: {activeReport.aiModelUsed}
                    </span>
                  )}
                </div>
                <p className="text-xs sm:text-sm text-[#F2F4F3]/90 leading-relaxed">
                  {activeReport.aiSummaryStatus === 'COMPLETED' &&
                  activeReport.aiGeneratedSummary
                    ? activeReport.aiGeneratedSummary
                    : activeReport.aiErrorNotice ||
                      'AI summary was omitted or unavailable; factual persisted records are shown below.'}
                </p>
              </div>
            </div>

            {/* Telemetry Trend Charts Preview */}
            {activeReport.reportPayload?.charts && activeReport.reportPayload.charts.length > 0 && (
              <div className="space-y-3">
                <h3 className="font-display text-sm font-semibold text-[#F2F4F3]">
                  Telemetry Trend Snapshots
                </h3>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {activeReport.reportPayload.charts.map((chart) => {
                    const pts = chart.points || [];
                    if (pts.length < 2) return null;
                    const vals = pts.map((p) => p.value);
                    const minV = Math.min(...vals);
                    const maxV = Math.max(...vals);
                    const span = maxV - minV || 1;
                    const pathData = pts
                      .map((p, idx) => {
                        const x = 10 + (idx / (pts.length - 1)) * 280;
                        const y = 78 - ((p.value - minV) / span) * 62;
                        return `${idx === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`;
                      })
                      .join(' ');
                    return (
                      <div
                        key={chart.metricLabel}
                        className="p-3.5 rounded-md bg-[#0A0908] border border-[#5E503F]/50"
                      >
                        <p className="text-xs font-semibold text-[#F2F4F3]">{chart.title}</p>
                        <p className="font-mono-tabular text-[10px] text-[#8A7A68] mb-2">
                          {chart.provenanceNote}
                        </p>
                        <svg viewBox="0 0 300 90" className="w-full h-24">
                          <line x1="10" y1="78" x2="290" y2="78" stroke="#5E503F" strokeWidth="1" />
                          <path d={pathData} fill="none" stroke="#A9927D" strokeWidth="2" />
                        </svg>
                        <div className="flex justify-between font-mono-tabular text-[10px] text-[#A9927D]">
                          <span>
                            Min: {minV.toFixed(2)} {chart.unit}
                          </span>
                          <span>
                            Max: {maxV.toFixed(2)} {chart.unit}
                          </span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Telemetry Statistics Table + Mobile Cards */}
            {activeReport.reportPayload?.metricStats &&
              activeReport.reportPayload.metricStats.length > 0 && (
                <div className="space-y-2">
                  <h3 className="font-display text-sm font-semibold text-[#F2F4F3]">
                    Telemetry Statistics
                  </h3>

                  {/* Mobile cards */}
                  <div className="md:hidden space-y-2">
                    {activeReport.reportPayload.metricStats.map((st) => (
                      <div
                        key={st.metric}
                        className="p-3 rounded bg-[#0A0908] border border-[#5E503F]/50 space-y-1.5 text-xs"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-medium text-[#F2F4F3]">
                            {st.metric} ({st.unit})
                          </span>
                          <span className="font-mono-tabular text-[11px] text-[#C68B45]">
                            {st.trendDirection}
                          </span>
                        </div>
                        <div className="grid grid-cols-2 gap-1 font-mono-tabular text-[11px] text-[#A9927D]">
                          <span>Samples: {st.sampleCount}</span>
                          <span>Latest: {st.latest.toFixed(2)}</span>
                          <span>Min: {st.min.toFixed(2)}</span>
                          <span>Avg: {st.average.toFixed(2)}</span>
                          <span>Max: {st.max.toFixed(2)}</span>
                        </div>
                      </div>
                    ))}
                  </div>

                  {/* Desktop table */}
                  <div className="hidden md:block overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead>
                        <tr className="border-b border-[#5E503F]/50 font-mono-tabular text-[11px] text-[#8A7A68]">
                          <th className="py-2 pr-3">Metric</th>
                          <th className="py-2 pr-3">Samples</th>
                          <th className="py-2 pr-3">Min</th>
                          <th className="py-2 pr-3">Avg</th>
                          <th className="py-2 pr-3">Max</th>
                          <th className="py-2 pr-3">Latest</th>
                          <th className="py-2">Trend</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#5E503F]/40">
                        {activeReport.reportPayload.metricStats.map((st) => (
                          <tr key={st.metric}>
                            <td className="py-2 pr-3 font-medium text-[#F2F4F3]">
                              {st.metric} ({st.unit})
                            </td>
                            <td className="py-2 pr-3 font-mono-tabular text-[#A9927D]">
                              {st.sampleCount}
                            </td>
                            <td className="py-2 pr-3 font-mono-tabular text-[#A9927D]">
                              {st.min.toFixed(2)}
                            </td>
                            <td className="py-2 pr-3 font-mono-tabular text-[#F2F4F3]">
                              {st.average.toFixed(2)}
                            </td>
                            <td className="py-2 pr-3 font-mono-tabular text-[#A9927D]">
                              {st.max.toFixed(2)}
                            </td>
                            <td className="py-2 pr-3 font-mono-tabular text-[#F2F4F3]">
                              {st.latest.toFixed(2)}
                            </td>
                            <td className="py-2 font-mono-tabular text-[11px] text-[#C68B45]">
                              {st.trendDirection}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

            {/* Fault Events & Work Orders Preview */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="p-4 rounded-md bg-[#0A0908] border border-[#5E503F]/50 space-y-2">
                <h4 className="font-display text-xs font-semibold uppercase tracking-wider text-[#F2F4F3]">
                  Faults in Snapshot ({activeReport.reportPayload?.faultsPreview?.length || 0})
                </h4>
                {!activeReport.reportPayload?.faultsPreview ||
                activeReport.reportPayload.faultsPreview.length === 0 ? (
                  <p className="text-xs text-[#8A7A68]">
                    No fault events recorded for this scope/period.
                  </p>
                ) : (
                  <div className="space-y-2 max-h-52 overflow-y-auto">
                    {activeReport.reportPayload.faultsPreview.map((f) => (
                      <div
                        key={f.faultId}
                        className="p-2.5 rounded bg-[#12100E] border border-[#5E503F]/45 text-xs"
                      >
                        <div className="flex justify-between font-mono-tabular text-[10px]">
                          <span className="text-[#C68B45]">
                            {f.severity} · {f.category}
                          </span>
                          <span className="text-[#8A7A68]">{f.status}</span>
                        </div>
                        <p className="mt-1 text-[#F2F4F3] line-clamp-2">{f.observation}</p>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="p-4 rounded-md bg-[#0A0908] border border-[#5E503F]/50 space-y-2">
                <h4 className="font-display text-xs font-semibold uppercase tracking-wider text-[#F2F4F3]">
                  Work Orders &amp; Completions (
                  {activeReport.reportPayload?.workOrdersPreview?.length || 0})
                </h4>
                {!activeReport.reportPayload?.workOrdersPreview ||
                activeReport.reportPayload.workOrdersPreview.length === 0 ? (
                  <p className="text-xs text-[#8A7A68]">
                    No work orders or completed maintenance recorded in this scope/period.
                  </p>
                ) : (
                  <div className="space-y-2 max-h-52 overflow-y-auto">
                    {activeReport.reportPayload.workOrdersPreview.map((w, idx) => (
                      <div
                        key={`${w.orderCode}-${idx}`}
                        className="p-2.5 rounded bg-[#12100E] border border-[#5E503F]/45 text-xs"
                      >
                        <div className="flex justify-between font-mono-tabular text-[10px]">
                          <span className="text-[#A9927D]">
                            {w.orderCode} ({w.priority})
                          </span>
                          <span className="text-[#6B9E78]">{w.workStatus}</span>
                        </div>
                        <p className="mt-1 text-[#F2F4F3] font-medium">{w.title}</p>
                        {w.completionNotes && (
                          <p className="mt-0.5 text-[11px] text-[#A9927D]">
                            Completion notes: {w.completionNotes}
                          </p>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>

            {/* Limitations & Traceability */}
            {activeReport.limitations.length > 0 && (
              <div className="p-4 rounded-md bg-[#0A0908] border border-[#5E503F]/50 space-y-1.5">
                <p className="font-mono-tabular text-[10px] uppercase tracking-wider text-[#C68B45]">
                  Disclosed Data Limitations
                </p>
                <ul className="list-disc pl-4 space-y-1 text-xs text-[#A9927D]">
                  {activeReport.limitations.map((lim, i) => (
                    <li key={i}>{lim}</li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
