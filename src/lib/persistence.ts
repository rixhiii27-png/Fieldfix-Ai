import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import { auth, db, handleFirestoreError, OperationType } from './firebase';
import {
  AnomalyRecord,
  EquipmentAsset,
  MaintenanceReportRecord,
  MultimodalDiagnosisResult,
  TelemetryPoint,
  UserPersona,
  WorkOrderRecord,
} from '../types/fieldfix';

const LOCAL_KEYS = {
  workOrders: 'fieldfix_demo_work_orders_v1',
  diagnoses: 'fieldfix_demo_diagnoses_v1',
  reports: 'fieldfix_demo_reports_v1',
  anomalies: 'fieldfix_demo_anomalies_v1',
  persona: 'fieldfix_demo_persona_v1',
};

function sanitizeId(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 100);
}

export function loadLocalDemoState() {
  const safeParse = <T,>(key: string, fallback: T): T => {
    try {
      const raw = localStorage.getItem(key);
      return raw ? (JSON.parse(raw) as T) : fallback;
    } catch {
      return fallback;
    }
  };
  return {
    workOrders: safeParse<WorkOrderRecord[]>(LOCAL_KEYS.workOrders, []),
    diagnoses: safeParse<MultimodalDiagnosisResult[]>(LOCAL_KEYS.diagnoses, []),
    reports: safeParse<MaintenanceReportRecord[]>(LOCAL_KEYS.reports, []),
    anomalies: safeParse<AnomalyRecord[]>(LOCAL_KEYS.anomalies, []),
    persona: safeParse<UserPersona>(LOCAL_KEYS.persona, 'manager'),
  };
}

export function saveLocalDemoState(partial: {
  workOrders?: WorkOrderRecord[];
  diagnoses?: MultimodalDiagnosisResult[];
  reports?: MaintenanceReportRecord[];
  anomalies?: AnomalyRecord[];
  persona?: UserPersona;
}) {
  try {
    if (partial.workOrders) localStorage.setItem(LOCAL_KEYS.workOrders, JSON.stringify(partial.workOrders));
    if (partial.diagnoses) localStorage.setItem(LOCAL_KEYS.diagnoses, JSON.stringify(partial.diagnoses));
    if (partial.reports) localStorage.setItem(LOCAL_KEYS.reports, JSON.stringify(partial.reports));
    if (partial.anomalies) localStorage.setItem(LOCAL_KEYS.anomalies, JSON.stringify(partial.anomalies));
    if (partial.persona) localStorage.setItem(LOCAL_KEYS.persona, JSON.stringify(partial.persona));
  } catch {
    // Ignore storage quota errors in sandboxed iframes
  }
}

