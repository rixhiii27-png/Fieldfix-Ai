import React, { useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  ArrowUpRight,
  BookOpen,
  Camera,
  CheckCircle2,
  ClipboardCheck,
  FileCode2,
  FileText,
  Mic,
} from 'lucide-react';
import { ScrollDepthHeadline } from '../motion/ScrollDepthHeadline';
import { EquipmentAsset, ModuleId } from '../../types/fieldfix';

interface MultimodalAndModulesSectionProps {
  assets: EquipmentAsset[];
  activeAnomalyCount: number;
  openWorkOrderCount: number;
  onNavigate: (mod: ModuleId) => void;
  onInspectAsset3D: (assetId: string) => void;
}

const MODALITIES = [
  {
    id: 'image',
    index: '01',
    title: 'Visual & Thermal Frame Inspection',
    shortLabel: 'Image Evidence',
    icon: Camera,
    inputFormat: 'Field photo / enclosure intake frame (JPEG, PNG)',
    howProcessed:
      'Gemini multimodal vision extracts only directly observable external indicators — discoloration, obstructed louvers, LCD fault codes, or physical debris.',
    guardrail:
      'Separates visible evidence from hypotheses and explicitly lists missing details instead of guessing unseen internal states.',
  },
  {
    id: 'audio',
    index: '02',
    title: 'Acoustic & Voice Field Notes',
    shortLabel: 'Audio Signal',
    icon: Mic,
    inputFormat: 'Live microphone clip or uploaded field audio',
    howProcessed:
      'Transcribed server-side via Gemini speech transcription to capture technician acoustic observations such as blower rattle or inverter fan whine.',
    guardrail:
      'Audio stays transient in memory and is never persisted raw to Firestore; only structured text summaries are logged.',
  },
  {
    id: 'logs',
    index: '03',
    title: 'Inverter & BMS Error Logs',
    shortLabel: 'Error Logs',
    icon: FileCode2,
    inputFormat: 'Raw fault codes, thermal deltas & timestamped excerpts',
    howProcessed:
      'Correlates logged fault identifiers (such as E-305 or E-402) and cell voltage spread records against active asset operating context.',
    guardrail:
      'Distinguishes sample demo fault logs from live field records; never fabricates confidence percentages.',
  },
  {
    id: 'rag',
    index: '04',
    title: 'Technical Manual RAG Grounding',
    shortLabel: 'Manual Retrieval',
    icon: BookOpen,
    inputFormat: 'Pre-loaded sample references + uploaded .txt, .md, .pdf docs',
    howProcessed:
      'Semantic embeddings retrieve matching section excerpts and surface explicit citations alongside safe escalation procedures.',
    guardrail:
      'Abstains cleanly when indexed documentation does not contain the answer — zero unsupported mechanical advice.',
  },
];

