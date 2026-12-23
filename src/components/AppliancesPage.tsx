import { useMemo, useState, type FormEvent } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Plus, Trash2 } from 'lucide-react';
import {
  computeApplianceDailyKwh,
  formatCurrency,
  type Appliance,
  type ApplianceCategory,
  type Meter,
  type Reading,
} from '../types/energy';

interface AppliancesPageProps {
  meter: Meter | null;
  readings: Reading[];
  appliances: Appliance[];
  onCreateAppliance: (input: Omit<Appliance, 'id' | 'createdAt' | 'updatedAt'>) => Promise<void>;
  onDeleteAppliance: (id: string) => Promise<void>;
}

const CATEGORY_LABELS: Record<ApplianceCategory, string> = {
  hvac: 'Cooling / HVAC',
  kitchen: 'Kitchen',
  lighting: 'Lighting',
  computing: 'IT & Computing',
  water: 'Water Heater / Pump',
  ev: 'EV Charging',
  other: 'Other',
};

const QUICK_PRESETS: Array<{
  name: string;
  category: ApplianceCategory;
  watts: number;
  dailyHours: number;
  isAlwaysOn: boolean;
}> = [
  { name: '1.5T Split AC (Inverter)', category: 'hvac', watts: 1450, dailyHours: 6, isAlwaysOn: false },
  { name: 'Refrigerator (300L)', category: 'kitchen', watts: 120, dailyHours: 24, isAlwaysOn: true },
  { name: 'Storage Geyser (25L)', category: 'water', watts: 2000, dailyHours: 1, isAlwaysOn: false },
  { name: 'Wi-Fi Router & Standby', category: 'computing', watts: 35, dailyHours: 24, isAlwaysOn: true },
  { name: 'EV Home Charger (3.3 kW)', category: 'ev', watts: 3300, dailyHours: 2.5, isAlwaysOn: false },
  { name: 'LED Tube / Downlights', category: 'lighting', watts: 20, dailyHours: 7, isAlwaysOn: false },
];