export async function ensureUserProfile(
  uid: string,
  email: string,
  displayName: string,
  fallbackPersona: UserPersona
): Promise<UserPersona> {
  const path = `users/${uid}`;
  try {
    const ref = doc(db, 'users', uid);
    const snap = await getDoc(ref);
    if (snap.exists()) {
      const data = snap.data();
      return data.displayPersona === 'technician' ? 'technician' : 'manager';
    }
    await setDoc(ref, {
      uid,
      email: email.slice(0, 254),
      displayName: (displayName || 'FieldFix Operator').slice(0, 120),
      role: 'technician',
      displayPersona: fallbackPersona,
      activeSiteId: sanitizeId(`site_helios_${uid.slice(0, 10)}`),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return fallbackPersona;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function updateUserPersonaInFirestore(uid: string, persona: UserPersona): Promise<void> {
  const path = `users/${uid}`;
  try {
    await updateDoc(doc(db, 'users', uid), {
      displayPersona: persona,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function seedInitialEquipmentInFirestore(assets: EquipmentAsset[]): Promise<void> {
  const uid = auth.currentUser?.uid;
  if (!uid) return;
  const siteId = sanitizeId(`site_helios_${uid.slice(0, 10)}`);
  try {
    const siteRef = doc(db, 'sites', siteId);
    const siteSnap = await getDoc(siteRef);
    if (!siteSnap.exists()) {
      await setDoc(siteRef, {
        ownerUid: uid,
        name: 'Helios West Solar & BESS Park',
        location: 'Sector 4 · Desert Microgrid',
        capacityKw: 370,
        storageKwh: 480,
        status: 'operational',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    for (const asset of assets) {
      const docId = sanitizeId(`${asset.id}_${uid.slice(0, 10)}`);
      const eqRef = doc(db, 'equipment', docId);
      const eqSnap = await getDoc(eqRef);
      if (!eqSnap.exists()) {
        const equipmentType =
          asset.category === 'solar_array'
            ? 'Solar PV'
            : asset.category === 'solar_inverter'
              ? 'Inverter'
              : 'Battery Management System';
        await setDoc(eqRef, {
          equipmentId: docId,
          ownerUid: uid,
          siteId,
          assetCode: asset.assetCode.slice(0, 48),
          name: asset.name.slice(0, 140),
          equipmentName: asset.name.slice(0, 140),
          category: asset.category,
          equipmentType,
          manufacturer: 'FieldFix Demo Reference',
          model: asset.capacityLabel.slice(0, 120),
          installationLocation: 'Helios West Solar & BESS Park (Simulated)',
          nominalVoltageV: asset.nominalVoltageV,
          ratedPowerKw: asset.ratedPowerKw,
          healthStatus: asset.healthStatus,
          operationalStatus:
            asset.healthStatus === 'critical'
              ? 'critical'
              : asset.healthStatus === 'warning'
                ? 'warning'
                : 'operational',
          provenance: asset.provenance,
          dataSource: 'SIMULATED',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'equipment');
  }
}

export async function saveTelemetrySnapshotToFirestore(
  assetId: string,
  point: TelemetryPoint
): Promise<void> {
  const uid = auth.currentUser?.uid;
  if (!uid) return;
  const eqDocId = sanitizeId(`${assetId}_${uid.slice(0, 10)}`);
  const snapId = sanitizeId(`snap_${Date.now()}`);
  const path = `equipment/${eqDocId}/telemetrySnapshots/${snapId}`;
  try {
    await setDoc(doc(db, 'equipment', eqDocId, 'telemetrySnapshots', snapId), {
      ownerUid: uid,
      assetId: eqDocId,
      provenance: point.provenance,
      voltageV: point.voltageV,
      currentA: point.currentA,
      tempC: point.tempC,
      cellDeltaMv: point.cellDeltaMv,
      socPct: point.socPct,
      powerKw: point.powerKw,
      fanRpm: point.fanRpm,
      notes: (point.notes || '').slice(0, 600),
      createdAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function saveWorkOrderToFirestore(order: WorkOrderRecord): Promise<void> {
  const uid = auth.currentUser?.uid;
  if (!uid) return;
  const id = sanitizeId(order.id);
  const path = `workOrders/${id}`;
  try {
    await setDoc(doc(db, 'workOrders', id), {
      workOrderId: id,
      ownerUid: uid,
      orderCode: order.orderCode.slice(0, 40),
      assetId: sanitizeId(order.assetId),
      equipmentId: sanitizeId(order.assetId),
      assetName: order.assetName.slice(0, 140),
      title: order.title.slice(0, 180),
      description: order.description.slice(0, 1500),
      taskDescription: order.description.slice(0, 1500),
      priority: order.priority,
      status: order.status,
      approvalStatus: 'pending',
      source: order.source,
      assignedRole: order.assignedRole,
      linkedAnomalyId: (order.linkedAnomalyId || '').slice(0, 128),
      linkedDiagnosisId: (order.linkedDiagnosisId || '').slice(0, 128),
      checklistItems: order.checklistItems.slice(0, 20),
      dueDate: order.dueDate.slice(0, 40),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function saveMaintenanceHistoryToFirestore(params: {
  equipmentId: string;
  workOrderId: string;
  maintenanceDescription: string;
  completedBy: string;
  completionStatus: 'completed' | 'verified' | 'escalated' | 'cancelled';
}): Promise<void> {
  const uid = auth.currentUser?.uid;
  if (!uid) return;
  const historyId = sanitizeId(`hist_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`);
  const eqId = sanitizeId(params.equipmentId);
  const path = `maintenanceHistory/${historyId}`;
  try {
    await setDoc(doc(db, 'maintenanceHistory', historyId), {
      historyId,
      ownerUid: uid,
      equipmentId: eqId,
      workOrderId: sanitizeId(params.workOrderId),
      maintenanceDescription: params.maintenanceDescription.slice(0, 1500),
      completedBy: params.completedBy.slice(0, 128),
      completionStatus: params.completionStatus,
      createdAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateWorkOrderInFirestore(
  orderId: string,
  updates: Partial<Pick<WorkOrderRecord, 'status' | 'checklistItems' | 'priority' | 'assignedRole' | 'dueDate'>>
): Promise<void> {
  const uid = auth.currentUser?.uid;
  if (!uid) return;
  const id = sanitizeId(orderId);
  const path = `workOrders/${id}`;
  try {
    await updateDoc(doc(db, 'workOrders', id), {
      ...updates,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function saveDiagnosisToFirestore(diag: MultimodalDiagnosisResult): Promise<void> {
  const uid = auth.currentUser?.uid;
  if (!uid) return;
  const id = sanitizeId(diag.id);
  const path = `faultDiagnoses/${id}`;
  try {
    await setDoc(doc(db, 'faultDiagnoses', id), {
      ownerUid: uid,
      assetId: sanitizeId(diag.assetId),
      assetName: diag.assetName.slice(0, 140),
      inputModalities: diag.inputModalities.slice(0, 6),
      rawLogExcerpt: (diag.rawLogExcerpt || '').slice(0, 1200),
      audioTranscript: (diag.audioTranscript || '').slice(0, 1200),
      observableEvidence: diag.observableEvidence.slice(0, 12),
      possibleExplanations: diag.possibleExplanations.slice(0, 12),
      missingInformation: diag.missingInformation.slice(0, 12),
      safeNextActions: diag.safeNextActions.slice(0, 12),
      kbReferences: diag.kbReferences.map((r) => `${r.docTitle} — ${r.section}`).slice(0, 12),
      safetyEscalationRequired: Boolean(diag.safetyEscalationRequired),
      createdAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function saveReportToFirestore(report: MaintenanceReportRecord): Promise<void> {
  const uid = auth.currentUser?.uid;
  if (!uid) return;
  const id = sanitizeId(report.id);
  const path = `maintenanceReports/${id}`;
  try {
    await setDoc(doc(db, 'maintenanceReports', id), {
      ownerUid: uid,
      reportCode: report.reportCode.slice(0, 40),
      reportType: report.reportType,
      title: report.title.slice(0, 180),
      executiveSummary: report.executiveSummary.slice(0, 2000),
      findingsMarkdown: report.findingsMarkdown.slice(0, 12000),
      recordCountsSummary: report.recordCountsSummary.slice(0, 300),
      createdAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function saveAnomalyToFirestore(anomaly: AnomalyRecord): Promise<void> {
  const uid = auth.currentUser?.uid;
  if (!uid) return;
  const id = sanitizeId(`${anomaly.id}_${Date.now()}`);
  const path = `anomalies/${id}`;
  try {
    await setDoc(doc(db, 'anomalies', id), {
      ownerUid: uid,
      assetId: sanitizeId(anomaly.assetId),
      assetCode: anomaly.assetCode.slice(0, 48),
      componentId: (anomaly.componentId || 'general').slice(0, 80),
      ruleTriggered: anomaly.ruleTriggered.slice(0, 160),
      severity: anomaly.severity,
      provenance: anomaly.provenance,
      observedValue: anomaly.observedValue.slice(0, 64),
      thresholdValue: anomaly.thresholdValue.slice(0, 64),
      status: anomaly.status,
      summary: anomaly.summary.slice(0, 500),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function saveKnowledgeDocToFirestore(params: {
  id: string;
  title: string;
  category: 'solar_inverter' | 'bms_service' | 'safety_reference' | 'custom';
  sourceType: 'sample_demo' | 'uploaded';
  chunkCount: number;
}): Promise<void> {
  const uid = auth.currentUser?.uid;
  if (!uid) return;
  const id = sanitizeId(params.id);
  const path = `knowledgeDocuments/${id}`;
  try {
    await setDoc(doc(db, 'knowledgeDocuments', id), {
      ownerUid: uid,
      title: params.title.slice(0, 180),
      category: params.category,
      sourceType: params.sourceType,
      chunkCount: params.chunkCount,
      createdAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function loadUserRecordsFromFirestore(): Promise<{
  workOrders: WorkOrderRecord[];
  diagnoses: MultimodalDiagnosisResult[];
  reports: MaintenanceReportRecord[];
}> {
  const uid = auth.currentUser?.uid;
  if (!uid) return { workOrders: [], diagnoses: [], reports: [] };

  try {
    const [woSnap, diagSnap, repSnap] = await Promise.all([
      getDocs(query(collection(db, 'workOrders'), where('ownerUid', '==', uid), limit(40))),
      getDocs(query(collection(db, 'faultDiagnoses'), where('ownerUid', '==', uid), limit(30))),
      getDocs(query(collection(db, 'maintenanceReports'), where('ownerUid', '==', uid), limit(25))),
    ]);

    const workOrders: WorkOrderRecord[] = woSnap.docs.map((d) => {
      const data = d.data();
      return {
        id: d.id,
        orderCode: data.orderCode || d.id,
        assetId: data.assetId || 'bess-01',
        assetName: data.assetName || 'Equipment Asset',
        title: data.title || 'Maintenance Case',
        description: data.description || '',
        priority: data.priority || 'medium',
        status: data.status || 'open',
        source: data.source || 'manual',
        assignedRole: data.assignedRole || 'technician',
        linkedAnomalyId: data.linkedAnomalyId || undefined,
        linkedDiagnosisId: data.linkedDiagnosisId || undefined,
        checklistItems: Array.isArray(data.checklistItems) ? data.checklistItems : [],
        dueDate: data.dueDate || '2026-12-20',
        createdAt: data.createdAt?.toDate ? data.createdAt.toDate().toISOString() : new Date().toISOString(),
        updatedAt: data.updatedAt?.toDate ? data.updatedAt.toDate().toISOString() : new Date().toISOString(),
      };
    });

    const diagnoses: MultimodalDiagnosisResult[] = diagSnap.docs.map((d) => {
      const data = d.data();
      return {
        id: d.id,
        assetId: data.assetId || 'bess-01',
        assetName: data.assetName || 'Equipment Asset',
        inputModalities: Array.isArray(data.inputModalities) ? data.inputModalities : [],
        rawLogExcerpt: data.rawLogExcerpt || '',
        audioTranscript: data.audioTranscript || '',
        observableEvidence: Array.isArray(data.observableEvidence) ? data.observableEvidence : [],
        possibleExplanations: Array.isArray(data.possibleExplanations) ? data.possibleExplanations : [],
        missingInformation: Array.isArray(data.missingInformation) ? data.missingInformation : [],
        evidenceSources: ['Persisted Firestore Record'],
        safeNextActions: Array.isArray(data.safeNextActions) ? data.safeNextActions : [],
        kbReferences: Array.isArray(data.kbReferences)
          ? data.kbReferences.map((s: string) => ({
              docTitle: s,
              section: 'Referenced',
              sourceType: 'sample_demo' as const,
              excerpt: '',
            }))
          : [],
        safetyEscalationRequired: Boolean(data.safetyEscalationRequired),
        safetyNotice: data.safetyEscalationRequired
          ? 'Keep clear and escalate to authorized site electrical/BESS personnel.'
          : 'Standard monitoring review.',
        modelUsed: 'gemini-4-hydrogen',
        createdAt: data.createdAt?.toDate ? data.createdAt.toDate().toISOString() : new Date().toISOString(),
      };
    });

    const reports: MaintenanceReportRecord[] = repSnap.docs.map((d) => {
      const data = d.data();
      return {
        id: d.id,
        reportCode: data.reportCode || d.id,
        reportType: data.reportType || 'fleet_health',
        title: data.title || 'Maintenance Report',
        executiveSummary: data.executiveSummary || '',
        findingsMarkdown: data.findingsMarkdown || '',
        recordCountsSummary: data.recordCountsSummary || '',
        createdAt: data.createdAt?.toDate ? data.createdAt.toDate().toISOString() : new Date().toISOString(),
      };
    });

    return { workOrders, diagnoses, reports };
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'workOrders');
  }
}
