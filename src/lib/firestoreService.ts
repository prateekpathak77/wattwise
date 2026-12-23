import {
  collection,
  deleteDoc,
  doc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  setDoc,
  updateDoc,
  where,
  writeBatch,
  type Unsubscribe,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from './firebase';
import {
  SUPPORTED_CURRENCIES,
  type AlertStatus,
  type AnomalyAlert,
  type Appliance,
  type ApplianceCategory,
  type CurrencyCode,
  type Meter,
  type ModelRecord,
  type Reading,
} from '../types/energy';

function safeId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 10);
  return `${prefix}_${Date.now()}_${rand}`.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120);
}

function clampStr(val: string, maxLen: number): string {
  return String(val ?? '').slice(0, maxLen);
}

function clampNum(val: number, min: number, max: number, fallback = 0): number {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

function isValidCurrency(val: string): val is CurrencyCode {
  return SUPPORTED_CURRENCIES.includes(val as CurrencyCode);
}

function isValidCategory(val: string): val is ApplianceCategory {
  return ['hvac', 'kitchen', 'lighting', 'computing', 'water', 'ev', 'other'].includes(val);
}

// --- METERS ---

export function subscribeToMeters(
  uid: string,
  onData: (meters: Meter[]) => void,
  onError?: (err: unknown) => void,
): Unsubscribe {
  const path = `users/${uid}/meters`;
  const q = query(collection(db, path), orderBy('createdAt', 'asc'), limit(50));
  return onSnapshot(
    q,
    (snap) => {
      onData(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Meter, 'id'>) })));
    },
    (err) => {
      if (onError) onError(err);
      handleFirestoreError(err, OperationType.LIST, path);
    },
  );
}

