import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Box,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Cpu,
  Database,
  FileCheck2,
  Filter,
  Pause,
  Play,
  Radio,
  RefreshCw,
  RotateCcw,
  Send,
  ShieldAlert,
  Sliders,
  Sparkles,
  TrendingUp,
  Wrench,
} from 'lucide-react';
import {
  AnalyticsOverviewResponse,
  AnalyticsTimeWindow,
  AnomalyRecord,
  DigitalTwinStatePayload,
  EquipmentAsset,
  EquipmentIntelligenceBundle,
  LatestTelemetryResponse,
  PaginationMeta,
  Phase2DataSource,
  Phase2EquipmentType,
  SavedEquipmentRecord,
  SimulationScenarioId,
  StoredTelemetryRecord,
  TelemetryPoint,
} from '../../types/fieldfix';
import {
  computeDeterministicTrends,
  ILLUSTRATIVE_THRESHOLDS,
  SIMULATION_SCENARIOS,
} from '../../lib/telemetryEngine';
import { getAuthHeader } from '../../lib/firebase';
import {
  assessEquipmentIntelligence,
  fetchAnalyticsOverview,
  fetchDigitalTwinState,
  fetchEquipmentIntelligence,
  fetchEquipmentLatestTelemetry,
  fetchEquipmentTelemetry,
  fetchEquipmentTelemetryHistory,
  postStructuredTelemetry,
} from '../../lib/apiClient';
import { DigitalTwinViewport3D } from '../three/DigitalTwinViewport3D';
import { TelemetryLineChart } from '../charts/TelemetryLineChart';
import { PageHeader } from '../ui/PageHeader';
import { StatusBadge } from '../ui/StatusBadge';

interface MonitoringTwinViewProps {
  assets: EquipmentAsset[];
  selectedAssetId: string;
  selectedComponentId: string;
  activeScenario: SimulationScenarioId;
  simRunning: boolean;
  anomalies: AnomalyRecord[];
  isAuthenticated: boolean;
  savedEquipment: SavedEquipmentRecord[];
  initialViewMode?: 'twin' | 'telemetry';
  onSignIn: () => Promise<void>;
  onSelectAsset: (assetId: string) => void;
  onSelectComponent: (componentId: string) => void;
  onSelectScenario: (scenario: SimulationScenarioId) => void;
  onToggleSim: () => void;
  onResetSim: () => void;
  onManualTelemetrySubmit: (assetId: string, point: TelemetryPoint) => Promise<void>;
  onInvestigateWithAgent: (assetId: string, componentId: string) => void;
  onBack?: () => void;
}

const DEFAULT_ESP32_PAYLOAD = JSON.stringify(
  {
    deviceId: 'ESP32-FIELD-NODE-01',
    assetId: 'bess-01',
    sensors: {
      voltageV: 764.8,
      currentA: 121.4,
      tempC: 53.6,
      cellDeltaMv: 68,
      socPct: 72.5,
      fanRpm: 1320,
    },
  },
  null,
  2
);

function buildSampleReadingsForEquipment(eqType: Phase2EquipmentType): Record<string, unknown> {
  if (eqType === 'Solar PV') {
    return { voltageV: 48.2, currentA: 12.4, powerW: 597.68, panelTemperatureC: 34.5 };
  }
  if (eqType === 'Inverter') {
    return {
      inputVoltageV: 685.0,
      outputVoltageV: 400.2,
      outputCurrentA: 64.5,
      outputPowerW: 44600,
      temperatureC: 51.2,
    };
  }
  if (eqType === 'LFP Battery') {
    return {
      packVoltageV: 51.8,
      packCurrentA: 42.5,
      temperatureC: 31.4,
      stateOfChargePercent: 81.0,
    };
  }
  return {
    packVoltageV: 764.8,
    packCurrentA: 118.2,
    stateOfChargePercent: 76.5,
    cellVoltageSummary: { minCellV: 3.285, maxCellV: 3.318, deltaMv: 33, cellCount: 240 },
    temperatureSummary: { minC: 28.4, maxC: 36.1, avgC: 32.0 },
    bmsStatus: 'BALANCING_NORMAL',
  };
}

function extractChartSeriesFromHistory(
  eqType: Phase2EquipmentType,
  history: StoredTelemetryRecord[]
): Array<{ label: string; color: string; unit: string; values: number[] }> {
  if (history.length === 0) return [];
  const numVal = (rec: StoredTelemetryRecord, key: string, fallback?: number) => {
    const r = rec.readings || {};
    const direct = r[key];
    if (typeof direct === 'number') return direct;
    if (key === 'temperatureSummary.maxC') {
      const ts = r.temperatureSummary as { maxC?: number; avgC?: number } | undefined;
      if (typeof ts?.maxC === 'number') return ts.maxC;
      if (typeof ts?.avgC === 'number') return ts.avgC;
    }
    if (key === 'cellVoltageSummary.deltaMv') {
      const cs = r.cellVoltageSummary as { deltaMv?: number } | undefined;
      if (typeof cs?.deltaMv === 'number') return cs.deltaMv;
    }
    return fallback ?? 0;
  };

  if (eqType === 'Solar PV') {
    return [
      { label: 'PV Voltage', color: '#A9927D', unit: 'V', values: history.map((h) => numVal(h, 'voltageV', h.voltage)) },
      { label: 'Panel Temp', color: '#C84B59', unit: '°C', values: history.map((h) => numVal(h, 'panelTemperatureC', h.temperature)) },
    ];
  }
  if (eqType === 'Inverter') {
    return [
      { label: 'Output Voltage', color: '#A9927D', unit: 'V', values: history.map((h) => numVal(h, 'outputVoltageV', h.voltage)) },
      { label: 'Inverter Temp', color: '#C84B59', unit: '°C', values: history.map((h) => numVal(h, 'temperatureC', h.temperature)) },
    ];
  }
  if (eqType === 'LFP Battery') {
    return [
      { label: 'Pack SoC', color: '#A9927D', unit: '%', values: history.map((h) => numVal(h, 'stateOfChargePercent', h.stateOfCharge)) },
      { label: 'Battery Temp', color: '#C84B59', unit: '°C', values: history.map((h) => numVal(h, 'temperatureC', h.temperature)) },
    ];
  }
  return [
    { label: 'BMS SoC', color: '#A9927D', unit: '%', values: history.map((h) => numVal(h, 'stateOfChargePercent', h.stateOfCharge)) },
    { label: 'Max Temp', color: '#C84B59', unit: '°C', values: history.map((h) => numVal(h, 'temperatureSummary.maxC', h.temperature)) },
  ];
}

