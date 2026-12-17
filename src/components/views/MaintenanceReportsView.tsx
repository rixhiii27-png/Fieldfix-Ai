import React, { useEffect, useState } from 'react';
import {
  Calendar,
  CheckSquare,
  Database,
  Plus,
  RefreshCw,
  Square,
} from 'lucide-react';
import {
  AnomalyRecord,
  EquipmentAsset,
  MaintenanceHistoryRecord,
  MaintenanceReportRecord,
  MultimodalDiagnosisResult,
  PreventiveScheduleItem,
  SavedEquipmentRecord,
  Severity,
  UserPersona,
  UserProfileRecord,
  WorkOrderRecord,
} from '../../types/fieldfix';
import { Phase6MaintenanceHub } from '../Phase6MaintenanceHub';
import { ExecutiveIntelligenceDashboard } from '../reports/ExecutiveIntelligenceDashboard';
import { ReportsCentrePanel } from '../reports/ReportsCentrePanel';
import { ConfirmDialog } from '../ui/ConfirmDialog';
import { PageHeader } from '../ui/PageHeader';
import { StatusBadge } from '../ui/StatusBadge';
import { getAuthHeader } from '../../lib/firebase';

export type MaintenanceSubTab = 'executive' | 'reports' | 'intelligence' | 'board' | 'history';

interface MaintenanceReportsViewProps {
  assets: EquipmentAsset[];
  anomalies: AnomalyRecord[];
  diagnoses: MultimodalDiagnosisResult[];
  workOrders: WorkOrderRecord[];
  reports: MaintenanceReportRecord[];
  preventiveSchedule: PreventiveScheduleItem[];
  persona: UserPersona;
  isAuthenticated: boolean;
  userProfile: UserProfileRecord | null;
  savedEquipment: SavedEquipmentRecord[];
  maintenanceHistory: MaintenanceHistoryRecord[];
  cloudLoading: boolean;
  cloudError: string | null;
  defaultSubTab?: MaintenanceSubTab;
  initialReportId?: string | null;
  onRefreshCloudData: () => Promise<void>;
  onCreateWorkOrder: (
    order: Omit<WorkOrderRecord, 'id' | 'orderCode' | 'createdAt' | 'updatedAt'>
  ) => Promise<void>;
  onUpdateWorkOrderStatus: (orderId: string, status: WorkOrderRecord['status']) => Promise<void>;
  onToggleChecklistItem: (orderId: string, itemIdx: number) => Promise<void>;
  onSaveReport: (report: MaintenanceReportRecord) => Promise<void>;
  onBack?: () => void;
}

const STATUS_COLUMNS: Array<{ id: WorkOrderRecord['status']; label: string }> = [
  { id: 'open', label: 'Open' },
  { id: 'in_progress', label: 'In Progress' },
  { id: 'pending_verification', label: 'Pending Verification' },
  { id: 'completed', label: 'Completed' },
];