export async function fetchMeters(uid: string): Promise<Meter[]> {
  const path = `users/${uid}/meters`;
  try {
    const q = query(collection(db, path), orderBy('createdAt', 'asc'), limit(50));
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Meter, 'id'>) }));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function createMeter(
  uid: string,
  input: {
    name: string;
    location: string;
    tariffPerKwh: number;
    currency: CurrencyCode;
    baselineTempC: number;
    zThreshold?: number;
    peakMultiplier?: number;
    offPeakMultiplier?: number;
    co2KgPerKwh?: number;
    billingCycleStartDay?: number;
  },
  customId?: string,
): Promise<Meter> {
  const id = customId || safeId('meter');
  const now = new Date().toISOString();
  const payload: Omit<Meter, 'id'> = {
    name: clampStr(input.name.trim() || 'Main Meter', 100),
    location: clampStr(input.location.trim(), 160),
    tariffPerKwh: clampNum(input.tariffPerKwh, 0, 10000, 8.5),
    currency: isValidCurrency(input.currency) ? input.currency : 'INR',
    baselineTempC: clampNum(input.baselineTempC, -20, 60, 24),
    zThreshold: clampNum(input.zThreshold ?? 2.5, 1.0, 6.0, 2.5),
    peakMultiplier: clampNum(input.peakMultiplier ?? 1.25, 0.5, 5.0, 1.25),
    offPeakMultiplier: clampNum(input.offPeakMultiplier ?? 0.85, 0.1, 3.0, 0.85),
    co2KgPerKwh: clampNum(input.co2KgPerKwh ?? 0.82, 0, 5.0, 0.82),
    billingCycleStartDay: Math.round(clampNum(input.billingCycleStartDay ?? 1, 1, 28, 1)),
    createdAt: now,
    updatedAt: now,
  };
  const path = `users/${uid}/meters/${id}`;
  try {
    await setDoc(doc(db, path), payload);
    return { id, ...payload };
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function updateMeter(
  uid: string,
  meterId: string,
  patch: Partial<
    Pick<
      Meter,
      | 'name'
      | 'location'
      | 'tariffPerKwh'
      | 'currency'
      | 'baselineTempC'
      | 'zThreshold'
      | 'peakMultiplier'
      | 'offPeakMultiplier'
      | 'co2KgPerKwh'
      | 'lastCumulativeReading'
      | 'lastCumulativeAt'
      | 'billingCycleStartDay'
    >
  >,
): Promise<string> {
  const updatedAt = new Date().toISOString();
  const payload: Record<string, unknown> = { updatedAt };
  if (patch.name !== undefined) payload.name = clampStr(patch.name.trim() || 'Main Meter', 100);
  if (patch.location !== undefined) payload.location = clampStr(patch.location.trim(), 160);
  if (patch.tariffPerKwh !== undefined) payload.tariffPerKwh = clampNum(patch.tariffPerKwh, 0, 10000, 8.5);
  if (patch.currency !== undefined && isValidCurrency(patch.currency)) payload.currency = patch.currency;
  if (patch.baselineTempC !== undefined) payload.baselineTempC = clampNum(patch.baselineTempC, -20, 60, 24);
  if (patch.zThreshold !== undefined) payload.zThreshold = clampNum(patch.zThreshold, 1.0, 6.0, 2.5);
  if (patch.peakMultiplier !== undefined) payload.peakMultiplier = clampNum(patch.peakMultiplier, 0.5, 5.0, 1.25);
  if (patch.offPeakMultiplier !== undefined) payload.offPeakMultiplier = clampNum(patch.offPeakMultiplier, 0.1, 3.0, 0.85);
  if (patch.co2KgPerKwh !== undefined) payload.co2KgPerKwh = clampNum(patch.co2KgPerKwh, 0, 5.0, 0.82);
  if (patch.lastCumulativeReading !== undefined) {
    payload.lastCumulativeReading = clampNum(patch.lastCumulativeReading, 0, 100000000, 0);
  }
  if (patch.lastCumulativeAt !== undefined) payload.lastCumulativeAt = clampStr(patch.lastCumulativeAt, 40);
  if (patch.billingCycleStartDay !== undefined) {
    payload.billingCycleStartDay = Math.round(clampNum(patch.billingCycleStartDay, 1, 28, 1));
  }

  const path = `users/${uid}/meters/${meterId}`;
  try {
    await updateDoc(doc(db, path), payload);
    return updatedAt;
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function deleteMeterAndData(uid: string, meterId: string): Promise<void> {
  const deleteSub = async (sub: 'readings' | 'alerts' | 'models' | 'appliances') => {
    const colPath = `users/${uid}/${sub}`;
    try {
      const q = query(collection(db, colPath), where('meterId', '==', meterId), limit(1500));
      const snap = await getDocs(q);
      for (let i = 0; i < snap.docs.length; i += 400) {
        const batch = writeBatch(db);
        snap.docs.slice(i, i + 400).forEach((d) => batch.delete(d.ref));
        await batch.commit();
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, colPath);
    }
  };

  await deleteSub('readings');
  await deleteSub('alerts');
  await deleteSub('models');
  await deleteSub('appliances');

  const meterPath = `users/${uid}/meters/${meterId}`;
  try {
    await deleteDoc(doc(db, meterPath));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, meterPath);
  }
}

// --- APPLIANCES ---

export async function fetchAppliancesForMeter(uid: string, meterId: string): Promise<Appliance[]> {
  const path = `users/${uid}/appliances`;
  try {
    const q = query(collection(db, path), where('meterId', '==', meterId), limit(100));
    const snap = await getDocs(q);
    const items = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Appliance, 'id'>) }));
    items.sort((a, b) => a.name.localeCompare(b.name));
    return items;
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function createAppliance(
  uid: string,
  input: Omit<Appliance, 'id' | 'createdAt' | 'updatedAt'>,
): Promise<Appliance> {
  const id = safeId('app');
  const now = new Date().toISOString();
  const payload: Omit<Appliance, 'id'> = {
    meterId: clampStr(input.meterId, 128),
    name: clampStr(input.name.trim() || 'Appliance', 100),
    category: isValidCategory(input.category) ? input.category : 'other',
    watts: clampNum(input.watts, 1, 100000, 100),
    quantity: Math.round(clampNum(input.quantity, 1, 500, 1)),
    dailyHours: clampNum(input.dailyHours, 0, 24, 4),
    isAlwaysOn: Boolean(input.isAlwaysOn),
    createdAt: now,
    updatedAt: now,
  };
  const path = `users/${uid}/appliances/${id}`;
  try {
    await setDoc(doc(db, path), payload);
    return { id, ...payload };
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function updateAppliance(
  uid: string,
  applianceId: string,
  patch: Partial<Pick<Appliance, 'name' | 'category' | 'watts' | 'quantity' | 'dailyHours' | 'isAlwaysOn'>>,
): Promise<string> {
  const updatedAt = new Date().toISOString();
  const payload: Record<string, unknown> = { updatedAt };
  if (patch.name !== undefined) payload.name = clampStr(patch.name.trim() || 'Appliance', 100);
  if (patch.category !== undefined && isValidCategory(patch.category)) payload.category = patch.category;
  if (patch.watts !== undefined) payload.watts = clampNum(patch.watts, 1, 100000, 100);
  if (patch.quantity !== undefined) payload.quantity = Math.round(clampNum(patch.quantity, 1, 500, 1));
  if (patch.dailyHours !== undefined) payload.dailyHours = clampNum(patch.dailyHours, 0, 24, 4);
  if (patch.isAlwaysOn !== undefined) payload.isAlwaysOn = Boolean(patch.isAlwaysOn);

  const path = `users/${uid}/appliances/${applianceId}`;
  try {
    await updateDoc(doc(db, path), payload);
    return updatedAt;
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function deleteAppliance(uid: string, applianceId: string): Promise<void> {
  const path = `users/${uid}/appliances/${applianceId}`;
  try {
    await deleteDoc(doc(db, path));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

// --- READINGS ---

export function subscribeToReadingsForMeter(
  uid: string,
  meterId: string,
  onData: (readings: Reading[]) => void,
  onError?: (err: unknown) => void,
  maxDocs = 1500,
): Unsubscribe {
  const path = `users/${uid}/readings`;
  const q = query(collection(db, path), where('meterId', '==', meterId), limit(maxDocs));
  return onSnapshot(
    q,
    (snap) => {
      const items = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Reading, 'id'>) }));
      items.sort((a, b) => Date.parse(a.timestamp) - Date.parse(b.timestamp));
      onData(items);
    },
    (err) => {
      if (onError) onError(err);
      handleFirestoreError(err, OperationType.LIST, path);
    },
  );
}

export async function fetchReadingsForMeter(uid: string, meterId: string, maxDocs = 1500): Promise<Reading[]> {
  const path = `users/${uid}/readings`;
  try {
    const q = query(collection(db, path), where('meterId', '==', meterId), limit(maxDocs));
    const snap = await getDocs(q);
    const items = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Reading, 'id'>) }));
    items.sort((a, b) => Date.parse(a.timestamp) - Date.parse(b.timestamp));
    return items;
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

function sanitizeReadingPayload(r: Reading): Omit<Reading, 'id'> {
  return {
    meterId: clampStr(r.meterId, 128),
    timestamp: clampStr(r.timestamp, 40),
    kwh: clampNum(r.kwh, 0, 100000, 0),
    voltage: clampNum(r.voltage, 0, 1000, 230),
    current: clampNum(r.current, 0, 10000, 0),
    ambientTempC: clampNum(r.ambientTempC, -40, 75, 25),
    isWeekend: Boolean(r.isWeekend),
    isPeakHour: Boolean(r.isPeakHour),
    predictedKwh: clampNum(r.predictedKwh, 0, 100000, 0),
    residualKwh: clampNum(r.residualKwh, -100000, 100000, 0),
    zScore: clampNum(r.zScore, -100, 100, 0),
    anomalyScore: clampNum(r.anomalyScore, 0, 100, 0),
    anomalyFlag: Boolean(r.anomalyFlag),
    anomalySeverity: ['none', 'low', 'medium', 'high'].includes(r.anomalySeverity) ? r.anomalySeverity : 'none',
    anomalyReason: clampStr(r.anomalyReason, 320),
    createdAt: clampStr(r.createdAt || new Date().toISOString(), 40),
  };
}

export async function saveReadingsBatch(uid: string, readings: Reading[]): Promise<void> {
  const path = `users/${uid}/readings`;
  try {
    for (let i = 0; i < readings.length; i += 200) {
      const batch = writeBatch(db);
      readings.slice(i, i + 200).forEach((r) => {
        const cleanId = r.id.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120);
        const ref = doc(db, path, cleanId);
        batch.set(ref, sanitizeReadingPayload(r));
      });
      await batch.commit();
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function updateReadingScoresBatch(
  uid: string,
  readings: Reading[],
  includeTemp = false,
): Promise<void> {
  const path = `users/${uid}/readings`;
  try {
    for (let i = 0; i < readings.length; i += 200) {
      const batch = writeBatch(db);
      readings.slice(i, i + 200).forEach((r) => {
        const cleanId = r.id.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120);
        const ref = doc(db, path, cleanId);
        const patch: Record<string, unknown> = {
          predictedKwh: clampNum(r.predictedKwh, 0, 100000, 0),
          residualKwh: clampNum(r.residualKwh, -100000, 100000, 0),
          zScore: clampNum(r.zScore, -100, 100, 0),
          anomalyScore: clampNum(r.anomalyScore, 0, 100, 0),
          anomalyFlag: Boolean(r.anomalyFlag),
          anomalySeverity: ['none', 'low', 'medium', 'high'].includes(r.anomalySeverity) ? r.anomalySeverity : 'none',
          anomalyReason: clampStr(r.anomalyReason, 320),
          isWeekend: Boolean(r.isWeekend),
          isPeakHour: Boolean(r.isPeakHour),
        };
        if (includeTemp) {
          patch.ambientTempC = clampNum(r.ambientTempC, -40, 75, 25);
        }
        batch.update(ref, patch);
      });
      await batch.commit();
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function deleteReading(uid: string, readingId: string): Promise<void> {
  const path = `users/${uid}/readings/${readingId}`;
  try {
    await deleteDoc(doc(db, path));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

// --- MODELS ---

export async function fetchModelForMeter(uid: string, meterId: string): Promise<ModelRecord | null> {
  const path = `users/${uid}/models`;
  try {
    const q = query(collection(db, path), where('meterId', '==', meterId), limit(5));
    const snap = await getDocs(q);
    if (snap.empty) return null;
    const models = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<ModelRecord, 'id'>) }));
    models.sort((a, b) => Date.parse(b.trainedAt) - Date.parse(a.trainedAt));
    return models[0];
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function saveModel(uid: string, model: ModelRecord, existsAlready: boolean): Promise<void> {
  const modelId = model.id.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120);
  const path = `users/${uid}/models/${modelId}`;
  try {
    if (existsAlready) {
      await updateDoc(doc(db, path), {
        trainedAt: clampStr(model.trainedAt, 40),
        featureWeights: model.featureWeights,
        intercept: Number(model.intercept) || 0,
        rollingMean: Number(model.rollingMean) || 0,
        rollingStd: Math.max(0, Number(model.rollingStd) || 0),
        mad: Math.max(0, Number(model.mad) || 0),
        iqr: Math.max(0, Number(model.iqr) || 0),
        rmse: Math.max(0, Number(model.rmse) || 0),
        mae: Math.max(0, Number(model.mae) || 0),
        r2: clampNum(model.r2, -10, 1, 0),
        sampleCount: clampNum(model.sampleCount, 0, 1000000, 0),
        zThreshold: clampNum(model.zThreshold, 1.0, 6.0, 2.5),
      });
    } else {
      await setDoc(doc(db, path), {
        meterId: clampStr(model.meterId, 128),
        trainedAt: clampStr(model.trainedAt, 40),
        featureWeights: model.featureWeights,
        intercept: Number(model.intercept) || 0,
        rollingMean: Number(model.rollingMean) || 0,
        rollingStd: Math.max(0, Number(model.rollingStd) || 0),
        mad: Math.max(0, Number(model.mad) || 0),
        iqr: Math.max(0, Number(model.iqr) || 0),
        rmse: Math.max(0, Number(model.rmse) || 0),
        mae: Math.max(0, Number(model.mae) || 0),
        r2: clampNum(model.r2, -10, 1, 0),
        sampleCount: clampNum(model.sampleCount, 0, 1000000, 0),
        zThreshold: clampNum(model.zThreshold, 1.0, 6.0, 2.5),
        createdAt: clampStr(model.createdAt, 40),
      });
    }
  } catch (err) {
    handleFirestoreError(err, existsAlready ? OperationType.UPDATE : OperationType.CREATE, path);
  }
}

// --- ALERTS ---

export function subscribeToAlertsForMeter(
  uid: string,
  meterId: string,
  onData: (alerts: AnomalyAlert[]) => void,
  onError?: (err: unknown) => void,
): Unsubscribe {
  const path = `users/${uid}/alerts`;
  const q = query(collection(db, path), where('meterId', '==', meterId), limit(200));
  return onSnapshot(
    q,
    (snap) => {
      const items = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<AnomalyAlert, 'id'>) }));
      items.sort((a, b) => Date.parse(b.detectedAt) - Date.parse(a.detectedAt));
      onData(items);
    },
    (err) => {
      if (onError) onError(err);
      handleFirestoreError(err, OperationType.LIST, path);
    },
  );
}

