import { useMemo } from 'react';
import {
  Area,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ComposedChart,
  Line,
  ReferenceLine,
  ResponsiveContainer,
  Scatter,
  ScatterChart,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  Activity,
  Camera,
  CloudSun,
  Database,
  Globe2,
  Plus,
  Sparkles,
  Upload,
} from 'lucide-react';
import {
  FEATURE_LABELS,
  FEATURE_NAMES,
  predictSingleReading,
} from '../lib/energyEngine';
import {
  computeReadingCost,
  formatCurrency,
  getEffectiveTariff,
  getRateTier,
  type AnomalyAlert,
  type DateRangePreset,
  type Meter,
  type ModelRecord,
  type Reading,
  type RealtimeGridData,
  type RealtimeWeatherData,
} from '../types/energy';

interface OverviewPageProps {
  meter: Meter | null;
  readings: Reading[];
  filteredReadings: Reading[];
  model: ModelRecord | null;
  alerts: AnomalyAlert[];
  dateRange: DateRangePreset;
  liveWeather: RealtimeWeatherData | null;
  liveGrid: RealtimeGridData | null;
  loading: boolean;
  seeding: boolean;
  analyzingAi: boolean;
  onSeedData: (days?: number) => void;
  onOpenCsvModal: () => void;
  onOpenManualModal: () => void;
  onOpenScanModal: () => void;
  onOpenRealtimeModal: () => void;
  onRunAiDetective: () => void;
  onInspectReading: (reading: Reading) => void;
  onOpenInbox: () => void;
}

interface ChartPoint {
  id: string;
  ts: number;
  label: string;
  fullTime: string;
  kwh: number;
  predictedKwh: number;
  bandLow: number;
  bandHigh: number;
  residualKwh: number;
  zScore: number;
  ambientTempC: number;
  voltage: number;
  current: number;
  isPeakHour: boolean;
  isWeekend: boolean;
  anomalyFlag: boolean;
  anomalySeverity: Reading['anomalySeverity'];
  anomalyScore: number;
  anomalyKwh: number | null;
  anomalyReason: string;
}

function formatAxisLabel(iso: string, range: DateRangePreset): string {
  const d = new Date(iso);
  if (range === '24h') {
    return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false });
  }
  return d.toLocaleDateString([], { month: 'short', day: 'numeric' });
}

