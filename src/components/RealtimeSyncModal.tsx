import { useEffect, useMemo, useState } from 'react';
import {
  Area,
  AreaChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  Check,
  CloudSun,
  Globe2,
  Loader2,
  RefreshCw,
  X,
  Zap,
} from 'lucide-react';
import type {
  Meter,
  RealtimeGridData,
  RealtimeWeatherData,
} from '../types/energy';

interface RealtimeSyncModalProps {
  open: boolean;
  meter: Meter | null;
  readingsCount: number;
  liveWeather: RealtimeWeatherData | null;
  liveGrid: RealtimeGridData | null;
  autoRefresh: boolean;
  onToggleAutoRefresh: (enabled: boolean) => void;
  onFetchWeather: (city: string) => Promise<RealtimeWeatherData>;
  onEnrichWithWeather: (city: string) => Promise<number>;
  onFetchGrid: (region: string) => Promise<RealtimeGridData>;
  onApplyCarbonFactor: (co2KgPerKwh: number) => Promise<void>;
  onClose: () => void;
}

const GRID_OPTIONS = [
  { code: 'uk', label: 'United Kingdom (National Grid ESO)' },
  { code: 'de', label: 'Germany (DE)' },
  { code: 'fr', label: 'France (FR)' },
  { code: 'es', label: 'Spain (ES)' },
  { code: 'it', label: 'Italy (IT)' },
  { code: 'nl', label: 'Netherlands (NL)' },
  { code: 'ch', label: 'Switzerland (CH)' },
  { code: 'at', label: 'Austria (AT)' },
  { code: 'be', label: 'Belgium (BE)' },
  { code: 'se', label: 'Sweden (SE)' },
  { code: 'no', label: 'Norway (NO)' },
  { code: 'dk', label: 'Denmark (DK)' },
  { code: 'fi', label: 'Finland (FI)' },
  { code: 'pt', label: 'Portugal (PT)' },
  { code: 'pl', label: 'Poland (PL)' },
  { code: 'cz', label: 'Czechia (CZ)' },
  { code: 'eu', label: 'European Union (Aggregate)' },
];

