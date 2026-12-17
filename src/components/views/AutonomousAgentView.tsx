import React, { useEffect, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Check,
  ChevronDown,
  ChevronUp,
  Cpu,
  Send,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Terminal,
  X,
} from 'lucide-react';
import {
  AgentTurn,
  AnomalyRecord,
  EquipmentAsset,
  FaultDetectionRunResponse,
  FaultEventStatus,
  ModuleId,
  MonitoringResultRecord,
  MultimodalDiagnosisResult,
  ProposedWorkOrderAction,
  SavedEquipmentRecord,
  SpecialistAgentRole,
  StoredFaultEventRecord,
  WorkOrderRecord,
} from '../../types/fieldfix';
import { getAuthHeader } from '../../lib/firebase';
import {
  fetchEquipmentMonitoring,
  fetchFaultEventById,
  runFaultDetectionAgent,
  runMonitoringAgent,
  updateFaultEventStatus,
} from '../../lib/apiClient';
import { Phase5DiagnosticsPanel } from '../Phase5DiagnosticsPanel';
import { Phase7OrchestratorDemoPanel } from '../Phase7OrchestratorDemoPanel';
import { PageHeader } from '../ui/PageHeader';
import { StatusBadge } from '../ui/StatusBadge';

export type AgentWorkbenchTab = 'copilot' | 'orchestrator' | 'triage';

interface AutonomousAgentViewProps {
  assets: EquipmentAsset[];
  anomalies: AnomalyRecord[];
  workOrders: WorkOrderRecord[];
  diagnoses: MultimodalDiagnosisResult[];
  selectedAssetId: string;
  selectedComponentId: string;
  initialPrompt?: string | null;
  initialTab?: AgentWorkbenchTab;
  isAuthenticated: boolean;
  savedEquipment: SavedEquipmentRecord[];
  savedFaultEvents: StoredFaultEventRecord[];
  cloudLoading: boolean;
  onSignIn: () => Promise<void>;
  onRefreshCloudData: () => Promise<void>;
  onNavigate: (mod: ModuleId) => void;
  onClearInitialPrompt: () => void;
  onSelectAsset: (assetId: string) => void;
  onApproveWorkOrderProposal: (proposal: ProposedWorkOrderAction) => Promise<void>;
  onBack?: () => void;
}

const ALL_FIVE_ROLES: SpecialistAgentRole[] = [
  'Monitoring Agent',
  'Fault Detection Agent',
  'Diagnostic Agent',
  'Troubleshooting Agent',
  'Maintenance Agent',
];

