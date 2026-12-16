import React, { useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { ArrowUpRight } from 'lucide-react';
import { ScrollDepthHeadline } from '../motion/ScrollDepthHeadline';
import { ModuleId } from '../../types/fieldfix';

interface FiveAgentsTopologySectionProps {
  onNavigate: (mod: ModuleId) => void;
}

interface AgentSpec {
  id: string;
  index: string;
  name: string;
  shortName: string;
  toolBinding: string;
  inputSignal: string;
  responsibility: string;
  safetyBoundary: string;
  x: number;
  y: number;
}

const AGENTS: AgentSpec[] = [
  {
    id: 'monitoring',
    index: '01',
    name: 'Monitoring Agent',
    shortName: 'Monitoring',
    toolBinding: 'inspect_asset_telemetry',
    inputSignal: 'Solar PV, Inverter & BMS streams',
    responsibility:
      'Continuously inspects voltage, current, cell temperature gradients, fan RPM, and explicit source provenance tags across every site asset.',
    safetyBoundary: 'Read-only inspection; tags simulated, manual, and hardware schema inputs distinctly.',
    x: 50,
    y: 13,
  },
  {
    id: 'fault',
    index: '02',
    name: 'Fault Detection Agent',
    shortName: 'Fault Detection',
    toolBinding: 'inspect_active_anomalies',
    inputSignal: 'Deterministic rules & rolling trends',
    responsibility:
      'Evaluates thermal slope, cell voltage spread, airflow drop, and solar string yield asymmetry against transparent engineering thresholds.',
    safetyBoundary: 'Flags illustrative thresholds explicitly without fabricating failure probabilities.',
    x: 84,
    y: 39,
  },
  {
    id: 'diagnostic',
    index: '03',
    name: 'Diagnostic Agent',
    shortName: 'Diagnostic',
    toolBinding: 'search_knowledge_base',
    inputSignal: 'Semantic RAG over technical manuals',
    responsibility:
      'Retrieves relevant chunks from pre-loaded sample references and uploaded site PDFs to ground candidate fault explanations with inline citations.',
    safetyBoundary: 'Separates documented facts from AI interpretation and abstains when sources lack evidence.',
    x: 72,
    y: 84,
  },
  {
    id: 'troubleshooting',
    index: '04',
    name: 'Troubleshooting Agent',
    shortName: 'Troubleshooting',
    toolBinding: 'inspect_maintenance_history',
    inputSignal: 'Work order logs & prior diagnoses',
    responsibility:
      'Cross-references recurring thermal or string alerts against historical maintenance cases to surface non-intrusive inspection steps and escalation paths.',
    safetyBoundary: 'Never outputs energized high-voltage electrical work or battery teardown instructions.',
    x: 28,
    y: 84,
  },
  {
    id: 'maintenance',
    index: '05',
    name: 'Maintenance Agent',
    shortName: 'Maintenance',
    toolBinding: 'propose_maintenance_case',
    inputSignal: 'Verified findings & role assignment',
    responsibility:
      'Compiles structured preventive or escalation work order proposals complete with priority, checklists, and assigned Technician or Manager ownership.',
    safetyBoundary: 'Strict human-in-the-loop gate — requires explicit operator approval before database writes.',
    x: 16,
    y: 39,
  },
];

export const FiveAgentsTopologySection: React.FC<FiveAgentsTopologySectionProps> = React.memo(
  ({ onNavigate }) => {
    const [selectedId, setSelectedId] = useState<string>(AGENTS[0].id);
    const activeAgent = AGENTS.find((a) => a.id === selectedId) || AGENTS[0];

    return (
      <section
        id="ai-intelligence"
        className="py-16 sm:py-24 bg-[#12100E] border-b border-[#5E503F]/45 overflow-hidden"
      >
        <div className="max-w-[1400px] mx-auto px-5 sm:px-8 lg:px-10 space-y-12">
          <div className="max-w-3xl space-y-4">
            <div className="flex items-center gap-3 font-mono-tabular text-xs tracking-[0.16em] uppercase text-[#A9927D]">
              <span>04</span>
              <span className="w-6 h-px bg-[#5E503F]" />
              <span>Autonomous Coordination Architecture</span>
            </div>

            <ScrollDepthHeadline
              lines={['FIVE AGENTS.', 'ONE INTELLIGENT WORKFLOW.']}
              variant="editorial-reveal"
              taupeWords={['FIVE', 'ONE']}
              burgundyWords={['INTELLIGENT']}
              className="text-[clamp(1.75rem,4vw,3.25rem)]"
            />

            <p className="text-sm sm:text-base text-[#A9927D] max-w-2xl leading-relaxed">
              FieldFix AI orchestrates five specialist agents through verifiable backend tool calls,
              grounding recommendations in live telemetry, indexed technical manuals, and human
              approval boundaries.
            </p>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-center">
            <div className="lg:col-span-7 rounded-lg border border-[#5E503F]/60 bg-[#0A0908] p-5 sm:p-8">
              <div className="flex items-center justify-between text-[11px] font-mono-tabular text-[#A9927D] pb-4 border-b border-[#5E503F]/45">
                <span>5-AGENT COORDINATION TOPOLOGY</span>
                <span className="text-[#D96B7D]">SELECT SPECIALIST</span>
              </div>

              <div className="hidden sm:block relative aspect-[4/3] w-full max-w-[540px] mx-auto my-4">
                <svg viewBox="0 0 100 100" className="w-full h-full overflow-visible" aria-hidden="true">
                  <circle
                    cx="50"
                    cy="50"
                    r="36"
                    fill="none"
                    stroke="#5E503F"
                    strokeOpacity="0.55"
                    strokeWidth="0.45"
                    strokeDasharray="1.5 1.5"
                  />
                  <circle
                    cx="50"
                    cy="50"
                    r="16"
                    fill="none"
                    stroke="rgba(169,146,125,0.35)"
                    strokeWidth="0.4"
                  />

                  {AGENTS.map((agent, idx) => {
                    const next = AGENTS[(idx + 1) % AGENTS.length];
                    return (
                      <line
                        key={`ring-${agent.id}`}
                        x1={agent.x}
                        y1={agent.y}
                        x2={next.x}
                        y2={next.y}
                        stroke="#5E503F"
                        strokeOpacity="0.6"
                        strokeWidth="0.45"
                      />
                    );
                  })}

                  {AGENTS.map((agent) => {
                    const isActive = agent.id === activeAgent.id;
                    return (
                      <line
                        key={`spoke-${agent.id}`}
                        x1="50"
                        y1="50"
                        x2={agent.x}
                        y2={agent.y}
                        stroke={isActive ? '#A9927D' : '#5E503F'}
                        strokeOpacity={isActive ? 1 : 0.45}
                        strokeWidth={isActive ? '1.15' : '0.45'}
                      />
                    );
                  })}
                </svg>

                <div className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 w-24 h-24 rounded-md border border-[#7A2334] bg-[#49111C] flex flex-col items-center justify-center text-center px-2 shadow-lg">
                  <span className="font-mono-tabular text-[10px] tracking-[0.14em] uppercase text-[#A9927D]">
                    CORE
                  </span>
                  <span className="font-display text-xs font-bold text-[#F2F4F3] leading-tight mt-0.5">
                    FieldFix Orchestrator
                  </span>
                </div>

                {AGENTS.map((agent) => {
                  const isActive = agent.id === activeAgent.id;
                  return (
                    <button
                      key={agent.id}
                      type="button"
                      onClick={() => setSelectedId(agent.id)}
                      style={{ left: `${agent.x}%`, top: `${agent.y}%` }}
                      className={`absolute -translate-x-1/2 -translate-y-1/2 px-3 py-2 rounded text-left transition-colors border cursor-pointer min-w-[122px] ${
                        isActive
                          ? 'bg-[#49111C] text-[#F2F4F3] border-[#A9927D] z-20'
                          : 'bg-[#12100E] text-[#F2F4F3] border-[#5E503F]/70 hover:border-[#A9927D] z-10'
                      }`}
                    >
                      <div
                        className={`font-mono-tabular text-[10px] leading-none ${
                          isActive ? 'text-[#A9927D]' : 'text-[#D96B7D]'
                        }`}
                      >
                        {agent.index}
                      </div>
                      <div className="font-display text-xs font-semibold mt-1 leading-tight whitespace-nowrap">
                        {agent.shortName}
                      </div>
                    </button>
                  );
                })}
              </div>

              <div className="grid grid-cols-1 sm:flex sm:flex-wrap gap-2 pt-4 sm:border-t sm:border-[#5E503F]/45">
                {AGENTS.map((agent) => (
                  <button
                    key={agent.id}
                    type="button"
                    onClick={() => setSelectedId(agent.id)}
                    className={`px-3 py-2 rounded text-xs font-mono-tabular text-left transition-colors cursor-pointer ${
                      agent.id === activeAgent.id
                        ? 'bg-[#49111C] text-[#F2F4F3] border border-[#A9927D]'
                        : 'bg-[#12100E] text-[#A9927D] hover:text-[#F2F4F3] border border-[#5E503F]/55'
                    }`}
                  >
                    {agent.index} · {agent.name}
                  </button>
                ))}
              </div>
            </div>

            <div className="lg:col-span-5">
              <AnimatePresence mode="wait">
                <motion.div
                  key={activeAgent.id}
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -6 }}
                  transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
                  className="space-y-5"
                >
                  <div className="space-y-1.5 border-b border-[#5E503F]/50 pb-4">
                    <div className="font-mono-tabular text-xs text-[#D96B7D] tracking-[0.12em] uppercase">
                      Specialist {activeAgent.index} of 05
                    </div>
                    <h3 className="font-display text-2xl sm:text-3xl font-bold text-[#F2F4F3] tracking-tight">
                      {activeAgent.name}
                    </h3>
                  </div>

                  <p className="text-sm sm:text-base text-[#A9927D] leading-relaxed">
                    {activeAgent.responsibility}
                  </p>

                  <dl className="space-y-3 pt-2 border-t border-[#5E503F]/50 text-sm">
                    <div className="flex flex-col sm:flex-row sm:justify-between gap-1">
                      <dt className="font-mono-tabular text-xs uppercase tracking-wider text-[#8A7A68]">
                        Tool Binding
                      </dt>
                      <dd className="font-mono-tabular text-xs text-[#F2F4F3]">
                        {activeAgent.toolBinding}()
                      </dd>
                    </div>
                    <div className="flex flex-col sm:flex-row sm:justify-between gap-1 border-t border-[#5E503F]/35 pt-3">
                      <dt className="font-mono-tabular text-xs uppercase tracking-wider text-[#8A7A68]">
                        Signal Input
                      </dt>
                      <dd className="text-[#F2F4F3]">{activeAgent.inputSignal}</dd>
                    </div>
                    <div className="border-t border-[#5E503F]/35 pt-3 space-y-1">
                      <dt className="font-mono-tabular text-xs uppercase tracking-wider text-[#8A7A68]">
                        Safety Boundary
                      </dt>
                      <dd className="text-[#A9927D] text-xs sm:text-sm leading-relaxed">
                        {activeAgent.safetyBoundary}
                      </dd>
                    </div>
                  </dl>

                  <div className="pt-2">
                    <button
                      type="button"
                      onClick={() => onNavigate('agent')}
                      className="inline-flex items-center gap-2 px-5 py-3 rounded ff-btn-primary text-xs font-semibold tracking-wide cursor-pointer min-h-[44px]"
                    >
                      <span>Launch AI Maintenance Agent</span>
                      <ArrowUpRight className="w-4 h-4" />
                    </button>
                  </div>
                </motion.div>
              </AnimatePresence>
            </div>
          </div>
        </div>
      </section>
    );
  }
);

FiveAgentsTopologySection.displayName = 'FiveAgentsTopologySection';