export function RealtimeSyncModal({
  open,
  meter,
  readingsCount,
  liveWeather,
  liveGrid,
  autoRefresh,
  onToggleAutoRefresh,
  onFetchWeather,
  onEnrichWithWeather,
  onFetchGrid,
  onApplyCarbonFactor,
  onClose,
}: RealtimeSyncModalProps) {
  const [tab, setTab] = useState<'weather' | 'grid'>('weather');
  const [cityInput, setCityInput] = useState('');
  const [regionCode, setRegionCode] = useState('uk');
  const [loadingWeather, setLoadingWeather] = useState(false);
  const [enriching, setEnriching] = useState(false);
  const [loadingGrid, setLoadingGrid] = useState(false);
  const [applyingCo2, setApplyingCo2] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  useEffect(() => {
    if (!open) return;
    setError('');
    setMessage('');
    const defaultCity = (meter?.location || '').split('·')[0].trim();
    if (!cityInput && defaultCity) {
      setCityInput(defaultCity);
    }
    if (liveGrid?.region) {
      setRegionCode(liveGrid.region);
    }
  }, [open, meter?.location]);

  const forecastSeries = useMemo(() => {
    if (!liveWeather) return [];
    const nowMs = Date.now();
    return liveWeather.hourly
      .filter((h) => Date.parse(h.time) >= nowMs)
      .slice(0, 24)
      .map((h) => ({
        time: new Date(h.time).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false }),
        temp: h.temperatureC,
      }));
  }, [liveWeather]);

  if (!open) return null;

  const handleFetchWeather = async () => {
    const query = cityInput.trim();
    if (!query) {
      setError('Enter a city name (for example: London, Tokyo, New York, Bengaluru).');
      return;
    }
    setError('');
    setMessage('');
    setLoadingWeather(true);
    try {
      const data = await onFetchWeather(query);
      setMessage(`Connected live weather for ${data.locationLabel}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to fetch live weather.');
    } finally {
      setLoadingWeather(false);
    }
  };

  const handleEnrich = async () => {
    const query = cityInput.trim() || (meter?.location || '').split('·')[0].trim();
    if (!query) {
      setError('Enter a city name first to pull observed historical hourly temperatures.');
      return;
    }
    setError('');
    setMessage('');
    setEnriching(true);
    try {
      const matched = await onEnrichWithWeather(query);
      setMessage(`Updated ${matched} reading(s) with real observed temperatures and retrained your regression model.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to enrich historical readings.');
    } finally {
      setEnriching(false);
    }
  };

  const handleFetchGrid = async () => {
    setError('');
    setMessage('');
    setLoadingGrid(true);
    try {
      const data = await onFetchGrid(regionCode);
      setMessage(`Synced live grid mix for ${data.regionLabel}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to fetch live grid telemetry.');
    } finally {
      setLoadingGrid(false);
    }
  };

  const handleApplyCo2 = async () => {
    if (!liveGrid || liveGrid.co2KgPerKwh === null || !meter) return;
    setError('');
    setMessage('');
    setApplyingCo2(true);
    try {
      await onApplyCarbonFactor(liveGrid.co2KgPerKwh);
      setMessage(`Applied ${liveGrid.co2KgPerKwh.toFixed(3)} kg CO₂/kWh to ${meter.name}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update carbon factor.');
    } finally {
      setApplyingCo2(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/35 p-4">
      <div className="w-full max-w-2xl bg-surface border border-line rounded-xl shadow-2xl overflow-hidden flex flex-col max-h-[90vh]">
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-line">
          <div className="flex items-center gap-2.5">
            <Globe2 className="w-5 h-5 text-accent" />
            <div>
              <h3 className="text-base font-semibold text-ink">Real-Time Global Data Sync</h3>
              <p className="text-xs text-muted">
                Pull live ambient weather worldwide and real-time grid carbon intensity feeds
              </p>
            </div>
          </div>
          <button
            type="button"
            aria-label="Close live data modal"
            onClick={onClose}
            className="p-1.5 text-muted hover:text-ink rounded-lg hover:bg-slate-100 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Mode Switcher & Auto-Refresh */}
        <div className="px-6 pt-4 pb-3 border-b border-line flex flex-wrap items-center justify-between gap-3 bg-slate-50/50">
          <div className="inline-flex p-1 bg-slate-100 rounded-lg">
            <button
              type="button"
              onClick={() => {
                setTab('weather');
                setError('');
                setMessage('');
              }}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                tab === 'weather' ? 'bg-surface text-ink shadow-xs' : 'text-muted hover:text-ink'
              }`}
            >
              <CloudSun className="w-3.5 h-3.5" />
              Live Weather (Global)
            </button>
            <button
              type="button"
              onClick={() => {
                setTab('grid');
                setError('');
                setMessage('');
              }}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                tab === 'grid' ? 'bg-surface text-ink shadow-xs' : 'text-muted hover:text-ink'
              }`}
            >
              <Zap className="w-3.5 h-3.5" />
              Live Grid Mix & CO₂
            </button>
          </div>

          <label className="inline-flex items-center gap-2 text-xs text-ink cursor-pointer select-none">
            <input
              type="checkbox"
              checked={autoRefresh}
              onChange={(e) => onToggleAutoRefresh(e.target.checked)}
              className="rounded border-slate-300 accent-teal-700"
            />
            Auto-refresh every 5 min
          </label>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-6 py-5 space-y-5">
          {error && (
            <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-800">
              {error}
            </div>
          )}
          {message && (
            <div className="p-3 rounded-lg bg-teal-50 border border-teal-200 text-xs text-teal-900 flex items-center gap-2">
              <Check className="w-4 h-4 shrink-0" />
              <span>{message}</span>
            </div>
          )}

          {tab === 'weather' ? (
            <>
              <div className="flex flex-col sm:flex-row gap-2.5">
                <input
                  type="text"
                  value={cityInput}
                  onChange={(e) => setCityInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') void handleFetchWeather();
                  }}
                  placeholder="Enter any city worldwide (e.g. London, New York, Bengaluru, Tokyo)"
                  className="flex-1 px-3.5 py-2 bg-surface border border-line rounded-lg text-sm text-ink placeholder:text-slate-400"
                />
                <button
                  type="button"
                  onClick={() => void handleFetchWeather()}
                  disabled={loadingWeather}
                  className="inline-flex items-center justify-center gap-1.5 px-4 py-2 bg-accent text-white text-xs font-medium rounded-lg hover:bg-accent-hover disabled:opacity-50 whitespace-nowrap cursor-pointer"
                >
                  {loadingWeather ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />}
                  {loadingWeather ? 'Fetching...' : 'Fetch Live Weather'}
                </button>
              </div>

              {liveWeather ? (
                <div className="space-y-4">
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <div>
                      <div className="text-sm font-semibold text-ink">{liveWeather.locationLabel}</div>
                      <div className="text-[11px] text-muted font-mono">
                        {liveWeather.latitude}°, {liveWeather.longitude}° · {liveWeather.timezone} · {liveWeather.source}
                      </div>
                    </div>
                    <span className="text-[11px] text-muted font-mono">
                      Updated {new Date(liveWeather.fetchedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                    </span>
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                    <div className="p-3.5 bg-slate-50 rounded-lg border border-line/70">
                      <div className="text-[11px] text-muted">Live Temp</div>
                      <div className="text-xl font-semibold font-mono tabular-nums text-ink mt-0.5">
                        {liveWeather.current.temperatureC.toFixed(1)}°C
                      </div>
                    </div>
                    <div className="p-3.5 bg-slate-50 rounded-lg border border-line/70">
                      <div className="text-[11px] text-muted">Feels Like</div>
                      <div className="text-xl font-semibold font-mono tabular-nums text-ink mt-0.5">
                        {liveWeather.current.apparentTempC.toFixed(1)}°C
                      </div>
                    </div>
                    <div className="p-3.5 bg-slate-50 rounded-lg border border-line/70">
                      <div className="text-[11px] text-muted">Humidity</div>
                      <div className="text-xl font-semibold font-mono tabular-nums text-ink mt-0.5">
                        {liveWeather.current.humidityPct}%
                      </div>
                    </div>
                    <div className="p-3.5 bg-slate-50 rounded-lg border border-line/70">
                      <div className="text-[11px] text-muted">Wind</div>
                      <div className="text-xl font-semibold font-mono tabular-nums text-ink mt-0.5">
                        {liveWeather.current.windSpeedKmh.toFixed(1)} <span className="text-xs font-normal text-muted">km/h</span>
                      </div>
                    </div>
                  </div>

                  {forecastSeries.length > 0 && (
                    <div className="border border-line rounded-lg p-4">
                      <div className="text-xs font-medium text-ink mb-2">
                        Next 24h Live Ambient Forecast (Used in kWh Regression Prediction)
                      </div>
                      <div className="h-[150px] w-full">
                        <ResponsiveContainer width="100%" height="100%">
                          <AreaChart data={forecastSeries} margin={{ top: 6, right: 8, left: -12, bottom: 0 }}>
                            <XAxis
                              dataKey="time"
                              tick={{ fill: '#64748B', fontSize: 10, fontFamily: 'IBM Plex Mono' }}
                              tickLine={false}
                              axisLine={{ stroke: '#E2E8F0' }}
                              interval={4}
                            />
                            <YAxis
                              tick={{ fill: '#64748B', fontSize: 10, fontFamily: 'IBM Plex Mono' }}
                              tickLine={false}
                              axisLine={false}
                              unit="°"
                              domain={['dataMin - 2', 'dataMax + 2']}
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
                            <Area
                              type="monotone"
                              dataKey="temp"
                              name="Temp °C"
                              stroke="#0F766E"
                              strokeWidth={2}
                              fill="#0F766E"
                              fillOpacity={0.12}
                              isAnimationActive={false}
                            />
                          </AreaChart>
                        </ResponsiveContainer>
                      </div>
                    </div>
                  )}

                  {meter && readingsCount > 0 && (
                    <div className="p-4 rounded-lg bg-slate-50 border border-line flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div className="text-xs text-muted max-w-md leading-relaxed">
                        Replace estimated temperatures across your <strong className="text-ink">{readingsCount} stored readings</strong> with actual historical hourly observations from Open-Meteo and automatically retrain your anomaly model.
                      </div>
                      <button
                        type="button"
                        onClick={() => void handleEnrich()}
                        disabled={enriching}
                        className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 bg-slate-900 text-white text-xs font-medium rounded-lg hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        {enriching ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <CloudSun className="w-3.5 h-3.5" />}
                        {enriching ? 'Enriching...' : 'Sync Temps & Retrain'}
                      </button>
                    </div>
                  )}
                </div>
              ) : (
                <div className="py-8 text-center text-xs text-muted border border-dashed border-line rounded-lg">
                  Enter your meter&apos;s city above to load real-time ambient weather and a 24-hour temperature forecast via Open-Meteo (zero API key required, works worldwide).
                </div>
              )}
            </>
          ) : (
            <>
              <div className="flex flex-col sm:flex-row gap-2.5">
                <select
                  aria-label="Select live electricity grid region"
                  value={regionCode}
                  onChange={(e) => setRegionCode(e.target.value)}
                  className="flex-1 px-3.5 py-2 bg-surface border border-line rounded-lg text-sm text-ink"
                >
                  {GRID_OPTIONS.map((opt) => (
                    <option key={opt.code} value={opt.code}>
                      {opt.label}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={() => void handleFetchGrid()}
                  disabled={loadingGrid}
                  className="inline-flex items-center justify-center gap-1.5 px-4 py-2 bg-accent text-white text-xs font-medium rounded-lg hover:bg-accent-hover disabled:opacity-50 whitespace-nowrap cursor-pointer"
                >
                  {loadingGrid ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />}
                  {loadingGrid ? 'Loading...' : 'Fetch Live Grid'}
                </button>
              </div>

              {liveGrid ? (
                <div className="space-y-4">
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <div>
                      <div className="text-sm font-semibold text-ink">{liveGrid.regionLabel}</div>
                      <div className="text-[11px] text-muted font-mono">
                        Source: {liveGrid.source} · Observation {new Date(liveGrid.timestamp).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false })}
                      </div>
                    </div>
                    {liveGrid.cached && (
                      <span className="text-[11px] text-muted font-mono">Cached (&lt;10m)</span>
                    )}
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div className="p-3.5 bg-slate-50 rounded-lg border border-line/70">
                      <div className="text-[11px] text-muted">Carbon Intensity</div>
                      <div className="text-xl font-semibold font-mono tabular-nums text-ink mt-0.5">
                        {liveGrid.carbonIntensityGPerKwh ?? '—'}{' '}
                        <span className="text-xs font-normal text-muted">gCO₂/kWh</span>
                      </div>
                      {liveGrid.intensityIndex && (
                        <div className="text-[11px] text-accent font-medium capitalize mt-0.5">
                          {liveGrid.intensityIndex} intensity
                        </div>
                      )}
                    </div>

                    <div className="p-3.5 bg-slate-50 rounded-lg border border-line/70">
                      <div className="text-[11px] text-muted">Renewable Share</div>
                      <div className="text-xl font-semibold font-mono tabular-nums text-accent mt-0.5">
                        {liveGrid.renewableSharePct !== null ? `${liveGrid.renewableSharePct.toFixed(1)}%` : '—'}
                      </div>
                      <div className="text-[11px] text-muted mt-0.5">Wind, solar, hydro & bio</div>
                    </div>

                    <div className="p-3.5 bg-slate-50 rounded-lg border border-line/70">
                      <div className="text-[11px] text-muted">
                        {liveGrid.totalPowerMw !== null ? 'Live Grid Output' : 'Meter CO₂ Factor'}
                      </div>
                      <div className="text-xl font-semibold font-mono tabular-nums text-ink mt-0.5">
                        {liveGrid.totalPowerMw !== null
                          ? `${(liveGrid.totalPowerMw / 1000).toFixed(1)} GW`
                          : liveGrid.co2KgPerKwh !== null
                          ? `${liveGrid.co2KgPerKwh.toFixed(3)} kg`
                          : '—'}
                      </div>
                      <div className="text-[11px] text-muted mt-0.5">
                        {liveGrid.totalPowerMw !== null ? 'National generation' : 'Per kWh consumed'}
                      </div>
                    </div>
                  </div>

                  {liveGrid.fuelMix.length > 0 && (
                    <div className="border border-line rounded-lg p-4 space-y-2.5">
                      <div className="text-xs font-medium text-ink">Live Generation Mix</div>
                      {liveGrid.fuelMix.map((item) => (
                        <div key={item.fuel} className="grid grid-cols-12 items-center gap-3 text-xs">
                          <span className="col-span-5 text-ink truncate">{item.fuel}</span>
                          <div className="col-span-5 h-2 rounded-full bg-slate-100 overflow-hidden">
                            <div
                              className="h-full rounded-full bg-teal-600"
                              style={{ width: `${Math.max(2, Math.min(100, item.pct))}%` }}
                            />
                          </div>
                          <span className="col-span-2 text-right font-mono tabular-nums text-muted">
                            {item.pct.toFixed(1)}%
                          </span>
                        </div>
                      ))}
                    </div>
                  )}

                  {meter && liveGrid.co2KgPerKwh !== null && (
                    <div className="p-4 rounded-lg bg-slate-50 border border-line flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div className="text-xs text-muted">
                        Apply this live emission factor (<strong className="text-ink font-mono">{liveGrid.co2KgPerKwh.toFixed(3)} kg CO₂/kWh</strong>) to <strong className="text-ink">{meter.name}</strong> for accurate real-time footprint reporting.
                      </div>
                      <button
                        type="button"
                        onClick={() => void handleApplyCo2()}
                        disabled={applyingCo2}
                        className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 bg-slate-900 text-white text-xs font-medium rounded-lg hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        {applyingCo2 ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />}
                        Apply to Meter
                      </button>
                    </div>
                  )}
                </div>
              ) : (
                <div className="py-8 text-center text-xs text-muted border border-dashed border-line rounded-lg">
                  Select a supported national grid above to stream real-time carbon intensity and renewable generation mix (UK National Grid ESO & European Energy-Charts).
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
