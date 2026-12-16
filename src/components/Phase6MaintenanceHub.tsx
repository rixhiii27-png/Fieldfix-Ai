import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  Calendar,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  Cpu,
  FileCheck2,
  History,
  Play,
  Plus,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  UserCheck,
  Wrench,
  X,
  XCircle,
} from 'lucide-react';
import type {
  AgentPipelineStageStatus,
  MaintenanceOverviewMetrics,
  MaintenancePriority,
  MaintenanceRecommendationStatus,
  Phase6AuditLogRecord,
  Phase6MaintenanceHistoryRecord,
  Phase6RecommendationRecord,
  Phase6WorkOrderRecord,
  SavedEquipmentRecord,
  UserProfileRecord,
  UserRole,
} from '../types/fieldfix';
import {
  approvePhase6WorkOrder,
  assignPhase6WorkOrder,
  completePhase6WorkOrder,
  createPhase6WorkOrder,
  fetchAgentRuns,
  fetchMaintenanceRecommendations,
  fetchPhase6WorkOrderDetail,
  fetchPhase6WorkOrders,
  fetchStoredMaintenanceHistory,
  rejectPhase6WorkOrder,
  runMaintenanceAgent,
  updatePhase6WorkOrderStatus,
  updateRecommendationStatus,
} from '../lib/apiClient';
import { StatusBadge } from './ui/StatusBadge';

interface Phase6MaintenanceHubProps {
  isAuthenticated: boolean;
  userProfile: UserProfileRecord | null;
  savedEquipment: SavedEquipmentRecord[];
  initialSection?: 'preventive' | 'workorders' | 'history' | 'agents';
  onRefreshParentCloudData?: () => Promise<void>;
}

const EMPTY_OVERVIEW: MaintenanceOverviewMetrics = {
  totalRecommendations: 0,
  pendingRecommendationsCount: 0,
  pendingApprovalsCount: 0,
  approvedWorkOrdersCount: 0,
  inProgressWorkOrdersCount: 0,
  completedMaintenanceCount: 0,
  overdueTasksCount: 0,
  upcomingScheduledCount: 0,
  recurringEquipmentIssuesCount: 0,
  unresolvedHighPriorityCount: 0,
};

const PRIORITY_BADGE: Record<MaintenancePriority, string> = {
  CRITICAL: 'bg-[#49111C]/45 text-[#E07A86] border-[#C84B59]/55',
  HIGH: 'bg-[#C68B45]/15 text-[#C68B45] border-[#C68B45]/50',
  MEDIUM: 'bg-[#A9927D]/15 text-[#A9927D] border-[#A9927D]/45',
  LOW: 'bg-[#181412] text-[#A9927D] border-[#5E503F]/60',
};

const APPROVAL_BADGE: Record<string, string> = {
  APPROVED: 'bg-[#6B9E78]/15 text-[#6B9E78] border-[#6B9E78]/45',
  REJECTED: 'bg-[#49111C]/45 text-[#E07A86] border-[#C84B59]/55',
  PENDING_APPROVAL: 'bg-[#C68B45]/15 text-[#C68B45] border-[#C68B45]/50',
};

const AGENT_STATE_STYLE: Record<AgentPipelineStageStatus['state'], string> = {
  IDLE: 'bg-[#0A0908] text-[#8A7A68] border-[#5E503F]/55',
  RUNNING: 'bg-[#49111C]/45 text-[#F2F4F3] border-[#7A2334]',
  COMPLETED: 'bg-[#6B9E78]/15 text-[#6B9E78] border-[#6B9E78]/45',
  FAILED: 'bg-[#49111C]/45 text-[#E07A86] border-[#C84B59]/55',
  WAITING_FOR_APPROVAL: 'bg-[#C68B45]/15 text-[#C68B45] border-[#C68B45]/50',
};

