import React, { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowUpRight,
  CheckCircle2,
  Clock,
  Cpu,
  Database,
  Play,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Wrench,
} from 'lucide-react';
import {
  FiveAgentOrchestrationResponse,
  ModuleId,
  OrchestratorStageStatus,
  SavedEquipmentRecord,
  SystemOverviewResponse,
} from '../types/fieldfix';
import {
  fetchSystemOverview,
  resetHackathonDemoData,
  runFiveAgentOrchestrator,
  seedHackathonDemoData,
} from '../lib/apiClient';
import { StatusBadge } from './ui/StatusBadge';

interface Phase7OrchestratorDemoPanelProps {
  isAuthenticated: boolean;
  savedEquipment: SavedEquipmentRecord[];
  selectedEquipmentId: string | null;
  onSelectEquipmentId?: (equipmentId: string) => void;
  onRefreshCloudData: () => Promise<void>;
  onNavigate: (mod: ModuleId) => void;
  onSignIn: () => Promise<void>;
}

const DEMO_WALKTHROUGH_STEPS: Array<{
  step: string;
  label: string;
  target: ModuleId;
}> = [
  { step: '01', label: 'Register / Seed Equipment', target: 'equipment' },
  { step: '02', label: 'Ingest Validated Telemetry', target: 'monitoring' },
  { step: '03', label: 'Run Monitoring & Fault Detection', target: 'command' },
  { step: '04', label: 'Execute 5-Agent Pipeline', target: 'command' },
  { step: '05', label: 'Multimodal Photo / Log Analysis', target: 'multimodal' },
  { step: '06', label: 'Technical RAG Grounding', target: 'knowledge' },
  { step: '07', label: 'Maintenance Recommendation', target: 'maintenance' },
  { step: '08', label: 'Human Manager Approval', target: 'work_orders' },
  { step: '09', label: 'Audit & Incident Report', target: 'reports' },
];

function stageBadgeTone(status: OrchestratorStageStatus): string {
  if (status === 'COMPLETED') {
    return 'bg-[#6B9E78]/12 text-[#6B9E78] border-[#6B9E78]/45';
  }
  if (status === 'WAITING_FOR_APPROVAL') {
    return 'bg-[#C68B45]/12 text-[#C68B45] border-[#C68B45]/45';
  }
  if (status === 'FAILED') {
    return 'bg-[#49111C]/45 text-[#E07A86] border-[#C84B59]/55';
  }
  return 'bg-[#181412] text-[#A9927D] border-[#5E503F]/60';
}

