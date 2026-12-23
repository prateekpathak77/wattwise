import { useMemo, useState } from 'react';
import {
  Area,
  CartesianGrid,
  ComposedChart,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { RotateCcw } from 'lucide-react';
import {
  CURRENCY_SYMBOLS,
  formatCurrency,
  getRateTier,
  type Meter,
  type ModelRecord,
  type Reading,
} from '../types/energy';

interface SimulatorPageProps {
  meter: Meter | null;
  readings: Reading[];
  model: ModelRecord | null;
}

export function SimulatorPage({ meter, readings, model }: SimulatorPageProps) {
  const [tempDelta, setTempDelta] = useState(0); // -6 to +10 °C
  const [tariffOverride, setTariffOverride] = useState<number | null>(null);
  const [addedApplianceKw, setAddedApplianceKw] = useState(0); // 0 to 8 kW
  const [applianceHours, setApplianceHours] = useState(4); // 1 to 16 h/day
  const [standbyReductionPct, setStandbyReductionPct] = useState(0); // 0 to 50%

  const baseTariff = meter?.tariffPerKwh ?? 8.5;
  const activeTariff = tariffOverride ?? baseTariff;
  const currency = meter?.currency ?? 'INR';

  const simulation = useMemo(() => {
    const tempWeight = Math.max(0.08, Math.abs(model?.featureWeights?.tempDelta ?? 0.14));

    // Average hourly curve from recent readings (or realistic fallback profile)
    const hourlyBase = Array.from({ length: 24 }, (_, h) => {
      const bucket = readings.filter((r) => new Date(r.timestamp).getHours() === h);
      if (bucket.length > 0) {
        return bucket.reduce((a, b) => a + b.kwh, 0) / bucket.length;
      }
      if (h < 6) return 0.9;
      if (h < 9) return 2.1;
      if (h < 18) return 3.6;
      return 2.4;
    });

    const applianceStartHour = 18 - Math.floor(applianceHours / 2);
    const applianceEndHour = applianceStartHour + applianceHours;

    const series = hourlyBase.map((base, h) => {
      const isNight = h < 6 || h >= 22;
      const standbySavings = isNight ? base * (standbyReductionPct / 100) : 0;
      const tempImpact = tempDelta * tempWeight * (h >= 10 && h <= 20 ? 1.25 : 0.7);
      const applianceAdd = h >= applianceStartHour && h < applianceEndHour ? addedApplianceKw : 0;
      const simulated = Math.max(0.1, base + tempImpact + applianceAdd - standbySavings);

      return {
        hour: `${String(h).padStart(2, '0')}:00`,
        baseline: Number(base.toFixed(2)),
        simulated: Number(simulated.toFixed(2)),
      };
    });

    const peakMult = meter?.peakMultiplier ?? 1;
    const offPeakMult = meter?.offPeakMultiplier ?? 1;
    const multForHour = (h: number) => {
      const d = new Date();
      d.setHours(h, 0, 0, 0);
      const tier = getRateTier(d);
      if (tier === 'peak') return peakMult;
      if (tier === 'offpeak') return offPeakMult;
      return 1;
    };

    const dailyBaseKwh = series.reduce((a, b) => a + b.baseline, 0);
    const dailySimKwh = series.reduce((a, b) => a + b.simulated, 0);
    const monthlyBaseKwh = dailyBaseKwh * 30;
    const monthlySimKwh = dailySimKwh * 30;
    const monthlyBaseCost = series.reduce((a, b, h) => a + b.baseline * baseTariff * multForHour(h), 0) * 30;
    const monthlySimCost = series.reduce((a, b, h) => a + b.simulated * activeTariff * multForHour(h), 0) * 30;
    const costDelta = monthlySimCost - monthlyBaseCost;
    const kwhDeltaPct = monthlyBaseKwh > 0 ? ((monthlySimKwh - monthlyBaseKwh) / monthlyBaseKwh) * 100 : 0;

    return {
      series,
      dailyBaseKwh,
      dailySimKwh,
      monthlyBaseKwh,
      monthlySimKwh,
      monthlyBaseCost,
      monthlySimCost,
      costDelta,
      kwhDeltaPct,
      tempWeight,
    };
  }, [meter, readings, model, tempDelta, activeTariff, baseTariff, addedApplianceKw, applianceHours, standbyReductionPct]);

  const handleReset = () => {
    setTempDelta(0);
    setTariffOverride(null);
    setAddedApplianceKw(0);
    setApplianceHours(4);
    setStandbyReductionPct(0);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold text-ink tracking-tight">What-If Usage & Bill Simulator</h2>
          <p className="text-xs text-muted mt-0.5">
            Model ambient temperature shifts, tariff changes, new appliances, or overnight standby cuts using your regression baseline
          </p>
        </div>

        <button
          type="button"
          onClick={handleReset}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-surface border border-line rounded-lg text-xs font-medium text-ink hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          <RotateCcw className="w-3.5 h-3.5" />
          Reset Parameters
        </button>
      </div>

      {/* Projected KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-surface border border-line rounded-xl p-5">
          <div className="text-xs font-medium text-muted mb-1.5">Current Monthly Baseline</div>
          <div className="text-2xl font-semibold text-ink font-mono tabular-nums">
            {formatCurrency(simulation.monthlyBaseCost, currency)}
          </div>
          <div className="text-xs text-muted font-mono tabular-nums mt-1">
            {simulation.monthlyBaseKwh.toFixed(0)} kWh / 30 days
          </div>
        </div>

        <div className="bg-surface border border-line rounded-xl p-5">
          <div className="text-xs font-medium text-muted mb-1.5">Projected Monthly Bill</div>
          <div className="text-2xl font-semibold text-accent font-mono tabular-nums">
            {formatCurrency(simulation.monthlySimCost, currency)}
          </div>
          <div className="text-xs text-muted font-mono tabular-nums mt-1">
            {simulation.monthlySimKwh.toFixed(0)} kWh / 30 days
          </div>
        </div>

        <div className="bg-surface border border-line rounded-xl p-5">
          <div className="text-xs font-medium text-muted mb-1.5">Monthly Cost Delta</div>
          <div
            className={`text-2xl font-semibold font-mono tabular-nums ${
              simulation.costDelta > 0 ? 'text-rose-700' : simulation.costDelta < 0 ? 'text-accent' : 'text-ink'
            }`}
          >
            {simulation.costDelta >= 0 ? '+' : ''}
            {formatCurrency(simulation.costDelta, currency)}
          </div>
          <div className="text-xs text-muted font-mono tabular-nums mt-1">
            {simulation.kwhDeltaPct >= 0 ? '+' : ''}
            {simulation.kwhDeltaPct.toFixed(1)}% usage shift
          </div>
        </div>

        <div className="bg-surface border border-line rounded-xl p-5">
          <div className="text-xs font-medium text-muted mb-1.5">Annualized Impact</div>
          <div
            className={`text-2xl font-semibold font-mono tabular-nums ${
              simulation.costDelta > 0 ? 'text-rose-700' : simulation.costDelta < 0 ? 'text-accent' : 'text-ink'
            }`}
          >
            {simulation.costDelta >= 0 ? '+' : ''}
            {formatCurrency(simulation.costDelta * 12, currency)}
          </div>
          <div className="text-xs text-muted mt-1">12-month extrapolation</div>
        </div>
      </div>

      {/* Controls + Chart Split */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
        <div className="lg:col-span-4 bg-surface border border-line rounded-xl p-5 space-y-6">
          <div>
            <div className="flex justify-between text-xs mb-2">
              <span className="font-medium text-ink">Ambient Temperature Shift</span>
              <span className="font-mono tabular-nums text-accent font-semibold">
                {tempDelta >= 0 ? `+${tempDelta}` : tempDelta}°C
              </span>
            </div>
            <input
              type="range"
              min={-6}
              max={10}
              step={0.5}
              value={tempDelta}
              onChange={(e) => setTempDelta(Number(e.target.value))}
              className="w-full watt-slider"
            />
            <div className="flex justify-between text-[10px] text-muted font-mono mt-1">
              <span>-6°C cooler</span>
              <span>+10°C heatwave</span>
            </div>
          </div>

          <div>
            <div className="flex justify-between text-xs mb-2">
              <span className="font-medium text-ink">Tariff Rate</span>
              <span className="font-mono tabular-nums text-ink font-semibold">
                {CURRENCY_SYMBOLS[currency]}
                {activeTariff.toFixed(2)} / kWh
              </span>
            </div>
            <input
              type="range"
              min={2}
              max={Math.max(25, baseTariff * 2.5)}
              step={0.25}
              value={activeTariff}
              onChange={(e) => setTariffOverride(Number(e.target.value))}
              className="w-full watt-slider"
            />
            <div className="flex justify-between text-[10px] text-muted font-mono mt-1">
              <span>Current: {CURRENCY_SYMBOLS[currency]}{baseTariff.toFixed(2)}</span>
              <span>Peak tariff test</span>
            </div>
          </div>

          <div>
            <div className="flex justify-between text-xs mb-2">
              <span className="font-medium text-ink">Added Appliance Load</span>
              <span className="font-mono tabular-nums text-ink font-semibold">
                +{addedApplianceKw.toFixed(1)} kW
              </span>
            </div>
            <input
              type="range"
              min={0}
              max={8}
              step={0.2}
              value={addedApplianceKw}
              onChange={(e) => setAddedApplianceKw(Number(e.target.value))}
              className="w-full watt-slider"
            />
            <div className="text-[11px] text-muted mt-1">
              e.g. EV charger (3.3–7.2 kW) or split AC (1.5 kW)
            </div>
          </div>

          <div>
            <div className="flex justify-between text-xs mb-2">
              <span className="font-medium text-ink">Appliance Daily Runtime</span>
              <span className="font-mono tabular-nums text-ink font-semibold">{applianceHours} hrs/day</span>
            </div>
            <input
              type="range"
              min={1}
              max={16}
              step={1}
              value={applianceHours}
              onChange={(e) => setApplianceHours(Number(e.target.value))}
              className="w-full watt-slider"
            />
          </div>

          <div>
            <div className="flex justify-between text-xs mb-2">
              <span className="font-medium text-ink">Overnight Standby Reduction</span>
              <span className="font-mono tabular-nums text-accent font-semibold">-{standbyReductionPct}%</span>
            </div>
            <input
              type="range"
              min={0}
              max={50}
              step={2}
              value={standbyReductionPct}
              onChange={(e) => setStandbyReductionPct(Number(e.target.value))}
              className="w-full watt-slider"
            />
            <div className="text-[11px] text-muted mt-1">
              Phantom load cut between 22:00 and 06:00
            </div>
          </div>
        </div>

        <div className="lg:col-span-8 bg-surface border border-line rounded-xl p-5 sm:p-6 flex flex-col">
          <div className="mb-4">
            <h3 className="text-sm font-semibold text-ink">24-Hour Load Projection</h3>
            <p className="text-xs text-muted mt-0.5">
              Cooling coefficient derived from model: {simulation.tempWeight.toFixed(3)} kWh/°C
            </p>
          </div>
          <div className="flex items-center gap-5 text-xs text-muted mb-3">
            <span className="inline-flex items-center gap-1.5">
              <span className="w-4 h-0.5 bg-slate-400" /> Current Baseline
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-4 h-0.5 bg-teal-700" /> Simulated Scenario
            </span>
          </div>
          <div className="flex-1 min-h-[300px]">
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart data={simulation.series} margin={{ top: 10, right: 12, left: 0, bottom: 4 }}>
                <CartesianGrid stroke="#E2E8F0" strokeDasharray="3 3" vertical={false} />
                <XAxis
                  dataKey="hour"
                  tick={{ fill: '#64748B', fontSize: 11, fontFamily: 'IBM Plex Mono' }}
                  axisLine={{ stroke: '#E2E8F0' }}
                  tickLine={false}
                  interval={2}
                />
                <YAxis
                  tick={{ fill: '#64748B', fontSize: 11, fontFamily: 'IBM Plex Mono' }}
                  axisLine={false}
                  tickLine={false}
                  unit=" kWh"
                  width={60}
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
                  dataKey="simulated"
                  name="Simulated"
                  stroke="#0F766E"
                  strokeWidth={2}
                  fill="#0F766E"
                  fillOpacity={0.09}
                  isAnimationActive={false}
                />
                <Line
                  type="monotone"
                  dataKey="baseline"
                  name="Baseline"
                  stroke="#94A3B8"
                  strokeWidth={1.75}
                  strokeDasharray="4 4"
                  dot={false}
                  isAnimationActive={false}
                />
              </ComposedChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>
    </div>
  );
}