export const Phase6MaintenanceHub: React.FC<Phase6MaintenanceHubProps> = ({
  isAuthenticated,
  userProfile,
  savedEquipment,
  initialSection = 'preventive',
  onRefreshParentCloudData,
}) => {
  const [section, setSection] = useState<'preventive' | 'workorders' | 'history' | 'agents'>(
    initialSection
  );

  useEffect(() => {
    setSection(initialSection);
  }, [initialSection]);

  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [bannerMsg, setBannerMsg] = useState<{ ok: boolean; text: string } | null>(null);

  // Real Firestore-backed datasets
  const [overview, setOverview] = useState<MaintenanceOverviewMetrics>(EMPTY_OVERVIEW);
  const [currentUserRole, setCurrentUserRole] = useState<UserRole>(
    userProfile?.role || 'technician'
  );
  const [recommendations, setRecommendations] = useState<Phase6RecommendationRecord[]>([]);
  const [workOrders, setWorkOrders] = useState<Phase6WorkOrderRecord[]>([]);
  const [historyItems, setHistoryItems] = useState<Phase6MaintenanceHistoryRecord[]>([]);
  const [pipelineStatus, setPipelineStatus] = useState<AgentPipelineStageStatus[]>([]);
  const [recentAgentRuns, setRecentAgentRuns] = useState<Array<Record<string, unknown>>>([]);

  // Maintenance Agent launcher state
  const [selectedEqId, setSelectedEqId] = useState<string>('');
  const [configuredIntervalDays, setConfiguredIntervalDays] = useState<string>('');
  const [generateDraft, setGenerateDraft] = useState<boolean>(true);
  const [includeAi, setIncludeAi] = useState<boolean>(true);
  const [agentRunning, setAgentRunning] = useState<boolean>(false);

  // Filters
  const [recPriorityFilter, setRecPriorityFilter] = useState<string>('ALL');
  const [recEquipmentFilter, setRecEquipmentFilter] = useState<string>('ALL');
  const [woApprovalFilter, setWoApprovalFilter] = useState<string>('ALL');
  const [woStatusFilter, setWoStatusFilter] = useState<string>('ALL');
  const [histEquipmentFilter, setHistEquipmentFilter] = useState<string>('ALL');

  // New Draft Work Order Modal/Form
  const [showNewDraftForm, setShowNewDraftForm] = useState(false);
  const [draftEqId, setDraftEqId] = useState('');
  const [draftTitle, setDraftTitle] = useState('');
  const [draftDesc, setDraftDesc] = useState('');
  const [draftPriority, setDraftPriority] = useState<MaintenancePriority>('MEDIUM');
  const [draftDate, setDraftDate] = useState('');
  const [draftBusy, setDraftBusy] = useState(false);

  // Selected Work Order Detail + Governance Action Panels
  const [activeWoId, setActiveWoId] = useState<string | null>(null);
  const [activeWoDetail, setActiveWoDetail] = useState<Phase6WorkOrderRecord | null>(null);
  const [activeWoAudit, setActiveWoAudit] = useState<Phase6AuditLogRecord[]>([]);
  const [detailLoading, setDetailLoading] = useState(false);
  const [actionBusy, setActionBusy] = useState(false);

  // Action inputs
  const [actionMode, setActionMode] = useState<
    null | 'approve' | 'reject' | 'assign' | 'status' | 'complete'
  >(null);
  const [approvalNotes, setApprovalNotes] = useState('');
  const [approvalDate, setApprovalDate] = useState('');
  const [rejectReason, setRejectReason] = useState('');
  const [assignTechId, setAssignTechId] = useState('');
  const [assignTechName, setAssignTechName] = useState('');
  const [assignDate, setAssignDate] = useState('');
  const [nextWoStatus, setNextWoStatus] = useState<
    'PENDING_APPROVAL' | 'IN_PROGRESS' | 'ON_HOLD' | 'CANCELLED'
  >('IN_PROGRESS');
  const [statusNotes, setStatusNotes] = useState('');
  const [compType, setCompType] = useState('CONDITION_BASED_MAINTENANCE');
  const [compSummary, setCompSummary] = useState('');
  const [compNotes, setCompNotes] = useState('');

  useEffect(() => {
    if (savedEquipment.length > 0 && !selectedEqId) {
      setSelectedEqId(savedEquipment[0].equipmentId);
      setDraftEqId(savedEquipment[0].equipmentId);
    }
  }, [savedEquipment, selectedEqId]);

  useEffect(() => {
    if (userProfile?.role) {
      setCurrentUserRole(userProfile.role);
    }
  }, [userProfile?.role]);

  const isPrivileged = currentUserRole === 'manager' || currentUserRole === 'admin';

  const loadAll = useCallback(async () => {
    if (!isAuthenticated) return;
    setLoading(true);
    setErrorMsg(null);
    try {
      const [recRes, woRes, histRes, runsRes] = await Promise.all([
        fetchMaintenanceRecommendations({ limit: 50 }),
        fetchPhase6WorkOrders({ limit: 50 }),
        fetchStoredMaintenanceHistory({ limit: 50 }),
        fetchAgentRuns(),
      ]);
      setRecommendations(recRes.recommendations);
      setWorkOrders(woRes.workOrders);
      setOverview(woRes.overview || recRes.overview || EMPTY_OVERVIEW);
      setCurrentUserRole(woRes.currentUserRole);
      setHistoryItems(
        (histRes.maintenanceHistory || []).map((h) => ({
          historyId: h.historyId,
          ownerUid: h.ownerUid,
          equipmentId: h.equipmentId,
          equipmentName: (h as unknown as Phase6MaintenanceHistoryRecord).equipmentName,
          workOrderId: h.workOrderId,
          technicianId: (h as unknown as Phase6MaintenanceHistoryRecord).technicianId || h.completedBy,
          completedBy: h.completedBy,
          maintenanceType:
            (h as unknown as Phase6MaintenanceHistoryRecord).maintenanceType || 'MAINTENANCE',
          workSummary:
            (h as unknown as Phase6MaintenanceHistoryRecord).workSummary || h.maintenanceDescription,
          maintenanceDescription: h.maintenanceDescription,
          completionNotes: (h as unknown as Phase6MaintenanceHistoryRecord).completionNotes || '',
          completedAt: (h as unknown as Phase6MaintenanceHistoryRecord).completedAt || h.createdAt,
          completionStatus: h.completionStatus,
          supportingDocuments:
            (h as unknown as Phase6MaintenanceHistoryRecord).supportingDocuments || [],
          relatedFaultEvents:
            (h as unknown as Phase6MaintenanceHistoryRecord).relatedFaultEvents || [],
          createdAt: h.createdAt,
        }))
      );
      setPipelineStatus(runsRes.pipelineStatus);
      setRecentAgentRuns(runsRes.recentRuns);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Unable to load Phase 6 Maintenance Intelligence data.'
      );
    } finally {
      setLoading(false);
    }
  }, [isAuthenticated]);

  useEffect(() => {
    if (isAuthenticated) {
      void loadAll();
    }
  }, [isAuthenticated, loadAll]);

  const openWorkOrderDetail = async (workOrderId: string) => {
    setActiveWoId(workOrderId);
    setActionMode(null);
    setDetailLoading(true);
    try {
      const res = await fetchPhase6WorkOrderDetail(workOrderId);
      setActiveWoDetail(res.workOrder);
      setActiveWoAudit(res.auditLogs);
      setCurrentUserRole(res.currentUserRole);
      setApprovalDate(res.workOrder.proposedDate || '');
      setAssignDate(res.workOrder.proposedDate || '');
    } catch (err) {
      setBannerMsg({
        ok: false,
        text: err instanceof Error ? err.message : 'Failed to load work order detail.',
      });
    } finally {
      setDetailLoading(false);
    }
  };

  const handleRunMaintenanceAgent = async () => {
    if (!selectedEqId) return;
    setAgentRunning(true);
    setBannerMsg(null);
    setErrorMsg(null);
    try {
      const intervalNum =
        configuredIntervalDays.trim() !== '' ? Number(configuredIntervalDays) : undefined;
      const res = await runMaintenanceAgent({
        equipmentId: selectedEqId,
        generateWorkOrderDraft: generateDraft,
        includeAiSynthesis: includeAi,
        ...(intervalNum && Number.isFinite(intervalNum) && intervalNum >= 1
          ? { configuredIntervalDays: Math.floor(intervalNum) }
          : {}),
      });
      setBannerMsg({
        ok: true,
        text: `${res.deduplicated ? 'Reused deduplicated recommendation' : 'Maintenance Agent completed'} (${res.recommendation.category}, ${res.recommendation.priority}) · ${res.workOrderDraftNotice}`,
      });
      await loadAll();
      if (onRefreshParentCloudData) await onRefreshParentCloudData();
    } catch (err) {
      setBannerMsg({
        ok: false,
        text: err instanceof Error ? err.message : 'Maintenance Agent execution failed.',
      });
    } finally {
      setAgentRunning(false);
    }
  };

  const handleRecStatusChange = async (
    recommendationId: string,
    nextStatus: MaintenanceRecommendationStatus
  ) => {
    setBannerMsg(null);
    try {
      await updateRecommendationStatus(recommendationId, { status: nextStatus });
      setBannerMsg({
        ok: true,
        text: `Updated recommendation status to ${nextStatus} and recorded immutable audit log.`,
      });
      await loadAll();
    } catch (err) {
      setBannerMsg({
        ok: false,
        text: err instanceof Error ? err.message : 'Failed to update recommendation status.',
      });
    }
  };

  const handleCreateDraft = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!draftEqId || !draftTitle.trim() || !draftDesc.trim()) return;
    setDraftBusy(true);
    setBannerMsg(null);
    try {
      const res = await createPhase6WorkOrder({
        equipmentId: draftEqId,
        title: draftTitle.trim(),
        description: draftDesc.trim(),
        priority: draftPriority,
        ...(draftDate ? { proposedDate: draftDate } : {}),
        submitForApproval: true,
      });
      setBannerMsg({
        ok: true,
        text: `Created unapproved work order draft ${res.workOrder.orderCode} (PENDING_APPROVAL). Manager/Admin authorization is required prior to execution.`,
      });
      setDraftTitle('');
      setDraftDesc('');
      setDraftDate('');
      setShowNewDraftForm(false);
      await loadAll();
    } catch (err) {
      setBannerMsg({
        ok: false,
        text: err instanceof Error ? err.message : 'Failed to create work order draft.',
      });
    } finally {
      setDraftBusy(false);
    }
  };

  const handleApproveWo = async () => {
    if (!activeWoDetail) return;
    setActionBusy(true);
    setBannerMsg(null);
    try {
      const res = await approvePhase6WorkOrder(activeWoDetail.workOrderId, {
        ...(approvalNotes.trim() ? { notes: approvalNotes.trim() } : {}),
        ...(approvalDate ? { proposedDate: approvalDate } : {}),
      });
      setBannerMsg({
        ok: true,
        text: `Work order ${res.workOrder.orderCode} APPROVED by human authorization (Audit: ${res.auditId}).`,
      });
      setApprovalNotes('');
      setActionMode(null);
      await Promise.all([loadAll(), openWorkOrderDetail(activeWoDetail.workOrderId)]);
    } catch (err) {
      setBannerMsg({
        ok: false,
        text: err instanceof Error ? err.message : 'Work order approval failed.',
      });
    } finally {
      setActionBusy(false);
    }
  };

  const handleRejectWo = async () => {
    if (!activeWoDetail || rejectReason.trim().length < 5) return;
    setActionBusy(true);
    setBannerMsg(null);
    try {
      const res = await rejectPhase6WorkOrder(activeWoDetail.workOrderId, {
        reason: rejectReason.trim(),
      });
      setBannerMsg({
        ok: true,
        text: `Work order ${res.workOrder.orderCode} REJECTED and locked (Audit: ${res.auditId}).`,
      });
      setRejectReason('');
      setActionMode(null);
      await Promise.all([loadAll(), openWorkOrderDetail(activeWoDetail.workOrderId)]);
    } catch (err) {
      setBannerMsg({
        ok: false,
        text: err instanceof Error ? err.message : 'Work order rejection failed.',
      });
    } finally {
      setActionBusy(false);
    }
  };

  const handleAssignWo = async () => {
    if (!activeWoDetail || !assignTechId.trim()) return;
    setActionBusy(true);
    setBannerMsg(null);
    try {
      const res = await assignPhase6WorkOrder(activeWoDetail.workOrderId, {
        assignedTechnicianId: assignTechId.trim(),
        ...(assignTechName.trim() ? { assignedTechnicianName: assignTechName.trim() } : {}),
        ...(assignDate ? { proposedDate: assignDate } : {}),
      });
      setBannerMsg({
        ok: true,
        text: `Assigned technician to ${res.workOrder.orderCode} (Status: ASSIGNED · Audit: ${res.auditId}).`,
      });
      setAssignTechId('');
      setAssignTechName('');
      setActionMode(null);
      await Promise.all([loadAll(), openWorkOrderDetail(activeWoDetail.workOrderId)]);
    } catch (err) {
      setBannerMsg({
        ok: false,
        text: err instanceof Error ? err.message : 'Technician assignment failed.',
      });
    } finally {
      setActionBusy(false);
    }
  };

  const handleUpdateStatusWo = async () => {
    if (!activeWoDetail) return;
    setActionBusy(true);
    setBannerMsg(null);
    try {
      const res = await updatePhase6WorkOrderStatus(activeWoDetail.workOrderId, {
        workStatus: nextWoStatus,
        ...(statusNotes.trim() ? { notes: statusNotes.trim() } : {}),
      });
      setBannerMsg({
        ok: true,
        text: `Work order ${res.workOrder.orderCode} updated to ${res.workOrder.workStatus} (Audit: ${res.auditId}).`,
      });
      setStatusNotes('');
      setActionMode(null);
      await Promise.all([loadAll(), openWorkOrderDetail(activeWoDetail.workOrderId)]);
    } catch (err) {
      setBannerMsg({
        ok: false,
        text: err instanceof Error ? err.message : 'Work order status update failed.',
      });
    } finally {
      setActionBusy(false);
    }
  };

  const handleCompleteWo = async () => {
    if (!activeWoDetail || compSummary.trim().length < 10 || compNotes.trim().length < 5) return;
    setActionBusy(true);
    setBannerMsg(null);
    try {
      const res = await completePhase6WorkOrder(activeWoDetail.workOrderId, {
        maintenanceType: compType,
        workSummary: compSummary.trim(),
        completionNotes: compNotes.trim(),
      });
      setBannerMsg({
        ok: true,
        text: `Work order ${res.workOrder.orderCode} COMPLETED. Immutable Maintenance History (${res.maintenanceHistory.historyId}) & Audit Log (${res.auditId}) created atomically.`,
      });
      setCompSummary('');
      setCompNotes('');
      setActionMode(null);
      await Promise.all([loadAll(), openWorkOrderDetail(activeWoDetail.workOrderId)]);
      if (onRefreshParentCloudData) await onRefreshParentCloudData();
    } catch (err) {
      setBannerMsg({
        ok: false,
        text: err instanceof Error ? err.message : 'Work order completion failed.',
      });
    } finally {
      setActionBusy(false);
    }
  };

  const filteredRecs = useMemo(
    () =>
      recommendations.filter((r) => {
        if (recPriorityFilter !== 'ALL' && r.priority !== recPriorityFilter) return false;
        if (recEquipmentFilter !== 'ALL' && r.equipmentId !== recEquipmentFilter) return false;
        return true;
      }),
    [recommendations, recPriorityFilter, recEquipmentFilter]
  );

  const filteredWos = useMemo(
    () =>
      workOrders.filter((w) => {
        if (woApprovalFilter !== 'ALL' && w.approvalStatus !== woApprovalFilter) return false;
        if (woStatusFilter !== 'ALL' && w.workStatus !== woStatusFilter) return false;
        return true;
      }),
    [workOrders, woApprovalFilter, woStatusFilter]
  );

  const filteredHistory = useMemo(
    () =>
      historyItems.filter((h) => {
        if (histEquipmentFilter !== 'ALL' && h.equipmentId !== histEquipmentFilter) return false;
        return true;
      }),
    [historyItems, histEquipmentFilter]
  );

  const effectivePipeline: AgentPipelineStageStatus[] = useMemo(() => {
    const base: AgentPipelineStageStatus[] =
      pipelineStatus.length > 0
        ? pipelineStatus
        : [
            'Monitoring Agent',
            'Fault Detection Agent',
            'Diagnostic Agent',
            'Troubleshooting Agent',
            'Maintenance Agent',
          ].map((name) => ({
            agentName: name as AgentPipelineStageStatus['agentName'],
            state: 'IDLE',
            lastRunId: null,
            lastRunAt: null,
            equipmentId: null,
            outcomeCode: null,
            errorMessage: null,
            durationMs: null,
            pendingApprovalsCount: 0,
          }));
    return base.map((stage) =>
      stage.agentName === 'Maintenance Agent' && agentRunning
        ? { ...stage, state: 'RUNNING' }
        : stage
    );
  }, [pipelineStatus, agentRunning]);

  const inputClass =
    'mt-1 w-full rounded-md bg-[#0A0908] border border-[#5E503F]/60 px-3 py-2 text-xs text-[#F2F4F3] placeholder:text-[#8A7A68] focus:outline-none focus:border-[#A9927D]';

  if (!isAuthenticated) {
    return (
      <div className="ff-panel rounded-lg p-6 sm:p-8 text-center space-y-3">
        <ShieldCheck className="w-7 h-7 text-[#A9927D] mx-auto" />
        <h2 className="font-display text-lg font-semibold text-[#F2F4F3]">
          Sign in to access Maintenance Agent &amp; Work Order Governance
        </h2>
        <p className="text-xs text-[#A9927D] max-w-xl mx-auto leading-relaxed">
          Phase 6 Maintenance Intelligence enforces authenticated Firebase RBAC, human-only work
          order approvals, immutable maintenance history, and audit logging in Cloud Firestore.
          Sign in with Google from the top header to run the Maintenance Agent on your persisted
          equipment.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Governance Banner + Role Indicator */}
      <div className="p-4 rounded-lg bg-[#12100E] border border-[#7A2334]/70 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-start gap-2.5 text-xs">
          <ShieldCheck className="w-4 h-4 text-[#D96B7D] shrink-0 mt-0.5" />
          <div className="space-y-0.5">
            <p className="font-display font-semibold text-[#F2F4F3]">
              Human-in-the-Loop Maintenance Governance Active · Role:{' '}
              <span className="font-mono-tabular text-[#D96B7D] uppercase">{currentUserRole}</span>
            </p>
            <p className="text-[11px] text-[#A9927D]">
              AI-generated recommendations &amp; work order drafts are NEVER auto-approved.
              {isPrivileged
                ? ' Your Manager/Admin role can approve, reject, assign technicians, and verify completion.'
                : ' Approval, rejection, and technician assignment require Manager or Admin authorization.'}
            </p>
          </div>
        </div>
        <button
          type="button"
          disabled={loading}
          onClick={() => void loadAll()}
          className="ff-btn-secondary px-3 py-1.5 text-xs inline-flex items-center gap-1.5 self-start sm:self-auto cursor-pointer"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          Sync Cloud Data
        </button>
      </div>

      {/* Section A: Maintenance Overview (Real Firestore Counts) */}
      <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-3">
        {[
          {
            label: 'Recommendations',
            value: overview.totalRecommendations,
            accent: 'text-[#F2F4F3]',
            sub: `${overview.pendingRecommendationsCount} pending`,
          },
          {
            label: 'Pending Approvals',
            value: overview.pendingApprovalsCount,
            accent: overview.pendingApprovalsCount > 0 ? 'text-[#C68B45]' : 'text-[#F2F4F3]',
            sub: 'Human gate',
          },
          {
            label: 'Approved Orders',
            value: overview.approvedWorkOrdersCount,
            accent: 'text-[#6B9E78]',
            sub: 'Ready / Assigned',
          },
          {
            label: 'In Progress',
            value: overview.inProgressWorkOrdersCount,
            accent: 'text-[#A9927D]',
            sub: 'Active field work',
          },
          {
            label: 'Completed',
            value: overview.completedMaintenanceCount,
            accent: 'text-[#6B9E78]',
            sub: 'Immutable history',
          },
          {
            label: 'Overdue Tasks',
            value: overview.overdueTasksCount,
            accent: overview.overdueTasksCount > 0 ? 'text-[#C84B59]' : 'text-[#F2F4F3]',
            sub: `${overview.upcomingScheduledCount} upcoming`,
          },
          {
            label: 'Recurring Issues',
            value: overview.recurringEquipmentIssuesCount,
            accent: overview.recurringEquipmentIssuesCount > 0 ? 'text-[#C84B59]' : 'text-[#A9927D]',
            sub: 'From fault history',
          },
        ].map((kpi) => (
          <div key={kpi.label} className="ff-panel rounded-lg p-3.5">
            <p className="text-[11px] text-[#A9927D] truncate">{kpi.label}</p>
            <p className={`mt-1.5 font-mono-tabular text-2xl font-semibold ${kpi.accent}`}>
              {kpi.value}
            </p>
            <p className="mt-1 font-mono-tabular text-[10px] text-[#8A7A68] truncate">{kpi.sub}</p>
          </div>
        ))}
      </div>

      {/* Status Feedback */}
      {(errorMsg || bannerMsg) && (
        <div
          className={`p-3 rounded-md text-xs border flex items-start justify-between gap-2 ${
            errorMsg || (bannerMsg && !bannerMsg.ok)
              ? 'bg-[#49111C]/35 border-[#C84B59]/50 text-[#F2F4F3]'
              : 'bg-[#6B9E78]/12 border-[#6B9E78]/45 text-[#6B9E78]'
          }`}
        >
          <span>{errorMsg || bannerMsg?.text}</span>
          <button
            type="button"
            onClick={() => {
              setErrorMsg(null);
              setBannerMsg(null);
            }}
            className="text-[#A9927D] hover:text-[#F2F4F3] cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Sub-Navigation for Sections B, C, D, E */}
      <div className="flex flex-wrap items-center gap-1.5 border-b border-[#5E503F]/50 pb-3">
        {[
          {
            id: 'preventive' as const,
            label: `Preventive Maintenance (${recommendations.length})`,
            icon: Calendar,
          },
          {
            id: 'workorders' as const,
            label: `Work Orders (${workOrders.length})`,
            icon: ClipboardCheck,
          },
          {
            id: 'history' as const,
            label: `Maintenance History (${historyItems.length})`,
            icon: History,
          },
          {
            id: 'agents' as const,
            label: 'Five-Agent Activity',
            icon: Cpu,
          },
        ].map((tab) => {
          const Icon = tab.icon;
          const active = section === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setSection(tab.id)}
              className={`px-3.5 py-2 rounded-md text-xs font-display font-semibold border inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                active
                  ? 'bg-[#49111C] text-[#F2F4F3] border-[#7A2334]'
                  : 'bg-[#181412] text-[#A9927D] border-[#5E503F]/55 hover:border-[#A9927D] hover:text-[#F2F4F3]'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              {tab.label}
            </button>
          );
        })}
      </div>

      {/* SECTION B: PREVENTIVE MAINTENANCE & MAINTENANCE AGENT LAUNCHER */}
      {section === 'preventive' && (
        <div className="space-y-5">
          {/* Maintenance Agent Launcher */}
          <div className="ff-panel rounded-lg p-4 sm:p-5 space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <h3 className="font-display text-sm font-semibold text-[#F2F4F3] flex items-center gap-2">
                  <Wrench className="w-4 h-4 text-[#A9927D]" />
                  Run Maintenance Agent (5th AI Agent)
                </h3>
                <p className="mt-0.5 text-xs text-[#A9927D]">
                  Analyzes stored Monitoring, Fault Detection, Diagnostic, Troubleshooting,
                  Maintenance History, and RAG docs to generate an evidence-backed recommendation
                  and optional unapproved Work Order draft.
                </p>
              </div>
              <StatusBadge label="NEVER AUTO-APPROVES" tone="warning" compact />
            </div>

            {savedEquipment.length === 0 ? (
              <p className="text-xs text-[#A9927D] p-3 rounded bg-[#0A0908] border border-dashed border-[#5E503F]/60">
                No persisted equipment found in Firestore. Register equipment in Command Center
                first.
              </p>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
                <label className="block md:col-span-5">
                  <span className="font-mono-tabular text-[11px] text-[#A9927D]">
                    Target Equipment (Firestore)
                  </span>
                  <select
                    value={selectedEqId}
                    onChange={(e) => setSelectedEqId(e.target.value)}
                    className={inputClass}
                  >
                    {savedEquipment.map((eq) => (
                      <option key={eq.equipmentId} value={eq.equipmentId}>
                        {eq.assetCode} — {eq.equipmentName} ({eq.equipmentType})
                      </option>
                    ))}
                  </select>
                </label>

                <label className="block md:col-span-3">
                  <span className="font-mono-tabular text-[11px] text-[#A9927D]">
                    Policy Interval Days (opt.)
                  </span>
                  <input
                    type="number"
                    min={1}
                    max={1825}
                    value={configuredIntervalDays}
                    onChange={(e) => setConfiguredIntervalDays(e.target.value)}
                    placeholder="Leave blank unless configured"
                    className={`${inputClass} font-mono-tabular`}
                  />
                </label>

                <div className="md:col-span-4 flex flex-col gap-2">
                  <div className="flex flex-wrap items-center gap-3 text-[11px] text-[#A9927D]">
                    <label className="inline-flex items-center gap-1.5 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={generateDraft}
                        onChange={(e) => setGenerateDraft(e.target.checked)}
                        className="accent-[#49111C]"
                      />
                      Create Work Order Draft
                    </label>
                    <label className="inline-flex items-center gap-1.5 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={includeAi}
                        onChange={(e) => setIncludeAi(e.target.checked)}
                        className="accent-[#49111C]"
                      />
                      Gemini Synthesis
                    </label>
                  </div>
                  <button
                    type="button"
                    disabled={agentRunning || !selectedEqId}
                    onClick={() => void handleRunMaintenanceAgent()}
                    className="ff-btn-primary w-full px-4 py-2 text-xs disabled:opacity-50 inline-flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <Play className="w-3.5 h-3.5" />
                    {agentRunning ? 'Running Maintenance Agent...' : 'Run Maintenance Agent'}
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Recommendations Filter Toolbar */}
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={recEquipmentFilter}
              onChange={(e) => setRecEquipmentFilter(e.target.value)}
              className="rounded-md bg-[#12100E] border border-[#5E503F]/60 px-3 py-1.5 text-xs font-mono-tabular text-[#F2F4F3]"
            >
              <option value="ALL">All Equipment</option>
              {savedEquipment.map((eq) => (
                <option key={eq.equipmentId} value={eq.equipmentId}>
                  {eq.assetCode} — {eq.equipmentName}
                </option>
              ))}
            </select>
            <select
              value={recPriorityFilter}
              onChange={(e) => setRecPriorityFilter(e.target.value)}
              className="rounded-md bg-[#12100E] border border-[#5E503F]/60 px-3 py-1.5 text-xs font-mono-tabular text-[#F2F4F3]"
            >
              <option value="ALL">All Priorities</option>
              <option value="CRITICAL">CRITICAL</option>
              <option value="HIGH">HIGH</option>
              <option value="MEDIUM">MEDIUM</option>
              <option value="LOW">LOW</option>
            </select>
          </div>

          {/* Recommendations List */}
          {filteredRecs.length === 0 ? (
            <div className="ff-panel rounded-lg p-8 text-center text-xs text-[#A9927D]">
              No maintenance recommendations persisted yet. Select an equipment asset above and run
              the Maintenance Agent.
            </div>
          ) : (
            <div className="space-y-4">
              {filteredRecs.map((rec) => (
                <div key={rec.recommendationId} className="ff-panel rounded-lg p-4 sm:p-5 space-y-3.5">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="space-y-1.5 min-w-0">
                      <div className="flex flex-wrap items-center gap-2 font-mono-tabular text-[10px]">
                        <span
                          className={`px-2 py-0.5 rounded border font-semibold ${PRIORITY_BADGE[rec.priority]}`}
                        >
                          {rec.priority}
                        </span>
                        <span className="px-2 py-0.5 rounded bg-[#0A0908] border border-[#5E503F]/50 text-[#A9927D]">
                          {rec.category.replace(/_/g, ' ')}
                        </span>
                        <span className="px-2 py-0.5 rounded bg-[#0A0908] border border-[#5E503F]/50 text-[#F2F4F3]">
                          {rec.status}
                        </span>
                        {rec.isRecurringIssue && (
                          <span className="px-2 py-0.5 rounded bg-[#49111C]/45 border border-[#C84B59]/55 text-[#E07A86] font-semibold">
                            RECURRING ISSUE (×{rec.recurringFaultCount})
                          </span>
                        )}
                      </div>
                      <h4 className="font-display text-sm sm:text-base font-semibold text-[#F2F4F3]">
                        {rec.equipmentName}{' '}
                        <span className="text-xs font-normal text-[#A9927D]">
                          · {rec.equipmentCategory} ({rec.manufacturer} {rec.model})
                        </span>
                      </h4>
                    </div>

                    {isPrivileged && (
                      <select
                        value={rec.status}
                        onChange={(e) =>
                          void handleRecStatusChange(
                            rec.recommendationId,
                            e.target.value as MaintenanceRecommendationStatus
                          )
                        }
                        className="rounded bg-[#0A0908] border border-[#5E503F]/60 px-2.5 py-1.5 text-[11px] font-mono-tabular text-[#F2F4F3]"
                      >
                        <option value="PENDING_REVIEW">PENDING_REVIEW</option>
                        <option value="SCHEDULED">SCHEDULED</option>
                        <option value="IN_PROGRESS">IN_PROGRESS</option>
                        <option value="COMPLETED">COMPLETED</option>
                        <option value="DISMISSED">DISMISSED</option>
                      </select>
                    )}
                  </div>

                  {/* Distinction Banner */}
                  <div className="p-2.5 rounded bg-[#C68B45]/10 border border-[#C68B45]/45 text-[11px] text-[#C68B45]">
                    {rec.distinctionNotice}
                  </div>

                  <p className="text-xs text-[#F2F4F3] leading-relaxed">{rec.reason}</p>

                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 text-xs">
                    <div className="p-3 rounded bg-[#0A0908] border border-[#5E503F]/50 space-y-1.5">
                      <p className="font-mono-tabular text-[10px] uppercase text-[#A9927D]">
                        Recommended Safe Assessment
                      </p>
                      <p className="text-[#A9927D] leading-relaxed">{rec.recommendedAssessment}</p>
                      <div className="pt-2 border-t border-[#5E503F]/40 font-mono-tabular text-[10px] text-[#A9927D]">
                        <span className="text-[#C68B45]">Suggested Review Date: </span>
                        {rec.suggestedReviewDate || 'Unset (no OEM/policy interval configured)'}
                      </div>
                      <p className="text-[11px] text-[#8A7A68]">{rec.scheduleBasis}</p>
                    </div>

                    <div className="p-3 rounded bg-[#0A0908] border border-[#5E503F]/50 space-y-1.5">
                      <p className="font-mono-tabular text-[10px] uppercase text-[#A9927D]">
                        Supporting Persisted Evidence ({rec.evidence.length})
                      </p>
                      {rec.evidence.length === 0 ? (
                        <p className="text-[11px] text-[#8A7A68]">
                          No prior fault/diagnostic evidence linked.
                        </p>
                      ) : (
                        <ul className="space-y-1 text-[11px] text-[#A9927D]">
                          {rec.evidence.slice(0, 4).map((ev, idx) => (
                            <li key={`${ev.referenceId}-${idx}`} className="leading-snug">
                              <span className="font-mono-tabular text-[#F2F4F3]">
                                [{ev.sourceType}]
                              </span>{' '}
                              {ev.summary}
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  </div>

                  {/* Uncertainty Warnings & Documentation */}
                  {rec.uncertaintyWarnings.length > 0 && (
                    <div className="p-3 rounded bg-[#C68B45]/10 border border-[#C68B45]/45 space-y-1">
                      <p className="font-mono-tabular text-[10px] uppercase text-[#C68B45] flex items-center gap-1.5">
                        <AlertTriangle className="w-3.5 h-3.5" />
                        Uncertainty &amp; Human Review Warnings
                      </p>
                      <ul className="list-disc list-inside text-[11px] text-[#F2F4F3]/90 space-y-0.5">
                        {rec.uncertaintyWarnings.map((w, i) => (
                          <li key={i}>{w}</li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {rec.safetyWarnings.length > 0 && (
                    <div className="p-3 rounded bg-[#49111C]/30 border border-[#C84B59]/45 space-y-1">
                      <p className="font-mono-tabular text-[10px] uppercase text-[#E07A86] flex items-center gap-1.5">
                        <ShieldAlert className="w-3.5 h-3.5" />
                        Safety &amp; Qualification Requirements
                      </p>
                      <p className="text-[11px] text-[#F2F4F3]">
                        <strong>Required Personnel:</strong>{' '}
                        {rec.qualificationRequirements.join(' · ')}
                      </p>
                      <ul className="list-disc list-inside text-[11px] text-[#A9927D] space-y-0.5">
                        {rec.safetyWarnings.slice(0, 3).map((sw, i) => (
                          <li key={i}>{sw}</li>
                        ))}
                      </ul>
                    </div>
                  )}

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#5E503F]/40 font-mono-tabular text-[10px] text-[#8A7A68]">
                    <span>
                      ID: {rec.recommendationId} · Docs: {rec.documentationNotice}
                    </span>
                    <span>
                      AI Synthesis: {rec.aiSynthesisStatus}
                      {rec.geminiModelUsed ? ` (${rec.geminiModelUsed})` : ''}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* SECTION C: WORK ORDER MANAGEMENT (ROLE-GATED APPROVAL, ASSIGNMENT, COMPLETION, AUDIT TRAIL) */}
      {section === 'workorders' && (
        <div className="space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <select
                value={woApprovalFilter}
                onChange={(e) => setWoApprovalFilter(e.target.value)}
                className="rounded-md bg-[#12100E] border border-[#5E503F]/60 px-3 py-1.5 text-xs font-mono-tabular text-[#F2F4F3]"
              >
                <option value="ALL">All Approvals</option>
                <option value="PENDING_APPROVAL">PENDING_APPROVAL</option>
                <option value="APPROVED">APPROVED</option>
                <option value="REJECTED">REJECTED</option>
              </select>
              <select
                value={woStatusFilter}
                onChange={(e) => setWoStatusFilter(e.target.value)}
                className="rounded-md bg-[#12100E] border border-[#5E503F]/60 px-3 py-1.5 text-xs font-mono-tabular text-[#F2F4F3]"
              >
                <option value="ALL">All Statuses</option>
                <option value="DRAFT">DRAFT</option>
                <option value="PENDING_APPROVAL">PENDING_APPROVAL</option>
                <option value="APPROVED">APPROVED</option>
                <option value="ASSIGNED">ASSIGNED</option>
                <option value="IN_PROGRESS">IN_PROGRESS</option>
                <option value="ON_HOLD">ON_HOLD</option>
                <option value="COMPLETED">COMPLETED</option>
                <option value="REJECTED">REJECTED</option>
                <option value="CANCELLED">CANCELLED</option>
              </select>
            </div>

            <button
              type="button"
              onClick={() => setShowNewDraftForm((v) => !v)}
              className="ff-btn-primary px-3.5 py-2 text-xs inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              New Work Order Draft
            </button>
          </div>

          {showNewDraftForm && (
            <form onSubmit={handleCreateDraft} className="ff-panel rounded-lg p-4 sm:p-5 space-y-3">
              <h3 className="font-display text-sm font-semibold text-[#F2F4F3]">
                Submit Unapproved Work Order Draft (Starts as PENDING_APPROVAL)
              </h3>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <label className="block">
                  <span className="font-mono-tabular text-[11px] text-[#A9927D]">Equipment *</span>
                  <select
                    required
                    value={draftEqId}
                    onChange={(e) => setDraftEqId(e.target.value)}
                    className={inputClass}
                  >
                    {savedEquipment.map((eq) => (
                      <option key={eq.equipmentId} value={eq.equipmentId}>
                        {eq.assetCode} — {eq.equipmentName}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="block">
                  <span className="font-mono-tabular text-[11px] text-[#A9927D]">Priority</span>
                  <select
                    value={draftPriority}
                    onChange={(e) => setDraftPriority(e.target.value as MaintenancePriority)}
                    className={inputClass}
                  >
                    <option value="LOW">LOW</option>
                    <option value="MEDIUM">MEDIUM</option>
                    <option value="HIGH">HIGH</option>
                    <option value="CRITICAL">CRITICAL</option>
                  </select>
                </label>
                <label className="block">
                  <span className="font-mono-tabular text-[11px] text-[#A9927D]">
                    Proposed Date (opt.)
                  </span>
                  <input
                    type="date"
                    value={draftDate}
                    onChange={(e) => setDraftDate(e.target.value)}
                    className={inputClass}
                  />
                </label>
              </div>
              <input
                type="text"
                required
                minLength={3}
                value={draftTitle}
                onChange={(e) => setDraftTitle(e.target.value)}
                placeholder="Work order title (e.g., Safe external thermal verification for BESS Bay A)"
                className="w-full rounded-md bg-[#0A0908] border border-[#5E503F]/60 px-3 py-2 text-xs text-[#F2F4F3] placeholder:text-[#8A7A68] focus:outline-none focus:border-[#A9927D]"
              />
              <textarea
                required
                minLength={10}
                rows={2}
                value={draftDesc}
                onChange={(e) => setDraftDesc(e.target.value)}
                placeholder="Evidence-backed scope and non-hazardous inspection notes (min 10 chars)..."
                className="w-full rounded-md bg-[#0A0908] border border-[#5E503F]/60 px-3 py-2 text-xs text-[#F2F4F3] placeholder:text-[#8A7A68] focus:outline-none focus:border-[#A9927D]"
              />
              <div className="flex gap-2">
                <button
                  type="submit"
                  disabled={draftBusy}
                  className="ff-btn-primary px-4 py-2 text-xs disabled:opacity-50 cursor-pointer"
                >
                  {draftBusy ? 'Submitting...' : 'Submit Draft for Approval'}
                </button>
                <button
                  type="button"
                  onClick={() => setShowNewDraftForm(false)}
                  className="ff-btn-secondary px-4 py-2 text-xs cursor-pointer"
                >
                  Cancel
                </button>
              </div>
            </form>
          )}

          <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
            {/* Work Order List */}
            <div className="xl:col-span-7 space-y-3">
              {filteredWos.length === 0 ? (
                <div className="ff-panel rounded-lg p-8 text-center text-xs text-[#A9927D]">
                  No work orders match the current filters. Run the Maintenance Agent or submit a
                  draft work order above.
                </div>
              ) : (
                filteredWos.map((wo) => {
                  const selected = activeWoId === wo.workOrderId;
                  return (
                    <div
                      key={wo.workOrderId}
                      className={`ff-panel rounded-lg p-4 space-y-2.5 transition-colors ${
                        selected ? 'border-[#7A2334] bg-[#49111C]/15' : ''
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2 font-mono-tabular text-[10px]">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="text-[#F2F4F3] font-semibold">{wo.orderCode}</span>
                          <span
                            className={`px-1.5 py-0.5 rounded border font-semibold ${PRIORITY_BADGE[wo.priority]}`}
                          >
                            {wo.priority}
                          </span>
                          <span
                            className={`px-1.5 py-0.5 rounded border font-semibold ${
                              APPROVAL_BADGE[wo.approvalStatus] || APPROVAL_BADGE.PENDING_APPROVAL
                            }`}
                          >
                            {wo.approvalStatus}
                          </span>
                          <span className="px-1.5 py-0.5 rounded bg-[#0A0908] border border-[#5E503F]/50 text-[#A9927D]">
                            {wo.workStatus}
                          </span>
                        </div>
                        <span className="text-[#8A7A68]">
                          {wo.proposedDate ? `Target ${wo.proposedDate}` : 'Date unset'}
                        </span>
                      </div>

                      <h4 className="font-display text-sm font-semibold text-[#F2F4F3]">
                        {wo.title}
                      </h4>
                      <p className="text-xs text-[#A9927D] line-clamp-2">{wo.description}</p>

                      <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#5E503F]/40 text-[11px] font-mono-tabular text-[#8A7A68]">
                        <span>
                          {wo.equipmentName} · Created by {wo.createdBy}
                          {wo.assignedTechnicianName || wo.assignedTechnicianId
                            ? ` · Tech: ${wo.assignedTechnicianName || wo.assignedTechnicianId}`
                            : ''}
                        </span>
                        <button
                          type="button"
                          onClick={() => void openWorkOrderDetail(wo.workOrderId)}
                          className="ff-btn-secondary px-3 py-1 text-[11px] font-display font-semibold cursor-pointer"
                        >
                          View Work Order
                        </button>
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            {/* Work Order Governance Detail + Audit Trail */}
            <div className="xl:col-span-5">
              {!activeWoDetail ? (
                <div className="ff-panel rounded-lg p-8 text-center space-y-2">
                  <FileCheck2 className="w-6 h-6 text-[#A9927D] mx-auto" />
                  <p className="font-display text-sm font-semibold text-[#F2F4F3]">
                    Select a Work Order
                  </p>
                  <p className="text-xs text-[#A9927D]">
                    Inspect evidence, safety warnings, role-gated approval/assignment/completion
                    controls, and the immutable audit trail.
                  </p>
                </div>
              ) : (
                <div className="ff-panel rounded-lg p-4 sm:p-5 space-y-4">
                  <div className="flex items-start justify-between gap-2 pb-3 border-b border-[#5E503F]/50">
                    <div>
                      <p className="font-mono-tabular text-[11px] text-[#A9927D]">
                        {activeWoDetail.orderCode} · {activeWoDetail.workStatus}
                      </p>
                      <h3 className="font-display text-base font-semibold text-[#F2F4F3] mt-0.5">
                        {activeWoDetail.title}
                      </h3>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setActiveWoId(null);
                        setActiveWoDetail(null);
                      }}
                      className="p-1 text-[#A9927D] hover:text-[#F2F4F3] cursor-pointer"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>

                  {detailLoading ? (
                    <p className="font-mono-tabular text-xs text-[#A9927D]">
                      Loading work order details &amp; audit trail...
                    </p>
                  ) : (
                    <>
                      {/* Role-Gated Action Buttons */}
                      <div className="flex flex-wrap gap-2">
                        {isPrivileged &&
                          activeWoDetail.approvalStatus === 'PENDING_APPROVAL' &&
                          (activeWoDetail.workStatus === 'DRAFT' ||
                            activeWoDetail.workStatus === 'PENDING_APPROVAL') && (
                            <>
                              <button
                                type="button"
                                onClick={() => setActionMode('approve')}
                                className="px-3 py-1.5 rounded-md bg-[#6B9E78] text-[#0A0908] font-display font-semibold text-xs hover:opacity-90 inline-flex items-center gap-1 cursor-pointer"
                              >
                                <CheckCircle2 className="w-3.5 h-3.5" />
                                Approve
                              </button>
                              <button
                                type="button"
                                onClick={() => setActionMode('reject')}
                                className="px-3 py-1.5 rounded-md bg-[#49111C]/60 border border-[#C84B59]/55 text-[#E07A86] font-display font-semibold text-xs hover:bg-[#49111C] inline-flex items-center gap-1 cursor-pointer"
                              >
                                <XCircle className="w-3.5 h-3.5" />
                                Reject
                              </button>
                            </>
                          )}

                        {isPrivileged &&
                          activeWoDetail.approvalStatus === 'APPROVED' &&
                          ['APPROVED', 'ASSIGNED', 'ON_HOLD'].includes(
                            activeWoDetail.workStatus
                          ) && (
                            <button
                              type="button"
                              onClick={() => setActionMode('assign')}
                              className="ff-btn-primary px-3 py-1.5 text-xs inline-flex items-center gap-1 cursor-pointer"
                            >
                              <UserCheck className="w-3.5 h-3.5" />
                              Assign Technician
                            </button>
                          )}

                        {!['COMPLETED', 'REJECTED', 'CANCELLED'].includes(
                          activeWoDetail.workStatus
                        ) &&
                          (activeWoDetail.approvalStatus === 'APPROVED' ||
                            activeWoDetail.workStatus === 'DRAFT' ||
                            isPrivileged) && (
                            <button
                              type="button"
                              onClick={() => setActionMode('status')}
                              className="ff-btn-secondary px-3 py-1.5 text-xs cursor-pointer"
                            >
                              Update Status
                            </button>
                          )}

                        {activeWoDetail.approvalStatus === 'APPROVED' &&
                          ['APPROVED', 'ASSIGNED', 'IN_PROGRESS'].includes(
                            activeWoDetail.workStatus
                          ) &&
                          (isPrivileged ||
                            activeWoDetail.assignedTechnicianId === userProfile?.uid) && (
                            <button
                              type="button"
                              onClick={() => setActionMode('complete')}
                              className="px-3 py-1.5 rounded-md bg-[#6B9E78]/20 border border-[#6B9E78]/60 text-[#6B9E78] font-display font-semibold text-xs hover:bg-[#6B9E78]/30 inline-flex items-center gap-1 cursor-pointer"
                            >
                              <ClipboardCheck className="w-3.5 h-3.5" />
                              Record Completion
                            </button>
                          )}
                      </div>

                      {/* Contextual Governance Action Form */}
                      {actionMode === 'approve' && (
                        <div className="p-3.5 rounded-md bg-[#0A0908] border border-[#6B9E78]/50 space-y-2.5">
                          <p className="font-mono-tabular text-[11px] text-[#6B9E78]">
                            HUMAN MANAGER/ADMIN APPROVAL
                          </p>
                          <input
                            type="date"
                            value={approvalDate}
                            onChange={(e) => setApprovalDate(e.target.value)}
                            className="w-full rounded bg-[#12100E] border border-[#5E503F]/60 px-2.5 py-1.5 text-xs text-[#F2F4F3]"
                          />
                          <input
                            type="text"
                            value={approvalNotes}
                            onChange={(e) => setApprovalNotes(e.target.value)}
                            placeholder="Optional approval authorization notes..."
                            className="w-full rounded bg-[#12100E] border border-[#5E503F]/60 px-2.5 py-1.5 text-xs text-[#F2F4F3] placeholder:text-[#8A7A68]"
                          />
                          <div className="flex gap-2">
                            <button
                              type="button"
                              disabled={actionBusy}
                              onClick={() => void handleApproveWo()}
                              className="px-3 py-1.5 rounded bg-[#6B9E78] text-[#0A0908] font-display font-semibold text-xs cursor-pointer"
                            >
                              {actionBusy ? 'Approving...' : 'Confirm Approval'}
                            </button>
                            <button
                              type="button"
                              onClick={() => setActionMode(null)}
                              className="ff-btn-secondary px-3 py-1.5 text-xs cursor-pointer"
                            >
                              Cancel
                            </button>
                          </div>
                        </div>
                      )}

                      {actionMode === 'reject' && (
                        <div className="p-3.5 rounded-md bg-[#49111C]/25 border border-[#C84B59]/50 space-y-2.5">
                          <p className="font-mono-tabular text-[11px] text-[#E07A86]">
                            REJECT WORK ORDER (MIN 5 CHARS REASON)
                          </p>
                          <textarea
                            rows={2}
                            value={rejectReason}
                            onChange={(e) => setRejectReason(e.target.value)}
                            placeholder="Reason for rejecting this work order draft..."
                            className="w-full rounded bg-[#0A0908] border border-[#5E503F]/60 px-2.5 py-1.5 text-xs text-[#F2F4F3] placeholder:text-[#8A7A68]"
                          />
                          <div className="flex gap-2">
                            <button
                              type="button"
                              disabled={actionBusy || rejectReason.trim().length < 5}
                              onClick={() => void handleRejectWo()}
                              className="px-3 py-1.5 rounded bg-[#C84B59] text-[#F2F4F3] font-display font-semibold text-xs disabled:opacity-50 cursor-pointer"
                            >
                              {actionBusy ? 'Rejecting...' : 'Confirm Rejection'}
                            </button>
                            <button
                              type="button"
                              onClick={() => setActionMode(null)}
                              className="ff-btn-secondary px-3 py-1.5 text-xs cursor-pointer"
                            >
                              Cancel
                            </button>
                          </div>
                        </div>
                      )}

                      {actionMode === 'assign' && (
                        <div className="p-3.5 rounded-md bg-[#0A0908] border border-[#7A2334] space-y-2.5">
                          <p className="font-mono-tabular text-[11px] text-[#A9927D]">
                            ASSIGN QUALIFIED TECHNICIAN
                          </p>
                          <input
                            type="text"
                            value={assignTechId}
                            onChange={(e) => setAssignTechId(e.target.value)}
                            placeholder="Technician UID or Badge ID (required)"
                            className="w-full rounded bg-[#12100E] border border-[#5E503F]/60 px-2.5 py-1.5 text-xs text-[#F2F4F3] placeholder:text-[#8A7A68]"
                          />
                          <input
                            type="text"
                            value={assignTechName}
                            onChange={(e) => setAssignTechName(e.target.value)}
                            placeholder="Technician Display Name (optional)"
                            className="w-full rounded bg-[#12100E] border border-[#5E503F]/60 px-2.5 py-1.5 text-xs text-[#F2F4F3] placeholder:text-[#8A7A68]"
                          />
                          <input
                            type="date"
                            value={assignDate}
                            onChange={(e) => setAssignDate(e.target.value)}
                            className="w-full rounded bg-[#12100E] border border-[#5E503F]/60 px-2.5 py-1.5 text-xs text-[#F2F4F3]"
                          />
                          <div className="flex gap-2">
                            <button
                              type="button"
                              disabled={actionBusy || !assignTechId.trim()}
                              onClick={() => void handleAssignWo()}
                              className="ff-btn-primary px-3 py-1.5 text-xs disabled:opacity-50 cursor-pointer"
                            >
                              {actionBusy ? 'Assigning...' : 'Confirm Assignment'}
                            </button>
                            <button
                              type="button"
                              onClick={() => setActionMode(null)}
                              className="ff-btn-secondary px-3 py-1.5 text-xs cursor-pointer"
                            >
                              Cancel
                            </button>
                          </div>
                        </div>
                      )}

                      {actionMode === 'status' && (
                        <div className="p-3.5 rounded-md bg-[#0A0908] border border-[#5E503F]/60 space-y-2.5">
                          <p className="font-mono-tabular text-[11px] text-[#A9927D]">
                            UPDATE WORK STATUS (USE RECORD COMPLETION TO CLOSE)
                          </p>
                          <select
                            value={nextWoStatus}
                            onChange={(e) =>
                              setNextWoStatus(
                                e.target.value as
                                  | 'PENDING_APPROVAL'
                                  | 'IN_PROGRESS'
                                  | 'ON_HOLD'
                                  | 'CANCELLED'
                              )
                            }
                            className="w-full rounded bg-[#12100E] border border-[#5E503F]/60 px-2.5 py-1.5 text-xs text-[#F2F4F3]"
                          >
                            {activeWoDetail.approvalStatus === 'APPROVED' && (
                              <>
                                <option value="IN_PROGRESS">IN_PROGRESS</option>
                                <option value="ON_HOLD">ON_HOLD</option>
                              </>
                            )}
                            {activeWoDetail.workStatus === 'DRAFT' && (
                              <option value="PENDING_APPROVAL">PENDING_APPROVAL</option>
                            )}
                            {isPrivileged && <option value="CANCELLED">CANCELLED</option>}
                          </select>
                          <input
                            type="text"
                            value={statusNotes}
                            onChange={(e) => setStatusNotes(e.target.value)}
                            placeholder="Status transition note..."
                            className="w-full rounded bg-[#12100E] border border-[#5E503F]/60 px-2.5 py-1.5 text-xs text-[#F2F4F3] placeholder:text-[#8A7A68]"
                          />
                          <div className="flex gap-2">
                            <button
                              type="button"
                              disabled={actionBusy}
                              onClick={() => void handleUpdateStatusWo()}
                              className="ff-btn-primary px-3 py-1.5 text-xs cursor-pointer"
                            >
                              {actionBusy ? 'Updating...' : 'Apply Status'}
                            </button>
                            <button
                              type="button"
                              onClick={() => setActionMode(null)}
                              className="ff-btn-secondary px-3 py-1.5 text-xs cursor-pointer"
                            >
                              Cancel
                            </button>
                          </div>
                        </div>
                      )}

                      {actionMode === 'complete' && (
                        <div className="p-3.5 rounded-md bg-[#0A0908] border border-[#6B9E78]/50 space-y-2.5">
                          <p className="font-mono-tabular text-[11px] text-[#6B9E78]">
                            RECORD HUMAN MAINTENANCE COMPLETION → IMMUTABLE HISTORY
                          </p>
                          <input
                            type="text"
                            value={compType}
                            onChange={(e) => setCompType(e.target.value)}
                            placeholder="Maintenance Type"
                            className="w-full rounded bg-[#12100E] border border-[#5E503F]/60 px-2.5 py-1.5 text-xs text-[#F2F4F3]"
                          />
                          <textarea
                            rows={2}
                            value={compSummary}
                            onChange={(e) => setCompSummary(e.target.value)}
                            placeholder="Work summary of verified completed actions (min 10 chars)..."
                            className="w-full rounded bg-[#12100E] border border-[#5E503F]/60 px-2.5 py-1.5 text-xs text-[#F2F4F3] placeholder:text-[#8A7A68]"
                          />
                          <textarea
                            rows={2}
                            value={compNotes}
                            onChange={(e) => setCompNotes(e.target.value)}
                            placeholder="Technician verification notes & measurements (min 5 chars)..."
                            className="w-full rounded bg-[#12100E] border border-[#5E503F]/60 px-2.5 py-1.5 text-xs text-[#F2F4F3] placeholder:text-[#8A7A68]"
                          />
                          <div className="flex gap-2">
                            <button
                              type="button"
                              disabled={
                                actionBusy ||
                                compSummary.trim().length < 10 ||
                                compNotes.trim().length < 5
                              }
                              onClick={() => void handleCompleteWo()}
                              className="px-3 py-1.5 rounded bg-[#6B9E78] text-[#0A0908] font-display font-semibold text-xs disabled:opacity-50 cursor-pointer"
                            >
                              {actionBusy ? 'Recording...' : 'Complete & Log History'}
                            </button>
                            <button
                              type="button"
                              onClick={() => setActionMode(null)}
                              className="ff-btn-secondary px-3 py-1.5 text-xs cursor-pointer"
                            >
                              Cancel
                            </button>
                          </div>
                        </div>
                      )}

                      {/* Evidence & Metadata */}
                      <div className="space-y-2 text-xs">
                        <div className="p-3 rounded bg-[#0A0908] border border-[#5E503F]/50 space-y-1">
                          <p className="font-mono-tabular text-[10px] text-[#A9927D]">
                            EVIDENCE SUMMARY
                          </p>
                          <p className="text-[#A9927D] leading-relaxed">
                            {activeWoDetail.evidenceSummary || activeWoDetail.description}
                          </p>
                        </div>

                        {activeWoDetail.approvedBy && (
                          <p className="font-mono-tabular text-[11px] text-[#6B9E78]">
                            Decision by: {activeWoDetail.approvedByName || activeWoDetail.approvedBy}
                            {activeWoDetail.rejectionReason
                              ? ` · Reason: ${activeWoDetail.rejectionReason}`
                              : ''}
                          </p>
                        )}
                        {activeWoDetail.completionNotes && (
                          <div className="p-2.5 rounded bg-[#6B9E78]/12 border border-[#6B9E78]/45 text-[11px] text-[#F2F4F3]">
                            <strong className="text-[#6B9E78]">Completion Notes:</strong>{' '}
                            {activeWoDetail.completionNotes}
                          </div>
                        )}
                      </div>

                      {/* Immutable Audit Trail */}
                      <div className="pt-3 border-t border-[#5E503F]/50 space-y-2">
                        <p className="font-mono-tabular text-[10px] uppercase text-[#A9927D]">
                          Immutable Audit Trail ({activeWoAudit.length})
                        </p>
                        {activeWoAudit.length === 0 ? (
                          <p className="text-[11px] text-[#8A7A68]">
                            No audit log entries recorded for this work order yet.
                          </p>
                        ) : (
                          <div className="space-y-1.5 max-h-52 overflow-y-auto pr-1">
                            {activeWoAudit.map((log) => (
                              <div
                                key={log.auditId}
                                className="p-2.5 rounded bg-[#0A0908] border border-[#5E503F]/45 text-[11px] space-y-0.5"
                              >
                                <div className="flex items-center justify-between gap-2 font-mono-tabular text-[10px]">
                                  <span className="text-[#F2F4F3] font-semibold">{log.action}</span>
                                  <span className="text-[#8A7A68]">
                                    {new Date(log.timestamp).toLocaleString()}
                                  </span>
                                </div>
                                <p className="font-mono-tabular text-[10px] text-[#A9927D]">
                                  {log.previousStatus} → {log.newStatus} · Role: {log.userRole}
                                </p>
                                {log.notes && <p className="text-[#A9927D]">{log.notes}</p>}
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    </>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* SECTION D: MAINTENANCE HISTORY (IMMUTABLE COMPLETED RECORDS) */}
      {section === 'history' && (
        <div className="ff-panel rounded-lg p-4 sm:p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[#5E503F]/50">
            <div>
              <h3 className="font-display text-sm sm:text-base font-semibold text-[#F2F4F3]">
                Immutable Maintenance Completion History
              </h3>
              <p className="text-xs text-[#A9927D]">
                Created exclusively when an authorized human completes an approved work order.
              </p>
            </div>
            <select
              value={histEquipmentFilter}
              onChange={(e) => setHistEquipmentFilter(e.target.value)}
              className="rounded-md bg-[#0A0908] border border-[#5E503F]/60 px-3 py-1.5 text-xs font-mono-tabular text-[#F2F4F3]"
            >
              <option value="ALL">All Equipment</option>
              {savedEquipment.map((eq) => (
                <option key={eq.equipmentId} value={eq.equipmentId}>
                  {eq.assetCode} — {eq.equipmentName}
                </option>
              ))}
            </select>
          </div>

          {filteredHistory.length === 0 ? (
            <p className="text-xs text-[#A9927D] py-6 text-center">
              No completed maintenance history records persisted yet. Approve and complete a work
              order in the Work Orders tab to record verified maintenance history.
            </p>
          ) : (
            <>
              {/* Mobile cards */}
              <div className="md:hidden space-y-2.5">
                {filteredHistory.map((h) => (
                  <div
                    key={h.historyId}
                    className="p-3.5 rounded-md bg-[#0A0908] border border-[#5E503F]/50 space-y-1.5 text-xs"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono-tabular text-[#F2F4F3] font-semibold">
                        {h.equipmentName || h.equipmentId}
                      </span>
                      <span className="font-mono-tabular text-[10px] text-[#C68B45]">
                        {h.maintenanceType}
                      </span>
                    </div>
                    <p className="text-[#F2F4F3]">{h.workSummary}</p>
                    {h.completionNotes && (
                      <p className="text-[11px] text-[#A9927D]">Notes: {h.completionNotes}</p>
                    )}
                    <div className="flex items-center justify-between font-mono-tabular text-[10px] text-[#8A7A68] pt-1 border-t border-[#5E503F]/35">
                      <span>{h.technicianId || h.completedBy}</span>
                      <span>{new Date(h.completedAt || h.createdAt).toLocaleString()}</span>
                    </div>
                  </div>
                ))}
              </div>

              {/* Desktop table */}
              <div className="hidden md:block overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-[#5E503F]/50 font-mono-tabular text-[11px] text-[#8A7A68]">
                      <th className="py-2 pr-4">Completed Date</th>
                      <th className="py-2 pr-4">Equipment</th>
                      <th className="py-2 pr-4">Maintenance Type</th>
                      <th className="py-2 pr-4">Work Summary &amp; Notes</th>
                      <th className="py-2 pr-4">Technician</th>
                      <th className="py-2">Related Fault</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#5E503F]/40">
                    {filteredHistory.map((h) => (
                      <tr key={h.historyId} className="hover:bg-[#181412] align-top transition-colors">
                        <td className="py-2.5 pr-4 font-mono-tabular text-[#A9927D] whitespace-nowrap">
                          {new Date(h.completedAt || h.createdAt).toLocaleString()}
                        </td>
                        <td className="py-2.5 pr-4 font-mono-tabular text-[#F2F4F3] whitespace-nowrap">
                          {h.equipmentName || h.equipmentId}
                        </td>
                        <td className="py-2.5 pr-4 font-mono-tabular text-[#C68B45] whitespace-nowrap">
                          {h.maintenanceType}
                        </td>
                        <td className="py-2.5 pr-4 text-[#F2F4F3] min-w-[220px]">
                          <p>{h.workSummary}</p>
                          {h.completionNotes && (
                            <p className="mt-1 text-[11px] text-[#A9927D]">
                              Notes: {h.completionNotes}
                            </p>
                          )}
                        </td>
                        <td className="py-2.5 pr-4 text-[#A9927D] whitespace-nowrap">
                          {h.technicianId || h.completedBy}
                        </td>
                        <td className="py-2.5 font-mono-tabular text-[11px] text-[#8A7A68]">
                          {h.relatedFaultEvents.length > 0 ? h.relatedFaultEvents.join(', ') : '—'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </div>
      )}

      {/* SECTION E: FIVE-AGENT ACTIVITY PIPELINE (GENUINE RUN STATUSES ONLY) */}
      {section === 'agents' && (
        <div className="space-y-5">
          <div className="ff-panel rounded-lg p-4 sm:p-5 space-y-4">
            <div>
              <h3 className="font-display text-sm sm:text-base font-semibold text-[#F2F4F3] flex items-center gap-2">
                <Activity className="w-4 h-4 text-[#A9927D]" />
                Five-Agent Autonomous Maintenance Pipeline (Real Firestore Execution State)
              </h3>
              <p className="mt-0.5 text-xs text-[#A9927D]">
                Reflects genuine persisted runs from{' '}
                <code className="font-mono-tabular text-[#F2F4F3]">/api/agents/runs</code>. Agents
                never display simulated active states unless actually executed.
              </p>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-5 gap-3">
              {effectivePipeline.map((stage, idx) => (
                <div
                  key={stage.agentName}
                  className="p-3.5 rounded-md bg-[#0A0908] border border-[#5E503F]/50 space-y-2 relative"
                >
                  <div className="flex items-center justify-between gap-1 font-mono-tabular text-[10px]">
                    <span className="text-[#8A7A68]">AGENT 0{idx + 1}</span>
                    <span
                      className={`px-1.5 py-0.5 rounded border font-semibold ${AGENT_STATE_STYLE[stage.state]}`}
                    >
                      {stage.state}
                    </span>
                  </div>
                  <p className="font-display text-xs font-semibold text-[#F2F4F3] flex items-center gap-1">
                    {stage.agentName}
                    {idx < 4 && <ArrowRight className="w-3 h-3 text-[#8A7A68] hidden md:inline" />}
                  </p>
                  <div className="font-mono-tabular text-[10px] text-[#A9927D] space-y-0.5">
                    {stage.lastRunAt ? (
                      <>
                        <p className="flex items-center gap-1">
                          <Clock className="w-3 h-3 text-[#8A7A68]" />
                          {new Date(stage.lastRunAt).toLocaleString()}
                        </p>
                        {stage.outcomeCode && (
                          <p className="text-[#F2F4F3] truncate">{stage.outcomeCode}</p>
                        )}
                        {stage.durationMs !== null && <p>{stage.durationMs} ms</p>}
                      </>
                    ) : (
                      <p className="text-[#8A7A68]">No persisted runs yet</p>
                    )}
                    {stage.pendingApprovalsCount > 0 && (
                      <p className="text-[#C68B45]">
                        {stage.pendingApprovalsCount} draft(s) awaiting approval
                      </p>
                    )}
                    {stage.errorMessage && (
                      <p className="text-[#E07A86] line-clamp-2">{stage.errorMessage}</p>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="ff-panel rounded-lg p-4 sm:p-5 space-y-3">
            <h4 className="font-display text-sm font-semibold text-[#F2F4F3]">
              Recent Persisted Agent Execution Runs ({recentAgentRuns.length})
            </h4>
            {recentAgentRuns.length === 0 ? (
              <p className="text-xs text-[#8A7A68]">
                No agent execution runs logged in Firestore yet.
              </p>
            ) : (
              <>
                {/* Mobile cards */}
                <div className="md:hidden space-y-2">
                  {recentAgentRuns.slice(0, 15).map((run, idx) => (
                    <div
                      key={String(run.runId || idx)}
                      className="p-3 rounded bg-[#0A0908] border border-[#5E503F]/50 space-y-1 text-xs"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-medium text-[#F2F4F3]">
                          {String(run.agentName || 'Unknown')}
                        </span>
                        <span
                          className={`font-mono-tabular text-[11px] ${
                            run.status === 'FAILED' ? 'text-[#E07A86]' : 'text-[#6B9E78]'
                          }`}
                        >
                          {String(run.status || 'COMPLETED')}
                        </span>
                      </div>
                      <div className="flex flex-wrap justify-between font-mono-tabular text-[10px] text-[#A9927D]">
                        <span>{String(run.equipmentId || '—')}</span>
                        <span>{String(run.outcomeCode || '—')}</span>
                      </div>
                      <div className="flex justify-between font-mono-tabular text-[10px] text-[#8A7A68]">
                        <span>
                          {run.createdAt ? new Date(String(run.createdAt)).toLocaleString() : '—'}
                        </span>
                        <span>{typeof run.durationMs === 'number' ? `${run.durationMs} ms` : '—'}</span>
                      </div>
                    </div>
                  ))}
                </div>

                {/* Desktop table */}
                <div className="hidden md:block overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="border-b border-[#5E503F]/50 font-mono-tabular text-[11px] text-[#8A7A68]">
                        <th className="py-2 pr-4">Timestamp</th>
                        <th className="py-2 pr-4">Agent</th>
                        <th className="py-2 pr-4">Equipment</th>
                        <th className="py-2 pr-4">Status</th>
                        <th className="py-2 pr-4">Outcome</th>
                        <th className="py-2">Duration</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#5E503F]/40">
                      {recentAgentRuns.slice(0, 15).map((run, idx) => (
                        <tr
                          key={String(run.runId || idx)}
                          className="hover:bg-[#181412] transition-colors"
                        >
                          <td className="py-2 pr-4 font-mono-tabular text-[#A9927D] whitespace-nowrap">
                            {run.createdAt
                              ? new Date(String(run.createdAt)).toLocaleString()
                              : '—'}
                          </td>
                          <td className="py-2 pr-4 font-medium text-[#F2F4F3] whitespace-nowrap">
                            {String(run.agentName || 'Unknown')}
                          </td>
                          <td className="py-2 pr-4 font-mono-tabular text-[#F2F4F3] whitespace-nowrap">
                            {String(run.equipmentId || '—')}
                          </td>
                          <td className="py-2 pr-4 font-mono-tabular">
                            <span
                              className={
                                run.status === 'FAILED' ? 'text-[#E07A86]' : 'text-[#6B9E78]'
                              }
                            >
                              {String(run.status || 'COMPLETED')}
                            </span>
                          </td>
                          <td className="py-2 pr-4 font-mono-tabular text-[#A9927D]">
                            {String(run.outcomeCode || '—')}
                          </td>
                          <td className="py-2 font-mono-tabular text-[#8A7A68]">
                            {typeof run.durationMs === 'number' ? `${run.durationMs} ms` : '—'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
