import { useMemo, useState } from 'react';
import {
  Camera,
  Download,
  Plus,
  Search,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  computeReadingCost,
  formatCurrency,
  getRateTier,
  type Meter,
  type Reading,
} from '../types/energy';

interface ReadingsLedgerPageProps {
  meter: Meter | null;
  readings: Reading[];
  onDeleteReading: (readingId: string) => Promise<void>;
  onOpenManualModal: () => void;
  onOpenCsvModal: () => void;
  onOpenScanModal: () => void;
  onInspectReading: (reading: Reading) => void;
}

const PAGE_SIZE = 25;

function downloadCsvFile(filename: string, content: string) {
  const blob = new Blob([content], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export function ReadingsLedgerPage({
  meter,
  readings,
  onDeleteReading,
  onOpenManualModal,
  onOpenCsvModal,
  onOpenScanModal,
  onInspectReading,
}: ReadingsLedgerPageProps) {
  const [search, setSearch] = useState('');
  const [anomaliesOnly, setAnomaliesOnly] = useState(false);
  const [tierFilter, setTierFilter] = useState<'all' | 'peak' | 'standard' | 'offpeak'>('all');
  const [sortBy, setSortBy] = useState<'time_desc' | 'time_asc' | 'kwh_desc' | 'z_desc'>('time_desc');
  const [pageIdx, setPageIdx] = useState(0);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = readings.filter((r) => {
      if (anomaliesOnly && !r.anomalyFlag) return false;
      if (tierFilter !== 'all' && getRateTier(new Date(r.timestamp)) !== tierFilter) return false;
      if (q) {
        const hay = `${r.timestamp} ${r.anomalyReason} ${r.anomalySeverity}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    list.sort((a, b) => {
      if (sortBy === 'time_asc') return Date.parse(a.timestamp) - Date.parse(b.timestamp);
      if (sortBy === 'kwh_desc') return b.kwh - a.kwh;
      if (sortBy === 'z_desc') return Math.abs(b.zScore) - Math.abs(a.zScore);
      return Date.parse(b.timestamp) - Date.parse(a.timestamp);
    });
    return list;
  }, [readings, search, anomaliesOnly, tierFilter, sortBy]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const safePage = Math.min(pageIdx, totalPages - 1);
  const visible = filtered.slice(safePage * PAGE_SIZE, (safePage + 1) * PAGE_SIZE);

  const handleDownloadTemplate = () => {
    const now = new Date();
    now.setMinutes(0, 0, 0);
    const lines = ['timestamp,kwh,voltage,current,ambientTempC'];
    for (let i = 5; i >= 0; i--) {
      const t = new Date(now.getTime() - i * 3600 * 1000).toISOString();
      lines.push(`${t},${(1.8 + i * 0.15).toFixed(2)},230.0,${((1.8 + i * 0.15) * 4.7).toFixed(2)},27.5`);
    }
    downloadCsvFile('wattwise_sample_template.csv', lines.join('\n'));
  };

  const handleExportAll = () => {
    if (!meter) return;
    const header = 'timestamp,kwh,predictedKwh,residualKwh,zScore,cost,tier,voltage,current,ambientTempC,anomalyFlag,anomalySeverity,anomalyReason';
    const rows = filtered.map((r) => {
      const tier = getRateTier(new Date(r.timestamp));
      const cost = computeReadingCost(r, meter).toFixed(2);
      return [
        r.timestamp,
        r.kwh,
        r.predictedKwh,
        r.residualKwh,
        r.zScore,
        cost,
        tier,
        r.voltage,
        r.current,
        r.ambientTempC,
        r.anomalyFlag,
        r.anomalySeverity,
        `"${(r.anomalyReason || '').replace(/"/g, '""')}"`,
      ].join(',');
    });
    downloadCsvFile(`wattwise_readings_${meter.name.toLowerCase().replace(/\s+/g, '_')}.csv`, [header, ...rows].join('\n'));
  };

  const handleDelete = async (id: string) => {
    setDeletingId(id);
    try {
      await onDeleteReading(id);
    } finally {
      setDeletingId(null);
    }
  };

  if (!meter) {
    return (
      <div className="bg-surface border border-line rounded-xl p-10 text-center text-sm text-muted">
        Select or create a meter to view recorded readings.
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <h2 className="text-lg font-semibold text-ink tracking-tight">Readings Ledger</h2>
          <p className="text-xs text-muted mt-0.5">
            {readings.length} stored telemetry entries for {meter.name} · Inspect, filter, export, or remove erroneous readings
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={onOpenScanModal}
            className="inline-flex items-center gap-1.5 px-3 py-2 bg-surface border border-line rounded-lg text-xs font-medium text-ink hover:bg-slate-50 cursor-pointer"
          >
            <Camera className="w-3.5 h-3.5" />
            Scan Meter / Bill
          </button>
          <button
            type="button"
            onClick={onOpenManualModal}
            className="inline-flex items-center gap-1.5 px-3 py-2 bg-accent text-white rounded-lg text-xs font-medium hover:bg-accent-hover cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            Log Reading
          </button>
          <button
            type="button"
            onClick={onOpenCsvModal}
            className="inline-flex items-center gap-1.5 px-3 py-2 bg-surface border border-line rounded-lg text-xs font-medium text-ink hover:bg-slate-50 cursor-pointer"
          >
            <Upload className="w-3.5 h-3.5" />
            Import CSV
          </button>
        </div>
      </div>

      {/* Filters */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="relative w-full sm:w-64">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPageIdx(0);
              }}
              placeholder="Search date or reason..."
              className="w-full pl-9 pr-3 py-2 bg-surface border border-line rounded-lg text-xs text-ink placeholder:text-slate-400"
            />
          </div>

          <select
            aria-label="Filter by tariff tier"
            value={tierFilter}
            onChange={(e) => {
              setTierFilter(e.target.value as 'all' | 'peak' | 'standard' | 'offpeak');
              setPageIdx(0);
            }}
            className="px-3 py-2 bg-surface border border-line rounded-lg text-xs text-ink"
          >
            <option value="all">All Tariff Tiers</option>
            <option value="peak">Peak Hours</option>
            <option value="standard">Standard Hours</option>
            <option value="offpeak">Off-Peak Hours</option>
          </select>

          <select
            aria-label="Sort readings"
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as typeof sortBy)}
            className="px-3 py-2 bg-surface border border-line rounded-lg text-xs text-ink"
          >
            <option value="time_desc">Newest First</option>
            <option value="time_asc">Oldest First</option>
            <option value="kwh_desc">Highest kWh</option>
            <option value="z_desc">Largest |Z-Score|</option>
          </select>

          <label className="inline-flex items-center gap-2 text-xs text-ink cursor-pointer select-none px-2">
            <input
              type="checkbox"
              checked={anomaliesOnly}
              onChange={(e) => {
                setAnomaliesOnly(e.target.checked);
                setPageIdx(0);
              }}
              className="rounded border-slate-300 accent-teal-700"
            />
            Anomalies only
          </label>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={handleDownloadTemplate}
            className="px-3 py-2 text-xs font-medium text-muted hover:text-ink cursor-pointer"
          >
            CSV Template
          </button>
          <button
            type="button"
            onClick={handleExportAll}
            disabled={filtered.length === 0}
            className="inline-flex items-center gap-1.5 px-3 py-2 bg-surface border border-line rounded-lg text-xs font-medium text-ink hover:bg-slate-50 disabled:opacity-40 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            Export Filtered
          </button>
        </div>
      </div>

      {/* Table */}
      <div className="bg-surface border border-line rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-line bg-slate-50/70 text-[11px] font-semibold text-muted">
                <th className="py-3 px-4 whitespace-nowrap">Timestamp</th>
                <th className="py-3 px-4 text-right whitespace-nowrap">Actual</th>
                <th className="py-3 px-4 text-right whitespace-nowrap">Predicted</th>
                <th className="py-3 px-4 text-right whitespace-nowrap">Z-Score</th>
                <th className="py-3 px-4 text-right whitespace-nowrap">Est. Cost</th>
                <th className="py-3 px-4 whitespace-nowrap">Tier</th>
                <th className="py-3 px-4 text-right whitespace-nowrap">V / °C</th>
                <th className="py-3 px-4 whitespace-nowrap">Status</th>
                <th className="py-3 px-4 text-right whitespace-nowrap">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line text-xs">
              {visible.length === 0 ? (
                <tr>
                  <td colSpan={9} className="py-10 text-center text-muted">
                    No readings match your current filters.
                  </td>
                </tr>
              ) : (
                visible.map((r) => {
                  const tier = getRateTier(new Date(r.timestamp));
                  const cost = computeReadingCost(r, meter);
                  return (
                    <tr key={r.id} className="hover:bg-slate-50/80 transition-colors">
                      <td className="py-3 px-4 font-mono text-ink whitespace-nowrap">
                        {new Date(r.timestamp).toLocaleString([], {
                          year: '2-digit',
                          month: 'short',
                          day: 'numeric',
                          hour: '2-digit',
                          minute: '2-digit',
                          hour12: false,
                        })}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums font-medium text-ink whitespace-nowrap">
                        {r.kwh.toFixed(2)} kWh
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums text-muted whitespace-nowrap">
                        {r.predictedKwh.toFixed(2)}
                      </td>
                      <td
                        className={`py-3 px-4 text-right font-mono tabular-nums whitespace-nowrap ${
                          Math.abs(r.zScore) >= meter.zThreshold ? 'text-rose-700 font-semibold' : 'text-ink'
                        }`}
                      >
                        {r.zScore >= 0 ? '+' : ''}
                        {r.zScore.toFixed(2)}σ
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums text-ink whitespace-nowrap">
                        {formatCurrency(cost, meter.currency)}
                      </td>
                      <td className="py-3 px-4 capitalize text-muted whitespace-nowrap">
                        {tier === 'offpeak' ? 'Off-Peak' : tier}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums text-muted whitespace-nowrap">
                        {r.voltage.toFixed(0)}V · {r.ambientTempC.toFixed(1)}°C
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap">
                        {r.anomalyFlag ? (
                          <button
                            type="button"
                            onClick={() => onInspectReading(r)}
                            className={`font-semibold capitalize cursor-pointer hover:underline ${
                              r.anomalySeverity === 'high' ? 'text-rose-700' : 'text-amber-700'
                            }`}
                          >
                            {r.anomalySeverity} anomaly
                          </button>
                        ) : (
                          <span className="text-muted">Normal</span>
                        )}
                      </td>
                      <td className="py-3 px-4 text-right whitespace-nowrap">
                        <button
                          type="button"
                          aria-label="Delete reading"
                          disabled={deletingId === r.id}
                          onClick={() => void handleDelete(r.id)}
                          className="p-1.5 text-muted hover:text-rose-700 rounded hover:bg-rose-50 disabled:opacity-40 cursor-pointer"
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

        {/* Pagination */}
        {filtered.length > PAGE_SIZE && (
          <div className="px-4 py-3 border-t border-line flex items-center justify-between text-xs text-muted">
            <span className="font-mono tabular-nums">
              Showing {safePage * PAGE_SIZE + 1}–{Math.min((safePage + 1) * PAGE_SIZE, filtered.length)} of{' '}
              {filtered.length}
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={safePage === 0}
                onClick={() => setPageIdx((p) => Math.max(0, p - 1))}
                className="px-2.5 py-1 border border-line rounded-md bg-surface text-ink disabled:opacity-40 cursor-pointer"
              >
                Previous
              </button>
              <span className="font-mono tabular-nums">
                {safePage + 1} / {totalPages}
              </span>
              <button
                type="button"
                disabled={safePage >= totalPages - 1}
                onClick={() => setPageIdx((p) => Math.min(totalPages - 1, p + 1))}
                className="px-2.5 py-1 border border-line rounded-md bg-surface text-ink disabled:opacity-40 cursor-pointer"
              >
                Next
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
