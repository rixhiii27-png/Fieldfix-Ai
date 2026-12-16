import React, { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import {
  Activity,
  AlertTriangle,
  BarChart3,
  Bell,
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
  LayoutDashboard,
  LogIn,
  LogOut,
  Menu,
  Search,
  Server,
  Settings,
  ShieldCheck,
  Sparkles,
  UserCheck,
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
  ProposedWorkOrderAction,
  SavedEquipmentRecord,
  SimulationScenarioId,
  StoredFaultEventRecord,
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
  fetchSavedEquipment,
  fetchStoredFaultEvents,
  fetchStoredMaintenanceHistory,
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
      { id: 'command', section: 'Overview', label: 'Command Center', icon: LayoutDashboard },
      { id: 'hero', section: 'Overview', label: 'Site Overview', icon: Sparkles },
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
  const [activeModule, setActiveModule] = useState<ModuleId>('hero');
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>({});
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchFocused, setSearchFocused] = useState(false);
  const [preselectedReportId, setPreselectedReportId] = useState<string | null>(null);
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
      const [eqRes, faultRes, histRes] = await Promise.all([
        fetchSavedEquipment({ limit: 50 }),
        fetchStoredFaultEvents({ limit: 50 }),
        fetchStoredMaintenanceHistory({ limit: 50 }),
      ]);
      setSavedEquipment(eqRes.equipment);
      setSavedFaultEvents(faultRes.faultEvents);
      setMaintenanceHistory(histRes.maintenanceHistory);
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
        const [remote, eqRes, faultRes, histRes] = await Promise.all([
          loadUserRecordsFromFirestore(),
          fetchSavedEquipment({ limit: 50 }),
          fetchStoredFaultEvents({ limit: 50 }),
          fetchStoredMaintenanceHistory({ limit: 50 }),
        ]);

        setSavedEquipment(eqRes.equipment);
        setSavedFaultEvents(faultRes.faultEvents);
        setMaintenanceHistory(histRes.maintenanceHistory);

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
    } finally {
      setAuthBusy(false);
    }
  };

  const handleSwitchPersona = async (nextPersona: UserPersona) => {
    setPersona(nextPersona);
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

  const toggleGroupCollapse = useCallback((groupTitle: string) => {
    setCollapsedGroups((prev) => ({ ...prev, [groupTitle]: !prev[groupTitle] }));
  }, []);

  if (activeModule === 'hero') {
    return (
      <Suspense fallback={<WorkspaceSkeleton />}>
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
        />
      </Suspense>
    );
  }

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
            onClick={() => handleNavClick('hero')}
            title="Return to 3D Site Overview"
            className="flex items-center gap-2.5 text-left hover:opacity-90 transition-opacity cursor-pointer min-w-0"
          >
            <div className="w-7 h-7 rounded-md shrink-0 bg-[#49111C] border border-[#7A2334] text-[#F2F4F3] flex items-center justify-center font-display font-bold text-xs tracking-tight">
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
            className="w-7 h-7 rounded-md shrink-0 flex items-center justify-center border border-[#5E503F]/50 bg-[#0A0908] text-[#A9927D] hover:text-[#F2F4F3] hover:border-[#A9927D] cursor-pointer"
          >
            {sidebarCollapsed ? <ChevronRight className="w-3.5 h-3.5" /> : <ChevronLeft className="w-3.5 h-3.5" />}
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
                          className={`w-full min-h-[38px] flex items-center ${
                            sidebarCollapsed ? 'justify-center px-2' : 'justify-between px-2.5'
                          } py-1.5 rounded-md text-[13px] transition-colors border cursor-pointer ${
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
            className="fixed inset-0 bg-[#0A0908]/85"
            onClick={() => setMobileNavOpen(false)}
          />
          <div className="relative z-10 w-72 max-w-[85vw] bg-[#12100E] border-r border-[#5E503F]/50 flex flex-col h-full">
            <div className="h-14 px-4 border-b border-[#5E503F]/45 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <div className="w-7 h-7 rounded-md bg-[#49111C] border border-[#7A2334] text-[#F2F4F3] flex items-center justify-center font-display font-bold text-xs">
                  FF
                </div>
                <span className="font-display font-bold text-sm text-[#F2F4F3]">
                  FIELDFIX <span className="text-[#A9927D]">AI</span>
                </span>
              </div>
              <button
                type="button"
                onClick={() => setMobileNavOpen(false)}
                className="min-w-[40px] min-h-[40px] flex items-center justify-center text-[#A9927D] hover:text-[#F2F4F3] cursor-pointer"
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
                        className={`w-full min-h-[42px] flex items-center justify-between px-3 py-2 rounded-md text-sm border cursor-pointer ${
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

            <div className="p-4 border-t border-[#5E503F]/45 text-xs text-[#A9927D] space-y-1 bg-[#0A0908]/60">
              <div>Role: {persona === 'manager' ? 'Fleet Manager' : 'Field Technician'}</div>
              <div>Mode: {user ? `Synced (${user.email})` : 'Local Demo Mode'}</div>
            </div>
          </div>
        </div>
      )}

      {/* MAIN CONTENT COLUMN */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* TOP MOBBIN BAR: Breadcrumb + Working Global Search + Notifications + Persona + Auth */}
        <header className="sticky top-0 z-30 h-14 bg-[#12100E] border-b border-[#5E503F]/45 px-4 lg:px-8 flex items-center justify-between gap-3 no-print">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileNavOpen(true)}
              className="lg:hidden min-w-[38px] min-h-[38px] rounded-md flex items-center justify-center text-[#F2F4F3] hover:text-[#A9927D] border border-[#5E503F]/60 bg-[#0A0908] cursor-pointer"
              aria-label="Open navigation"
            >
              <Menu className="w-4 h-4" />
            </button>

            <div className="flex items-center gap-1.5 min-w-0 text-xs sm:text-sm">
              <span className="hidden md:inline text-[#8A7A68]">FieldFix AI</span>
              <span className="hidden md:inline text-[#5E503F]">/</span>
              <span className="hidden sm:inline text-[#A9927D]">{activeNav.section}</span>
              <span className="hidden sm:inline text-[#5E503F]">/</span>
              <h1 className="font-semibold text-[#F2F4F3] truncate">{activeNav.label}</h1>
            </div>
          </div>

          <div className="flex items-center gap-2 sm:gap-2.5 shrink-0">
            {/* Global Search Bar */}
            <div className="relative hidden md:block w-56 xl:w-68">
              <Search className="w-3.5 h-3.5 text-[#8A7A68] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                ref={searchInputRef}
                type="search"
                value={searchQuery}
                onFocus={() => setSearchFocused(true)}
                onBlur={() => {
                  setTimeout(() => setSearchFocused(false), 180);
                }}
                onChange={(e) => {
                  setSearchQuery(e.target.value);
                  setSearchFocused(true);
                }}
                placeholder="Search assets, orders..."
                aria-label="Global workspace search"
                className="w-full h-9 pl-8 pr-12 rounded-md bg-[#0A0908] border border-[#5E503F]/55 text-xs text-[#F2F4F3] placeholder:text-[#8A7A68] focus:outline-none focus:border-[#A9927D]"
              />
              <span className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 font-mono-tabular text-[10px] text-[#8A7A68] border border-[#5E503F]/50 rounded px-1 py-0.5">
                ⌘K
              </span>

              {searchFocused && searchQuery.trim().length > 0 && (
                <div className="absolute left-0 right-0 mt-1.5 bg-[#12100E] border border-[#5E503F]/75 rounded-md shadow-2xl shadow-black/75 z-50 max-h-80 overflow-y-auto divide-y divide-[#5E503F]/35">
                  {searchResults.length === 0 ? (
                    <div className="px-3.5 py-4 text-xs text-[#8A7A68] text-center">
                      No matching modules, equipment, or records.
                    </div>
                  ) : (
                    searchResults.map((res) => (
                      <button
                        key={res.id}
                        type="button"
                        onMouseDown={(e) => {
                          e.preventDefault();
                          res.action();
                        }}
                        className="w-full text-left px-3 py-2.5 hover:bg-[#181412] transition-colors cursor-pointer"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-medium text-[#F2F4F3] truncate">{res.title}</span>
                          <span className="font-mono-tabular text-[9px] text-[#A9927D] shrink-0">
                            {res.kind}
                          </span>
                        </div>
                        <p className="text-[11px] text-[#8A7A68] truncate">{res.subtitle}</p>
                      </button>
                    ))
                  )}
                </div>
              )}
            </div>

            {/* Notification Center Popover */}
            <div className="relative">
              <button
                type="button"
                onClick={() => setNotificationsOpen((v) => !v)}
                aria-label="Toggle workspace notifications"
                aria-expanded={notificationsOpen}
                className="min-w-[38px] h-9 px-2.5 rounded-md flex items-center gap-1.5 border border-[#5E503F]/55 bg-[#0A0908] text-xs text-[#A9927D] hover:text-[#F2F4F3] hover:border-[#A9927D] transition-colors cursor-pointer"
              >
                <Bell className={`w-3.5 h-3.5 ${totalAlertCount > 0 ? 'text-[#C84B59]' : 'text-[#A9927D]'}`} />
                <span className="font-mono-tabular text-[11px] text-[#F2F4F3]">{totalAlertCount}</span>
              </button>

              {notificationsOpen && (
                <div className="absolute right-0 mt-2 w-80 max-w-[90vw] bg-[#12100E] border border-[#5E503F]/75 rounded-md shadow-2xl shadow-black/75 z-50">
                  <div className="px-3.5 py-2.5 border-b border-[#5E503F]/45 flex items-center justify-between">
                    <span className="font-mono-tabular text-[11px] uppercase text-[#A9927D]">
                      Operational Alerts ({totalAlertCount})
                    </span>
                    <button
                      type="button"
                      onClick={() => setNotificationsOpen(false)}
                      className="text-[#8A7A68] hover:text-[#F2F4F3] cursor-pointer"
                      aria-label="Close notifications"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                  <div className="max-h-72 overflow-y-auto divide-y divide-[#5E503F]/35">
                    {anomalies.map((an) => (
                      <button
                        key={an.id}
                        type="button"
                        onClick={() => handleNavClick('monitoring')}
                        className="w-full text-left px-3.5 py-2.5 hover:bg-[#181412] transition-colors cursor-pointer space-y-0.5"
                      >
                        <div className="flex items-center justify-between font-mono-tabular text-[10px]">
                          <span className="text-[#E07A86] font-semibold">SIM ALERT · {an.assetId.toUpperCase()}</span>
                          <span className="text-[#8A7A68]">{an.severity.toUpperCase()}</span>
                        </div>
                        <p className="text-xs text-[#F2F4F3] truncate">{an.ruleTriggered}</p>
                      </button>
                    ))}
                    {savedFaultEvents
                      .filter((f) => f.status !== 'resolved' && f.eventStatus !== 'RESOLVED')
                      .slice(0, 4)
                      .map((f) => (
                        <button
                          key={f.faultId}
                          type="button"
                          onClick={() => handleNavClick('multimodal')}
                          className="w-full text-left px-3.5 py-2.5 hover:bg-[#181412] transition-colors cursor-pointer space-y-0.5"
                        >
                          <div className="flex items-center justify-between font-mono-tabular text-[10px]">
                            <span className="text-[#C68B45] font-semibold">FAULT EVENT · {f.severity}</span>
                            <span className="text-[#8A7A68]">{f.status}</span>
                          </div>
                          <p className="text-xs text-[#F2F4F3] truncate">{f.faultCategory}</p>
                        </button>
                      ))}
                    {totalAlertCount === 0 && (
                      <div className="px-3.5 py-5 text-center text-xs text-[#A9927D]">
                        All monitored telemetry &amp; cloud fault queues are nominal.
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>

            {/* Role Switcher */}
            <div
              className="hidden sm:flex items-center rounded-md border border-[#5E503F]/55 bg-[#0A0908] text-xs p-0.5"
              role="group"
              aria-label="Workspace Persona Switcher"
            >
              <button
                type="button"
                onClick={() => {
                  handleSwitchPersona('manager');
                  pushToast({ title: 'Switched to Manager view', tone: 'info' });
                }}
                className={`px-2.5 py-1 rounded transition-colors cursor-pointer ${
                  persona === 'manager'
                    ? 'bg-[#49111C] text-[#F2F4F3] font-medium'
                    : 'text-[#A9927D] hover:text-[#F2F4F3]'
                }`}
              >
                Manager
              </button>
              <button
                type="button"
                onClick={() => {
                  handleSwitchPersona('technician');
                  pushToast({ title: 'Switched to Technician view', tone: 'info' });
                }}
                className={`px-2.5 py-1 rounded transition-colors cursor-pointer ${
                  persona === 'technician'
                    ? 'bg-[#49111C] text-[#F2F4F3] font-medium'
                    : 'text-[#A9927D] hover:text-[#F2F4F3]'
                }`}
              >
                Technician
              </button>
            </div>

            {/* Auth Control */}
            {!authReady ? (
              <span className="text-xs font-mono-tabular text-[#8A7A68] px-2">
                Checking auth...
              </span>
            ) : user ? (
              <div className="flex items-center gap-2">
                <div className="hidden xl:flex items-center gap-1.5 h-9 px-2.5 rounded-md border border-[#5E503F]/55 bg-[#0A0908] text-xs text-[#F2F4F3]">
                  <ShieldCheck className="w-3.5 h-3.5 text-[#6B9E78]" />
                  <span className="max-w-[130px] truncate">{user.displayName || user.email}</span>
                </div>
                <button
                  type="button"
                  onClick={handleSignOut}
                  disabled={authBusy}
                  className="ff-btn-secondary h-9 inline-flex items-center gap-1.5 px-2.5 text-xs"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">Sign Out</span>
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={handleSignIn}
                disabled={authBusy}
                className="ff-btn-primary h-9 inline-flex items-center gap-1.5 px-3 text-xs"
              >
                <LogIn className="w-3.5 h-3.5" />
                <span>{authBusy ? 'Signing in...' : 'Sign in'}</span>
              </button>
            )}
          </div>
        </header>

        {/* TRANSPARENT LOCAL DEMO MODE / AUTH NOTICE STRIP */}
        {authReady && !user && (
          <div className="bg-[#12100E] border-b border-[#5E503F]/45 px-4 lg:px-8 py-2 flex flex-wrap items-center justify-between gap-2 text-xs no-print">
            <div className="flex items-center gap-2 text-[#A9927D]">
              <UserCheck className="w-3.5 h-3.5 text-[#C68B45] shrink-0" />
              <span>
                <strong className="text-[#C68B45]">LOCAL DEMO MODE</strong> — Changes stay in this
                browser only until you sign in with Google for Cloud Firestore persistence.
              </span>
            </div>
            <div className="flex sm:hidden items-center gap-1.5">
              <button
                type="button"
                onClick={() => handleSwitchPersona(persona === 'manager' ? 'technician' : 'manager')}
                className="px-2 py-0.5 rounded border border-[#5E503F]/60 bg-[#181412] text-[#F2F4F3] cursor-pointer"
              >
                Role: {persona === 'manager' ? 'Manager' : 'Technician'}
              </button>
            </div>
          </div>
        )}

        {authNotice && (
          <div className="bg-[#49111C]/35 border-b border-[#C84B59]/50 px-4 lg:px-8 py-2 flex items-center justify-between text-xs text-[#F2F4F3] no-print">
            <span>{authNotice}</span>
            <button
              type="button"
              onClick={() => setAuthNotice(null)}
              className="underline text-[#A9927D] hover:text-[#F2F4F3] cursor-pointer"
            >
              Dismiss
            </button>
          </div>
        )}

        {/* ACTIVE MODULE VIEWPORT */}
        <main className="flex-1 min-w-0">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6">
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
                  userProfile={userProfile}
                  savedEquipment={savedEquipment}
                  savedFaultEvents={savedFaultEvents}
                  cloudLoading={cloudLoading}
                  cloudError={cloudError}
                  onSignIn={handleSignIn}
                  onRefreshCloudData={refreshCloudData}
                  onCreateEquipment={handleCreateEquipment}
                  onUpdateEquipment={handleUpdateEquipment}
                  onUpdateEquipmentStatus={handleUpdateEquipmentStatus}
                  onSelectScenario={handleSelectScenario}
                  onInspectAsset3D={handleInspectAsset3D}
                  onInvestigateAssetAgent={(assetId) => handleInvestigateAssetAgent(assetId)}
                  onNavigate={handleNavClick}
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
                  onClearInitialPrompt={() => setAgentInitialPrompt(null)}
                  onSelectAsset={handleSelectAsset}
                  onApproveWorkOrderProposal={handleApproveWorkOrderProposal}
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
                />
              )}

              {activeModule === 'knowledge' && (
                <KnowledgeRagView
                  isAuthenticated={Boolean(user)}
                  savedEquipment={savedEquipment}
                  onDocumentIndexed={handleDocumentIndexed}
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
                />
              )}
            </Suspense>
          </div>
        </main>
      </div>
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
