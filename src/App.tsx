import React, { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import {
  Activity,
  BarChart3,
  BookOpen,
  Box,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ClipboardCheck,
  Cpu,
  FileSearch,
  FileText,
  History,
  Home,
  Server,
  Settings,
  Sparkles,
  Wrench,
  X,
} from 'lucide-react';
import {
  AnomalyRecord,
  EquipmentAsset,
  KnowledgeDocItem,
  MaintenanceHistoryRecord,
  MaintenanceReportRecord,
  ModuleId,
  MultimodalDiagnosisResult,
  Phase2DataSource,
  Phase2EquipmentType,
  PredictiveInsightRecord,
  ProposedWorkOrderAction,
  SavedEquipmentRecord,
  SimulationScenarioId,
  StoredFaultEventRecord,
  SystemOverviewResponse,
  TelemetryPoint,
  UserPersona,
  UserProfileRecord,
  WorkOrderRecord,
} from './types/fieldfix';
import {
  buildAssetComponents,
  createInitialAssets,
  deriveHealthStatus,
  evaluateAssetAnomalies,
  generateTelemetryTick,
  INITIAL_PREVENTIVE_SCHEDULE,
  SIMULATION_SCENARIOS,
} from './lib/telemetryEngine';
import {
  auth,
  signInWithGoogle,
  signOutUser,
  testFirestoreConnection,
} from './lib/firebase';
import {
  createSavedEquipment,
  fetchCurrentUserProfile,
  fetchPredictiveInsights,
  fetchSavedEquipment,
  fetchStoredFaultEvents,
  fetchStoredMaintenanceHistory,
  fetchSystemOverview,
  updateEquipmentStatus,
  updateSavedEquipment,
} from './lib/apiClient';
import {
  ensureUserProfile,
  loadLocalDemoState,
  loadUserRecordsFromFirestore,
  saveAnomalyToFirestore,
  saveDiagnosisToFirestore,
  saveKnowledgeDocToFirestore,
  saveLocalDemoState,
  saveMaintenanceHistoryToFirestore,
  saveReportToFirestore,
  saveTelemetrySnapshotToFirestore,
  saveWorkOrderToFirestore,
  seedInitialEquipmentInFirestore,
  updateUserPersonaInFirestore,
  updateWorkOrderInFirestore,
} from './lib/persistence';
import { ErrorBoundary } from './components/ErrorBoundary';
import { WorkspaceSkeleton } from './components/ui/Skeleton';
import { ToastProvider, useToast } from './components/ui/ToastContext';
import { ConfirmDialog } from './components/ui/ConfirmDialog';
import { AppHeader } from './components/layout/AppHeader';
import { AppBottomNav } from './components/layout/AppBottomNav';
import { AppSearchModal } from './components/layout/AppSearchModal';
import { OperatorProfileModal } from './components/layout/OperatorProfileModal';
import type { AgentWorkbenchTab } from './components/views/AutonomousAgentView';

const HeroOverviewView = lazy(() =>
  import('./components/views/HeroOverviewView').then((m) => ({ default: m.HeroOverviewView }))
);
const CommandCenterView = lazy(() =>
  import('./components/views/CommandCenterView').then((m) => ({ default: m.CommandCenterView }))
);
const EquipmentView = lazy(() =>
  import('./components/views/EquipmentView').then((m) => ({ default: m.EquipmentView }))
);
const AutonomousAgentView = lazy(() =>
  import('./components/views/AutonomousAgentView').then((m) => ({ default: m.AutonomousAgentView }))
);
const MultimodalFaultView = lazy(() =>
  import('./components/views/MultimodalFaultView').then((m) => ({ default: m.MultimodalFaultView }))
);
const MonitoringTwinView = lazy(() =>
  import('./components/views/MonitoringTwinView').then((m) => ({ default: m.MonitoringTwinView }))
);
const KnowledgeRagView = lazy(() =>
  import('./components/views/KnowledgeRagView').then((m) => ({ default: m.KnowledgeRagView }))
);
const PredictiveAnalyticsView = lazy(() =>
  import('./components/views/PredictiveAnalyticsView').then((m) => ({ default: m.PredictiveAnalyticsView }))
);
const MaintenanceReportsView = lazy(() =>
  import('./components/views/MaintenanceReportsView').then((m) => ({ default: m.MaintenanceReportsView }))
);
const SettingsView = lazy(() =>
  import('./components/views/SettingsView').then((m) => ({ default: m.SettingsView }))
);

interface NavItem {
  id: ModuleId;
  section: string;
  label: string;
  icon: React.FC<{ className?: string }>;
}

const NAV_GROUPS: Array<{ title: string; items: NavItem[] }> = [
  {
    title: 'OVERVIEW',
    items: [
      { id: 'command', section: 'Overview', label: 'Home Hub', icon: Home },
      { id: 'hero', section: 'Overview', label: '3D Site Showcase', icon: Sparkles },
    ],
  },
  {
    title: 'OPERATIONS',
    items: [
      { id: 'equipment', section: 'Operations', label: 'Equipment', icon: Server },
      { id: 'telemetry', section: 'Operations', label: 'Monitoring', icon: Activity },
      { id: 'work_orders', section: 'Operations', label: 'Work Orders', icon: ClipboardCheck },
      { id: 'maintenance', section: 'Operations', label: 'Maintenance', icon: Wrench },
      { id: 'history', section: 'Operations', label: 'Maintenance History', icon: History },
    ],
  },
  {
    title: 'INTELLIGENCE',
    items: [
      { id: 'agent', section: 'Intelligence', label: 'AI Agents', icon: Cpu },
      { id: 'multimodal', section: 'Intelligence', label: 'Fault Intelligence', icon: FileSearch },
      { id: 'monitoring', section: 'Intelligence', label: 'Digital Twin', icon: Box },
      { id: 'analytics', section: 'Intelligence', label: 'Predictive Analytics', icon: BarChart3 },
      { id: 'knowledge', section: 'Intelligence', label: 'Knowledge Engine', icon: BookOpen },
    ],
  },
  {
    title: 'REPORTING',
    items: [{ id: 'reports', section: 'Reporting', label: 'Reports', icon: FileText }],
  },
  {
    title: 'SYSTEM',
    items: [{ id: 'settings', section: 'System', label: 'Settings', icon: Settings }],
  },
];

const ALL_NAV_ITEMS: NavItem[] = NAV_GROUPS.flatMap((g) => g.items);

const SEED_WORK_ORDERS: WorkOrderRecord[] = [
  {
    id: 'wo-seed-101',
    orderCode: 'WO-1041',
    assetId: 'bess-01',
    assetName: 'LFP Battery Monitoring Cabinet — Bay A',
    title: 'Scheduled Enclosure Intake Filter & Thermal Log Verification',
    description:
      'Preventive external airflow review and telemetry log archival for Bay A LFP cabinet. Non-intrusive perimeter inspection only; escalate internal access to authorized BESS personnel.',
    priority: 'medium',
    status: 'open',
    source: 'manual',
    assignedRole: 'technician',
    checklistItems: [
      { label: 'Confirm cabinet intake louvers are free of dust buildup from outside perimeter', completed: true },
      { label: 'Archive BMS cell delta-V and rack thermal trend logs', completed: false },
      { label: 'Escalate to authorized BESS engineer if thermal slope exceeds advisory band', completed: false },
    ],
    dueDate: '2026-12-22',
    createdAt: '2026-12-14T09:15:00.000Z',
    updatedAt: '2026-12-14T09:15:00.000Z',
  },
];

function computeAllAnomalies(assets: EquipmentAsset[]): AnomalyRecord[] {
  return assets.flatMap((asset) => evaluateAssetAnomalies(asset));
}

function FieldFixWorkspace() {
  const { pushToast } = useToast();
  const [activeModule, setActiveModule] = useState<ModuleId>('command');
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [mobileSearchOpen, setMobileSearchOpen] = useState(false);
  const [profileModalOpen, setProfileModalOpen] = useState(false);
  const [signOutConfirmOpen, setSignOutConfirmOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>({});
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchFocused, setSearchFocused] = useState(false);
  const [preselectedReportId, setPreselectedReportId] = useState<string | null>(null);
  const [agentInitialTab, setAgentInitialTab] = useState<AgentWorkbenchTab>('copilot');
  const searchInputRef = useRef<HTMLInputElement>(null);

  const [reducedMotion, setReducedMotion] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem('ff_reduced_motion') === 'true';
    } catch {
      return false;
    }
  });

  // Auth & persistence state
  const [authReady, setAuthReady] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [userProfile, setUserProfile] = useState<UserProfileRecord | null>(null);
  const [authBusy, setAuthBusy] = useState(false);
  const [authNotice, setAuthNotice] = useState<string | null>(null);
  const [firestoreOnline, setFirestoreOnline] = useState<boolean>(true);
  const [persona, setPersona] = useState<UserPersona>('manager');

  // Phase 2 Firestore-backed persistent collections
  const [savedEquipment, setSavedEquipment] = useState<SavedEquipmentRecord[]>([]);
  const [savedFaultEvents, setSavedFaultEvents] = useState<StoredFaultEventRecord[]>([]);
  const [maintenanceHistory, setMaintenanceHistory] = useState<MaintenanceHistoryRecord[]>([]);
  const [systemOverview, setSystemOverview] = useState<SystemOverviewResponse | null>(null);
  const [predictiveInsights, setPredictiveInsights] = useState<PredictiveInsightRecord[]>([]);
  const [cloudLoading, setCloudLoading] = useState<boolean>(false);
  const [cloudError, setCloudError] = useState<string | null>(null);

  // Equipment & telemetry simulation state
  const [assets, setAssets] = useState<EquipmentAsset[]>(() => createInitialAssets());
  const [activeScenario, setActiveScenario] = useState<SimulationScenarioId>('nominal');
  const [simRunning, setSimRunning] = useState<boolean>(true);
  const [selectedAssetId, setSelectedAssetId] = useState<string>('bess-01');
  const [selectedComponentId, setSelectedComponentId] = useState<string>('bms_rack_3');
  const [agentInitialPrompt, setAgentInitialPrompt] = useState<string | null>(null);

  // Operational records
  const [workOrders, setWorkOrders] = useState<WorkOrderRecord[]>(SEED_WORK_ORDERS);
  const [diagnoses, setDiagnoses] = useState<MultimodalDiagnosisResult[]>([]);
  const [reports, setReports] = useState<MaintenanceReportRecord[]>([]);

  const stepRef = useRef<number>(16);
  const scenarioElapsedRef = useRef<number>(0);
  const scenarioRef = useRef<SimulationScenarioId>('nominal');
  const lastSavedAnomKeysRef = useRef<Set<string>>(new Set());

  const anomalies = useMemo(() => computeAllAnomalies(assets), [assets]);

  // Keyboard shortcut Cmd/Ctrl + K to focus Global Search
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        searchInputRef.current?.focus();
        setSearchFocused(true);
      } else if (e.key === 'Escape') {
        setSearchFocused(false);
        setNotificationsOpen(false);
        searchInputRef.current?.blur();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  // Verify Firestore reachability once on startup
  useEffect(() => {
    let active = true;
    testFirestoreConnection().then((res) => {
      if (active) setFirestoreOnline(res.online);
    });
    return () => {
      active = false;
    };
  }, []);

  const refreshCloudData = useCallback(async () => {
    if (!auth.currentUser) return;
    setCloudLoading(true);
    setCloudError(null);
    try {
      const [eqRes, faultRes, histRes, ovRes, predRes] = await Promise.all([
        fetchSavedEquipment({ limit: 50 }),
        fetchStoredFaultEvents({ limit: 50 }),
        fetchStoredMaintenanceHistory({ limit: 50 }),
        fetchSystemOverview().catch(() => null),
        fetchPredictiveInsights().catch(() => ({ insights: [] })),
      ]);
      setSavedEquipment(eqRes.equipment);
      setSavedFaultEvents(faultRes.faultEvents);
      setMaintenanceHistory(histRes.maintenanceHistory);
      if (ovRes) setSystemOverview(ovRes);
      if (predRes?.insights) setPredictiveInsights(predRes.insights);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to load Firestore records.';
      setCloudError(msg);
    } finally {
      setCloudLoading(false);
    }
  }, []);

  // Firebase auth subscription + initial data hydration
  useEffect(() => {
    const localDemo = loadLocalDemoState();
    setPersona(localDemo.persona);
    if (localDemo.workOrders.length > 0) setWorkOrders(localDemo.workOrders);
    if (localDemo.diagnoses.length > 0) setDiagnoses(localDemo.diagnoses);
    if (localDemo.reports.length > 0) setReports(localDemo.reports);

    const unsubscribe = onAuthStateChanged(auth, async (fbUser) => {
      setUser(fbUser);
      setAuthReady(true);
      setAuthNotice(null);

      if (!fbUser) {
        setUserProfile(null);
        setSavedEquipment([]);
        setSavedFaultEvents([]);
        setMaintenanceHistory([]);
        setSystemOverview(null);
        setPredictiveInsights([]);
        setCloudError(null);
        return;
      }

      setCloudLoading(true);
      setCloudError(null);
      try {
        const savedPersona = await ensureUserProfile(
          fbUser.uid,
          fbUser.email || '',
          fbUser.displayName || 'FieldFix Operator',
          localDemo.persona
        );
        setPersona(savedPersona);

        try {
          const profile = await fetchCurrentUserProfile();
          setUserProfile(profile);
        } catch (profileErr) {
          console.error('User profile API warning:', profileErr);
        }

        await seedInitialEquipmentInFirestore(createInitialAssets());
        const [remote, eqRes, faultRes, histRes, ovRes, predRes] = await Promise.all([
          loadUserRecordsFromFirestore(),
          fetchSavedEquipment({ limit: 50 }),
          fetchStoredFaultEvents({ limit: 50 }),
          fetchStoredMaintenanceHistory({ limit: 50 }),
          fetchSystemOverview().catch(() => null),
          fetchPredictiveInsights().catch(() => ({ insights: [] })),
        ]);

        setSavedEquipment(eqRes.equipment);
        setSavedFaultEvents(faultRes.faultEvents);
        setMaintenanceHistory(histRes.maintenanceHistory);
        if (ovRes) setSystemOverview(ovRes);
        if (predRes?.insights) setPredictiveInsights(predRes.insights);

        if (remote.workOrders.length > 0) {
          setWorkOrders(
            remote.workOrders.sort(
              (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
            )
          );
        }
        if (remote.diagnoses.length > 0) {
          setDiagnoses(
            remote.diagnoses.sort(
              (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
            )
          );
        }
        if (remote.reports.length > 0) {
          setReports(
            remote.reports.sort(
              (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
            )
          );
        }
      } catch (err) {
        console.error('Firebase hydration warning:', err);
        const msg = err instanceof Error ? err.message : 'Cloud records could not be loaded right now.';
        setCloudError(msg);
        setAuthNotice('Signed in, but cloud records could not be loaded right now.');
      } finally {
        setCloudLoading(false);
      }
    });

    return () => unsubscribe();
  }, []);

  // Persist local demo state when unauthenticated
  useEffect(() => {
    if (!authReady || user) return;
    saveLocalDemoState({ workOrders, diagnoses, reports, persona });
  }, [authReady, user, workOrders, diagnoses, reports, persona]);

  // 1Hz deterministic telemetry simulation loop (client-side only; zero Firestore spam)
  useEffect(() => {
    if (!simRunning) return;
    const interval = window.setInterval(() => {
      stepRef.current += 1;
      if (scenarioRef.current !== 'nominal') {
        scenarioElapsedRef.current += 1;
      }
      const nextStep = stepRef.current;
      const elapsed = scenarioElapsedRef.current;
      const scen = scenarioRef.current;
      const nowMs = Date.now();

      setAssets((prev) =>
        prev.map((asset) => {
          const tick = generateTelemetryTick(asset.id, nextStep, scen, elapsed, nowMs);
          const nextHistory = [...asset.history.slice(-39), tick];
          const updated: EquipmentAsset = {
            ...asset,
            provenance: 'simulated',
            latest: tick,
            history: nextHistory,
            components: buildAssetComponents(asset.id, tick),
          };
          const assetAnoms = evaluateAssetAnomalies(updated);
          updated.healthStatus = deriveHealthStatus(assetAnoms);
          return updated;
        })
      );
    }, 1000);

    return () => window.clearInterval(interval);
  }, [simRunning]);

  // Persist newly triggered discrete anomalies once per scenario event when signed in
  useEffect(() => {
    if (!user || anomalies.length === 0) return;
    for (const anom of anomalies) {
      const key = `${activeScenario}:${anom.id}:${anom.severity}`;
      if (!lastSavedAnomKeysRef.current.has(key)) {
        lastSavedAnomKeysRef.current.add(key);
        saveAnomalyToFirestore(anom).catch((err) => {
          console.error('Anomaly save warning:', err);
        });
      }
    }
  }, [user, anomalies, activeScenario]);

  const handleSelectScenario = useCallback((scenarioId: SimulationScenarioId) => {
    setActiveScenario(scenarioId);
    scenarioRef.current = scenarioId;
    scenarioElapsedRef.current = scenarioId === 'nominal' ? 0 : 4;
    if (scenarioId === 'nominal') {
      lastSavedAnomKeysRef.current.clear();
    }

    const meta = SIMULATION_SCENARIOS.find((s) => s.id === scenarioId);
    if (meta) {
      setSelectedAssetId(meta.targetAssetId);
      setSelectedComponentId(meta.targetComponentId);
    }

    stepRef.current += 1;
    const stepNow = stepRef.current;
    const elapsedNow = scenarioElapsedRef.current;
    const nowMs = Date.now();
    setAssets((prev) =>
      prev.map((asset) => {
        const tick = generateTelemetryTick(asset.id, stepNow, scenarioId, elapsedNow, nowMs);
        const nextHistory = [...asset.history.slice(-39), tick];
        const updated: EquipmentAsset = {
          ...asset,
          provenance: 'simulated',
          latest: tick,
          history: nextHistory,
          components: buildAssetComponents(asset.id, tick),
        };
        updated.healthStatus = deriveHealthStatus(evaluateAssetAnomalies(updated));
        return updated;
      })
    );
  }, []);

  const handleResetSimulation = useCallback(() => {
    setActiveScenario('nominal');
    scenarioRef.current = 'nominal';
    scenarioElapsedRef.current = 0;
    stepRef.current = 16;
    lastSavedAnomKeysRef.current.clear();
    setAssets(createInitialAssets());
    setSelectedAssetId('bess-01');
    setSelectedComponentId('bms_rack_3');
  }, []);

  const handleManualTelemetrySubmit = useCallback(
    async (assetId: string, point: TelemetryPoint) => {
      setAssets((prev) =>
        prev.map((asset) => {
          if (asset.id !== assetId) return asset;
          const nextHistory = [...asset.history.slice(-39), point];
          const updated: EquipmentAsset = {
            ...asset,
            provenance: point.provenance,
            latest: point,
            history: nextHistory,
            components: buildAssetComponents(asset.id, point),
          };
          updated.healthStatus = deriveHealthStatus(evaluateAssetAnomalies(updated));
          return updated;
        })
      );

      if (user) {
        await saveTelemetrySnapshotToFirestore(assetId, point);
      }
    },
    [user]
  );

  const handleSignIn = async () => {
    setAuthBusy(true);
    setAuthNotice(null);
    try {
      await signInWithGoogle();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Sign-in cancelled or failed.';
      setAuthNotice(msg.includes('popup-closed') ? 'Google sign-in popup closed.' : msg);
    } finally {
      setAuthBusy(false);
    }
  };

  const handleSignOut = async () => {
    setAuthBusy(true);
    try {
      await signOutUser();
      setSignOutConfirmOpen(false);
      pushToast({ title: 'Signed out — Local Demo Mode active', tone: 'info' });
    } finally {
      setAuthBusy(false);
    }
  };

  const handleSwitchPersona = async (nextPersona: UserPersona) => {
    setPersona(nextPersona);
    pushToast({
      title: `Switched to ${nextPersona === 'manager' ? 'Manager' : 'Technician'} view`,
      tone: 'info',
    });
    if (user) {
      try {
        await updateUserPersonaInFirestore(user.uid, nextPersona);
      } catch (err) {
        console.error('Persona update warning:', err);
      }
    }
  };

  const handleSelectAsset = useCallback(
    (assetId: string) => {
      setSelectedAssetId(assetId);
      const target = assets.find((a) => a.id === assetId);
      if (target && target.components.length > 0) {
        const flagged = target.components.find((c) => c.status !== 'nominal');
        setSelectedComponentId(flagged ? flagged.id : target.components[0].id);
      }
    },
    [assets]
  );

  const handleInspectAsset3D = useCallback(
    (assetId: string) => {
      handleSelectAsset(assetId);
      setActiveModule('monitoring');
    },
    [handleSelectAsset]
  );

  const handleInvestigateAssetAgent = useCallback(
    (assetId: string, componentId?: string) => {
      const asset = assets.find((a) => a.id === assetId);
      const comp = asset?.components.find((c) => c.id === componentId);
      setSelectedAssetId(assetId);
      if (componentId) setSelectedComponentId(componentId);

      const prompt = comp
        ? `Investigate ${asset?.assetCode || assetId} (${comp.name}, ${comp.currentReadingLabel}). Run telemetry, anomaly, RAG documentation, and maintenance history checks, then propose a safe escalation work order if warranted.`
        : `Investigate ${asset?.assetCode || assetId} (${asset?.name || 'selected asset'}). Inspect telemetry, active anomaly rules, technical documentation, and maintenance history, and recommend safe next steps.`;

      setAgentInitialPrompt(prompt);
      setActiveModule('agent');
    },
    [assets]
  );

  const handleCreateWorkOrder = useCallback(
    async (draft: Omit<WorkOrderRecord, 'id' | 'orderCode' | 'createdAt' | 'updatedAt'>) => {
      const nowIso = new Date().toISOString();
      const orderNum = 1042 + workOrders.length;
      const newOrder: WorkOrderRecord = {
        ...draft,
        id: `wo_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        orderCode: `WO-${orderNum}`,
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      setWorkOrders((prev) => [newOrder, ...prev]);
      if (user) {
        await saveWorkOrderToFirestore(newOrder);
      }
    },
    [workOrders.length, user]
  );

  const handleApproveWorkOrderProposal = useCallback(
    async (proposal: ProposedWorkOrderAction) => {
      const asset = assets.find((a) => a.id === proposal.assetId) || assets[0];
      await handleCreateWorkOrder({
        assetId: asset.id,
        assetName: asset.name,
        title: proposal.title,
        description: proposal.description,
        priority: proposal.priority,
        status: 'open',
        source: 'agent_proposal',
        assignedRole: proposal.assignedRole,
        checklistItems: (proposal.checklistItems || []).map((item) => ({
          label: item.label,
          completed: Boolean(item.completed),
        })),
        dueDate: new Date(Date.now() + 86400000 * 2).toISOString().slice(0, 10),
      });
    },
    [assets, handleCreateWorkOrder]
  );

  const handleSaveDiagnosis = useCallback(
    async (diag: MultimodalDiagnosisResult) => {
      setDiagnoses((prev) => [diag, ...prev]);
      if (user) {
        await saveDiagnosisToFirestore(diag);
      }
    },
    [user]
  );

  const handleCreateWorkOrderFromDiagnosis = useCallback(
    async (diag: MultimodalDiagnosisResult) => {
      await handleCreateWorkOrder({
        assetId: diag.assetId,
        assetName: diag.assetName,
        title: `Fault Escalation — ${diag.assetName}`,
        description: [
          diag.observableEvidence[0] ? `Observed: ${diag.observableEvidence[0]}` : '',
          diag.possibleExplanations[0] ? `Candidate cause: ${diag.possibleExplanations[0]}` : '',
          diag.safetyNotice,
        ]
          .filter(Boolean)
          .join(' '),
        priority: diag.safetyEscalationRequired ? 'critical' : 'high',
        status: 'open',
        source: 'multimodal_diagnosis',
        assignedRole: diag.safetyEscalationRequired ? 'manager' : 'technician',
        linkedDiagnosisId: diag.id,
        checklistItems: diag.safeNextActions.slice(0, 5).map((label) => ({ label, completed: false })),
        dueDate: new Date(Date.now() + 86400000).toISOString().slice(0, 10),
      });
      setActiveModule('maintenance');
    },
    [handleCreateWorkOrder]
  );

  const handleCreateEquipment = useCallback(
    async (payload: {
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
    }) => {
      const created = await createSavedEquipment(payload);
      setSavedEquipment((prev) => [created, ...prev]);
      return created;
    },
    []
  );

  const handleUpdateEquipment = useCallback(
    async (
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
    ) => {
      const updated = await updateSavedEquipment(equipmentId, payload);
      setSavedEquipment((prev) =>
        prev.map((item) => (item.equipmentId === equipmentId ? updated : item))
      );
      return updated;
    },
    []
  );

  const handleUpdateEquipmentStatus = useCallback(
    async (
      equipmentId: string,
      operationalStatus: SavedEquipmentRecord['operationalStatus'],
      statusReason?: string
    ) => {
      const updated = await updateEquipmentStatus(equipmentId, operationalStatus, statusReason);
      setSavedEquipment((prev) =>
        prev.map((item) => (item.equipmentId === equipmentId ? updated : item))
      );
      return updated;
    },
    []
  );

  const handleUpdateWorkOrderStatus = useCallback(
    async (orderId: string, status: WorkOrderRecord['status']) => {
      const nowIso = new Date().toISOString();
      const targetOrder = workOrders.find((w) => w.id === orderId);
      setWorkOrders((prev) =>
        prev.map((w) => (w.id === orderId ? { ...w, status, updatedAt: nowIso } : w))
      );
      if (user) {
        await updateWorkOrderInFirestore(orderId, { status });
        if (status === 'completed' && targetOrder) {
          const matchingEq =
            savedEquipment.find((eq) => eq.equipmentId === targetOrder.assetId) ||
            savedEquipment.find((eq) => eq.equipmentId.startsWith(`${targetOrder.assetId}_`)) ||
            savedEquipment[0];
          if (matchingEq) {
            try {
              await saveMaintenanceHistoryToFirestore({
                equipmentId: matchingEq.equipmentId,
                workOrderId: targetOrder.id,
                maintenanceDescription: `${targetOrder.orderCode}: ${targetOrder.title} — ${targetOrder.description}`,
                completedBy: user.displayName || user.email || user.uid,
                completionStatus: 'completed',
              });
              const histRes = await fetchStoredMaintenanceHistory({ limit: 50 });
              setMaintenanceHistory(histRes.maintenanceHistory);
            } catch (histErr) {
              console.error('Maintenance history save warning:', histErr);
            }
          }
        }
      }
    },
    [user, workOrders, savedEquipment]
  );

  const handleToggleChecklistItem = useCallback(
    async (orderId: string, itemIdx: number) => {
      let updatedItems: WorkOrderRecord['checklistItems'] | null = null;
      const nowIso = new Date().toISOString();
      setWorkOrders((prev) =>
        prev.map((w) => {
          if (w.id !== orderId) return w;
          const next = w.checklistItems.map((it, idx) =>
            idx === itemIdx ? { ...it, completed: !it.completed } : it
          );
          updatedItems = next;
          return { ...w, checklistItems: next, updatedAt: nowIso };
        })
      );
      if (user && updatedItems) {
        await updateWorkOrderInFirestore(orderId, { checklistItems: updatedItems });
      }
    },
    [user]
  );

  const handleSaveReport = useCallback(
    async (report: MaintenanceReportRecord) => {
      setReports((prev) => [report, ...prev]);
      if (user) {
        await saveReportToFirestore(report);
      }
    },
    [user]
  );

  const handleDocumentIndexed = useCallback(
    async (docItem: KnowledgeDocItem) => {
      if (!user) return;
      await saveKnowledgeDocToFirestore({
        id: docItem.id,
        title: docItem.title,
        category: docItem.category,
        sourceType: docItem.sourceType,
        chunkCount: docItem.chunkCount,
      });
    },
    [user]
  );

  const activeNav = ALL_NAV_ITEMS.find((n) => n.id === activeModule) || ALL_NAV_ITEMS[0];
  const openWorkOrderCount = workOrders.filter((w) => w.status !== 'completed').length;
  const openFaultCount = savedFaultEvents.filter(
    (f) => f.status !== 'resolved' && f.eventStatus !== 'RESOLVED'
  ).length;
  const totalAlertCount = anomalies.length + openFaultCount;

  // Global search results across modules, assets, fault events, and work orders
  const searchResults = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return [];
    const results: Array<{
      id: string;
      kind: string;
      title: string;
      subtitle: string;
      action: () => void;
    }> = [];

    for (const nav of ALL_NAV_ITEMS) {
      if (nav.label.toLowerCase().includes(q) || nav.section.toLowerCase().includes(q)) {
        results.push({
          id: `nav-${nav.id}`,
          kind: 'MODULE',
          title: nav.label,
          subtitle: nav.section,
          action: () => {
            setActiveModule(nav.id);
            setSearchQuery('');
            setSearchFocused(false);
          },
        });
      }
    }

    for (const asset of assets) {
      if (
        asset.name.toLowerCase().includes(q) ||
        asset.assetCode.toLowerCase().includes(q) ||
        asset.category.toLowerCase().includes(q)
      ) {
        results.push({
          id: `asset-${asset.id}`,
          kind: '3D ASSET',
          title: `${asset.assetCode} — ${asset.name}`,
          subtitle: `${asset.capacityLabel} · ${asset.healthStatus.toUpperCase()}`,
          action: () => {
            handleInspectAsset3D(asset.id);
            setSearchQuery('');
            setSearchFocused(false);
          },
        });
      }
    }

    for (const eq of savedEquipment) {
      if (
        eq.equipmentName.toLowerCase().includes(q) ||
        eq.assetCode.toLowerCase().includes(q) ||
        eq.equipmentType.toLowerCase().includes(q)
      ) {
        results.push({
          id: `eq-${eq.equipmentId}`,
          kind: 'REGISTRY',
          title: `${eq.assetCode} — ${eq.equipmentName}`,
          subtitle: `${eq.manufacturer} · ${eq.installationLocation}`,
          action: () => {
            setActiveModule('equipment');
            setSearchQuery('');
            setSearchFocused(false);
          },
        });
      }
    }

    for (const wo of workOrders) {
      if (
        wo.title.toLowerCase().includes(q) ||
        wo.orderCode.toLowerCase().includes(q) ||
        wo.assetName.toLowerCase().includes(q)
      ) {
        results.push({
          id: `wo-${wo.id}`,
          kind: 'WORK ORDER',
          title: `${wo.orderCode} — ${wo.title}`,
          subtitle: `${wo.priority.toUpperCase()} · ${wo.status.replace('_', ' ')}`,
          action: () => {
            setActiveModule('work_orders');
            setSearchQuery('');
            setSearchFocused(false);
          },
        });
      }
    }

    for (const fe of savedFaultEvents) {
      if (
        fe.faultCategory.toLowerCase().includes(q) ||
        (fe.observation || fe.description || '').toLowerCase().includes(q)
      ) {
        results.push({
          id: `fe-${fe.faultId}`,
          kind: 'FAULT',
          title: fe.faultCategory,
          subtitle: `${fe.severity} · ${fe.equipmentName || fe.equipmentId}`,
          action: () => {
            setActiveModule('multimodal');
            setSearchQuery('');
            setSearchFocused(false);
          },
        });
      }
    }

    return results.slice(0, 8);
  }, [searchQuery, assets, savedEquipment, workOrders, savedFaultEvents, handleInspectAsset3D]);

  const handleToggleReducedMotion = useCallback((next: boolean) => {
    setReducedMotion(next);
    try {
      window.localStorage.setItem('ff_reduced_motion', String(next));
    } catch {
      // ignore storage quota errors
    }
  }, []);

  const handleNavClick = useCallback((mod: ModuleId) => {
    setActiveModule(mod);
    setMobileNavOpen(false);
    setNotificationsOpen(false);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, []);

  const handleOpenAgentTab = useCallback((tab: AgentWorkbenchTab) => {
    setAgentInitialTab(tab);
    setActiveModule('agent');
    setMobileNavOpen(false);
    setNotificationsOpen(false);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, []);

  const toggleGroupCollapse = useCallback((groupTitle: string) => {
    setCollapsedGroups((prev) => ({ ...prev, [groupTitle]: !prev[groupTitle] }));
  }, []);

  return (
    <div
      className={`min-h-screen bg-[#0A0908] text-[#F2F4F3] flex flex-col lg:flex-row ${
        reducedMotion ? 'motion-reduce' : ''
      }`}
    >
      {/* DESKTOP GROUPED COLLAPSIBLE SIDEBAR */}
      <aside
        className={`hidden lg:flex lg:flex-col lg:shrink-0 lg:sticky lg:top-0 lg:h-screen bg-[#12100E] border-r border-[#5E503F]/45 transition-[width] duration-200 no-print ${
          sidebarCollapsed ? 'lg:w-[74px]' : 'lg:w-64'
        }`}
      >
        {/* Brand Identity + Collapse Control */}
        <div className="h-14 px-3.5 border-b border-[#5E503F]/45 flex items-center justify-between gap-2 shrink-0">
          <button
            type="button"
            onClick={() => handleNavClick('command')}
            title="Home Hub"
            className="flex items-center gap-2.5 text-left hover:opacity-90 transition-opacity cursor-pointer min-w-0"
          >
            <div className="w-8 h-8 rounded-xl shrink-0 bg-[#49111C] border border-[#7A2334] text-[#F2F4F3] flex items-center justify-center font-display font-bold text-xs tracking-tight">
              FF
            </div>
            {!sidebarCollapsed && (
              <div className="min-w-0">
                <div className="text-[13px] font-display font-bold tracking-tight text-[#F2F4F3] leading-none truncate">
                  FIELDFIX <span className="text-[#A9927D]">AI</span>
                </div>
                <div className="text-[10px] font-mono-tabular text-[#8A7A68] mt-1 leading-none truncate">
                  Solar PV &amp; BMS
                </div>
              </div>
            )}
          </button>

          <button
            type="button"
            onClick={() => setSidebarCollapsed((v) => !v)}
            aria-label={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            title={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            className="w-8 h-8 rounded-xl shrink-0 flex items-center justify-center border border-[#5E503F]/50 bg-[#0A0908] text-[#A9927D] hover:text-[#F2F4F3] hover:border-[#A9927D] cursor-pointer ff-press"
          >
            {sidebarCollapsed ? <ChevronRight className="w-3.5 h-3.5" /> : <ChevronLeft className="w-3.5 h-3.5" />}
          </button>
        </div>

        {/* Prominent 1-Tap AI Copilot Action Button (Krishi Rakshak Sidebar Pattern) */}
        <div className="px-2.5 pt-3 shrink-0">
          <button
            type="button"
            onClick={() => handleOpenAgentTab('copilot')}
            title="Ask AI Maintenance Copilot"
            className={`w-full min-h-[42px] rounded-2xl bg-[#49111C] border border-[#7A2334] hover:bg-[#631826] text-[#F2F4F3] flex items-center ${
              sidebarCollapsed ? 'justify-center px-2' : 'justify-center gap-2 px-3'
            } text-xs font-semibold transition-colors cursor-pointer ff-press`}
          >
            <Sparkles className="w-4 h-4 text-[#D96B7D] shrink-0" />
            {!sidebarCollapsed && <span>AI Maintenance Copilot</span>}
          </button>
        </div>

        {/* Grouped Navigation */}
        <nav aria-label="Workspace modules" className="flex-1 overflow-y-auto px-2.5 py-3 space-y-4">
          {NAV_GROUPS.map((group) => {
            const isGroupCollapsed = Boolean(collapsedGroups[group.title]);
            return (
              <div key={group.title} className="space-y-1">
                {!sidebarCollapsed && (
                  <button
                    type="button"
                    onClick={() => toggleGroupCollapse(group.title)}
                    className="w-full px-2.5 py-1 flex items-center justify-between text-[10px] font-mono-tabular tracking-widest text-[#8A7A68] hover:text-[#A9927D] cursor-pointer"
                  >
                    <span>{group.title}</span>
                    {isGroupCollapsed ? (
                      <ChevronRight className="w-3 h-3" />
                    ) : (
                      <ChevronDown className="w-3 h-3" />
                    )}
                  </button>
                )}

                {(!isGroupCollapsed || sidebarCollapsed) && (
                  <div className="space-y-0.5">
                    {group.items.map((item) => {
                      const Icon = item.icon;
                      const isActive = activeModule === item.id;
                      const showAnomalyBadge =
                        (item.id === 'monitoring' || item.id === 'multimodal') && totalAlertCount > 0;
                      const showWoBadge = item.id === 'work_orders' && openWorkOrderCount > 0;

                      return (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => handleNavClick(item.id)}
                          title={item.label}
                          aria-current={isActive ? 'page' : undefined}
                          className={`w-full min-h-[40px] flex items-center ${
                            sidebarCollapsed ? 'justify-center px-2' : 'justify-between px-3'
                          } py-2 rounded-xl text-[13px] transition-colors border cursor-pointer ff-press ${
                            isActive
                              ? 'bg-[#181412] border-[#5E503F]/75 text-[#F2F4F3] font-medium shadow-sm'
                              : 'border-transparent text-[#A9927D] hover:bg-[#181412]/60 hover:text-[#F2F4F3]'
                          }`}
                        >
                          <span className="flex items-center gap-2.5 min-w-0">
                            <Icon
                              className={`w-4 h-4 shrink-0 ${
                                isActive ? 'text-[#D96B7D]' : 'text-[#8A7A68]'
                              }`}
                            />
                            {!sidebarCollapsed && <span className="truncate">{item.label}</span>}
                          </span>
                          {!sidebarCollapsed &&
                            (showAnomalyBadge ? (
                              <span className="font-mono-tabular text-[10px] px-1.5 py-0.5 rounded bg-[#49111C]/50 text-[#E07A86] border border-[#C84B59]/45 font-semibold">
                                {totalAlertCount}
                              </span>
                            ) : showWoBadge ? (
                              <span className="font-mono-tabular text-[10px] px-1.5 py-0.5 rounded bg-[#0A0908] text-[#A9927D] border border-[#5E503F]/60">
                                {openWorkOrderCount}
                              </span>
                            ) : null)}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}
        </nav>

        {/* Sidebar Footer: Compact Operator & Storage State */}
        {!sidebarCollapsed && (
          <div className="p-3.5 border-t border-[#5E503F]/45 space-y-2 bg-[#0A0908]/60">
            <div className="flex items-center justify-between text-[11px] font-mono-tabular">
              <span className="text-[#8A7A68]">TELEMETRY</span>
              <span className="text-[#C68B45]">SIMULATED</span>
            </div>
            <div className="flex items-center justify-between text-[11px] font-mono-tabular">
              <span className="text-[#8A7A68]">STORAGE</span>
              <span className={user ? 'text-[#6B9E78]' : 'text-[#A9927D]'}>
                {user ? 'FIREBASE SYNC' : 'LOCAL DEMO'}
              </span>
            </div>
            {!firestoreOnline && (
              <div className="text-[11px] text-[#C68B45]">
                Firestore offline — local cache active.
              </div>
            )}
          </div>
        )}
      </aside>

      {/* MOBILE SLIDE-OVER DRAWER */}
      {mobileNavOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex no-print">
          <div
            className="fixed inset-0 bg-[#0A0908]/85 backdrop-blur-xs"
            onClick={() => setMobileNavOpen(false)}
          />
          <div className="relative z-10 w-72 max-w-[85vw] bg-[#12100E] border-r border-[#5E503F]/50 flex flex-col h-full pt-safe pb-safe">
            <div className="h-14 px-4 border-b border-[#5E503F]/45 flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-xl bg-[#49111C] border border-[#7A2334] text-[#F2F4F3] flex items-center justify-center font-display font-bold text-xs">
                  FF
                </div>
                <span className="font-display font-bold text-sm text-[#F2F4F3]">
                  FIELDFIX <span className="text-[#A9927D]">AI</span>
                </span>
              </div>
              <button
                type="button"
                onClick={() => setMobileNavOpen(false)}
                className="min-w-[40px] min-h-[40px] rounded-xl flex items-center justify-center text-[#A9927D] hover:text-[#F2F4F3] cursor-pointer ff-press"
                aria-label="Close navigation menu"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <nav className="flex-1 overflow-y-auto p-3 space-y-4">
              {NAV_GROUPS.map((group) => (
                <div key={group.title} className="space-y-1">
                  <p className="px-2.5 text-[10px] font-mono-tabular tracking-widest text-[#8A7A68]">
                    {group.title}
                  </p>
                  {group.items.map((item) => {
                    const Icon = item.icon;
                    const isActive = activeModule === item.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => handleNavClick(item.id)}
                        className={`w-full min-h-[44px] flex items-center justify-between px-3 py-2 rounded-xl text-sm border cursor-pointer ff-press ${
                          isActive
                            ? 'bg-[#181412] border-[#5E503F]/75 text-[#F2F4F3] font-medium'
                            : 'border-transparent text-[#A9927D] hover:bg-[#181412]/60 hover:text-[#F2F4F3]'
                        }`}
                      >
                        <span className="flex items-center gap-2.5">
                          <Icon className={`w-4 h-4 ${isActive ? 'text-[#D96B7D]' : 'text-[#8A7A68]'}`} />
                          <span>{item.label}</span>
                        </span>
                      </button>
                    );
                  })}
                </div>
              ))}
            </nav>

            <div className="p-3.5 border-t border-[#5E503F]/45 text-xs text-[#A9927D] space-y-2 bg-[#0A0908]/60">
              <div className="flex items-center justify-between gap-2">
                <span>Role: {persona === 'manager' ? 'Fleet Manager' : 'Field Technician'}</span>
                <button
                  type="button"
                  onClick={() => handleSwitchPersona(persona === 'manager' ? 'technician' : 'manager')}
                  className="px-2.5 py-1 rounded-lg border border-[#5E503F]/60 bg-[#181412] text-[11px] text-[#F2F4F3] cursor-pointer ff-press"
                >
                  Switch
                </button>
              </div>
              <div className="text-[11px] text-[#8A7A68] truncate">
                {user ? `Synced (${user.email})` : 'Local Demo Mode'}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* MAIN CONTENT COLUMN */}
      <div className="flex-1 min-w-0 flex flex-col">
        <AppHeader
          activeModule={activeModule}
          activeSectionLabel={activeNav.section}
          activeModuleLabel={activeNav.label}
          searchQuery={searchQuery}
          searchFocused={searchFocused}
          searchInputRef={searchInputRef}
          searchResults={searchResults}
          onSearchQueryChange={setSearchQuery}
          onSearchFocusChange={setSearchFocused}
          onOpenMobileSearch={() => setMobileSearchOpen(true)}
          onOpenMobileDrawer={() => setMobileNavOpen(true)}
          onOpenProfileModal={() => setProfileModalOpen(true)}
          totalAlertCount={totalAlertCount}
          notificationsOpen={notificationsOpen}
          onToggleNotifications={() => setNotificationsOpen((v) => !v)}
          onCloseNotifications={() => setNotificationsOpen(false)}
          anomalies={anomalies}
          savedFaultEvents={savedFaultEvents}
          onNavigateModule={handleNavClick}
          persona={persona}
          authReady={authReady}
          userEmail={user?.email || null}
          userDisplayName={user?.displayName || null}
          isAuthenticated={Boolean(user)}
        />

        {/* ACTIVE MODULE VIEWPORT */}
        <main className="flex-1 min-w-0 pb-24 lg:pb-8">
          <div className="max-w-7xl mx-auto px-3.5 sm:px-6 lg:px-8 pt-4 sm:pt-6 space-y-4">
            {authNotice && (
              <div className="rounded-2xl bg-[#49111C]/35 border border-[#C84B59]/50 px-4 py-2.5 flex items-center justify-between gap-3 text-xs text-[#F2F4F3] no-print">
                <span>{authNotice}</span>
                <button
                  type="button"
                  onClick={() => setAuthNotice(null)}
                  className="underline text-[#A9927D] hover:text-[#F2F4F3] cursor-pointer shrink-0"
                >
                  Dismiss
                </button>
              </div>
            )}

            <div key={activeModule} className={reducedMotion ? '' : 'ff-view-enter'}>
              <Suspense fallback={<WorkspaceSkeleton />}>
              {activeModule === 'command' && (
                <CommandCenterView
                  assets={assets}
                  anomalies={anomalies}
                  workOrders={workOrders}
                  diagnoses={diagnoses}
                  persona={persona}
                  activeScenario={activeScenario}
                  isAuthenticated={Boolean(user)}
                  userDisplayName={user?.displayName || null}
                  savedEquipment={savedEquipment}
                  savedFaultEvents={savedFaultEvents}
                  systemOverview={systemOverview}
                  predictiveInsights={predictiveInsights}
                  cloudLoading={cloudLoading}
                  onSignIn={handleSignIn}
                  onRefreshCloudData={refreshCloudData}
                  onSelectScenario={handleSelectScenario}
                  onNavigate={handleNavClick}
                  onOpenAgentTab={handleOpenAgentTab}
                />
              )}

              {activeModule === 'hero' && (
                <HeroOverviewView
                  assets={assets}
                  activeAnomalyCount={anomalies.length}
                  openWorkOrderCount={openWorkOrderCount}
                  selectedAssetId={selectedAssetId}
                  selectedComponentId={selectedComponentId}
                  activeScenario={activeScenario}
                  onSelectAsset={handleSelectAsset}
                  onSelectComponent={setSelectedComponentId}
                  onSelectScenario={handleSelectScenario}
                  onNavigate={handleNavClick}
                  onInspectAsset3D={handleInspectAsset3D}
                  onInvestigateWithAgent={handleInvestigateAssetAgent}
                  onBack={() => handleNavClick('command')}
                />
              )}

              {activeModule === 'equipment' && (
                <EquipmentView
                  assets={assets}
                  isAuthenticated={Boolean(user)}
                  savedEquipment={savedEquipment}
                  cloudLoading={cloudLoading}
                  onSignIn={handleSignIn}
                  onRefreshCloudData={refreshCloudData}
                  onCreateEquipment={handleCreateEquipment}
                  onUpdateEquipment={handleUpdateEquipment}
                  onUpdateEquipmentStatus={handleUpdateEquipmentStatus}
                  onInspectAsset3D={handleInspectAsset3D}
                  onInvestigateAssetAgent={(assetId) => handleInvestigateAssetAgent(assetId)}
                  onBack={() => handleNavClick('command')}
                />
              )}

              {activeModule === 'agent' && (
                <AutonomousAgentView
                  assets={assets}
                  anomalies={anomalies}
                  workOrders={workOrders}
                  diagnoses={diagnoses}
                  selectedAssetId={selectedAssetId}
                  selectedComponentId={selectedComponentId}
                  initialPrompt={agentInitialPrompt}
                  initialTab={agentInitialTab}
                  isAuthenticated={Boolean(user)}
                  savedEquipment={savedEquipment}
                  savedFaultEvents={savedFaultEvents}
                  cloudLoading={cloudLoading}
                  onSignIn={handleSignIn}
                  onRefreshCloudData={refreshCloudData}
                  onNavigate={handleNavClick}
                  onClearInitialPrompt={() => setAgentInitialPrompt(null)}
                  onSelectAsset={handleSelectAsset}
                  onApproveWorkOrderProposal={handleApproveWorkOrderProposal}
                  onBack={() => handleNavClick('command')}
                />
              )}

              {activeModule === 'multimodal' && (
                <MultimodalFaultView
                  assets={assets}
                  selectedAssetId={selectedAssetId}
                  savedDiagnoses={diagnoses}
                  isAuthenticated={Boolean(user)}
                  savedEquipment={savedEquipment}
                  onSelectAsset={handleSelectAsset}
                  onSaveDiagnosis={handleSaveDiagnosis}
                  onCreateWorkOrderFromDiagnosis={handleCreateWorkOrderFromDiagnosis}
                  onBack={() => handleNavClick('command')}
                />
              )}

              {(activeModule === 'monitoring' || activeModule === 'telemetry') && (
                <MonitoringTwinView
                  assets={assets}
                  selectedAssetId={selectedAssetId}
                  selectedComponentId={selectedComponentId}
                  activeScenario={activeScenario}
                  simRunning={simRunning}
                  anomalies={anomalies}
                  isAuthenticated={Boolean(user)}
                  savedEquipment={savedEquipment}
                  initialViewMode={activeModule === 'telemetry' ? 'telemetry' : 'twin'}
                  onSignIn={handleSignIn}
                  onSelectAsset={handleSelectAsset}
                  onSelectComponent={setSelectedComponentId}
                  onSelectScenario={handleSelectScenario}
                  onToggleSim={() => setSimRunning((v) => !v)}
                  onResetSim={handleResetSimulation}
                  onManualTelemetrySubmit={handleManualTelemetrySubmit}
                  onInvestigateWithAgent={handleInvestigateAssetAgent}
                  onBack={() => handleNavClick('command')}
                />
              )}

              {activeModule === 'knowledge' && (
                <KnowledgeRagView
                  isAuthenticated={Boolean(user)}
                  savedEquipment={savedEquipment}
                  onDocumentIndexed={handleDocumentIndexed}
                  onBack={() => handleNavClick('command')}
                />
              )}

              {activeModule === 'analytics' && (
                <PredictiveAnalyticsView
                  isAuthenticated={Boolean(user)}
                  savedEquipment={savedEquipment}
                  onSignIn={handleSignIn}
                  onOpenReportInCentre={(reportId) => {
                    setPreselectedReportId(reportId);
                    handleNavClick('reports');
                  }}
                  onJumpToReportsCentre={() => handleNavClick('reports')}
                  onBack={() => handleNavClick('command')}
                />
              )}

              {(activeModule === 'maintenance' ||
                activeModule === 'work_orders' ||
                activeModule === 'history' ||
                activeModule === 'reports') && (
                <MaintenanceReportsView
                  assets={assets}
                  anomalies={anomalies}
                  diagnoses={diagnoses}
                  workOrders={workOrders}
                  reports={reports}
                  preventiveSchedule={INITIAL_PREVENTIVE_SCHEDULE}
                  persona={persona}
                  isAuthenticated={Boolean(user)}
                  userProfile={userProfile}
                  savedEquipment={savedEquipment}
                  maintenanceHistory={maintenanceHistory}
                  cloudLoading={cloudLoading}
                  cloudError={cloudError}
                  defaultSubTab={
                    activeModule === 'work_orders'
                      ? 'board'
                      : activeModule === 'reports'
                        ? 'reports'
                        : activeModule === 'history'
                          ? 'history'
                          : 'intelligence'
                  }
                  initialReportId={preselectedReportId}
                  onRefreshCloudData={refreshCloudData}
                  onCreateWorkOrder={handleCreateWorkOrder}
                  onUpdateWorkOrderStatus={handleUpdateWorkOrderStatus}
                  onToggleChecklistItem={handleToggleChecklistItem}
                  onSaveReport={handleSaveReport}
                  onBack={() => handleNavClick('command')}
                />
              )}

              {activeModule === 'settings' && (
                <SettingsView
                  isAuthenticated={Boolean(user)}
                  userEmail={user?.email || null}
                  userDisplayName={user?.displayName || null}
                  userProfile={userProfile}
                  persona={persona}
                  firestoreOnline={firestoreOnline}
                  simRunning={simRunning}
                  activeScenario={activeScenario}
                  reducedMotion={reducedMotion}
                  authBusy={authBusy}
                  onSignIn={handleSignIn}
                  onSignOut={handleSignOut}
                  onSwitchPersona={handleSwitchPersona}
                  onToggleSim={() => setSimRunning((v) => !v)}
                  onResetSim={handleResetSimulation}
                  onSelectScenario={handleSelectScenario}
                  onToggleReducedMotion={handleToggleReducedMotion}
                  onBack={() => handleNavClick('command')}
                />
              )}
            </Suspense>
            </div>
          </div>
        </main>
      </div>

      <AppBottomNav
        activeModule={activeModule}
        alertCount={totalAlertCount}
        openWorkOrderCount={openWorkOrderCount}
        onSelectModule={handleNavClick}
      />

      <AppSearchModal
        open={mobileSearchOpen}
        query={searchQuery}
        results={searchResults}
        onQueryChange={setSearchQuery}
        onClose={() => setMobileSearchOpen(false)}
      />

      <OperatorProfileModal
        open={profileModalOpen}
        onClose={() => setProfileModalOpen(false)}
        isAuthenticated={Boolean(user)}
        userDisplayName={user?.displayName || null}
        userEmail={user?.email || null}
        userProfile={userProfile}
        persona={persona}
        firestoreOnline={firestoreOnline}
        authBusy={authBusy}
        onSwitchPersona={handleSwitchPersona}
        onSignIn={handleSignIn}
        onRequestSignOut={() => setSignOutConfirmOpen(true)}
        onNavigateModule={handleNavClick}
      />

      <ConfirmDialog
        open={signOutConfirmOpen}
        onCancel={() => setSignOutConfirmOpen(false)}
        onConfirm={handleSignOut}
        title="Sign out of FieldFix AI?"
        description="Your cloud equipment, work orders, and reports stay safely saved in Firestore. Signing out returns this session to Local Demo Mode."
        confirmLabel="Sign Out"
        tone="warning"
        busy={authBusy}
      />
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <ToastProvider>
        <FieldFixWorkspace />
      </ToastProvider>
    </ErrorBoundary>
  );
}
