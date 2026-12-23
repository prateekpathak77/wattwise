import { useCallback, useEffect, useMemo, useState } from 'react';
import { onAuthStateChanged, signOut, type User } from 'firebase/auth';
import {
  Activity,
  AlertCircle,
  AlertTriangle,
  Camera,
  CheckCircle2,
  Globe2,
  ListChecks,
  LogOut,
  Menu,
  Plug,
  RefreshCw,
  Settings,
  SlidersHorizontal,
  Upload,
  X,
  Zap,
} from 'lucide-react';
import { auth, testConnection } from './lib/firebase';
import {
  createAlert,
  createAppliance,
  createMeter,
  deleteAlert,
  deleteAppliance,
  deleteMeterAndData,
  deleteReading,
  fetchAppliancesForMeter,
  fetchModelForMeter,
  saveModel,
  saveReadingsBatch,
  subscribeToAlertsForMeter,
  subscribeToMeters,
  subscribeToReadingsForMeter,
  updateAlertStatusAndNote,
  updateMeter,
  updateReadingScoresBatch,
} from './lib/firestoreService';
import { generateRealisticSeedData, trainAndScoreReadings } from './lib/energyEngine';
import { AuthScreen } from './components/AuthScreen';
import { OverviewPage } from './components/OverviewPage';
import { ReadingsLedgerPage } from './components/ReadingsLedgerPage';
import { AnomalyInboxPage } from './components/AnomalyInboxPage';
import { AppliancesPage } from './components/AppliancesPage';
import { SimulatorPage } from './components/SimulatorPage';
import { SettingsPage } from './components/SettingsPage';
import { CsvImportModal } from './components/CsvImportModal';
import { ManualReadingModal } from './components/ManualReadingModal';
import { ScanPhotoModal } from './components/ScanPhotoModal';
import { RealtimeSyncModal } from './components/RealtimeSyncModal';
import type {
  AlertStatus,
  AnomalyAlert,
  Appliance,
  AppPage,
  CurrencyCode,
  DateRangePreset,
  GeminiDetectResponse,
  Meter,
  ModelRecord,
  RawReadingInput,
  Reading,
  RealtimeGridData,
  RealtimeWeatherData,
} from './types/energy';

interface BannerState {
  tone: 'error' | 'success' | 'info';
  text: string;
}

const NAV_ITEMS: Array<{ id: AppPage; label: string; icon: typeof Activity }> = [
  { id: 'overview', label: 'Overview', icon: Activity },
  { id: 'readings', label: 'Readings Ledger', icon: ListChecks },
  { id: 'inbox', label: 'Anomaly Inbox', icon: AlertTriangle },
  { id: 'appliances', label: 'Appliances', icon: Plug },
  { id: 'simulator', label: 'What-If Simulator', icon: SlidersHorizontal },
  { id: 'settings', label: 'Settings', icon: Settings },
];

