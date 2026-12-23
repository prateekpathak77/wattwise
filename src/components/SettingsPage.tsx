import { useEffect, useState, type FormEvent } from 'react';
import { Download, Plus, Save, Trash2 } from 'lucide-react';
import { sendEmailVerification, type User } from 'firebase/auth';
import {
  CURRENCY_LABELS,
  SUPPORTED_CURRENCIES,
  type AnomalyAlert,
  type CurrencyCode,
  type Meter,
  type ModelRecord,
  type Reading,
} from '../types/energy';

interface SettingsPageProps {
  user: User;
  meters: Meter[];
  activeMeter: Meter | null;
  readings: Reading[];
  alerts: AnomalyAlert[];
  model: ModelRecord | null;
  onSelectMeter: (meterId: string) => void;
  onCreateMeter: (input: {
    name: string;
    location: string;
    tariffPerKwh: number;
    currency: CurrencyCode;
    baselineTempC: number;
    zThreshold: number;
  }) => Promise<void>;
  onUpdateMeter: (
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
  ) => Promise<void>;
  onDeleteMeter: (meterId: string) => Promise<void>;
}

function downloadFile(filename: string, content: string, mime: string) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export function SettingsPage({
  user,
  meters,
  activeMeter,
  readings,
  alerts,
  model,
  onSelectMeter,
  onCreateMeter,
  onUpdateMeter,
  onDeleteMeter,
}: SettingsPageProps) {
  const [editName, setEditName] = useState(activeMeter?.name || '');
  const [editLocation, setEditLocation] = useState(activeMeter?.location || '');
  const [editTariff, setEditTariff] = useState(String(activeMeter?.tariffPerKwh ?? 8.5));
  const [editCurrency, setEditCurrency] = useState<CurrencyCode>(activeMeter?.currency || 'INR');
  const [editBaseTemp, setEditBaseTemp] = useState(String(activeMeter?.baselineTempC ?? 24));
  const [editZ, setEditZ] = useState(activeMeter?.zThreshold ?? 2.5);
  const [editPeakMult, setEditPeakMult] = useState(String(activeMeter?.peakMultiplier ?? 1.25));
  const [editOffPeakMult, setEditOffPeakMult] = useState(String(activeMeter?.offPeakMultiplier ?? 0.85));
  const [editCo2, setEditCo2] = useState(String(activeMeter?.co2KgPerKwh ?? 0.82));
  const [editCycleDay, setEditCycleDay] = useState(String(activeMeter?.billingCycleStartDay ?? 1));
  const [saving, setSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  useEffect(() => {
    if (activeMeter) {
      setEditName(activeMeter.name);
      setEditLocation(activeMeter.location);
      setEditTariff(String(activeMeter.tariffPerKwh));
      setEditCurrency(activeMeter.currency);
      setEditBaseTemp(String(activeMeter.baselineTempC));
      setEditZ(activeMeter.zThreshold);
      setEditPeakMult(String(activeMeter.peakMultiplier ?? 1.25));
      setEditOffPeakMult(String(activeMeter.offPeakMultiplier ?? 0.85));
      setEditCo2(String(activeMeter.co2KgPerKwh ?? 0.82));
      setEditCycleDay(String(activeMeter.billingCycleStartDay ?? 1));
      setConfirmDelete(false);
    }
  }, [activeMeter?.id, activeMeter?.tariffPerKwh]);

  const [newName, setNewName] = useState('');
  const [newLocation, setNewLocation] = useState('');
  const [newTariff, setNewTariff] = useState('8.5');
  const [creating, setCreating] = useState(false);
  const [verifySent, setVerifySent] = useState(false);

  // Sync local form when active meter changes
  const syncMeter = (m: Meter) => {
    setEditName(m.name);
    setEditLocation(m.location);
    setEditTariff(String(m.tariffPerKwh));
    setEditCurrency(m.currency);
    setEditBaseTemp(String(m.baselineTempC));
    setEditZ(m.zThreshold);
    setEditPeakMult(String(m.peakMultiplier ?? 1.25));
    setEditOffPeakMult(String(m.offPeakMultiplier ?? 0.85));
    setEditCo2(String(m.co2KgPerKwh ?? 0.82));
    setEditCycleDay(String(m.billingCycleStartDay ?? 1));
    setConfirmDelete(false);
  };

  const handleSaveActive = async (e: FormEvent) => {
    e.preventDefault();
    if (!activeMeter) return;
    setSaving(true);
    try {
      await onUpdateMeter(activeMeter.id, {
        name: editName,
        location: editLocation,
        tariffPerKwh: Number(editTariff) || 0,
        currency: editCurrency,
        baselineTempC: Number(editBaseTemp) || 24,
        zThreshold: editZ,
        peakMultiplier: Number(editPeakMult) || 1,
        offPeakMultiplier: Number(editOffPeakMult) || 1,
        co2KgPerKwh: Number(editCo2) || 0.82,
        billingCycleStartDay: Math.max(1, Math.min(28, Math.round(Number(editCycleDay) || 1))),
      });
    } finally {
      setSaving(false);
    }
  };

  const handleCreate = async (e: FormEvent) => {
    e.preventDefault();
    if (!newName.trim()) return;
    setCreating(true);
    try {
      await onCreateMeter({
        name: newName.trim(),
        location: newLocation.trim() || 'Main Electrical Room',
        tariffPerKwh: Number(newTariff) || 8.5,
        currency: editCurrency,
        baselineTempC: 24,
        zThreshold: 2.5,
      });
      setNewName('');
      setNewLocation('');
    } finally {
      setCreating(false);
    }
  };

  const handleExportJson = () => {
    const payload = {
      exportedAt: new Date().toISOString(),
      meter: activeMeter,
      model,
      readings,
      alerts,
    };
    downloadFile(
      `wattwise_${activeMeter?.name.toLowerCase().replace(/\s+/g, '_') || 'export'}.json`,
      JSON.stringify(payload, null, 2),
      'application/json',
    );
  };

  const handleExportCsv = () => {
    const header = 'timestamp,kwh,predictedKwh,residualKwh,zScore,voltage,current,ambientTempC,anomalyFlag,anomalySeverity,anomalyReason';
    const rows = readings.map((r) =>
      [
        r.timestamp,
        r.kwh,
        r.predictedKwh,
        r.residualKwh,
        r.zScore,
        r.voltage,
        r.current,
        r.ambientTempC,
        r.anomalyFlag,
        r.anomalySeverity,
        `"${(r.anomalyReason || '').replace(/"/g, '""')}"`,
      ].join(','),
    );
    downloadFile(
      `wattwise_${activeMeter?.name.toLowerCase().replace(/\s+/g, '_') || 'readings'}.csv`,
      [header, ...rows].join('\n'),
      'text/csv',
    );
  };

  const handleSendVerification = async () => {
    try {
      await sendEmailVerification(user);
      setVerifySent(true);
    } catch {
      // handled silently if already sent
    }
  };

  return (
    <div className="space-y-6 max-w-4xl">
      <div>
        <h2 className="text-lg font-semibold text-ink tracking-tight">Workspace Settings</h2>
        <p className="text-xs text-muted mt-0.5">
          Configure meters, tariff rates, anomaly sensitivity thresholds, and export Firestore records
        </p>
      </div>

      {/* Meters List */}
      <section className="bg-surface border border-line rounded-xl p-5 sm:p-6 space-y-5">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-semibold text-ink">Registered Meters</h3>
          <span className="text-xs text-muted font-mono">{meters.length} total</span>
        </div>

        {meters.length > 0 && (
          <div className="divide-y divide-line border border-line rounded-lg overflow-hidden">
            {meters.map((m) => (
              <div
                key={m.id}
                onClick={() => {
                  onSelectMeter(m.id);
                  syncMeter(m);
                }}
                className={`flex items-center justify-between gap-4 px-4 py-3 text-sm cursor-pointer transition-colors ${
                  activeMeter?.id === m.id ? 'bg-teal-50/60' : 'hover:bg-slate-50'
                }`}
              >
                <div>
                  <div className="font-medium text-ink">{m.name}</div>
                  <div className="text-xs text-muted">
                    {m.location || 'No location set'} · {m.tariffPerKwh} {m.currency}/kWh · z ≥ {m.zThreshold.toFixed(1)}
                  </div>
                </div>
                <span className="text-xs font-medium text-accent shrink-0">
                  {activeMeter?.id === m.id ? 'Selected' : 'Select'}
                </span>
              </div>
            ))}
          </div>
        )}

        {/* Create New Meter */}
        <form onSubmit={handleCreate} className="grid grid-cols-1 sm:grid-cols-12 gap-3 pt-2">
          <input
            type="text"
            required
            placeholder="New meter name (e.g. HVAC Chiller)"
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            className="sm:col-span-5 px-3 py-2 bg-surface border border-line rounded-lg text-sm text-ink placeholder:text-slate-400"
          />
          <input
            type="text"
            placeholder="Location"
            value={newLocation}
            onChange={(e) => setNewLocation(e.target.value)}
            className="sm:col-span-3 px-3 py-2 bg-surface border border-line rounded-lg text-sm text-ink placeholder:text-slate-400"
          />
          <input
            type="number"
            step="0.1"
            min="0"
            placeholder="Tariff"
            value={newTariff}
            onChange={(e) => setNewTariff(e.target.value)}
            className="sm:col-span-2 px-3 py-2 bg-surface border border-line rounded-lg text-sm font-mono text-ink"
          />
          <button
            type="submit"
            disabled={creating}
            className="sm:col-span-2 inline-flex items-center justify-center gap-1.5 px-3 py-2 bg-slate-900 text-white text-xs font-medium rounded-lg hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            Add Meter
          </button>
        </form>
      </section>

      {/* Active Meter Config */}
      {activeMeter && (
        <section className="bg-surface border border-line rounded-xl p-5 sm:p-6">
          <h3 className="text-sm font-semibold text-ink mb-4">
            Active Meter Configuration — {activeMeter.name}
          </h3>
          <form onSubmit={handleSaveActive} className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-medium text-ink mb-1.5">Meter Name</label>
                <input
                  type="text"
                  required
                  maxLength={100}
                  value={editName}
                  onChange={(e) => setEditName(e.target.value)}
                  className="w-full px-3 py-2 bg-surface border border-line rounded-lg text-sm text-ink"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-ink mb-1.5">Location</label>
                <input
                  type="text"
                  maxLength={160}
                  value={editLocation}
                  onChange={(e) => setEditLocation(e.target.value)}
                  className="w-full px-3 py-2 bg-surface border border-line rounded-lg text-sm text-ink"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-ink mb-1.5">Tariff per kWh</label>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  max="10000"
                  value={editTariff}
                  onChange={(e) => setEditTariff(e.target.value)}
                  className="w-full px-3 py-2 bg-surface border border-line rounded-lg text-sm font-mono text-ink"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-ink mb-1.5">Currency</label>
                <select
                  value={editCurrency}
                  onChange={(e) => setEditCurrency(e.target.value as CurrencyCode)}
                  className="w-full px-3 py-2 bg-surface border border-line rounded-lg text-sm text-ink"
                >
                  {SUPPORTED_CURRENCIES.map((code) => (
                    <option key={code} value={code}>
                      {CURRENCY_LABELS[code]}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-ink mb-1.5">Baseline Ambient Temp (°C)</label>
                <input
                  type="number"
                  step="0.5"
                  min="-20"
                  max="60"
                  value={editBaseTemp}
                  onChange={(e) => setEditBaseTemp(e.target.value)}
                  className="w-full px-3 py-2 bg-surface border border-line rounded-lg text-sm font-mono text-ink"
                />
              </div>
              <div>
                <div className="flex justify-between text-xs mb-1.5">
                  <label className="font-medium text-ink">Anomaly Sensitivity (|z| threshold)</label>
                  <span className="font-mono font-semibold text-accent">{editZ.toFixed(1)}σ</span>
                </div>
                <input
                  type="range"
                  min={1.5}
                  max={4.5}
                  step={0.1}
                  value={editZ}
                  onChange={(e) => setEditZ(Number(e.target.value))}
                  className="w-full watt-slider mt-2"
                />
                <div className="flex justify-between text-[10px] text-muted mt-1">
                  <span>1.5σ (More sensitive)</span>
                  <span>4.5σ (Only extreme spikes)</span>
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-ink mb-1.5">Peak Tariff Multiplier (09–12, 17–22h)</label>
                <input
                  type="number"
                  step="0.05"
                  min="0.5"
                  max="5"
                  value={editPeakMult}
                  onChange={(e) => setEditPeakMult(e.target.value)}
                  className="w-full px-3 py-2 bg-surface border border-line rounded-lg text-sm font-mono text-ink"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-ink mb-1.5">Off-Peak Multiplier (22–06h)</label>
                <input
                  type="number"
                  step="0.05"
                  min="0.1"
                  max="3"
                  value={editOffPeakMult}
                  onChange={(e) => setEditOffPeakMult(e.target.value)}
                  className="w-full px-3 py-2 bg-surface border border-line rounded-lg text-sm font-mono text-ink"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-ink mb-1.5">Grid Carbon Factor (kg CO₂/kWh)</label>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  max="5"
                  value={editCo2}
                  onChange={(e) => setEditCo2(e.target.value)}
                  className="w-full px-3 py-2 bg-surface border border-line rounded-lg text-sm font-mono text-ink"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-ink mb-1.5">Billing Cycle Start Day (1–28)</label>
                <input
                  type="number"
                  step="1"
                  min="1"
                  max="28"
                  value={editCycleDay}
                  onChange={(e) => setEditCycleDay(e.target.value)}
                  className="w-full px-3 py-2 bg-surface border border-line rounded-lg text-sm font-mono text-ink"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-4 border-t border-line">
              {!confirmDelete ? (
                <button
                  type="button"
                  onClick={() => setConfirmDelete(true)}
                  className="inline-flex items-center gap-1.5 text-xs font-medium text-rose-700 hover:text-rose-800 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  Delete Meter & Data
                </button>
              ) : (
                <div className="flex items-center gap-2 text-xs">
                  <span className="text-rose-700 font-medium">Permanently delete all readings & alerts?</span>
                  <button
                    type="button"
                    onClick={() => onDeleteMeter(activeMeter.id)}
                    className="px-2.5 py-1 bg-rose-700 text-white rounded-md font-medium cursor-pointer"
                  >
                    Confirm Delete
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmDelete(false)}
                    className="px-2.5 py-1 text-muted hover:text-ink cursor-pointer"
                  >
                    Cancel
                  </button>
                </div>
              )}

              <button
                type="submit"
                disabled={saving}
                className="inline-flex items-center gap-2 px-4 py-2 bg-accent text-white text-sm font-medium rounded-lg hover:bg-accent-hover disabled:opacity-50 cursor-pointer"
              >
                <Save className="w-4 h-4" />
                {saving ? 'Saving...' : 'Save Changes'}
              </button>
            </div>
          </form>
        </section>
      )}

      {/* Export & Account */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
        <section className="bg-surface border border-line rounded-xl p-5 space-y-3">
          <h3 className="text-sm font-semibold text-ink">Export Meter Data</h3>
          <p className="text-xs text-muted">
            Download your persisted readings, regression forecasts, model weights, and alerts from Firestore.
          </p>
          <div className="flex flex-wrap gap-2.5 pt-1">
            <button
              type="button"
              onClick={handleExportJson}
              disabled={!activeMeter}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-surface border border-line text-xs font-medium text-ink rounded-lg hover:bg-slate-50 disabled:opacity-40 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              Export JSON
            </button>
            <button
              type="button"
              onClick={handleExportCsv}
              disabled={readings.length === 0}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-surface border border-line text-xs font-medium text-ink rounded-lg hover:bg-slate-50 disabled:opacity-40 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              Export CSV
            </button>
          </div>
        </section>

        <section className="bg-surface border border-line rounded-xl p-5 space-y-2.5">
          <h3 className="text-sm font-semibold text-ink">Account</h3>
          <div className="text-xs text-muted">
            Signed in as <span className="font-medium text-ink">{user.email}</span>
          </div>
          <div className="text-xs text-muted">
            Email verification:{' '}
            <span className={user.emailVerified ? 'text-accent font-medium' : 'text-amber-700 font-medium'}>
              {user.emailVerified ? 'Verified' : 'Pending'}
            </span>
          </div>
          {!user.emailVerified && (
            <button
              type="button"
              onClick={handleSendVerification}
              disabled={verifySent}
              className="mt-1 px-3 py-1.5 bg-surface border border-line rounded-lg text-xs font-medium text-ink hover:bg-slate-50 disabled:opacity-50 cursor-pointer"
            >
              {verifySent ? 'Verification Email Sent' : 'Send Verification Email'}
            </button>
          )}
        </section>
      </div>

      {/* Real-Time Scoring API Reference */}
      <section className="bg-surface border border-line rounded-xl p-5 sm:p-6 space-y-3">
        <h3 className="text-sm font-semibold text-ink">Live Smart-Meter Scoring API</h3>
        <p className="text-xs text-muted leading-relaxed">
          Connect Home Assistant, ESP32, or scheduled utility scripts directly to WattWise to score live hourly kWh readings against your trained model using your Firebase ID token.
        </p>
        <pre className="p-3.5 bg-slate-900 text-slate-100 rounded-lg text-[11px] font-mono overflow-x-auto leading-relaxed">
{`curl -X POST ${window.location.origin}/api/readings/score \\
  -H "Content-Type: application/json" \\
  -H "Authorization: Bearer <FIREBASE_ID_TOKEN>" \\
  -d '{"model": <EXPORTED_MODEL_JSON>, "baselineTempC": ${activeMeter?.baselineTempC ?? 24}, "reading": {"timestamp": "${new Date().toISOString()}", "kwh": 4.2, "ambientTempC": 31, "lag1Kwh": 2.1, "lag24Kwh": 2.3}}'`}
        </pre>
      </section>
    </div>
  );
}
