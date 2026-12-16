import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Check,
  ChevronDown,
  ChevronUp,
  Cpu,
  Send,
  ShieldCheck,
  Terminal,
  X,
} from 'lucide-react';
import {
  AgentTurn,
  AnomalyRecord,
  EquipmentAsset,
  MultimodalDiagnosisResult,
  ProposedWorkOrderAction,
  SpecialistAgentRole,
  WorkOrderRecord,
} from '../../types/fieldfix';
import { getAuthHeader } from '../../lib/firebase';
import { PageHeader } from '../ui/PageHeader';
import { StatusBadge } from '../ui/StatusBadge';

interface AutonomousAgentViewProps {
  assets: EquipmentAsset[];
  anomalies: AnomalyRecord[];
  workOrders: WorkOrderRecord[];
  diagnoses: MultimodalDiagnosisResult[];
  selectedAssetId: string;
  selectedComponentId: string;
  initialPrompt?: string | null;
  onClearInitialPrompt: () => void;
  onSelectAsset: (assetId: string) => void;
  onApproveWorkOrderProposal: (proposal: ProposedWorkOrderAction) => Promise<void>;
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
  onClearInitialPrompt,
  onSelectAsset,
  onApproveWorkOrderProposal,
}) => {
  const [turns, setTurns] = useState<AgentTurn[]>([]);
  const [input, setInput] = useState('');
  const [running, setRunning] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [expandedTraces, setExpandedTraces] = useState<Record<string, boolean>>({});

  const asset = assets.find((a) => a.id === selectedAssetId) || assets[0];

  useEffect(() => {
    if (initialPrompt) {
      setInput(initialPrompt);
      onClearInitialPrompt();
    }
  }, [initialPrompt, onClearInitialPrompt]);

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

  const quickPrompts = [
    `Inspect ${asset.assetCode} telemetry and active anomalies, check the knowledge base for safe escalation criteria, and draft a maintenance case if warranted.`,
    `Compare all fleet assets (BESS-01, INV-04, PV-02) and summarize which equipment requires priority engineering attention.`,
    `Review our existing work orders and fault diagnoses for ${asset.assetCode} and advise safe preventive monitoring next steps.`,
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Module 02 · Autonomous AI Maintenance Agent (5-Role Coordination)"
        title="Tool-Calling Maintenance Copilot"
        description="Executes Gemini function calls across telemetry, anomaly rules, semantic RAG documentation, and maintenance history. Record creation requires explicit human approval."
        actions={
          <select
            value={asset.id}
            onChange={(e) => onSelectAsset(e.target.value)}
            className="rounded-md bg-[#181412] border border-[#5E503F]/70 px-3.5 py-2 text-xs font-mono-tabular text-[#F2F4F3] focus:outline-none focus:border-[#A9927D]"
          >
            {assets.map((a) => (
              <option key={a.id} value={a.id}>
                Focus Asset: {a.assetCode} ({a.healthStatus.toUpperCase()})
              </option>
            ))}
          </select>
        }
      />

      {/* 5-Agent Coordination Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5">
        {ALL_FIVE_ROLES.map((role, idx) => {
          const engaged = activeRoles.has(role);
          return (
            <div
              key={role}
              className={`rounded-lg p-3.5 border transition-colors ${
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

      {/* Main Agent Conversation & Execution Timeline */}
      <div className="ff-panel rounded-lg p-5 space-y-5">
        {turns.length === 0 ? (
          <div className="py-8 text-center space-y-4">
            <div className="w-11 h-11 rounded-lg bg-[#181412] border border-[#5E503F]/60 flex items-center justify-center mx-auto">
              <Cpu className="w-5 h-5 text-[#A9927D]" />
            </div>
            <div className="space-y-1.5">
              <h2 className="font-display text-lg font-semibold text-[#F2F4F3]">
                Start a Multi-Agent Maintenance Investigation
              </h2>
              <p className="text-xs text-[#A9927D] max-w-lg mx-auto leading-relaxed">
                The agent invokes live read tools against your current telemetry and RAG library, surfaces a complete tool-call trace, and asks for human approval before creating any work order.
              </p>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5 text-left max-w-4xl mx-auto pt-2">
              {quickPrompts.map((qp) => (
                <button
                  key={qp}
                  type="button"
                  onClick={() => sendPrompt(qp)}
                  className="rounded-md p-3.5 bg-[#0A0908] border border-[#5E503F]/55 text-xs text-[#A9927D] hover:border-[#A9927D] hover:text-[#F2F4F3] transition-colors cursor-pointer"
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
                    ? 'ml-auto max-w-2xl rounded-lg bg-[#49111C]/35 border border-[#7A2334] p-4'
                    : 'rounded-lg bg-[#0A0908] border border-[#5E503F]/55 p-5 space-y-4'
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

                {/* Live Tool-Call Execution Timeline */}
                {turn.toolTraces && turn.toolTraces.length > 0 && (
                  <div className="rounded-md border border-[#5E503F]/55 bg-[#12100E]">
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
                  <div className="rounded-md p-3 bg-[#49111C]/45 border border-[#C84B59]/55 flex items-start gap-2.5 text-xs text-[#F2F4F3]">
                    <AlertTriangle className="w-4 h-4 text-[#E07A86] shrink-0 mt-0.5" />
                    <span>{turn.safetyEscalation}</span>
                  </div>
                )}

                <div className="text-sm text-[#F2F4F3] whitespace-pre-line leading-relaxed">
                  {turn.content}
                </div>

                {/* Citations */}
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

                {/* Human-in-the-Loop Action Approval Cards */}
                {turn.proposedActions && turn.proposedActions.length > 0 && (
                  <div className="space-y-3 pt-2 border-t border-[#5E503F]/45">
                    <p className="font-mono-tabular text-[11px] uppercase text-[#C68B45] font-semibold flex items-center gap-1.5">
                      <ShieldCheck className="w-4 h-4" />
                      Proposed Maintenance Case — Human Approval Required Before Saving
                    </p>
                    {turn.proposedActions.map((prop) => (
                      <div
                        key={prop.proposalId}
                        className="rounded-lg p-4 bg-[#12100E] border border-[#A9927D]/50 space-y-3"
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

                        <p className="rounded p-2.5 text-[11px] text-[#E07A86] bg-[#49111C]/40 border border-[#C84B59]/50">
                          Safety Boundary: {prop.safetyNote}
                        </p>

                        {prop.status === 'pending' ? (
                          <div className="flex flex-wrap items-center gap-2 pt-1">
                            <button
                              type="button"
                              onClick={() => handleProposalDecision(turn.id, prop, 'approved')}
                              className="ff-btn-primary px-4 py-2 text-xs inline-flex items-center gap-1.5 cursor-pointer"
                            >
                              <Check className="w-3.5 h-3.5" />
                              Approve &amp; Save to Work Orders
                            </button>
                            <button
                              type="button"
                              onClick={() => handleProposalDecision(turn.id, prop, 'dismissed')}
                              className="ff-btn-secondary px-3.5 py-2 text-xs inline-flex items-center gap-1.5 cursor-pointer"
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
          <div className="rounded-md p-3 bg-[#49111C]/45 border border-[#C84B59]/55 text-xs text-[#F2F4F3]">
            {errorMsg}
          </div>
        )}

        {/* Composer */}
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
            className="flex-1 rounded-md bg-[#0A0908] border border-[#5E503F]/60 px-4 py-3 text-sm text-[#F2F4F3] placeholder:text-[#8A7A68] focus:outline-none focus:border-[#A9927D]"
          />
          <button
            type="submit"
            disabled={running || !input.trim()}
            className="ff-btn-primary px-6 py-3 text-xs inline-flex items-center justify-center gap-2 whitespace-nowrap disabled:opacity-50 cursor-pointer"
          >
            <Send className="w-4 h-4" />
            {running ? 'Running Agent Tools...' : 'Run Investigation'}
          </button>
        </form>
      </div>
    </div>
  );
};