function formatFullTime(iso: string): string {
  const d = new Date(iso);
  return d.toLocaleString([], {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
}

function TelemetryTooltip({
  active,
  payload,
  currency,
}: {
  active?: boolean;
  payload?: Array<{ payload: ChartPoint }>;
  currency: Meter['currency'];
}) {
  if (!active || !payload || payload.length === 0) return null;
  const pt = payload[0].payload;
  const excessCost = pt.residualKwh > 0 ? pt.residualKwh : 0;

  return (
    <div className="bg-surface border border-line rounded-lg shadow-lg p-3.5 text-xs min-w-[230px]">
      <div className="flex items-center justify-between gap-4 pb-2 mb-2 border-b border-line">
        <span className="font-semibold text-ink font-mono">{pt.fullTime}</span>
        <span className="text-muted">
          {pt.isWeekend ? 'Weekend' : 'Weekday'}
          {pt.isPeakHour ? ' · Peak' : ''}
        </span>
      </div>

      <div className="space-y-1.5 font-mono tabular-nums">
        <div className="flex justify-between">
          <span className="text-muted font-sans">Actual Load</span>
          <span className="font-semibold text-ink">{pt.kwh.toFixed(2)} kWh</span>
        </div>
        <div className="flex justify-between">
          <span className="text-muted font-sans">Predicted</span>
          <span className="text-accent font-medium">{pt.predictedKwh.toFixed(2)} kWh</span>
        </div>
        <div className="flex justify-between">
          <span className="text-muted font-sans">Residual</span>
          <span className={pt.residualKwh > 0 ? 'text-rose-700 font-medium' : 'text-slate-700'}>
            {pt.residualKwh >= 0 ? '+' : ''}
            {pt.residualKwh.toFixed(2)} kWh
          </span>
        </div>
        <div className="flex justify-between">
          <span className="text-muted font-sans">Z-Score</span>
          <span className={Math.abs(pt.zScore) >= 2.5 ? 'text-rose-700 font-semibold' : 'text-ink'}>
            {pt.zScore >= 0 ? '+' : ''}
            {pt.zScore.toFixed(2)}σ
          </span>
        </div>
        <div className="flex justify-between pt-1 border-t border-slate-100">
          <span className="text-muted font-sans">Ambient / Voltage</span>
          <span className="text-ink">
            {pt.ambientTempC.toFixed(1)}°C · {pt.voltage.toFixed(0)}V
          </span>
        </div>
      </div>

      {pt.anomalyFlag && (
        <div className="mt-2.5 pt-2 border-t border-rose-100 text-[11px] text-rose-800">
          <span className="font-semibold capitalize">{pt.anomalySeverity} anomaly</span>
          {excessCost > 0 && (
            <span className="font-mono"> · +{excessCost.toFixed(2)} kWh ({currency})</span>
          )}
          <div className="text-rose-700/90 mt-0.5 leading-snug">{pt.anomalyReason}</div>
        </div>
      )}
    </div>
  );
}

export function OverviewPage({
  meter,
  readings,
  filteredReadings,
  model,
  alerts,
  dateRange,
  liveWeather,
  liveGrid,
  loading,
  seeding,
  analyzingAi,
  onSeedData,
  onOpenCsvModal,
  onOpenManualModal,
  onOpenScanModal,
  onOpenRealtimeModal,
  onRunAiDetective,
  onInspectReading,
  onOpenInbox,
}: OverviewPageProps) {
  const chartData = useMemo<ChartPoint[]>(() => {
    const std = Math.max(0.2, model?.rollingStd ?? 0.5);
    const bandWidth = std * (meter?.zThreshold ?? 2.5) * 0.65;

    // Downsample gracefully for "all" / huge datasets so rendering stays crisp and fast
    const step = filteredReadings.length > 360 ? Math.ceil(filteredReadings.length / 360) : 1;
    const sampled: Reading[] = [];
    for (let i = 0; i < filteredReadings.length; i++) {
      // Always keep anomaly points!
      if (i % step === 0 || filteredReadings[i].anomalyFlag || i === filteredReadings.length - 1) {
        sampled.push(filteredReadings[i]);
      }
    }

    return sampled.map((r) => ({
      id: r.id,
      ts: Date.parse(r.timestamp),
      label: formatAxisLabel(r.timestamp, dateRange),
      fullTime: formatFullTime(r.timestamp),
      kwh: r.kwh,
      predictedKwh: r.predictedKwh,
      bandLow: Math.max(0, Number((r.predictedKwh - bandWidth).toFixed(2))),
      bandHigh: Number((r.predictedKwh + bandWidth).toFixed(2)),
      residualKwh: r.residualKwh,
      zScore: r.zScore,
      ambientTempC: r.ambientTempC,
      voltage: r.voltage,
      current: r.current,
      isPeakHour: r.isPeakHour,
      isWeekend: r.isWeekend,
      anomalyFlag: r.anomalyFlag,
      anomalySeverity: r.anomalySeverity,
      anomalyScore: r.anomalyScore,
      anomalyKwh: r.anomalyFlag ? r.kwh : null,
      anomalyReason: r.anomalyReason,
    }));
  }, [filteredReadings, model, meter, dateRange]);

  const readingLookup = useMemo(() => {
    const map = new Map<string, Reading>();
    filteredReadings.forEach((r) => map.set(r.id, r));
    return map;
  }, [filteredReadings]);

  const kpis = useMemo(() => {
    if (!meter || readings.length === 0) {
      return {
        currentLoad: 0,
        lastTimestamp: '',
        predictedNext24h: 0,
        predictedNext24hCost: 0,
        activeAnomalies: 0,
        highSeverityCount: 0,
        excessKwh: 0,
        excessCost: 0,
      };
    }

    const latest = readings[readings.length - 1];
    const last24 = readings.slice(-24);

    // Forecast next 24h using the trained model + live Open-Meteo temps when available
    let predictedNext24h = 0;
    let predictedNext24hCost = 0;
    if (model) {
      const startMs = Date.parse(latest.timestamp);
      let rollingLag1 = latest.kwh;
      for (let h = 1; h <= 24; h++) {
        const targetIso = new Date(startMs + h * 3600 * 1000).toISOString();
        const refLag24 = last24[(h - 1) % last24.length]?.kwh ?? latest.kwh;
        const liveTemp = liveWeather?.forecast24hTemps?.[h - 1];
        const ambientTempC =
          typeof liveTemp === 'number'
            ? liveTemp
            : last24[(h - 1) % last24.length]?.ambientTempC ?? latest.ambientTempC;
        const pred = predictSingleReading(
          model,
          {
            timestamp: targetIso,
            ambientTempC,
            lag1Kwh: rollingLag1,
            lag24Kwh: refLag24,
          },
          meter.baselineTempC,
        );
        predictedNext24h += pred;
        predictedNext24hCost += pred * getEffectiveTariff(meter, targetIso);
        rollingLag1 = pred;
      }
    } else {
      predictedNext24h = last24.reduce((a, b) => a + b.kwh, 0);
      predictedNext24hCost = last24.reduce((a, b) => a + computeReadingCost(b, meter), 0);
    }

    const flaggedInView = filteredReadings.filter((r) => r.anomalyFlag);
    const excessKwh = flaggedInView.reduce((acc, r) => acc + (r.residualKwh > 0 ? r.residualKwh : 0), 0);
    const excessCost = flaggedInView.reduce(
      (acc, r) => acc + (r.residualKwh > 0 ? r.residualKwh * getEffectiveTariff(meter, r.timestamp) : 0),
      0,
    );
    const openAlerts = alerts.filter((a) => a.status !== 'resolved');

    return {
      currentLoad: latest.kwh,
      lastTimestamp: latest.timestamp,
      predictedNext24h,
      predictedNext24hCost,
      activeAnomalies: openAlerts.length > 0 ? openAlerts.length : flaggedInView.length,
      highSeverityCount: flaggedInView.filter((r) => r.anomalySeverity === 'high').length,
      excessKwh,
      excessCost,
    };
  }, [meter, readings, filteredReadings, model, alerts, liveWeather]);

  const hourlyProfile = useMemo(() => {
    const buckets = Array.from({ length: 24 }, (_, hour) => ({
      hour: `${String(hour).padStart(2, '0')}:00`,
      wdSum: 0,
      wdCount: 0,
      weSum: 0,
      weCount: 0,
    }));

    filteredReadings.forEach((r) => {
      const h = new Date(r.timestamp).getHours();
      if (r.isWeekend) {
        buckets[h].weSum += r.kwh;
        buckets[h].weCount += 1;
      } else {
        buckets[h].wdSum += r.kwh;
        buckets[h].wdCount += 1;
      }
    });

    return buckets.map((b) => ({
      hour: b.hour,
      weekday: b.wdCount > 0 ? Number((b.wdSum / b.wdCount).toFixed(2)) : 0,
      weekend: b.weCount > 0 ? Number((b.weSum / b.weCount).toFixed(2)) : 0,
    }));
  }, [filteredReadings]);

  const residualScatter = useMemo(() => {
    const slice = filteredReadings.length > 260 ? filteredReadings.slice(-260) : filteredReadings;
    return slice.map((r, idx) => ({
      index: idx + 1,
      predicted: r.predictedKwh,
      residual: r.residualKwh,
      zScore: r.zScore,
      anomalyFlag: r.anomalyFlag,
      severity: r.anomalySeverity,
      time: formatFullTime(r.timestamp),
    }));
  }, [filteredReadings]);

  const weightEntries = useMemo(() => {
    if (!model) return [];
    const raw = FEATURE_NAMES.map((name) => ({
      key: name,
      label: FEATURE_LABELS[name],
      weight: model.featureWeights[name] ?? 0,
    }));
    const maxAbs = Math.max(0.01, ...raw.map((e) => Math.abs(e.weight)));
    return raw.map((e) => ({
      ...e,
      pct: Math.min(100, (Math.abs(e.weight) / maxAbs) * 100),
    }));
  }, [model]);

  const realWorldMetrics = useMemo(() => {
    if (!meter || filteredReadings.length === 0) {
      return {
        totalKwh: 0,
        totalCost: 0,
        projected30dCost: 0,
        co2Kg: 0,
        peakCost: 0,
        standardCost: 0,
        offPeakCost: 0,
        peakPct: 0,
      };
    }
    let totalKwh = 0;
    let peakCost = 0;
    let standardCost = 0;
    let offPeakCost = 0;
    filteredReadings.forEach((r) => {
      totalKwh += r.kwh;
      const cost = computeReadingCost(r, meter);
      const tier = getRateTier(new Date(r.timestamp));
      if (tier === 'peak') peakCost += cost;
      else if (tier === 'offpeak') offPeakCost += cost;
      else standardCost += cost;
    });
    const totalCost = peakCost + standardCost + offPeakCost;
    const avgHourlyCost = totalCost / Math.max(1, filteredReadings.length);
    const projected30dCost = avgHourlyCost * 24 * 30;
    const co2Kg = totalKwh * (meter.co2KgPerKwh ?? 0.82);
    const peakPct = totalCost > 0 ? Math.round((peakCost / totalCost) * 100) : 0;
    return { totalKwh, totalCost, projected30dCost, co2Kg, peakCost, standardCost, offPeakCost, peakPct };
  }, [meter, filteredReadings]);

  if (loading) {
    return (
      <div className="space-y-6 animate-pulse">
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="h-[108px] bg-surface border border-line rounded-xl p-5" />
          ))}
        </div>
        <div className="h-[380px] bg-surface border border-line rounded-xl" />
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className="h-[290px] bg-surface border border-line rounded-xl" />
          <div className="h-[290px] bg-surface border border-line rounded-xl" />
        </div>
      </div>
    );
  }

  // Empty State for first-time user or empty meter
  if (!meter || readings.length === 0) {
    return (
      <div className="bg-surface border border-line rounded-xl p-8 sm:p-12 text-center max-w-2xl mx-auto mt-6">
        <div className="w-12 h-12 rounded-xl bg-accent-soft text-accent flex items-center justify-center mx-auto mb-5">
          <Activity className="w-6 h-6" />
        </div>
        <h2 className="text-xl font-semibold text-ink tracking-tight mb-2">
          {meter ? `No readings recorded for ${meter.name}` : 'Connect your first electricity meter'}
        </h2>
        <p className="text-sm text-muted leading-relaxed mb-7 max-w-lg mx-auto">
          Start with real data by scanning a meter photo or utility bill, uploading a smart-meter CSV export, or logging a cumulative dial reading — or explore with 30 days of realistic sample telemetry.
        </p>

        <div className="flex flex-wrap items-center justify-center gap-3">
          {meter && (
            <button
              type="button"
              onClick={onOpenScanModal}
              className="inline-flex items-center gap-2 px-4 py-2.5 bg-accent text-white text-sm font-medium rounded-lg hover:bg-accent-hover transition-colors cursor-pointer"
            >
              <Camera className="w-4 h-4" />
              Scan Meter or Bill
            </button>
          )}

          <button
            type="button"
            onClick={onOpenCsvModal}
            className={`inline-flex items-center gap-2 px-4 py-2.5 text-sm font-medium rounded-lg transition-colors cursor-pointer ${
              meter
                ? 'bg-surface border border-line text-ink hover:bg-slate-50'
                : 'bg-accent text-white hover:bg-accent-hover'
            }`}
          >
            <Upload className="w-4 h-4" />
            Import CSV
          </button>

          {meter && (
            <button
              type="button"
              onClick={onOpenManualModal}
              className="inline-flex items-center gap-2 px-4 py-2.5 bg-surface border border-line text-ink text-sm font-medium rounded-lg hover:bg-slate-50 transition-colors cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              Log Dial / Reading
            </button>
          )}
        </div>

        <div className="mt-6 pt-5 border-t border-line">
          <button
            type="button"
            onClick={() => onSeedData(30)}
            disabled={seeding}
            className="inline-flex items-center gap-2 text-xs font-medium text-muted hover:text-accent transition-colors disabled:opacity-60 cursor-pointer"
          >
            <Database className="w-3.5 h-3.5" />
            {seeding ? 'Generating 30-day sample dataset...' : 'Or load 30-day sample telemetry to explore'}
          </button>
        </div>
      </div>
    );
  }

  const zThreshold = meter.zThreshold ?? 2.5;
  const anomalyCountInView = filteredReadings.filter((r) => r.anomalyFlag).length;

  return (
    <div className="space-y-6">
      {/* Live Global Weather & Grid Telemetry Strip */}
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 bg-surface border border-line rounded-xl text-xs">
        <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5 text-muted">
          {liveWeather ? (
            <span className="inline-flex items-center gap-1.5 text-ink">
              <CloudSun className="w-3.5 h-3.5 text-accent shrink-0" />
              <span className="font-medium">{liveWeather.locationLabel.split(',')[0]}</span>
              <span className="font-mono tabular-nums">
                {liveWeather.current.temperatureC.toFixed(1)}°C · {liveWeather.current.humidityPct}% RH
              </span>
            </span>
          ) : (
            <span className="inline-flex items-center gap-1.5">
              <CloudSun className="w-3.5 h-3.5 text-slate-400 shrink-0" />
              Live weather not synced
            </span>
          )}
          {liveGrid && (
            <span className="inline-flex items-center gap-1.5 text-ink">
              <Globe2 className="w-3.5 h-3.5 text-accent shrink-0" />
              <span className="font-medium">{liveGrid.region.toUpperCase()} Grid</span>
              <span className="font-mono tabular-nums">
                {liveGrid.carbonIntensityGPerKwh ?? '—'} gCO₂/kWh · {liveGrid.renewableSharePct ?? '—'}% renewable
              </span>
            </span>
          )}
        </div>
        <button
          type="button"
          onClick={onOpenRealtimeModal}
          className="inline-flex items-center gap-1.5 text-xs font-medium text-accent hover:text-accent-hover cursor-pointer whitespace-nowrap"
        >
          <Globe2 className="w-3.5 h-3.5" />
          {liveWeather || liveGrid ? 'Manage Live Feeds' : 'Sync Live Weather & Grid'}
        </button>
      </div>

      {/* KPI Row */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="bg-surface border border-line rounded-xl p-5">
          <div className="text-xs font-medium text-muted mb-2">Current Load</div>
          <div className="flex items-baseline gap-2">
            <span className="text-2xl font-semibold text-ink font-mono tabular-nums">
              {kpis.currentLoad.toFixed(2)}
            </span>
            <span className="text-xs text-muted font-mono">kWh/h</span>
          </div>
          <div className="text-xs text-muted mt-2 font-mono">
            Latest {kpis.lastTimestamp ? formatFullTime(kpis.lastTimestamp) : '—'}
          </div>
        </div>

        <div className="bg-surface border border-line rounded-xl p-5">
          <div className="text-xs font-medium text-muted mb-2">Predicted Next 24h</div>
          <div className="flex items-baseline gap-2">
            <span className="text-2xl font-semibold text-ink font-mono tabular-nums">
              {kpis.predictedNext24h.toFixed(1)}
            </span>
            <span className="text-xs text-muted font-mono">kWh</span>
          </div>
          <div className="text-xs text-muted mt-2 tabular-nums">
            Est. {formatCurrency(kpis.predictedNext24hCost, meter.currency)}
            {liveWeather ? ' · live forecast' : ' · ToD adjusted'}
          </div>
        </div>

        <div className="bg-surface border border-line rounded-xl p-5">
          <div className="flex items-center justify-between mb-2">
            <span className="text-xs font-medium text-muted">Active Anomalies</span>
            <button
              type="button"
              onClick={onOpenInbox}
              className="text-xs font-medium text-accent hover:text-accent-hover cursor-pointer"
            >
              View inbox
            </button>
          </div>
          <div className="flex items-baseline gap-2">
            <span
              className={`text-2xl font-semibold font-mono tabular-nums ${
                kpis.highSeverityCount > 0 ? 'text-rose-700' : 'text-ink'
              }`}
            >
              {kpis.activeAnomalies}
            </span>
            <span className="text-xs text-muted">
              {kpis.highSeverityCount} high severity
            </span>
          </div>
          <div className="text-xs text-muted mt-2 tabular-nums">
            {anomalyCountInView} flagged in selected window · |z| ≥ {zThreshold.toFixed(1)}
          </div>
        </div>

        <div className="bg-surface border border-line rounded-xl p-5">
          <div className="text-xs font-medium text-muted mb-2">Estimated Excess Cost</div>
          <div className="flex items-baseline gap-2">
            <span className="text-2xl font-semibold text-ink font-mono tabular-nums">
              {formatCurrency(kpis.excessCost, meter.currency)}
            </span>
          </div>
          <div className="text-xs text-muted mt-2 font-mono tabular-nums">
            +{kpis.excessKwh.toFixed(2)} kWh above baseline
          </div>
        </div>
      </div>

      {/* Primary Time-Series Chart */}
      <section className="bg-surface border border-line rounded-xl p-5 sm:p-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-5">
          <div>
            <h2 className="text-base font-semibold text-ink tracking-tight">
              Actual vs. Expected Load & Anomaly Markers
            </h2>
            <p className="text-xs text-muted mt-1">
              {filteredReadings.length} hourly observations · Click any crimson or amber anomaly point to investigate
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={onOpenManualModal}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-surface border border-line text-xs font-medium text-ink rounded-lg hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              Log Reading
            </button>
            <button
              type="button"
              onClick={onRunAiDetective}
              disabled={analyzingAi || anomalyCountInView === 0}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 bg-accent text-white text-xs font-medium rounded-lg hover:bg-accent-hover transition-colors disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Sparkles className="w-3.5 h-3.5" />
              {analyzingAi ? 'Analyzing...' : 'Detect & Explain Anomalies'}
            </button>
          </div>
        </div>

        {/* Inline Legend */}
        <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5 text-xs text-muted mb-4">
          <span className="inline-flex items-center gap-1.5">
            <span className="w-4 h-0.5 bg-slate-900 rounded" /> Actual kWh
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-4 h-0.5 border-t-2 border-dashed border-teal-700" /> Predicted Regression
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-full bg-rose-600" /> High Anomaly
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-full bg-amber-500" /> Medium / Low Anomaly
          </span>
        </div>

        <div className="h-[340px] w-full">
          <ResponsiveContainer width="100%" height="100%">
            <ComposedChart data={chartData} margin={{ top: 10, right: 16, left: 0, bottom: 4 }}>
              <CartesianGrid stroke="#E2E8F0" strokeDasharray="3 3" vertical={false} />
              <XAxis
                dataKey="label"
                tick={{ fill: '#64748B', fontSize: 11, fontFamily: 'IBM Plex Mono' }}
                tickLine={false}
                axisLine={{ stroke: '#E2E8F0' }}
                minTickGap={34}
              />
              <YAxis
                tick={{ fill: '#64748B', fontSize: 11, fontFamily: 'IBM Plex Mono' }}
                tickLine={false}
                axisLine={false}
                unit=" kWh"
                width={62}
              />
              <Tooltip content={<TelemetryTooltip currency={meter.currency} />} />
              <Area
                type="monotone"
                dataKey="bandHigh"
                stroke="none"
                fill="#0F766E"
                fillOpacity={0.07}
                isAnimationActive={false}
              />
              <Line
                type="monotone"
                dataKey="predictedKwh"
                stroke="#0F766E"
                strokeWidth={1.75}
                strokeDasharray="5 4"
                dot={false}
                isAnimationActive={false}
              />
              <Line
                type="monotone"
                dataKey="kwh"
                stroke="#0F172A"
                strokeWidth={1.8}
                dot={false}
                activeDot={{ r: 4, fill: '#0F172A', stroke: '#FFFFFF', strokeWidth: 2 }}
                isAnimationActive={false}
              />
              <Scatter
                dataKey="anomalyKwh"
                isAnimationActive={false}
                onClick={(entry) => {
                  const id = (entry as { id?: string })?.id;
                  if (id) {
                    const found = readingLookup.get(id);
                    if (found) onInspectReading(found);
                  }
                }}
                cursor="pointer"
              >
                {chartData.map((entry) => (
                  <Cell
                    key={entry.id}
                    fill={entry.anomalySeverity === 'high' ? '#DC2626' : '#D97706'}
                    stroke="#FFFFFF"
                    strokeWidth={1.5}
                    r={entry.anomalyFlag ? (entry.anomalySeverity === 'high' ? 6 : 4.5) : 0}
                  />
                ))}
              </Scatter>
            </ComposedChart>
          </ResponsiveContainer>
        </div>
      </section>

      {/* Secondary Charts Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* Residual Scatter Plot */}
        <section className="bg-surface border border-line rounded-xl p-5">
          <div className="mb-4">
            <h3 className="text-sm font-semibold text-ink">Residual Distribution (Actual − Predicted)</h3>
            <p className="text-xs text-muted mt-0.5">
              Outliers deviating beyond robust MAD / IQR fences highlight unmodeled loads
            </p>
          </div>
          <div className="h-[250px] w-full">
            <ResponsiveContainer width="100%" height="100%">
              <ScatterChart margin={{ top: 8, right: 12, left: 0, bottom: 8 }}>
                <CartesianGrid stroke="#E2E8F0" strokeDasharray="3 3" />
                <XAxis
                  type="number"
                  dataKey="predicted"
                  name="Predicted"
                  unit=" kWh"
                  tick={{ fill: '#64748B', fontSize: 11, fontFamily: 'IBM Plex Mono' }}
                  axisLine={{ stroke: '#E2E8F0' }}
                  tickLine={false}
                />
                <YAxis
                  type="number"
                  dataKey="residual"
                  name="Residual"
                  unit=" kWh"
                  tick={{ fill: '#64748B', fontSize: 11, fontFamily: 'IBM Plex Mono' }}
                  axisLine={false}
                  tickLine={false}
                  width={56}
                />
                <ReferenceLine y={0} stroke="#94A3B8" strokeWidth={1} />
                <Tooltip
                  cursor={{ strokeDasharray: '3 3' }}
                  content={({ active, payload }) => {
                    if (!active || !payload?.length) return null;
                    const p = payload[0].payload as {
                      time: string;
                      predicted: number;
                      residual: number;
                      zScore: number;
                    };
                    return (
                      <div className="bg-surface border border-line rounded-lg shadow-md px-3 py-2 text-xs font-mono tabular-nums">
                        <div className="font-semibold text-ink mb-1">{p.time}</div>
                        <div className="text-muted">Predicted: {p.predicted.toFixed(2)} kWh</div>
                        <div className="text-ink">
                          Residual: {p.residual >= 0 ? '+' : ''}
                          {p.residual.toFixed(2)} kWh (z={p.zScore.toFixed(2)})
                        </div>
                      </div>
                    );
                  }}
                />
                <Scatter data={residualScatter} isAnimationActive={false}>
                  {residualScatter.map((pt, i) => (
                    <Cell
                      key={i}
                      fill={
                        pt.anomalyFlag
                          ? pt.severity === 'high'
                            ? '#DC2626'
                            : '#D97706'
                          : '#0F766E'
                      }
                      fillOpacity={pt.anomalyFlag ? 0.92 : 0.45}
                    />
                  ))}
                </Scatter>
              </ScatterChart>
            </ResponsiveContainer>
          </div>
        </section>

        {/* Hourly Load Profile */}
        <section className="bg-surface border border-line rounded-xl p-5">
          <div className="flex items-start justify-between gap-2 mb-4">
            <div>
              <h3 className="text-sm font-semibold text-ink">Hourly Load Profile</h3>
              <p className="text-xs text-muted mt-0.5">
                Average kWh per hour comparing weekday vs. weekend cycles
              </p>
            </div>
            <div className="flex items-center gap-3 text-[11px] text-muted shrink-0">
              <span className="inline-flex items-center gap-1">
                <span className="w-2.5 h-2.5 rounded-sm bg-slate-800" /> Weekday
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="w-2.5 h-2.5 rounded-sm bg-teal-600" /> Weekend
              </span>
            </div>
          </div>
          <div className="h-[250px] w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={hourlyProfile} margin={{ top: 8, right: 8, left: 0, bottom: 8 }}>
                <CartesianGrid stroke="#E2E8F0" strokeDasharray="3 3" vertical={false} />
                <XAxis
                  dataKey="hour"
                  tick={{ fill: '#64748B', fontSize: 10, fontFamily: 'IBM Plex Mono' }}
                  tickLine={false}
                  axisLine={{ stroke: '#E2E8F0' }}
                  interval={2}
                />
                <YAxis
                  tick={{ fill: '#64748B', fontSize: 11, fontFamily: 'IBM Plex Mono' }}
                  tickLine={false}
                  axisLine={false}
                  width={42}
                />
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#FFFFFF',
                    borderColor: '#E2E8F0',
                    borderRadius: '8px',
                    fontSize: '12px',
                    fontFamily: 'IBM Plex Mono',
                  }}
                />
                <Bar dataKey="weekday" name="Weekday kWh" fill="#1E293B" radius={[2, 2, 0, 0]} isAnimationActive={false} />
                <Bar dataKey="weekend" name="Weekend kWh" fill="#0D9488" radius={[2, 2, 0, 0]} isAnimationActive={false} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </section>
      </div>

      {/* Regression Model Accuracy & Learned Feature Weights */}
      {model && (
        <section className="bg-surface border border-line rounded-xl p-5 sm:p-6">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-4 mb-5 border-b border-line">
            <div>
              <h3 className="text-base font-semibold text-ink">Regression Model Performance</h3>
              <p className="text-xs text-muted mt-0.5">
                Two-pass robust Ridge regression trained on {model.sampleCount} readings · Last updated{' '}
                {formatFullTime(model.trainedAt)}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-4 text-xs font-mono tabular-nums text-muted">
              <span>Intercept {model.intercept.toFixed(3)}</span>
              <span>MAD {model.mad.toFixed(3)}</span>
              <span>IQR {model.iqr.toFixed(3)}</span>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            <div className="lg:col-span-4 grid grid-cols-3 lg:grid-cols-1 gap-3">
              <div className="p-3.5 rounded-lg bg-slate-50">
                <div className="text-[11px] font-medium text-muted">RMSE</div>
                <div className="text-xl font-semibold text-ink font-mono tabular-nums mt-0.5">
                  {model.rmse.toFixed(3)} <span className="text-xs font-normal text-muted">kWh</span>
                </div>
              </div>
              <div className="p-3.5 rounded-lg bg-slate-50">
                <div className="text-[11px] font-medium text-muted">MAE</div>
                <div className="text-xl font-semibold text-ink font-mono tabular-nums mt-0.5">
                  {model.mae.toFixed(3)} <span className="text-xs font-normal text-muted">kWh</span>
                </div>
              </div>
              <div className="p-3.5 rounded-lg bg-slate-50">
                <div className="text-[11px] font-medium text-muted">R² Score</div>
                <div className="text-xl font-semibold text-accent font-mono tabular-nums mt-0.5">
                  {model.r2.toFixed(3)}
                </div>
              </div>
            </div>

            <div className="lg:col-span-8 space-y-2.5">
              <div className="text-xs font-medium text-muted mb-2">Learned Feature Weights</div>
              {weightEntries.map((item) => (
                <div key={item.key} className="grid grid-cols-12 items-center gap-3 text-xs">
                  <span className="col-span-5 sm:col-span-4 text-ink truncate">{item.label}</span>
                  <div className="col-span-5 sm:col-span-6 h-2 rounded-full bg-slate-100 overflow-hidden">
                    <div
                      className={`h-full rounded-full ${item.weight >= 0 ? 'bg-teal-600' : 'bg-slate-500'}`}
                      style={{ width: `${Math.max(3, item.pct)}%` }}
                    />
                  </div>
                  <span className="col-span-2 text-right font-mono tabular-nums text-muted">
                    {item.weight >= 0 ? '+' : ''}
                    {item.weight.toFixed(3)}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </section>
      )}

      {/* Real-World Billing & Carbon Strip */}
      <section className="bg-surface border border-line rounded-xl p-5 sm:p-6">
        <div className="grid grid-cols-1 md:grid-cols-3 gap-6 divide-y md:divide-y-0 md:divide-x divide-line">
          <div className="pt-0 md:pr-6">
            <div className="text-xs font-medium text-muted mb-1">Projected 30-Day Bill (ToD Adjusted)</div>
            <div className="text-2xl font-semibold text-ink font-mono tabular-nums">
              {formatCurrency(realWorldMetrics.projected30dCost, meter.currency)}
            </div>
            <div className="text-xs text-muted mt-1 font-mono tabular-nums">
              Window total: {formatCurrency(realWorldMetrics.totalCost, meter.currency)} ({realWorldMetrics.totalKwh.toFixed(1)} kWh)
            </div>
          </div>

          <div className="pt-4 md:pt-0 md:px-6">
            <div className="text-xs font-medium text-muted mb-1">Time-of-Day Cost Split</div>
            <div className="flex items-baseline gap-2">
              <span className="text-2xl font-semibold text-ink font-mono tabular-nums">
                {realWorldMetrics.peakPct}%
              </span>
              <span className="text-xs text-muted">in peak tariff window</span>
            </div>
            <div className="text-xs text-muted mt-1 font-mono tabular-nums">
              Peak {formatCurrency(realWorldMetrics.peakCost, meter.currency)} · Off-Peak{' '}
              {formatCurrency(realWorldMetrics.offPeakCost, meter.currency)}
            </div>
          </div>

          <div className="pt-4 md:pt-0 md:pl-6">
            <div className="text-xs font-medium text-muted mb-1">Estimated Carbon Footprint</div>
            <div className="text-2xl font-semibold text-ink font-mono tabular-nums">
              {realWorldMetrics.co2Kg.toFixed(1)} <span className="text-xs font-normal text-muted">kg CO₂e</span>
            </div>
            <div className="text-xs text-muted mt-1 font-mono tabular-nums">
              Factor: {(meter.co2KgPerKwh ?? 0.82).toFixed(2)} kg CO₂/kWh
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
