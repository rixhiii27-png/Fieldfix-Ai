import React from 'react';
import { ArrowUpRight, Box, Cpu } from 'lucide-react';
import { EnergySiteHero3D } from '../three/EnergySiteHero3D';
import { FiveAgentsTopologySection } from '../landing/FiveAgentsTopologySection';
import { DigitalTwinShowcaseSection } from '../landing/DigitalTwinShowcaseSection';
import { MultimodalAndModulesSection } from '../landing/MultimodalAndModulesSection';
import { PageHeader } from '../ui/PageHeader';
import {
  EquipmentAsset,
  ModuleId,
  SimulationScenarioId,
} from '../../types/fieldfix';

interface HeroOverviewViewProps {
  assets: EquipmentAsset[];
  activeAnomalyCount: number;
  openWorkOrderCount: number;
  selectedAssetId: string;
  selectedComponentId: string;
  activeScenario: SimulationScenarioId;
  onSelectAsset: (assetId: string) => void;
  onSelectComponent: (componentId: string) => void;
  onSelectScenario: (scenarioId: SimulationScenarioId) => void;
  onNavigate: (mod: ModuleId) => void;
  onInspectAsset3D: (assetId: string) => void;
  onInvestigateWithAgent: (assetId: string, componentId: string) => void;
  onBack?: () => void;
}

const SEVEN_STEPS = [
  {
    num: '01',
    title: 'Collect Equipment Data',
    detail: 'Solar PV strings, inverter thermal curves, LFP BMS cell metrics & field evidence.',
  },
  {
    num: '02',
    title: 'Process & Tag Provenance',
    detail: 'Validate schemas, units, and stamp simulated, manual, or hardware provenance.',
  },
  {
    num: '03',
    title: 'Analyse Conditions',
    detail: 'Evaluate thermal slopes, cell ΔV spreads, cooling RPM & generation balance.',
  },
  {
    num: '04',
    title: 'Identify Early Faults',
    detail: 'Surface deterministic anomaly rules before protective relays trip offline.',
  },
  {
    num: '05',
    title: 'Multimodal Diagnosis',
    detail: 'Correlate site photos, audio transcripts, error logs & semantic RAG manuals.',
  },
  {
    num: '06',
    title: 'Guide Field Personnel',
    detail: 'Deliver non-intrusive perimeter checks and high-voltage safety boundaries.',
  },
  {
    num: '07',
    title: 'Preventive Maintenance',
    detail: 'Draft human-approved work orders and export audit-ready compliance reports.',
  },
];

