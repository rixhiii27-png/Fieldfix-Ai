import React, { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  Box,
  Cpu,
  Database,
  Edit3,
  Plus,
  RefreshCw,
  Search,
  Send,
} from 'lucide-react';
import {
  fetchEquipmentLatestTelemetry,
  postStructuredTelemetry,
} from '../../lib/apiClient';
import type {
  EquipmentAsset,
  LatestTelemetryResponse,
  Phase2DataSource,
  Phase2EquipmentType,
  SavedEquipmentRecord,
} from '../../types/fieldfix';
import { PageHeader } from '../ui/PageHeader';
import { StatusBadge } from '../ui/StatusBadge';
import { useToast } from '../ui/ToastContext';

interface EquipmentViewProps {
  assets: EquipmentAsset[];
  isAuthenticated: boolean;
  savedEquipment: SavedEquipmentRecord[];
  cloudLoading: boolean;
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
      dataSource: Phase2DataSource;
    }>
  ) => Promise<SavedEquipmentRecord>;
  onUpdateEquipmentStatus: (
    equipmentId: string,
    operationalStatus: SavedEquipmentRecord['operationalStatus'],
    statusReason?: string
  ) => Promise<SavedEquipmentRecord>;
  onInspectAsset3D: (assetId: string) => void;
  onInvestigateAssetAgent: (assetId: string) => void;
  onBack?: () => void;
}

const EQUIPMENT_TYPES: Phase2EquipmentType[] = [
  'Solar PV',
  'Inverter',
  'LFP Battery',
  'Battery Management System',
];

const INPUT_CLASS =
  'w-full min-h-[42px] rounded-xl bg-[#0A0908] border border-[#5E503F]/60 px-3 py-2 text-xs text-[#F2F4F3] placeholder:text-[#8A7A68] focus:outline-none focus:border-[#A9927D] transition-colors';