export const AutonomousAgentView: React.FC<AutonomousAgentViewProps> = ({
  assets,
  anomalies,
  workOrders,
  diagnoses,
  selectedAssetId,
  selectedComponentId,
  initialPrompt,
  initialTab = 'copilot',
  isAuthenticated,
  savedEquipment,
  savedFaultEvents,
  cloudLoading,
  onSignIn,
  onRefreshCloudData,
  onNavigate,
  onClearInitialPrompt,
  onSelectAsset,
  onApproveWorkOrderProposal,
  onBack,
}) => {
  const [activeTab, setActiveTab] = useState<AgentWorkbenchTab>(initialTab);
  const [turns, setTurns] = useState<AgentTurn[]>([]);
  const [input, setInput] = useState('');
  const [running, setRunning] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [expandedTraces, setExpandedTraces] = useState<Record<string, boolean>>({});

  // Cloud Orchestrator & Fault Triage state
  const [selectedEqId, setSelectedEqId] = useState<string | null>(null);
  const [monitoringResult, setMonitoringResult] = useState<MonitoringResultRecord | null>(null);
  const [monitoringLoading, setMonitoringLoading] = useState(false);
  const [monitoringRunBusy, setMonitoringRunBusy] = useState(false);
  const [faultDetectBusy, setFaultDetectBusy] = useState(false);
  const [includeAiExplain, setIncludeAiExplain] = useState(true);
  const [agentError, setAgentError] = useState<string | null>(null);
  const [lastFaultRun, setLastFaultRun] = useState<FaultDetectionRunResponse | null>(null);

  // Stored Fault Event expansion & status transitions
  const [expandedFaultId, setExpandedFaultId] = useState<string | null>(null);
  const [expandedFaultDetail, setExpandedFaultDetail] = useState<StoredFaultEventRecord | null>(null);
  const [faultStatusBusyId, setFaultStatusBusyId] = useState<string | null>(null);
  const [faultNextStatus, setFaultNextStatus] = useState<FaultEventStatus>('INVESTIGATING');
  const [faultResolutionEvidence, setFaultResolutionEvidence] = useState('');
  const [faultStatusReason, setFaultStatusReason] = useState('');
  const [faultStatusFeedback, setFaultStatusFeedback] = useState<{ ok: boolean; text: string } | null>(null);
  const [requestedDiagFaultId, setRequestedDiagFaultId] = useState<string | null>(null);

  const asset = assets.find((a) => a.id === selectedAssetId) || assets[0];

  useEffect(() => {
    setActiveTab(initialTab);
  }, [initialTab]);

  useEffect(() => {
    if (!selectedEqId && savedEquipment.length > 0) {
      setSelectedEqId(savedEquipment[0].equipmentId);
    }
  }, [savedEquipment, selectedEqId]);

  useEffect(() => {
    if (initialPrompt) {
      setActiveTab('copilot');
      setInput(initialPrompt);
      onClearInitialPrompt();
    }
  }, [initialPrompt, onClearInitialPrompt]);

  useEffect(() => {
    if (!isAuthenticated || !selectedEqId) {
      setMonitoringResult(null);
      setLastFaultRun(null);
      setAgentError(null);
      return;
    }
    let active = true;
    setMonitoringLoading(true);
    setAgentError(null);
    fetchEquipmentMonitoring(selectedEqId, { limit: 5 })
      .then((res) => {
        if (active) setMonitoringResult(res.latestMonitoring);
      })
      .catch((err) => {
        if (active) {
          setAgentError(err instanceof Error ? err.message : 'Unable to load stored monitoring state.');
        }
      })
      .finally(() => {
        if (active) setMonitoringLoading(false);
      });
    return () => {
      active = false;
    };
  }, [isAuthenticated, selectedEqId]);

  const handleRunMonitoring = async (equipmentId: string) => {
    setMonitoringRunBusy(true);
    setAgentError(null);
    try {
      const res = await runMonitoringAgent({ equipmentId });
      setMonitoringResult(res.monitoringResult);
    } catch (err) {
      setAgentError(err instanceof Error ? err.message : 'Monitoring Agent execution failed.');
    } finally {
      setMonitoringRunBusy(false);
    }
  };

  const handleRunFaultDetection = async (equipmentId: string) => {
    setFaultDetectBusy(true);
    setAgentError(null);
    try {
      const res = await runFaultDetectionAgent({
        equipmentId,
        includeAiInterpretation: includeAiExplain,
      });
      setMonitoringResult(res.monitoringResult);
      setLastFaultRun(res);
      await onRefreshCloudData();
    } catch (err) {
      setAgentError(err instanceof Error ? err.message : 'Fault Detection Agent execution failed.');
    } finally {
      setFaultDetectBusy(false);
    }
  };

  const handleToggleFaultExpand = async (fe: StoredFaultEventRecord) => {
    if (expandedFaultId === fe.faultId) {
      setExpandedFaultId(null);
      setExpandedFaultDetail(null);
      setFaultStatusFeedback(null);
      return;
    }
    setExpandedFaultId(fe.faultId);
    setExpandedFaultDetail(fe);
    setFaultNextStatus(fe.eventStatus === 'OBSERVED' ? 'INVESTIGATING' : 'ESCALATED');
    setFaultResolutionEvidence('');
    setFaultStatusReason('');
    setFaultStatusFeedback(null);
    if (fe.sourceCollection !== 'anomalies') {
      try {
        const fresh = await fetchFaultEventById(fe.faultId);
        setExpandedFaultDetail(fresh.faultEvent);
      } catch {
        // Keep summary record
      }
    }
  };

  const handleUpdateFaultStatus = async (faultId: string) => {
    setFaultStatusBusyId(faultId);
    setFaultStatusFeedback(null);
    try {
      const res = await updateFaultEventStatus(faultId, {
        eventStatus: faultNextStatus,
        ...(faultStatusReason.trim() ? { statusReason: faultStatusReason.trim() } : {}),
        ...(faultNextStatus === 'RESOLVED' ? { resolutionEvidence: faultResolutionEvidence.trim() } : {}),
      });
      setExpandedFaultDetail(res.faultEvent);
      setFaultStatusFeedback({
        ok: true,
        text: `Updated event status to ${res.faultEvent.eventStatus || faultNextStatus} in Firestore.`,
      });
      setFaultResolutionEvidence('');
      setFaultStatusReason('');
      await onRefreshCloudData();
    } catch (err) {
      setFaultStatusFeedback({
        ok: false,
        text: err instanceof Error ? err.message : 'Failed to update fault event status.',
      });
    } finally {
      setFaultStatusBusyId(null);
    }
  };

  const sendPrompt = async (customText?: string) => {
    const text = (customText ?? input).trim();
    if (!text || running) return;
    setErrorMsg(null);
    setInput('');

    const userTurn: AgentTurn = {
      id: `u_${Date.now()}`,
      role: 'user',
      content: text,
      timestamp: new Date().toISOString(),
    };
    setTurns((prev) => [...prev, userTurn]);
    setRunning(true);

    try {
      const compactAssets = assets.map((a) => ({
        id: a.id,
        assetCode: a.assetCode,
        name: a.name,
        category: a.category,
        healthStatus: a.healthStatus,
        provenance: a.provenance,
        latest: {
          voltageV: a.latest.voltageV,
          currentA: a.latest.currentA,
          powerKw: a.latest.powerKw,
          tempC: a.latest.tempC,
          cellDeltaMv: a.latest.cellDeltaMv,
          socPct: a.latest.socPct,
          fanRpm: a.latest.fanRpm,
          efficiencyPct: a.latest.efficiencyPct,
          rackTempsC: a.latest.rackTempsC,
          stringCurrentsA: a.latest.stringCurrentsA,
        },
      }));

      const authHeaders = await getAuthHeader();
      if (!authHeaders.Authorization) {
        setErrorMsg('Sign in with Google to run the Autonomous AI Maintenance Agent.');
        return;
      }

      const res = await fetch('/api/agent/run', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders },
        body: JSON.stringify({
          message: text,
          selectedAssetId: asset.id,
          selectedComponentId,
          appStateSnapshot: {
            assets: compactAssets,
            anomalies,
            workOrders,
            diagnoses: diagnoses.slice(0, 6).map((d) => ({
              id: d.id,
              assetId: d.assetId,
              observableEvidence: d.observableEvidence,
              safetyEscalationRequired: d.safetyEscalationRequired,
              createdAt: d.createdAt,
            })),
          },
          conversationHistory: turns.slice(-4).map((t) => ({ role: t.role, content: t.content })),
        }),
      });

      const data = await res.json();
      if (!res.ok) {
        const errText =
          typeof data.error === 'string'
            ? data.error
            : data.error?.message || 'Agent execution failed.';
        setErrorMsg(errText);
      } else {
        const assistantTurn: AgentTurn = {
          id: `a_${Date.now()}`,
          role: 'assistant',
          content: data.reply,
          agentRolesUsed: data.agentRolesUsed || [],
          toolTraces: data.toolTraces || [],
          citations: data.citations || [],
          proposedActions: data.proposedActions || [],
          safetyEscalation: data.safetyEscalation,
          modelUsed: data.modelUsed,
          timestamp: data.timestamp || new Date().toISOString(),
        };
        setTurns((prev) => [...prev, assistantTurn]);
        setExpandedTraces((prev) => ({ ...prev, [assistantTurn.id]: true }));
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Network error calling Autonomous Agent.');
    } finally {
      setRunning(false);
    }
  };

  const handleProposalDecision = async (
    turnId: string,
    proposal: ProposedWorkOrderAction,
    decision: 'approved' | 'dismissed'
  ) => {
    if (decision === 'approved') {
      await onApproveWorkOrderProposal(proposal);
    }
    setTurns((prev) =>
      prev.map((t) =>
        t.id === turnId
          ? {
              ...t,
              proposedActions: (t.proposedActions || []).map((p) =>
                p.proposalId === proposal.proposalId ? { ...p, status: decision } : p
              ),
            }
          : t
      )
    );
  };

  const latestAssistant = [...turns].reverse().find((t) => t.role === 'assistant');
  const activeRoles = new Set(latestAssistant?.agentRolesUsed || []);
  const selectedSavedEq = savedEquipment.find((e) => e.equipmentId === selectedEqId) || savedEquipment[0] || null;

  const quickPrompts = [
    `Inspect ${asset.assetCode} telemetry and active anomalies, check the knowledge base for safe escalation criteria, and draft a maintenance case if warranted.`,
    `Compare all fleet assets (BESS-01, INV-04, PV-02) and summarize which equipment requires priority engineering attention.`,
    `Review our existing work orders and fault diagnoses for ${asset.assetCode} and advise safe preventive monitoring next steps.`,
  ];

  const openFaultCount = savedFaultEvents.filter(
    (f) => f.status !== 'resolved' && f.eventStatus !== 'RESOLVED'
  ).length;

  return (
    <div className="space-y-5">
      <PageHeader
        onBack={onBack}
        eyebrow="5-Agent Autonomous Intelligence & Orchestration"
        title="AI Maintenance Agents"
        description="Coordinate Monitoring, Fault Detection, Diagnostic, Troubleshooting, and Maintenance Agents with explicit human approval."
        actions={
          <select
            value={asset.id}
            onChange={(e) => onSelectAsset(e.target.value)}
            aria-label="Select focus 3D asset"
            className="min-h-[42px] rounded-xl bg-[#181412] border border-[#5E503F]/70 px-3.5 py-2 text-xs font-mono-tabular text-[#F2F4F3] focus:outline-none focus:border-[#A9927D]"
          >
            {assets.map((a) => (
              <option key={a.id} value={a.id}>
                Focus Asset: {a.assetCode} ({a.healthStatus.toUpperCase()})
              </option>
            ))}
          </select>
        }
      />

      {/* App Mode Segmented Tabs */}
      <div className="flex flex-wrap gap-2 pb-1">
        <button
          type="button"
          onClick={() => setActiveTab('copilot')}
          className={`min-h-[42px] px-4 py-2 rounded-2xl text-xs font-semibold border inline-flex items-center gap-2 transition-colors cursor-pointer ff-press ${
            activeTab === 'copilot'
              ? 'bg-[#49111C] border-[#7A2334] text-[#F2F4F3]'
              : 'bg-[#12100E] border-[#5E503F]/50 text-[#A9927D] hover:text-[#F2F4F3]'
          }`}
        >
          <Sparkles className="w-3.5 h-3.5" />
          <span>5-Agent Copilot</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('orchestrator')}
          className={`min-h-[42px] px-4 py-2 rounded-2xl text-xs font-semibold border inline-flex items-center gap-2 transition-colors cursor-pointer ff-press ${
            activeTab === 'orchestrator'
              ? 'bg-[#49111C] border-[#7A2334] text-[#F2F4F3]'
              : 'bg-[#12100E] border-[#5E503F]/50 text-[#A9927D] hover:text-[#F2F4F3]'
          }`}
        >
          <Cpu className="w-3.5 h-3.5" />
          <span>Cloud Orchestrator &amp; Demo</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('triage')}
          className={`min-h-[42px] px-4 py-2 rounded-2xl text-xs font-semibold border inline-flex items-center gap-2 transition-colors cursor-pointer ff-press ${
            activeTab === 'triage'
              ? 'bg-[#49111C] border-[#7A2334] text-[#F2F4F3]'
              : 'bg-[#12100E] border-[#5E503F]/50 text-[#A9927D] hover:text-[#F2F4F3]'
          }`}
        >
          <AlertTriangle className="w-3.5 h-3.5" />
          <span>Fault Triage &amp; Diagnostics</span>
          {(anomalies.length + openFaultCount) > 0 && (
            <span className="font-mono-tabular text-[10px] px-1.5 py-0.5 rounded-full bg-[#C84B59]/25 text-[#E07A86] border border-[#C84B59]/45">
              {anomalies.length + openFaultCount}
            </span>
          )}
        </button>
      </div>

      {/* TAB 1: 5-AGENT CONVERSATIONAL COPILOT */}
      {activeTab === 'copilot' && (
        <div className="space-y-5">
          {/* 5-Agent Coordination Strip */}
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5">
            {ALL_FIVE_ROLES.map((role, idx) => {
              const engaged = activeRoles.has(role);
              return (
                <div
                  key={role}
                  className={`rounded-2xl p-3.5 border transition-colors ${
                    engaged
                      ? 'bg-[#49111C]/35 border-[#7A2334]'
                      : 'bg-[#12100E] border-[#5E503F]/50'
                  }`}
                >
                  <div className="flex items-center justify-between font-mono-tabular text-[10px]">
                    <span className="text-[#A9927D]">0{idx + 1}</span>
                    <span className={engaged ? 'text-[#6B9E78] font-semibold' : 'text-[#8A7A68]'}>
                      {engaged ? 'CALLED' : 'STANDBY'}
                    </span>
                  </div>
                  <p className="mt-1 font-display text-xs font-semibold text-[#F2F4F3]">{role}</p>
                </div>
              );
            })}
          </div>

          <div className="ff-panel rounded-3xl p-5 space-y-5">
            {turns.length === 0 ? (
              <div className="py-8 text-center space-y-4">
                <div className="w-11 h-11 rounded-2xl bg-[#181412] border border-[#5E503F]/60 flex items-center justify-center mx-auto">
                  <Cpu className="w-5 h-5 text-[#A9927D]" />
                </div>
                <div className="space-y-1.5">
                  <h2 className="font-display text-lg font-semibold text-[#F2F4F3]">
                    Start a Multi-Agent Maintenance Investigation
                  </h2>
                  <p className="text-xs text-[#A9927D] max-w-lg mx-auto leading-relaxed">
                    The agent invokes live read tools against your telemetry and RAG library, surfaces a complete tool-call trace, and asks for human approval before creating any work order.
                  </p>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5 text-left max-w-4xl mx-auto pt-2">
                  {quickPrompts.map((qp) => (
                    <button
                      key={qp}
                      type="button"
                      onClick={() => sendPrompt(qp)}
                      className="ff-press rounded-2xl p-3.5 bg-[#0A0908] border border-[#5E503F]/55 text-xs text-[#A9927D] hover:border-[#A9927D] hover:text-[#F2F4F3] transition-colors cursor-pointer"
                    >
                      {qp}
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              <div className="space-y-5 max-h-[620px] overflow-y-auto pr-1">
                {turns.map((turn) => (
                  <div
                    key={turn.id}
                    className={
                      turn.role === 'user'
                        ? 'ml-auto max-w-2xl rounded-2xl bg-[#49111C]/35 border border-[#7A2334] p-4'
                        : 'rounded-2xl bg-[#0A0908] border border-[#5E503F]/55 p-5 space-y-4'
                    }
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 font-mono-tabular text-[11px]">
                      <span className={turn.role === 'user' ? 'text-[#F2F4F3] font-semibold' : 'text-[#A9927D] font-semibold'}>
                        {turn.role === 'user' ? 'OPERATOR QUERY' : 'FIELDFIX MULTI-AGENT RESPONSE'}
                      </span>
                      <span className="text-[#8A7A68]">
                        {turn.modelUsed ? `${turn.modelUsed} · ` : ''}
                        {new Date(turn.timestamp).toLocaleTimeString()}
                      </span>
                    </div>

                    {turn.toolTraces && turn.toolTraces.length > 0 && (
                      <div className="rounded-xl border border-[#5E503F]/55 bg-[#12100E]">
                        <button
                          type="button"
                          onClick={() =>
                            setExpandedTraces((p) => ({ ...p, [turn.id]: !p[turn.id] }))
                          }
                          className="w-full px-3.5 py-2 flex items-center justify-between text-xs font-mono-tabular text-[#F2F4F3] hover:text-[#A9927D] cursor-pointer"
                        >
                          <span className="flex items-center gap-2">
                            <Terminal className="w-3.5 h-3.5 text-[#A9927D]" />
                            Execution Timeline · {turn.toolTraces.length} live Gemini tool call(s)
                          </span>
                          {expandedTraces[turn.id] ? (
                            <ChevronUp className="w-3.5 h-3.5" />
                          ) : (
                            <ChevronDown className="w-3.5 h-3.5" />
                          )}
                        </button>

                        {expandedTraces[turn.id] && (
                          <div className="divide-y divide-[#5E503F]/40 border-t border-[#5E503F]/45">
                            {turn.toolTraces.map((tr) => (
                              <div key={tr.stepIndex} className="p-3 text-xs space-y-1">
                                <div className="flex flex-wrap items-center justify-between gap-2 font-mono-tabular text-[11px]">
                                  <span className="text-[#A9927D] font-semibold">
                                    Step {tr.stepIndex} · {tr.agentRole} → {tr.toolName}()
                                  </span>
                                  <span className="text-[#8A7A68]">{tr.durationMs} ms</span>
                                </div>
                                <p className="font-mono-tabular text-[11px] text-[#8A7A68] break-all">
                                  Args: {JSON.stringify(tr.args)}
                                </p>
                                <p className="text-[#F2F4F3]/90">{tr.outputSummary}</p>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    )}

                    {turn.safetyEscalation && (
                      <div className="rounded-xl p-3 bg-[#49111C]/45 border border-[#C84B59]/55 flex items-start gap-2.5 text-xs text-[#F2F4F3]">
                        <AlertTriangle className="w-4 h-4 text-[#E07A86] shrink-0 mt-0.5" />
                        <span>{turn.safetyEscalation}</span>
                      </div>
                    )}

                    <div className="text-sm text-[#F2F4F3] whitespace-pre-line leading-relaxed">
                      {turn.content}
                    </div>

                    {turn.citations && turn.citations.length > 0 && (
                      <div className="pt-2 border-t border-[#5E503F]/45 space-y-1">
                        <span className="font-mono-tabular text-[11px] uppercase text-[#8A7A68]">
                          Grounded Knowledge-Base Citations
                        </span>
                        <div className="flex flex-wrap gap-x-4 gap-y-1 font-mono-tabular text-[11px] text-[#A9927D]">
                          {turn.citations.map((c, idx) => (
                            <span key={idx}>
                              [{c.sourceType === 'sample_demo' ? 'SAMPLE DEMO' : 'UPLOADED'}] {c.docTitle} · {c.section}
                            </span>
                          ))}
                        </div>
                      </div>
                    )}

                    {turn.proposedActions && turn.proposedActions.length > 0 && (
                      <div className="space-y-3 pt-2 border-t border-[#5E503F]/45">
                        <p className="font-mono-tabular text-[11px] uppercase text-[#C68B45] font-semibold flex items-center gap-1.5">
                          <ShieldCheck className="w-4 h-4" />
                          Proposed Maintenance Case — Human Approval Required Before Saving
                        </p>
                        {turn.proposedActions.map((prop) => (
                          <div
                            key={prop.proposalId}
                            className="rounded-2xl p-4 bg-[#12100E] border border-[#A9927D]/50 space-y-3"
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <h4 className="font-display text-sm font-semibold text-[#F2F4F3]">
                                {prop.title}
                              </h4>
                              <StatusBadge
                                label={`${prop.priority.toUpperCase()} · ${prop.assetName}`}
                                tone={prop.priority === 'critical' ? 'critical' : 'warning'}
                                compact
                              />
                            </div>
                            <p className="text-xs text-[#A9927D] leading-relaxed">{prop.description}</p>

                            {prop.checklistItems.length > 0 && (
                              <ul className="text-xs text-[#F2F4F3]/90 list-disc pl-4 space-y-1">
                                {prop.checklistItems.map((it, idx) => (
                                  <li key={idx}>{it.label}</li>
                                ))}
                              </ul>
                            )}

                            <p className="rounded-xl p-2.5 text-[11px] text-[#E07A86] bg-[#49111C]/40 border border-[#C84B59]/50">
                              Safety Boundary: {prop.safetyNote}
                            </p>

                            {prop.status === 'pending' ? (
                              <div className="flex flex-wrap items-center gap-2 pt-1">
                                <button
                                  type="button"
                                  onClick={() => handleProposalDecision(turn.id, prop, 'approved')}
                                  className="ff-btn-primary min-h-[40px] px-4 py-2 text-xs inline-flex items-center gap-1.5 cursor-pointer"
                                >
                                  <Check className="w-3.5 h-3.5" />
                                  Approve &amp; Save to Work Orders
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleProposalDecision(turn.id, prop, 'dismissed')}
                                  className="ff-btn-secondary min-h-[40px] px-3.5 py-2 text-xs inline-flex items-center gap-1.5 cursor-pointer"
                                >
                                  <X className="w-3.5 h-3.5" />
                                  Dismiss Proposal
                                </button>
                              </div>
                            ) : (
                              <p className="font-mono-tabular text-xs text-[#6B9E78]">
                                {prop.status === 'approved'
                                  ? 'Approved & saved to Maintenance Management.'
                                  : 'Proposal dismissed by operator.'}
                              </p>
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}

            {errorMsg && (
              <div className="rounded-xl p-3 bg-[#49111C]/45 border border-[#C84B59]/55 text-xs text-[#F2F4F3]">
                {errorMsg}
              </div>
            )}

            <form
              onSubmit={(e) => {
                e.preventDefault();
                sendPrompt();
              }}
              className="pt-4 border-t border-[#5E503F]/45 flex flex-col sm:flex-row gap-2.5"
            >
              <input
                type="text"
                value={input}
                onChange={(e) => setInput(e.target.value)}
                disabled={running}
                placeholder={`Ask the 5-Role Agent to investigate ${asset.assetCode}, check manuals, or draft a maintenance case...`}
                className="flex-1 min-h-[44px] rounded-xl bg-[#0A0908] border border-[#5E503F]/60 px-4 py-3 text-sm text-[#F2F4F3] placeholder:text-[#8A7A68] focus:outline-none focus:border-[#A9927D]"
              />
              <button
                type="submit"
                disabled={running || !input.trim()}
                className="ff-btn-primary min-h-[44px] px-6 py-3 text-xs inline-flex items-center justify-center gap-2 whitespace-nowrap disabled:opacity-50 cursor-pointer"
              >
                <Send className="w-4 h-4" />
                {running ? 'Running Agent Tools...' : 'Run Investigation'}
              </button>
            </form>
          </div>
        </div>
      )}

      {/* TAB 2: PHASE 7 CENTRALIZED 5-AGENT ORCHESTRATOR & DEMO WALKTHROUGH */}
      {activeTab === 'orchestrator' && (
        <Phase7OrchestratorDemoPanel
          isAuthenticated={isAuthenticated}
          savedEquipment={savedEquipment}
          selectedEquipmentId={selectedEqId}
          onSelectEquipmentId={(id) => setSelectedEqId(id)}
          onRefreshCloudData={onRefreshCloudData}
          onNavigate={onNavigate}
          onSignIn={onSignIn}
        />
      )}

      {/* TAB 3: MONITORING AGENT, FAULT DETECTION, EVENT TRIAGE & PHASE 5 DIAGNOSTICS */}
      {activeTab === 'triage' && (
        <div className="space-y-5">
          {!isAuthenticated ? (
            <div className="rounded-3xl bg-[#12100E] border border-[#5E503F]/50 p-6 text-center space-y-3">
              <p className="text-sm font-semibold text-[#F2F4F3]">
                Sign in with Google to run Cloud Monitoring, Fault Detection &amp; Diagnostic Agents
              </p>
              <p className="text-xs text-[#A9927D] max-w-lg mx-auto">
                Cloud agent workflows evaluate saved Firestore telemetry against OEM specifications and persist verifiable fault events and troubleshooting guides.
              </p>
              <button
                type="button"
                onClick={onSignIn}
                className="ff-btn-primary min-h-[42px] px-5 py-2 text-xs font-semibold cursor-pointer"
              >
                Sign in with Google
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
              {/* Left: Equipment Agent Runner + Phase 5 Diagnostics */}
              <div className="lg:col-span-7 space-y-4">
                <div className="rounded-3xl bg-[#12100E] border border-[#5E503F]/50 p-5 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[#5E503F]/45">
                    <div>
                      <h2 className="font-display text-sm sm:text-base font-semibold text-[#F2F4F3] flex items-center gap-2">
                        <Activity className="w-4 h-4 text-[#A9927D]" />
                        Monitoring &amp; Fault Detection Runner
                      </h2>
                      <p className="text-xs text-[#8A7A68] mt-0.5">
                        Evaluate stored Firestore telemetry for an equipment unit
                      </p>
                    </div>
                    {savedEquipment.length > 0 && (
                      <select
                        aria-label="Select saved equipment for agent run"
                        value={selectedSavedEq?.equipmentId || ''}
                        onChange={(e) => setSelectedEqId(e.target.value)}
                        className="min-h-[38px] rounded-xl bg-[#0A0908] border border-[#5E503F]/60 px-3 py-1.5 text-xs text-[#F2F4F3]"
                      >
                        {savedEquipment.map((eq) => (
                          <option key={eq.equipmentId} value={eq.equipmentId}>
                            {eq.assetCode} — {eq.equipmentName}
                          </option>
                        ))}
                      </select>
                    )}
                  </div>

                  {!selectedSavedEq ? (
                    <p className="text-xs text-[#A9927D]">
                      No saved equipment found yet. Register an equipment unit or seed demo data in the Cloud Orchestrator tab.
                    </p>
                  ) : (
                    <>
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <label className="inline-flex items-center gap-1.5 text-xs font-mono-tabular text-[#A9927D] cursor-pointer">
                          <input
                            type="checkbox"
                            checked={includeAiExplain}
                            onChange={(e) => setIncludeAiExplain(e.target.checked)}
                            className="accent-[#49111C]"
                          />
                          Include Gemini Pattern Explanation
                        </label>
                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            disabled={monitoringRunBusy || faultDetectBusy}
                            onClick={() => handleRunMonitoring(selectedSavedEq.equipmentId)}
                            className="ff-btn-secondary min-h-[38px] px-3 py-1.5 text-xs disabled:opacity-50 cursor-pointer"
                          >
                            {monitoringRunBusy ? 'Running...' : 'Run Monitoring'}
                          </button>
                          <button
                            type="button"
                            disabled={monitoringRunBusy || faultDetectBusy}
                            onClick={() => handleRunFaultDetection(selectedSavedEq.equipmentId)}
                            className="ff-btn-primary min-h-[38px] px-3.5 py-1.5 text-xs disabled:opacity-50 cursor-pointer"
                          >
                            {faultDetectBusy ? 'Evaluating...' : 'Run Fault Detection'}
                          </button>
                        </div>
                      </div>

                      {agentError && (
                        <div className="p-2.5 rounded-xl bg-[#49111C]/40 border border-[#C84B59]/55 text-xs text-[#E07A86]">
                          {agentError}
                        </div>
                      )}

                      {monitoringLoading ? (
                        <p className="font-mono-tabular text-xs text-[#A9927D]">
                          Loading latest Monitoring Agent snapshot...
                        </p>
                      ) : monitoringResult ? (
                        <div className="p-3.5 rounded-2xl bg-[#0A0908] border border-[#5E503F]/50 space-y-2 font-mono-tabular text-[11px]">
                          <div className="flex flex-wrap items-center gap-2">
                            <span
                              className={`px-2 py-0.5 rounded border text-[10px] font-semibold ${
                                monitoringResult.monitoringStatus === 'ABNORMAL'
                                  ? 'border-[#C84B59]/55 bg-[#49111C]/40 text-[#E07A86]'
                                  : monitoringResult.monitoringStatus === 'NOMINAL'
                                    ? 'border-[#6B9E78]/45 bg-[#6B9E78]/10 text-[#6B9E78]'
                                    : 'border-[#C68B45]/50 bg-[#C68B45]/10 text-[#C68B45]'
                              }`}
                            >
                              {monitoringResult.monitoringStatus}
                            </span>
                            <span className="text-[#A9927D]">
                              QUALITY: {monitoringResult.dataQualityStatus} · SOURCE: {monitoringResult.dataSource}
                            </span>
                          </div>
                          {monitoringResult.observedConditions.slice(0, 4).map((cond, idx) => (
                            <div
                              key={`${cond.metric}-${idx}`}
                              className="flex flex-wrap items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-[#12100E] border border-[#5E503F]/45 text-[10px]"
                            >
                              <span className="text-[#F2F4F3]">
                                {cond.metric}: <strong>{String(cond.value)}</strong> {cond.unit}
                              </span>
                              <span
                                className={
                                  cond.status === 'OUT_OF_SPEC' || cond.status === 'STATUS_ALERT'
                                    ? 'text-[#E07A86] font-semibold'
                                    : cond.status === 'WITHIN_SPEC'
                                      ? 'text-[#6B9E78]'
                                      : 'text-[#C68B45]'
                                }
                              >
                                {cond.status}
                              </span>
                            </div>
                          ))}
                        </div>
                      ) : (
                        <p className="text-xs text-[#8A7A68]">
                          No monitoring evaluation stored yet for {selectedSavedEq.equipmentName}.
                        </p>
                      )}

                      {lastFaultRun && (
                        <div className="p-3 rounded-xl bg-[#0A0908] border border-[#5E503F]/60 space-y-1 text-xs">
                          <div className="flex items-center justify-between font-mono-tabular text-[10px] text-[#A9927D]">
                            <span>HANDOFF RESULT: {lastFaultRun.outcomeCode}</span>
                            <span>
                              Created {lastFaultRun.createdCount} · Updated {lastFaultRun.updatedCount}
                            </span>
                          </div>
                          <p className="text-[#F2F4F3]">{lastFaultRun.summary}</p>
                        </div>
                      )}
                    </>
                  )}
                </div>

                {selectedSavedEq && (
                  <Phase5DiagnosticsPanel
                    equipmentId={selectedSavedEq.equipmentId}
                    equipmentName={selectedSavedEq.equipmentName}
                    equipmentFaultEvents={savedFaultEvents.filter(
                      (f) => f.equipmentId === selectedSavedEq.equipmentId
                    )}
                    requestedFaultEventId={requestedDiagFaultId}
                    onClearRequestedFault={() => setRequestedDiagFaultId(null)}
                  />
                )}
              </div>

              {/* Right: Stored Fault Events Queue */}
              <div className="lg:col-span-5 rounded-3xl bg-[#12100E] border border-[#5E503F]/50 p-5 space-y-4">
                <div className="flex items-center justify-between pb-3 border-b border-[#5E503F]/45">
                  <div>
                    <h2 className="font-display text-sm sm:text-base font-semibold text-[#F2F4F3] flex items-center gap-2">
                      <AlertTriangle className="w-4 h-4 text-[#C68B45]" />
                      Stored Fault Events
                    </h2>
                    <p className="text-[11px] text-[#8A7A68] mt-0.5">
                      Inspect evidence, launch Diagnostics, or update resolution status
                    </p>
                  </div>
                  <span className="font-mono-tabular text-xs text-[#A9927D]">
                    {savedFaultEvents.length}
                  </span>
                </div>

                {cloudLoading && savedFaultEvents.length === 0 ? (
                  <p className="font-mono-tabular text-xs text-[#A9927D] py-4">
                    Loading stored fault events...
                  </p>
                ) : savedFaultEvents.length === 0 ? (
                  <div className="py-6 text-center rounded-2xl border border-dashed border-[#5E503F]/60 text-xs text-[#A9927D]">
                    No fault events recorded yet. Run Fault Detection on an equipment unit to inspect anomalies.
                  </div>
                ) : (
                  <div className="space-y-2.5 max-h-[640px] overflow-y-auto pr-1">
                    {savedFaultEvents.slice(0, 15).map((fe) => {
                      const isExpanded = expandedFaultId === fe.faultId;
                      const detail = isExpanded && expandedFaultDetail ? expandedFaultDetail : fe;
                      const sevUpper = String(detail.severity || 'MEDIUM').toUpperCase();
                      const statusLabel = (detail.eventStatus || detail.status || 'OBSERVED').toUpperCase();
                      const isTerminal = statusLabel === 'RESOLVED' || statusLabel === 'FALSE_POSITIVE';

                      return (
                        <div
                          key={fe.faultId}
                          className={`p-3.5 rounded-2xl bg-[#0A0908] border transition-colors space-y-2 ${
                            isExpanded ? 'border-[#A9927D]' : 'border-[#5E503F]/50'
                          }`}
                        >
                          <button
                            type="button"
                            onClick={() => handleToggleFaultExpand(fe)}
                            className="w-full text-left space-y-1 cursor-pointer"
                          >
                            <div className="flex items-center justify-between gap-2 font-mono-tabular text-[10px]">
                              <span
                                className={
                                  sevUpper === 'CRITICAL' || sevUpper === 'HIGH'
                                    ? 'text-[#E07A86] font-semibold'
                                    : 'text-[#C68B45] font-semibold'
                                }
                              >
                                {sevUpper} · {statusLabel}
                              </span>
                              <span className="text-[#8A7A68]">
                                {detail.dataSource || 'SIMULATED'}
                              </span>
                            </div>
                            <p className="text-xs font-semibold text-[#F2F4F3]">{detail.faultCategory}</p>
                            <p className="text-[11px] text-[#A9927D] leading-relaxed">
                              {detail.observation || detail.description}
                            </p>
                          </button>

                          {isExpanded && (
                            <div className="pt-2.5 border-t border-[#5E503F]/45 space-y-2.5 text-[11px]">
                              {detail.safetyGuidance && (sevUpper === 'CRITICAL' || sevUpper === 'HIGH') && (
                                <div className="p-2.5 rounded-xl bg-[#49111C]/40 border border-[#C84B59]/55 text-[#F2F4F3] flex items-start gap-2">
                                  <ShieldAlert className="w-4 h-4 text-[#E07A86] shrink-0 mt-0.5" />
                                  <span>{detail.safetyGuidance}</span>
                                </div>
                              )}

                              {fe.sourceCollection !== 'anomalies' && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setSelectedEqId(fe.equipmentId);
                                    setRequestedDiagFaultId(fe.faultId);
                                  }}
                                  className="w-full ff-btn-primary min-h-[36px] px-3 py-1.5 text-xs cursor-pointer"
                                >
                                  Open in Diagnostic Agent
                                </button>
                              )}

                              {!isTerminal && fe.sourceCollection !== 'anomalies' && (
                                <div className="p-2.5 rounded-xl bg-[#12100E] border border-[#5E503F]/50 space-y-2">
                                  <div className="flex flex-wrap items-center gap-2">
                                    <select
                                      value={faultNextStatus}
                                      onChange={(e) => setFaultNextStatus(e.target.value as FaultEventStatus)}
                                      className="bg-[#0A0908] border border-[#5E503F]/60 rounded-lg px-2 py-1 font-mono-tabular text-[11px] text-[#F2F4F3]"
                                    >
                                      <option value="INVESTIGATING">INVESTIGATING</option>
                                      <option value="ESCALATED">ESCALATED</option>
                                      <option value="RESOLVED">RESOLVED</option>
                                      <option value="FALSE_POSITIVE">FALSE_POSITIVE</option>
                                    </select>
                                    <button
                                      type="button"
                                      disabled={faultStatusBusyId === fe.faultId}
                                      onClick={() => handleUpdateFaultStatus(fe.faultId)}
                                      className="ff-btn-secondary px-2.5 py-1 text-[11px] disabled:opacity-50 cursor-pointer"
                                    >
                                      {faultStatusBusyId === fe.faultId ? 'Updating...' : 'Apply'}
                                    </button>
                                  </div>
                                  <input
                                    type="text"
                                    value={faultStatusReason}
                                    onChange={(e) => setFaultStatusReason(e.target.value)}
                                    placeholder="Optional dispatch note"
                                    className="w-full bg-[#0A0908] border border-[#5E503F]/60 rounded-lg px-2 py-1 text-[11px] text-[#F2F4F3]"
                                  />
                                  {faultNextStatus === 'RESOLVED' && (
                                    <input
                                      type="text"
                                      value={faultResolutionEvidence}
                                      onChange={(e) => setFaultResolutionEvidence(e.target.value)}
                                      placeholder="Required resolution evidence (min 8 chars)"
                                      className="w-full bg-[#0A0908] border border-[#C68B45]/55 rounded-lg px-2 py-1 text-[11px] text-[#F2F4F3]"
                                    />
                                  )}
                                  {faultStatusFeedback && (
                                    <p
                                      className={`text-[10px] ${
                                        faultStatusFeedback.ok ? 'text-[#6B9E78]' : 'text-[#E07A86]'
                                      }`}
                                    >
                                      {faultStatusFeedback.text}
                                    </p>
                                  )}
                                </div>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
