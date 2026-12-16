import React, { useEffect, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowUpRight,
  BarChart3,
  Box,
  ChevronDown,
  ChevronUp,
  ClipboardCheck,
  Clock,
  Cpu,
  Database,
  Edit3,
  Plus,
  RefreshCw,
  Server,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Wrench,
} from 'lucide-react';
import {
  AnomalyRecord,
  EquipmentAsset,
  FaultDetectionRunResponse,
  FaultEventStatus,
  LatestTelemetryResponse,
  ModuleId,
  MonitoringResultRecord,
  MultimodalDiagnosisResult,
  Phase2DataSource,
  Phase2EquipmentType,
  PredictiveInsightRecord,
  SavedEquipmentRecord,
  SimulationScenarioId,
  StoredFaultEventRecord,
  SystemOverviewResponse,
  UserPersona,
  UserProfileRecord,
  WorkOrderRecord,
} from '../../types/fieldfix';
import { SIMULATION_SCENARIOS } from '../../lib/telemetryEngine';
import {
  fetchEquipmentLatestTelemetry,
  fetchEquipmentMonitoring,
  fetchFaultEventById,
  fetchPredictiveInsights,
  fetchSystemOverview,
  runFaultDetectionAgent,
  runMonitoringAgent,
  updateFaultEventStatus,
} from '../../lib/apiClient';
import { TelemetryLineChart } from '../charts/TelemetryLineChart';
import { Phase5DiagnosticsPanel } from '../Phase5DiagnosticsPanel';
import { Phase7OrchestratorDemoPanel } from '../Phase7OrchestratorDemoPanel';
import { KpiCard } from '../ui/KpiCard';
import { KpiRowSkeleton } from '../ui/Skeleton';
import { StatusBadge } from '../ui/StatusBadge';
import { PageHeader } from '../ui/PageHeader';

interface CommandCenterViewProps {
  assets: EquipmentAsset[];
  anomalies: AnomalyRecord[];
  workOrders: WorkOrderRecord[];
  diagnoses: MultimodalDiagnosisResult[];
  persona: UserPersona;
  activeScenario: SimulationScenarioId;
  isAuthenticated: boolean;
  userProfile: UserProfileRecord | null;
  savedEquipment: SavedEquipmentRecord[];
  savedFaultEvents: StoredFaultEventRecord[];
  cloudLoading: boolean;
  cloudError: string | null;
  onSignIn: () => Promise<void>;
  onRefreshCloudData: () => Promise<void>;
  onCreateEquipment: (payload: {
    assetCode?: string;
    equipmentName: string;
    equipmentType: Phase2EquipmentType;
    manufacturer: string;
    model: string;
    installationLocation: string;
    nominalVoltageV?: number;
    maxVoltageV?: number;
    ratedPowerKw?: number;
    maxCurrentA?: number;
    operatingTempMinC?: number;
    operatingTempMaxC?: number;
    operationalStatus?: SavedEquipmentRecord['operationalStatus'];
    statusReason?: string;
    dataSource?: Phase2DataSource;
  }) => Promise<SavedEquipmentRecord>;
  onUpdateEquipment: (
    equipmentId: string,
    payload: Partial<{
      equipmentName: string;
      equipmentType: Phase2EquipmentType;
      manufacturer: string;
      model: string;
      installationLocation: string;
      nominalVoltageV: number;
      maxVoltageV: number;
      ratedPowerKw: number;
      maxCurrentA: number;
      operatingTempMinC: number;
      operatingTempMaxC: number;
      operationalStatus: SavedEquipmentRecord['operationalStatus'];
      statusReason: string;
      dataSource: Phase2DataSource;
    }>
  ) => Promise<SavedEquipmentRecord>;
  onUpdateEquipmentStatus: (
    equipmentId: string,
    operationalStatus: SavedEquipmentRecord['operationalStatus'],
    statusReason?: string
  ) => Promise<SavedEquipmentRecord>;
  onSelectScenario: (id: SimulationScenarioId) => void;
  onInspectAsset3D: (assetId: string) => void;
  onInvestigateAssetAgent: (assetId: string) => void;
  onNavigate: (mod: ModuleId) => void;
}

const PHASE2_EQUIPMENT_TYPES: Phase2EquipmentType[] = [
  'Solar PV',
  'Inverter',
  'LFP Battery',
  'Battery Management System',
];