export const MaintenanceReportsView: React.FC<MaintenanceReportsViewProps> = ({
  assets,
  anomalies,
  diagnoses,
  workOrders,
  reports,
  preventiveSchedule,
  persona,
  isAuthenticated,
  userProfile,
  savedEquipment,
  maintenanceHistory,
  cloudLoading,
  cloudError,
  defaultSubTab = 'intelligence',
  initialReportId = null,
  onRefreshCloudData,
  onCreateWorkOrder,
  onUpdateWorkOrderStatus,
  onToggleChecklistItem,
  onSaveReport,
  onBack,
}) => {
  const [subTab, setSubTab] = useState<MaintenanceSubTab>(defaultSubTab);
  const [preselectedReportId, setPreselectedReportId] = useState<string | null>(initialReportId);

  useEffect(() => {
    setSubTab(defaultSubTab);
  }, [defaultSubTab]);

  useEffect(() => {
    if (initialReportId) {
      setPreselectedReportId(initialReportId);
      setSubTab('reports');
    }
  }, [initialReportId]);

  const [priorityFilter, setPriorityFilter] = useState<string>('all');
  const [assetFilter, setAssetFilter] = useState<string>('all');
  const [showNewForm, setShowNewForm] = useState(false);

  // Manual work order creation state
  const [newTitle, setNewTitle] = useState('');
  const [newDesc, setNewDesc] = useState('');
  const [newAssetId, setNewAssetId] = useState(assets[0]?.id || 'bess-01');
  const [newPriority, setNewPriority] = useState<Severity>('medium');
  const [newDue, setNewDue] = useState('2026-12-22');

  // Legacy unauthenticated local-demo report state
  const [reportType, setReportType] = useState<MaintenanceReportRecord['reportType']>('fleet_health');
  const [generating, setGenerating] = useState(false);
  const [reportError, setReportError] = useState<string | null>(null);
  const [pendingCompleteOrder, setPendingCompleteOrder] = useState<WorkOrderRecord | null>(null);
  const [completingBusy, setCompletingBusy] = useState(false);

  const filteredOrders = workOrders.filter((w) => {
    if (priorityFilter !== 'all' && w.priority !== priorityFilter) return false;
    if (assetFilter !== 'all' && w.assetId !== assetFilter) return false;
    return true;
  });

  const handleManualCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTitle.trim()) return;
    const targetAsset = assets.find((a) => a.id === newAssetId) || assets[0];
    await onCreateWorkOrder({
      assetId: targetAsset.id,
      assetName: targetAsset.name,
      title: newTitle.trim(),
      description: newDesc.trim() || 'Operator-logged maintenance review and escalation case.',
      priority: newPriority,
      status: 'open',
      source: 'manual',
      assignedRole: persona,
      checklistItems: [
        { label: 'Verify exterior perimeter safety boundary & signage', completed: false },
        { label: 'Archive current telemetry snapshot and site observations', completed: false },
        {
          label:
            'Coordinate with authorized solar/BESS service personnel if internal access required',
          completed: false,
        },
      ],
      dueDate: newDue,
    });
    setNewTitle('');
    setNewDesc('');
    setShowNewForm(false);
  };

  const handleGenerateReport = async () => {
    setGenerating(true);
    setReportError(null);
    try {
      const authHeaders = await getAuthHeader();
      if (!authHeaders.Authorization) {
        setReportError('Sign in with Google to generate authenticated maintenance reports.');
        return;
      }
      const res = await fetch('/api/reports/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders },
        body: JSON.stringify({
          reportType,
          siteName: 'Helios West Solar & BESS Park',
          assets: assets.map((a) => ({
            assetCode: a.assetCode,
            name: a.name,
            healthStatus: a.healthStatus,
            provenance: a.provenance,
            tempC: a.latest.tempC,
            powerKw: a.latest.powerKw,
            cellDeltaMv: a.latest.cellDeltaMv,
            socPct: a.latest.socPct,
          })),
          anomalies,
          diagnoses: diagnoses.map((d) => ({
            assetName: d.assetName,
            inputModalities: d.inputModalities,
            observableEvidence: d.observableEvidence,
            safeNextActions: d.safeNextActions,
            safetyEscalationRequired: d.safetyEscalationRequired,
            createdAt: d.createdAt,
          })),
          workOrders: workOrders.map((w) => ({
            orderCode: w.orderCode,
            assetName: w.assetName,
            title: w.title,
            priority: w.priority,
            status: w.status,
            source: w.source,
            dueDate: w.dueDate,
          })),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        const errText =
          typeof data.error === 'string'
            ? data.error
            : data.error?.message || 'Report generation failed.';
        setReportError(errText);
      } else {
        const rep = data as MaintenanceReportRecord;
        await onSaveReport(rep);
      }
    } catch (err) {
      setReportError(err instanceof Error ? err.message : 'Network error generating report.');
    } finally {
      setGenerating(false);
    }
  };

  const inputClass =
    'mt-1 w-full min-h-[42px] rounded-xl bg-[#0A0908] border border-[#5E503F]/60 px-3 py-2 text-xs text-[#F2F4F3] placeholder:text-[#8A7A68] focus:outline-none focus:border-[#A9927D]';

  const renderMaintenanceHistoryPanel = () => (
    <div className="ff-panel rounded-2xl p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[#5E503F]/50">
        <div>
          <h2 className="font-display text-base font-semibold text-[#F2F4F3] flex items-center gap-2">
            <Database className="w-4 h-4 text-[#A9927D]" />
            Maintenance History Audit Log (Cloud Firestore)
          </h2>
          <p className="mt-0.5 text-xs text-[#A9927D]">
            Immutable completion log backed by{' '}
            <code className="font-mono-tabular text-[#F2F4F3]">GET /api/maintenance-history</code>
          </p>
        </div>
        {isAuthenticated && (
          <button
            type="button"
            disabled={cloudLoading}
            onClick={onRefreshCloudData}
            className="ff-btn-secondary min-h-[38px] px-3 py-1.5 text-xs inline-flex items-center gap-1.5 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${cloudLoading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        )}
      </div>

      {!isAuthenticated ? (
        <p className="text-xs text-[#A9927D] py-3">
          Sign in with Google to view persisted maintenance completion records in Cloud Firestore.
        </p>
      ) : cloudError ? (
        <p className="p-2.5 rounded-xl bg-[#49111C]/35 border border-[#C84B59]/50 text-xs text-[#F2F4F3]">
          {cloudError}
        </p>
      ) : cloudLoading && maintenanceHistory.length === 0 ? (
        <p className="font-mono-tabular text-xs text-[#A9927D] py-3">
          Loading maintenance history...
        </p>
      ) : maintenanceHistory.length === 0 ? (
        <p className="text-xs text-[#A9927D] py-3">
          No completed maintenance history records yet. Marking a work order as Completed
          automatically records an immutable audit entry.
        </p>
      ) : (
        <>
          {/* Mobile stacked cards */}
          <div className="md:hidden space-y-2.5">
            {maintenanceHistory.map((h) => (
              <div
                key={h.historyId}
                className="p-3.5 rounded-xl bg-[#0A0908] border border-[#5E503F]/50 space-y-1.5 text-xs"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono-tabular text-[#F2F4F3] font-semibold">
                    {h.equipmentId}
                  </span>
                  <StatusBadge label={h.completionStatus.toUpperCase()} tone="nominal" compact />
                </div>
                <p className="text-[#F2F4F3] leading-snug">{h.maintenanceDescription}</p>
                <div className="flex items-center justify-between font-mono-tabular text-[10px] text-[#8A7A68] pt-1 border-t border-[#5E503F]/35">
                  <span>{h.completedBy}</span>
                  <span>{new Date(h.createdAt).toLocaleString()}</span>
                </div>
              </div>
            ))}
          </div>

          {/* Desktop table */}
          <div className="hidden md:block overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-[#5E503F]/50 font-mono-tabular text-[11px] text-[#8A7A68]">
                  <th className="py-2 pr-4">Date</th>
                  <th className="py-2 pr-4">Equipment</th>
                  <th className="py-2 pr-4">Description</th>
                  <th className="py-2 pr-4">Completed By</th>
                  <th className="py-2">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#5E503F]/40">
                {maintenanceHistory.map((h) => (
                  <tr key={h.historyId} className="hover:bg-[#181412] transition-colors">
                    <td className="py-2.5 pr-4 font-mono-tabular text-[#A9927D] whitespace-nowrap">
                      {new Date(h.createdAt).toLocaleString()}
                    </td>
                    <td className="py-2.5 pr-4 font-mono-tabular text-[#F2F4F3] whitespace-nowrap">
                      {h.equipmentId}
                    </td>
                    <td className="py-2.5 pr-4 text-[#F2F4F3]">{h.maintenanceDescription}</td>
                    <td className="py-2.5 pr-4 text-[#A9927D] whitespace-nowrap">
                      {h.completedBy}
                    </td>
                    <td className="py-2.5">
                      <StatusBadge
                        label={h.completionStatus.toUpperCase()}
                        tone="nominal"
                        compact
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );

  return (
    <div className="space-y-8">
      <PageHeader
        onBack={onBack}
        className="no-print"
        eyebrow="Module 06 · Maintenance Management & Automated Reports"
        title="Work-Order Lifecycle & Compliance Reporting"
        description="Track human-approved maintenance cases, manage preventive checks, and synthesize printable reports strictly from real stored records."
        actions={
          <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar max-w-full pb-1 sm:pb-0 sm:flex-wrap">
            {(
              [
                { id: 'intelligence', label: 'Maintenance Intelligence (AI)' },
                { id: 'board', label: `Work-Order Board (${workOrders.length})` },
                { id: 'history', label: `Maintenance History (${maintenanceHistory.length})` },
                { id: 'reports', label: 'Reports Centre & PDF' },
                { id: 'executive', label: 'Executive Intelligence' },
              ] as Array<{ id: MaintenanceSubTab; label: string }>
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setSubTab(tab.id)}
                className={`ff-press min-h-[40px] px-3 py-2 rounded-xl text-xs font-display font-semibold border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  subTab === tab.id
                    ? 'bg-[#49111C] text-[#F2F4F3] border-[#7A2334]'
                    : 'bg-[#181412] text-[#A9927D] border-[#5E503F]/55 hover:border-[#A9927D] hover:text-[#F2F4F3]'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        }
      />

      {/* SUB-TAB A: EXECUTIVE OPERATIONAL INTELLIGENCE DASHBOARD */}
      {subTab === 'executive' && (
        <div className="no-print">
          <ExecutiveIntelligenceDashboard
            isAuthenticated={isAuthenticated}
            savedEquipment={savedEquipment}
            onOpenReportInCentre={(repId) => {
              setPreselectedReportId(repId);
              setSubTab('reports');
            }}
            onJumpToReportsCentre={() => setSubTab('reports')}
          />
        </div>
      )}

      {/* SUB-TAB 0: PHASE 6 MAINTENANCE INTELLIGENCE, GOVERNANCE & FIVE-AGENT HUB */}
      {subTab === 'intelligence' && (
        <div className="no-print">
          <Phase6MaintenanceHub
            isAuthenticated={isAuthenticated}
            userProfile={userProfile}
            savedEquipment={savedEquipment}
            onRefreshParentCloudData={onRefreshCloudData}
          />
        </div>
      )}

      {/* SUB-TAB H: DEDICATED MAINTENANCE HISTORY VIEW */}
      {subTab === 'history' && (
        <div className="space-y-6 no-print">
          {renderMaintenanceHistoryPanel()}
          {isAuthenticated && (
            <Phase6MaintenanceHub
              isAuthenticated={isAuthenticated}
              userProfile={userProfile}
              savedEquipment={savedEquipment}
              initialSection="history"
              onRefreshParentCloudData={onRefreshCloudData}
            />
          )}
        </div>
      )}

      {/* SUB-TAB 1: WORK ORDER BOARD + PREVENTIVE SCHEDULE */}
      {subTab === 'board' && (
        <div className="space-y-8 no-print">
          {/* Filter & Action Toolbar */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <select
                value={priorityFilter}
                onChange={(e) => setPriorityFilter(e.target.value)}
                className="min-h-[40px] rounded-xl bg-[#12100E] border border-[#5E503F]/60 px-3 py-2 text-xs font-mono-tabular text-[#F2F4F3]"
              >
                <option value="all">All Priorities</option>
                <option value="critical">Critical</option>
                <option value="high">High</option>
                <option value="medium">Medium</option>
                <option value="low">Low</option>
              </select>
              <select
                value={assetFilter}
                onChange={(e) => setAssetFilter(e.target.value)}
                className="min-h-[40px] rounded-xl bg-[#12100E] border border-[#5E503F]/60 px-3 py-2 text-xs font-mono-tabular text-[#F2F4F3]"
              >
                <option value="all">All Assets</option>
                {assets.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.assetCode}
                  </option>
                ))}
              </select>
            </div>

            <button
              type="button"
              onClick={() => setShowNewForm((v) => !v)}
              className="ff-btn-primary min-h-[42px] px-4 py-2 text-xs inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              New Manual Work Order
            </button>
          </div>

          {showNewForm && (
            <form onSubmit={handleManualCreate} className="ff-panel rounded-2xl p-5 space-y-4">
              <h3 className="font-display text-sm font-semibold text-[#F2F4F3]">
                Create Maintenance Case
              </h3>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <label className="block sm:col-span-2">
                  <span className="font-mono-tabular text-[11px] text-[#A9927D]">Case Title</span>
                  <input
                    type="text"
                    required
                    value={newTitle}
                    onChange={(e) => setNewTitle(e.target.value)}
                    placeholder="e.g. Exterior airflow review & authorized BESS thermal escalation"
                    className={inputClass}
                  />
                </label>
                <label className="block">
                  <span className="font-mono-tabular text-[11px] text-[#A9927D]">Asset</span>
                  <select
                    value={newAssetId}
                    onChange={(e) => setNewAssetId(e.target.value)}
                    className={inputClass}
                  >
                    {assets.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.assetCode} — {a.name}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <label className="block sm:col-span-1">
                  <span className="font-mono-tabular text-[11px] text-[#A9927D]">Priority</span>
                  <select
                    value={newPriority}
                    onChange={(e) => setNewPriority(e.target.value as Severity)}
                    className={inputClass}
                  >
                    <option value="low">Low</option>
                    <option value="medium">Medium</option>
                    <option value="high">High</option>
                    <option value="critical">Critical</option>
                  </select>
                </label>
                <label className="block sm:col-span-1">
                  <span className="font-mono-tabular text-[11px] text-[#A9927D]">Target Date</span>
                  <input
                    type="date"
                    value={newDue}
                    onChange={(e) => setNewDue(e.target.value)}
                    className={inputClass}
                  />
                </label>
              </div>
              <textarea
                rows={2}
                value={newDesc}
                onChange={(e) => setNewDesc(e.target.value)}
                placeholder="Scope & safe escalation notes..."
                className="w-full rounded-xl bg-[#0A0908] border border-[#5E503F]/60 p-3 text-xs text-[#F2F4F3] placeholder:text-[#8A7A68] focus:outline-none focus:border-[#A9927D]"
              />
              <div className="flex gap-2">
                <button type="submit" className="ff-btn-primary min-h-[40px] px-4 py-2 text-xs cursor-pointer">
                  Save Work Order
                </button>
                <button
                  type="button"
                  onClick={() => setShowNewForm(false)}
                  className="ff-btn-secondary min-h-[40px] px-4 py-2 text-xs cursor-pointer"
                >
                  Cancel
                </button>
              </div>
            </form>
          )}

          {/* 4-Column Lifecycle Board */}
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4">
            {STATUS_COLUMNS.map((col) => {
              const items = filteredOrders.filter((w) => w.status === col.id);
              return (
                <div
                  key={col.id}
                  className="ff-panel rounded-2xl p-4 flex flex-col gap-3 min-h-[260px]"
                >
                  <div className="flex items-center justify-between pb-2.5 border-b border-[#5E503F]/50">
                    <h3 className="font-display text-xs font-semibold uppercase tracking-wider text-[#F2F4F3]">
                      {col.label}
                    </h3>
                    <span className="font-mono-tabular text-xs text-[#A9927D]">{items.length}</span>
                  </div>

                  {items.length === 0 ? (
                    <p className="text-xs text-[#8A7A68] py-6 text-center">No cases in this stage</p>
                  ) : (
                    items.map((wo) => (
                      <div
                        key={wo.id}
                        className="p-3.5 rounded-xl bg-[#0A0908] border border-[#5E503F]/50 space-y-2.5"
                      >
                        <div className="flex items-center justify-between gap-2 font-mono-tabular text-[10px]">
                          <span className="text-[#F2F4F3] font-semibold">{wo.orderCode}</span>
                          <StatusBadge
                            label={wo.priority.toUpperCase()}
                            tone={
                              wo.priority === 'critical'
                                ? 'critical'
                                : wo.priority === 'high'
                                  ? 'warning'
                                  : 'neutral'
                            }
                            compact
                          />
                        </div>
                        <p className="font-display text-xs font-semibold text-[#F2F4F3] leading-snug">
                          {wo.title}
                        </p>
                        <p className="font-mono-tabular text-[10px] text-[#8A7A68]">
                          {wo.assetName} · Source: {wo.source.replace('_', ' ')}
                        </p>
                        <p className="text-[11px] text-[#A9927D] leading-relaxed line-clamp-3">
                          {wo.description}
                        </p>

                        {/* Interactive Checklist */}
                        {wo.checklistItems.length > 0 && (
                          <div className="pt-2 border-t border-[#5E503F]/40 space-y-1.5">
                            {wo.checklistItems.map((ci, idx) => (
                              <button
                                key={idx}
                                type="button"
                                disabled={wo.status === 'completed'}
                                onClick={() => onToggleChecklistItem(wo.id, idx)}
                                className="w-full text-left flex items-start gap-1.5 text-[11px] text-[#A9927D] hover:text-[#F2F4F3] disabled:opacity-65 cursor-pointer"
                              >
                                {ci.completed ? (
                                  <CheckSquare className="w-3.5 h-3.5 text-[#6B9E78] shrink-0 mt-0.5" />
                                ) : (
                                  <Square className="w-3.5 h-3.5 text-[#8A7A68] shrink-0 mt-0.5" />
                                )}
                                <span className={ci.completed ? 'line-through opacity-75' : ''}>
                                  {ci.label}
                                </span>
                              </button>
                            ))}
                          </div>
                        )}

                        {/* Status Transition Selector */}
                        <div className="pt-2 border-t border-[#5E503F]/40 flex items-center justify-between gap-2">
                          <span className="font-mono-tabular text-[10px] text-[#8A7A68]">
                            Due {wo.dueDate}
                          </span>
                          {wo.status !== 'completed' ? (
                            <select
                              value={wo.status}
                              onChange={(e) => {
                                const next = e.target.value as WorkOrderRecord['status'];
                                if (next === 'completed') {
                                  setPendingCompleteOrder(wo);
                                } else {
                                  onUpdateWorkOrderStatus(wo.id, next);
                                }
                              }}
                              className="min-h-[36px] rounded-xl bg-[#181412] border border-[#5E503F]/60 px-2.5 py-1 text-[10px] font-mono-tabular text-[#F2F4F3]"
                            >
                              {STATUS_COLUMNS.map((st) => (
                                <option key={st.id} value={st.id}>
                                  {st.label}
                                </option>
                              ))}
                            </select>
                          ) : (
                            <span className="font-mono-tabular text-[10px] text-[#6B9E78]">
                              Verified Closed
                            </span>
                          )}
                        </div>
                      </div>
                    ))
                  )}
                </div>
              );
            })}
          </div>

          {/* Preventive Maintenance Schedule */}
          <div className="ff-panel rounded-2xl p-5 space-y-3">
            <h2 className="font-display text-base font-semibold text-[#F2F4F3] flex items-center gap-2">
              <Calendar className="w-4 h-4 text-[#A9927D]" />
              Preventive Maintenance Schedule
            </h2>

            {/* Mobile cards */}
            <div className="md:hidden space-y-2.5">
              {preventiveSchedule.map((pm) => (
                <div
                  key={pm.id}
                  className="p-3.5 rounded-xl bg-[#0A0908] border border-[#5E503F]/50 space-y-1.5 text-xs"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-medium text-[#F2F4F3]">{pm.assetName}</span>
                    <span className="font-mono-tabular text-[11px] text-[#C68B45]">
                      {pm.cadence}
                    </span>
                  </div>
                  <p className="text-[#A9927D]">{pm.task}</p>
                  <div className="flex items-center justify-between font-mono-tabular text-[10px] text-[#8A7A68] pt-1 border-t border-[#5E503F]/35">
                    <span>Next due: {pm.nextDue}</span>
                    <span>{pm.note}</span>
                  </div>
                </div>
              ))}
            </div>

            {/* Desktop table */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-[#5E503F]/50 font-mono-tabular text-[11px] text-[#8A7A68]">
                    <th className="py-2.5 pr-4">Asset</th>
                    <th className="py-2.5 pr-4">Scheduled Task</th>
                    <th className="py-2.5 pr-4">Cadence</th>
                    <th className="py-2.5 pr-4">Next Due</th>
                    <th className="py-2.5">Safety Scope</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#5E503F]/40">
                  {preventiveSchedule.map((pm) => (
                    <tr key={pm.id} className="hover:bg-[#181412] transition-colors">
                      <td className="py-3 pr-4 font-medium text-[#F2F4F3] whitespace-nowrap">
                        {pm.assetName}
                      </td>
                      <td className="py-3 pr-4 text-[#A9927D]">{pm.task}</td>
                      <td className="py-3 pr-4 font-mono-tabular text-[#C68B45]">{pm.cadence}</td>
                      <td className="py-3 pr-4 font-mono-tabular text-[#F2F4F3]">{pm.nextDue}</td>
                      <td className="py-3 text-[#8A7A68]">{pm.note}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {renderMaintenanceHistoryPanel()}
        </div>
      )}

      {/* SUB-TAB 2: REPORTS CENTRE & REAL PDF GENERATION */}
      {subTab === 'reports' && (
        <ReportsCentrePanel
          isAuthenticated={isAuthenticated}
          savedEquipment={savedEquipment}
          legacyReports={reports}
          legacyAssetsCount={assets.length}
          legacyAnomaliesCount={anomalies.length}
          legacyDiagnosesCount={diagnoses.length}
          legacyWorkOrdersCount={workOrders.length}
          legacyGenerating={generating}
          legacyReportError={reportError}
          legacyReportType={reportType}
          onLegacyReportTypeChange={setReportType}
          onGenerateLegacyReport={handleGenerateReport}
          preselectedReportId={preselectedReportId}
        />
      )}

      <ConfirmDialog
        open={Boolean(pendingCompleteOrder)}
        onCancel={() => {
          if (!completingBusy) setPendingCompleteOrder(null);
        }}
        onConfirm={async () => {
          if (!pendingCompleteOrder) return;
          setCompletingBusy(true);
          try {
            await onUpdateWorkOrderStatus(pendingCompleteOrder.id, 'completed');
          } finally {
            setCompletingBusy(false);
            setPendingCompleteOrder(null);
          }
        }}
        title="Mark Work Order Completed?"
        description={
          pendingCompleteOrder
            ? `Completing ${pendingCompleteOrder.orderCode} (${pendingCompleteOrder.title}) locks checklist edits and appends an immutable Maintenance History audit entry in Firestore.`
            : ''
        }
        confirmLabel="Mark Completed"
        tone="primary"
        busy={completingBusy}
      />
    </div>
  );
};