export const HeroOverviewView: React.FC<HeroOverviewViewProps> = ({
  assets,
  activeAnomalyCount,
  openWorkOrderCount,
  selectedAssetId,
  selectedComponentId,
  activeScenario,
  onSelectAsset,
  onSelectComponent,
  onSelectScenario,
  onNavigate,
  onInspectAsset3D,
  onInvestigateWithAgent,
  onBack,
}) => {
  const bms = assets.find((a) => a.id === 'bess-01');
  const inv = assets.find((a) => a.id === 'inv-04');

  return (
    <div className="space-y-6">
      <PageHeader
        onBack={onBack}
        eyebrow="3D Site Topology · Solar PV, String Inverter & LFP BESS"
        title="3D Site Explorer & Architecture"
        description="Inspect the live 3D energy park topology, test subsystem faults in real time, and trace the 5-agent workflow."
        actions={
          <button
            type="button"
            onClick={() => onNavigate('monitoring')}
            className="ff-btn-primary min-h-[42px] px-4 py-2 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Box className="w-3.5 h-3.5" />
            <span>Open 3D Twin Workspace</span>
          </button>
        }
      />

      {/* CLEAN NON-OVERLAPPING 3D SITE STAGE (Strictly separated grid columns — zero text behind WebGL) */}
      <section className="rounded-3xl overflow-hidden border border-[#5E503F]/55 bg-[#12100E] grid grid-cols-1 lg:grid-cols-12">
        <div className="lg:col-span-5 p-6 sm:p-7 flex flex-col justify-between gap-6 border-b lg:border-b-0 lg:border-r border-[#5E503F]/45 bg-[#12100E]">
          <div className="space-y-4">
            <span className="font-mono-tabular text-[11px] uppercase tracking-[0.16em] text-[#D96B7D]">
              Helios West Installation
            </span>
            <h2 className="font-display font-extrabold tracking-tight leading-[1.06] text-2xl sm:text-3xl text-[#F2F4F3]">
              Predict. Diagnose. <span className="text-[#A9927D]">Maintain.</span>
            </h2>
            <p className="text-xs sm:text-sm text-[#A9927D] leading-relaxed">
              Live 3D site synchronization links bifacial PV strings, power conversion skids, and
              LFP battery storage racks directly to telemetry rules and Gemini AI diagnostics.
            </p>

            <div className="flex flex-wrap items-center gap-2.5 pt-1">
              <button
                type="button"
                onClick={() => onNavigate('agent')}
                className="ff-btn-primary min-h-[42px] px-4 py-2 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Cpu className="w-3.5 h-3.5" />
                <span>Launch AI Copilot</span>
              </button>
              <button
                type="button"
                onClick={() => onNavigate('multimodal')}
                className="ff-btn-secondary min-h-[42px] px-4 py-2 text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
              >
                <span>Fault Scan</span>
                <ArrowUpRight className="w-3.5 h-3.5 text-[#A9927D]" />
              </button>
            </div>
          </div>

          <div className="pt-4 border-t border-[#5E503F]/45 grid grid-cols-3 gap-3 font-mono-tabular text-xs">
            <div>
              <span className="block text-[10px] uppercase text-[#8A7A68]">BESS-01</span>
              <span className="text-[#F2F4F3] font-semibold">
                {bms ? `${bms.latest.tempC.toFixed(1)} °C` : '—'}
              </span>
            </div>
            <div>
              <span className="block text-[10px] uppercase text-[#8A7A68]">INV-04</span>
              <span className="text-[#A9927D] font-semibold">
                {inv ? `${inv.latest.powerKw.toFixed(1)} kW` : '—'}
              </span>
            </div>
            <div>
              <span className="block text-[10px] uppercase text-[#8A7A68]">Status</span>
              <span className={activeAnomalyCount > 0 ? 'text-[#E07A86] font-semibold' : 'text-[#6B9E78] font-semibold'}>
                {activeAnomalyCount > 0 ? `${activeAnomalyCount} Alert` : 'Nominal'}
              </span>
            </div>
          </div>
        </div>

        {/* Dedicated Isolated WebGL Container — Zero Background Text Overlap */}
        <div className="lg:col-span-7 relative isolate h-[270px] sm:h-[340px] lg:h-[430px] bg-[#0A0908] ff-grid-subtle overflow-hidden">
          <div className="w-full h-full">
            <EnergySiteHero3D hasActiveAlert={activeAnomalyCount > 0} />
          </div>
          <div className="pointer-events-none absolute top-3.5 right-4 z-10 px-3 py-1.5 rounded-xl bg-[#12100E]/85 backdrop-blur-sm border border-[#5E503F]/55 font-mono-tabular text-[10px] text-[#A9927D]">
            PV ARRAY · INVERTER · LFP BESS
          </div>
          <div className="pointer-events-none absolute inset-x-0 bottom-0 h-10 bg-gradient-to-t from-[#0A0908] to-transparent" />
        </div>
      </section>

      {/* INTERACTIVE 3D DIGITAL TWIN INSPECTOR */}
      <div className="rounded-3xl overflow-hidden border border-[#5E503F]/50 bg-[#0A0908]">
        <DigitalTwinShowcaseSection
          assets={assets}
          selectedAssetId={selectedAssetId}
          selectedComponentId={selectedComponentId}
          activeScenario={activeScenario}
          onSelectAsset={onSelectAsset}
          onSelectComponent={onSelectComponent}
          onSelectScenario={onSelectScenario}
          onOpenMonitoringModule={onInspectAsset3D}
          onInvestigateWithAgent={onInvestigateWithAgent}
        />
      </div>

      {/* 7-STEP INTELLIGENT WORKFLOW COMPACT GRID */}
      <section className="rounded-3xl bg-[#12100E] border border-[#5E503F]/50 p-5 sm:p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[#5E503F]/45">
          <div>
            <p className="font-mono-tabular text-[10px] uppercase tracking-wider text-[#D96B7D]">
              End-to-End Methodology
            </p>
            <h3 className="font-display text-base sm:text-lg font-bold text-[#F2F4F3]">
              Seven-Step Maintenance Pipeline
            </h3>
          </div>
          <span className="font-mono-tabular text-xs text-[#8A7A68]">Detection → Resolution</span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          {SEVEN_STEPS.map((st) => (
            <div
              key={st.num}
              className="rounded-2xl bg-[#0A0908] border border-[#5E503F]/45 p-4 space-y-1.5"
            >
              <span className="font-mono-tabular text-[10px] font-semibold text-[#D96B7D]">
                STEP {st.num}
              </span>
              <h4 className="font-display text-sm font-semibold text-[#F2F4F3]">{st.title}</h4>
              <p className="text-xs text-[#A9927D] leading-relaxed">{st.detail}</p>
            </div>
          ))}
        </div>
      </section>

      {/* FIVE AGENTS TOPOLOGY & PLATFORM MODULES */}
      <div className="rounded-3xl overflow-hidden border border-[#5E503F]/50 bg-[#0A0908]">
        <FiveAgentsTopologySection onNavigate={onNavigate} />
      </div>

      <div className="rounded-3xl overflow-hidden border border-[#5E503F]/50 bg-[#0A0908]">
        <MultimodalAndModulesSection
          assets={assets}
          activeAnomalyCount={activeAnomalyCount}
          openWorkOrderCount={openWorkOrderCount}
          onNavigate={onNavigate}
          onInspectAsset3D={onInspectAsset3D}
        />
      </div>
    </div>
  );
};
