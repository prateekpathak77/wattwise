import { useState, type ChangeEvent } from 'react';
import Papa from 'papaparse';
import { AlertCircle, CheckCircle2, Upload, X } from 'lucide-react';
import type { Meter, RawReadingInput } from '../types/energy';

interface CsvImportModalProps {
  open: boolean;
  meter: Meter | null;
  onClose: () => void;
  onImport: (rows: RawReadingInput[]) => Promise<void>;
}

interface ColumnMap {
  timestamp: string;
  kwh: string;
  voltage: string;
  current: string;
  ambientTempC: string;
}

function guessColumn(headers: string[], candidates: string[]): string {
  const lower = headers.map((h) => ({ orig: h, lc: h.toLowerCase().trim() }));
  for (const cand of candidates) {
    const match = lower.find((h) => h.lc.includes(cand));
    if (match) return match.orig;
  }
  return '';
}

export function CsvImportModal({ open, meter, onClose, onImport }: CsvImportModalProps) {
  const [fileName, setFileName] = useState('');
  const [headers, setHeaders] = useState<string[]>([]);
  const [rawRows, setRawRows] = useState<Array<Record<string, string>>>([]);
  const [map, setMap] = useState<ColumnMap>({
    timestamp: '',
    kwh: '',
    voltage: '',
    current: '',
    ambientTempC: '',
  });
  const [parseError, setParseError] = useState('');
  const [importing, setImporting] = useState(false);

  if (!open) return null;

  const handleFile = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setParseError('');
    setFileName(file.name);

    Papa.parse<Record<string, string>>(file, {
      header: true,
      skipEmptyLines: true,
      complete: (results) => {
        if (results.errors.length > 0 && results.data.length === 0) {
          setParseError(`Malformed CSV: ${results.errors[0].message}`);
          return;
        }
        const cols = results.meta.fields || [];
        if (cols.length < 2) {
          setParseError('CSV must contain at least timestamp and kWh columns.');
          return;
        }
        setHeaders(cols);
        setRawRows(results.data.slice(0, 1500));
        setMap({
          timestamp: guessColumn(cols, ['timestamp', 'date', 'time', 'datetime']),
          kwh: guessColumn(cols, ['kwh', 'energy', 'usage', 'consumption', 'load', 'power']),
          voltage: guessColumn(cols, ['voltage', 'volt', 'v']),
          current: guessColumn(cols, ['current', 'amp', 'i']),
          ambientTempC: guessColumn(cols, ['temp', 'ambient', 'temperature', 'celsius']),
        });
      },
      error: (err) => {
        setParseError(`Could not read CSV file: ${err.message}`);
      },
    });
  };

  // Validate mapped rows live
  const validation = (() => {
    if (!meter || rawRows.length === 0 || !map.timestamp || !map.kwh) {
      return { validRows: [] as RawReadingInput[], badRowCount: 0, outOfOrderCount: 0, errors: [] as string[] };
    }
    const validRows: RawReadingInput[] = [];
    const errors: string[] = [];
    let badRowCount = 0;
    let outOfOrderCount = 0;
    let prevTs = -Infinity;

    rawRows.forEach((row, idx) => {
      const tsStr = (row[map.timestamp] || '').trim();
      const kwhNum = Number((row[map.kwh] || '').trim());
      const tsMs = Date.parse(tsStr);

      if (!tsStr || Number.isNaN(tsMs)) {
        badRowCount++;
        if (errors.length < 4) errors.push(`Row ${idx + 2}: Invalid timestamp "${tsStr}"`);
        return;
      }
      if (!Number.isFinite(kwhNum) || kwhNum < 0 || kwhNum > 100000) {
        badRowCount++;
        if (errors.length < 4) errors.push(`Row ${idx + 2}: Invalid kWh value "${row[map.kwh]}"`);
        return;
      }
      if (tsMs < prevTs) {
        outOfOrderCount++;
      }
      prevTs = tsMs;

      const voltNum = map.voltage ? Number(row[map.voltage]) : 230;
      const tempNum = map.ambientTempC ? Number(row[map.ambientTempC]) : meter.baselineTempC;
      const currNum = map.current
        ? Number(row[map.current])
        : (kwhNum * 1000) / Math.max(180, (Number.isFinite(voltNum) && voltNum > 0 ? voltNum : 230) * 0.92);

      validRows.push({
        id: `csv_${tsMs}_${idx}`,
        meterId: meter.id,
        timestamp: new Date(tsMs).toISOString(),
        kwh: kwhNum,
        voltage: Number.isFinite(voltNum) && voltNum > 0 && voltNum <= 1000 ? voltNum : 230,
        current: Number.isFinite(currNum) && currNum >= 0 && currNum <= 10000 ? Number(currNum.toFixed(2)) : 0,
        ambientTempC: Number.isFinite(tempNum) && tempNum >= -40 && tempNum <= 75 ? tempNum : meter.baselineTempC,
      });
    });

    return { validRows, badRowCount, outOfOrderCount, errors };
  })();

  const handleConfirm = async () => {
    if (validation.validRows.length === 0) return;
    setImporting(true);
    try {
      await onImport(validation.validRows);
      setRawRows([]);
      setHeaders([]);
      setFileName('');
      onClose();
    } catch (err) {
      setParseError(err instanceof Error ? err.message : 'Failed to import CSV rows.');
    } finally {
      setImporting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/35 p-4">
      <div className="w-full max-w-2xl bg-surface border border-line rounded-xl shadow-2xl overflow-hidden max-h-[90vh] flex flex-col">
        <div className="flex items-center justify-between px-6 py-4 border-b border-line">
          <div>
            <h3 className="text-base font-semibold text-ink">Import Meter CSV</h3>
            <p className="text-xs text-muted mt-0.5">
              Map columns, verify timestamps, and automatically retrain the regression model
            </p>
          </div>
          <button
            type="button"
            aria-label="Close CSV import modal"
            onClick={onClose}
            className="p-1.5 text-muted hover:text-ink rounded-lg hover:bg-slate-100 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-6 overflow-y-auto space-y-5">
          {parseError && (
            <div className="flex items-start gap-2.5 p-3.5 rounded-lg bg-rose-50 border border-rose-200 text-rose-800 text-xs">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{parseError}</span>
            </div>
          )}

          {/* File Drop Input */}
          <label className="flex flex-col items-center justify-center gap-2 border-2 border-dashed border-slate-300 rounded-xl p-6 text-center hover:border-accent hover:bg-teal-50/20 transition-colors cursor-pointer">
            <Upload className="w-6 h-6 text-muted" />
            <span className="text-sm font-medium text-ink">
              {fileName ? fileName : 'Choose a CSV file to upload'}
            </span>
            <span className="text-xs text-muted">
              Supports ISO timestamps, kWh, voltage, current, and ambient temperature (up to 1,500 rows)
            </span>
            <input type="file" accept=".csv,text/csv" onChange={handleFile} className="hidden" />
          </label>

          {headers.length > 0 && (
            <>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                {([
                  ['timestamp', 'Timestamp Column (Required)'],
                  ['kwh', 'Energy kWh Column (Required)'],
                  ['voltage', 'Voltage Column (Optional)'],
                  ['current', 'Current Amps Column (Optional)'],
                  ['ambientTempC', 'Ambient Temp °C (Optional)'],
                ] as const).map(([key, label]) => (
                  <div key={key}>
                    <label className="block text-xs font-medium text-ink mb-1">{label}</label>
                    <select
                      value={map[key]}
                      onChange={(e) => setMap((prev) => ({ ...prev, [key]: e.target.value }))}
                      className="w-full px-3 py-2 bg-surface border border-line rounded-lg text-xs text-ink"
                    >
                      <option value="">— Skip / Auto —</option>
                      {headers.map((h) => (
                        <option key={h} value={h}>
                          {h}
                        </option>
                      ))}
                    </select>
                  </div>
                ))}
              </div>

              {/* Validation Summary */}
              {map.timestamp && map.kwh && (
                <div className="space-y-2.5">
                  <div className="flex flex-wrap items-center gap-4 text-xs">
                    <span className="inline-flex items-center gap-1.5 text-accent font-medium">
                      <CheckCircle2 className="w-4 h-4" />
                      {validation.validRows.length} valid rows ready
                    </span>
                    {validation.badRowCount > 0 && (
                      <span className="text-rose-700 font-medium">
                        {validation.badRowCount} malformed rows skipped
                      </span>
                    )}
                    {validation.outOfOrderCount > 0 && (
                      <span className="text-amber-700 font-medium">
                        {validation.outOfOrderCount} out-of-order timestamps (will auto-sort)
                      </span>
                    )}
                  </div>

                  {validation.errors.length > 0 && (
                    <div className="p-3 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-900 space-y-1 font-mono">
                      {validation.errors.map((err, i) => (
                        <div key={i}>{err}</div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </>
          )}
        </div>

        <div className="px-6 py-4 border-t border-line bg-slate-50/70 flex items-center justify-end gap-3">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 text-xs font-medium text-ink bg-surface border border-line rounded-lg hover:bg-slate-100 cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={handleConfirm}
            disabled={importing || validation.validRows.length === 0}
            className="px-4 py-2 text-xs font-medium text-white bg-accent rounded-lg hover:bg-accent-hover disabled:opacity-50 cursor-pointer"
          >
            {importing ? 'Importing & Retraining...' : `Import ${validation.validRows.length} Rows`}
          </button>
        </div>
      </div>
    </div>
  );
}