export const MonitoringTwinView: React.FC<MonitoringTwinViewProps> = ({
  assets,
  selectedAssetId,
  selectedComponentId,
  activeScenario,
  simRunning,
  anomalies,
  isAuthenticated,
  savedEquipment,
  initialViewMode = 'twin',
  onSignIn,
  onSelectAsset,
  onSelectComponent,
  onSelectScenario,
  onToggleSim,
  onResetSim,
  onManualTelemetrySubmit,
  onInvestigateWithAgent,
  onBack,
}) => {
  const [viewMode, setViewMode] = useState<'twin' | 'telemetry'>(initialViewMode);
  const [sourceTab, setSourceTab] = useState<'simulator' | 'manual' | 'esp32'>('simulator');

  useEffect(() => {
    setViewMode(initialViewMode);
  }, [initialViewMode]);

  // Manual entry state
  const [manualVolt, setManualVolt] = useState('765.0');
  const [manualCurr, setManualCurr] = useState('115.0');
  const [manualTemp, setManualTemp] = useState('49.5');
  const [manualDelta, setManualDelta] = useState('52');
  const [manualFan, setManualFan] = useState('1980');
  const [manualNotes, setManualNotes] = useState('');
  const [manualFeedback, setManualFeedback] = useState<{ ok: boolean; msg: string } | null>(null);

  // ESP32 tester state
  const [espJson, setEspJson] = useState(DEFAULT_ESP32_PAYLOAD);
  const [espStatus, setEspStatus] = useState<{ ok: boolean; msg: string } | null>(null);
  const [espLoading, setEspLoading] = useState(false);

  // Stored Firestore telemetry state
  const [selectedFirestoreEqId, setSelectedFirestoreEqId] = useState<string>('');
  const [sourceFilter, setSourceFilter] = useState<'ALL' | 'NO_SIM' | Phase2DataSource>('ALL');
  const [rangeFilter, setRangeFilter] = useState<'all' | '24h' | '7d'>('all');
  const [pageOffset, setPageOffset] = useState<number>(0);
  const pageLimit = 10;

  const [latestResponse, setLatestResponse] = useState<LatestTelemetryResponse | null>(null);
  const [storedHistory, setStoredHistory] = useState<StoredTelemetryRecord[]>([]);
  const [storedReadings, setStoredReadings] = useState<StoredTelemetryRecord[]>([]);
  const [storedPagination, setStoredPagination] = useState<PaginationMeta | null>(null);
  const [storedLoading, setStoredLoading] = useState(false);
  const [storedError, setStoredError] = useState<string | null>(null);

  // Structured telemetry ingestion form state
  const [ingestSource, setIngestSource] = useState<Phase2DataSource>('SIMULATED');
  const [ingestEventId, setIngestEventId] = useState<string>('');
  const [ingestJson, setIngestJson] = useState<string>('');
  const [ingestBusy, setIngestBusy] = useState<boolean>(false);
  const [ingestFeedback, setIngestFeedback] = useState<{ ok: boolean; msg: string } | null>(null);

  // Equipment Intelligence & Predictive Analytics state
  const [analyticsWindow, setAnalyticsWindow] = useState<AnalyticsTimeWindow>('7d');
  const [customFrom, setCustomFrom] = useState<string>(() =>
    new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString().slice(0, 16)
  );
  const [customTo, setCustomTo] = useState<string>(() => new Date().toISOString().slice(0, 16));
  const [analyticsOverview, setAnalyticsOverview] = useState<AnalyticsOverviewResponse | null>(null);
  const [intelligenceBundle, setIntelligenceBundle] = useState<EquipmentIntelligenceBundle | null>(
    null
  );
  const [twinState, setTwinState] = useState<DigitalTwinStatePayload | null>(null);
  const [intelLoading, setIntelLoading] = useState<boolean>(false);
  const [intelError, setIntelError] = useState<string | null>(null);
  const [persistBusy, setPersistBusy] = useState<boolean>(false);
  const [persistMessage, setPersistMessage] = useState<{ ok: boolean; msg: string } | null>(null);

  const asset = assets.find((a) => a.id === selectedAssetId) || assets[0];
  const selectedComponent =
    asset.components.find((c) => c.id === selectedComponentId) || asset.components[0];

  const activeFirestoreEq = useMemo(() => {
    if (savedEquipment.length === 0) return null;
    if (selectedFirestoreEqId) {
      const explicit = savedEquipment.find((e) => e.equipmentId === selectedFirestoreEqId);
      if (explicit) return explicit;
    }
    return (
      savedEquipment.find((e) => e.equipmentId.startsWith(`${asset.id}_`)) ||
      savedEquipment.find((e) => e.assetCode === asset.assetCode) ||
      savedEquipment[0]
    );
  }, [savedEquipment, selectedFirestoreEqId, asset.id, asset.assetCode]);

  useEffect(() => {
    if (activeFirestoreEq) {
      setIngestJson(JSON.stringify(buildSampleReadingsForEquipment(activeFirestoreEq.equipmentType), null, 2));
      setPageOffset(0);
    }
  }, [activeFirestoreEq?.equipmentId, activeFirestoreEq?.equipmentType]);

  const loadPhase9Intelligence = useCallback(
    async (equipmentId: string) => {
      if (!isAuthenticated || !equipmentId) return;
      setIntelLoading(true);
      setIntelError(null);

      const dataSource =
        sourceFilter === 'SIMULATED' ||
        sourceFilter === 'MANUAL_ENTRY' ||
        sourceFilter === 'INGESTED_PAYLOAD'
          ? sourceFilter
          : undefined;
      const excludeSimulated = sourceFilter === 'NO_SIM' ? true : undefined;
      const fromIso =
        analyticsWindow === 'custom' && customFrom ? new Date(customFrom).toISOString() : undefined;
      const toIso =
        analyticsWindow === 'custom' && customTo ? new Date(customTo).toISOString() : undefined;

      try {
        const [overviewRes, bundleRes, twinRes] = await Promise.all([
          fetchAnalyticsOverview(),
          fetchEquipmentIntelligence(equipmentId, {
            window: analyticsWindow,
            from: fromIso,
            to: toIso,
            dataSource,
            excludeSimulated,
          }),
          fetchDigitalTwinState(equipmentId, { excludeSimulated }),
        ]);
        setAnalyticsOverview(overviewRes);
        setIntelligenceBundle(bundleRes);
        setTwinState(twinRes);
      } catch (err) {
        setIntelError(err instanceof Error ? err.message : 'Unable to load equipment intelligence.');
      } finally {
        setIntelLoading(false);
      }
    },
    [isAuthenticated, analyticsWindow, customFrom, customTo, sourceFilter]
  );

  const loadStoredTelemetry = useCallback(
    async (equipmentId: string) => {
      if (!isAuthenticated || !equipmentId) return;
      setStoredLoading(true);
      setStoredError(null);

      const nowMs = Date.now();
      const from =
        rangeFilter === '24h'
          ? new Date(nowMs - 24 * 60 * 60 * 1000).toISOString()
          : rangeFilter === '7d'
            ? new Date(nowMs - 7 * 24 * 60 * 60 * 1000).toISOString()
            : undefined;
      const dataSource =
        sourceFilter === 'SIMULATED' ||
        sourceFilter === 'MANUAL_ENTRY' ||
        sourceFilter === 'INGESTED_PAYLOAD'
          ? sourceFilter
          : undefined;
      const excludeSimulated = sourceFilter === 'NO_SIM' ? true : undefined;

      try {
        const [latestRes, histRes, pageRes] = await Promise.all([
          fetchEquipmentLatestTelemetry(equipmentId, { dataSource, excludeSimulated }),
          fetchEquipmentTelemetryHistory(equipmentId, {
            from,
            dataSource,
            excludeSimulated,
            limit: 60,
            order: 'asc',
          }),
          fetchEquipmentTelemetry(equipmentId, {
            from,
            dataSource,
            excludeSimulated,
            limit: pageLimit,
            offset: pageOffset,
            order: 'desc',
          }),
        ]);
        setLatestResponse(latestRes);
        setStoredHistory(histRes.history);
        setStoredReadings(pageRes.telemetry);
        setStoredPagination(pageRes.pagination);
      } catch (err) {
        setStoredError(err instanceof Error ? err.message : 'Unable to load stored telemetry.');
      } finally {
        setStoredLoading(false);
      }
    },
    [isAuthenticated, rangeFilter, sourceFilter, pageOffset]
  );

  useEffect(() => {
    if (isAuthenticated && activeFirestoreEq?.equipmentId) {
      loadStoredTelemetry(activeFirestoreEq.equipmentId);
      loadPhase9Intelligence(activeFirestoreEq.equipmentId);
    } else {
      setLatestResponse(null);
      setStoredHistory([]);
      setStoredReadings([]);
      setStoredPagination(null);
      setAnalyticsOverview(null);
      setIntelligenceBundle(null);
      setTwinState(null);
    }
  }, [isAuthenticated, activeFirestoreEq?.equipmentId, loadStoredTelemetry, loadPhase9Intelligence]);

  const handlePersistAssessment = async () => {
    if (!activeFirestoreEq) return;
    setPersistBusy(true);
    setPersistMessage(null);
    try {
      const fromIso =
        analyticsWindow === 'custom' && customFrom ? new Date(customFrom).toISOString() : undefined;
      const toIso =
        analyticsWindow === 'custom' && customTo ? new Date(customTo).toISOString() : undefined;
      const excludeSimulated = sourceFilter === 'NO_SIM' ? true : undefined;

      const res = await assessEquipmentIntelligence(activeFirestoreEq.equipmentId, {
        window: analyticsWindow,
        from: fromIso,
        to: toIso,
        excludeSimulated,
        includeAiExplanation: true,
      });
      setIntelligenceBundle({
        equipment: res.equipment,
        analytics: res.analytics,
        healthAssessment: res.healthAssessment,
        predictiveInsight: res.predictiveInsight,
        faultTimeline: res.faultTimeline,
        maintenanceTimeline: res.maintenanceTimeline,
      });
      const overviewRes = await fetchAnalyticsOverview();
      setAnalyticsOverview(overviewRes);
      setPersistMessage({
        ok: true,
        msg: `Saved assessment (${res.assessmentId}) & insight (${res.insightId}) to Firestore.`,
      });
    } catch (err) {
      setPersistMessage({
        ok: false,
        msg: err instanceof Error ? err.message : 'Failed to persist predictive assessment.',
      });
    } finally {
      setPersistBusy(false);
    }
  };

  const assetAnomalies = useMemo(
    () => anomalies.filter((a) => a.assetId === asset.id),
    [anomalies, asset.id]
  );

  const componentAnomalies = useMemo(
    () => assetAnomalies.filter((a) => a.componentId === selectedComponent?.id),
    [assetAnomalies, selectedComponent]
  );

  const trends = useMemo(() => computeDeterministicTrends(asset), [asset]);

  const buildStructuredReadingsFromManual = (
    eqType: Phase2EquipmentType,
    v: number,
    c: number,
    t: number,
    d: number,
    socPct: number
  ): Record<string, unknown> => {
    const powerW = Math.round(v * c * 100) / 100;
    if (eqType === 'Solar PV') {
      return { voltageV: v, currentA: c, powerW, panelTemperatureC: t };
    }
    if (eqType === 'Inverter') {
      return { outputVoltageV: v, outputCurrentA: c, outputPowerW: powerW, temperatureC: t };
    }
    if (eqType === 'LFP Battery') {
      return { packVoltageV: v, packCurrentA: c, temperatureC: t, stateOfChargePercent: socPct };
    }
    return {
      packVoltageV: v,
      packCurrentA: c,
      stateOfChargePercent: socPct,
      cellVoltageSummary: { deltaMv: d },
      temperatureSummary: { maxC: t },
      bmsStatus: 'MANUAL_CHECK',
    };
  };

  const handleStructuredIngest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeFirestoreEq) return;
    setIngestBusy(true);
    setIngestFeedback(null);
    try {
      const parsedReadings = JSON.parse(ingestJson) as Record<string, unknown>;
      const res = await postStructuredTelemetry({
        equipmentId: activeFirestoreEq.equipmentId,
        dataSource: ingestSource,
        timestamp: new Date().toISOString(),
        ...(ingestEventId.trim() ? { eventId: ingestEventId.trim() } : {}),
        readings: parsedReadings,
        notes: `Ingested via Phase 3 Telemetry Workbench (${ingestSource})`,
      });
      await Promise.all([
        loadStoredTelemetry(activeFirestoreEq.equipmentId),
        loadPhase9Intelligence(activeFirestoreEq.equipmentId),
      ]);
      setIngestFeedback({
        ok: true,
        msg: `Stored ${res.telemetry.telemetryId} (${res.telemetry.validationStatus}) — ${res.dataSourceNotice}`,
      });
    } catch (err) {
      setIngestFeedback({
        ok: false,
        msg: err instanceof Error ? err.message : 'Telemetry ingestion failed.',
      });
    } finally {
      setIngestBusy(false);
    }
  };

  const handleManualSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setManualFeedback(null);
    const v = Number(manualVolt);
    const c = Number(manualCurr);
    const t = Number(manualTemp);
    const d = Number(manualDelta) || 0;
    const f = Number(manualFan) || 0;
    if ([v, c, t].some((n) => Number.isNaN(n))) {
      setManualFeedback({
        ok: false,
        msg: 'Enter valid numeric readings for voltage, current, and temperature.',
      });
      return;
    }

    const powerKw = Math.round(((v * c) / 1000) * 10) / 10;
    const timestamp = new Date().toISOString();

    if (isAuthenticated && activeFirestoreEq) {
      try {
        await postStructuredTelemetry({
          equipmentId: activeFirestoreEq.equipmentId,
          timestamp,
          dataSource: 'MANUAL_ENTRY',
          readings: buildStructuredReadingsFromManual(
            activeFirestoreEq.equipmentType,
            v,
            c,
            t,
            d,
            asset.latest.socPct
          ),
          notes: manualNotes.trim() || 'Manual field inspection reading',
        });
        await Promise.all([
          loadStoredTelemetry(activeFirestoreEq.equipmentId),
          loadPhase9Intelligence(activeFirestoreEq.equipmentId),
        ]);
      } catch (err) {
        setManualFeedback({
          ok: false,
          msg: err instanceof Error ? `Validation rejected: ${err.message}` : 'Telemetry API validation failed.',
        });
        return;
      }
    }

    const point: TelemetryPoint = {
      timestamp,
      epochMs: Date.now(),
      provenance: 'manual',
      voltageV: v,
      currentA: c,
      powerKw,
      tempC: t,
      ambientTempC: 27,
      cellDeltaMv: d,
      socPct: asset.latest.socPct,
      fanRpm: f,
      efficiencyPct: asset.latest.efficiencyPct,
      irradianceWm2: asset.latest.irradianceWm2,
      rackTempsC: asset.latest.rackTempsC.map((rt, idx) => (idx === 2 ? t : rt)),
      stringCurrentsA: [c / 2, c / 2],
      notes: manualNotes.trim() || 'Manual field inspection reading',
    };

    await onManualTelemetrySubmit(asset.id, point);
    setManualFeedback({
      ok: true,
      msg:
        isAuthenticated && activeFirestoreEq
          ? `Validated & stored MANUAL_ENTRY reading in Firestore for ${activeFirestoreEq.assetCode} at ${new Date().toLocaleTimeString()}.`
          : `Logged local MANUAL_ENTRY snapshot for ${asset.assetCode} (sign in to persist to Firestore).`,
    });
    setManualNotes('');
  };

  const handleEsp32Test = async () => {
    setEspLoading(true);
    setEspStatus(null);
    try {
      const authHeaders = await getAuthHeader();
      if (!authHeaders.Authorization) {
        setEspStatus({
          ok: false,
          msg: 'Sign in with Google to validate and ingest payloads against the authenticated telemetry endpoint.',
        });
        return;
      }
      const parsed = JSON.parse(espJson);
      const res = await fetch('/api/telemetry/esp32-ingest', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders },
        body: JSON.stringify(parsed),
      });
      const data = await res.json();
      if (!res.ok || !data.valid) {
        const errMsg =
          Array.isArray(data.errors)
            ? data.errors.join(' ')
            : typeof data.error === 'string'
              ? data.error
              : data.error?.message || 'Invalid payload schema.';
        setEspStatus({ ok: false, msg: errMsg });
      } else {
        const pt = data.normalizedPoint as TelemetryPoint;
        if (isAuthenticated && activeFirestoreEq) {
          await postStructuredTelemetry({
            equipmentId: activeFirestoreEq.equipmentId,
            timestamp: pt.timestamp,
            dataSource: 'INGESTED_PAYLOAD',
            readings: buildStructuredReadingsFromManual(
              activeFirestoreEq.equipmentType,
              pt.voltageV,
              pt.currentA,
              pt.tempC,
              pt.cellDeltaMv,
              pt.socPct
            ),
            notes: pt.notes,
          });
          await Promise.all([
            loadStoredTelemetry(activeFirestoreEq.equipmentId),
            loadPhase9Intelligence(activeFirestoreEq.equipmentId),
          ]);
        }
        await onManualTelemetrySubmit(data.assetId, pt);
        onSelectAsset(data.assetId);
        setEspStatus({
          ok: true,
          msg: `Validated & ingested payload for ${data.assetId.toUpperCase()} (dataSource: INGESTED_PAYLOAD). ${data.disclaimer}`,
        });
      }
    } catch (err) {
      setEspStatus({
        ok: false,
        msg: err instanceof Error ? err.message : 'Failed to parse or ingest JSON.',
      });
    } finally {
      setEspLoading(false);
    }
  };

  // Extracted reusable blocks so Twin vs Telemetry focus mode orders them cleanly without duplicating logic
  const digitalTwinSection = (
    <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
      <div className="xl:col-span-8">
        <DigitalTwinViewport3D
          asset={asset}
          selectedComponentId={selectedComponent?.id || ''}
          onSelectComponent={onSelectComponent}
          onSwitchTwinAsset={(id) => onSelectAsset(id)}
          twinState={isAuthenticated && activeFirestoreEq ? twinState : null}
          twinLoading={intelLoading}
          twinOptions={
            isAuthenticated && savedEquipment.length > 0
              ? savedEquipment.map((eq) => ({
                  id: eq.equipmentId,
                  label: `${eq.assetCode} · ${eq.equipmentType}`,
                }))
              : undefined
          }
          activeTwinOptionId={activeFirestoreEq?.equipmentId}
          onSelectTwinOption={(eqId) => {
            setSelectedFirestoreEqId(eqId);
            setPageOffset(0);
          }}
          provenanceLabel={
            twinState?.dataSource ||
            latestResponse?.latest?.dataSource ||
            latestResponse?.dataSource ||
            activeFirestoreEq?.dataSource ||
            asset.provenance.toUpperCase()
          }
        />
      </div>

      <div className="xl:col-span-4 space-y-4">
        {(() => {
          const activeTwinComponents =
            isAuthenticated && twinState?.components && twinState.components.length > 0
              ? twinState.components
              : asset.components.map((c) => ({
                  id: c.id,
                  name: c.name,
                  code: c.code,
                  subsystem: c.subsystem,
                  status: c.status as 'nominal' | 'warning' | 'critical' | 'unavailable',
                  statusLabel: c.status.toUpperCase(),
                  readingLabel: c.currentReadingLabel,
                  specRangeLabel: c.nominalRange,
                }));

          const activeComp =
            activeTwinComponents.find((c) => c.id === selectedComponentId) ||
            activeTwinComponents[0];

          return (
            <>
              <div className="ff-panel rounded-2xl p-5">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono-tabular text-[11px] uppercase tracking-wider text-[#A9927D]">
                    {twinState ? `Synced Twin Component (${twinState.equipmentType})` : 'Selected 3D Component'}
                  </span>
                  <StatusBadge
                    label={activeComp.statusLabel}
                    tone={
                      activeComp.status === 'critical'
                        ? 'critical'
                        : activeComp.status === 'warning'
                          ? 'warning'
                          : activeComp.status === 'unavailable'
                            ? 'neutral'
                            : 'nominal'
                    }
                    compact
                  />
                </div>

                <h2 className="mt-2 font-display text-lg font-bold text-[#F2F4F3]">
                  {activeComp.name}
                </h2>
                <p className="font-mono-tabular text-xs text-[#A9927D] mt-0.5">
                  {activeComp.code} · {activeComp.subsystem}
                </p>

                <div className="mt-4 pt-3 border-t border-[#5E503F]/45 space-y-2.5 text-xs">
                  <div>
                    <span className="font-mono-tabular text-[11px] text-[#8A7A68] block">
                      LATEST READING ({twinState ? twinState.dataSource : asset.provenance.toUpperCase()})
                    </span>
                    <span className="font-mono-tabular text-base font-semibold text-[#F2F4F3]">
                      {activeComp.readingLabel}
                    </span>
                  </div>
                  <div>
                    <span className="font-mono-tabular text-[11px] text-[#8A7A68] block">
                      {twinState ? 'CONFIGURED OEM RANGE' : 'ILLUSTRATIVE DEMO RANGE'}
                    </span>
                    <span className="font-mono-tabular text-xs text-[#A9927D]">
                      {activeComp.specRangeLabel}
                    </span>
                  </div>
                </div>

                {twinState && twinState.activeFaults.length > 0 && (
                  <div className="mt-4 rounded-xl p-3 bg-[#49111C]/45 border border-[#C84B59]/55 space-y-1">
                    <p className="font-mono-tabular text-[11px] uppercase text-[#E07A86] font-semibold">
                      Active Synchronized Fault ({twinState.activeFaultsCount})
                    </p>
                    <p className="text-xs font-semibold text-[#F2F4F3]">
                      {twinState.activeFaults[0].faultCategory} ({twinState.activeFaults[0].severity})
                    </p>
                    <p className="text-[11px] text-[#A9927D]">
                      {twinState.activeFaults[0].observation}
                    </p>
                  </div>
                )}

                {!twinState && componentAnomalies.length > 0 && (
                  <div className="mt-4 rounded-xl p-3 bg-[#49111C]/45 border border-[#C84B59]/55 space-y-1">
                    <p className="font-mono-tabular text-[11px] uppercase text-[#E07A86] font-semibold">
                      Active Component Anomaly
                    </p>
                    {componentAnomalies.map((an) => (
                      <div key={an.id}>
                        <p className="text-xs font-semibold text-[#F2F4F3]">{an.ruleTriggered}</p>
                        <p className="text-[11px] text-[#A9927D] mt-0.5">{an.ruleFormula}</p>
                      </div>
                    ))}
                  </div>
                )}

                <button
                  type="button"
                  onClick={() => onInvestigateWithAgent(asset.id, activeComp.id)}
                  className="ff-btn-primary ff-press min-h-[44px] rounded-xl mt-5 w-full px-4 py-2.5 text-xs inline-flex items-center justify-center gap-2 cursor-pointer"
                >
                  <Cpu className="w-4 h-4" />
                  Investigate Component with AI Agent
                </button>
              </div>

              {/* Component Quick Selector List */}
              <div className="ff-panel rounded-2xl p-4">
                <p className="font-mono-tabular text-[11px] uppercase tracking-wider text-[#A9927D] mb-2.5">
                  Addressable Sub-Components ({activeTwinComponents.length})
                </p>
                <div className="space-y-1.5 max-h-[210px] overflow-y-auto pr-1">
                  {activeTwinComponents.map((comp) => (
                    <button
                      key={comp.id}
                      type="button"
                      onClick={() => onSelectComponent(comp.id)}
                      className={`ff-press w-full min-h-[40px] rounded-xl px-3 py-2 text-left flex items-center justify-between gap-2 text-xs border transition-colors cursor-pointer ${
                        comp.id === activeComp.id
                          ? 'bg-[#49111C]/35 border-[#7A2334] text-[#F2F4F3]'
                          : 'bg-[#0A0908] border-[#5E503F]/50 text-[#A9927D] hover:border-[#A9927D] hover:text-[#F2F4F3]'
                      }`}
                    >
                      <span className="truncate font-medium">{comp.name}</span>
                      <span
                        className={`font-mono-tabular text-[10px] uppercase shrink-0 ${
                          comp.status === 'critical'
                            ? 'text-[#E07A86] font-bold'
                            : comp.status === 'warning'
                              ? 'text-[#C68B45] font-semibold'
                              : comp.status === 'unavailable'
                                ? 'text-[#8A7A68]'
                                : 'text-[#6B9E78]'
                        }`}
                      >
                        {comp.statusLabel}
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            </>
          );
        })()}
      </div>
    </div>
  );

  const telemetryControlAndStoreSection = (
    <>
      {/* Data Source & Scenario Control Bar */}
      <div className="ff-panel rounded-2xl p-5 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-[#5E503F]/45">
          <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar max-w-full pb-1 sm:pb-0">
            {[
              { id: 'simulator' as const, label: 'Physics Simulator (SIMULATED)', icon: Sliders },
              { id: 'manual' as const, label: 'Manual Inspection (MANUAL ENTRY)', icon: Activity },
              { id: 'esp32' as const, label: 'ESP32 JSON Tester (INGESTED PAYLOAD)', icon: Radio },
            ].map((t) => {
              const Icon = t.icon;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setSourceTab(t.id)}
                  className={`ff-press min-h-[42px] rounded-xl px-3.5 py-2 text-xs font-medium inline-flex items-center gap-1.5 border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    sourceTab === t.id
                      ? 'bg-[#49111C] text-[#F2F4F3] border-[#7A2334] font-semibold'
                      : 'bg-[#0A0908] text-[#A9927D] border-[#5E503F]/60 hover:border-[#A9927D] hover:text-[#F2F4F3]'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  {t.label}
                </button>
              );
            })}
          </div>

          {sourceTab === 'simulator' && (
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={onToggleSim}
                className="ff-btn-secondary ff-press min-h-[40px] rounded-xl px-3.5 py-1.5 text-xs inline-flex items-center gap-1.5 cursor-pointer"
              >
                {simRunning ? (
                  <Pause className="w-3.5 h-3.5 text-[#C68B45]" />
                ) : (
                  <Play className="w-3.5 h-3.5 text-[#6B9E78]" />
                )}
                {simRunning ? 'Pause Stream' : 'Resume Stream'}
              </button>
              <button
                type="button"
                onClick={onResetSim}
                className="ff-btn-secondary ff-press min-h-[40px] rounded-xl px-3.5 py-1.5 text-xs inline-flex items-center gap-1.5 cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                Reset Normal
              </button>
            </div>
          )}
        </div>

        {/* TAB 1: PHYSICS SIMULATOR SCENARIO INJECTOR */}
        {sourceTab === 'simulator' && (
          <div className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
              {SIMULATION_SCENARIOS.map((sc) => (
                <button
                  key={sc.id}
                  type="button"
                  onClick={() => onSelectScenario(sc.id)}
                  className={`ff-press rounded-xl p-3.5 text-left border transition-colors cursor-pointer ${
                    activeScenario === sc.id
                      ? 'bg-[#49111C]/35 border-[#7A2334] text-[#F2F4F3]'
                      : 'bg-[#0A0908] border-[#5E503F]/50 text-[#A9927D] hover:border-[#A9927D]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-display text-xs font-semibold text-[#F2F4F3]">
                      {sc.label}
                    </span>
                    {activeScenario === sc.id && (
                      <span className="font-mono-tabular text-[10px] uppercase text-[#E07A86] font-semibold">
                        ACTIVE
                      </span>
                    )}
                  </div>
                  <p className="mt-1 text-[11px] text-[#A9927D] leading-relaxed">{sc.description}</p>
                </button>
              ))}
            </div>
            <p className="font-mono-tabular text-[11px] text-[#8A7A68]">
              {ILLUSTRATIVE_THRESHOLDS.disclaimer}
            </p>
          </div>
        )}

        {/* TAB 2: MANUAL INSPECTION ENTRY */}
        {sourceTab === 'manual' && (
          <form onSubmit={handleManualSubmit} className="space-y-4">
            <p className="text-xs text-[#A9927D]">
              Enter readings collected during a non-invasive site display check for{' '}
              <strong className="text-[#F2F4F3]">{asset.assetCode}</strong>. Stored with explicit{' '}
              <span className="font-mono-tabular text-[#F2F4F3]">MANUAL ENTRY</span> provenance.
            </p>
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
              {[
                { label: 'Voltage (V)', val: manualVolt, set: setManualVolt },
                { label: 'Current (A)', val: manualCurr, set: setManualCurr },
                { label: 'Temperature (°C)', val: manualTemp, set: setManualTemp },
                { label: 'Cell ΔV (mV)', val: manualDelta, set: setManualDelta },
                { label: 'Fan RPM', val: manualFan, set: setManualFan },
              ].map((field) => (
                <label key={field.label} className="block">
                  <span className="font-mono-tabular text-[11px] text-[#A9927D]">{field.label}</span>
                  <input
                    type="number"
                    step="0.1"
                    value={field.val}
                    onChange={(e) => field.set(e.target.value)}
                    className="mt-1 w-full min-h-[42px] rounded-xl bg-[#0A0908] border border-[#5E503F]/60 px-3 py-2 font-mono-tabular text-xs text-[#F2F4F3] focus:outline-none focus:border-[#A9927D]"
                  />
                </label>
              ))}
            </div>
            <div className="flex flex-col sm:flex-row gap-3">
              <input
                type="text"
                placeholder="Optional technician note (e.g. 'Observed from exterior HMI screen')..."
                value={manualNotes}
                onChange={(e) => setManualNotes(e.target.value)}
                className="flex-1 min-h-[42px] rounded-xl bg-[#0A0908] border border-[#5E503F]/60 px-3.5 py-2 text-xs text-[#F2F4F3] placeholder:text-[#8A7A68] focus:outline-none focus:border-[#A9927D]"
              />
              <button
                type="submit"
                className="ff-btn-primary ff-press min-h-[42px] rounded-xl px-5 py-2 text-xs whitespace-nowrap cursor-pointer"
              >
                Record Manual Snapshot
              </button>
            </div>
            {manualFeedback && (
              <p
                className={`font-mono-tabular text-xs ${
                  manualFeedback.ok ? 'text-[#6B9E78]' : 'text-[#E07A86]'
                }`}
              >
                {manualFeedback.msg}
              </p>
            )}
          </form>
        )}

        {/* TAB 3: ESP32 JSON INGESTION TESTER */}
        {sourceTab === 'esp32' && (
          <div className="space-y-3">
            <div className="rounded-xl p-3 bg-[#181412] border border-[#C68B45]/45 text-xs text-[#F2F4F3]">
              <strong className="text-[#C68B45]">Hardware Transparency Notice:</strong> No physical ESP32 microcontroller is connected in this browser session. This tester validates an ESP32-compatible JSON telemetry contract against{' '}
              <code className="font-mono-tabular text-[#A9927D]">POST /api/telemetry/esp32-ingest</code> and tags accepted records as{' '}
              <code className="font-mono-tabular text-[#A9927D]">INGESTED PAYLOAD</code>.
            </div>
            <textarea
              rows={9}
              value={espJson}
              onChange={(e) => setEspJson(e.target.value)}
              className="w-full rounded-xl bg-[#0A0908] border border-[#5E503F]/60 p-3 font-mono-tabular text-xs text-[#F2F4F3] focus:outline-none focus:border-[#A9927D]"
            />
            <div className="flex flex-wrap items-center justify-between gap-3">
              <button
                type="button"
                disabled={espLoading}
                onClick={handleEsp32Test}
                className="ff-btn-primary ff-press min-h-[42px] rounded-xl px-5 py-2.5 text-xs inline-flex items-center gap-2 disabled:opacity-50 cursor-pointer"
              >
                <Send className="w-3.5 h-3.5" />
                {espLoading ? 'Validating Payload...' : 'Validate & Ingest JSON Payload'}
              </button>
              {espStatus && (
                <p
                  className={`rounded-xl font-mono-tabular text-xs ${
                    espStatus.ok
                      ? 'text-[#6B9E78]'
                      : 'text-[#E07A86] bg-[#49111C]/45 border border-[#C84B59]/55 px-3 py-1.5'
                  }`}
                >
                  {espStatus.msg}
                </p>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Firestore Telemetry Engine */}
      <div className="ff-panel rounded-2xl p-5 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-[#5E503F]/45">
          <div>
            <h2 className="font-display text-base font-semibold text-[#F2F4F3] flex items-center gap-2">
              <Database className="w-4 h-4 text-[#A9927D]" />
              Phase 3 Telemetry Ingestion &amp; Historical Store (Cloud Firestore)
            </h2>
            <p className="mt-0.5 text-xs text-[#A9927D]">
              Backed by <code className="font-mono-tabular text-[#F2F4F3]">POST /api/telemetry</code>,{' '}
              <code className="font-mono-tabular text-[#F2F4F3]">GET /api/equipment/:id/latest</code>,{' '}
              <code className="font-mono-tabular text-[#F2F4F3]">/history</code>, and{' '}
              <code className="font-mono-tabular text-[#F2F4F3]">/telemetry</code>
            </p>
          </div>
          {isAuthenticated && savedEquipment.length > 0 && (
            <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
              <select
                value={activeFirestoreEq?.equipmentId || ''}
                onChange={(e) => {
                  setSelectedFirestoreEqId(e.target.value);
                  setPageOffset(0);
                }}
                className="min-h-[40px] rounded-xl bg-[#0A0908] border border-[#5E503F]/60 px-3 py-1.5 text-xs font-mono-tabular text-[#F2F4F3]"
              >
                {savedEquipment.map((eq) => (
                  <option key={eq.equipmentId} value={eq.equipmentId}>
                    {eq.assetCode} — {eq.equipmentType}
                  </option>
                ))}
              </select>
              <select
                aria-label="Filter telemetry by data source"
                value={sourceFilter}
                onChange={(e) => {
                  setSourceFilter(e.target.value as 'ALL' | 'NO_SIM' | Phase2DataSource);
                  setPageOffset(0);
                }}
                className="min-h-[40px] rounded-xl bg-[#0A0908] border border-[#5E503F]/60 px-3 py-1.5 text-xs font-mono-tabular text-[#A9927D]"
              >
                <option value="ALL">All Sources</option>
                <option value="NO_SIM">Non-Simulated Only</option>
                <option value="SIMULATED">SIMULATED Only</option>
                <option value="MANUAL_ENTRY">MANUAL_ENTRY Only</option>
                <option value="INGESTED_PAYLOAD">INGESTED_PAYLOAD Only</option>
              </select>
              <select
                aria-label="Filter telemetry time range"
                value={rangeFilter}
                onChange={(e) => {
                  setRangeFilter(e.target.value as 'all' | '24h' | '7d');
                  setPageOffset(0);
                }}
                className="min-h-[40px] rounded-xl bg-[#0A0908] border border-[#5E503F]/60 px-3 py-1.5 text-xs font-mono-tabular text-[#A9927D]"
              >
                <option value="all">All Time</option>
                <option value="24h">Last 24h</option>
                <option value="7d">Last 7d</option>
              </select>
              <button
                type="button"
                disabled={storedLoading || !activeFirestoreEq}
                onClick={() => activeFirestoreEq && loadStoredTelemetry(activeFirestoreEq.equipmentId)}
                className="ff-btn-secondary ff-press min-h-[40px] rounded-xl px-3 py-1.5 text-xs inline-flex items-center gap-1.5 cursor-pointer"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${storedLoading ? 'animate-spin' : ''}`} />
                Refresh
              </button>
            </div>
          )}
        </div>

        {!isAuthenticated ? (
          <div className="rounded-2xl py-5 px-4 border border-dashed border-[#5E503F]/60 bg-[#0A0908]/60 flex flex-wrap items-center justify-between gap-3">
            <p className="text-xs text-[#A9927D]">
              Sign in with Google to ingest category-validated telemetry readings into Cloud Firestore, query latest freshness, and chart stored history.
            </p>
            <button
              type="button"
              onClick={onSignIn}
              className="ff-btn-primary ff-press min-h-[40px] rounded-xl px-4 py-1.5 text-xs cursor-pointer"
            >
              Sign in with Google
            </button>
          </div>
        ) : !activeFirestoreEq ? (
          <div className="rounded-2xl py-6 text-center border border-dashed border-[#5E503F]/60 text-xs text-[#A9927D]">
            Register an equipment unit in Equipment Registry to enable Firestore telemetry ingestion.
          </div>
        ) : (
          <div className="space-y-5">
            {storedError && (
              <div className="rounded-xl p-3 bg-[#49111C]/45 border border-[#C84B59]/55 text-xs text-[#F2F4F3] flex items-center justify-between gap-2">
                <span>{storedError}</span>
                <button
                  type="button"
                  onClick={() => loadStoredTelemetry(activeFirestoreEq.equipmentId)}
                  className="underline text-[#A9927D] cursor-pointer"
                >
                  Retry
                </button>
              </div>
            )}

            {/* Latest Valid Reading Card + Structured Ingestion Workbench */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
              <div className="lg:col-span-6 rounded-2xl p-4 bg-[#0A0908] border border-[#5E503F]/55 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <span className="font-mono-tabular text-[10px] uppercase tracking-wider text-[#A9927D] block">
                      Latest Valid Reading · {activeFirestoreEq.equipmentType}
                    </span>
                    <h3 className="font-display text-sm font-semibold text-[#F2F4F3]">
                      {activeFirestoreEq.equipmentName} ({activeFirestoreEq.assetCode})
                    </h3>
                  </div>
                  {latestResponse?.freshness && (
                    <StatusBadge
                      label={latestResponse.freshness.isStale ? 'STALE DATA' : 'RECENT'}
                      tone={latestResponse.freshness.isStale ? 'warning' : 'nominal'}
                      compact
                    />
                  )}
                </div>

                {storedLoading && !latestResponse ? (
                  <p className="font-mono-tabular text-xs text-[#A9927D]">Loading latest reading...</p>
                ) : !latestResponse?.latest ? (
                  <p className="rounded text-xs text-[#A9927D] py-3 border border-dashed border-[#5E503F]/60 px-3">
                    {latestResponse?.message || 'No stored telemetry readings for the current filter yet.'}
                  </p>
                ) : (
                  <div className="space-y-3">
                    {latestResponse.latest.dataSource === 'SIMULATED' && (
                      <div className="rounded px-2.5 py-1.5 bg-[#C68B45]/12 border border-dashed border-[#C68B45]/55 font-mono-tabular text-[11px] text-[#C68B45]">
                        SIMULATED DATA — Clearly isolated test reading (not live hardware)
                      </div>
                    )}
                    <div className="flex flex-wrap items-center gap-2 font-mono-tabular text-[11px]">
                      <StatusBadge
                        label={`SOURCE: ${latestResponse.latest.dataSource}`}
                        tone={latestResponse.latest.dataSource === 'SIMULATED' ? 'warning' : 'info'}
                        compact
                      />
                      <span className="text-[#A9927D]">
                        Updated: {new Date(latestResponse.latest.timestamp).toLocaleString()}
                      </span>
                      <StatusBadge
                        label={latestResponse.latest.validationStatus}
                        tone={
                          latestResponse.latest.validationStatus === 'FLAGGED'
                            ? 'critical'
                            : latestResponse.latest.validationStatus === 'VALID_WITH_WARNINGS'
                              ? 'warning'
                              : 'nominal'
                        }
                        compact
                      />
                    </div>

                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 font-mono-tabular text-xs">
                      {Object.entries(latestResponse.latest.readings || {}).map(([key, val]) => (
                        <div key={key} className="rounded-xl p-2.5 bg-[#12100E] border border-[#5E503F]/50">
                          <span className="text-[10px] text-[#8A7A68] block truncate">{key}</span>
                          <span className="text-[#F2F4F3] font-semibold break-all">
                            {typeof val === 'object' && val !== null ? JSON.stringify(val) : String(val)}{' '}
                            <span className="text-[#A9927D] text-[10px]">
                              {latestResponse.latest?.units?.[key] || ''}
                            </span>
                          </span>
                        </div>
                      ))}
                    </div>

                    {latestResponse.freshness && (
                      <p className="font-mono-tabular text-[10px] text-[#8A7A68]">
                        {latestResponse.freshness.freshnessNotice}
                      </p>
                    )}
                    {latestResponse.latest.validationNotes &&
                      latestResponse.latest.validationNotes.length > 0 && (
                        <div className="text-[11px] text-[#C68B45] space-y-0.5">
                          {latestResponse.latest.validationNotes.map((n, i) => (
                            <p key={i}>• {n}</p>
                          ))}
                        </div>
                      )}
                  </div>
                )}
              </div>

              {/* Phase 3 Structured Ingestion Workbench */}
              <form
                onSubmit={handleStructuredIngest}
                className="lg:col-span-6 rounded-2xl p-4 bg-[#0A0908] border border-[#5E503F]/55 space-y-3"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-mono-tabular text-[10px] uppercase tracking-wider text-[#A9927D]">
                    Structured Telemetry Ingestion · POST /api/telemetry
                  </span>
                  <span className="font-mono-tabular text-[10px] text-[#8A7A68]">
                    Category: {activeFirestoreEq.equipmentType}
                  </span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <label className="block">
                    <span className="font-mono-tabular text-[10px] text-[#8A7A68]">dataSource</span>
                    <select
                      value={ingestSource}
                      onChange={(e) => setIngestSource(e.target.value as Phase2DataSource)}
                      className="mt-1 w-full min-h-[40px] rounded-xl bg-[#12100E] border border-[#5E503F]/60 px-2.5 py-1.5 text-xs font-mono-tabular text-[#F2F4F3]"
                    >
                      <option value="SIMULATED">SIMULATED (Demo / Isolated)</option>
                      <option value="MANUAL_ENTRY">MANUAL_ENTRY</option>
                      <option value="INGESTED_PAYLOAD">INGESTED_PAYLOAD</option>
                    </select>
                  </label>
                  <label className="block">
                    <span className="font-mono-tabular text-[10px] text-[#8A7A68]">
                      Optional eventId (Dedupe Key)
                    </span>
                    <input
                      type="text"
                      value={ingestEventId}
                      onChange={(e) => setIngestEventId(e.target.value)}
                      placeholder="e.g. evt-demo-001 (re-submit tests 409)"
                      className="mt-1 w-full min-h-[40px] rounded-xl bg-[#12100E] border border-[#5E503F]/60 px-2.5 py-1.5 text-xs font-mono-tabular text-[#F2F4F3]"
                    />
                  </label>
                </div>
                <textarea
                  rows={5}
                  value={ingestJson}
                  onChange={(e) => setIngestJson(e.target.value)}
                  className="w-full rounded-xl bg-[#12100E] border border-[#5E503F]/60 p-3 font-mono-tabular text-[11px] text-[#F2F4F3]"
                />
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <button
                    type="submit"
                    disabled={ingestBusy}
                    className="ff-btn-primary ff-press min-h-[40px] rounded-xl px-4 py-1.5 text-xs disabled:opacity-50 inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Send className="w-3.5 h-3.5" />
                    {ingestBusy ? 'Ingesting...' : 'Ingest Validated Telemetry'}
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setIngestJson(
                        JSON.stringify(
                          buildSampleReadingsForEquipment(activeFirestoreEq.equipmentType),
                          null,
                          2
                        )
                      )
                    }
                    className="text-[11px] font-mono-tabular text-[#A9927D] hover:text-[#F2F4F3] cursor-pointer"
                  >
                    Reset Category Sample
                  </button>
                </div>
                {ingestFeedback && (
                  <p
                    className={`font-mono-tabular text-[11px] ${
                      ingestFeedback.ok ? 'text-[#6B9E78]' : 'text-[#E07A86]'
                    }`}
                  >
                    {ingestFeedback.msg}
                  </p>
                )}
              </form>
            </div>

            {/* Historical Telemetry Chart */}
            {storedHistory.length >= 2 && (
              <TelemetryLineChart
                title={`Stored Firestore History — ${activeFirestoreEq.equipmentName} (${activeFirestoreEq.equipmentType})`}
                provenanceLabel={`GET /api/equipment/:id/history · ${storedHistory.length} chronological record(s) · Filter: ${sourceFilter}`}
                timestamps={storedHistory.map((h) => h.timestamp)}
                series={extractChartSeriesFromHistory(activeFirestoreEq.equipmentType, storedHistory)}
              />
            )}

            {/* Paginated Stored Telemetry Table + Mobile Cards */}
            {storedLoading && storedReadings.length === 0 ? (
              <p className="font-mono-tabular text-xs text-[#A9927D] py-4">
                Loading stored telemetry from Firestore...
              </p>
            ) : storedReadings.length === 0 ? (
              <div className="rounded-2xl py-6 text-center border border-dashed border-[#5E503F]/60 text-xs text-[#A9927D]">
                No stored Firestore telemetry readings match the selected filters for{' '}
                {activeFirestoreEq.equipmentName}. Use the ingestion form above to record a validated sample.
              </div>
            ) : (
              <div className="space-y-3">
                {/* Mobile Cards */}
                <div className="md:hidden space-y-2.5">
                  {storedReadings.map((row) => (
                    <div
                      key={row.telemetryId}
                      className="rounded-xl p-3.5 bg-[#0A0908] border border-[#5E503F]/50 space-y-2 font-mono-tabular text-xs"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-[11px] text-[#A9927D]">
                          {new Date(row.timestamp).toLocaleString()}
                        </span>
                        <StatusBadge
                          label={row.validationStatus}
                          tone={
                            row.validationStatus === 'FLAGGED'
                              ? 'critical'
                              : row.validationStatus === 'VALID_WITH_WARNINGS'
                                ? 'warning'
                                : 'nominal'
                          }
                          compact
                        />
                      </div>
                      <div className="flex items-center justify-between">
                        <span className="text-[10px] text-[#8A7A68]">SOURCE</span>
                        <span className="text-[11px] text-[#F2F4F3]">{row.dataSource}</span>
                      </div>
                      <div className="flex flex-wrap gap-1.5 pt-1 border-t border-[#5E503F]/40">
                        {Object.entries(row.readings || {}).map(([k, v]) => (
                          <span
                            key={k}
                            className="rounded px-1.5 py-0.5 bg-[#12100E] border border-[#5E503F]/50 text-[10px] text-[#F2F4F3]"
                          >
                            {k}={typeof v === 'object' && v !== null ? JSON.stringify(v) : String(v)}
                            {row.units?.[k] ? ` ${row.units[k]}` : ''}
                          </span>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>

                {/* Desktop Table */}
                <div className="hidden md:block overflow-x-auto">
                  <table className="w-full text-left text-xs font-mono-tabular">
                    <thead>
                      <tr className="border-b border-[#5E503F]/50 text-[11px] text-[#8A7A68]">
                        <th className="py-2 pr-4">Timestamp</th>
                        <th className="py-2 pr-4">Data Source</th>
                        <th className="py-2 pr-4">Readings (Normalized)</th>
                        <th className="py-2 pr-4">Validation</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#5E503F]/40">
                      {storedReadings.map((row) => (
                        <tr key={row.telemetryId} className="hover:bg-[#181412]">
                          <td className="py-2.5 pr-4 text-[#A9927D] whitespace-nowrap">
                            {new Date(row.timestamp).toLocaleString()}
                          </td>
                          <td className="py-2.5 pr-4 whitespace-nowrap">
                            <StatusBadge
                              label={row.dataSource}
                              tone={row.dataSource === 'SIMULATED' ? 'warning' : 'info'}
                              compact
                            />
                          </td>
                          <td className="py-2.5 pr-4 text-[#F2F4F3]">
                            <div className="flex flex-wrap gap-1.5">
                              {Object.entries(row.readings || {}).map(([k, v]) => (
                                <span
                                  key={k}
                                  className="rounded px-1.5 py-0.5 bg-[#0A0908] border border-[#5E503F]/50 text-[11px]"
                                >
                                  {k}={typeof v === 'object' && v !== null ? JSON.stringify(v) : String(v)}
                                  {row.units?.[k] ? ` ${row.units[k]}` : ''}
                                </span>
                              ))}
                            </div>
                          </td>
                          <td className="py-2.5 pr-4 whitespace-nowrap">
                            <StatusBadge
                              label={row.validationStatus}
                              tone={
                                row.validationStatus === 'FLAGGED'
                                  ? 'critical'
                                  : row.validationStatus === 'VALID_WITH_WARNINGS'
                                    ? 'warning'
                                    : 'nominal'
                              }
                              compact
                            />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                {/* Pagination Bar */}
                {storedPagination && (
                  <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#5E503F]/45 font-mono-tabular text-[11px] text-[#A9927D]">
                    <span className="inline-flex items-center gap-1.5">
                      <Filter className="w-3.5 h-3.5 text-[#A9927D]" />
                      Showing {storedPagination.offset + 1}–
                      {Math.min(storedPagination.offset + storedReadings.length, storedPagination.total)} of{' '}
                      {storedPagination.total} stored record(s)
                    </span>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={pageOffset === 0 || storedLoading}
                        onClick={() => setPageOffset((prev) => Math.max(0, prev - pageLimit))}
                        className="ff-btn-secondary ff-press min-h-[40px] rounded-xl px-3 py-1.5 text-xs disabled:opacity-40 inline-flex items-center gap-1 cursor-pointer"
                      >
                        <ChevronLeft className="w-3.5 h-3.5" /> Prev
                      </button>
                      <button
                        type="button"
                        disabled={!storedPagination.hasMore || storedLoading}
                        onClick={() => setPageOffset((prev) => prev + pageLimit)}
                        className="ff-btn-secondary ff-press min-h-[40px] rounded-xl px-3 py-1.5 text-xs disabled:opacity-40 inline-flex items-center gap-1 cursor-pointer"
                      >
                        Next <ChevronRight className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </div>
    </>
  );

  return (
    <div className="space-y-8">
      <PageHeader
        onBack={onBack}
        eyebrow="Module 04 · Equipment Monitoring, Predictive Analytics & 3D Digital Twin"
        title={asset.name}
        description={`${asset.assetCode} · ${asset.capacityLabel} · PROVENANCE: ${asset.provenance.replace('_', ' ').toUpperCase()}`}
        actions={
          <div className="flex flex-wrap items-center gap-2 max-w-full">
            {/* Focus Switcher */}
            <div className="inline-flex rounded-xl bg-[#0A0908] border border-[#5E503F]/60 p-1">
              <button
                type="button"
                onClick={() => setViewMode('twin')}
                className={`ff-press min-h-[38px] px-3 py-1.5 rounded-lg text-xs font-mono-tabular inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
                  viewMode === 'twin'
                    ? 'bg-[#49111C] text-[#F2F4F3] font-semibold'
                    : 'text-[#A9927D] hover:text-[#F2F4F3]'
                }`}
              >
                <Box className="w-3.5 h-3.5" />
                3D Twin
              </button>
              <button
                type="button"
                onClick={() => setViewMode('telemetry')}
                className={`ff-press min-h-[38px] px-3 py-1.5 rounded-lg text-xs font-mono-tabular inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
                  viewMode === 'telemetry'
                    ? 'bg-[#49111C] text-[#F2F4F3] font-semibold'
                    : 'text-[#A9927D] hover:text-[#F2F4F3]'
                }`}
              >
                <Activity className="w-3.5 h-3.5" />
                Telemetry Stream
              </button>
            </div>

            {/* Asset Selector Pills */}
            <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar max-w-full pb-0.5 sm:pb-0">
              {assets.map((a) => (
                <button
                  key={a.id}
                  type="button"
                  onClick={() => onSelectAsset(a.id)}
                  className={`ff-press min-h-[40px] rounded-xl px-3.5 py-2 text-xs font-mono-tabular border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    a.id === asset.id
                      ? 'bg-[#49111C] text-[#F2F4F3] border-[#7A2334] font-semibold'
                      : 'bg-[#12100E] text-[#A9927D] border-[#5E503F]/60 hover:border-[#A9927D] hover:text-[#F2F4F3]'
                  }`}
                >
                  {a.assetCode}
                </button>
              ))}
            </div>
          </div>
        }
      />

      {viewMode === 'telemetry' ? (
        <>
          {telemetryControlAndStoreSection}
          {digitalTwinSection}
        </>
      ) : (
        <>
          {digitalTwinSection}
          {telemetryControlAndStoreSection}
        </>
      )}

      {/* Phase 9: Equipment Health Intelligence & Time-Window Dashboard */}
      {isAuthenticated && activeFirestoreEq && (
        <div className="ff-panel rounded-2xl p-5 space-y-6">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pb-4 border-b border-[#5E503F]/45">
            <div>
              <p className="font-mono-tabular text-[11px] uppercase tracking-widest text-[#A9927D] flex items-center gap-1.5">
                <TrendingUp className="w-3.5 h-3.5" />
                Phase 9 · Equipment Health &amp; Predictive Maintenance Intelligence
              </p>
              <h2 className="mt-1 font-display text-lg font-bold text-[#F2F4F3]">
                {activeFirestoreEq.equipmentName} ({activeFirestoreEq.assetCode}) —{' '}
                {activeFirestoreEq.equipmentType}
              </h2>
              <p className="mt-0.5 text-xs text-[#A9927D]">
                Backed by <code className="font-mono-tabular text-[#F2F4F3]">/api/analytics/overview</code>,{' '}
                <code className="font-mono-tabular text-[#F2F4F3]">/api/analytics/equipment/:id</code>, and{' '}
                <code className="font-mono-tabular text-[#F2F4F3]">/api/digital-twin/:id</code>
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {(['24h', '7d', '30d', 'custom'] as const).map((win) => (
                <button
                  key={win}
                  type="button"
                  onClick={() => setAnalyticsWindow(win)}
                  className={`ff-press min-h-[40px] rounded-xl px-3.5 py-1.5 text-xs font-mono-tabular border uppercase cursor-pointer ${
                    analyticsWindow === win
                      ? 'bg-[#49111C] text-[#F2F4F3] border-[#7A2334] font-semibold'
                      : 'bg-[#0A0908] text-[#A9927D] border-[#5E503F]/60 hover:border-[#A9927D]'
                  }`}
                >
                  {win}
                </button>
              ))}
              <button
                type="button"
                disabled={persistBusy || !activeFirestoreEq}
                onClick={handlePersistAssessment}
                className="ff-btn-primary ff-press min-h-[40px] rounded-xl px-4 py-1.5 text-xs disabled:opacity-50 inline-flex items-center gap-1.5 cursor-pointer"
              >
                <FileCheck2 className="w-3.5 h-3.5" />
                {persistBusy ? 'Persisting...' : 'Persist Assessment'}
              </button>
              <button
                type="button"
                disabled={intelLoading || !activeFirestoreEq}
                onClick={() => loadPhase9Intelligence(activeFirestoreEq.equipmentId)}
                className="ff-btn-secondary ff-press min-h-[40px] rounded-xl px-3 py-1.5 text-xs inline-flex items-center gap-1 cursor-pointer"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${intelLoading ? 'animate-spin' : ''}`} />
                Sync
              </button>
            </div>
          </div>

          {analyticsWindow === 'custom' && (
            <div className="rounded-xl flex flex-wrap items-end gap-3 p-3.5 bg-[#0A0908] border border-[#5E503F]/55">
              <label className="block text-xs">
                <span className="font-mono-tabular text-[10px] text-[#8A7A68] block">From (Local)</span>
                <input
                  type="datetime-local"
                  value={customFrom}
                  onChange={(e) => setCustomFrom(e.target.value)}
                  className="mt-1 min-h-[40px] rounded-xl bg-[#12100E] border border-[#5E503F]/60 px-3 py-1.5 font-mono-tabular text-xs text-[#F2F4F3]"
                />
              </label>
              <label className="block text-xs">
                <span className="font-mono-tabular text-[10px] text-[#8A7A68] block">To (Local)</span>
                <input
                  type="datetime-local"
                  value={customTo}
                  onChange={(e) => setCustomTo(e.target.value)}
                  className="mt-1 min-h-[40px] rounded-xl bg-[#12100E] border border-[#5E503F]/60 px-3 py-1.5 font-mono-tabular text-xs text-[#F2F4F3]"
                />
              </label>
              <button
                type="button"
                onClick={() => loadPhase9Intelligence(activeFirestoreEq.equipmentId)}
                className="ff-btn-primary ff-press min-h-[40px] rounded-xl px-4 py-1.5 text-xs cursor-pointer"
              >
                Apply Window
              </button>
            </div>
          )}

          {persistMessage && (
            <div
              className={`rounded-xl p-3 border text-xs font-mono-tabular ${
                persistMessage.ok
                  ? 'bg-[#6B9E78]/12 border-[#6B9E78]/45 text-[#6B9E78]'
                  : 'bg-[#49111C]/45 border-[#C84B59]/55 text-[#E07A86]'
              }`}
            >
              {persistMessage.msg}
            </div>
          )}

          {intelError && (
            <div className="rounded-xl p-3 bg-[#49111C]/45 border border-[#C84B59]/55 text-xs text-[#F2F4F3]">
              {intelError}
            </div>
          )}

          {/* Fleet Overview Cards */}
          {analyticsOverview && (
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
              <div className="rounded-xl p-3.5 bg-[#0A0908] border border-[#5E503F]/55">
                <span className="font-mono-tabular text-[10px] uppercase text-[#8A7A68]">
                  Fleet Monitored Assets
                </span>
                <p className="mt-1 font-mono-tabular text-xl font-bold text-[#F2F4F3]">
                  {analyticsOverview.equipmentTotal}
                </p>
                <p className="mt-1 font-mono-tabular text-[10px] text-[#A9927D]">
                  PV:{analyticsOverview.byCategory['Solar PV'] || 0} · INV:
                  {analyticsOverview.byCategory['Inverter'] || 0} · LFP:
                  {analyticsOverview.byCategory['LFP Battery'] || 0} · BMS:
                  {analyticsOverview.byCategory['Battery Management System'] || 0}
                </p>
              </div>
              <div className="rounded-xl p-3.5 bg-[#0A0908] border border-[#5E503F]/55">
                <span className="font-mono-tabular text-[10px] uppercase text-[#8A7A68]">
                  Telemetry Coverage &amp; Source
                </span>
                <p className="mt-1 font-mono-tabular text-xl font-bold text-[#A9927D]">
                  {analyticsOverview.telemetryCoverage.totalReadings} pts
                </p>
                <p className="mt-1 font-mono-tabular text-[10px] text-[#8A7A68]">
                  Fresh:{analyticsOverview.telemetryCoverage.equipmentWithFreshTelemetry} · Stale:
                  {analyticsOverview.telemetryCoverage.equipmentWithStaleTelemetry} · Real/Manual:
                  {analyticsOverview.telemetryCoverage.realOrManualReadingsCount} · Sim:
                  {analyticsOverview.telemetryCoverage.simulatedReadingsCount}
                </p>
              </div>
              <div className="rounded-xl p-3.5 bg-[#0A0908] border border-[#5E503F]/55">
                <span className="font-mono-tabular text-[10px] uppercase text-[#8A7A68]">
                  Active Fleet Faults
                </span>
                <p className="mt-1 font-mono-tabular text-xl font-bold text-[#E07A86]">
                  {analyticsOverview.faultSummary.activeFaultsCount}
                </p>
                <p className="mt-1 font-mono-tabular text-[10px] text-[#A9927D]">
                  Critical: {analyticsOverview.faultSummary.criticalFaultsCount} · Historical Total:{' '}
                  {analyticsOverview.faultSummary.totalFaults}
                </p>
              </div>
              <div className="rounded-xl p-3.5 bg-[#0A0908] border border-[#5E503F]/55">
                <span className="font-mono-tabular text-[10px] uppercase text-[#8A7A68]">
                  Predictive Attention Count
                </span>
                <p className="mt-1 font-mono-tabular text-xl font-bold text-[#C68B45]">
                  {analyticsOverview.attentionPredictiveCount}
                </p>
                <p className="mt-1 font-mono-tabular text-[10px] text-[#A9927D]">
                  Assessments: {analyticsOverview.persistedAssessmentsCount} · Insights:{' '}
                  {analyticsOverview.persistedInsightsCount}
                </p>
              </div>
            </div>
          )}

          {intelligenceBundle && (
            <div className="space-y-6">
              {/* Health Intelligence & Predictive Insight Summary Row */}
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
                <div className="lg:col-span-6 rounded-2xl p-4 bg-[#0A0908] border border-[#5E503F]/55 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-mono-tabular text-[11px] uppercase tracking-wider text-[#A9927D]">
                      Equipment Health Intelligence
                    </span>
                    <StatusBadge
                      label={intelligenceBundle.healthAssessment.overallCondition}
                      tone={
                        intelligenceBundle.healthAssessment.overallCondition === 'CRITICAL_ESCALATION' ||
                        intelligenceBundle.healthAssessment.overallCondition === 'FAULT_DETECTED'
                          ? 'critical'
                          : intelligenceBundle.healthAssessment.overallCondition === 'ATTENTION_REQUIRED' ||
                              intelligenceBundle.healthAssessment.overallCondition ===
                                'INSUFFICIENT_CONFIGURATION'
                            ? 'warning'
                            : intelligenceBundle.healthAssessment.overallCondition === 'DATA_UNAVAILABLE'
                              ? 'neutral'
                              : 'nominal'
                      }
                      compact
                    />
                  </div>

                  {/* Transparent Health Index */}
                  <div className="rounded-xl p-3 bg-[#12100E] border border-[#5E503F]/50 flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <span className="font-mono-tabular text-[10px] uppercase text-[#8A7A68] block">
                        Transparent Operational Health Index
                      </span>
                      <p className="font-mono-tabular text-2xl font-bold text-[#F2F4F3] mt-0.5">
                        {intelligenceBundle.healthAssessment.healthIndex.available &&
                        intelligenceBundle.healthAssessment.healthIndex.score !== null
                          ? `${intelligenceBundle.healthAssessment.healthIndex.score} / 100`
                          : 'Insufficient Inputs'}
                      </p>
                      <p className="text-[11px] text-[#A9927D] mt-0.5">
                        {intelligenceBundle.healthAssessment.healthIndex.label}
                      </p>
                    </div>
                    {intelligenceBundle.healthAssessment.healthIndex.available && (
                      <div className="font-mono-tabular text-[10px] text-[#A9927D] space-y-0.5 text-right">
                        <p>
                          Spec:{' '}
                          {intelligenceBundle.healthAssessment.healthIndex.componentBreakdown.specComplianceScore}
                          /{intelligenceBundle.healthAssessment.healthIndex.weightsUsed.specCompliance}
                        </p>
                        <p>
                          Faults:{' '}
                          {intelligenceBundle.healthAssessment.healthIndex.componentBreakdown.faultPenaltyScore}
                          /{intelligenceBundle.healthAssessment.healthIndex.weightsUsed.activeFaults}
                        </p>
                        <p>
                          Trend:{' '}
                          {intelligenceBundle.healthAssessment.healthIndex.componentBreakdown.trendStabilityScore}
                          /{intelligenceBundle.healthAssessment.healthIndex.weightsUsed.trendStability}
                        </p>
                        <p>
                          Completeness:{' '}
                          {
                            intelligenceBundle.healthAssessment.healthIndex.componentBreakdown
                              .dataCompletenessScore
                          }
                          /{intelligenceBundle.healthAssessment.healthIndex.weightsUsed.dataCompleteness}
                          {intelligenceBundle.healthAssessment.healthIndex.completenessPenalty > 0
                            ? ` (-${intelligenceBundle.healthAssessment.healthIndex.completenessPenalty} stale)`
                            : ''}
                        </p>
                      </div>
                    )}
                  </div>

                  <p className="text-[11px] text-[#8A7A68]">
                    {intelligenceBundle.healthAssessment.healthIndex.formulaDescription}{' '}
                    {intelligenceBundle.healthAssessment.healthIndex.disclaimer}
                  </p>

                  <div className="grid grid-cols-2 gap-2 font-mono-tabular text-[11px]">
                    <div className="rounded p-2 bg-[#12100E] border border-[#5E503F]/50">
                      <span className="text-[10px] text-[#8A7A68] block">Data Completeness</span>
                      <span className="text-[#F2F4F3] font-semibold">
                        {Math.round(intelligenceBundle.healthAssessment.dataCompleteness.completenessRatio * 100)}
                        % ({intelligenceBundle.healthAssessment.dataCompleteness.observedMetricsCount}/
                        {intelligenceBundle.healthAssessment.dataCompleteness.expectedMetricsCount} metrics)
                      </span>
                    </div>
                    <div className="rounded p-2 bg-[#12100E] border border-[#5E503F]/50">
                      <span className="text-[10px] text-[#8A7A68] block">Freshness &amp; Provenance</span>
                      <span className="text-[#F2F4F3] font-semibold">
                        {intelligenceBundle.healthAssessment.telemetryFreshness.freshnessStatus} ·{' '}
                        {intelligenceBundle.healthAssessment.dataSourceSummary.latestSource}
                      </span>
                    </div>
                  </div>

                  {intelligenceBundle.healthAssessment.dataSourceSummary.containsSimulatedData && (
                    <div className="rounded px-2.5 py-1.5 bg-[#C68B45]/12 border border-dashed border-[#C68B45]/55 font-mono-tabular text-[11px] text-[#C68B45]">
                      {intelligenceBundle.healthAssessment.dataSourceSummary.provenanceNotice}
                    </div>
                  )}

                  {intelligenceBundle.healthAssessment.missingInformation.length > 0 && (
                    <div className="text-xs text-[#C68B45] space-y-1">
                      <span className="font-mono-tabular text-[10px] uppercase block">
                        Missing Information &amp; Limitations
                      </span>
                      {intelligenceBundle.healthAssessment.missingInformation.map((m, idx) => (
                        <p key={idx}>• {m}</p>
                      ))}
                    </div>
                  )}
                </div>

                {/* Predictive Maintenance Intelligence Card */}
                <div className="lg:col-span-6 rounded-2xl p-4 bg-[#0A0908] border border-[#5E503F]/55 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-mono-tabular text-[11px] uppercase tracking-wider text-[#C68B45] flex items-center gap-1.5">
                      <Sparkles className="w-3.5 h-3.5" />
                      Predictive Maintenance Intelligence
                    </span>
                    <StatusBadge
                      label={intelligenceBundle.predictiveInsight.outcome}
                      tone={
                        intelligenceBundle.predictiveInsight.outcome === 'CONDITION_STABLE'
                          ? 'nominal'
                          : intelligenceBundle.predictiveInsight.outcome === 'INSUFFICIENT_DATA'
                            ? 'neutral'
                            : 'warning'
                      }
                      compact
                    />
                  </div>

                  <p className="text-sm text-[#F2F4F3] leading-relaxed">
                    {intelligenceBundle.predictiveInsight.summary}
                  </p>

                  {intelligenceBundle.predictiveInsight.safetyEscalationRequired && (
                    <div className="rounded-xl p-3 bg-[#49111C]/45 border border-[#C84B59]/55 text-xs text-[#E07A86] flex items-center gap-2 font-semibold">
                      <ShieldAlert className="w-4 h-4 shrink-0" />
                      Safety escalation active — human supervisor approval required before physical inspection.
                    </div>
                  )}

                  {intelligenceBundle.predictiveInsight.reasoning.length > 0 && (
                    <div className="space-y-1 text-xs text-[#A9927D]">
                      <span className="font-mono-tabular text-[10px] uppercase text-[#F2F4F3] block">
                        Evidence-Based Reasoning
                      </span>
                      {intelligenceBundle.predictiveInsight.reasoning.map((r, idx) => (
                        <p key={idx} className="flex items-start gap-1.5">
                          <CheckCircle2 className="w-3.5 h-3.5 text-[#6B9E78] shrink-0 mt-0.5" />
                          <span>{r}</span>
                        </p>
                      ))}
                    </div>
                  )}

                  {intelligenceBundle.predictiveInsight.aiExplanationText && (
                    <div className="rounded-xl p-3 bg-[#12100E] border border-[#A9927D]/40 text-xs text-[#F2F4F3] space-y-1">
                      <span className="font-mono-tabular text-[10px] uppercase text-[#A9927D] block">
                        AI Engineering Explanation ({intelligenceBundle.predictiveInsight.geminiModelUsed})
                      </span>
                      <p>{intelligenceBundle.predictiveInsight.aiExplanationText}</p>
                    </div>
                  )}

                  {intelligenceBundle.predictiveInsight.uncertaintyWarnings.length > 0 && (
                    <div className="rounded-xl p-3 bg-[#12100E] border border-[#5E503F]/50 text-[11px] text-[#A9927D] space-y-1">
                      <span className="font-mono-tabular text-[10px] uppercase text-[#C68B45] block">
                        Uncertainty &amp; Scope Notice
                      </span>
                      {intelligenceBundle.predictiveInsight.uncertaintyWarnings.map((w, idx) => (
                        <p key={idx}>• {w}</p>
                      ))}
                    </div>
                  )}
                </div>
              </div>

              {/* Dynamic Equipment-Specific Time-Series Charts */}
              {intelligenceBundle.analytics.timeSeries.length > 0 &&
                intelligenceBundle.analytics.metricStats.length > 0 && (
                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                    {intelligenceBundle.analytics.metricStats.slice(0, 4).map((stat, idx) => {
                      const color = idx % 2 === 0 ? '#A9927D' : '#C84B59';
                      return (
                        <TelemetryLineChart
                          key={stat.metric}
                          title={`${stat.label} (${analyticsWindow.toUpperCase()} Window)`}
                          provenanceLabel={`${intelligenceBundle.analytics.sampleCount} sample(s) · Trend: ${stat.trendDirection} · Sources: ${
                            intelligenceBundle.analytics.dataSourcesPresent.join(', ') || 'NONE'
                          }`}
                          timestamps={intelligenceBundle.analytics.timeSeries.map((pt) => pt.timestamp)}
                          series={[
                            {
                              label: stat.label,
                              color,
                              unit: stat.unit,
                              values: intelligenceBundle.analytics.timeSeries.map(
                                (pt) => pt.metrics[stat.metric] ?? 0
                              ),
                            },
                          ]}
                        />
                      );
                    })}
                  </div>
                )}

              {/* Metric Summary Statistics Table + Mobile Cards */}
              <div className="space-y-2">
                <h3 className="font-display text-sm font-semibold text-[#F2F4F3]">
                  Window Statistical Trend Breakdown ({intelligenceBundle.analytics.sampleCount} samples)
                </h3>
                {intelligenceBundle.analytics.metricStats.length === 0 ? (
                  <p className="rounded-xl text-xs text-[#A9927D] p-3 border border-dashed border-[#5E503F]/60">
                    No telemetry metrics found inside the selected {analyticsWindow} window.
                  </p>
                ) : (
                  <>
                    <div className="md:hidden space-y-2">
                      {intelligenceBundle.analytics.metricStats.map((stat) => (
                        <div
                          key={stat.metric}
                          className="rounded-xl p-3.5 bg-[#0A0908] border border-[#5E503F]/50 font-mono-tabular text-xs space-y-1.5"
                        >
                          <div className="flex items-center justify-between">
                            <span className="font-semibold text-[#F2F4F3]">
                              {stat.label} ({stat.unit || '—'})
                            </span>
                            <span className="text-[#A9927D]">{stat.trendDirection}</span>
                          </div>
                          <div className="grid grid-cols-3 gap-2 text-[11px] text-[#A9927D]">
                            <span>Min: {stat.min}</span>
                            <span>Avg: {stat.average}</span>
                            <span>Max: {stat.max}</span>
                            <span className="text-[#F2F4F3]">Latest: {stat.latest}</span>
                            <span>Delta: {stat.delta >= 0 ? '+' : ''}{stat.delta}</span>
                            <span
                              className={
                                stat.repeatedAbnormal
                                  ? 'text-[#E07A86] font-bold'
                                  : stat.abnormalCount > 0
                                    ? 'text-[#C68B45]'
                                    : 'text-[#6B9E78]'
                              }
                            >
                              Abn: {stat.abnormalCount}/{stat.sampleCount}
                            </span>
                          </div>
                        </div>
                      ))}
                    </div>

                    <div className="hidden md:block overflow-x-auto">
                      <table className="w-full text-left text-xs font-mono-tabular">
                        <thead>
                          <tr className="border-b border-[#5E503F]/50 text-[10px] text-[#8A7A68] uppercase">
                            <th className="py-2 pr-3">Metric</th>
                            <th className="py-2 pr-3">Min</th>
                            <th className="py-2 pr-3">Avg</th>
                            <th className="py-2 pr-3">Max</th>
                            <th className="py-2 pr-3">Latest</th>
                            <th className="py-2 pr-3">Delta</th>
                            <th className="py-2 pr-3">Slope / hr</th>
                            <th className="py-2 pr-3">Trend</th>
                            <th className="py-2 pr-3">Abnormal</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#5E503F]/40">
                          {intelligenceBundle.analytics.metricStats.map((stat) => (
                            <tr key={stat.metric} className="hover:bg-[#181412]">
                              <td className="py-2 pr-3 text-[#F2F4F3] font-medium">
                                {stat.label}{' '}
                                <span className="text-[#8A7A68]">({stat.unit || '—'})</span>
                              </td>
                              <td className="py-2 pr-3 text-[#A9927D]">{stat.min}</td>
                              <td className="py-2 pr-3 text-[#A9927D]">{stat.average}</td>
                              <td className="py-2 pr-3 text-[#A9927D]">{stat.max}</td>
                              <td className="py-2 pr-3 text-[#F2F4F3] font-semibold">{stat.latest}</td>
                              <td className="py-2 pr-3 text-[#C68B45]">
                                {stat.delta >= 0 ? '+' : ''}
                                {stat.delta}
                              </td>
                              <td className="py-2 pr-3 text-[#A9927D]">
                                {stat.slopePerHour !== null
                                  ? `${stat.slopePerHour >= 0 ? '+' : ''}${stat.slopePerHour}/hr`
                                  : '—'}
                              </td>
                              <td className="py-2 pr-3 text-[#F2F4F3]">{stat.trendDirection}</td>
                              <td className="py-2 pr-3">
                                <span
                                  className={
                                    stat.repeatedAbnormal
                                      ? 'text-[#E07A86] font-bold'
                                      : stat.abnormalCount > 0
                                        ? 'text-[#C68B45]'
                                        : 'text-[#6B9E78]'
                                  }
                                >
                                  {stat.abnormalCount} / {stat.sampleCount}
                                </span>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </>
                )}
              </div>

              {/* OEM Specification Compliance + Timelines */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                <div className="rounded-2xl p-4 bg-[#0A0908] border border-[#5E503F]/55 space-y-2.5">
                  <span className="font-mono-tabular text-[10px] uppercase text-[#A9927D] block">
                    Stored OEM Specification Comparison
                  </span>
                  {intelligenceBundle.analytics.missingSpecifications.length > 0 && (
                    <p className="text-xs text-[#C68B45]">
                      MISSING_SPECIFICATIONS:{' '}
                      {intelligenceBundle.analytics.missingSpecifications.join(', ')} (not substituted with
                      assumed limits).
                    </p>
                  )}
                  <div className="space-y-1.5">
                    {intelligenceBundle.analytics.specComparisons.map((item) => (
                      <div
                        key={item.metric}
                        className="rounded-xl p-2.5 bg-[#12100E] border border-[#5E503F]/50 flex flex-wrap items-center justify-between gap-2 text-xs font-mono-tabular"
                      >
                        <span className="text-[#F2F4F3]">
                          {item.metric}: {item.latestValue} {item.unit}
                        </span>
                        <StatusBadge
                          label={`${item.status} (${item.configuredRange})`}
                          tone={
                            item.status === 'OUT_OF_SPEC' || item.status === 'STATUS_ALERT'
                              ? 'critical'
                              : item.status === 'APPROACHING_SPEC'
                                ? 'warning'
                                : item.status === 'UNCONFIGURED_SPEC'
                                  ? 'neutral'
                                  : 'nominal'
                          }
                          compact
                        />
                      </div>
                    ))}
                  </div>
                </div>

                {/* Fault & Maintenance Timelines */}
                <div className="rounded-2xl p-4 bg-[#0A0908] border border-[#5E503F]/55 space-y-3">
                  <span className="font-mono-tabular text-[10px] uppercase text-[#A9927D] block">
                    Equipment Fault &amp; Maintenance Timelines
                  </span>
                  <div className="space-y-1.5 max-h-[180px] overflow-y-auto pr-1">
                    {intelligenceBundle.faultTimeline.length === 0 &&
                    intelligenceBundle.maintenanceTimeline.length === 0 ? (
                      <p className="text-xs text-[#A9927D]">
                        No historical fault events or completed maintenance records recorded for this unit.
                      </p>
                    ) : (
                      <>
                        {intelligenceBundle.faultTimeline.slice(0, 6).map((f) => (
                          <div
                            key={f.faultId}
                            className="rounded-xl p-2.5 bg-[#12100E] border border-[#C84B59]/45 text-xs space-y-0.5"
                          >
                            <div className="flex items-center justify-between font-mono-tabular text-[10px]">
                              <span className="text-[#E07A86] font-semibold">
                                FAULT · {f.faultCategory} ({f.severity})
                              </span>
                              <span className="text-[#8A7A68]">
                                {new Date(f.lastObservedAt || f.detectedAt).toLocaleDateString()}
                              </span>
                            </div>
                            <p className="text-[#A9927D] text-[11px]">{f.observation}</p>
                          </div>
                        ))}
                        {intelligenceBundle.maintenanceTimeline.slice(0, 4).map((m) => (
                          <div
                            key={m.historyId}
                            className="rounded-xl p-2.5 bg-[#12100E] border border-[#6B9E78]/45 text-xs space-y-0.5"
                          >
                            <div className="flex items-center justify-between font-mono-tabular text-[10px]">
                              <span className="text-[#6B9E78] font-semibold inline-flex items-center gap-1">
                                <Wrench className="w-3 h-3" /> {m.maintenanceType} ({m.completionStatus})
                              </span>
                              <span className="text-[#8A7A68]">
                                {new Date(m.completedAt).toLocaleDateString()}
                              </span>
                            </div>
                            <p className="text-[#A9927D] text-[11px]">{m.workSummary}</p>
                          </div>
                        ))}
                      </>
                    )}
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Deterministic Local Simulator Trend Strip */}
      <div className="grid grid-cols-1 lg:grid-cols-4 gap-4">
        <div className="ff-panel rounded-2xl p-4">
          <span className="font-mono-tabular text-[11px] text-[#8A7A68]">THERMAL SLOPE (dT/dt)</span>
          <p className="mt-1.5 font-mono-tabular text-2xl font-semibold text-[#F2F4F3]">
            {trends.thermalSlopeCPerMin >= 0 ? '+' : ''}
            {trends.thermalSlopeCPerMin.toFixed(1)} °C/min
          </p>
          <p className="mt-1 text-[11px] text-[#A9927D]">Computed from rolling 10-sample delta</p>
        </div>
        <div className="ff-panel rounded-2xl p-4">
          <span className="font-mono-tabular text-[11px] text-[#8A7A68]">TEMP Z-SCORE (20-PT)</span>
          <p className="mt-1.5 font-mono-tabular text-2xl font-semibold text-[#A9927D]">
            {trends.zScoreTemp.toFixed(1)} σ
          </p>
          <p className="mt-1 text-[11px] text-[#A9927D]">Deterministic rolling statistical drift</p>
        </div>
        <div className="ff-panel rounded-2xl p-4">
          <span className="font-mono-tabular text-[11px] text-[#8A7A68]">TIME TO DEMO LIMIT</span>
          <p className="mt-1.5 font-mono-tabular text-2xl font-semibold text-[#C68B45]">
            {trends.estimatedMinutesToThreshold !== null
              ? `~${trends.estimatedMinutesToThreshold} min`
              : 'Stable / Above'}
          </p>
          <p className="mt-1 text-[11px] text-[#A9927D]">Linear projection against illustrative bound</p>
        </div>
        <div className="ff-panel rounded-2xl p-4">
          <span className="font-mono-tabular text-[11px] text-[#8A7A68]">CALCULATION BASIS</span>
          <p className="mt-1.5 text-xs text-[#F2F4F3] leading-relaxed">{trends.basisSummary}</p>
        </div>
      </div>

      {/* Multi-Channel Live Simulator Charts */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <TelemetryLineChart
          title={`${asset.assetCode} Temperature Trend`}
          provenanceLabel={`${asset.provenance.toUpperCase()} · Illustrative warning benchmark shown`}
          timestamps={asset.history.map((p) => p.timestamp)}
          thresholdValue={
            asset.category === 'bms_cabinet'
              ? ILLUSTRATIVE_THRESHOLDS.bmsTempWarnC
              : ILLUSTRATIVE_THRESHOLDS.invTempWarnC
          }
          thresholdLabel={`Illustrative Warn (${
            asset.category === 'bms_cabinet'
              ? ILLUSTRATIVE_THRESHOLDS.bmsTempWarnC
              : ILLUSTRATIVE_THRESHOLDS.invTempWarnC
          } °C)`}
          series={[
            {
              label: asset.category === 'bms_cabinet' ? 'Peak Rack Temp' : 'Asset Temp',
              color: '#C84B59',
              unit: '°C',
              values: asset.history.map((p) => p.tempC),
            },
            {
              label: 'Ambient',
              color: '#A9927D',
              unit: '°C',
              values: asset.history.map((p) => p.ambientTempC),
            },
          ]}
        />

        {asset.category === 'bms_cabinet' ? (
          <TelemetryLineChart
            title={`${asset.assetCode} Cell Voltage Spread (ΔV) & Cooling Fan`}
            provenanceLabel={`${asset.provenance.toUpperCase()} · Illustrative imbalance benchmark at 45 mV`}
            timestamps={asset.history.map((p) => p.timestamp)}
            thresholdValue={ILLUSTRATIVE_THRESHOLDS.bmsCellDeltaWarnMv}
            thresholdLabel="Illustrative ΔV Warn (45 mV)"
            series={[
              {
                label: 'Cell ΔV',
                color: '#A9927D',
                unit: 'mV',
                values: asset.history.map((p) => p.cellDeltaMv),
              },
            ]}
          />
        ) : (
          <TelemetryLineChart
            title={`${asset.assetCode} Power Output & String Current`}
            provenanceLabel={`${asset.provenance.toUpperCase()} · Live power and string balance`}
            timestamps={asset.history.map((p) => p.timestamp)}
            series={[
              {
                label: 'String A',
                color: '#A9927D',
                unit: 'A',
                values: asset.history.map((p) => p.stringCurrentsA[0]),
              },
              {
                label: 'String B',
                color: '#C68B45',
                unit: 'A',
                values: asset.history.map((p) => p.stringCurrentsA[1]),
              },
            ]}
          />
        )}
      </div>

      {/* Active Deterministic Rules Triggered on Selected Asset */}
      {assetAnomalies.length > 0 && (
        <div className="ff-panel rounded-2xl p-5 space-y-3 border-[#C84B59]/50">
          <h3 className="font-display text-base font-semibold text-[#F2F4F3] flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-[#E07A86]" />
            Deterministic Anomaly Rules Triggered on {asset.assetCode}
          </h3>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {assetAnomalies.map((an) => (
              <div key={an.id} className="rounded-xl p-3.5 bg-[#0A0908] border border-[#C84B59]/45 space-y-1.5">
                <div className="flex items-center justify-between font-mono-tabular text-xs">
                  <span className="text-[#E07A86] font-semibold">{an.ruleTriggered}</span>
                  <StatusBadge label={an.severity.toUpperCase()} tone="critical" compact />
                </div>
                <p className="font-mono-tabular text-[11px] text-[#A9927D]">
                  Rule: {an.ruleFormula} · Observed: {an.observedValue}
                </p>
                <p className="text-xs text-[#F2F4F3]/90">{an.summary}</p>
                <p className="text-[11px] text-[#8A7A68] italic">{an.thresholdDisclaimer}</p>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
