import { useMemo, useState, type FormEvent } from 'react';
import { X } from 'lucide-react';
import { predictSingleReading } from '../lib/energyEngine';
import type { Meter, ModelRecord, RawReadingInput, Reading } from '../types/energy';

interface ManualReadingModalProps {
  open: boolean;
  meter: Meter | null;
  readings: Reading[];
  model: ModelRecord | null;
  liveTempC?: number | null;
  onClose: () => void;
  onSubmit: (
    reading: RawReadingInput,
    cumulativeUpdate?: { lastCumulativeReading: number; lastCumulativeAt: string },
  ) => Promise<void>;
}

export function ManualReadingModal({
  open,
  meter,
  readings,
  model,
  liveTempC,
  onClose,
  onSubmit,
}: ManualReadingModalProps) {
  const defaultLocal = () => {
    const d = new Date();
    d.setMinutes(0, 0, 0);
    const offset = d.getTimezoneOffset() * 60000;
    return new Date(d.getTime() - offset).toISOString().slice(0, 16);
  };

  const [entryMode, setEntryMode] = useState<'interval' | 'cumulative'>('interval');
  const [timestampLocal, setTimestampLocal] = useState(defaultLocal);
  const [kwh, setKwh] = useState('3.2');
  const [dialValue, setDialValue] = useState(
    meter?.lastCumulativeReading !== undefined ? String(meter.lastCumulativeReading + 12) : '',
  );
  const [voltage, setVoltage] = useState('230');
  const [ambientTempC, setAmbientTempC] = useState(String(meter?.baselineTempC ?? 27));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const dialCalc = useMemo(() => {
    if (!meter || entryMode !== 'cumulative') return null;
    const currentVal = Number(dialValue);
    if (!Number.isFinite(currentVal) || currentVal < 0) return null;
    if (meter.lastCumulativeReading === undefined) {
      return { isBaselineOnly: true, deltaKwh: 0, elapsedHours: 0, hourlyAvg: 0 };
    }
    const deltaKwh = currentVal - meter.lastCumulativeReading;
    const prevMs = meter.lastCumulativeAt ? Date.parse(meter.lastCumulativeAt) : Date.now() - 24 * 3600 * 1000;
    const currMs = Date.parse(timestampLocal);
    const elapsedHours = Math.max(1, (currMs - prevMs) / (3600 * 1000));
    return {
      isBaselineOnly: false,
      deltaKwh,
      elapsedHours,
      hourlyAvg: deltaKwh > 0 ? deltaKwh / elapsedHours : 0,
    };
  }, [meter, entryMode, dialValue, timestampLocal]);

  const effectiveKwh = entryMode === 'cumulative' ? dialCalc?.hourlyAvg ?? 0 : Number(kwh) || 0;

  const preview = useMemo(() => {
    if (!meter || !model || readings.length === 0) return null;
    if (entryMode === 'cumulative' && dialCalc?.isBaselineOnly) return null;
    const iso = new Date(timestampLocal).toISOString();
    const last = readings[readings.length - 1];
    const lag24 = readings.length >= 24 ? readings[readings.length - 24] : last;
    const pred = predictSingleReading(
      model,
      {
        timestamp: iso,
        ambientTempC: Number(ambientTempC) || meter.baselineTempC,
        lag1Kwh: last.kwh,
        lag24Kwh: lag24.kwh,
      },
      meter.baselineTempC,
    );
    const residual = effectiveKwh - pred;
    const z = residual / Math.max(0.18, model.rollingStd || 0.5);
    return { pred, residual, z, flagged: Math.abs(z) >= meter.zThreshold };
  }, [meter, model, readings, timestampLocal, effectiveKwh, ambientTempC, entryMode, dialCalc]);

  if (!open || !meter) return null;

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    const voltNum = Number(voltage) || 230;
    const tempNum = Number(ambientTempC) || meter.baselineTempC;
    const tsMs = Date.parse(timestampLocal);

    if (Number.isNaN(tsMs)) {
      setError('Please choose a valid timestamp.');
      return;
    }

    const iso = new Date(tsMs).toISOString();

    if (entryMode === 'cumulative') {
      const currentVal = Number(dialValue);
      if (!Number.isFinite(currentVal) || currentVal < 0) {
        setError('Please enter a valid meter dial number.');
        return;
      }
      if (meter.lastCumulativeReading !== undefined && currentVal < meter.lastCumulativeReading) {
        setError(
          `New dial reading (${currentVal}) cannot be lower than the previous reading (${meter.lastCumulativeReading}).`,
        );
        return;
      }

      const delta = meter.lastCumulativeReading !== undefined ? currentVal - meter.lastCumulativeReading : 0;
      const elapsedHrs = meter.lastCumulativeAt
        ? Math.max(1, (tsMs - Date.parse(meter.lastCumulativeAt)) / (3600 * 1000))
        : 1;
      const kwhPerHour = meter.lastCumulativeReading !== undefined ? Number((delta / elapsedHrs).toFixed(3)) : 0;
      const current = Number(((kwhPerHour * 1000) / Math.max(180, voltNum * 0.92)).toFixed(2));

      setSaving(true);
      try {
        await onSubmit(
          {
            id: `dial_${tsMs}`,
            meterId: meter.id,
            timestamp: iso,
            kwh: kwhPerHour,
            voltage: voltNum,
            current,
            ambientTempC: tempNum,
          },
          { lastCumulativeReading: currentVal, lastCumulativeAt: iso },
        );
        onClose();
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Failed to save dial reading.');
      } finally {
        setSaving(false);
      }
      return;
    }

    const kwhNum = Number(kwh);
    if (!Number.isFinite(kwhNum) || kwhNum < 0) {
      setError('kWh consumption must be a non-negative number.');
      return;
    }

    const current = Number(((kwhNum * 1000) / Math.max(180, voltNum * 0.92)).toFixed(2));
    setSaving(true);
    try {
      await onSubmit({
        id: `man_${tsMs}`,
        meterId: meter.id,
        timestamp: iso,
        kwh: kwhNum,
        voltage: voltNum,
        current,
        ambientTempC: tempNum,
      });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save reading.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/35 p-4">
      <div className="w-full max-w-md bg-surface border border-line rounded-xl shadow-2xl overflow-hidden">
        <div className="flex items-center justify-between px-6 py-4 border-b border-line">
          <h3 className="text-base font-semibold text-ink">Log Meter Reading</h3>
          <button
            type="button"
            aria-label="Close manual reading modal"
            onClick={onClose}
            className="p-1.5 text-muted hover:text-ink rounded-lg hover:bg-slate-100 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-6 space-y-4">
          {/* Entry Mode Switch */}
          <div className="inline-flex w-full p-1 bg-slate-100 rounded-lg">
            <button
              type="button"
              onClick={() => setEntryMode('interval')}
              className={`flex-1 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                entryMode === 'interval' ? 'bg-surface text-ink shadow-xs' : 'text-muted hover:text-ink'
              }`}
            >
              Interval Usage (kWh)
            </button>
            <button
              type="button"
              onClick={() => setEntryMode('cumulative')}
              className={`flex-1 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                entryMode === 'cumulative' ? 'bg-surface text-ink shadow-xs' : 'text-muted hover:text-ink'
              }`}
            >
              Cumulative Meter Dial
            </button>
          </div>

          {error && <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-800">{error}</div>}

          <div>
            <label className="block text-xs font-medium text-ink mb-1">Timestamp</label>
            <input
              type="datetime-local"
              required
              value={timestampLocal}
              onChange={(e) => setTimestampLocal(e.target.value)}
              className="w-full px-3 py-2 bg-surface border border-line rounded-lg text-sm font-mono text-ink"
            />
          </div>

          {entryMode === 'cumulative' ? (
            <div className="space-y-2">
              <label className="block text-xs font-medium text-ink">
                Current Meter Dial Reading (kWh)
                {meter.lastCumulativeReading !== undefined && (
                  <span className="text-muted font-normal ml-1">
                    · Prev: {meter.lastCumulativeReading}
                  </span>
                )}
              </label>
              <input
                type="number"
                step="0.01"
                min="0"
                required
                value={dialValue}
                onChange={(e) => setDialValue(e.target.value)}
                placeholder="e.g. 14258.4"
                className="w-full px-3 py-2 bg-surface border border-line rounded-lg text-sm font-mono text-ink"
              />
              {dialCalc && (
                <div className="text-xs text-muted font-mono tabular-nums">
                  {dialCalc.isBaselineOnly
                    ? 'This will be stored as your initial cumulative baseline reading.'
                    : `Delta: ${dialCalc.deltaKwh.toFixed(2)} kWh over ${dialCalc.elapsedHours.toFixed(1)}h → ${dialCalc.hourlyAvg.toFixed(2)} kWh/h`}
                </div>
              )}
            </div>
          ) : null}

          <div className={`grid gap-3 ${entryMode === 'interval' ? 'grid-cols-3' : 'grid-cols-2'}`}>
            {entryMode === 'interval' && (
              <div>
                <label className="block text-xs font-medium text-ink mb-1">kWh Used</label>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  required
                  value={kwh}
                  onChange={(e) => setKwh(e.target.value)}
                  className="w-full px-3 py-2 bg-surface border border-line rounded-lg text-sm font-mono text-ink"
                />
              </div>
            )}
            <div>
              <label className="block text-xs font-medium text-ink mb-1">Voltage (V)</label>
              <input
                type="number"
                step="0.5"
                min="0"
                max="1000"
                value={voltage}
                onChange={(e) => setVoltage(e.target.value)}
                className="w-full px-3 py-2 bg-surface border border-line rounded-lg text-sm font-mono text-ink"
              />
            </div>
            <div>
              <div className="flex items-center justify-between gap-1 mb-1">
                <label className="block text-xs font-medium text-ink">Temp (°C)</label>
                {typeof liveTempC === 'number' && (
                  <button
                    type="button"
                    onClick={() => setAmbientTempC(String(liveTempC.toFixed(1)))}
                    className="text-[10px] font-medium text-accent hover:underline cursor-pointer"
                  >
                    Live {liveTempC.toFixed(1)}°
                  </button>
                )}
              </div>
              <input
                type="number"
                step="0.5"
                min="-40"
                max="75"
                value={ambientTempC}
                onChange={(e) => setAmbientTempC(e.target.value)}
                className="w-full px-3 py-2 bg-surface border border-line rounded-lg text-sm font-mono text-ink"
              />
            </div>
          </div>

          {preview && (
            <div
              className={`p-3.5 rounded-lg border text-xs font-mono tabular-nums ${
                preview.flagged
                  ? 'bg-rose-50 border-rose-200 text-rose-900'
                  : 'bg-slate-50 border-line text-slate-700'
              }`}
            >
              <div className="flex justify-between">
                <span className="font-sans">Expected Forecast</span>
                <span>{preview.pred.toFixed(2)} kWh</span>
              </div>
              <div className="flex justify-between mt-1">
                <span className="font-sans">Estimated Residual</span>
                <span>
                  {preview.residual >= 0 ? '+' : ''}
                  {preview.residual.toFixed(2)} kWh (z={preview.z >= 0 ? '+' : ''}
                  {preview.z.toFixed(2)}σ)
                </span>
              </div>
              <div className="font-sans font-medium mt-1.5">
                {preview.flagged ? 'Will be flagged as an anomaly' : 'Within normal baseline range'}
              </div>
            </div>
          )}

          <div className="flex items-center justify-end gap-2.5 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-xs font-medium text-ink bg-surface border border-line rounded-lg hover:bg-slate-100 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2 text-xs font-medium text-white bg-accent rounded-lg hover:bg-accent-hover disabled:opacity-50 cursor-pointer"
            >
              {saving ? 'Saving...' : entryMode === 'cumulative' ? 'Save Dial Reading' : 'Save & Score Reading'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