export const Phase7OrchestratorDemoPanel: React.FC<Phase7OrchestratorDemoPanelProps> = ({
  isAuthenticated,
  savedEquipment,
  selectedEquipmentId,
  onSelectEquipmentId,
  onRefreshCloudData,
  onNavigate,
  onSignIn,
}) => {
  const [overview, setOverview] = useState<SystemOverviewResponse | null>(null);
  const [overviewLoading, setOverviewLoading] = useState(false);

  const [targetEqId, setTargetEqId] = useState<string>('');
  const [includeAi, setIncludeAi] = useState(true);
  const [draftWorkOrder, setDraftWorkOrder] = useState(true);
  const [forceReRun, setForceReRun] = useState(false);

  const [orchRunning, setOrchRunning] = useState(false);
  const [orchResult, setOrchResult] = useState<FiveAgentOrchestrationResponse | null>(null);
  const [orchError, setOrchError] = useState<string | null>(null);

  const [demoBusy, setDemoBusy] = useState(false);
  const [confirmResetOpen, setConfirmResetOpen] = useState(false);
  const [demoNotice, setDemoNotice] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    if (selectedEquipmentId) {
      setTargetEqId(selectedEquipmentId);
    } else if (!targetEqId && savedEquipment.length > 0) {
      const demoPrimary = savedEquipment.find((e) => e.assetCode === 'DEMO-BESS-01');
      setTargetEqId(demoPrimary ? demoPrimary.equipmentId : savedEquipment[0].equipmentId);
    }
  }, [selectedEquipmentId, savedEquipment, targetEqId]);

  const loadOverview = useCallback(async () => {
    if (!isAuthenticated) {
      setOverview(null);
      return;
    }
    setOverviewLoading(true);
    try {
      const data = await fetchSystemOverview();
      setOverview(data);
    } catch {
      // Keep previous overview snapshot silently; user can retry via refresh
    } finally {
      setOverviewLoading(false);
    }
  }, [isAuthenticated]);

  useEffect(() => {
    loadOverview();
  }, [loadOverview]);

  const handleSeedDemo = async () => {
    setDemoBusy(true);
    setDemoNotice(null);
    try {
      const res = await seedHackathonDemoData();
      setTargetEqId(res.primaryDemoEquipmentId);
      onSelectEquipmentId?.(res.primaryDemoEquipmentId);
      await onRefreshCloudData();
      await loadOverview();
      setDemoNotice({
        ok: true,
        text: `${res.notice} (${res.createdTelemetryCount} SIMULATED readings added.)`,
      });
    } catch (err) {
      setDemoNotice({
        ok: false,
        text: err instanceof Error ? err.message : 'Unable to seed demo dataset.',
      });
    } finally {
      setDemoBusy(false);
    }
  };

  const handleResetDemo = async () => {
    setDemoBusy(true);
    setConfirmResetOpen(false);
    setDemoNotice(null);
    try {
      const res = await resetHackathonDemoData();
      setOrchResult(null);
      await onRefreshCloudData();
      await loadOverview();
      setDemoNotice({
        ok: true,
        text: res.notice,
      });
    } catch (err) {
      setDemoNotice({
        ok: false,
        text: err instanceof Error ? err.message : 'Unable to reset demo dataset.',
      });
    } finally {
      setDemoBusy(false);
    }
  };

  const handleRunOrchestrator = async () => {
    if (!targetEqId || orchRunning) return;
    setOrchRunning(true);
    setOrchError(null);
    try {
      const res = await runFiveAgentOrchestrator({
        equipmentId: targetEqId,
        includeAiSynthesis: includeAi,
        generateWorkOrderDraft: draftWorkOrder,
        forceRegenerate: forceReRun,
      });
      setOrchResult(res);
      await onRefreshCloudData();
      await loadOverview();
    } catch (err) {
      setOrchError(
        err instanceof Error ? err.message : '5-Agent Orchestration failed unexpectedly.'
      );
    } finally {
      setOrchRunning(false);
    }
  };

  if (!isAuthenticated) {
    return (
      <div className="ff-panel p-5 sm:p-6 border-[#7A2334]/70">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="space-y-1">
            <p className="font-mono-tabular text-[11px] uppercase tracking-wider text-[#A9927D]">
              Centralized 5-Agent Pipeline &amp; Simulation Sandbox
            </p>
            <h2 className="font-display text-base sm:text-lg font-semibold text-[#F2F4F3]">
              Sign In to Run Persisted End-to-End 5-Agent Orchestration
            </h2>
            <p className="text-xs text-[#A9927D] max-w-2xl leading-relaxed">
              Authenticate with Firebase to seed clearly labeled SIMULATED demo equipment, execute all five agents sequentially in Firestore, and verify human-in-the-loop work order approvals.
            </p>
          </div>
          <button
            type="button"
            onClick={onSignIn}
            className="ff-btn-primary px-4 py-2.5 text-xs shrink-0"
          >
            Sign In with Google
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* Unified Persisted Platform KPI Strip (from GET /api/system/overview) */}
      <div className="ff-panel p-5">
        <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
          <div>
            <div className="flex flex-wrap items-center gap-2.5">
              <Database className="w-4 h-4 text-[#A9927D]" />
              <h2 className="font-display text-sm sm:text-base font-semibold text-[#F2F4F3]">
                Unified Cloud Platform Snapshot
              </h2>
              {overview && (
                <StatusBadge
                  label={`Role: ${overview.currentUserRole.toUpperCase()}`}
                  tone="info"
                  compact
                />
              )}
            </div>
            <p className="mt-1 text-xs text-[#8A7A68]">
              Live counts across all six modules backed by authenticated Firestore collections.
            </p>
          </div>
          <button
            type="button"
            disabled={overviewLoading}
            onClick={loadOverview}
            className="ff-btn-secondary px-3 py-1.5 text-xs font-mono-tabular inline-flex items-center gap-1.5 disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${overviewLoading ? 'animate-spin' : ''}`} />
            Sync Snapshot
          </button>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
          {[
            {
              label: 'Persisted Assets',
              value: overview ? String(overview.counts.equipmentTotal) : '—',
              sub: overview
                ? `${overview.counts.realEquipmentCount} real · ${overview.counts.demoEquipmentCount} demo`
                : 'Loading...',
              tone: 'text-[#F2F4F3]',
            },
            {
              label: 'Active Fault Events',
              value: overview ? String(overview.counts.activeFaultsCount) : '—',
              sub: overview ? `${overview.counts.criticalFaultsCount} critical` : 'Loading...',
              tone:
                overview && overview.counts.activeFaultsCount > 0
                  ? 'text-[#E07A86]'
                  : 'text-[#6B9E78]',
            },
            {
              label: 'Diagnostic Reports',
              value: overview ? String(overview.counts.diagnosticsCount) : '—',
              sub: 'Evidence-linked',
              tone: 'text-[#F2F4F3]',
            },
            {
              label: 'Pending Recs',
              value: overview ? String(overview.counts.pendingRecommendationsCount) : '—',
              sub: 'Awaiting review',
              tone: 'text-[#C68B45]',
            },
            {
              label: 'Pending Approvals',
              value: overview ? String(overview.counts.pendingApprovalsCount) : '—',
              sub: 'Human gate active',
              tone:
                overview && overview.counts.pendingApprovalsCount > 0
                  ? 'text-[#C68B45]'
                  : 'text-[#6B9E78]',
            },
            {
              label: 'Agent Runs / RAG',
              value: overview
                ? `${overview.counts.recentAgentRunsCount} / ${overview.counts.ragDocumentsCount}`
                : '—',
              sub: 'Recent runs / manuals',
              tone: 'text-[#A9927D]',
            },
          ].map((item) => (
            <div
              key={item.label}
              className="p-3 bg-[#0A0908] border border-[#5E503F]/50 rounded-md"
            >
              <p className="text-[11px] text-[#A9927D] truncate">{item.label}</p>
              <p className={`mt-1.5 font-mono-tabular text-xl font-semibold ${item.tone}`}>
                {item.value}
              </p>
              <p className="mt-0.5 font-mono-tabular text-[10px] text-[#8A7A68] truncate">
                {item.sub}
              </p>
            </div>
          ))}
        </div>
      </div>

      {/* Main Grid: Centralized 5-Agent Orchestrator + Demo Dataset Controls */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        {/* Centralized 5-Agent Pipeline Orchestrator */}
        <div className="lg:col-span-7 ff-panel p-5 space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <p className="font-mono-tabular text-[11px] uppercase tracking-wider text-[#A9927D]">
                Centralized 5-Agent Orchestration · POST /api/orchestrator/run
              </p>
              <h3 className="mt-1 font-display text-base font-semibold text-[#F2F4F3] flex items-center gap-2">
                <Cpu className="w-4 h-4 text-[#A9927D]" />
                Run Full End-to-End Five-Agent Pipeline
              </h3>
            </div>
            <StatusBadge label="Human Approval Enforced" tone="nominal" compact />
          </div>

          <p className="text-xs text-[#A9927D] leading-relaxed">
            Executes Monitoring → Fault Detection → Diagnostic → Troubleshooting → Maintenance Recommendation in sequence against persisted Firestore telemetry. Draft work orders are strictly created as <span className="font-mono-tabular text-[#C68B45]">PENDING_APPROVAL</span> and never auto-approved.
          </p>

          <div className="space-y-3">
            <div className="flex flex-col sm:flex-row gap-2.5">
              <select
                aria-label="Target equipment for 5-agent pipeline"
                value={targetEqId}
                onChange={(e) => {
                  setTargetEqId(e.target.value);
                  onSelectEquipmentId?.(e.target.value);
                }}
                className="flex-1 bg-[#0A0908] border border-[#5E503F]/70 rounded-md px-3 py-2 text-xs text-[#F2F4F3] font-mono-tabular focus:outline-none focus:border-[#A9927D]"
              >
                {savedEquipment.length === 0 ? (
                  <option value="">No registered equipment yet — Seed Demo or Register below</option>
                ) : (
                  savedEquipment.map((eq) => (
                    <option key={eq.equipmentId} value={eq.equipmentId}>
                      {eq.assetCode} — {eq.equipmentName} ({eq.dataSource})
                    </option>
                  ))
                )}
              </select>

              <button
                type="button"
                disabled={!targetEqId || orchRunning}
                onClick={handleRunOrchestrator}
                className="ff-btn-primary px-4 py-2 text-xs inline-flex items-center justify-center gap-1.5 whitespace-nowrap disabled:opacity-50"
              >
                {orchRunning ? (
                  <>
                    <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                    Running 5 Agents...
                  </>
                ) : (
                  <>
                    <Play className="w-3.5 h-3.5" />
                    Execute 5-Agent Pipeline
                  </>
                )}
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-4 text-xs text-[#A9927D]">
              <label className="inline-flex items-center gap-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={includeAi}
                  onChange={(e) => setIncludeAi(e.target.checked)}
                  className="accent-[#49111C]"
                />
                <span>Include Gemini AI synthesis</span>
              </label>
              <label className="inline-flex items-center gap-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={draftWorkOrder}
                  onChange={(e) => setDraftWorkOrder(e.target.checked)}
                  className="accent-[#49111C]"
                />
                <span>Create Work Order Draft (Pending Approval)</span>
              </label>
              <label className="inline-flex items-center gap-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={forceReRun}
                  onChange={(e) => setForceReRun(e.target.checked)}
                  className="accent-[#C68B45]"
                />
                <span>Force new reports</span>
              </label>
            </div>
          </div>

          {orchError && (
            <div className="p-3 bg-[#49111C]/40 border border-[#C84B59]/55 rounded-md text-xs text-[#E07A86] flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{orchError}</span>
            </div>
          )}

          {orchResult && (
            <div className="p-4 bg-[#0A0908] border border-[#5E503F]/60 rounded-md space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  {orchResult.overallStatus === 'WAITING_FOR_APPROVAL' ? (
                    <Clock className="w-4 h-4 text-[#C68B45]" />
                  ) : orchResult.overallStatus === 'COMPLETED' ? (
                    <CheckCircle2 className="w-4 h-4 text-[#6B9E78]" />
                  ) : (
                    <ShieldAlert className="w-4 h-4 text-[#C84B59]" />
                  )}
                  <span className="font-mono-tabular text-xs font-semibold text-[#F2F4F3]">
                    {orchResult.overallStatus} · {orchResult.totalDurationMs} ms
                  </span>
                </div>
                <span className="font-mono-tabular text-[10px] text-[#8A7A68]">
                  ID: {orchResult.orchestrationId}
                </span>
              </div>

              <p className="text-xs text-[#A9927D]">{orchResult.summary}</p>

              <div className="space-y-1.5">
                {orchResult.stages.map((st) => (
                  <div
                    key={st.stageOrder}
                    className="p-2.5 bg-[#12100E] border border-[#5E503F]/50 rounded flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono-tabular text-[10px] text-[#A9927D]">
                          0{st.stageOrder}
                        </span>
                        <span className="font-display text-xs font-semibold text-[#F2F4F3]">
                          {st.agentName}
                        </span>
                        <span
                          className={`font-mono-tabular text-[10px] uppercase px-1.5 py-0.5 rounded border ${stageBadgeTone(
                            st.status
                          )}`}
                        >
                          {st.status}
                        </span>
                        <span className="font-mono-tabular text-[10px] text-[#8A7A68]">
                          {st.durationMs} ms
                        </span>
                      </div>
                      <p className="mt-1 text-[11px] text-[#A9927D] leading-snug">
                        {st.summary}
                      </p>
                      {st.errorMessage && (
                        <p className="mt-1 text-[11px] text-[#E07A86]">{st.errorMessage}</p>
                      )}
                    </div>
                    {st.artifactId && (
                      <span className="font-mono-tabular text-[10px] text-[#8A7A68] shrink-0">
                        {st.artifactId.slice(0, 18)}
                      </span>
                    )}
                  </div>
                ))}
              </div>

              {orchResult.artifacts.workOrderDraftId && (
                <div className="pt-2.5 border-t border-[#5E503F]/50 flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs text-[#C68B45] font-mono-tabular">
                    Work Order Draft {orchResult.artifacts.workOrderDraftId} awaiting Manager approval
                  </span>
                  <button
                    type="button"
                    onClick={() => onNavigate('maintenance')}
                    className="ff-btn-primary px-3 py-1.5 text-xs inline-flex items-center gap-1.5"
                  >
                    <Wrench className="w-3.5 h-3.5" />
                    Review &amp; Approve Work Order
                    <ArrowUpRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Simulation Demonstration Mode (Explicitly SIMULATED, Safe Demo-Only Reset) */}
        <div className="lg:col-span-5 ff-panel p-5 space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <p className="font-mono-tabular text-[11px] uppercase tracking-wider text-[#C68B45]">
                Demonstration Mode · SIMULATED
              </p>
              <h3 className="mt-1 font-display text-base font-semibold text-[#F2F4F3] flex items-center gap-2">
                <Sparkles className="w-4 h-4 text-[#A9927D]" />
                Guided End-to-End Demo Controls
              </h3>
            </div>
            <StatusBadge label="Isolated Demo Prefix" tone="warning" compact />
          </div>

          <p className="text-xs text-[#A9927D] leading-relaxed">
            Seed clearly tagged <span className="font-mono-tabular text-[#C68B45]">[DEMO · SIMULATED]</span> Solar PV, Inverter, and LFP BESS assets (including a realistic simulated thermal + cell-delta fault on DEMO-BESS-01). Reset removes <strong>only</strong> demo-prefixed records and never touches real user data or immutable audit logs.
          </p>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={demoBusy}
              onClick={handleSeedDemo}
              className="ff-btn-primary px-3.5 py-2 text-xs inline-flex items-center gap-1.5 disabled:opacity-50"
            >
              <Activity className="w-3.5 h-3.5" />
              {demoBusy ? 'Working...' : 'Load Simulated Demo Dataset'}
            </button>

            {!confirmResetOpen ? (
              <button
                type="button"
                disabled={demoBusy}
                onClick={() => setConfirmResetOpen(true)}
                className="ff-btn-secondary px-3 py-2 text-xs inline-flex items-center gap-1.5 disabled:opacity-50 hover:text-[#E07A86] hover:border-[#C84B59]/60"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                Reset Demo Data Only
              </button>
            ) : (
              <div className="w-full p-3 bg-[#49111C]/35 border border-[#C84B59]/55 rounded-md flex flex-wrap items-center justify-between gap-2">
                <span className="text-[11px] text-[#F2F4F3]">
                  Delete only <span className="font-mono-tabular">demo_*</span> simulated records? Real data is preserved.
                </span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={handleResetDemo}
                    className="px-2.5 py-1 rounded bg-[#C84B59] text-[#F2F4F3] font-display text-[11px] font-semibold cursor-pointer"
                  >
                    Confirm Reset
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmResetOpen(false)}
                    className="px-2.5 py-1 rounded bg-[#12100E] border border-[#5E503F]/60 text-[11px] text-[#A9927D] cursor-pointer"
                  >
                    Cancel
                  </button>
                </div>
              </div>
            )}
          </div>

          {demoNotice && (
            <div
              className={`p-3 text-xs rounded-md border flex items-start gap-2 ${
                demoNotice.ok
                  ? 'bg-[#6B9E78]/10 border-[#6B9E78]/45 text-[#6B9E78]'
                  : 'bg-[#49111C]/40 border-[#C84B59]/55 text-[#E07A86]'
              }`}
            >
              {demoNotice.ok ? (
                <ShieldCheck className="w-4 h-4 shrink-0 mt-0.5" />
              ) : (
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              )}
              <span>{demoNotice.text}</span>
            </div>
          )}

          {/* 9-Step Demonstration Sequence */}
          <div className="pt-3 border-t border-[#5E503F]/45">
            <p className="font-mono-tabular text-[10px] uppercase tracking-wider text-[#A9927D] mb-2">
              9-Step Live Demonstration Sequence
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-1 xl:grid-cols-2 gap-1.5">
              {DEMO_WALKTHROUGH_STEPS.map((item) => (
                <button
                  key={item.step}
                  type="button"
                  onClick={() => onNavigate(item.target)}
                  className="px-2.5 py-2 bg-[#0A0908] border border-[#5E503F]/50 rounded hover:border-[#A9927D] text-left flex items-center justify-between gap-2 transition-colors cursor-pointer"
                >
                  <span className="text-[11px] text-[#F2F4F3] truncate">
                    <span className="font-mono-tabular text-[#A9927D] mr-1.5">{item.step}</span>
                    {item.label}
                  </span>
                  <ArrowUpRight className="w-3 h-3 text-[#8A7A68] shrink-0" />
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