export const MultimodalAndModulesSection: React.FC<MultimodalAndModulesSectionProps> = ({
  assets,
  activeAnomalyCount,
  openWorkOrderCount,
  onNavigate,
  onInspectAsset3D,
}) => {
  const [selectedModalityId, setSelectedModalityId] = useState<string>('image');
  const activeModality = MODALITIES.find((m) => m.id === selectedModalityId) || MODALITIES[0];

  const bms = assets.find((a) => a.id === 'bess-01');
  const inv = assets.find((a) => a.id === 'inv-04');
  const pv = assets.find((a) => a.id === 'pv-02');

  return (
    <>
      {/* SECTION 7 — MULTIMODAL FAULT INTELLIGENCE */}
      <section className="py-16 sm:py-24 bg-[#12100E] ff-grid-subtle border-b border-[#5E503F]/45">
        <div className="max-w-[1400px] mx-auto px-5 sm:px-8 lg:px-10 space-y-10">
          <div className="max-w-3xl space-y-4">
            <div className="flex items-center gap-3 font-mono-tabular text-xs tracking-[0.16em] uppercase text-[#A9927D]">
              <span>06</span>
              <span className="w-6 h-px bg-[#5E503F]" />
              <span>Multimodal Fault Intelligence</span>
            </div>

            <ScrollDepthHeadline
              lines={['SEE THE FAULT.', 'HEAR THE SIGNAL.', 'UNDERSTAND THE DATA.']}
              variant="tilt-rise"
              taupeWords={['FAULT.', 'DATA.']}
              burgundyWords={['SIGNAL.']}
              className="text-[clamp(1.75rem,4vw,3.25rem)]"
            />

            <p className="text-sm sm:text-base text-[#A9927D] max-w-2xl leading-relaxed">
              Combine visual inspection frames, acoustic field recordings, raw equipment error
              logs, and retrieved technical manual excerpts inside one structured diagnostic flow —
              with zero fabricated confidence percentages.
            </p>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
            <div className="lg:col-span-5 rounded-lg overflow-hidden flex flex-col justify-between border border-[#5E503F]/60 bg-[#0A0908] divide-y divide-[#5E503F]/45">
              {MODALITIES.map((mod) => {
                const Icon = mod.icon;
                const isActive = mod.id === activeModality.id;
                return (
                  <button
                    key={mod.id}
                    type="button"
                    onClick={() => setSelectedModalityId(mod.id)}
                    className={`w-full text-left p-4 sm:p-5 transition-colors cursor-pointer flex items-start gap-3.5 ${
                      isActive
                        ? 'bg-[#49111C] text-[#F2F4F3]'
                        : 'hover:bg-[#181412] text-[#A9927D]'
                    }`}
                  >
                    <span
                      className={`font-mono-tabular text-xs pt-0.5 ${
                        isActive ? 'text-[#A9927D]' : 'text-[#D96B7D]'
                      }`}
                    >
                      {mod.index}
                    </span>
                    <div className="flex-1 min-w-0 space-y-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-display text-sm sm:text-base font-semibold">
                          {mod.title}
                        </span>
                        <Icon
                          className={`w-4 h-4 shrink-0 ${
                            isActive ? 'text-[#F2F4F3]' : 'text-[#8A7A68]'
                          }`}
                        />
                      </div>
                      <p className="font-mono-tabular text-xs text-[#A9927D]/80 truncate">
                        {mod.inputFormat}
                      </p>
                    </div>
                  </button>
                );
              })}
            </div>

            <div className="lg:col-span-7 rounded-lg border border-[#5E503F]/60 bg-[#0A0908] p-6 sm:p-8 flex flex-col justify-between gap-6">
              <AnimatePresence mode="wait">
                <motion.div
                  key={activeModality.id}
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -6 }}
                  transition={{ duration: 0.18 }}
                  className="space-y-5"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#5E503F]/45 pb-4">
                    <span className="font-mono-tabular text-xs uppercase tracking-[0.12em] text-[#D96B7D]">
                      Channel {activeModality.index} · {activeModality.shortLabel}
                    </span>
                    <span className="font-mono-tabular text-xs text-[#8A7A68]">
                      Server-Side Gemini Pipeline
                    </span>
                  </div>

                  <h3 className="font-display text-xl sm:text-2xl font-bold text-[#F2F4F3]">
                    {activeModality.title}
                  </h3>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-5 pt-1">
                    <div className="space-y-1.5">
                      <div className="font-mono-tabular text-[11px] uppercase tracking-wider text-[#F2F4F3]">
                        Processing Mechanism
                      </div>
                      <p className="text-sm text-[#A9927D] leading-relaxed">
                        {activeModality.howProcessed}
                      </p>
                    </div>
                    <div className="space-y-1.5">
                      <div className="font-mono-tabular text-[11px] uppercase tracking-wider text-[#D96B7D]">
                        Evidence &amp; Safety Guardrail
                      </div>
                      <p className="text-sm text-[#A9927D] leading-relaxed">
                        {activeModality.guardrail}
                      </p>
                    </div>
                  </div>

                  <div className="border-t border-[#5E503F]/45 pt-4 space-y-2.5">
                    <div className="font-mono-tabular text-[11px] uppercase tracking-wider text-[#8A7A68]">
                      Structured Diagnostic Output Schema
                    </div>
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs font-mono-tabular">
                      <div className="rounded border border-[#5E503F]/60 bg-[#12100E] px-3 py-2 text-[#F2F4F3]">
                        1. Evidence
                      </div>
                      <div className="rounded border border-[#5E503F]/60 bg-[#12100E] px-3 py-2 text-[#F2F4F3]">
                        2. Causes
                      </div>
                      <div className="rounded border border-[#5E503F]/60 bg-[#12100E] px-3 py-2 text-[#F2F4F3]">
                        3. Missing Data
                      </div>
                      <div className="rounded border border-[#7A2334] bg-[#49111C]/45 px-3 py-2 text-[#F2F4F3]">
                        4. Safe Escalation
                      </div>
                    </div>
                  </div>
                </motion.div>
              </AnimatePresence>

              <div className="flex flex-wrap items-center justify-between gap-4 border-t border-[#5E503F]/45 pt-5">
                <span className="text-xs text-[#A9927D]">
                  Upload photos, record audio, or paste error logs inside Fault Intelligence.
                </span>
                <button
                  type="button"
                  onClick={() => onNavigate('multimodal')}
                  className="inline-flex items-center gap-2 px-5 py-3 rounded ff-btn-primary text-xs font-semibold tracking-wide cursor-pointer"
                >
                  <span>Open Multimodal Fault Intel</span>
                  <ArrowUpRight className="w-4 h-4" />
                </button>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* SECTION 8 — PLATFORM CAPABILITIES & INTEGRATED MODULES */}
      <section
        id="platform"
        className="py-16 sm:py-24 bg-[#0A0908] border-b border-[#5E503F]/45"
      >
        <div className="max-w-[1400px] mx-auto px-5 sm:px-8 lg:px-10 space-y-12">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-end">
            <div className="lg:col-span-8 space-y-4">
              <div className="flex items-center gap-3 font-mono-tabular text-xs tracking-[0.16em] uppercase text-[#A9927D]">
                <span>07</span>
                <span className="w-6 h-px bg-[#5E503F]" />
                <span>Integrated Platform Modules</span>
              </div>

              <ScrollDepthHeadline
                lines={['SIX INTEGRATED MODULES.', 'ONE OPERATIONAL ENGINE.']}
                variant="editorial-reveal"
                taupeWords={['SIX']}
                burgundyWords={['ONE']}
                className="text-[clamp(1.75rem,3.8vw,3.15rem)]"
              />
            </div>

            <div className="lg:col-span-4">
              <p className="text-sm text-[#A9927D] leading-relaxed">
                Every workspace connects directly to the live telemetry loop, grounded RAG engine,
                and Firebase Firestore persistence layer.
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            <article className="lg:col-span-7 rounded-lg border border-[#5E503F]/60 bg-[#12100E] p-6 sm:p-8 flex flex-col justify-between gap-6">
              <div className="space-y-3">
                <div className="flex items-center justify-between font-mono-tabular text-xs">
                  <span className="text-[#D96B7D]">MODULE 01</span>
                  <span className="text-[#8A7A68]">FLEET OVERVIEW</span>
                </div>
                <h3 className="font-display text-2xl font-bold text-[#F2F4F3]">
                  Smart Command Center
                </h3>
                <p className="text-sm text-[#A9927D] max-w-xl leading-relaxed">
                  Unified Solar PV and LFP BMS site posture with live simulated KPIs, deterministic
                  scenario triggers, active anomaly triage, and Manager / Technician views.
                </p>
              </div>

              <div className="grid grid-cols-3 gap-4 border-y border-[#5E503F]/45 py-4 font-mono-tabular">
                <div>
                  <div className="text-[11px] text-[#8A7A68] uppercase">BMS Peak</div>
                  <div className="text-lg sm:text-xl font-bold text-[#F2F4F3] mt-1">
                    {bms ? `${bms.latest.tempC.toFixed(1)} °C` : '—'}
                  </div>
                </div>
                <div>
                  <div className="text-[11px] text-[#8A7A68] uppercase">Inverter</div>
                  <div className="text-lg sm:text-xl font-bold text-[#A9927D] mt-1">
                    {inv ? `${inv.latest.powerKw.toFixed(1)} kW` : '—'}
                  </div>
                </div>
                <div>
                  <div className="text-[11px] text-[#8A7A68] uppercase">Alerts</div>
                  <div
                    className={`text-lg sm:text-xl font-bold mt-1 ${
                      activeAnomalyCount > 0 ? 'text-[#E07A86]' : 'text-[#6B9E78]'
                    }`}
                  >
                    {activeAnomalyCount}
                  </div>
                </div>
              </div>

              <div>
                <button
                  type="button"
                  onClick={() => onNavigate('command')}
                  className="inline-flex items-center gap-2 px-5 py-2.5 rounded ff-btn-primary text-xs font-semibold tracking-wide cursor-pointer"
                >
                  <span>Enter Command Center</span>
                  <ArrowUpRight className="w-4 h-4" />
                </button>
              </div>
            </article>

            <article className="lg:col-span-5 rounded-lg border border-[#7A2334] bg-[#49111C]/20 p-6 sm:p-8 flex flex-col justify-between gap-6">
              <div className="space-y-3">
                <div className="flex items-center justify-between font-mono-tabular text-xs">
                  <span className="text-[#F2F4F3]">MODULE 02</span>
                  <span className="text-[#A9927D]">HUMAN-IN-THE-LOOP</span>
                </div>
                <h3 className="font-display text-2xl font-bold text-[#F2F4F3]">
                  Autonomous AI Maintenance Agent
                </h3>
                <p className="text-sm text-[#A9927D] leading-relaxed">
                  Live Gemini tool-calling copilot executing telemetry inspection, rule checks, RAG
                  lookup, and history review before proposing human-approved work orders.
                </p>
              </div>

              <div className="space-y-1.5 font-mono-tabular text-xs border-y border-[#5E503F]/45 py-3.5 text-[#A9927D]">
                <div className="flex justify-between">
                  <span className="text-[#F2F4F3]">01. get_equipment_telemetry</span>
                  <span className="text-[#8A7A68]">Monitoring</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-[#F2F4F3]">02. check_anomaly_rules</span>
                  <span className="text-[#8A7A68]">Fault Rules</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-[#F2F4F3]">03. search_knowledge_base</span>
                  <span className="text-[#8A7A68]">RAG Docs</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-[#D96B7D]">04. propose_work_order</span>
                  <span className="text-[#8A7A68]">Approval</span>
                </div>
              </div>

              <div>
                <button
                  type="button"
                  onClick={() => onNavigate('agent')}
                  className="inline-flex items-center gap-2 text-xs font-semibold tracking-wide text-[#F2F4F3] hover:text-[#A9927D] transition-colors cursor-pointer"
                >
                  <span>Open AI Maintenance Agent</span>
                  <ArrowUpRight className="w-4 h-4" />
                </button>
              </div>
            </article>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            <article className="lg:col-span-5 rounded-lg border border-[#5E503F]/60 bg-[#12100E] p-6 sm:p-8 flex flex-col justify-between gap-5">
              <div className="space-y-3">
                <div className="font-mono-tabular text-xs text-[#D96B7D]">MODULE 03</div>
                <h3 className="font-display text-xl sm:text-2xl font-bold text-[#F2F4F3]">
                  Technical Knowledge Engine (RAG)
                </h3>
                <p className="text-sm text-[#A9927D] leading-relaxed">
                  Query pre-loaded solar, BMS, and safety documentation or upload custom PDFs and
                  manuals for grounded semantic retrieval with strict document citations.
                </p>
              </div>

              <div className="rounded border border-[#5E503F]/50 bg-[#0A0908] p-3.5 font-mono-tabular text-[11px] space-y-1.5">
                <div className="text-[#A9927D]">Citation Format: Page &amp; Section Verified</div>
                <div className="text-[#F2F4F3]">Abstains cleanly when manual lacks evidence</div>
              </div>

              <div>
                <button
                  type="button"
                  onClick={() => onNavigate('knowledge')}
                  className="inline-flex items-center gap-2 text-xs font-semibold tracking-wide text-[#F2F4F3] hover:text-[#A9927D] transition-colors cursor-pointer"
                >
                  <span>Open Knowledge Engine</span>
                  <ArrowUpRight className="w-4 h-4" />
                </button>
              </div>
            </article>

            <article className="lg:col-span-7 rounded-lg border border-[#5E503F]/60 bg-[#12100E] p-6 sm:p-8 flex flex-col justify-between gap-6">
              <div className="grid grid-cols-1 sm:grid-cols-12 gap-5 items-start">
                <div className="sm:col-span-7 space-y-2.5">
                  <div className="font-mono-tabular text-xs text-[#A9927D]">MODULE 04</div>
                  <h3 className="font-display text-xl sm:text-2xl font-bold text-[#F2F4F3]">
                    Monitoring, Predictive Health &amp; 3D Twin
                  </h3>
                  <p className="text-sm text-[#A9927D] leading-relaxed">
                    Full 3D component digital twin synchronized with 1Hz telemetry, transparent linear
                    thermal slopes, manual snapshot entry, and an ESP32 JSON payload tester.
                  </p>
                </div>

                <div className="sm:col-span-5 rounded border border-[#5E503F]/60 bg-[#0A0908] p-4 space-y-2 font-mono-tabular text-xs">
                  <div className="flex justify-between">
                    <span className="text-[#8A7A68]">BESS-01 ΔV</span>
                    <span className="text-[#F2F4F3]">{bms ? `${bms.latest.cellDeltaMv} mV` : '—'}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-[#8A7A68]">INV-04 IGBT</span>
                    <span className="text-[#F2F4F3]">{inv ? `${inv.latest.tempC.toFixed(1)} °C` : '—'}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-[#8A7A68]">PV-02 Output</span>
                    <span className="text-[#A9927D]">{pv ? `${pv.latest.powerKw.toFixed(1)} kW` : '—'}</span>
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-4 border-t border-[#5E503F]/45 pt-4">
                <button
                  type="button"
                  onClick={() => onInspectAsset3D('bess-01')}
                  className="inline-flex items-center gap-2 px-5 py-2.5 rounded ff-btn-primary text-xs font-semibold tracking-wide cursor-pointer"
                >
                  <span>Open 3D Twin &amp; Telemetry</span>
                  <ArrowUpRight className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => onNavigate('analytics')}
                  className="text-xs font-mono-tabular text-[#A9927D] hover:text-[#F2F4F3] transition-colors cursor-pointer"
                >
                  View Predictive Health →
                </button>
              </div>
            </article>
          </div>
        </div>
      </section>

      {/* SECTION 9 & 10 — GOVERNANCE + EXECUTIVE REPORTS SNAPSHOT PREVIEW */}
      <section
        id="reports-preview"
        className="py-16 sm:py-24 bg-[#12100E] border-b border-[#5E503F]/45"
      >
        <div className="max-w-[1400px] mx-auto px-5 sm:px-8 lg:px-10">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <article className="rounded-lg border border-[#5E503F]/60 bg-[#0A0908] p-6 sm:p-8 flex flex-col justify-between gap-6">
              <div className="space-y-3">
                <div className="flex items-center justify-between font-mono-tabular text-xs">
                  <span className="text-[#D96B7D]">WORK ORDER GOVERNANCE</span>
                  <span className="text-[#A9927D]">
                    {openWorkOrderCount} OPEN CASE{openWorkOrderCount === 1 ? '' : 'S'}
                  </span>
                </div>
                <h3 className="font-display text-xl sm:text-2xl font-bold text-[#F2F4F3]">
                  Human-Approved Maintenance Workflows
                </h3>
                <p className="text-sm text-[#A9927D] leading-relaxed">
                  Recommendations produced by the Maintenance Agent wait for explicit Manager or
                  Technician review before generating operational work orders and checklist logs.
                </p>
              </div>

              <div className="space-y-2 border-y border-[#5E503F]/45 py-4 text-xs text-[#A9927D]">
                <div className="flex items-center gap-2 text-[#F2F4F3]">
                  <CheckCircle2 className="w-3.5 h-3.5 text-[#6B9E78]" />
                  <span>Approval queue &amp; audit trail preserved in Firestore</span>
                </div>
                <div className="flex items-center gap-2 text-[#F2F4F3]">
                  <ClipboardCheck className="w-3.5 h-3.5 text-[#A9927D]" />
                  <span>Completed orders auto-append to equipment Maintenance History</span>
                </div>
              </div>

              <div>
                <button
                  type="button"
                  onClick={() => onNavigate('work_orders')}
                  className="inline-flex items-center gap-2 text-xs font-semibold tracking-wide text-[#F2F4F3] hover:text-[#A9927D] transition-colors cursor-pointer"
                >
                  <span>Open Work Orders Board</span>
                  <ArrowUpRight className="w-4 h-4" />
                </button>
              </div>
            </article>

            <article className="rounded-lg border border-[#5E503F]/60 bg-[#0A0908] p-6 sm:p-8 flex flex-col justify-between gap-6">
              <div className="space-y-3">
                <div className="flex items-center justify-between font-mono-tabular text-xs">
                  <span className="text-[#A9927D]">EXECUTIVE INTELLIGENCE</span>
                  <span className="text-[#6B9E78]">PDF &amp; JSON EXPORT</span>
                </div>
                <h3 className="font-display text-xl sm:text-2xl font-bold text-[#F2F4F3]">
                  Automated Maintenance Reports
                </h3>
                <p className="text-sm text-[#A9927D] leading-relaxed">
                  Generate evidence-backed equipment health, fault investigation, and periodic
                  operational PDF reports with SHA-256 checksums and full provenance metadata.
                </p>
              </div>

              <div className="space-y-2 border-y border-[#5E503F]/45 py-4 text-xs text-[#A9927D]">
                <div className="flex items-center gap-2 text-[#F2F4F3]">
                  <FileText className="w-3.5 h-3.5 text-[#D96B7D]" />
                  <span>7 standardized engineering report templates via PDFKit</span>
                </div>
                <div className="flex items-center gap-2 text-[#F2F4F3]">
                  <CheckCircle2 className="w-3.5 h-3.5 text-[#6B9E78]" />
                  <span>Transparently stamps simulated vs. hardware/manual sources</span>
                </div>
              </div>

              <div>
                <button
                  type="button"
                  onClick={() => onNavigate('reports')}
                  className="inline-flex items-center gap-2 text-xs font-semibold tracking-wide text-[#F2F4F3] hover:text-[#A9927D] transition-colors cursor-pointer"
                >
                  <span>Open Reports Centre</span>
                  <ArrowUpRight className="w-4 h-4" />
                </button>
              </div>
            </article>
          </div>
        </div>
      </section>

      {/* SECTION 11 — FINAL CALL TO ACTION */}
      <section className="py-20 sm:py-28 bg-[#0A0908] ff-grid-surface border-b border-[#5E503F]/45">
        <div className="max-w-3xl mx-auto px-5 sm:px-8 text-center space-y-6">
          <p className="font-mono-tabular text-xs tracking-[0.18em] uppercase text-[#A9927D]">
            FieldFix AI · Solar PV &amp; LFP BMS Operations
          </p>

          <ScrollDepthHeadline
            lines={['THE FUTURE OF', 'FIELD INTELLIGENCE.']}
            variant="emerge"
            align="center"
            taupeWords={['FUTURE']}
            burgundyWords={['INTELLIGENCE.']}
            className="text-[clamp(2.25rem,5.5vw,4.5rem)]"
          />

          <p className="text-sm sm:text-lg text-[#A9927D] max-w-xl mx-auto leading-relaxed">
            Move from reactive fault response to intelligent, evidence-grounded maintenance.
          </p>

          <div className="pt-2 flex flex-wrap items-center justify-center gap-3.5">
            <button
              type="button"
              onClick={() => onNavigate('command')}
              className="inline-flex items-center gap-2.5 px-7 py-3.5 rounded ff-btn-primary text-xs font-semibold tracking-wide cursor-pointer min-h-[44px]"
            >
              <span>Explore the Platform</span>
              <ArrowUpRight className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => onInspectAsset3D('bess-01')}
              className="inline-flex items-center gap-2.5 px-6 py-3.5 rounded ff-btn-secondary text-xs font-semibold tracking-wide cursor-pointer min-h-[44px]"
            >
              <span>Inspect 3D Twin</span>
            </button>
          </div>
        </div>
      </section>

      {/* SECTION 12 — QUIET EDITORIAL FOOTER */}
      <footer className="bg-[#0A0908] py-10 px-5 sm:px-8 lg:px-10">
        <div className="max-w-[1400px] mx-auto flex flex-col md:flex-row items-start md:items-center justify-between gap-6">
          <div className="space-y-1">
            <div className="font-display text-sm font-bold tracking-[0.14em] text-[#F2F4F3]">
              FIELDFIX AI
            </div>
            <p className="text-xs text-[#8A7A68]">
              Smarter Monitoring. Intelligent Maintenance. Better Reliability.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-5 text-xs text-[#A9927D]">
            <button
              type="button"
              onClick={() => onNavigate('command')}
              className="hover:text-[#F2F4F3] transition-colors cursor-pointer"
            >
              Command Center
            </button>
            <button
              type="button"
              onClick={() => onNavigate('agent')}
              className="hover:text-[#F2F4F3] transition-colors cursor-pointer"
            >
              AI Agents
            </button>
            <button
              type="button"
              onClick={() => onNavigate('monitoring')}
              className="hover:text-[#F2F4F3] transition-colors cursor-pointer"
            >
              3D Digital Twin
            </button>
            <button
              type="button"
              onClick={() => onNavigate('knowledge')}
              className="hover:text-[#F2F4F3] transition-colors cursor-pointer"
            >
              Knowledge Engine
            </button>
            <button
              type="button"
              onClick={() => onNavigate('reports')}
              className="hover:text-[#F2F4F3] transition-colors cursor-pointer"
            >
              Reports
            </button>
          </div>

          <div className="font-mono-tabular text-[11px] text-[#8A7A68]">
            Simulated telemetry &amp; reference documentation clearly tagged
          </div>
        </div>
      </footer>
    </>
  );
};