export const CommandCenterView: React.FC<CommandCenterViewProps> = ({
  assets,
  anomalies,
  workOrders,
  diagnoses,
  persona,
  activeScenario,
  isAuthenticated,
  userProfile,
  savedEquipment,
  savedFaultEvents,
  cloudLoading,
  cloudError,
  onSignIn,
  onRefreshCloudData,
  onCreateEquipment,
  onUpdateEquipment,
  onUpdateEquipmentStatus,
  onSelectScenario,
  onInspectAsset3D,
  onInvestigateAssetAgent,
  onNavigate,
}) => {
  const [showRegisterForm, setShowRegisterForm] = useState(false);
  const [selectedEqId, setSelectedEqId] = useState<string | null>(null);
  const [editingEqId, setEditingEqId] = useState<string | null>(null);
  const [eqFormBusy, setEqFormBusy] = useState(false);
  const [eqFormFeedback, setEqFormFeedback] = useState<{ ok: boolean; text: string } | null>(null);
  const [statusUpdatingId, setStatusUpdatingId] = useState<string | null>(null);

  // Phase 3: Latest telemetry preview for selected saved equipment
  const [selectedLatest, setSelectedLatest] = useState<LatestTelemetryResponse | null>(null);
  const [selectedLatestLoading, setSelectedLatestLoading] = useState(false);
  const [selectedLatestError, setSelectedLatestError] = useState<string | null>(null);

  // Phase 4: Monitoring Agent & Fault Detection Agent state
  const [monitoringResult, setMonitoringResult] = useState<MonitoringResultRecord | null>(null);
  const [monitoringLoading, setMonitoringLoading] = useState(false);
  const [monitoringRunBusy, setMonitoringRunBusy] = useState(false);
  const [faultDetectBusy, setFaultDetectBusy] = useState(false);
  const [includeAiExplain, setIncludeAiExplain] = useState(true);
  const [agentError, setAgentError] = useState<string | null>(null);
  const [lastFaultRun, setLastFaultRun] = useState<FaultDetectionRunResponse | null>(null);

  // Phase 4: Fault Event detail inspection & status transition state
  const [expandedFaultId, setExpandedFaultId] = useState<string | null>(null);
  const [expandedFaultDetail, setExpandedFaultDetail] = useState<StoredFaultEventRecord | null>(null);
  const [faultStatusBusyId, setFaultStatusBusyId] = useState<string | null>(null);
  const [faultNextStatus, setFaultNextStatus] = useState<FaultEventStatus>('INVESTIGATING');
  const [faultResolutionEvidence, setFaultResolutionEvidence] = useState('');
  const [faultStatusReason, setFaultStatusReason] = useState('');
  const [faultStatusFeedback, setFaultStatusFeedback] = useState<{ ok: boolean; text: string } | null>(null);

  // Phase 5: Diagnostic & Troubleshooting Agent handoff target
  const [requestedDiagFaultId, setRequestedDiagFaultId] = useState<string | null>(null);

  // Phase 7 & 9: Live Command Center Overview + Predictive Insights
  const [systemOverview, setSystemOverview] = useState<SystemOverviewResponse | null>(null);
  const [overviewLoading, setOverviewLoading] = useState(false);
  const [predictiveInsights, setPredictiveInsights] = useState<PredictiveInsightRecord[]>([]);

  // Registration / edit form fields
  const [eqName, setEqName] = useState('');
  const [eqCode, setEqCode] = useState('');
  const [eqType, setEqType] = useState<Phase2EquipmentType>('Battery Management System');
  const [eqMfg, setEqMfg] = useState('');
  const [eqModel, setEqModel] = useState('');
  const [eqLoc, setEqLoc] = useState('');
  const [eqNomV, setEqNomV] = useState('');
  const [eqMaxV, setEqMaxV] = useState('');
  const [eqRatedKw, setEqRatedKw] = useState('');
  const [eqMaxCurrentA, setEqMaxCurrentA] = useState('');
  const [eqMinTempC, setEqMinTempC] = useState('');
  const [eqMaxTempC, setEqMaxTempC] = useState('');
  const [eqStatus, setEqStatus] = useState<SavedEquipmentRecord['operationalStatus']>('operational');
  const [eqSource, setEqSource] = useState<Phase2DataSource>('MANUAL_ENTRY');

  const selectedSavedEq = savedEquipment.find((e) => e.equipmentId === selectedEqId) || null;

  useEffect(() => {
    if (!isAuthenticated) {
      setSystemOverview(null);
      setPredictiveInsights([]);
      return;
    }
    let mounted = true;
    setOverviewLoading(true);
    Promise.all([
      fetchSystemOverview().catch(() => null),
      fetchPredictiveInsights().catch(() => ({ insights: [] })),
    ])
      .then(([ovRes, predRes]) => {
        if (!mounted) return;
        if (ovRes) setSystemOverview(ovRes);
        if (predRes?.insights) setPredictiveInsights(predRes.insights);
      })
      .finally(() => {
        if (mounted) setOverviewLoading(false);
      });
    return () => {
      mounted = false;
    };
  }, [isAuthenticated, savedEquipment.length, savedFaultEvents.length]);

  useEffect(() => {
    if (!isAuthenticated || !selectedEqId) {
      setSelectedLatest(null);
      setSelectedLatestError(null);
      setMonitoringResult(null);
      setLastFaultRun(null);
      setAgentError(null);
      return;
    }
    let active = true;
    setSelectedLatestLoading(true);
    setMonitoringLoading(true);
    setSelectedLatestError(null);
    setAgentError(null);
    setLastFaultRun(null);

    fetchEquipmentLatestTelemetry(selectedEqId)
      .then((res) => {
        if (active) setSelectedLatest(res);
      })
      .catch((err) => {
        if (active) {
          setSelectedLatestError(err instanceof Error ? err.message : 'Unable to load latest reading.');
        }
      })
      .finally(() => {
        if (active) setSelectedLatestLoading(false);
      });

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
        // Keep summary record already in state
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

  const openCreateForm = () => {
    setEditingEqId(null);
    setEqName('');
    setEqCode('');
    setEqType('Battery Management System');
    setEqMfg('');
    setEqModel('');
    setEqLoc('');
    setEqNomV('');
    setEqMaxV('');
    setEqRatedKw('');
    setEqMaxCurrentA('');
    setEqMinTempC('');
    setEqMaxTempC('');
    setEqStatus('operational');
    setEqSource('MANUAL_ENTRY');
    setEqFormFeedback(null);
    setShowRegisterForm(true);
  };

  const openEditForm = (eq: SavedEquipmentRecord) => {
    setEditingEqId(eq.equipmentId);
    setEqName(eq.equipmentName);
    setEqCode(eq.assetCode);
    setEqType(eq.equipmentType);
    setEqMfg(eq.manufacturer);
    setEqModel(eq.model);
    setEqLoc(eq.installationLocation);
    setEqNomV(eq.nominalVoltageV !== undefined ? String(eq.nominalVoltageV) : '');
    setEqMaxV(eq.maxVoltageV !== undefined ? String(eq.maxVoltageV) : '');
    setEqRatedKw(eq.ratedPowerKw !== undefined ? String(eq.ratedPowerKw) : '');
    setEqMaxCurrentA(eq.maxCurrentA !== undefined ? String(eq.maxCurrentA) : '');
    setEqMinTempC(eq.operatingTempMinC !== undefined ? String(eq.operatingTempMinC) : '');
    setEqMaxTempC(eq.operatingTempMaxC !== undefined ? String(eq.operatingTempMaxC) : '');
    setEqStatus(eq.operationalStatus);
    setEqSource(eq.dataSource);
    setEqFormFeedback(null);
    setShowRegisterForm(true);
  };

  const handleQuickStatusChange = async (
    eq: SavedEquipmentRecord,
    nextStatus: SavedEquipmentRecord['operationalStatus']
  ) => {
    if (nextStatus === eq.operationalStatus) return;
    setStatusUpdatingId(eq.equipmentId);
    setEqFormFeedback(null);
    try {
      const updated = await onUpdateEquipmentStatus(
        eq.equipmentId,
        nextStatus,
        `Updated via Command Center to ${nextStatus}`
      );
      setEqFormFeedback({
        ok: true,
        text: `Updated ${updated.assetCode} status to ${updated.operationalStatus.toUpperCase()} via PATCH /api/equipment/:id/status.`,
      });
    } catch (err) {
      setEqFormFeedback({
        ok: false,
        text: err instanceof Error ? err.message : 'Status update failed.',
      });
    } finally {
      setStatusUpdatingId(null);
    }
  };

  const handleSaveEquipmentForm = async (e: React.FormEvent) => {
    e.preventDefault();
    setEqFormBusy(true);
    setEqFormFeedback(null);
    const parseOptNum = (s: string) => (s.trim() === '' ? undefined : Number(s));
    try {
      if (editingEqId) {
        const updated = await onUpdateEquipment(editingEqId, {
          equipmentName: eqName.trim(),
          equipmentType: eqType,
          manufacturer: eqMfg.trim(),
          model: eqModel.trim(),
          installationLocation: eqLoc.trim(),
          nominalVoltageV: parseOptNum(eqNomV),
          maxVoltageV: parseOptNum(eqMaxV),
          ratedPowerKw: parseOptNum(eqRatedKw),
          maxCurrentA: parseOptNum(eqMaxCurrentA),
          operatingTempMinC: parseOptNum(eqMinTempC),
          operatingTempMaxC: parseOptNum(eqMaxTempC),
          operationalStatus: eqStatus,
          dataSource: eqSource,
        });
        setSelectedEqId(updated.equipmentId);
        setEqFormFeedback({ ok: true, text: `Updated ${updated.equipmentName} in Firestore.` });
      } else {
        const created = await onCreateEquipment({
          assetCode: eqCode.trim() || undefined,
          equipmentName: eqName.trim(),
          equipmentType: eqType,
          manufacturer: eqMfg.trim(),
          model: eqModel.trim(),
          installationLocation: eqLoc.trim(),
          nominalVoltageV: parseOptNum(eqNomV),
          maxVoltageV: parseOptNum(eqMaxV),
          ratedPowerKw: parseOptNum(eqRatedKw),
          maxCurrentA: parseOptNum(eqMaxCurrentA),
          operatingTempMinC: parseOptNum(eqMinTempC),
          operatingTempMaxC: parseOptNum(eqMaxTempC),
          operationalStatus: eqStatus,
          dataSource: eqSource,
        });
        setSelectedEqId(created.equipmentId);
        setEqFormFeedback({ ok: true, text: `Registered ${created.equipmentName} (${created.equipmentId}) in Firestore.` });
      }
      setShowRegisterForm(false);
      setEditingEqId(null);
    } catch (err) {
      setEqFormFeedback({
        ok: false,
        text: err instanceof Error ? err.message : 'Failed to save equipment record.',
      });
    } finally {
      setEqFormBusy(false);
    }
  };

  const bms = assets.find((a) => a.id === 'bess-01') || assets[0];
  const inv = assets.find((a) => a.id === 'inv-04');
  const pv = assets.find((a) => a.id === 'pv-02');

  const totalSolarKw = (inv?.latest.powerKw || 0) + (pv?.latest.powerKw || 0) * 0.5;
  const openOrders = workOrders.filter((w) => w.status !== 'completed');
  const activeAnoms = anomalies.filter((a) => a.status !== 'resolved');

  const workflowStages = [
    { step: '01', name: 'Collect Data', active: true, detail: '3 assets streaming' },
    { step: '02', name: 'Process & Tag', active: true, detail: 'Provenance verified' },
    { step: '03', name: 'Analyse Health', active: true, detail: 'Trends computed' },
    {
      step: '04',
      name: 'Identify Faults',
      active: activeAnoms.length > 0,
      detail: activeAnoms.length > 0 ? `${activeAnoms.length} active alert(s)` : 'All nominal',
    },
    {
      step: '05',
      name: 'Diagnostic Insights',
      active: diagnoses.length > 0,
      detail: `${diagnoses.length} saved record(s)`,
    },
    {
      step: '06',
      name: 'Guide Technician',
      active: activeAnoms.length > 0 || openOrders.length > 0,
      detail: '5-Agent Copilot ready',
    },
    {
      step: '07',
      name: 'Preventive Action',
      active: workOrders.length > 0,
      detail: `${openOrders.length} open case(s)`,
    },
  ];

  const assetHealthBadge = (status: EquipmentAsset['healthStatus']) => {
    if (status === 'critical') return <StatusBadge label="Critical Alert" tone="critical" compact />;
    if (status === 'warning') return <StatusBadge label="Drift Advisory" tone="warning" compact />;
    return <StatusBadge label="Nominal" tone="nominal" compact />;
  };

  const latestRunOutcome = systemOverview?.recentAgentRuns?.[0]?.outcomeCode;
  const registeredEquipmentCount = isAuthenticated
    ? systemOverview?.counts.equipmentTotal ?? savedEquipment.length
    : assets.length;
  const activeFaultCount = isAuthenticated
    ? (systemOverview?.counts.activeFaultsCount ??
        savedFaultEvents.filter((f) => f.status !== 'resolved' && f.eventStatus !== 'RESOLVED')
          .length) + activeAnoms.length
    : activeAnoms.length;
  const pendingMaintCount = isAuthenticated
    ? systemOverview?.counts.pendingRecommendationsCount ?? 0
    : diagnoses.length;
  const activeWoCount = isAuthenticated
    ? systemOverview?.counts.activeWorkOrdersCount ?? openOrders.length
    : openOrders.length;

  return (
    <div className="space-y-6">
      {/* Executive Command Header */}
      <PageHeader
        eyebrow={`Smart Command Center · Helios West Solar & BESS Park · ${totalSolarKw.toFixed(1)} kW Solar · ${bms.latest.socPct.toFixed(1)}% BESS SoC`}
        title={
          persona === 'manager'
            ? 'Fleet Reliability & Operations Overview'
            : 'Field Technician Dispatch & Fault Triage'
        }
        description={
          persona === 'manager'
            ? 'Monitor Solar PV arrays, inverters, and LFP battery systems across unified telemetry, 5-agent diagnostics, and maintenance approvals.'
            : 'Triage abnormal readings, inspect 3D sub-components, and capture multimodal field evidence.'
        }
        actions={
          <>
            <StatusBadge
              label={isAuthenticated ? 'Cloud Synced' : 'Simulated Demo'}
              tone={isAuthenticated ? 'nominal' : 'warning'}
            />
            <button
              type="button"
              onClick={() => onNavigate('equipment')}
              className="ff-btn-secondary px-3.5 py-2 text-xs whitespace-nowrap"
            >
              Equipment Registry
            </button>
            <button
              type="button"
              onClick={() => onNavigate('multimodal')}
              className="ff-btn-primary px-4 py-2 text-xs whitespace-nowrap"
            >
              New Field Diagnosis
            </button>
          </>
        }
      />

      {/* 5 Real Backend-Driven KPI Cards */}
      {isAuthenticated && overviewLoading && !systemOverview ? (
        <KpiRowSkeleton count={5} />
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3.5">
          <KpiCard
            label="Total Equipment"
            value={registeredEquipmentCount}
            detail={
              isAuthenticated
                ? `${savedEquipment.length} Firestore assets · ${assets.length} 3D twin units`
                : '3 active demo assets (PV · Inverter · BESS)'
            }
            icon={Server}
            tone="taupe"
            onClick={() => onNavigate('equipment')}
          />
          <KpiCard
            label="Active Faults"
            value={activeFaultCount}
            detail={
              activeFaultCount > 0
                ? `${activeAnoms.length} live alert(s) · Click to investigate`
                : 'All monitored telemetry within bounds'
            }
            icon={AlertTriangle}
            tone={activeFaultCount > 0 ? 'rose' : 'emerald'}
            onClick={() => onNavigate('multimodal')}
          />
          <KpiCard
            label="Pending Maintenance"
            value={pendingMaintCount}
            detail={
              isAuthenticated
                ? 'Recommendations awaiting manager scheduling'
                : `${diagnoses.length} local multimodal case(s)`
            }
            icon={Wrench}
            tone={pendingMaintCount > 0 ? 'amber' : 'neutral'}
            onClick={() => onNavigate('maintenance')}
          />
          <KpiCard
            label="Work Orders"
            value={activeWoCount}
            detail={`${workOrders.length} total maintenance orders`}
            icon={ClipboardCheck}
            tone={activeWoCount > 0 ? 'burgundy' : 'emerald'}
            onClick={() => onNavigate('work_orders')}
          />
          <KpiCard
            label="Agent Execution"
            value={latestRunOutcome ? latestRunOutcome.replace(/_/g, ' ') : 'READY'}
            detail={
              isAuthenticated
                ? `${systemOverview?.recentAgentRuns.length || 0} recent 5-agent orchestrator runs`
                : 'Sign in for cloud 5-agent persistence'
            }
            icon={Cpu}
            tone="emerald"
            onClick={() => onNavigate('agent')}
          />
        </div>
      )}

      {/* Fleet Telemetry Comparative Charts (Mobbin Hero Analytics Position) */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <TelemetryLineChart
          title="BMS Cabinet Max Rack Temperature vs. Inverter IGBT Temperature"
          provenanceLabel="SIMULATED TELEMETRY · Illustrative warning benchmark shown at 58 °C (BMS)"
          timestamps={bms.history.map((p) => p.timestamp)}
          thresholdValue={58}
          thresholdLabel="Illustrative BMS Critical (58 °C)"
          series={[
            {
              label: 'BESS-01 Peak Rack',
              color: '#C84B59',
              unit: '°C',
              values: bms.history.map((p) => p.tempC),
            },
            {
              label: 'INV-04 IGBT',
              color: '#A9927D',
              unit: '°C',
              values: (inv?.history || bms.history).map((p) => p.tempC),
            },
          ]}
        />
        <TelemetryLineChart
          title="Solar Generation Power vs. BMS Discharge Power"
          provenanceLabel="SIMULATED TELEMETRY · Real-time deterministic physics model"
          timestamps={bms.history.map((p) => p.timestamp)}
          series={[
            {
              label: 'INV-04 AC Output',
              color: '#F2F4F3',
              unit: 'kW',
              values: (inv?.history || bms.history).map((p) => p.powerKw),
            },
            {
              label: 'BESS-01 Power',
              color: '#A9927D',
              unit: 'kW',
              values: bms.history.map((p) => p.powerKw),
            },
          ]}
        />
      </div>

      {/* Phase 7: Unified Cloud Snapshot, Centralized 5-Agent Orchestrator & Demo Mode */}
      <Phase7OrchestratorDemoPanel
        isAuthenticated={isAuthenticated}
        savedEquipment={savedEquipment}
        selectedEquipmentId={selectedEqId}
        onSelectEquipmentId={(id) => setSelectedEqId(id)}
        onRefreshCloudData={onRefreshCloudData}
        onNavigate={onNavigate}
        onSignIn={onSignIn}
      />

      {/* 7-Step Maintenance Workflow Progress Bar */}
      <div className="ff-panel p-5">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-3.5">
          <h2 className="font-display text-sm font-semibold text-[#F2F4F3]">
            Seven-Step Intelligent Maintenance Workflow Status
          </h2>
          <span className="font-mono-tabular text-[11px] text-[#A9927D]">
            Active Scenario: {SIMULATION_SCENARIOS.find((s) => s.id === activeScenario)?.label}
          </span>
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2.5">
          {workflowStages.map((st) => (
            <div
              key={st.step}
              className={`p-3 rounded-md border transition-colors ${
                st.active
                  ? 'bg-[#49111C]/25 border-[#7A2334]'
                  : 'bg-[#0A0908] border-[#5E503F]/50'
              }`}
            >
              <div className="flex items-center justify-between font-mono-tabular text-[10px]">
                <span className={st.active ? 'text-[#F2F4F3]' : 'text-[#8A7A68]'}>{st.step}</span>
                <span className={st.active ? 'text-[#6B9E78]' : 'text-[#8A7A68]'}>
                  {st.active ? 'ACTIVE' : 'READY'}
                </span>
              </div>
              <p className="mt-1 font-display text-xs font-semibold text-[#F2F4F3]">{st.name}</p>
              <p className="mt-0.5 text-[11px] text-[#A9927D] truncate">{st.detail}</p>
            </div>
          ))}
        </div>
      </div>

      {/* Main Split: Equipment Health Overview + Recent Anomalies & Quick Demo Triggers */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* Equipment Health Cards */}
        <div className="lg:col-span-7 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="font-display text-base font-semibold text-[#F2F4F3]">
              Equipment Fleet Health Overview
            </h2>
            <span className="font-mono-tabular text-[11px] text-[#8A7A68]">
              Select an asset to open 3D Twin
            </span>
          </div>

          <div className="space-y-3">
            {assets.map((asset) => (
              <div
                key={asset.id}
                className="ff-panel p-5 hover:border-[#A9927D]/70 transition-colors"
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <div className="flex flex-wrap items-center gap-2 text-xs font-mono-tabular text-[#A9927D]">
                      <span className="text-[#F2F4F3] font-semibold">{asset.assetCode}</span>
                      <span>·</span>
                      <span>{asset.capacityLabel}</span>
                      <span>·</span>
                      <span className="text-[#C68B45]">{asset.provenance.toUpperCase()}</span>
                    </div>
                    <h3 className="mt-1 font-display text-base font-semibold text-[#F2F4F3]">
                      {asset.name}
                    </h3>
                  </div>

                  {assetHealthBadge(asset.healthStatus)}
                </div>

                {/* Live Asset Metrics */}
                <div className="mt-4 pt-3.5 border-t border-[#5E503F]/45 grid grid-cols-2 sm:grid-cols-4 gap-3 font-mono-tabular text-xs">
                  <div>
                    <span className="text-[#8A7A68] text-[10px] block">POWER</span>
                    <span className="text-[#F2F4F3] font-semibold">{asset.latest.powerKw.toFixed(1)} kW</span>
                  </div>
                  <div>
                    <span className="text-[#8A7A68] text-[10px] block">TEMPERATURE</span>
                    <span className="text-[#F2F4F3] font-semibold">{asset.latest.tempC.toFixed(1)} °C</span>
                  </div>
                  <div>
                    <span className="text-[#8A7A68] text-[10px] block">
                      {asset.category === 'bms_cabinet' ? 'CELL ΔV SPREAD' : 'EFFICIENCY'}
                    </span>
                    <span className="text-[#F2F4F3] font-semibold">
                      {asset.category === 'bms_cabinet'
                        ? `${asset.latest.cellDeltaMv} mV`
                        : `${asset.latest.efficiencyPct.toFixed(1)}%`}
                    </span>
                  </div>
                  <div>
                    <span className="text-[#8A7A68] text-[10px] block">
                      {asset.category === 'bms_cabinet' ? 'COOLING FAN' : 'DC BUS'}
                    </span>
                    <span className="text-[#F2F4F3] font-semibold">
                      {asset.category === 'bms_cabinet'
                        ? `${asset.latest.fanRpm} RPM`
                        : `${asset.latest.voltageV.toFixed(0)} V`}
                    </span>
                  </div>
                </div>

                <div className="mt-4 flex flex-wrap items-center gap-2.5">
                  <button
                    type="button"
                    onClick={() => onInspectAsset3D(asset.id)}
                    className="ff-btn-primary px-3.5 py-2 text-xs inline-flex items-center gap-1.5"
                  >
                    <Box className="w-3.5 h-3.5" />
                    Inspect in 3D Twin
                  </button>
                  <button
                    type="button"
                    onClick={() => onInvestigateAssetAgent(asset.id)}
                    className="ff-btn-secondary px-3.5 py-2 text-xs inline-flex items-center gap-1.5"
                  >
                    <Cpu className="w-3.5 h-3.5 text-[#A9927D]" />
                    Investigate with AI Agent
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* Right Column: Live Anomalies + Quick Demo Scenario Launcher + Recent Work Orders */}
        <div className="lg:col-span-5 space-y-5">
          <div className="ff-panel p-5">
            <div className="flex items-center justify-between mb-3">
              <h2 className="font-display text-base font-semibold text-[#F2F4F3] flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 text-[#C84B59]" />
                Active Anomaly Queue
              </h2>
              <span className="font-mono-tabular text-xs text-[#A9927D]">
                {activeAnoms.length} active
              </span>
            </div>

            {activeAnoms.length === 0 ? (
              <div className="py-6 text-center rounded-md border border-dashed border-[#5E503F]/60 px-4 bg-[#0A0908]">
                <ShieldCheck className="w-6 h-6 text-[#6B9E78] mx-auto" />
                <p className="mt-2 text-sm font-medium text-[#F2F4F3]">No Active Anomalies</p>
                <p className="mt-1 text-xs text-[#A9927D]">
                  All simulated Solar PV and BMS readings are within illustrative monitoring bounds. Trigger a scenario below to test early detection.
                </p>
              </div>
            ) : (
              <div className="space-y-3">
                {activeAnoms.map((anom) => (
                  <div
                    key={anom.id}
                    className="p-3.5 bg-[#0A0908] border border-[#C84B59]/50 rounded-md space-y-2"
                  >
                    <div className="flex items-center justify-between gap-2 text-xs font-mono-tabular">
                      <span className="text-[#E07A86] font-semibold">
                        {anom.assetCode} · {anom.severity.toUpperCase()}
                      </span>
                      <span className="text-[#8A7A68]">{anom.provenance.toUpperCase()}</span>
                    </div>
                    <p className="font-display text-sm font-semibold text-[#F2F4F3]">
                      {anom.ruleTriggered}
                    </p>
                    <p className="text-xs text-[#A9927D] leading-relaxed">{anom.summary}</p>
                    <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#5E503F]/45 font-mono-tabular text-[11px]">
                      <span className="text-[#F2F4F3]">
                        Observed {anom.observedValue} / Limit {anom.thresholdValue}
                      </span>
                      <button
                        type="button"
                        onClick={() => onInvestigateAssetAgent(anom.assetId)}
                        className="text-[#A9927D] hover:text-[#F2F4F3] inline-flex items-center gap-1 cursor-pointer"
                      >
                        Run AI Agent <ArrowUpRight className="w-3 h-3" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Quick Scenario Simulator Control */}
          <div className="ff-panel p-5">
            <h3 className="font-display text-sm font-semibold text-[#F2F4F3]">
              Quick Fault Simulation Presets
            </h3>
            <p className="mt-1 text-xs text-[#A9927D]">
              Inject a deterministic scenario to update telemetry, anomaly rules, and 3D digital twin highlights immediately.
            </p>
            <div className="mt-3 grid grid-cols-2 gap-2">
              {SIMULATION_SCENARIOS.map((sc) => (
                <button
                  key={sc.id}
                  type="button"
                  onClick={() => onSelectScenario(sc.id)}
                  className={`px-3 py-2 text-left text-xs rounded-md border transition-colors cursor-pointer ${
                    activeScenario === sc.id
                      ? 'bg-[#49111C] text-[#F2F4F3] border-[#7A2334] font-semibold'
                      : 'bg-[#0A0908] text-[#A9927D] border-[#5E503F]/50 hover:border-[#A9927D] hover:text-[#F2F4F3]'
                  }`}
                >
                  {sc.shortLabel}
                </button>
              ))}
            </div>
          </div>

          {/* Open Work Orders Summary */}
          <div className="ff-panel p-5">
            <div className="flex items-center justify-between mb-2">
              <h3 className="font-display text-sm font-semibold text-[#F2F4F3] flex items-center gap-2">
                <Wrench className="w-4 h-4 text-[#A9927D]" />
                Recent Maintenance Cases
              </h3>
              <button
                type="button"
                onClick={() => onNavigate('maintenance')}
                className="text-xs text-[#A9927D] hover:text-[#F2F4F3] cursor-pointer"
              >
                Open board →
              </button>
            </div>
            {workOrders.length === 0 ? (
              <p className="text-xs text-[#A9927D]">
                No work orders created yet. Approve an AI Agent proposal or convert a Multimodal Diagnosis to populate the maintenance board.
              </p>
            ) : (
              <div className="divide-y divide-[#5E503F]/40">
                {workOrders.slice(0, 3).map((wo) => (
                  <div key={wo.id} className="py-2.5 flex items-center justify-between gap-2 text-xs">
                    <div className="min-w-0">
                      <p className="font-medium text-[#F2F4F3] truncate">{wo.title}</p>
                      <p className="font-mono-tabular text-[11px] text-[#8A7A68]">
                        {wo.orderCode} · {wo.priority.toUpperCase()} · {wo.status.replace('_', ' ')}
                      </p>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Phase 2: Firestore-Backed Equipment Registry & Stored Fault Events */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className="lg:col-span-7 ff-panel p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-[#5E503F]/45">
            <div>
              <h2 className="font-display text-base font-semibold text-[#F2F4F3] flex items-center gap-2">
                <Database className="w-4 h-4 text-[#A9927D]" />
                Saved Equipment Registry (Cloud Firestore)
              </h2>
              <p className="mt-0.5 text-xs text-[#8A7A68]">
                Backed by authenticated <code className="font-mono-tabular text-[#A9927D]">/api/equipment</code>
                {userProfile ? ` · Account Role: ${userProfile.role.toUpperCase()}` : ''}
              </p>
            </div>
            {isAuthenticated && (
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={onRefreshCloudData}
                  disabled={cloudLoading}
                  className="ff-btn-secondary px-2.5 py-1.5 text-xs inline-flex items-center gap-1.5"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${cloudLoading ? 'animate-spin' : ''}`} />
                  Sync
                </button>
                <button
                  type="button"
                  onClick={openCreateForm}
                  className="ff-btn-primary px-3 py-1.5 text-xs inline-flex items-center gap-1.5"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Register Equipment
                </button>
              </div>
            )}
          </div>

          {eqFormFeedback && (
            <div
              className={`p-3 text-xs rounded-md border ${
                eqFormFeedback.ok
                  ? 'bg-[#6B9E78]/10 border-[#6B9E78]/45 text-[#6B9E78]'
                  : 'bg-[#49111C]/40 border-[#C84B59]/55 text-[#E07A86]'
              }`}
            >
              {eqFormFeedback.text}
            </div>
          )}

          {!isAuthenticated ? (
            <div className="p-6 rounded-md border border-dashed border-[#5E503F]/60 bg-[#0A0908] text-center space-y-2.5">
              <p className="text-sm font-medium text-[#F2F4F3]">Sign in to access saved Firestore equipment</p>
              <p className="text-xs text-[#A9927D]">
                Unauthenticated sessions display simulated demonstration equipment only. Sign in with Google to register, edit, and retrieve persistent equipment records.
              </p>
              <button
                type="button"
                onClick={onSignIn}
                className="ff-btn-primary mt-1 px-4 py-2 text-xs"
              >
                Sign in with Google
              </button>
            </div>
          ) : (
            <>
              {showRegisterForm && (
                <form onSubmit={handleSaveEquipmentForm} className="p-4 bg-[#0A0908] border border-[#7A2334] rounded-md space-y-3">
                  <div className="flex items-center justify-between">
                    <h3 className="font-display text-xs font-semibold uppercase tracking-wider text-[#F2F4F3]">
                      {editingEqId ? 'Update Equipment Record' : 'Register New Equipment in Firestore'}
                    </h3>
                    <button
                      type="button"
                      onClick={() => setShowRegisterForm(false)}
                      className="text-xs text-[#A9927D] hover:text-[#F2F4F3] cursor-pointer"
                    >
                      Cancel
                    </button>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <label className="block">
                      <span className="font-mono-tabular text-[11px] text-[#A9927D]">Equipment Name *</span>
                      <input
                        type="text"
                        required
                        minLength={2}
                        maxLength={140}
                        value={eqName}
                        onChange={(e) => setEqName(e.target.value)}
                        placeholder="e.g. LFP Battery Rack B2"
                        className="mt-1 w-full bg-[#12100E] border border-[#5E503F]/60 rounded px-2.5 py-1.5 text-xs text-[#F2F4F3] focus:outline-none focus:border-[#A9927D]"
                      />
                    </label>
                    <label className="block">
                      <span className="font-mono-tabular text-[11px] text-[#A9927D]">Equipment Type *</span>
                      <select
                        value={eqType}
                        onChange={(e) => setEqType(e.target.value as Phase2EquipmentType)}
                        className="mt-1 w-full bg-[#12100E] border border-[#5E503F]/60 rounded px-2.5 py-1.5 text-xs text-[#F2F4F3] focus:outline-none focus:border-[#A9927D]"
                      >
                        {PHASE2_EQUIPMENT_TYPES.map((t) => (
                          <option key={t} value={t}>
                            {t}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="block">
                      <span className="font-mono-tabular text-[11px] text-[#A9927D]">Manufacturer *</span>
                      <input
                        type="text"
                        required
                        value={eqMfg}
                        onChange={(e) => setEqMfg(e.target.value)}
                        placeholder="e.g. Sungrow / CATL"
                        className="mt-1 w-full bg-[#12100E] border border-[#5E503F]/60 rounded px-2.5 py-1.5 text-xs text-[#F2F4F3] focus:outline-none focus:border-[#A9927D]"
                      />
                    </label>
                    <label className="block">
                      <span className="font-mono-tabular text-[11px] text-[#A9927D]">Model *</span>
                      <input
                        type="text"
                        required
                        value={eqModel}
                        onChange={(e) => setEqModel(e.target.value)}
                        placeholder="e.g. SG150CX / EnerC"
                        className="mt-1 w-full bg-[#12100E] border border-[#5E503F]/60 rounded px-2.5 py-1.5 text-xs text-[#F2F4F3] focus:outline-none focus:border-[#A9927D]"
                      />
                    </label>
                    <label className="block">
                      <span className="font-mono-tabular text-[11px] text-[#A9927D]">Installation Location *</span>
                      <input
                        type="text"
                        required
                        value={eqLoc}
                        onChange={(e) => setEqLoc(e.target.value)}
                        placeholder="e.g. Sector 4 · Bay B"
                        className="mt-1 w-full bg-[#12100E] border border-[#5E503F]/60 rounded px-2.5 py-1.5 text-xs text-[#F2F4F3] focus:outline-none focus:border-[#A9927D]"
                      />
                    </label>
                    <div className="grid grid-cols-2 gap-2">
                      <label className="block">
                        <span className="font-mono-tabular text-[11px] text-[#A9927D]">Status</span>
                        <select
                          value={eqStatus}
                          onChange={(e) =>
                            setEqStatus(e.target.value as SavedEquipmentRecord['operationalStatus'])
                          }
                          className="mt-1 w-full bg-[#12100E] border border-[#5E503F]/60 rounded px-2 py-1.5 text-xs text-[#F2F4F3]"
                        >
                          <option value="operational">Operational</option>
                          <option value="warning">Warning</option>
                          <option value="critical">Critical</option>
                          <option value="maintenance">Maintenance</option>
                          <option value="offline">Offline</option>
                        </select>
                      </label>
                      <label className="block">
                        <span className="font-mono-tabular text-[11px] text-[#A9927D]">Data Source</span>
                        <select
                          value={eqSource}
                          onChange={(e) => setEqSource(e.target.value as Phase2DataSource)}
                          className="mt-1 w-full bg-[#12100E] border border-[#5E503F]/60 rounded px-2 py-1.5 text-xs text-[#F2F4F3]"
                        >
                          <option value="MANUAL_ENTRY">MANUAL_ENTRY</option>
                          <option value="INGESTED_PAYLOAD">INGESTED_PAYLOAD</option>
                          <option value="SIMULATED">SIMULATED</option>
                        </select>
                      </label>
                    </div>
                    <div className="sm:col-span-2 grid grid-cols-2 sm:grid-cols-3 gap-2 pt-2 border-t border-[#5E503F]/45">
                      <label className="block">
                        <span className="font-mono-tabular text-[10px] text-[#8A7A68]">Nominal V (opt.)</span>
                        <input
                          type="number"
                          step="0.1"
                          value={eqNomV}
                          onChange={(e) => setEqNomV(e.target.value)}
                          placeholder="e.g. 48"
                          className="mt-1 w-full bg-[#12100E] border border-[#5E503F]/60 rounded px-2 py-1.5 text-xs font-mono-tabular text-[#F2F4F3]"
                        />
                      </label>
                      <label className="block">
                        <span className="font-mono-tabular text-[10px] text-[#8A7A68]">Max V Spec (opt.)</span>
                        <input
                          type="number"
                          step="0.1"
                          value={eqMaxV}
                          onChange={(e) => setEqMaxV(e.target.value)}
                          placeholder="e.g. 58.4"
                          className="mt-1 w-full bg-[#12100E] border border-[#5E503F]/60 rounded px-2 py-1.5 text-xs font-mono-tabular text-[#F2F4F3]"
                        />
                      </label>
                      <label className="block">
                        <span className="font-mono-tabular text-[10px] text-[#8A7A68]">Rated kW (opt.)</span>
                        <input
                          type="number"
                          step="0.1"
                          value={eqRatedKw}
                          onChange={(e) => setEqRatedKw(e.target.value)}
                          placeholder="e.g. 15"
                          className="mt-1 w-full bg-[#12100E] border border-[#5E503F]/60 rounded px-2 py-1.5 text-xs font-mono-tabular text-[#F2F4F3]"
                        />
                      </label>
                      <label className="block">
                        <span className="font-mono-tabular text-[10px] text-[#8A7A68]">Max Current A (opt.)</span>
                        <input
                          type="number"
                          step="0.1"
                          value={eqMaxCurrentA}
                          onChange={(e) => setEqMaxCurrentA(e.target.value)}
                          placeholder="e.g. 100"
                          className="mt-1 w-full bg-[#12100E] border border-[#5E503F]/60 rounded px-2 py-1.5 text-xs font-mono-tabular text-[#F2F4F3]"
                        />
                      </label>
                      <label className="block">
                        <span className="font-mono-tabular text-[10px] text-[#8A7A68]">Min Temp °C (opt.)</span>
                        <input
                          type="number"
                          step="0.1"
                          value={eqMinTempC}
                          onChange={(e) => setEqMinTempC(e.target.value)}
                          placeholder="e.g. 0"
                          className="mt-1 w-full bg-[#12100E] border border-[#5E503F]/60 rounded px-2 py-1.5 text-xs font-mono-tabular text-[#F2F4F3]"
                        />
                      </label>
                      <label className="block">
                        <span className="font-mono-tabular text-[10px] text-[#8A7A68]">Max Temp °C (opt.)</span>
                        <input
                          type="number"
                          step="0.1"
                          value={eqMaxTempC}
                          onChange={(e) => setEqMaxTempC(e.target.value)}
                          placeholder="e.g. 55"
                          className="mt-1 w-full bg-[#12100E] border border-[#5E503F]/60 rounded px-2 py-1.5 text-xs font-mono-tabular text-[#F2F4F3]"
                        />
                      </label>
                    </div>
                  </div>
                  <button
                    type="submit"
                    disabled={eqFormBusy}
                    className="ff-btn-primary px-4 py-2 text-xs disabled:opacity-50"
                  >
                    {eqFormBusy ? 'Saving to Firestore...' : editingEqId ? 'Update Equipment' : 'Save Equipment'}
                  </button>
                </form>
              )}

              {cloudError && (
                <div className="p-3 bg-[#49111C]/40 border border-[#C84B59]/55 rounded-md text-xs text-[#F2F4F3] flex items-center justify-between gap-2">
                  <span>{cloudError}</span>
                  <button
                    type="button"
                    onClick={onRefreshCloudData}
                    className="underline text-[#A9927D] shrink-0 cursor-pointer"
                  >
                    Retry
                  </button>
                </div>
              )}

              {cloudLoading && savedEquipment.length === 0 ? (
                <div className="py-8 text-center font-mono-tabular text-xs text-[#A9927D]">
                  Loading saved equipment from Firestore...
                </div>
              ) : savedEquipment.length === 0 ? (
                <div className="py-8 text-center rounded-md border border-dashed border-[#5E503F]/60 text-xs text-[#A9927D]">
                  No equipment records saved yet. Use "Register Equipment" to store your first Solar PV, Inverter, LFP Battery, or BMS unit.
                </div>
              ) : (
                <div className="space-y-2.5">
                  {savedEquipment.map((eq) => (
                    <div
                      key={eq.equipmentId}
                      className={`p-3.5 rounded-md border transition-colors ${
                        selectedEqId === eq.equipmentId
                          ? 'bg-[#181412] border-[#A9927D]'
                          : 'bg-[#0A0908] border-[#5E503F]/50 hover:border-[#A9927D]/70'
                      }`}
                    >
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <button
                          type="button"
                          onClick={() =>
                            setSelectedEqId((prev) => (prev === eq.equipmentId ? null : eq.equipmentId))
                          }
                          className="text-left min-w-0 flex-1 cursor-pointer"
                        >
                          <div className="flex flex-wrap items-center gap-2 font-mono-tabular text-[11px]">
                            <span className="text-[#F2F4F3] font-semibold">{eq.assetCode}</span>
                            <span className="text-[#A9927D]">{eq.equipmentType}</span>
                            <span className="px-1.5 py-0.5 rounded bg-[#12100E] border border-[#C68B45]/45 text-[#C68B45] text-[10px]">
                              {eq.dataSource}
                            </span>
                          </div>
                          <p className="mt-1 font-display text-sm font-semibold text-[#F2F4F3]">
                            {eq.equipmentName}
                          </p>
                          <p className="mt-0.5 text-xs text-[#8A7A68]">
                            {eq.manufacturer} · {eq.model} · {eq.installationLocation}
                          </p>
                        </button>

                        <div className="flex items-center gap-2 shrink-0">
                          <select
                            aria-label={`Operational status for ${eq.equipmentName}`}
                            value={eq.operationalStatus}
                            disabled={statusUpdatingId === eq.equipmentId}
                            onChange={(e) =>
                              handleQuickStatusChange(
                                eq,
                                e.target.value as SavedEquipmentRecord['operationalStatus']
                              )
                            }
                            className="bg-[#12100E] border border-[#5E503F]/60 rounded px-2 py-1 font-mono-tabular text-[10px] uppercase text-[#6B9E78] cursor-pointer disabled:opacity-50"
                          >
                            <option value="operational">operational</option>
                            <option value="warning">warning</option>
                            <option value="critical">critical</option>
                            <option value="maintenance">maintenance</option>
                            <option value="offline">offline</option>
                          </select>
                          <button
                            type="button"
                            onClick={() => openEditForm(eq)}
                            className="p-1.5 rounded bg-[#12100E] border border-[#5E503F]/60 text-[#A9927D] hover:text-[#F2F4F3] hover:border-[#A9927D] cursor-pointer"
                            title="Edit equipment record"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>

                      {selectedSavedEq?.equipmentId === eq.equipmentId && (
                        <div className="mt-3 pt-3 border-t border-[#5E503F]/45 space-y-3">
                          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 font-mono-tabular text-[11px] text-[#A9927D]">
                            <div>
                              <span className="text-[#8A7A68] block">EQUIPMENT ID</span>
                              <span className="text-[#F2F4F3] break-all">{eq.equipmentId}</span>
                            </div>
                            <div>
                              <span className="text-[#8A7A68] block">CREATED</span>
                              <span className="text-[#F2F4F3]">
                                {new Date(eq.createdAt).toLocaleDateString()}
                              </span>
                            </div>
                            <div>
                              <span className="text-[#8A7A68] block">UPDATED</span>
                              <span className="text-[#F2F4F3]">
                                {new Date(eq.updatedAt).toLocaleString()}
                              </span>
                            </div>
                          </div>

                          {/* Phase 3: Latest Stored Reading from GET /api/equipment/:id/latest */}
                          <div className="p-3 bg-[#12100E] border border-[#5E503F]/50 rounded space-y-2">
                            <div className="flex flex-wrap items-center justify-between gap-2 font-mono-tabular text-[10px]">
                              <span className="uppercase tracking-wider text-[#A9927D]">
                                Latest Valid Reading (/api/equipment/:id/latest)
                              </span>
                              {selectedLatest?.freshness && (
                                <span
                                  className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded border ${
                                    selectedLatest.freshness.isStale
                                      ? 'border-[#C68B45]/50 text-[#C68B45] bg-[#C68B45]/10'
                                      : 'border-[#6B9E78]/45 text-[#6B9E78] bg-[#6B9E78]/10'
                                  }`}
                                >
                                  <Clock className="w-3 h-3" />
                                  {selectedLatest.freshness.isStale ? 'STALE' : 'RECENT'}
                                </span>
                              )}
                            </div>

                            {selectedLatestLoading ? (
                              <p className="font-mono-tabular text-[11px] text-[#A9927D]">
                                Fetching latest stored reading...
                              </p>
                            ) : selectedLatestError ? (
                              <p className="text-[11px] text-[#E07A86]">{selectedLatestError}</p>
                            ) : !selectedLatest?.latest ? (
                              <p className="text-[11px] text-[#A9927D]">
                                No stored telemetry ingested yet for this unit. Open Monitoring &amp; 3D Twin to submit a validated reading.
                              </p>
                            ) : (
                              <div className="space-y-1.5 font-mono-tabular text-[11px]">
                                <div className="flex flex-wrap items-center gap-2">
                                  <span
                                    className={`px-1.5 py-0.5 rounded border text-[10px] ${
                                      selectedLatest.latest.dataSource === 'SIMULATED'
                                        ? 'border-[#C68B45]/50 bg-[#C68B45]/12 text-[#C68B45]'
                                        : 'border-[#A9927D]/50 bg-[#A9927D]/10 text-[#A9927D]'
                                    }`}
                                  >
                                    {selectedLatest.latest.dataSource}
                                  </span>
                                  <span className="text-[#A9927D]">
                                    {new Date(selectedLatest.latest.timestamp).toLocaleString()}
                                  </span>
                                  <span className="text-[#6B9E78]">{selectedLatest.latest.validationStatus}</span>
                                </div>
                                {selectedLatest.latest.readings && (
                                  <div className="flex flex-wrap gap-2 pt-1">
                                    {Object.entries(selectedLatest.latest.readings).map(([k, v]) => (
                                      <span
                                        key={k}
                                        className="px-2 py-0.5 rounded bg-[#0A0908] border border-[#5E503F]/50 text-[#F2F4F3]"
                                      >
                                        {k}:{' '}
                                        {typeof v === 'object' && v !== null
                                          ? JSON.stringify(v)
                                          : String(v)}{' '}
                                        {selectedLatest.latest?.units?.[k] || ''}
                                      </span>
                                    ))}
                                  </div>
                                )}
                                {selectedLatest.freshness && (
                                  <p className="text-[10px] text-[#8A7A68]">
                                    {selectedLatest.freshness.freshnessNotice}
                                  </p>
                                )}
                              </div>
                            )}
                          </div>

                          {/* Phase 4: Monitoring Agent & Fault Detection Agent Control Panel */}
                          <div className="p-3 bg-[#12100E] border border-[#5E503F]/60 rounded space-y-2.5">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <span className="font-mono-tabular text-[10px] uppercase tracking-wider text-[#A9927D] inline-flex items-center gap-1.5">
                                <Activity className="w-3.5 h-3.5" />
                                Phase 4 · Monitoring &amp; Fault Detection Agents
                              </span>
                              <div className="flex flex-wrap items-center gap-2">
                                <label className="inline-flex items-center gap-1.5 text-[10px] font-mono-tabular text-[#A9927D] cursor-pointer">
                                  <input
                                    type="checkbox"
                                    checked={includeAiExplain}
                                    onChange={(e) => setIncludeAiExplain(e.target.checked)}
                                    className="accent-[#49111C]"
                                  />
                                  Gemini Explanation
                                </label>
                                <button
                                  type="button"
                                  disabled={monitoringRunBusy || faultDetectBusy}
                                  onClick={() => handleRunMonitoring(eq.equipmentId)}
                                  className="ff-btn-secondary px-2.5 py-1 text-[11px] font-mono-tabular disabled:opacity-50"
                                >
                                  {monitoringRunBusy ? 'Running...' : 'Run Monitoring'}
                                </button>
                                <button
                                  type="button"
                                  disabled={monitoringRunBusy || faultDetectBusy}
                                  onClick={() => handleRunFaultDetection(eq.equipmentId)}
                                  className="ff-btn-primary px-2.5 py-1 text-[11px] disabled:opacity-50"
                                >
                                  {faultDetectBusy ? 'Evaluating...' : 'Run Fault Detection'}
                                </button>
                              </div>
                            </div>

                            {agentError && (
                              <div className="p-2 rounded bg-[#49111C]/40 border border-[#C84B59]/55 text-[11px] text-[#E07A86]">
                                {agentError}
                              </div>
                            )}

                            {monitoringLoading ? (
                              <p className="font-mono-tabular text-[11px] text-[#A9927D]">
                                Loading latest Monitoring Agent snapshot from Firestore...
                              </p>
                            ) : !monitoringResult ? (
                              <p className="text-[11px] text-[#A9927D]">
                                No monitoring evaluation saved yet for this unit. Click <strong className="text-[#F2F4F3]">Run Monitoring</strong> or <strong className="text-[#F2F4F3]">Run Fault Detection</strong> to evaluate stored Firestore telemetry.
                              </p>
                            ) : (
                              <div className="space-y-2 font-mono-tabular text-[11px]">
                                <div className="flex flex-wrap items-center gap-2">
                                  <span
                                    className={`px-1.5 py-0.5 rounded border text-[10px] font-semibold ${
                                      monitoringResult.monitoringStatus === 'ABNORMAL'
                                        ? 'border-[#C84B59]/55 bg-[#49111C]/40 text-[#E07A86]'
                                        : monitoringResult.monitoringStatus === 'NOMINAL'
                                          ? 'border-[#6B9E78]/45 bg-[#6B9E78]/10 text-[#6B9E78]'
                                          : 'border-[#C68B45]/50 bg-[#C68B45]/10 text-[#C68B45]'
                                    }`}
                                  >
                                    {monitoringResult.monitoringStatus}
                                  </span>
                                  <span className="px-1.5 py-0.5 rounded bg-[#0A0908] border border-[#5E503F]/50 text-[10px] text-[#A9927D]">
                                    QUALITY: {monitoringResult.dataQualityStatus}
                                  </span>
                                  <span
                                    className={`px-1.5 py-0.5 rounded border text-[10px] ${
                                      monitoringResult.dataSource === 'SIMULATED'
                                        ? 'border-[#C68B45]/50 bg-[#C68B45]/12 text-[#C68B45]'
                                        : 'border-[#A9927D]/45 bg-[#A9927D]/10 text-[#A9927D]'
                                    }`}
                                  >
                                    SOURCE: {monitoringResult.dataSource}
                                  </span>
                                  <span className="text-[10px] text-[#8A7A68]">
                                    Monitored {new Date(monitoringResult.monitoringTimestamp).toLocaleString()}
                                  </span>
                                </div>

                                {monitoringResult.observedConditions.length > 0 && (
                                  <div className="space-y-1">
                                    {monitoringResult.observedConditions.slice(0, 5).map((cond, idx) => (
                                      <div
                                        key={`${cond.metric}-${idx}`}
                                        className="flex flex-wrap items-center justify-between gap-2 px-2 py-1 rounded bg-[#0A0908] border border-[#5E503F]/45 text-[10px]"
                                      >
                                        <span className="text-[#F2F4F3]">
                                          {cond.metric}: <strong>{String(cond.value)}</strong> {cond.unit}
                                          {cond.specReference ? ` (${cond.specReference})` : ''}
                                        </span>
                                        <span
                                          className={
                                            cond.status === 'OUT_OF_SPEC' || cond.status === 'STATUS_ALERT'
                                              ? 'text-[#E07A86] font-semibold'
                                              : cond.status === 'APPROACHING_SPEC'
                                                ? 'text-[#C68B45]'
                                                : cond.status === 'WITHIN_SPEC'
                                                  ? 'text-[#6B9E78]'
                                                  : 'text-[#A9927D]'
                                          }
                                        >
                                          {cond.status}
                                        </span>
                                      </div>
                                    ))}
                                  </div>
                                )}

                                {monitoringResult.detectedChanges.filter((c) => c.isUnusual).length > 0 && (
                                  <div className="p-2 rounded bg-[#C68B45]/10 border border-[#C68B45]/45 text-[10px] text-[#C68B45] space-y-0.5">
                                    <p className="font-semibold uppercase">Unusual Baseline Changes</p>
                                    {monitoringResult.detectedChanges
                                      .filter((c) => c.isUnusual)
                                      .map((ch) => (
                                        <p key={ch.metric}>
                                          {ch.metric}: {ch.previousValue} → {ch.currentValue} (Δ{ch.delta}, mean {ch.baselineMean})
                                        </p>
                                      ))}
                                  </div>
                                )}

                                {monitoringResult.missingMeasurements.length > 0 && (
                                  <p className="text-[10px] text-[#A9927D]">
                                    Missing measurements (not estimated): {monitoringResult.missingMeasurements.join(', ')}
                                  </p>
                                )}

                                {monitoringResult.missingSpecifications.length > 0 && (
                                  <p className="text-[10px] text-[#C68B45]">
                                    Unconfigured OEM specs: {monitoringResult.missingSpecifications.join(', ')}
                                  </p>
                                )}
                              </div>
                            )}

                            {lastFaultRun && (
                              <div className="p-2.5 rounded bg-[#0A0908] border border-[#5E503F]/60 space-y-1 text-[11px]">
                                <div className="flex flex-wrap items-center justify-between gap-2 font-mono-tabular text-[10px]">
                                  <span className="text-[#A9927D] font-semibold">
                                    HANDOFF RESULT: {lastFaultRun.outcomeCode}
                                  </span>
                                  <span className="text-[#8A7A68]">
                                    Created {lastFaultRun.createdCount} · Deduplicated/Updated {lastFaultRun.updatedCount}
                                  </span>
                                </div>
                                <p className="text-[#F2F4F3]">{lastFaultRun.summary}</p>
                                {lastFaultRun.aiNotice && (
                                  <p className="text-[10px] text-[#8A7A68]">{lastFaultRun.aiNotice}</p>
                                )}
                              </div>
                            )}
                          </div>

                          {/* Phase 5: Diagnostic Intelligence + Technician Guidance Panel */}
                          <Phase5DiagnosticsPanel
                            equipmentId={eq.equipmentId}
                            equipmentName={eq.equipmentName}
                            equipmentFaultEvents={savedFaultEvents.filter(
                              (f) => f.equipmentId === eq.equipmentId
                            )}
                            requestedFaultEventId={requestedDiagFaultId}
                            onClearRequestedFault={() => setRequestedDiagFaultId(null)}
                          />

                          {/* Phase 6: Maintenance Agent & Human-Approved Work Orders Handoff */}
                          <div className="p-3 rounded bg-[#0A0908] border border-[#5E503F]/50 flex flex-wrap items-center justify-between gap-2">
                            <div className="text-[11px] text-[#A9927D]">
                              <span className="font-mono-tabular uppercase tracking-wider text-[#F2F4F3] font-semibold">
                                Step 5 · Maintenance Agent Handoff:
                              </span>{' '}
                              Turn verified diagnostics &amp; recurring fault history for{' '}
                              <span className="text-[#F2F4F3] font-medium">{eq.equipmentName}</span> into
                              human-reviewed preventive recommendations and work orders.
                            </div>
                            <button
                              type="button"
                              onClick={() => onNavigate('maintenance')}
                              className="ff-btn-secondary px-3 py-1.5 text-xs whitespace-nowrap"
                            >
                              Open Maintenance Agent &amp; Work Orders &rarr;
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </>
          )}
        </div>

        {/* Stored Fault Events History (Firestore /api/fault-events + PATCH status) */}
        <div className="lg:col-span-5 ff-panel p-5 space-y-4">
          <div className="flex items-center justify-between pb-3 border-b border-[#5E503F]/45">
            <div>
              <h2 className="font-display text-base font-semibold text-[#F2F4F3] flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 text-[#C68B45]" />
                Fault Detection Events (Firestore)
              </h2>
              <p className="mt-0.5 text-xs text-[#8A7A68]">
                Backed by <code className="font-mono-tabular text-[#A9927D]">/api/fault-events</code> · Click any event for evidence &amp; status
              </p>
            </div>
            <span className="font-mono-tabular text-xs text-[#A9927D]">{savedFaultEvents.length}</span>
          </div>

          {!isAuthenticated ? (
            <p className="text-xs text-[#A9927D] py-4">
              Sign in with Google to view persisted fault events and run Monitoring &amp; Fault Detection Agents.
            </p>
          ) : cloudLoading && savedFaultEvents.length === 0 ? (
            <p className="font-mono-tabular text-xs text-[#A9927D] py-4">Loading stored fault events...</p>
          ) : savedFaultEvents.length === 0 ? (
            <div className="py-6 text-center rounded-md border border-dashed border-[#5E503F]/60 text-xs text-[#A9927D]">
              No fault events recorded in Firestore yet. Select a saved equipment unit on the left and click <strong className="text-[#F2F4F3]">Run Fault Detection</strong>.
            </div>
          ) : (
            <div className="space-y-2.5 max-h-[540px] overflow-y-auto pr-1">
              {savedFaultEvents.slice(0, 15).map((fe) => {
                const isExpanded = expandedFaultId === fe.faultId;
                const detail = isExpanded && expandedFaultDetail ? expandedFaultDetail : fe;
                const sevUpper = String(detail.severity || 'MEDIUM').toUpperCase();
                const statusLabel = (detail.eventStatus || detail.status || 'OBSERVED').toUpperCase();
                const isTerminal = statusLabel === 'RESOLVED' || statusLabel === 'FALSE_POSITIVE';
                const sevStyle =
                  sevUpper === 'CRITICAL'
                    ? 'text-[#E07A86] border-[#C84B59]/55 bg-[#49111C]/45'
                    : sevUpper === 'HIGH'
                      ? 'text-[#E07A86] border-[#C84B59]/45 bg-[#49111C]/30'
                      : sevUpper === 'MEDIUM'
                        ? 'text-[#C68B45] border-[#C68B45]/50 bg-[#C68B45]/10'
                        : 'text-[#A9927D] border-[#5E503F]/60 bg-[#181412]';

                return (
                  <div
                    key={fe.faultId}
                    className={`p-3 rounded-md bg-[#0A0908] border transition-colors space-y-2 ${
                      isExpanded ? 'border-[#A9927D]' : 'border-[#5E503F]/50'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => handleToggleFaultExpand(fe)}
                      className="w-full text-left space-y-1 cursor-pointer"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2 font-mono-tabular text-[10px]">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className={`px-1.5 py-0.5 rounded border font-semibold ${sevStyle}`}>
                            {sevUpper}
                          </span>
                          <span className="px-1.5 py-0.5 rounded bg-[#12100E] border border-[#5E503F]/50 text-[#F2F4F3]">
                            {statusLabel}
                          </span>
                          {(detail.observationCount || 1) > 1 && (
                            <span className="px-1.5 py-0.5 rounded bg-[#181412] text-[#A9927D]">
                              ×{detail.observationCount} obs
                            </span>
                          )}
                        </div>
                        <div className="flex items-center gap-1.5">
                          <span
                            className={
                              detail.dataSource === 'SIMULATED' ? 'text-[#C68B45]' : 'text-[#A9927D]'
                            }
                          >
                            {detail.dataSource || 'SIMULATED'}
                          </span>
                          {isExpanded ? (
                            <ChevronUp className="w-3.5 h-3.5 text-[#A9927D]" />
                          ) : (
                            <ChevronDown className="w-3.5 h-3.5 text-[#A9927D]" />
                          )}
                        </div>
                      </div>
                      <p className="text-xs font-semibold text-[#F2F4F3]">
                        {detail.faultCategory}
                      </p>
                      <p className="text-[11px] text-[#A9927D] leading-relaxed">
                        {detail.observation || detail.description}
                      </p>
                      <p className="font-mono-tabular text-[10px] text-[#8A7A68]">
                        {detail.equipmentName || detail.assetCode || detail.equipmentId}
                        {detail.detectionMethod ? ` · ${detail.detectionMethod}` : ''}
                        {' · '}
                        {new Date(detail.lastObservedAt || detail.detectedAt || detail.createdAt).toLocaleString()}
                      </p>
                    </button>

                    {isExpanded && (
                      <div className="pt-2.5 border-t border-[#5E503F]/45 space-y-2.5 text-[11px]">
                        {detail.safetyGuidance && (sevUpper === 'CRITICAL' || sevUpper === 'HIGH') && (
                          <div className="p-2.5 rounded bg-[#49111C]/40 border border-[#C84B59]/55 text-[#F2F4F3] flex items-start gap-2">
                            <ShieldAlert className="w-4 h-4 text-[#E07A86] shrink-0 mt-0.5" />
                            <span>{detail.safetyGuidance}</span>
                          </div>
                        )}

                        {detail.supportingEvidence && detail.supportingEvidence.length > 0 && (
                          <div>
                            <p className="font-mono-tabular text-[10px] uppercase text-[#A9927D] mb-1">
                              Supporting Evidence
                            </p>
                            <ul className="list-disc pl-4 space-y-0.5 text-[#A9927D]">
                              {detail.supportingEvidence.map((ev, i) => (
                                <li key={i}>{ev}</li>
                              ))}
                            </ul>
                          </div>
                        )}

                        {detail.aiInterpretation && (
                          <div className="p-2.5 rounded bg-[#12100E] border border-[#5E503F]/50 space-y-1">
                            <p className="font-mono-tabular text-[10px] uppercase text-[#A9927D]">
                              Gemini Pattern Interpretation ({detail.aiInterpretation.modelUsed})
                            </p>
                            <p className="text-[#F2F4F3]">{detail.aiInterpretation.summary}</p>
                            <p className="text-[#A9927D]">{detail.aiInterpretation.patternExplanation}</p>
                            <p className="text-[10px] text-[#8A7A68]">{detail.aiInterpretation.disclaimer}</p>
                          </div>
                        )}

                        {detail.limitations && detail.limitations.length > 0 && (
                          <div>
                            <p className="font-mono-tabular text-[10px] uppercase text-[#C68B45] mb-1">
                              Limitations
                            </p>
                            <ul className="list-disc pl-4 space-y-0.5 text-[#A9927D]">
                              {detail.limitations.map((lim, i) => (
                                <li key={i}>{lim}</li>
                              ))}
                            </ul>
                          </div>
                        )}

                        {detail.resolutionEvidence && (
                          <p className="font-mono-tabular text-[10px] text-[#6B9E78]">
                            Resolution Evidence: {detail.resolutionEvidence}
                          </p>
                        )}

                        {fe.sourceCollection !== 'anomalies' && (
                          <div className="flex flex-wrap items-center justify-between gap-2 p-2.5 rounded bg-[#12100E] border border-[#5E503F]/55">
                            <div>
                              <p className="font-mono-tabular text-[10px] uppercase text-[#A9927D]">
                                Phase 5 — Diagnostic &amp; Troubleshooting Handoff
                              </p>
                              <p className="text-[10px] text-[#8A7A68]">
                                Open this fault event in Diagnostic Intelligence &amp; Technician Guidance.
                              </p>
                            </div>
                            <button
                              type="button"
                              onClick={() => {
                                setSelectedEqId(fe.equipmentId);
                                setRequestedDiagFaultId(fe.faultId);
                              }}
                              className="ff-btn-primary px-2.5 py-1.5 text-[11px]"
                            >
                              Run Diagnostic
                            </button>
                          </div>
                        )}

                        {!isTerminal && fe.sourceCollection !== 'anomalies' && (
                          <div className="p-2.5 rounded bg-[#12100E] border border-[#5E503F]/50 space-y-2">
                            <p className="font-mono-tabular text-[10px] uppercase text-[#A9927D]">
                              Update Event Status (PATCH /api/fault-events/:faultId/status)
                            </p>
                            <div className="flex flex-wrap items-center gap-2">
                              <select
                                value={faultNextStatus}
                                onChange={(e) => setFaultNextStatus(e.target.value as FaultEventStatus)}
                                className="bg-[#0A0908] border border-[#5E503F]/60 rounded px-2 py-1 font-mono-tabular text-[11px] text-[#F2F4F3]"
                              >
                                <option value="INVESTIGATING">INVESTIGATING</option>
                                <option value="ESCALATED">ESCALATED</option>
                                <option value="RESOLVED">RESOLVED (evidence required)</option>
                                <option value="FALSE_POSITIVE">FALSE_POSITIVE</option>
                              </select>
                              <button
                                type="button"
                                disabled={faultStatusBusyId === fe.faultId}
                                onClick={() => handleUpdateFaultStatus(fe.faultId)}
                                className="ff-btn-primary px-2.5 py-1 text-[11px] disabled:opacity-50"
                              >
                                {faultStatusBusyId === fe.faultId ? 'Updating...' : 'Apply Status'}
                              </button>
                            </div>
                            <input
                              type="text"
                              value={faultStatusReason}
                              onChange={(e) => setFaultStatusReason(e.target.value)}
                              placeholder="Optional reason / dispatch note"
                              className="w-full bg-[#0A0908] border border-[#5E503F]/60 rounded px-2 py-1 text-[11px] text-[#F2F4F3]"
                            />
                            {faultNextStatus === 'RESOLVED' && (
                              <input
                                type="text"
                                value={faultResolutionEvidence}
                                onChange={(e) => setFaultResolutionEvidence(e.target.value)}
                                placeholder="Required supporting resolution evidence (min 8 chars)..."
                                className="w-full bg-[#0A0908] border border-[#C68B45]/55 rounded px-2 py-1 text-[11px] text-[#F2F4F3]"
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

      {/* Predictive Insights Snapshot */}
      <div className="ff-panel p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[#5E503F]/45">
          <div className="flex items-center gap-2">
            <BarChart3 className="w-4 h-4 text-[#A9927D]" />
            <h2 className="font-display text-base font-semibold text-[#F2F4F3]">
              Predictive Insights Snapshot
            </h2>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('analytics')}
            className="text-xs text-[#A9927D] hover:text-[#F2F4F3] inline-flex items-center gap-1 cursor-pointer"
          >
            Open Predictive Analytics <ArrowUpRight className="w-3.5 h-3.5" />
          </button>
        </div>

        {!isAuthenticated ? (
          <p className="text-xs text-[#A9927D]">
            Sign in with Google to view persisted Phase 9 predictive maintenance forecasts computed from stored Firestore telemetry trends and OEM limits.
          </p>
        ) : predictiveInsights.length === 0 ? (
          <div className="p-4 rounded-md bg-[#0A0908] border border-dashed border-[#5E503F]/60 flex flex-wrap items-center justify-between gap-3 text-xs text-[#A9927D]">
            <span>No predictive insights stored yet. Run an equipment health assessment in Predictive Analytics.</span>
            <button
              type="button"
              onClick={() => onNavigate('analytics')}
              className="ff-btn-secondary px-3 py-1.5 text-xs"
            >
              Launch Health Assessment
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            {predictiveInsights.slice(0, 3).map((ins) => (
              <div key={ins.insightId} className="p-3.5 rounded-md bg-[#0A0908] border border-[#5E503F]/50 space-y-2">
                <div className="flex items-center justify-between gap-2 font-mono-tabular text-[10px]">
                  <span className="text-[#A9927D] inline-flex items-center gap-1">
                    <Sparkles className="w-3 h-3" />
                    {ins.equipmentId.slice(0, 12)}
                  </span>
                  <StatusBadge
                    label={ins.outcome.replace(/_/g, ' ')}
                    tone={ins.outcome === 'CONDITION_STABLE' ? 'nominal' : 'warning'}
                    compact
                  />
                </div>
                <p className="text-xs text-[#F2F4F3] leading-relaxed line-clamp-3">{ins.summary}</p>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
