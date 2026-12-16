import React from 'react';
import { ArrowUpRight, Cpu } from 'lucide-react';
import { DigitalTwinViewport3D } from '../three/DigitalTwinViewport3D';
import { ScrollDepthHeadline } from '../motion/ScrollDepthHeadline';
import {
  EquipmentAsset,
  SimulationScenarioId,
} from '../../types/fieldfix';
import { SIMULATION_SCENARIOS } from '../../lib/telemetryEngine';

interface DigitalTwinShowcaseSectionProps {
  assets: EquipmentAsset[];
  selectedAssetId: string;
  selectedComponentId: string;
  activeScenario: SimulationScenarioId;
  onSelectAsset: (assetId: string) => void;
  onSelectComponent: (componentId: string) => void;
  onSelectScenario: (scenarioId: SimulationScenarioId) => void;
  onOpenMonitoringModule: (assetId: string) => void;
  onInvestigateWithAgent: (assetId: string, componentId: string) => void;
}

const FEATURED_SCENARIOS: SimulationScenarioId[] = [
  'nominal',
  'bms_thermal',
  'bms_imbalance',
  'inverter_overheat',
];

export const DigitalTwinShowcaseSection: React.FC<DigitalTwinShowcaseSectionProps> = ({
  assets,
  selectedAssetId,
  selectedComponentId,
  activeScenario,
  onSelectAsset,
  onSelectComponent,
  onSelectScenario,
  onOpenMonitoringModule,
  onInvestigateWithAgent,
}) => {
  const activeAsset = assets.find((a) => a.id === selectedAssetId) || assets[0];
  const selectedComp =
    activeAsset.components.find((c) => c.id === selectedComponentId) ||
    activeAsset.components[0];

  const bmsAsset = assets.find((a) => a.id === 'bess-01');
  const invAsset = assets.find((a) => a.id === 'inv-04');
  const pvAsset = assets.find((a) => a.id === 'pv-02');

  return (
    <section
      id="digital-twin"
      className="py-16 sm:py-24 bg-[#0A0908] border-b border-[#5E503F]/45"
    >
      <div className="max-w-[1400px] mx-auto px-5 sm:px-8 lg:px-10 space-y-10">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-end">
          <div className="lg:col-span-8 space-y-4">
            <div className="flex items-center gap-3 font-mono-tabular text-xs tracking-[0.16em] uppercase text-[#A9927D]">
              <span>05</span>
              <span className="w-6 h-px bg-[#5E503F]" />
              <span>Interactive 3D Digital Twin</span>
            </div>

            <ScrollDepthHeadline
              lines={['YOUR EQUIPMENT.', 'EVERY COMPONENT.', 'ONE DIGITAL VIEW.']}
              variant="emerge"
              taupeWords={['EVERY', 'DIGITAL']}
              burgundyWords={['ONE']}
              className="text-[clamp(1.75rem,4vw,3.25rem)]"
            />
          </div>

          <div className="lg:col-span-4 space-y-2">
            <p className="text-sm text-[#A9927D] leading-relaxed">
              Connected directly to FieldFix AI live simulated telemetry. Switch between the LFP
              Battery Storage Cabinet, String Inverter, and Solar PV Array, and inspect individual
              subsystems.
            </p>
            <div className="font-mono-tabular text-[11px] text-[#8A7A68]">
              Source: Simulated Telemetry · Interactive WebGL Viewport
            </div>
          </div>
        </div>

        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-y border-[#5E503F]/45 py-4">
          <div className="flex flex-wrap items-center gap-2">
            {bmsAsset && (
              <button
                type="button"
                onClick={() => onSelectAsset(bmsAsset.id)}
                className={`px-3.5 py-2 rounded text-xs font-semibold transition-colors cursor-pointer min-h-[42px] ${
                  activeAsset.id === bmsAsset.id
                    ? 'bg-[#49111C] text-[#F2F4F3] border border-[#A9927D]'
                    : 'border border-[#5E503F]/60 bg-[#12100E] text-[#A9927D] hover:border-[#A9927D] hover:text-[#F2F4F3]'
                }`}
              >
                BMS Cabinet ({bmsAsset.assetCode})
              </button>
            )}
            {invAsset && (
              <button
                type="button"
                onClick={() => onSelectAsset(invAsset.id)}
                className={`px-3.5 py-2 rounded text-xs font-semibold transition-colors cursor-pointer min-h-[42px] ${
                  activeAsset.id === invAsset.id
                    ? 'bg-[#49111C] text-[#F2F4F3] border border-[#A9927D]'
                    : 'border border-[#5E503F]/60 bg-[#12100E] text-[#A9927D] hover:border-[#A9927D] hover:text-[#F2F4F3]'
                }`}
              >
                Inverter ({invAsset.assetCode})
              </button>
            )}
            {pvAsset && (
              <button
                type="button"
                onClick={() => onSelectAsset(pvAsset.id)}
                className={`px-3.5 py-2 rounded text-xs font-semibold transition-colors cursor-pointer min-h-[42px] ${
                  activeAsset.id === pvAsset.id
                    ? 'bg-[#49111C] text-[#F2F4F3] border border-[#A9927D]'
                    : 'border border-[#5E503F]/60 bg-[#12100E] text-[#A9927D] hover:border-[#A9927D] hover:text-[#F2F4F3]'
                }`}
              >
                Solar PV ({pvAsset.assetCode})
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <span className="font-mono-tabular text-[11px] uppercase tracking-wider text-[#8A7A68] mr-1">
              Test State:
            </span>
            {FEATURED_SCENARIOS.map((scenId) => {
              const s = SIMULATION_SCENARIOS.find((x) => x.id === scenId);
              if (!s) return null;
              const isSelected = activeScenario === scenId;
              return (
                <button
                  key={scenId}
                  type="button"
                  onClick={() => onSelectScenario(scenId)}
                  className={`px-3 py-1.5 rounded text-xs font-mono-tabular transition-colors cursor-pointer ${
                    isSelected
                      ? scenId === 'nominal'
                        ? 'bg-[#6B9E78]/15 text-[#6B9E78] border border-[#6B9E78]/60'
                        : 'bg-[#49111C] text-[#F2F4F3] border border-[#C84B59]'
                      : 'border border-[#5E503F]/55 text-[#A9927D] hover:text-[#F2F4F3] hover:border-[#A9927D]'
                  }`}
                >
                  {s.shortLabel}
                </button>
              );
            })}
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
          <div className="lg:col-span-8">
            <DigitalTwinViewport3D
              asset={activeAsset}
              selectedComponentId={selectedComp?.id || ''}
              onSelectComponent={onSelectComponent}
              onSwitchTwinAsset={onSelectAsset}
            />
          </div>

          <div className="lg:col-span-4 rounded-lg border border-[#5E503F]/60 bg-[#12100E] p-5 sm:p-6 flex flex-col justify-between gap-5">
            <div className="space-y-5">
              <div className="border-b border-[#5E503F]/45 pb-4 space-y-1">
                <div className="flex items-center justify-between text-xs font-mono-tabular">
                  <span className="text-[#A9927D]">{activeAsset.assetCode}</span>
                  <span
                    className={
                      activeAsset.healthStatus === 'critical'
                        ? 'text-[#E07A86] font-semibold'
                        : activeAsset.healthStatus === 'warning'
                          ? 'text-[#C68B45] font-semibold'
                          : 'text-[#6B9E78] font-semibold'
                    }
                  >
                    {activeAsset.healthStatus.toUpperCase()}
                  </span>
                </div>
                <h3 className="font-display text-lg font-bold text-[#F2F4F3]">
                  {activeAsset.name}
                </h3>
                <p className="text-xs text-[#8A7A68] font-mono-tabular">
                  {activeAsset.capacityLabel} · {activeAsset.provenance.toUpperCase()}
                </p>
              </div>

              {selectedComp && (
                <div className="space-y-3">
                  <div>
                    <div className="font-mono-tabular text-[11px] uppercase tracking-wider text-[#8A7A68]">
                      Selected Component
                    </div>
                    <div className="font-display text-base font-semibold text-[#F2F4F3] mt-0.5">
                      {selectedComp.name}
                    </div>
                    <div className="font-mono-tabular text-xs text-[#A9927D]">
                      {selectedComp.code} · {selectedComp.subsystem}
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <div className="rounded border border-[#5E503F]/55 bg-[#0A0908] p-3">
                      <div className="font-mono-tabular text-[10px] uppercase text-[#8A7A68]">
                        Live Reading
                      </div>
                      <div className="font-mono-tabular text-xs sm:text-sm font-semibold text-[#F2F4F3] mt-1">
                        {selectedComp.currentReadingLabel}
                      </div>
                    </div>
                    <div className="rounded border border-[#5E503F]/55 bg-[#0A0908] p-3">
                      <div className="font-mono-tabular text-[10px] uppercase text-[#8A7A68]">
                        Condition
                      </div>
                      <div
                        className={`font-mono-tabular text-xs sm:text-sm font-semibold mt-1 uppercase ${
                          selectedComp.status === 'critical'
                            ? 'text-[#E07A86]'
                            : selectedComp.status === 'warning'
                              ? 'text-[#C68B45]'
                              : 'text-[#6B9E78]'
                        }`}
                      >
                        {selectedComp.status}
                      </div>
                    </div>
                  </div>

                  <div className="text-xs text-[#A9927D] border-t border-[#5E503F]/45 pt-3">
                    <span className="font-mono-tabular text-[#8A7A68] uppercase">
                      Nominal Band:{' '}
                    </span>
                    <span className="font-mono-tabular text-[#F2F4F3]">
                      {selectedComp.nominalRange}
                    </span>
                  </div>
                </div>
              )}

              <div className="space-y-2 border-t border-[#5E503F]/45 pt-4">
                <div className="font-mono-tabular text-[11px] uppercase tracking-wider text-[#8A7A68]">
                  Inspectable Sub-Components
                </div>
                <div className="space-y-1 max-h-40 overflow-y-auto pr-1">
                  {activeAsset.components.map((comp) => {
                    const isPicked = comp.id === selectedComp?.id;
                    return (
                      <button
                        key={comp.id}
                        type="button"
                        onClick={() => onSelectComponent(comp.id)}
                        className={`w-full flex items-center justify-between px-3 py-2 rounded text-xs text-left transition-colors cursor-pointer ${
                          isPicked
                            ? 'bg-[#49111C] text-[#F2F4F3] border border-[#A9927D]'
                            : 'text-[#A9927D] hover:bg-[#181412] border border-transparent'
                        }`}
                      >
                        <span className="truncate pr-2">{comp.name}</span>
                        <span
                          className={`font-mono-tabular shrink-0 ${
                            comp.status === 'critical'
                              ? 'text-[#E07A86] font-semibold'
                              : comp.status === 'warning'
                                ? 'text-[#C68B45]'
                                : 'text-[#6B9E78]'
                          }`}
                        >
                          {comp.status.toUpperCase()}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            <div className="space-y-2.5 pt-4 border-t border-[#5E503F]/45">
              {selectedComp && (
                <button
                  type="button"
                  onClick={() => onInvestigateWithAgent(activeAsset.id, selectedComp.id)}
                  className="w-full flex items-center justify-center gap-2 px-4 py-3 rounded ff-btn-primary text-xs font-semibold tracking-wide cursor-pointer"
                >
                  <Cpu className="w-4 h-4" />
                  <span>Investigate with AI Agent</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => onOpenMonitoringModule(activeAsset.id)}
                className="w-full flex items-center justify-center gap-2 px-4 py-3 rounded ff-btn-secondary text-xs font-semibold tracking-wide cursor-pointer"
              >
                <span>Open Full Monitoring &amp; Analytics</span>
                <ArrowUpRight className="w-3.5 h-3.5 text-[#A9927D]" />
              </button>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
};