export default function App() {
  const [authReady, setAuthReady] = useState(false);
  const [user, setUser] = useState<User | null>(null);

  const [page, setPage] = useState<AppPage>('overview');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const [meters, setMeters] = useState<Meter[]>([]);
  const [activeMeterId, setActiveMeterId] = useState<string | null>(null);
  const [readings, setReadings] = useState<Reading[]>([]);
  const [alerts, setAlerts] = useState<AnomalyAlert[]>([]);
  const [appliances, setAppliances] = useState<Appliance[]>([]);
  const [model, setModel] = useState<ModelRecord | null>(null);
  const [dateRange, setDateRange] = useState<DateRangePreset>('30d');

  const [loadingMeters, setLoadingMeters] = useState(false);
  const [loadingData, setLoadingData] = useState(false);
  const [seeding, setSeeding] = useState(false);
  const [retraining, setRetraining] = useState(false);
  const [analyzingAi, setAnalyzingAi] = useState(false);

  const [selectedAlertId, setSelectedAlertId] = useState<string | null>(null);
  const [executiveSummary, setExecutiveSummary] = useState('');
  const [csvModalOpen, setCsvModalOpen] = useState(false);
  const [manualModalOpen, setManualModalOpen] = useState(false);
  const [scanModalOpen, setScanModalOpen] = useState(false);
  const [realtimeModalOpen, setRealtimeModalOpen] = useState(false);
  const [liveWeather, setLiveWeather] = useState<RealtimeWeatherData | null>(null);
  const [liveGrid, setLiveGrid] = useState<RealtimeGridData | null>(null);
  const [autoRefresh, setAutoRefresh] = useState(true);
  const [profileOpen, setProfileOpen] = useState(false);
  const [banner, setBanner] = useState<BannerState | null>(null);

  const activeMeter = useMemo(
    () => meters.find((m) => m.id === activeMeterId) || meters[0] || null,
    [meters, activeMeterId],
  );

  useEffect(() => {
    void testConnection();
    const unsub = onAuthStateChanged(auth, (fbUser) => {
      setUser(fbUser);
      setAuthReady(true);
      if (!fbUser) {
        setMeters([]);
        setActiveMeterId(null);
        setReadings([]);
        setAlerts([]);
        setAppliances([]);
        setModel(null);
        setExecutiveSummary('');
      }
    });
    return unsub;
  }, []);

  useEffect(() => {
    if (!banner || banner.tone === 'error') return;
    const t = setTimeout(() => setBanner(null), 5500);
    return () => clearTimeout(t);
  }, [banner]);

  // Real-time live sync for user's meters
  useEffect(() => {
    if (!authReady || !user) return;
    setLoadingMeters(true);
    const unsub = subscribeToMeters(
      user.uid,
      (list) => {
        setMeters(list);
        setActiveMeterId((prev) => (prev && list.some((m) => m.id === prev) ? prev : list[0]?.id || null));
        setLoadingMeters(false);
      },
      (err) => {
        setBanner({ tone: 'error', text: err instanceof Error ? err.message : 'Failed to sync meters.' });
        setLoadingMeters(false);
      },
    );
    return unsub;
  }, [authReady, user?.uid]);

  // Real-time live sync for alerts of the active meter
  useEffect(() => {
    if (!authReady || !user || !activeMeter?.id) {
      setAlerts([]);
      return;
    }
    const unsub = subscribeToAlertsForMeter(
      user.uid,
      activeMeter.id,
      (list) => setAlerts(list),
      (err) => {
        setBanner({ tone: 'error', text: err instanceof Error ? err.message : 'Failed to sync alerts.' });
      },
    );
    return unsub;
  }, [authReady, user?.uid, activeMeter?.id]);

  // Real-time live sync for readings of the active meter
  useEffect(() => {
    if (!authReady || !user || !activeMeter?.id) {
      setReadings([]);
      return;
    }
    setLoadingData(true);
    let firstLoaded = false;
    const unsub = subscribeToReadingsForMeter(
      user.uid,
      activeMeter.id,
      (rList) => {
        setReadings(rList);
        if (!firstLoaded) {
          firstLoaded = true;
          setLoadingData(false);
        }
      },
      (err) => {
        setBanner({ tone: 'error', text: err instanceof Error ? err.message : 'Failed to sync readings.' });
        setLoadingData(false);
      },
    );
    return unsub;
  }, [authReady, user?.uid, activeMeter?.id]);

  // Bounded one-time reads for model and appliances
  useEffect(() => {
    if (!authReady || !user || !activeMeter?.id) {
      setAppliances([]);
      setModel(null);
      return;
    }
    let cancelled = false;
    const meterId = activeMeter.id;
    setExecutiveSummary('');

    Promise.all([
      fetchModelForMeter(user.uid, meterId),
      fetchAppliancesForMeter(user.uid, meterId),
    ])
      .then(([mRecord, aList]) => {
        if (cancelled) return;
        setModel(mRecord);
        setAppliances(aList);
      })
      .catch((err) => {
        if (cancelled) return;
        setBanner({ tone: 'error', text: err instanceof Error ? err.message : 'Failed to load meter metadata.' });
      });

    return () => {
      cancelled = true;
    };
  }, [authReady, user?.uid, activeMeter?.id]);

  const filteredReadings = useMemo(() => {
    if (readings.length === 0 || dateRange === 'all') return readings;
    const latestMs = Date.parse(readings[readings.length - 1].timestamp);
    const hours = dateRange === '24h' ? 24 : dateRange === '7d' ? 24 * 7 : 24 * 30;
    const cutoff = latestMs - hours * 3600 * 1000;
    return readings.filter((r) => Date.parse(r.timestamp) >= cutoff);
  }, [readings, dateRange]);

  const openAlertCount = useMemo(() => {
    const unresolved = alerts.filter((a) => a.status !== 'resolved').length;
    if (unresolved > 0) return unresolved;
    return readings.filter((r) => r.anomalyFlag).length;
  }, [alerts, readings]);

  const getAuthToken = useCallback(async () => {
    if (!user) throw new Error('You must be signed in to perform this action.');
    return user.getIdToken();
  }, [user]);

  const handleFetchLiveWeather = useCallback(
    async (city: string): Promise<RealtimeWeatherData> => {
      const token = await getAuthToken();
      const resp = await fetch(
        `/api/realtime/weather?location=${encodeURIComponent(city)}&days=30`,
        { headers: { Authorization: `Bearer ${token}` } },
      );
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.error || 'Failed to fetch live weather.');
      setLiveWeather(data as RealtimeWeatherData);
      return data as RealtimeWeatherData;
    },
    [getAuthToken],
  );

  const handleFetchLiveGrid = useCallback(
    async (region: string): Promise<RealtimeGridData> => {
      const token = await getAuthToken();
      const resp = await fetch(
        `/api/realtime/grid?region=${encodeURIComponent(region)}`,
        { headers: { Authorization: `Bearer ${token}` } },
      );
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.error || 'Failed to fetch live grid telemetry.');
      setLiveGrid(data as RealtimeGridData);
      return data as RealtimeGridData;
    },
    [getAuthToken],
  );

  const handleEnrichWithWeather = useCallback(
    async (city: string): Promise<number> => {
      if (!user || !activeMeter || readings.length === 0) {
        throw new Error('Add meter readings first before syncing historical weather temperatures.');
      }
      const token = await getAuthToken();
      const resp = await fetch('/api/realtime/enrich-readings', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          meterId: activeMeter.id,
          location: city,
          baselineTempC: activeMeter.baselineTempC,
          zThreshold: activeMeter.zThreshold,
          readings: readings.map((r) => ({
            id: r.id,
            meterId: r.meterId,
            timestamp: r.timestamp,
            kwh: r.kwh,
            voltage: r.voltage,
            current: r.current,
            ambientTempC: r.ambientTempC,
          })),
        }),
      });
      const payload = await resp.json();
      if (!resp.ok) throw new Error(payload.error || 'Weather enrichment failed.');

      const { model: trainedModel, scoredReadings, matchedCount } = payload as {
        model: ModelRecord;
        scoredReadings: Reading[];
        matchedCount: number;
      };

      const existingMap = new Map(readings.map((r) => [r.id, r]));
      const merged = scoredReadings.map((sr) => {
        const orig = existingMap.get(sr.id);
        return orig ? { ...sr, createdAt: orig.createdAt } : sr;
      });
      const modelToSave: ModelRecord = model
        ? { ...trainedModel, id: model.id, createdAt: model.createdAt }
        : trainedModel;

      await updateReadingScoresBatch(user.uid, merged, true);
      await saveModel(user.uid, modelToSave, Boolean(model));
      setReadings(merged);
      setModel(modelToSave);
      void handleFetchLiveWeather(city).catch(() => {});
      setBanner({
        tone: 'success',
        text: `Enriched ${matchedCount} readings with observed hourly weather and retrained model (R² = ${modelToSave.r2.toFixed(3)}).`,
      });
      return matchedCount;
    },
    [user, activeMeter, readings, model, getAuthToken, handleFetchLiveWeather],
  );

  // Automatically load live weather once per meter location (silently ignores non-city labels)
  useEffect(() => {
    if (!authReady || !user || !activeMeter?.location) return;
    const city = activeMeter.location.split('·')[0].trim();
    if (!city || city.toLowerCase() === 'csv upload' || city.toLowerCase() === 'main electrical room') return;
    void handleFetchLiveWeather(city).catch(() => {});
  }, [authReady, user?.uid, activeMeter?.id, activeMeter?.location]);

  // 5-minute live auto-polling when enabled
  useEffect(() => {
    if (!authReady || !user || !autoRefresh) return;
    const intervalId = window.setInterval(() => {
      if (liveWeather?.locationLabel) {
        const city = liveWeather.locationLabel.split(',')[0].trim();
        void handleFetchLiveWeather(city).catch(() => {});
      }
      if (liveGrid?.region) {
        void handleFetchLiveGrid(liveGrid.region).catch(() => {});
      }
    }, 5 * 60 * 1000);
    return () => window.clearInterval(intervalId);
  }, [authReady, user, autoRefresh, liveWeather?.locationLabel, liveGrid?.region, handleFetchLiveWeather, handleFetchLiveGrid]);

  // Seed optional 30-day sample telemetry
  const handleSeedData = useCallback(
    async (days = 30) => {
      if (!user) return;
      setSeeding(true);
      setBanner(null);
      try {
        let targetMeter = activeMeter;
        if (!targetMeter) {
          targetMeter = await createMeter(user.uid, {
            name: 'Main Distribution Panel',
            location: 'Bengaluru Office · Floor 2',
            tariffPerKwh: 8.5,
            currency: 'INR',
            baselineTempC: 24,
            zThreshold: 2.5,
            peakMultiplier: 1.25,
            offPeakMultiplier: 0.85,
            co2KgPerKwh: 0.82,
          });
          setActiveMeterId(targetMeter.id);
        }

        const raw = generateRealisticSeedData(targetMeter.id, days, targetMeter.baselineTempC);
        const { model: trainedModel, scoredReadings } = trainAndScoreReadings(
          raw,
          targetMeter.id,
          targetMeter.baselineTempC,
          targetMeter.zThreshold,
          model?.id,
        );

        const existingReadingsMap = new Map(readings.map((r) => [r.id, r]));
        const mergedReadings = scoredReadings.map((sr) => {
          const orig = existingReadingsMap.get(sr.id);
          return orig ? { ...sr, createdAt: orig.createdAt } : sr;
        });

        await saveReadingsBatch(user.uid, mergedReadings);
        await saveModel(user.uid, trainedModel, Boolean(model));

        // Seed initial statistical alerts deduplicated against existing readingIds
        const existingIds = new Set(alerts.map((a) => a.readingId));
        const topAnomalies = [...scoredReadings]
          .filter((r) => r.anomalyFlag && r.residualKwh > 0 && !existingIds.has(r.id))
          .sort((a, b) => Math.abs(b.zScore) - Math.abs(a.zScore))
          .slice(0, 3);

        for (const r of topAnomalies) {
          const extraCost = Number((Math.max(0, r.residualKwh) * targetMeter.tariffPerKwh).toFixed(2));
          await createAlert(user.uid, {
            meterId: targetMeter.id,
            readingId: r.id,
            detectedAt: r.timestamp,
            severity: r.anomalySeverity === 'none' ? 'medium' : r.anomalySeverity,
            summary: `Load spike of ${r.kwh.toFixed(2)} kWh vs ${r.predictedKwh.toFixed(2)} kWh forecast`,
            probableCause: r.anomalyReason,
            recommendedSteps: [
              'Run "Detect & Explain Anomalies" to generate AI root-cause clustering.',
              'Verify HVAC, water heaters, and EV chargers scheduled around this timestamp.',
            ],
            excessKwh: Number(r.residualKwh.toFixed(2)),
            estimatedExtraCost: extraCost,
            status: 'open',
            userNote: '',
            clusterLabel: 'Statistical Outlier',
          });
        }

        setReadings(mergedReadings);
        setModel(trainedModel);
        setBanner({
          tone: 'success',
          text: `Loaded ${scoredReadings.length} hourly readings and trained regression model (R² = ${trainedModel.r2.toFixed(3)}).`,
        });
      } catch (err) {
        setBanner({ tone: 'error', text: err instanceof Error ? err.message : 'Failed to load sample meter data.' });
      } finally {
        setSeeding(false);
      }
    },
    [user, activeMeter, model, alerts],
  );

  // Retrain regression model via server API
  const handleRetrainModel = useCallback(
    async (overrideThreshold?: number, overrideBaseTemp?: number) => {
      if (!user || !activeMeter || readings.length < 6) {
        setBanner({ tone: 'info', text: 'Need at least 6 readings to train the regression model.' });
        return;
      }
      setRetraining(true);
      setBanner(null);
      try {
        const token = await getAuthToken();
        const zThreshold = overrideThreshold ?? activeMeter.zThreshold;
        const baselineTempC = overrideBaseTemp ?? activeMeter.baselineTempC;

        const resp = await fetch('/api/model/train', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({
            meterId: activeMeter.id,
            baselineTempC,
            zThreshold,
            readings: readings.map((r) => ({
              id: r.id,
              meterId: r.meterId,
              timestamp: r.timestamp,
              kwh: r.kwh,
              voltage: r.voltage,
              current: r.current,
              ambientTempC: r.ambientTempC,
            })),
          }),
        });

        const payload = await resp.json();
        if (!resp.ok) {
          throw new Error(payload.error || 'Model training request failed.');
        }

        const { model: trainedModel, scoredReadings } = payload as {
          model: ModelRecord;
          scoredReadings: Reading[];
        };

        const existingMap = new Map(readings.map((r) => [r.id, r]));
        const mergedReadings = scoredReadings.map((sr) => {
          const orig = existingMap.get(sr.id);
          return orig ? { ...sr, createdAt: orig.createdAt } : sr;
        });

        const modelToSave: ModelRecord = model
          ? { ...trainedModel, id: model.id, createdAt: model.createdAt }
          : trainedModel;

        await updateReadingScoresBatch(user.uid, mergedReadings);
        await saveModel(user.uid, modelToSave, Boolean(model));

        setReadings(mergedReadings);
        setModel(modelToSave);
        const flaggedCount = mergedReadings.filter((r) => r.anomalyFlag).length;
        setBanner({
          tone: 'success',
          text: `Model retrained · RMSE ${modelToSave.rmse.toFixed(3)} kWh · R² ${modelToSave.r2.toFixed(3)} · ${flaggedCount} anomalies flagged.`,
        });
      } catch (err) {
        setBanner({ tone: 'error', text: err instanceof Error ? err.message : 'Model retraining failed.' });
      } finally {
        setRetraining(false);
      }
    },
    [user, activeMeter, readings, model, getAuthToken],
  );

  // Run server-side Gemini AI Anomaly Detective WITH ALERT DEDUPLICATION
  const handleRunAiDetective = useCallback(async () => {
    if (!user || !activeMeter) return;
    const flagged = readings.filter((r) => r.anomalyFlag);
    if (flagged.length === 0) {
      setBanner({ tone: 'info', text: 'No anomalous readings found to diagnose in the current series.' });
      return;
    }

    setAnalyzingAi(true);
    setBanner(null);
    try {
      const token = await getAuthToken();
      const topFlagged = [...flagged]
        .sort((a, b) => Math.abs(b.zScore) - Math.abs(a.zScore))
        .slice(0, 25);

      const avgKwh = readings.reduce((acc, r) => acc + r.kwh, 0) / Math.max(1, readings.length);

      const resp = await fetch('/api/ai/detect-anomalies', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          meter: {
            id: activeMeter.id,
            name: activeMeter.name,
            location: activeMeter.location,
            tariffPerKwh: activeMeter.tariffPerKwh,
            currency: activeMeter.currency,
            baselineTempC: activeMeter.baselineTempC,
            peakMultiplier: activeMeter.peakMultiplier,
            offPeakMultiplier: activeMeter.offPeakMultiplier,
          },
          anomalies: topFlagged.map((r) => ({
            id: r.id,
            timestamp: r.timestamp,
            kwh: r.kwh,
            predictedKwh: r.predictedKwh,
            residualKwh: r.residualKwh,
            zScore: r.zScore,
            voltage: r.voltage,
            current: r.current,
            ambientTempC: r.ambientTempC,
            isWeekend: r.isWeekend,
            isPeakHour: r.isPeakHour,
            anomalySeverity: r.anomalySeverity,
          })),
          contextStats: {
            totalReadings: readings.length,
            avgKwh,
            rmse: model?.rmse,
            r2: model?.r2,
          },
        }),
      });

      const data = (await resp.json()) as GeminiDetectResponse & { error?: string };
      if (!resp.ok) {
        throw new Error(data.error || 'AI anomaly diagnosis failed.');
      }

      const readingMap = new Map(readings.map((r) => [r.id, r]));
      const existingByReading = new Map<string, AnomalyAlert>();
      alerts.forEach((a) => {
        if (!existingByReading.has(a.readingId)) existingByReading.set(a.readingId, a);
      });

      let createdCount = 0;
      let updatedCount = 0;
      let firstAlertId: string | null = null;

      for (const cluster of data.clusters) {
        const primary = readingMap.get(cluster.primaryReadingId) || topFlagged[0];
        const existing = existingByReading.get(primary.id);
        if (existing) {
          await updateAlertStatusAndNote(user.uid, existing.id, {
            severity: cluster.severity,
            summary: cluster.summary,
            probableCause: cluster.probableCause,
            recommendedSteps: cluster.recommendedSteps,
            excessKwh: cluster.excessKwh,
            estimatedExtraCost: cluster.estimatedExtraCost,
            clusterLabel: cluster.clusterLabel,
          });
          updatedCount++;
          if (!firstAlertId) firstAlertId = existing.id;
        } else {
          const created = await createAlert(user.uid, {
            meterId: activeMeter.id,
            readingId: primary.id,
            detectedAt: primary.timestamp,
            severity: cluster.severity,
            summary: cluster.summary,
            probableCause: cluster.probableCause,
            recommendedSteps: cluster.recommendedSteps,
            excessKwh: cluster.excessKwh,
            estimatedExtraCost: cluster.estimatedExtraCost,
            status: 'open',
            userNote: '',
            clusterLabel: cluster.clusterLabel,
          });
          createdCount++;
          if (!firstAlertId) firstAlertId = created.id;
        }
      }

      setExecutiveSummary(data.executiveSummary);
      if (firstAlertId) setSelectedAlertId(firstAlertId);
      setPage('inbox');
      setBanner({
        tone: 'success',
        text: `AI diagnosed ${createdCount + updatedCount} cluster(s) (${createdCount} new, ${updatedCount} enriched without duplicates).`,
      });
    } catch (err) {
      setBanner({ tone: 'error', text: err instanceof Error ? err.message : 'AI analysis failed.' });
    } finally {
      setAnalyzingAi(false);
    }
  }, [user, activeMeter, readings, model, alerts, getAuthToken]);

  // CSV Import handler
  const handleCsvImport = useCallback(
    async (rows: RawReadingInput[]) => {
      if (!user) return;
      let targetMeter = activeMeter;
      if (!targetMeter) {
        targetMeter = await createMeter(user.uid, {
          name: 'Imported Meter',
          location: 'CSV Upload',
          tariffPerKwh: 8.5,
          currency: 'INR',
          baselineTempC: 24,
          zThreshold: 2.5,
        });
        setActiveMeterId(targetMeter.id);
      }

      const normalized = rows.map((r) => ({ ...r, meterId: targetMeter!.id }));
      const combined = [
        ...readings.map((r) => ({
          id: r.id,
          meterId: r.meterId,
          timestamp: r.timestamp,
          kwh: r.kwh,
          voltage: r.voltage,
          current: r.current,
          ambientTempC: r.ambientTempC,
        })),
        ...normalized,
      ];

      const dedup = new Map<number, RawReadingInput>();
      combined.forEach((item) => dedup.set(Date.parse(item.timestamp), item));
      const uniqueRows = Array.from(dedup.values()).slice(-1500);

      const { model: trainedModel, scoredReadings } = trainAndScoreReadings(
        uniqueRows,
        targetMeter.id,
        targetMeter.baselineTempC,
        targetMeter.zThreshold,
        model?.id,
      );

      const existingReadingsMap = new Map(readings.map((r) => [r.id, r]));
      const mergedReadings = scoredReadings.map((sr) => {
        const orig = existingReadingsMap.get(sr.id);
        return orig ? { ...sr, createdAt: orig.createdAt } : sr;
      });

      await saveReadingsBatch(user.uid, mergedReadings);
      await saveModel(user.uid, trainedModel, Boolean(model));

      setReadings(mergedReadings);
      setModel(trainedModel);
      setBanner({
        tone: 'success',
        text: `Imported ${normalized.length} CSV rows and updated regression baseline (R² = ${trainedModel.r2.toFixed(3)}).`,
      });
    },
    [user, activeMeter, readings, model],
  );

  // Manual or cumulative dial reading entry
  const handleAddManualReading = useCallback(
    async (
      entry: RawReadingInput,
      cumulativeUpdate?: { lastCumulativeReading: number; lastCumulativeAt: string },
    ) => {
      if (!user || !activeMeter) return;

      if (cumulativeUpdate) {
        await updateMeter(user.uid, activeMeter.id, cumulativeUpdate);
      }

      // If this is the very first cumulative dial baseline (0 kWh delta), just save baseline
      if (cumulativeUpdate && activeMeter.lastCumulativeReading === undefined && entry.kwh === 0) {
        setBanner({
          tone: 'success',
          text: `Baseline cumulative reading saved (${cumulativeUpdate.lastCumulativeReading} kWh). Your next reading will calculate delta usage automatically.`,
        });
        return;
      }

      const combined: RawReadingInput[] = [
        ...readings.map((r) => ({
          id: r.id,
          meterId: r.meterId,
          timestamp: r.timestamp,
          kwh: r.kwh,
          voltage: r.voltage,
          current: r.current,
          ambientTempC: r.ambientTempC,
        })),
        entry,
      ];

      const { model: trainedModel, scoredReadings } = trainAndScoreReadings(
        combined,
        activeMeter.id,
        activeMeter.baselineTempC,
        activeMeter.zThreshold,
        model?.id,
      );

      const newScored = scoredReadings.find((r) => r.id === entry.id);
      if (newScored) {
        const orig = readings.find((r) => r.id === newScored.id);
        await saveReadingsBatch(user.uid, [orig ? { ...newScored, createdAt: orig.createdAt } : newScored]);
      }
      await saveModel(user.uid, trainedModel, Boolean(model));

      setReadings(scoredReadings);
      setModel(trainedModel);
      setBanner({
        tone: newScored?.anomalyFlag ? 'info' : 'success',
        text: newScored?.anomalyFlag
          ? `Reading logged and flagged as ${newScored.anomalySeverity} anomaly (z = ${newScored.zScore.toFixed(2)}σ).`
          : 'Reading logged and scored within baseline range.',
      });
    },
    [user, activeMeter, readings, model],
  );

  // Scanned meter photo dial reading
  const handleLogScannedMeter = useCallback(
    async (payload: { cumulativeKwh: number; voltage: number; current?: number; timestamp: string }) => {
      if (!activeMeter) return;
      const prev = activeMeter.lastCumulativeReading;
      const prevAt = activeMeter.lastCumulativeAt ? Date.parse(activeMeter.lastCumulativeAt) : Date.now() - 24 * 3600 * 1000;
      const currAt = Date.parse(payload.timestamp);
      const elapsedHrs = Math.max(1, (currAt - prevAt) / (3600 * 1000));
      const deltaKwh = prev !== undefined && payload.cumulativeKwh >= prev ? payload.cumulativeKwh - prev : 0;
      const hourlyAvg = prev !== undefined ? Number((deltaKwh / elapsedHrs).toFixed(3)) : 0;
      const current = payload.current ?? Number(((hourlyAvg * 1000) / Math.max(180, payload.voltage * 0.92)).toFixed(2));

      await handleAddManualReading(
        {
          id: `scan_${currAt}`,
          meterId: activeMeter.id,
          timestamp: payload.timestamp,
          kwh: hourlyAvg,
          voltage: payload.voltage,
          current,
          ambientTempC: activeMeter.baselineTempC,
        },
        { lastCumulativeReading: payload.cumulativeKwh, lastCumulativeAt: payload.timestamp },
      );
    },
    [activeMeter, handleAddManualReading],
  );

  const handleDeleteReading = useCallback(
    async (readingId: string) => {
      if (!user) return;
      const prev = readings;
      setReadings((curr) => curr.filter((r) => r.id !== readingId));
      try {
        await deleteReading(user.uid, readingId);
        setBanner({ tone: 'success', text: 'Reading removed from Firestore.' });
      } catch (err) {
        setReadings(prev);
        setBanner({ tone: 'error', text: err instanceof Error ? err.message : 'Failed to delete reading.' });
      }
    },
    [user, readings],
  );

  const handleUpdateAlert = useCallback(
    async (alertId: string, patch: { status?: AlertStatus; userNote?: string }) => {
      if (!user) return;
      try {
        await updateAlertStatusAndNote(user.uid, alertId, patch);
      } catch (err) {
        setBanner({ tone: 'error', text: err instanceof Error ? err.message : 'Failed to update alert.' });
      }
    },
    [user],
  );

  const handleDeleteAlert = useCallback(
    async (alertId: string) => {
      if (!user) return;
      try {
        await deleteAlert(user.uid, alertId);
        if (selectedAlertId === alertId) setSelectedAlertId(null);
        setBanner({ tone: 'success', text: 'Alert deleted.' });
      } catch (err) {
        setBanner({ tone: 'error', text: err instanceof Error ? err.message : 'Failed to delete alert.' });
      }
    },
    [user, selectedAlertId],
  );

  const handleCreateAppliance = useCallback(
    async (input: Omit<Appliance, 'id' | 'createdAt' | 'updatedAt'>) => {
      if (!user) return;
      try {
        const created = await createAppliance(user.uid, input);
        setAppliances((prev) => [...prev, created].sort((a, b) => a.name.localeCompare(b.name)));
        setBanner({ tone: 'success', text: `Added "${created.name}" to appliance inventory.` });
      } catch (err) {
        setBanner({ tone: 'error', text: err instanceof Error ? err.message : 'Failed to add appliance.' });
      }
    },
    [user],
  );

  const handleDeleteAppliance = useCallback(
    async (id: string) => {
      if (!user) return;
      const prev = appliances;
      setAppliances((curr) => curr.filter((a) => a.id !== id));
      try {
        await deleteAppliance(user.uid, id);
      } catch (err) {
        setAppliances(prev);
        setBanner({ tone: 'error', text: err instanceof Error ? err.message : 'Failed to remove appliance.' });
      }
    },
    [user, appliances],
  );

  const handleInspectReading = useCallback(
    async (reading: Reading) => {
      const existing = alerts.find((a) => a.readingId === reading.id);
      if (existing) {
        setSelectedAlertId(existing.id);
        setPage('inbox');
        return;
      }
      if (!user || !activeMeter) return;
      try {
        const extraCost = Number((Math.max(0, reading.residualKwh) * activeMeter.tariffPerKwh).toFixed(2));
        const created = await createAlert(user.uid, {
          meterId: activeMeter.id,
          readingId: reading.id,
          detectedAt: reading.timestamp,
          severity: reading.anomalySeverity === 'none' ? 'low' : reading.anomalySeverity,
          summary: `${reading.kwh.toFixed(2)} kWh vs ${reading.predictedKwh.toFixed(2)} kWh expected`,
          probableCause: reading.anomalyReason,
          recommendedSteps: [
            'Run "Detect & Explain Anomalies" to enrich this spike with Gemini AI root-cause analysis.',
            'Inspect circuit breaker load logs and HVAC schedules around this timestamp.',
          ],
          excessKwh: Number(Math.max(0, reading.residualKwh).toFixed(2)),
          estimatedExtraCost: extraCost,
          status: 'open',
          userNote: '',
          clusterLabel: 'Chart Inspection',
        });
        setSelectedAlertId(created.id);
        setPage('inbox');
      } catch (err) {
        setBanner({ tone: 'error', text: err instanceof Error ? err.message : 'Could not open alert.' });
      }
    },
    [alerts, user, activeMeter],
  );

  const handleCreateMeter = useCallback(
    async (input: {
      name: string;
      location: string;
      tariffPerKwh: number;
      currency: CurrencyCode;
      baselineTempC: number;
      zThreshold: number;
    }) => {
      if (!user) return;
      try {
        const created = await createMeter(user.uid, input);
        setActiveMeterId(created.id);
        setBanner({ tone: 'success', text: `Created meter "${created.name}".` });
      } catch (err) {
        setBanner({ tone: 'error', text: err instanceof Error ? err.message : 'Failed to create meter.' });
      }
    },
    [user],
  );

  const handleUpdateMeter = useCallback(
    async (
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
          | 'billingCycleStartDay'
        >
      >,
    ) => {
      if (!user) return;
      const prevMeter = meters.find((m) => m.id === meterId);
      try {
        await updateMeter(user.uid, meterId, patch);
        setBanner({ tone: 'success', text: 'Meter configuration saved.' });
        if (
          prevMeter &&
          readings.length >= 6 &&
          ((patch.zThreshold !== undefined && patch.zThreshold !== prevMeter.zThreshold) ||
            (patch.baselineTempC !== undefined && patch.baselineTempC !== prevMeter.baselineTempC))
        ) {
          await handleRetrainModel(patch.zThreshold, patch.baselineTempC);
        }
      } catch (err) {
        setBanner({ tone: 'error', text: err instanceof Error ? err.message : 'Failed to update meter.' });
      }
    },
    [user, meters, readings.length, handleRetrainModel],
  );

  const handleDeleteMeter = useCallback(
    async (meterId: string) => {
      if (!user) return;
      try {
        await deleteMeterAndData(user.uid, meterId);
        setReadings([]);
        setAlerts([]);
        setAppliances([]);
        setModel(null);
        setBanner({ tone: 'success', text: 'Meter and associated data deleted.' });
      } catch (err) {
        setBanner({ tone: 'error', text: err instanceof Error ? err.message : 'Failed to delete meter.' });
      }
    },
    [user],
  );

  if (!authReady) {
    return (
      <div className="min-h-screen bg-canvas flex items-center justify-center">
        <div className="flex items-center gap-2.5 text-sm text-muted">
          <Zap className="w-5 h-5 text-accent animate-pulse" />
          <span>Loading WattWise...</span>
        </div>
      </div>
    );
  }

  if (!user) {
    return <AuthScreen />;
  }

  const sidebarContent = (
    <div className="flex flex-col h-full">
      <div className="px-5 py-5 flex items-center gap-2.5 border-b border-line">
        <div className="w-8 h-8 rounded-lg bg-accent flex items-center justify-center shrink-0">
          <Zap className="w-4 h-4 text-white" />
        </div>
        <span className="text-base font-semibold tracking-tight text-ink whitespace-nowrap">WattWise</span>
      </div>

      <nav className="flex-1 px-3 py-4 space-y-1">
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const active = page === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                setPage(item.id);
                setMobileMenuOpen(false);
              }}
              className={`w-full flex items-center justify-between gap-3 px-3 py-2.5 rounded-lg text-sm font-medium transition-colors whitespace-nowrap cursor-pointer ${
                active ? 'bg-accent-soft text-accent' : 'text-slate-600 hover:text-ink hover:bg-slate-100/70'
              }`}
            >
              <span className="flex items-center gap-2.5">
                <Icon className="w-4 h-4 shrink-0" />
                {item.label}
              </span>
              {item.id === 'inbox' && openAlertCount > 0 && (
                <span className="text-xs font-mono tabular-nums text-rose-700 font-semibold">
                  {openAlertCount}
                </span>
              )}
            </button>
          );
        })}
      </nav>

      <div className="p-4 border-t border-line">
        <div className="flex items-center gap-3">
          {user.photoURL ? (
            <img
              src={user.photoURL}
              alt={user.displayName || 'User profile'}
              referrerPolicy="no-referrer"
              className="w-8 h-8 rounded-full object-cover shrink-0 border border-line"
            />
          ) : (
            <div className="w-8 h-8 rounded-full bg-slate-200 text-slate-700 flex items-center justify-center text-xs font-semibold shrink-0">
              {(user.displayName || user.email || 'U').slice(0, 1).toUpperCase()}
            </div>
          )}
          <div className="min-w-0 flex-1">
            <div className="text-xs font-semibold text-ink truncate">
              {user.displayName || 'Energy Manager'}
            </div>
            <div className="text-[11px] text-muted truncate">{user.email}</div>
          </div>
          <button
            type="button"
            aria-label="Sign out"
            title="Sign out"
            onClick={() => void signOut(auth)}
            className="p-1.5 text-muted hover:text-rose-700 rounded-md hover:bg-slate-100 cursor-pointer shrink-0"
          >
            <LogOut className="w-4 h-4" />
          </button>
        </div>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-canvas flex">
      <aside className="hidden lg:block w-60 bg-surface border-r border-line shrink-0 sticky top-0 h-screen">
        {sidebarContent}
      </aside>

      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div className="w-64 bg-surface border-r border-line h-full shadow-xl">{sidebarContent}</div>
          <div className="flex-1 bg-slate-950/30" onClick={() => setMobileMenuOpen(false)} />
        </div>
      )}

      <div className="flex-1 min-w-0 flex flex-col">
        <header className="sticky top-0 z-30 bg-surface/95 backdrop-blur border-b border-line px-4 sm:px-6 py-3 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              aria-label="Open menu"
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden p-1.5 text-ink hover:bg-slate-100 rounded-lg cursor-pointer shrink-0"
            >
              <Menu className="w-5 h-5" />
            </button>

            {meters.length > 0 ? (
              <select
                aria-label="Select electricity meter"
                value={activeMeter?.id || ''}
                onChange={(e) => setActiveMeterId(e.target.value)}
                className="px-3 py-1.5 bg-surface border border-line rounded-lg text-xs sm:text-sm font-medium text-ink max-w-[180px] sm:max-w-[240px] truncate focus:border-accent"
              >
                {meters.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name}
                  </option>
                ))}
              </select>
            ) : (
              <span className="text-sm font-medium text-muted whitespace-nowrap">No meters yet</span>
            )}

            <div className="hidden md:flex items-center p-0.5 bg-slate-100 rounded-lg shrink-0">
              {(['24h', '7d', '30d', 'all'] as const).map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => setDateRange(preset)}
                  className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    dateRange === preset ? 'bg-surface text-ink shadow-xs' : 'text-muted hover:text-ink'
                  }`}
                >
                  {preset === 'all' ? 'All' : preset.toUpperCase()}
                </button>
              ))}
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setRealtimeModalOpen(true)}
              className="hidden sm:inline-flex items-center gap-1.5 px-3 py-1.5 bg-surface border border-line text-xs font-medium text-ink rounded-lg hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Globe2 className={`w-3.5 h-3.5 ${liveWeather || liveGrid ? 'text-accent' : ''}`} />
              Live Data
            </button>

            {activeMeter && (
              <button
                type="button"
                onClick={() => setScanModalOpen(true)}
                className="hidden md:inline-flex items-center gap-1.5 px-3 py-1.5 bg-surface border border-line text-xs font-medium text-ink rounded-lg hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Camera className="w-3.5 h-3.5" />
                Scan Photo
              </button>
            )}

            <button
              type="button"
              onClick={() => setCsvModalOpen(true)}
              className="hidden sm:inline-flex items-center gap-1.5 px-3 py-1.5 bg-surface border border-line text-xs font-medium text-ink rounded-lg hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Upload className="w-3.5 h-3.5" />
              Import CSV
            </button>

            <button
              type="button"
              onClick={() => void handleRetrainModel()}
              disabled={retraining || readings.length < 6}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-surface border border-line text-xs font-medium text-ink rounded-lg hover:bg-slate-50 transition-colors disabled:opacity-40 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${retraining ? 'animate-spin' : ''}`} />
              <span className="hidden sm:inline">{retraining ? 'Retraining...' : 'Retrain Model'}</span>
            </button>

            <div className="relative">
              <button
                type="button"
                aria-label="Account menu"
                onClick={() => setProfileOpen((v) => !v)}
                className="w-8 h-8 rounded-full bg-slate-100 border border-line flex items-center justify-center text-xs font-semibold text-ink overflow-hidden cursor-pointer shrink-0"
              >
                {user.photoURL ? (
                  <img
                    src={user.photoURL}
                    alt={user.displayName || 'Profile'}
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-cover"
                  />
                ) : (
                  (user.displayName || user.email || 'U').slice(0, 1).toUpperCase()
                )}
              </button>

              {profileOpen && (
                <div className="absolute right-0 mt-2 w-56 bg-surface border border-line rounded-xl shadow-lg p-3 z-40">
                  <div className="text-xs font-semibold text-ink truncate">
                    {user.displayName || 'WattWise User'}
                  </div>
                  <div className="text-[11px] text-muted truncate pb-2.5 mb-2.5 border-b border-line">
                    {user.email}
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setProfileOpen(false);
                      setPage('settings');
                    }}
                    className="w-full text-left px-2.5 py-1.5 text-xs text-ink hover:bg-slate-100 rounded-md cursor-pointer"
                  >
                    Meter & Tariff Settings
                  </button>
                  <button
                    type="button"
                    onClick={() => void signOut(auth)}
                    className="w-full text-left px-2.5 py-1.5 text-xs text-rose-700 hover:bg-rose-50 rounded-md cursor-pointer mt-0.5"
                  >
                    Sign Out
                  </button>
                </div>
              )}
            </div>
          </div>
        </header>

        <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-[1440px] w-full mx-auto">
          <div className="flex md:hidden items-center justify-between gap-2 mb-4">
            <div className="inline-flex items-center p-0.5 bg-slate-100 rounded-lg">
              {(['24h', '7d', '30d', 'all'] as const).map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => setDateRange(preset)}
                  className={`px-2.5 py-1 text-xs font-medium rounded-md ${
                    dateRange === preset ? 'bg-surface text-ink shadow-xs' : 'text-muted'
                  }`}
                >
                  {preset === 'all' ? 'All' : preset.toUpperCase()}
                </button>
              ))}
            </div>
            {activeMeter && (
              <button
                type="button"
                onClick={() => setScanModalOpen(true)}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-surface border border-line text-xs font-medium text-ink rounded-lg"
              >
                <Camera className="w-3.5 h-3.5" />
                Scan
              </button>
            )}
          </div>

          {banner && (
            <div
              className={`mb-5 flex items-start justify-between gap-3 px-4 py-3 rounded-xl border text-sm ${
                banner.tone === 'error'
                  ? 'bg-rose-50 border-rose-200 text-rose-900'
                  : banner.tone === 'success'
                  ? 'bg-teal-50 border-teal-200 text-teal-900'
                  : 'bg-slate-100 border-line text-ink'
              }`}
            >
              <div className="flex items-start gap-2.5">
                {banner.tone === 'error' ? (
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                ) : (
                  <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                )}
                <span>{banner.text}</span>
              </div>
              <button
                type="button"
                aria-label="Dismiss banner"
                onClick={() => setBanner(null)}
                className="text-current/70 hover:text-current cursor-pointer shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          )}

          {page === 'overview' && (
            <OverviewPage
              meter={activeMeter}
              readings={readings}
              filteredReadings={filteredReadings}
              model={model}
              alerts={alerts}
              dateRange={dateRange}
              liveWeather={liveWeather}
              liveGrid={liveGrid}
              loading={loadingMeters || loadingData}
              seeding={seeding}
              analyzingAi={analyzingAi}
              onSeedData={handleSeedData}
              onOpenCsvModal={() => setCsvModalOpen(true)}
              onOpenManualModal={() => setManualModalOpen(true)}
              onOpenScanModal={() => setScanModalOpen(true)}
              onOpenRealtimeModal={() => setRealtimeModalOpen(true)}
              onRunAiDetective={handleRunAiDetective}
              onInspectReading={handleInspectReading}
              onOpenInbox={() => setPage('inbox')}
            />
          )}

          {page === 'readings' && (
            <ReadingsLedgerPage
              meter={activeMeter}
              readings={readings}
              onDeleteReading={handleDeleteReading}
              onOpenManualModal={() => setManualModalOpen(true)}
              onOpenCsvModal={() => setCsvModalOpen(true)}
              onOpenScanModal={() => setScanModalOpen(true)}
              onInspectReading={handleInspectReading}
            />
          )}

          {page === 'inbox' && (
            <AnomalyInboxPage
              meter={activeMeter}
              alerts={alerts}
              readings={readings}
              executiveSummary={executiveSummary}
              analyzingAi={analyzingAi}
              selectedAlertId={selectedAlertId}
              onSelectAlert={setSelectedAlertId}
              onRunAiDetective={handleRunAiDetective}
              onUpdateAlert={handleUpdateAlert}
              onDeleteAlert={handleDeleteAlert}
            />
          )}

          {page === 'appliances' && (
            <AppliancesPage
              meter={activeMeter}
              readings={readings}
              appliances={appliances}
              onCreateAppliance={handleCreateAppliance}
              onDeleteAppliance={handleDeleteAppliance}
            />
          )}

          {page === 'simulator' && (
            <SimulatorPage meter={activeMeter} readings={readings} model={model} />
          )}

          {page === 'settings' && (
            <SettingsPage
              user={user}
              meters={meters}
              activeMeter={activeMeter}
              readings={readings}
              alerts={alerts}
              model={model}
              onSelectMeter={setActiveMeterId}
              onCreateMeter={handleCreateMeter}
              onUpdateMeter={handleUpdateMeter}
              onDeleteMeter={handleDeleteMeter}
            />
          )}
        </main>
      </div>

      <CsvImportModal
        open={csvModalOpen}
        meter={activeMeter}
        onClose={() => setCsvModalOpen(false)}
        onImport={handleCsvImport}
      />

      <ManualReadingModal
        open={manualModalOpen}
        meter={activeMeter}
        readings={readings}
        model={model}
        liveTempC={liveWeather?.current.temperatureC ?? null}
        onClose={() => setManualModalOpen(false)}
        onSubmit={handleAddManualReading}
      />

      <ScanPhotoModal
        open={scanModalOpen}
        meter={activeMeter}
        getAuthToken={getAuthToken}
        onClose={() => setScanModalOpen(false)}
        onApplyTariff={async (patch) => {
          if (!activeMeter) return;
          await handleUpdateMeter(activeMeter.id, patch);
        }}
        onLogCumulativeReading={handleLogScannedMeter}
      />

      <RealtimeSyncModal
        open={realtimeModalOpen}
        meter={activeMeter}
        readingsCount={readings.length}
        liveWeather={liveWeather}
        liveGrid={liveGrid}
        autoRefresh={autoRefresh}
        onToggleAutoRefresh={setAutoRefresh}
        onFetchWeather={handleFetchLiveWeather}
        onEnrichWithWeather={handleEnrichWithWeather}
        onFetchGrid={handleFetchLiveGrid}
        onApplyCarbonFactor={async (co2KgPerKwh) => {
          if (!activeMeter) return;
          await handleUpdateMeter(activeMeter.id, { co2KgPerKwh });
        }}
        onClose={() => setRealtimeModalOpen(false)}
      />
    </div>
  );
}