export const EquipmentView: React.FC<EquipmentViewProps> = ({
  assets,
  isAuthenticated,
  savedEquipment,
  cloudLoading,
  onSignIn,
  onRefreshCloudData,
  onCreateEquipment,
  onUpdateEquipment,
  onUpdateEquipmentStatus,
  onInspectAsset3D,
  onInvestigateAssetAgent,
  onBack,
}) => {
  const { pushToast } = useToast();
  const [searchQuery, setSearchQuery] = useState('');
  const [typeFilter, setTypeFilter] = useState<'ALL' | Phase2EquipmentType>('ALL');
  const [selectedEqId, setSelectedEqId] = useState<string | null>(null);
  const [latestData, setLatestData] = useState<LatestTelemetryResponse | null>(null);
  const [latestLoading, setLatestLoading] = useState(false);

  const [showForm, setShowForm] = useState(false);
  const [editingEqId, setEditingEqId] = useState<string | null>(null);
  const [formBusy, setFormBusy] = useState(false);

  const [eqName, setEqName] = useState('');
  const [eqType, setEqType] = useState<Phase2EquipmentType>('LFP Battery');
  const [eqMfg, setEqMfg] = useState('');
  const [eqModel, setEqModel] = useState('');
  const [eqLoc, setEqLoc] = useState('');
  const [eqStatus, setEqStatus] = useState<SavedEquipmentRecord['operationalStatus']>('operational');
  const [eqSource, setEqSource] = useState<Phase2DataSource>('MANUAL_ENTRY');
  const [eqNomV, setEqNomV] = useState('');
  const [eqMaxV, setEqMaxV] = useState('');
  const [eqRatedKw, setEqRatedKw] = useState('');
  const [eqMaxCurrentA, setEqMaxCurrentA] = useState('');
  const [eqMinTempC, setEqMinTempC] = useState('');
  const [eqMaxTempC, setEqMaxTempC] = useState('');

  // Quick structured reading ingest
  const [ingestTemp, setIngestTemp] = useState('34.5');
  const [ingestVolt, setIngestVolt] = useState('52.8');
  const [ingestCurr, setIngestCurr] = useState('42.0');
  const [ingestBusy, setIngestBusy] = useState(false);

  useEffect(() => {
    if (!selectedEqId && savedEquipment.length > 0) {
      setSelectedEqId(savedEquipment[0].equipmentId);
    }
  }, [savedEquipment, selectedEqId]);

  const loadLatest = useCallback(async (equipmentId: string) => {
    setLatestLoading(true);
    try {
      const res = await fetchEquipmentLatestTelemetry(equipmentId);
      setLatestData(res);
    } catch {
      setLatestData(null);
    } finally {
      setLatestLoading(false);
    }
  }, []);

  useEffect(() => {
    if (isAuthenticated && selectedEqId) {
      loadLatest(selectedEqId);
    } else {
      setLatestData(null);
    }
  }, [isAuthenticated, selectedEqId, loadLatest]);

  const openCreate = () => {
    setEditingEqId(null);
    setEqName('');
    setEqType('LFP Battery');
    setEqMfg('');
    setEqModel('');
    setEqLoc('');
    setEqStatus('operational');
    setEqSource('MANUAL_ENTRY');
    setEqNomV('');
    setEqMaxV('');
    setEqRatedKw('');
    setEqMaxCurrentA('');
    setEqMinTempC('');
    setEqMaxTempC('');
    setShowForm(true);
  };

  const openEdit = (eq: SavedEquipmentRecord) => {
    setEditingEqId(eq.equipmentId);
    setEqName(eq.equipmentName);
    setEqType(eq.equipmentType);
    setEqMfg(eq.manufacturer);
    setEqModel(eq.model);
    setEqLoc(eq.installationLocation);
    setEqStatus(eq.operationalStatus);
    setEqSource(eq.dataSource);
    setEqNomV(eq.nominalVoltageV !== undefined ? String(eq.nominalVoltageV) : '');
    setEqMaxV(eq.maxVoltageV !== undefined ? String(eq.maxVoltageV) : '');
    setEqRatedKw(eq.ratedPowerKw !== undefined ? String(eq.ratedPowerKw) : '');
    setEqMaxCurrentA(eq.maxCurrentA !== undefined ? String(eq.maxCurrentA) : '');
    setEqMinTempC(eq.operatingTempMinC !== undefined ? String(eq.operatingTempMinC) : '');
    setEqMaxTempC(eq.operatingTempMaxC !== undefined ? String(eq.operatingTempMaxC) : '');
    setShowForm(true);
  };

  const parseNum = (v: string) => {
    const n = Number(v.trim());
    return v.trim() !== '' && Number.isFinite(n) ? n : undefined;
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormBusy(true);
    try {
      if (editingEqId) {
        const updated = await onUpdateEquipment(editingEqId, {
          equipmentName: eqName.trim(),
          equipmentType: eqType,
          manufacturer: eqMfg.trim(),
          model: eqModel.trim(),
          installationLocation: eqLoc.trim(),
          operationalStatus: eqStatus,
          dataSource: eqSource,
          nominalVoltageV: parseNum(eqNomV),
          maxVoltageV: parseNum(eqMaxV),
          ratedPowerKw: parseNum(eqRatedKw),
          maxCurrentA: parseNum(eqMaxCurrentA),
          operatingTempMinC: parseNum(eqMinTempC),
          operatingTempMaxC: parseNum(eqMaxTempC),
        });
        setSelectedEqId(updated.equipmentId);
        pushToast({ title: 'Equipment updated', description: updated.equipmentName, tone: 'success' });
      } else {
        const created = await onCreateEquipment({
          equipmentName: eqName.trim(),
          equipmentType: eqType,
          manufacturer: eqMfg.trim(),
          model: eqModel.trim(),
          installationLocation: eqLoc.trim(),
          operationalStatus: eqStatus,
          dataSource: eqSource,
          nominalVoltageV: parseNum(eqNomV),
          maxVoltageV: parseNum(eqMaxV),
          ratedPowerKw: parseNum(eqRatedKw),
          maxCurrentA: parseNum(eqMaxCurrentA),
          operatingTempMinC: parseNum(eqMinTempC),
          operatingTempMaxC: parseNum(eqMaxTempC),
        });
        setSelectedEqId(created.equipmentId);
        pushToast({ title: 'Equipment registered', description: created.equipmentName, tone: 'success' });
      }
      setShowForm(false);
    } catch (err) {
      pushToast({
        title: 'Save failed',
        description: err instanceof Error ? err.message : 'Unable to save equipment.',
        tone: 'critical',
      });
    } finally {
      setFormBusy(false);
    }
  };

  const handleQuickIngest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedEqId) return;
    setIngestBusy(true);
    try {
      await postStructuredTelemetry({
        equipmentId: selectedEqId,
        dataSource: 'MANUAL_ENTRY',
        readings: {
          temperatureC: Number(ingestTemp),
          voltageV: Number(ingestVolt),
          currentA: Number(ingestCurr),
        },
        notes: 'Submitted from Equipment Registry quick telemetry check',
      });
      await loadLatest(selectedEqId);
      pushToast({ title: 'Telemetry reading ingested', tone: 'success' });
    } catch (err) {
      pushToast({
        title: 'Telemetry ingestion rejected',
        description: err instanceof Error ? err.message : 'Validation failed.',
        tone: 'critical',
      });
    } finally {
      setIngestBusy(false);
    }
  };

  const filteredSaved = savedEquipment.filter((eq) => {
    if (typeFilter !== 'ALL' && eq.equipmentType !== typeFilter) return false;
    if (searchQuery.trim()) {
      const q = searchQuery.trim().toLowerCase();
      return (
        eq.equipmentName.toLowerCase().includes(q) ||
        eq.assetCode.toLowerCase().includes(q) ||
        eq.manufacturer.toLowerCase().includes(q) ||
        eq.installationLocation.toLowerCase().includes(q)
      );
    }
    return true;
  });

  const activeSaved =
    savedEquipment.find((eq) => eq.equipmentId === selectedEqId) || filteredSaved[0] || null;

  return (
    <div className="space-y-6">
      <PageHeader
        onBack={onBack}
        eyebrow="Asset Registry · Solar PV, Inverters & LFP BMS"
        title="Equipment Management & Telemetry Store"
        description="Register field hardware, configure OEM specification bounds, inspect latest readings, and launch 3D Twin or Agent triage."
        actions={
          isAuthenticated ? (
            <>
              <button
                type="button"
                onClick={onRefreshCloudData}
                disabled={cloudLoading}
                className="ff-btn-secondary min-h-[40px] px-3.5 py-2 text-xs inline-flex items-center gap-1.5 cursor-pointer"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${cloudLoading ? 'animate-spin' : ''}`} />
                Sync Registry
              </button>
              <button
                type="button"
                onClick={openCreate}
                className="ff-btn-primary min-h-[40px] px-4 py-2 text-xs inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                Register Equipment
              </button>
            </>
          ) : undefined
        }
      />

      {/* Live Simulated Fleet Cards */}
      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="font-display text-base font-semibold text-[#F2F4F3] flex items-center gap-2">
            <Activity className="w-4 h-4 text-[#A9927D]" />
            Active Site Fleet Snapshot (3D Twin Connected)
          </h2>
          <span className="font-mono-tabular text-[11px] text-[#8A7A68]">SIMULATED STREAM</span>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {assets.map((asset) => {
            const tone =
              asset.healthStatus === 'critical'
                ? 'critical'
                : asset.healthStatus === 'warning'
                  ? 'warning'
                  : 'nominal';
            return (
              <div key={asset.id} className="ff-interactive-card rounded-2xl p-4 space-y-3">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <span className="font-mono-tabular text-[11px] text-[#A9927D]">{asset.assetCode}</span>
                    <h3 className="font-display text-sm font-semibold text-[#F2F4F3] truncate">
                      {asset.name}
                    </h3>
                    <p className="text-[11px] text-[#8A7A68] truncate">{asset.capacityLabel}</p>
                  </div>
                  <StatusBadge label={asset.healthStatus.toUpperCase()} tone={tone} compact />
                </div>
                <div className="grid grid-cols-3 gap-2 font-mono-tabular text-xs border-t border-[#5E503F]/45 pt-3">
                  <div>
                    <span className="text-[10px] text-[#8A7A68] block">POWER</span>
                    <span className="text-[#F2F4F3] font-semibold">{asset.latest.powerKw.toFixed(1)} kW</span>
                  </div>
                  <div>
                    <span className="text-[10px] text-[#8A7A68] block">TEMP</span>
                    <span className="text-[#F2F4F3] font-semibold">{asset.latest.tempC.toFixed(1)} °C</span>
                  </div>
                  <div>
                    <span className="text-[10px] text-[#8A7A68] block">VOLTAGE</span>
                    <span className="text-[#A9927D] font-semibold">{asset.latest.voltageV.toFixed(0)} V</span>
                  </div>
                </div>
                <div className="flex items-center gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => onInspectAsset3D(asset.id)}
                    className="ff-btn-secondary flex-1 min-h-[40px] px-2.5 py-1.5 text-xs inline-flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <Box className="w-3.5 h-3.5 text-[#A9927D]" />
                    3D Twin
                  </button>
                  <button
                    type="button"
                    onClick={() => onInvestigateAssetAgent(asset.id)}
                    className="ff-btn-primary flex-1 min-h-[40px] px-2.5 py-1.5 text-xs inline-flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <Cpu className="w-3.5 h-3.5" />
                    Agent Triage
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* Firestore Persistent Registry */}
      <section className="ff-panel rounded-2xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-[#5E503F]/45">
          <h2 className="font-display text-base font-semibold text-[#F2F4F3] flex items-center gap-2">
            <Database className="w-4 h-4 text-[#A9927D]" />
            Cloud Firestore Equipment Registry ({savedEquipment.length})
          </h2>
          {isAuthenticated && (
            <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
              <div className="relative flex-1 sm:flex-initial">
                <Search className="w-3.5 h-3.5 text-[#8A7A68] absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search equipment..."
                  className="w-full min-h-[40px] rounded-xl bg-[#0A0908] border border-[#5E503F]/60 pl-8 pr-3 py-1.5 text-xs text-[#F2F4F3] placeholder:text-[#8A7A68] focus:outline-none focus:border-[#A9927D]"
                />
              </div>
              <select
                value={typeFilter}
                onChange={(e) => setTypeFilter(e.target.value as 'ALL' | Phase2EquipmentType)}
                className="min-h-[40px] rounded-xl bg-[#0A0908] border border-[#5E503F]/60 px-2.5 py-1.5 text-xs text-[#A9927D] focus:outline-none focus:border-[#A9927D]"
              >
                <option value="ALL">All Types</option>
                {EQUIPMENT_TYPES.map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>

        {!isAuthenticated ? (
          <div className="rounded-2xl p-6 border border-dashed border-[#5E503F]/60 bg-[#0A0908]/60 text-center space-y-2.5">
            <p className="text-sm font-semibold text-[#F2F4F3]">
              Sign in with Google to manage persisted equipment records
            </p>
            <p className="text-xs text-[#A9927D] max-w-lg mx-auto">
              Authenticated accounts can create, update, and ingest structured telemetry directly into Cloud Firestore.
            </p>
            <button
              type="button"
              onClick={onSignIn}
              className="ff-btn-primary min-h-[44px] px-4 py-2 text-xs cursor-pointer"
            >
              Sign in with Google
            </button>
          </div>
        ) : (
          <>
            {showForm && (
              <form
                onSubmit={handleSave}
                className="rounded-2xl p-4 bg-[#0A0908] border border-[#A9927D]/50 space-y-3"
              >
                <div className="flex items-center justify-between">
                  <h3 className="font-display text-xs font-semibold uppercase tracking-wider text-[#A9927D]">
                    {editingEqId ? 'Edit Equipment Record' : 'Register New Equipment'}
                  </h3>
                  <button
                    type="button"
                    onClick={() => setShowForm(false)}
                    className="text-xs text-[#A9927D] hover:text-[#F2F4F3] cursor-pointer"
                  >
                    Cancel
                  </button>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                  <label className="block">
                    <span className="font-mono-tabular text-[11px] text-[#A9927D]">Name *</span>
                    <input
                      type="text"
                      required
                      value={eqName}
                      onChange={(e) => setEqName(e.target.value)}
                      className={`mt-1 ${INPUT_CLASS}`}
                    />
                  </label>
                  <label className="block">
                    <span className="font-mono-tabular text-[11px] text-[#A9927D]">Type *</span>
                    <select
                      value={eqType}
                      onChange={(e) => setEqType(e.target.value as Phase2EquipmentType)}
                      className={`mt-1 ${INPUT_CLASS}`}
                    >
                      {EQUIPMENT_TYPES.map((t) => (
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
                      className={`mt-1 ${INPUT_CLASS}`}
                    />
                  </label>
                  <label className="block">
                    <span className="font-mono-tabular text-[11px] text-[#A9927D]">Model *</span>
                    <input
                      type="text"
                      required
                      value={eqModel}
                      onChange={(e) => setEqModel(e.target.value)}
                      className={`mt-1 ${INPUT_CLASS}`}
                    />
                  </label>
                  <label className="block">
                    <span className="font-mono-tabular text-[11px] text-[#A9927D]">Location *</span>
                    <input
                      type="text"
                      required
                      value={eqLoc}
                      onChange={(e) => setEqLoc(e.target.value)}
                      className={`mt-1 ${INPUT_CLASS}`}
                    />
                  </label>
                  <label className="block">
                    <span className="font-mono-tabular text-[11px] text-[#A9927D]">Status</span>
                    <select
                      value={eqStatus}
                      onChange={(e) =>
                        setEqStatus(e.target.value as SavedEquipmentRecord['operationalStatus'])
                      }
                      className={`mt-1 ${INPUT_CLASS}`}
                    >
                      <option value="operational">Operational</option>
                      <option value="warning">Warning</option>
                      <option value="critical">Critical</option>
                      <option value="maintenance">Maintenance</option>
                      <option value="offline">Offline</option>
                    </select>
                  </label>
                  <label className="block">
                    <span className="font-mono-tabular text-[10px] text-[#8A7A68]">Nominal V (opt.)</span>
                    <input
                      type="number"
                      step="0.1"
                      value={eqNomV}
                      onChange={(e) => setEqNomV(e.target.value)}
                      className={`mt-1 font-mono-tabular ${INPUT_CLASS}`}
                    />
                  </label>
                  <label className="block">
                    <span className="font-mono-tabular text-[10px] text-[#8A7A68]">Max V (opt.)</span>
                    <input
                      type="number"
                      step="0.1"
                      value={eqMaxV}
                      onChange={(e) => setEqMaxV(e.target.value)}
                      className={`mt-1 font-mono-tabular ${INPUT_CLASS}`}
                    />
                  </label>
                  <label className="block">
                    <span className="font-mono-tabular text-[10px] text-[#8A7A68]">Rated kW (opt.)</span>
                    <input
                      type="number"
                      step="0.1"
                      value={eqRatedKw}
                      onChange={(e) => setEqRatedKw(e.target.value)}
                      className={`mt-1 font-mono-tabular ${INPUT_CLASS}`}
                    />
                  </label>
                </div>
                <div className="flex justify-end">
                  <button
                    type="submit"
                    disabled={formBusy}
                    className="ff-btn-primary min-h-[40px] px-4 py-2 text-xs disabled:opacity-50 cursor-pointer"
                  >
                    {formBusy ? 'Saving...' : editingEqId ? 'Save Changes' : 'Create Equipment'}
                  </button>
                </div>
              </form>
            )}

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
              <div className="lg:col-span-7 space-y-2 max-h-[460px] overflow-y-auto pr-1">
                {filteredSaved.length === 0 ? (
                  <p className="rounded-xl text-xs text-[#8A7A68] py-6 text-center border border-dashed border-[#5E503F]/60">
                    No equipment matches your filter.
                  </p>
                ) : (
                  filteredSaved.map((eq) => {
                    const selected = activeSaved?.equipmentId === eq.equipmentId;
                    const tone =
                      eq.operationalStatus === 'critical'
                        ? 'critical'
                        : eq.operationalStatus === 'warning' || eq.operationalStatus === 'maintenance'
                          ? 'warning'
                          : eq.operationalStatus === 'offline'
                            ? 'neutral'
                            : 'nominal';
                    return (
                      <div
                        key={eq.equipmentId}
                        onClick={() => setSelectedEqId(eq.equipmentId)}
                        className={`rounded-xl p-3.5 border cursor-pointer transition-colors ${
                          selected
                            ? 'bg-[#49111C]/35 border-[#7A2334]'
                            : 'bg-[#0A0908] border-[#5E503F]/50 hover:border-[#A9927D]'
                        }`}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="min-w-0">
                            <span className="font-mono-tabular text-[11px] text-[#A9927D]">
                              {eq.assetCode} · {eq.equipmentType}
                            </span>
                            <p className="font-display text-sm font-semibold text-[#F2F4F3] truncate">
                              {eq.equipmentName}
                            </p>
                            <p className="text-[11px] text-[#8A7A68] truncate">
                              {eq.manufacturer} {eq.model} · {eq.installationLocation}
                            </p>
                          </div>
                          <div className="flex items-center gap-2 shrink-0">
                            <StatusBadge label={eq.operationalStatus} tone={tone} compact />
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                openEdit(eq);
                              }}
                              aria-label={`Edit ${eq.equipmentName}`}
                              className="ff-press rounded-xl p-2 border border-[#5E503F]/60 bg-[#181412] text-[#A9927D] hover:text-[#F2F4F3] hover:border-[#A9927D] cursor-pointer"
                            >
                              <Edit3 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>

              <div className="lg:col-span-5 rounded-2xl bg-[#0A0908] border border-[#5E503F]/55 p-4 space-y-4">
                {activeSaved ? (
                  <>
                    <div className="flex items-start justify-between gap-2 pb-3 border-b border-[#5E503F]/45">
                      <div>
                        <span className="font-mono-tabular text-[11px] text-[#A9927D]">
                          SELECTED UNIT · {activeSaved.assetCode}
                        </span>
                        <h3 className="font-display text-base font-semibold text-[#F2F4F3]">
                          {activeSaved.equipmentName}
                        </h3>
                      </div>
                      <select
                        aria-label="Update equipment status"
                        value={activeSaved.operationalStatus}
                        onChange={async (e) => {
                          const next = e.target.value as SavedEquipmentRecord['operationalStatus'];
                          await onUpdateEquipmentStatus(activeSaved.equipmentId, next);
                          pushToast({ title: `Status updated to ${next}`, tone: 'info' });
                        }}
                        className="min-h-[36px] rounded-xl bg-[#181412] border border-[#5E503F]/60 px-2.5 py-1 text-xs font-mono-tabular text-[#F2F4F3]"
                      >
                        <option value="operational">operational</option>
                        <option value="warning">warning</option>
                        <option value="critical">critical</option>
                        <option value="maintenance">maintenance</option>
                        <option value="offline">offline</option>
                      </select>
                    </div>

                    <div className="space-y-2 text-xs">
                      <p className="font-mono-tabular text-[11px] uppercase text-[#A9927D]">
                        Latest Stored Telemetry
                      </p>
                      {latestLoading ? (
                        <p className="text-[#8A7A68]">Loading reading...</p>
                      ) : latestData?.latest ? (
                        <div className="rounded-xl p-3 bg-[#12100E] border border-[#5E503F]/50 space-y-1.5 font-mono-tabular">
                          <div className="flex justify-between text-[11px]">
                            <span className="text-[#8A7A68]">SOURCE / VALIDATION</span>
                            <span className="text-[#A9927D]">
                              {latestData.latest.dataSource} · {latestData.latest.validationStatus}
                            </span>
                          </div>
                          {latestData.latest.readings && (
                            <div className="grid grid-cols-2 gap-2 pt-1">
                              {Object.entries(latestData.latest.readings)
                                .slice(0, 4)
                                .map(([k, v]) => (
                                  <div key={k}>
                                    <span className="text-[10px] text-[#8A7A68] block">{k}</span>
                                    <span className="text-[#F2F4F3] font-semibold">
                                      {typeof v === 'object' && v !== null ? JSON.stringify(v) : String(v)}
                                    </span>
                                  </div>
                                ))}
                            </div>
                          )}
                        </div>
                      ) : (
                        <p className="text-xs text-[#8A7A68]">No readings ingested yet for this unit.</p>
                      )}
                    </div>

                    <form onSubmit={handleQuickIngest} className="pt-3 border-t border-[#5E503F]/45 space-y-2.5">
                      <p className="font-mono-tabular text-[11px] uppercase text-[#A9927D]">
                        Quick Manual Telemetry Ingest
                      </p>
                      <div className="grid grid-cols-3 gap-2">
                        <label className="block">
                          <span className="font-mono-tabular text-[10px] text-[#8A7A68]">Temp (°C)</span>
                          <input
                            type="number"
                            step="0.1"
                            value={ingestTemp}
                            onChange={(e) => setIngestTemp(e.target.value)}
                            className="mt-1 w-full min-h-[40px] rounded-xl bg-[#12100E] border border-[#5E503F]/60 px-2.5 py-1.5 text-xs font-mono-tabular text-[#F2F4F3]"
                          />
                        </label>
                        <label className="block">
                          <span className="font-mono-tabular text-[10px] text-[#8A7A68]">Voltage (V)</span>
                          <input
                            type="number"
                            step="0.1"
                            value={ingestVolt}
                            onChange={(e) => setIngestVolt(e.target.value)}
                            className="mt-1 w-full min-h-[40px] rounded-xl bg-[#12100E] border border-[#5E503F]/60 px-2.5 py-1.5 text-xs font-mono-tabular text-[#F2F4F3]"
                          />
                        </label>
                        <label className="block">
                          <span className="font-mono-tabular text-[10px] text-[#8A7A68]">Current (A)</span>
                          <input
                            type="number"
                            step="0.1"
                            value={ingestCurr}
                            onChange={(e) => setIngestCurr(e.target.value)}
                            className="mt-1 w-full min-h-[40px] rounded-xl bg-[#12100E] border border-[#5E503F]/60 px-2.5 py-1.5 text-xs font-mono-tabular text-[#F2F4F3]"
                          />
                        </label>
                      </div>
                      <button
                        type="submit"
                        disabled={ingestBusy}
                        className="ff-btn-primary w-full min-h-[44px] px-3 py-2 text-xs inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                      >
                        <Send className="w-3.5 h-3.5" />
                        {ingestBusy ? 'Ingesting...' : 'Ingest Reading'}
                      </button>
                    </form>
                  </>
                ) : (
                  <p className="text-xs text-[#8A7A68] py-8 text-center">
                    Select an equipment unit to inspect stored telemetry and ingest readings.
                  </p>
                )}
              </div>
            </div>
          </>
        )}
      </section>
    </div>
  );
};