export function AppliancesPage({
  meter,
  readings,
  appliances,
  onCreateAppliance,
  onDeleteAppliance,
}: AppliancesPageProps) {
  const [name, setName] = useState('');
  const [category, setCategory] = useState<ApplianceCategory>('hvac');
  const [watts, setWatts] = useState('1500');
  const [quantity, setQuantity] = useState('1');
  const [dailyHours, setDailyHours] = useState('6');
  const [isAlwaysOn, setIsAlwaysOn] = useState(false);
  const [saving, setSaving] = useState(false);

  const summary = useMemo(() => {
    const estimatedDailyKwh = appliances.reduce((acc, a) => acc + computeApplianceDailyKwh(a), 0);
    const alwaysOnDailyKwh = appliances
      .filter((a) => a.isAlwaysOn)
      .reduce((acc, a) => acc + computeApplianceDailyKwh(a), 0);

    // Measure actual daily average from recent readings
    const recent = readings.slice(-24 * 7);
    const measuredDailyKwh =
      recent.length >= 6
        ? (recent.reduce((acc, r) => acc + r.kwh, 0) / recent.length) * 24
        : 0;

    const unattributedKwh = measuredDailyKwh > 0 ? measuredDailyKwh - estimatedDailyKwh : 0;

    const byCategoryMap = new Map<string, number>();
    appliances.forEach((a) => {
      const k = CATEGORY_LABELS[a.category];
      byCategoryMap.set(k, (byCategoryMap.get(k) || 0) + computeApplianceDailyKwh(a));
    });
    const byCategory = Array.from(byCategoryMap.entries())
      .map(([label, kwh]) => ({ label, kwh: Number(kwh.toFixed(2)) }))
      .sort((a, b) => b.kwh - a.kwh);

    return {
      estimatedDailyKwh,
      alwaysOnDailyKwh,
      measuredDailyKwh,
      unattributedKwh,
      byCategory,
    };
  }, [appliances, readings]);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!meter || !name.trim()) return;
    setSaving(true);
    try {
      await onCreateAppliance({
        meterId: meter.id,
        name: name.trim(),
        category,
        watts: Math.max(1, Number(watts) || 100),
        quantity: Math.max(1, Math.round(Number(quantity) || 1)),
        dailyHours: isAlwaysOn ? 24 : Math.max(0, Math.min(24, Number(dailyHours) || 0)),
        isAlwaysOn,
      });
      setName('');
    } finally {
      setSaving(false);
    }
  };

  if (!meter) {
    return (
      <div className="bg-surface border border-line rounded-xl p-10 text-center text-sm text-muted">
        Select or create a meter to manage your appliance inventory.
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-lg font-semibold text-ink tracking-tight">Appliance Load Inventory</h2>
        <p className="text-xs text-muted mt-0.5">
          Compare rated equipment usage against actual metered consumption on {meter.name} to pinpoint phantom standby loads
        </p>
      </div>

      {/* Bottom-up vs Metered Audit KPIs */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-surface border border-line rounded-xl p-5">
          <div className="text-xs font-medium text-muted mb-1.5">Rated Appliance Daily Est.</div>
          <div className="text-2xl font-semibold text-ink font-mono tabular-nums">
            {summary.estimatedDailyKwh.toFixed(1)} <span className="text-xs font-normal text-muted">kWh/day</span>
          </div>
          <div className="text-xs text-muted mt-1.5 font-mono tabular-nums">
            {formatCurrency(summary.estimatedDailyKwh * 30 * meter.tariffPerKwh, meter.currency)} / 30 days
          </div>
        </div>

        <div className="bg-surface border border-line rounded-xl p-5">
          <div className="text-xs font-medium text-muted mb-1.5">Always-On Base Load</div>
          <div className="text-2xl font-semibold text-ink font-mono tabular-nums">
            {summary.alwaysOnDailyKwh.toFixed(1)} <span className="text-xs font-normal text-muted">kWh/day</span>
          </div>
          <div className="text-xs text-muted mt-1.5 font-mono tabular-nums">
            {((summary.alwaysOnDailyKwh * 1000) / 24).toFixed(0)} W continuous
          </div>
        </div>

        <div className="bg-surface border border-line rounded-xl p-5">
          <div className="text-xs font-medium text-muted mb-1.5">Measured Meter Average</div>
          <div className="text-2xl font-semibold text-accent font-mono tabular-nums">
            {summary.measuredDailyKwh > 0 ? summary.measuredDailyKwh.toFixed(1) : '—'}{' '}
            {summary.measuredDailyKwh > 0 && <span className="text-xs font-normal text-muted">kWh/day</span>}
          </div>
          <div className="text-xs text-muted mt-1.5">7-day rolling meter telemetry</div>
        </div>

        <div className="bg-surface border border-line rounded-xl p-5">
          <div className="text-xs font-medium text-muted mb-1.5">Unattributed Gap</div>
          <div
            className={`text-2xl font-semibold font-mono tabular-nums ${
              summary.unattributedKwh > 3 ? 'text-rose-700' : 'text-ink'
            }`}
          >
            {summary.measuredDailyKwh > 0
              ? `${summary.unattributedKwh >= 0 ? '+' : ''}${summary.unattributedKwh.toFixed(1)}`
              : '—'}{' '}
            {summary.measuredDailyKwh > 0 && <span className="text-xs font-normal text-muted">kWh/day</span>}
          </div>
          <div className="text-xs text-muted mt-1.5">
            {summary.measuredDailyKwh === 0
              ? 'Log readings to compare'
              : summary.unattributedKwh > 3
              ? 'Likely phantom or unlogged load'
              : 'Close match to inventory'}
          </div>
        </div>
      </div>

      {/* Add Form & Presets */}
      <section className="bg-surface border border-line rounded-xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-semibold text-ink">Add Appliance or Circuit</h3>
          <div className="flex flex-wrap gap-1.5">
            {QUICK_PRESETS.map((p) => (
              <button
                key={p.name}
                type="button"
                onClick={() => {
                  setName(p.name);
                  setCategory(p.category);
                  setWatts(String(p.watts));
                  setDailyHours(String(p.dailyHours));
                  setIsAlwaysOn(p.isAlwaysOn);
                }}
                className="px-2.5 py-1 bg-slate-100 hover:bg-slate-200/80 text-[11px] font-medium text-ink rounded-md transition-colors cursor-pointer"
              >
                + {p.name.split(' ')[0]} {p.name.split(' ')[1]}
              </button>
            ))}
          </div>
        </div>

        <form onSubmit={handleSubmit} className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-end">
          <div className="sm:col-span-4">
            <label className="block text-xs font-medium text-ink mb-1">Device Name</label>
            <input
              type="text"
              required
              maxLength={100}
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Living Room AC"
              className="w-full px-3 py-2 bg-surface border border-line rounded-lg text-sm text-ink"
            />
          </div>
          <div className="sm:col-span-2">
            <label className="block text-xs font-medium text-ink mb-1">Category</label>
            <select
              value={category}
              onChange={(e) => setCategory(e.target.value as ApplianceCategory)}
              className="w-full px-2.5 py-2 bg-surface border border-line rounded-lg text-sm text-ink"
            >
              {(Object.keys(CATEGORY_LABELS) as ApplianceCategory[]).map((k) => (
                <option key={k} value={k}>
                  {CATEGORY_LABELS[k]}
                </option>
              ))}
            </select>
          </div>
          <div className="sm:col-span-2">
            <label className="block text-xs font-medium text-ink mb-1">Watts</label>
            <input
              type="number"
              min="1"
              max="100000"
              required
              value={watts}
              onChange={(e) => setWatts(e.target.value)}
              className="w-full px-3 py-2 bg-surface border border-line rounded-lg text-sm font-mono text-ink"
            />
          </div>
          <div className="sm:col-span-1">
            <label className="block text-xs font-medium text-ink mb-1">Qty</label>
            <input
              type="number"
              min="1"
              max="500"
              required
              value={quantity}
              onChange={(e) => setQuantity(e.target.value)}
              className="w-full px-2.5 py-2 bg-surface border border-line rounded-lg text-sm font-mono text-ink"
            />
          </div>
          <div className="sm:col-span-1">
            <label className="block text-xs font-medium text-ink mb-1">Hrs/d</label>
            <input
              type="number"
              step="0.5"
              min="0"
              max="24"
              disabled={isAlwaysOn}
              value={isAlwaysOn ? '24' : dailyHours}
              onChange={(e) => setDailyHours(e.target.value)}
              className="w-full px-2.5 py-2 bg-surface border border-line rounded-lg text-sm font-mono text-ink disabled:bg-slate-50"
            />
          </div>
          <div className="sm:col-span-2 flex flex-col gap-1.5">
            <label className="inline-flex items-center gap-1.5 text-[11px] text-muted cursor-pointer">
              <input
                type="checkbox"
                checked={isAlwaysOn}
                onChange={(e) => setIsAlwaysOn(e.target.checked)}
                className="accent-teal-700"
              />
              24×7 Always On
            </label>
            <button
              type="submit"
              disabled={saving}
              className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 bg-accent text-white text-xs font-medium rounded-lg hover:bg-accent-hover disabled:opacity-50 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              Add Load
            </button>
          </div>
        </form>
      </section>

      {/* Inventory Table & Category Chart */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        <div className="lg:col-span-7 bg-surface border border-line rounded-xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-line bg-slate-50/70 text-[11px] font-semibold text-muted">
                  <th className="py-3 px-4">Appliance</th>
                  <th className="py-3 px-4 text-right">Power</th>
                  <th className="py-3 px-4 text-right">Runtime</th>
                  <th className="py-3 px-4 text-right">Daily kWh</th>
                  <th className="py-3 px-4 text-right">Est. Monthly</th>
                  <th className="py-3 px-4 text-right">Remove</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {appliances.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-10 text-center text-muted">
                      No appliances added yet. Add devices above or tap a quick preset.
                    </td>
                  </tr>
                ) : (
                  appliances.map((a) => {
                    const daily = computeApplianceDailyKwh(a);
                    return (
                      <tr key={a.id} className="hover:bg-slate-50/70">
                        <td className="py-3 px-4">
                          <div className="font-medium text-ink">{a.name}</div>
                          <div className="text-[11px] text-muted">
                            {CATEGORY_LABELS[a.category]} · {a.quantity}× unit
                          </div>
                        </td>
                        <td className="py-3 px-4 text-right font-mono tabular-nums text-ink">
                          {a.watts} W
                        </td>
                        <td className="py-3 px-4 text-right font-mono tabular-nums text-muted">
                          {a.isAlwaysOn ? '24h (always)' : `${a.dailyHours}h/d`}
                        </td>
                        <td className="py-3 px-4 text-right font-mono tabular-nums font-medium text-ink">
                          {daily.toFixed(2)}
                        </td>
                        <td className="py-3 px-4 text-right font-mono tabular-nums text-ink">
                          {formatCurrency(daily * 30 * meter.tariffPerKwh, meter.currency)}
                        </td>
                        <td className="py-3 px-4 text-right">
                          <button
                            type="button"
                            aria-label={`Remove ${a.name}`}
                            onClick={() => void onDeleteAppliance(a.id)}
                            className="p-1.5 text-muted hover:text-rose-700 rounded hover:bg-rose-50 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>

        <div className="lg:col-span-5 bg-surface border border-line rounded-xl p-5">
          <h3 className="text-sm font-semibold text-ink mb-1">Daily Load by Category</h3>
          <p className="text-xs text-muted mb-4">Rated kWh/day breakdown across registered devices</p>
          {summary.byCategory.length === 0 ? (
            <div className="h-[220px] flex items-center justify-center text-xs text-muted">
              Add appliances to visualize load share.
            </div>
          ) : (
            <div className="h-[240px]">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={summary.byCategory} layout="vertical" margin={{ top: 4, right: 20, left: 10, bottom: 4 }}>
                  <CartesianGrid stroke="#E2E8F0" strokeDasharray="3 3" horizontal={false} />
                  <XAxis
                    type="number"
                    tick={{ fill: '#64748B', fontSize: 11, fontFamily: 'IBM Plex Mono' }}
                    axisLine={{ stroke: '#E2E8F0' }}
                    tickLine={false}
                    unit=" kWh"
                  />
                  <YAxis
                    type="category"
                    dataKey="label"
                    width={110}
                    tick={{ fill: '#0F172A', fontSize: 11 }}
                    axisLine={false}
                    tickLine={false}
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
                  <Bar dataKey="kwh" radius={[0, 4, 4, 0]} isAnimationActive={false}>
                    {summary.byCategory.map((_, i) => (
                      <Cell key={i} fill={i === 0 ? '#0F766E' : '#334155'} />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
