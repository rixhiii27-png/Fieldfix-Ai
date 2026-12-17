import React from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  BarChart3,
  BookOpen,
  Box,
  ChevronRight,
  ClipboardCheck,
  Cpu,
  FileSearch,
  FileText,
  RefreshCw,
  Server,
  Settings,
  Sparkles,
  Wrench,
} from 'lucide-react';
import {
  AnomalyRecord,
  EquipmentAsset,
  ModuleId,
  MultimodalDiagnosisResult,
  PredictiveInsightRecord,
  SavedEquipmentRecord,
  SimulationScenarioId,
  StoredFaultEventRecord,
  SystemOverviewResponse,
  UserPersona,
  WorkOrderRecord,
} from '../../types/fieldfix';
import { SIMULATION_SCENARIOS } from '../../lib/telemetryEngine';

interface CommandCenterViewProps {
  assets: EquipmentAsset[];
  anomalies: AnomalyRecord[];
  workOrders: WorkOrderRecord[];
  diagnoses: MultimodalDiagnosisResult[];
  persona: UserPersona;
  activeScenario: SimulationScenarioId;
  isAuthenticated: boolean;
  userDisplayName: string | null;
  savedEquipment: SavedEquipmentRecord[];
  savedFaultEvents: StoredFaultEventRecord[];
  systemOverview: SystemOverviewResponse | null;
  predictiveInsights: PredictiveInsightRecord[];
  cloudLoading: boolean;
  onSignIn: () => Promise<void>;
  onRefreshCloudData: () => Promise<void>;
  onSelectScenario: (id: SimulationScenarioId) => void;
  onNavigate: (mod: ModuleId) => void;
  onOpenAgentTab: (tab: 'copilot' | 'orchestrator' | 'triage') => void;
}