export async function fetchAlertsForMeter(uid: string, meterId: string): Promise<AnomalyAlert[]> {
  const path = `users/${uid}/alerts`;
  try {
    const q = query(collection(db, path), where('meterId', '==', meterId), limit(200));
    const snap = await getDocs(q);
    const items = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<AnomalyAlert, 'id'>) }));
    items.sort((a, b) => Date.parse(b.detectedAt) - Date.parse(a.detectedAt));
    return items;
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function createAlert(
  uid: string,
  input: Omit<AnomalyAlert, 'id' | 'createdAt' | 'updatedAt'>,
  customId?: string,
): Promise<AnomalyAlert> {
  const id = (customId || safeId('alert')).replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120);
  const now = new Date().toISOString();
  const payload: Omit<AnomalyAlert, 'id'> = {
    meterId: clampStr(input.meterId, 128),
    readingId: clampStr(input.readingId, 128),
    detectedAt: clampStr(input.detectedAt, 40),
    severity: ['low', 'medium', 'high'].includes(input.severity) ? input.severity : 'medium',
    summary: clampStr(input.summary || 'Consumption anomaly detected', 300),
    probableCause: clampStr(input.probableCause, 400),
    recommendedSteps: (input.recommendedSteps || []).slice(0, 8).map((s) => clampStr(s, 240)),
    excessKwh: clampNum(input.excessKwh, -100000, 100000, 0),
    estimatedExtraCost: clampNum(input.estimatedExtraCost, -1000000, 1000000, 0),
    status: ['open', 'acknowledged', 'resolved'].includes(input.status) ? input.status : 'open',
    userNote: clampStr(input.userNote, 1500),
    clusterLabel: clampStr(input.clusterLabel || 'Anomaly Spike', 120),
    createdAt: now,
    updatedAt: now,
  };
  const path = `users/${uid}/alerts/${id}`;
  try {
    await setDoc(doc(db, path), payload);
    return { id, ...payload };
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function updateAlertStatusAndNote(
  uid: string,
  alertId: string,
  patch: {
    status?: AlertStatus;
    userNote?: string;
    severity?: 'low' | 'medium' | 'high';
    summary?: string;
    probableCause?: string;
    recommendedSteps?: string[];
    excessKwh?: number;
    estimatedExtraCost?: number;
    clusterLabel?: string;
  },
): Promise<string> {
  const updatedAt = new Date().toISOString();
  const payload: Record<string, unknown> = { updatedAt };
  if (patch.status !== undefined) payload.status = patch.status;
  if (patch.userNote !== undefined) payload.userNote = clampStr(patch.userNote, 1500);
  if (patch.severity !== undefined) payload.severity = patch.severity;
  if (patch.summary !== undefined) payload.summary = clampStr(patch.summary, 300);
  if (patch.probableCause !== undefined) payload.probableCause = clampStr(patch.probableCause, 400);
  if (patch.recommendedSteps !== undefined) {
    payload.recommendedSteps = patch.recommendedSteps.slice(0, 8).map((s) => clampStr(s, 240));
  }
  if (patch.excessKwh !== undefined) payload.excessKwh = clampNum(patch.excessKwh, -100000, 100000, 0);
  if (patch.estimatedExtraCost !== undefined) {
    payload.estimatedExtraCost = clampNum(patch.estimatedExtraCost, -1000000, 1000000, 0);
  }
  if (patch.clusterLabel !== undefined) payload.clusterLabel = clampStr(patch.clusterLabel, 120);

  const path = `users/${uid}/alerts/${alertId}`;
  try {
    await updateDoc(doc(db, path), payload);
    return updatedAt;
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function deleteAlert(uid: string, alertId: string): Promise<void> {
  const path = `users/${uid}/alerts/${alertId}`;
  try {
    await deleteDoc(doc(db, path));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}