export const CommandCenterView: React.FC<CommandCenterViewProps> = ({
  assets,
  anomalies,
  workOrders,
  diagnoses,
  persona,
  activeScenario,
  isAuthenticated,
  userDisplayName,
  savedEquipment,
  savedFaultEvents,
  systemOverview,
  predictiveInsights,
  cloudLoading,
  onSignIn,
  onRefreshCloudData,
  onSelectScenario,
  onNavigate,
  onOpenAgentTab,
}) => {
  const bms = assets.find((a) => a.id === 'bess-01') || assets[0];
  const inv = assets.find((a) => a.id === 'inv-04');
  const pv = assets.find((a) => a.id === 'pv-02');

  const totalSolarKw = (inv?.latest.powerKw || 0) + (pv?.latest.powerKw || 0) * 0.5;
  const openOrders = workOrders.filter((w) => w.status !== 'completed');
  const activeAnoms = anomalies.filter((a) => a.status !== 'resolved');
  const openFaultEvents = savedFaultEvents.filter(
    (f) => f.status !== 'resolved' && f.eventStatus !== 'RESOLVED'
  );

  const registeredEquipmentCount = isAuthenticated
    ? systemOverview?.counts.equipmentTotal ?? savedEquipment.length
    : assets.length;
  const totalAlertCount = activeAnoms.length + openFaultEvents.length;
  const activeWoCount = isAuthenticated
    ? systemOverview?.counts.activeWorkOrdersCount ?? openOrders.length
    : openOrders.length;

  const firstName = userDisplayName?.trim().split(/\s+/)[0] || null;
  const greetingTitle = firstName
    ? `Welcome back, ${firstName}`
    : persona === 'manager'
      ? 'Fleet Operations Hub'
      : 'Field Technician Hub';

  const activeScenarioMeta = SIMULATION_SCENARIOS.find((s) => s.id === activeScenario);

  const primaryTiles: Array<{
    id: ModuleId;
    title: string;
    subtitle: string;
    meta: string;
    icon: React.ComponentType<{ className?: string }>;
    accent?: boolean;
    alertTone?: boolean;
  }> = [
    {
      id: 'multimodal',
      title: 'Fault Scan',
      subtitle: 'Photo, error log & audio triage',
      meta: `${diagnoses.length} saved scan${diagnoses.length === 1 ? '' : 's'}`,
      icon: FileSearch,
      accent: true,
      alertTone: totalAlertCount > 0,
    },
    {
      id: 'monitoring',
      title: '3D Digital Twin',
      subtitle: 'Interactive PV, inverter & BMS',
      meta: `${assets.length} live 3D assets`,
      icon: Box,
    },
    {
      id: 'agent',
      title: 'AI Agents',
      subtitle: '5-agent copilot & orchestrator',
      meta: systemOverview?.recentAgentRuns?.[0]?.outcomeCode
        ? systemOverview.recentAgentRuns[0].outcomeCode.replace(/_/g, ' ')
        : '5 roles ready',
      icon: Cpu,
    },
    {
      id: 'telemetry',
      title: 'Live Telemetry',
      subtitle: 'Charts, manual & ESP32 JSON',
      meta: activeScenarioMeta?.shortLabel || 'Nominal',
      icon: Activity,
    },
    {
      id: 'equipment',
      title: 'Equipment',
      subtitle: 'Registry & OEM spec limits',
      meta: `${registeredEquipmentCount} unit${registeredEquipmentCount === 1 ? '' : 's'}`,
      icon: Server,
    },
    {
      id: 'work_orders',
      title: 'Work Orders',
      subtitle: 'Checklists & dispatch board',
      meta: `${activeWoCount} open`,
      icon: ClipboardCheck,
    },
    {
      id: 'analytics',
      title: 'Analytics',
      subtitle: 'Predictive drift & health score',
      meta:
        predictiveInsights.length > 0
          ? `${predictiveInsights.length} insight${predictiveInsights.length === 1 ? '' : 's'}`
          : 'Trend scoring',
      icon: BarChart3,
    },
    {
      id: 'knowledge',
      title: 'Knowledge RAG',
      subtitle: 'OEM manuals & cited Q&A',
      meta: 'Grounded docs',
      icon: BookOpen,
    },
  ];

  return (
    <div className="max-w-5xl mx-auto space-y-5">
      {/* 1. TOP GREETING & LIVE FLEET GLANCE BANNER */}
      <section className="rounded-3xl bg-[#12100E] border border-[#5E503F]/50 p-5 sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1 min-w-0">
            <p className="font-mono-tabular text-[11px] uppercase tracking-[0.14em] text-[#D96B7D]">
              Helios West Solar &amp; BESS · {persona === 'manager' ? 'Manager View' : 'Technician View'}
            </p>
            <h2 className="font-display text-xl sm:text-2xl font-bold tracking-tight text-[#F2F4F3]">
              {greetingTitle}
            </h2>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <span
              className={`font-mono-tabular text-[11px] px-2.5 py-1 rounded-xl border ${
                totalAlertCount > 0
                  ? 'bg-[#49111C]/45 border-[#C84B59]/60 text-[#E07A86]'
                  : 'bg-[#6B9E78]/12 border-[#6B9E78]/45 text-[#6B9E78]'
              }`}
            >
              {totalAlertCount > 0 ? `${totalAlertCount} Alert${totalAlertCount > 1 ? 's' : ''}` : 'Fleet Nominal'}
            </span>

            {isAuthenticated ? (
              <button
                type="button"
                onClick={onRefreshCloudData}
                disabled={cloudLoading}
                aria-label="Sync cloud records"
                className="min-w-[36px] min-h-[36px] rounded-xl border border-[#5E503F]/55 bg-[#0A0908] text-[#A9927D] hover:text-[#F2F4F3] hover:border-[#A9927D] flex items-center justify-center cursor-pointer ff-press disabled:opacity-50"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${cloudLoading ? 'animate-spin' : ''}`} />
              </button>
            ) : (
              <button
                type="button"
                onClick={onSignIn}
                className="min-h-[36px] px-3 rounded-xl bg-[#49111C] border border-[#7A2334] text-xs font-medium text-[#F2F4F3] hover:bg-[#631826] cursor-pointer ff-press"
              >
                Sync Cloud
              </button>
            )}
          </div>
        </div>

        {/* Live Fleet Glance Strip */}
        <div className="mt-4 pt-4 border-t border-[#5E503F]/45 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 font-mono-tabular text-xs">
            <span className="text-[#F2F4F3]">
              <span className="text-[#8A7A68]">SOLAR </span>
              <strong>{totalSolarKw.toFixed(1)} kW</strong>
            </span>
            <span className="text-[#5E503F]">·</span>
            <span className="text-[#F2F4F3]">
              <span className="text-[#8A7A68]">BESS </span>
              <strong>{bms.latest.socPct.toFixed(1)}%</strong>
              <span className="text-[#A9927D]"> ({bms.latest.tempC.toFixed(1)} °C)</span>
            </span>
            <span className="text-[#5E503F] hidden sm:inline">·</span>
            <span className="text-[#A9927D] hidden sm:inline">
              {registeredEquipmentCount} Equipment · {activeWoCount} Open Orders
            </span>
          </div>

          <button
            type="button"
            onClick={() => onNavigate('monitoring')}
            className="text-xs font-medium text-[#D96B7D] hover:text-[#F2F4F3] inline-flex items-center gap-1 cursor-pointer"
          >
            <span>Open 3D Twin</span>
            <ChevronRight className="w-3.5 h-3.5" />
          </button>
        </div>
      </section>

      {/* 2. QUICK AI COPILOT & FAULT SCAN ACTION BAR */}
      <section className="rounded-3xl bg-gradient-to-r from-[#49111C]/35 via-[#181412] to-[#12100E] border border-[#7A2334]/75 p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-center gap-3.5 min-w-0">
          <div className="w-11 h-11 rounded-2xl bg-[#49111C] border border-[#7A2334] text-[#F2F4F3] flex items-center justify-center shrink-0">
            <Sparkles className="w-5 h-5 text-[#D96B7D]" />
          </div>
          <div className="min-w-0">
            <h3 className="font-display text-sm sm:text-base font-bold text-[#F2F4F3]">
              AI Maintenance Copilot
            </h3>
            <p className="text-xs text-[#A9927D] leading-snug">
              Investigate telemetry anomalies, inspect fault photos, or draft approved work orders.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => onNavigate('multimodal')}
            className="ff-btn-secondary min-h-[42px] px-3.5 py-2 text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
          >
            <FileSearch className="w-3.5 h-3.5 text-[#A9927D]" />
            <span>Fault Scan</span>
          </button>
          <button
            type="button"
            onClick={() => onOpenAgentTab('copilot')}
            className="ff-btn-primary min-h-[42px] px-4 py-2 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
          >
            <span>Open Copilot</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>
      </section>

      {/* ACTIVE ALERT TRIAGE BANNER (Only when real active alerts exist) */}
      {totalAlertCount > 0 && (
        <section className="rounded-2xl bg-[#49111C]/25 border border-[#C84B59]/55 px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
          <div className="flex items-center gap-2.5 min-w-0">
            <AlertTriangle className="w-4 h-4 text-[#E07A86] shrink-0" />
            <div className="min-w-0 text-xs">
              <span className="font-semibold text-[#F2F4F3]">
                {activeAnoms[0]?.ruleTriggered ||
                  openFaultEvents[0]?.faultCategory ||
                  `${totalAlertCount} active equipment alert(s)`}
              </span>
              <span className="text-[#A9927D] block sm:inline sm:ml-2">
                {activeAnoms[0]?.assetCode || openFaultEvents[0]?.equipmentName || 'Review recommended'}
              </span>
            </div>
          </div>
          <button
            type="button"
            onClick={() => onOpenAgentTab('triage')}
            className="min-h-[36px] px-3 py-1.5 rounded-xl bg-[#49111C] border border-[#C84B59]/60 text-xs font-medium text-[#F2F4F3] hover:bg-[#631826] inline-flex items-center justify-center gap-1.5 shrink-0 cursor-pointer ff-press"
          >
            <span>Triage Alerts</span>
            <ChevronRight className="w-3.5 h-3.5" />
          </button>
        </section>
      )}

      {/* 3. PRIMARY TOOLS — 1-TAP MODULE LAUNCHER GRID */}
      <section className="space-y-3">
        <div className="flex items-center justify-between px-0.5">
          <h3 className="font-display text-sm font-semibold text-[#F2F4F3]">
            Primary Workspace Modules
          </h3>
          <span className="font-mono-tabular text-[11px] text-[#8A7A68]">
            1-Tap Screen Access
          </span>
        </div>

        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
          {primaryTiles.map((tile) => {
            const Icon = tile.icon;
            return (
              <button
                key={tile.id}
                type="button"
                onClick={() => onNavigate(tile.id)}
                className="ff-app-tile p-4 min-h-[138px] flex flex-col justify-between text-left cursor-pointer group"
              >
                <div className="flex items-start justify-between gap-2">
                  <div
                    className={`w-11 h-11 rounded-2xl flex items-center justify-center border transition-colors ${
                      tile.accent
                        ? 'bg-[#49111C] border-[#7A2334] text-[#F2F4F3]'
                        : 'bg-[#181412] border-[#5E503F]/60 text-[#A9927D] group-hover:text-[#F2F4F3] group-hover:border-[#A9927D]'
                    }`}
                  >
                    <Icon className="w-5 h-5" />
                  </div>
                  <ChevronRight className="w-4 h-4 text-[#5E503F] group-hover:text-[#A9927D] transition-colors mt-1" />
                </div>

                <div className="space-y-1 pt-3">
                  <div className="font-display text-sm font-bold text-[#F2F4F3] leading-snug">
                    {tile.title}
                  </div>
                  <p className="text-[11px] text-[#8A7A68] leading-snug line-clamp-1">
                    {tile.subtitle}
                  </p>
                  <p
                    className={`font-mono-tabular text-[10px] pt-0.5 ${
                      tile.alertTone ? 'text-[#E07A86] font-semibold' : 'text-[#A9927D]'
                    }`}
                  >
                    {tile.meta}
                  </p>
                </div>
              </button>
            );
          })}
        </div>
      </section>

      {/* 4. FEATURED WORKFLOWS & SIMULATOR */}
      <section className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
        {/* 3D Site Showcase Featured Card */}
        <div className="rounded-3xl bg-[#12100E] border border-[#5E503F]/50 p-5 flex flex-col justify-between gap-4">
          <div className="flex items-start justify-between gap-3">
            <div className="space-y-1">
              <span className="font-mono-tabular text-[10px] uppercase tracking-wider text-[#D96B7D]">
                Interactive 3D Site Topology
              </span>
              <h3 className="font-display text-base font-bold text-[#F2F4F3]">
                3D Solar PV &amp; BESS Showcase
              </h3>
              <p className="text-xs text-[#A9927D] leading-relaxed">
                Explore the 3D installation model, subsystem topology, and 7-step diagnostic flow.
              </p>
            </div>
            <div className="w-10 h-10 rounded-2xl bg-[#181412] border border-[#5E503F]/60 flex items-center justify-center shrink-0">
              <Box className="w-4 h-4 text-[#A9927D]" />
            </div>
          </div>

          <div className="pt-3 border-t border-[#5E503F]/45 flex items-center justify-between gap-3">
            <span className="font-mono-tabular text-[11px] text-[#8A7A68]">
              BESS {bms.latest.tempC.toFixed(1)} °C · INV {inv ? `${inv.latest.powerKw.toFixed(1)} kW` : '—'}
            </span>
            <button
              type="button"
              onClick={() => onNavigate('hero')}
              className="ff-btn-secondary min-h-[38px] px-3.5 py-1.5 text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
            >
              <span>Open 3D Site</span>
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {/* Cloud Orchestrator & Fault Simulator Card */}
        <div className="rounded-3xl bg-[#12100E] border border-[#5E503F]/50 p-5 flex flex-col justify-between gap-4">
          <div className="space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="font-mono-tabular text-[10px] uppercase tracking-wider text-[#A9927D]">
                Deterministic Test Scenarios
              </span>
              <button
                type="button"
                onClick={() => onOpenAgentTab('orchestrator')}
                className="text-[11px] font-medium text-[#D96B7D] hover:text-[#F2F4F3] inline-flex items-center gap-1 cursor-pointer"
              >
                <span>5-Agent Pipeline</span>
                <ChevronRight className="w-3 h-3" />
              </button>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {SIMULATION_SCENARIOS.map((sc) => (
                <button
                  key={sc.id}
                  type="button"
                  onClick={() => onSelectScenario(sc.id)}
                  className={`min-h-[32px] px-2.5 py-1 rounded-xl border font-mono-tabular text-[11px] transition-colors cursor-pointer ff-press ${
                    activeScenario === sc.id
                      ? 'bg-[#49111C] border-[#7A2334] text-[#F2F4F3] font-semibold'
                      : 'bg-[#0A0908] border-[#5E503F]/50 text-[#A9927D] hover:text-[#F2F4F3] hover:border-[#A9927D]'
                  }`}
                >
                  {sc.shortLabel}
                </button>
              ))}
            </div>
          </div>

          <div className="pt-3 border-t border-[#5E503F]/45 flex items-center justify-between gap-2">
            <span className="text-[11px] text-[#8A7A68] truncate">
              {activeScenarioMeta?.description || 'Simulated equipment stream'}
            </span>
            <button
              type="button"
              onClick={() => onOpenAgentTab('triage')}
              className="ff-btn-secondary min-h-[38px] px-3 py-1.5 text-xs font-medium shrink-0 cursor-pointer"
            >
              Fault Triage
            </button>
          </div>
        </div>
      </section>

      {/* 5. MORE RESOURCES & COMPLIANCE STRIP */}
      <section className="space-y-2.5 pb-2">
        <h3 className="font-display text-xs font-semibold uppercase tracking-wider text-[#8A7A68] px-0.5">
          More Operations &amp; System
        </h3>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
          <button
            type="button"
            onClick={() => onNavigate('maintenance')}
            className="rounded-2xl bg-[#12100E] border border-[#5E503F]/45 hover:border-[#A9927D] p-3.5 flex items-center justify-between gap-3 text-left transition-colors cursor-pointer ff-press"
          >
            <span className="flex items-center gap-2.5 min-w-0">
              <span className="w-9 h-9 rounded-xl bg-[#181412] border border-[#5E503F]/55 flex items-center justify-center shrink-0">
                <Wrench className="w-4 h-4 text-[#A9927D]" />
              </span>
              <span className="min-w-0">
                <span className="block text-xs font-semibold text-[#F2F4F3] truncate">
                  Maintenance Plan
                </span>
                <span className="block text-[11px] text-[#8A7A68] truncate">
                  Recommendations &amp; history
                </span>
              </span>
            </span>
            <ChevronRight className="w-4 h-4 text-[#5E503F] shrink-0" />
          </button>

          <button
            type="button"
            onClick={() => onNavigate('reports')}
            className="rounded-2xl bg-[#12100E] border border-[#5E503F]/45 hover:border-[#A9927D] p-3.5 flex items-center justify-between gap-3 text-left transition-colors cursor-pointer ff-press"
          >
            <span className="flex items-center gap-2.5 min-w-0">
              <span className="w-9 h-9 rounded-xl bg-[#181412] border border-[#5E503F]/55 flex items-center justify-center shrink-0">
                <FileText className="w-4 h-4 text-[#A9927D]" />
              </span>
              <span className="min-w-0">
                <span className="block text-xs font-semibold text-[#F2F4F3] truncate">
                  Reports &amp; PDF Export
                </span>
                <span className="block text-[11px] text-[#8A7A68] truncate">
                  Incident &amp; compliance logs
                </span>
              </span>
            </span>
            <ChevronRight className="w-4 h-4 text-[#5E503F] shrink-0" />
          </button>

          <button
            type="button"
            onClick={() => onNavigate('settings')}
            className="rounded-2xl bg-[#12100E] border border-[#5E503F]/45 hover:border-[#A9927D] p-3.5 flex items-center justify-between gap-3 text-left transition-colors cursor-pointer ff-press"
          >
            <span className="flex items-center gap-2.5 min-w-0">
              <span className="w-9 h-9 rounded-xl bg-[#181412] border border-[#5E503F]/55 flex items-center justify-center shrink-0">
                <Settings className="w-4 h-4 text-[#A9927D]" />
              </span>
              <span className="min-w-0">
                <span className="block text-xs font-semibold text-[#F2F4F3] truncate">
                  Platform Settings
                </span>
                <span className="block text-[11px] text-[#8A7A68] truncate">
                  Cloud auth, role &amp; simulator
                </span>
              </span>
            </span>
            <ChevronRight className="w-4 h-4 text-[#5E503F] shrink-0" />
          </button>
        </div>
      </section>
    </div>
  );
};
