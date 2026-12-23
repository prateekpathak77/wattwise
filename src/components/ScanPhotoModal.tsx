import { useState, type ChangeEvent } from 'react';
import { AlertCircle, Camera, CheckCircle2, FileText, Gauge, X } from 'lucide-react';
import { formatCurrency, type CurrencyCode, type GeminiScanResult, type Meter } from '../types/energy';

interface ScanPhotoModalProps {
  open: boolean;
  meter: Meter | null;
  getAuthToken: () => Promise<string>;
  onClose: () => void;
  onApplyTariff: (patch: { tariffPerKwh: number; currency?: CurrencyCode }) => Promise<void>;
  onLogCumulativeReading: (payload: {
    cumulativeKwh: number;
    voltage: number;
    current?: number;
    timestamp: string;
  }) => Promise<void>;
}

async function compressImageToBase64(file: File): Promise<{ mimeType: 'image/jpeg' | 'image/png' | 'image/webp'; base64Data: string; previewUrl: string }> {
  const previewUrl = URL.createObjectURL(file);
  const img = new Image();
  await new Promise<void>((resolve, reject) => {
    img.onload = () => resolve();
    img.onerror = () => reject(new Error('Could not decode selected image file.'));
    img.src = previewUrl;
  });

  const maxEdge = 1600;
  let { width, height } = img;
  if (width > maxEdge || height > maxEdge) {
    const ratio = Math.min(maxEdge / width, maxEdge / height);
    width = Math.round(width * ratio);
    height = Math.round(height * ratio);
  }

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Image processing unavailable in this browser.');
  ctx.drawImage(img, 0, 0, width, height);

  const dataUrl = canvas.toDataURL('image/jpeg', 0.85);
  const base64Data = dataUrl.split(',')[1] || '';
  return { mimeType: 'image/jpeg', base64Data, previewUrl };
}

export function ScanPhotoModal({
  open,
  meter,
  getAuthToken,
  onClose,
  onApplyTariff,
  onLogCumulativeReading,
}: ScanPhotoModalProps) {
  const [hint, setHint] = useState<'auto' | 'meter_display' | 'utility_bill'>('auto');
  const [previewUrl, setPreviewUrl] = useState('');
  const [scanning, setScanning] = useState(false);
  const [applying, setApplying] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState<GeminiScanResult | null>(null);

  if (!open || !meter) return null;

  const reset = () => {
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    setPreviewUrl('');
    setResult(null);
    setError('');
  };

  const handleClose = () => {
    reset();
    onClose();
  };

  const handleFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
      setError('Please upload a JPEG, PNG, or WebP photo.');
      return;
    }

    reset();
    setScanning(true);
    try {
      const compressed = await compressImageToBase64(file);
      setPreviewUrl(compressed.previewUrl);

      const token = await getAuthToken();
      const resp = await fetch('/api/ai/scan-meter-or-bill', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          mimeType: compressed.mimeType,
          base64Data: compressed.base64Data,
          hint,
        }),
      });
      const data = await resp.json();
      if (!resp.ok) {
        throw new Error(data.error || 'Could not scan photo.');
      }
      setResult(data as GeminiScanResult);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Scan failed.');
    } finally {
      setScanning(false);
    }
  };

  const handleApplyBillTariff = async () => {
    if (!result || result.effectiveTariffPerKwh === null) return;
    setApplying(true);
    try {
      await onApplyTariff({
        tariffPerKwh: result.effectiveTariffPerKwh,
        currency: result.currency || undefined,
      });
      handleClose();
    } finally {
      setApplying(false);
    }
  };

  const handleLogMeter = async () => {
    if (!result || result.cumulativeKwh === null) return;
    setApplying(true);
    try {
      await onLogCumulativeReading({
        cumulativeKwh: result.cumulativeKwh,
        voltage: result.voltage ?? 230,
        current: result.current ?? undefined,
        timestamp: new Date().toISOString(),
      });
      handleClose();
    } finally {
      setApplying(false);
    }
  };

  const deltaPreview =
    result?.cumulativeKwh !== null &&
    result?.cumulativeKwh !== undefined &&
    meter.lastCumulativeReading !== undefined &&
    result.cumulativeKwh >= meter.lastCumulativeReading
      ? result.cumulativeKwh - meter.lastCumulativeReading
      : null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/35 p-4">
      <div className="w-full max-w-xl bg-surface border border-line rounded-xl shadow-2xl overflow-hidden max-h-[90vh] flex flex-col">
        <div className="flex items-center justify-between px-6 py-4 border-b border-line">
          <div>
            <h3 className="text-base font-semibold text-ink">Scan Electricity Meter or Utility Bill</h3>
            <p className="text-xs text-muted mt-0.5">
              Upload a clear photo to extract cumulative kWh readings or calculate your real effective tariff
            </p>
          </div>
          <button
            type="button"
            aria-label="Close scanner modal"
            onClick={handleClose}
            className="p-1.5 text-muted hover:text-ink rounded-lg hover:bg-slate-100 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-6 overflow-y-auto space-y-5">
          {/* Document Hint Segmented Switch */}
          <div className="inline-flex items-center p-1 bg-slate-100 rounded-lg">
            {([
              ['auto', 'Auto-detect'],
              ['meter_display', 'Meter Display'],
              ['utility_bill', 'Utility Bill'],
            ] as const).map(([val, label]) => (
              <button
                key={val}
                type="button"
                onClick={() => setHint(val)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                  hint === val ? 'bg-surface text-ink shadow-xs' : 'text-muted hover:text-ink'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          {error && (
            <div className="flex items-start gap-2.5 p-3.5 rounded-lg bg-rose-50 border border-rose-200 text-rose-800 text-xs">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          {/* Upload Area */}
          <label className="flex flex-col items-center justify-center gap-2 border-2 border-dashed border-slate-300 rounded-xl p-6 text-center hover:border-accent hover:bg-teal-50/20 transition-colors cursor-pointer">
            {previewUrl ? (
              <img
                src={previewUrl}
                alt="Uploaded meter or bill preview"
                className="max-h-48 rounded-lg object-contain border border-line"
              />
            ) : (
              <>
                <Camera className="w-6 h-6 text-muted" />
                <span className="text-sm font-medium text-ink">Take or upload a photo</span>
                <span className="text-xs text-muted">JPEG, PNG, or WebP · Automatically compressed before reading</span>
              </>
            )}
            <input type="file" accept="image/jpeg,image/png,image/webp" capture="environment" onChange={handleFile} className="hidden" />
          </label>

          {scanning && (
            <div className="text-center text-xs text-muted py-2">
              Reading digits and billing details with Gemini Vision...
            </div>
          )}

          {result && (
            <div className="bg-slate-50 border border-line rounded-xl p-4 space-y-3 text-xs">
              <div className="flex items-center justify-between">
                <span className="inline-flex items-center gap-1.5 font-semibold text-ink">
                  {result.documentType === 'utility_bill' ? (
                    <FileText className="w-4 h-4 text-accent" />
                  ) : (
                    <Gauge className="w-4 h-4 text-accent" />
                  )}
                  {result.documentType === 'utility_bill'
                    ? 'Utility Bill Detected'
                    : result.documentType === 'meter_display'
                    ? 'Meter Display Detected'
                    : 'Unrecognized Document'}
                </span>
                <span className="text-muted capitalize">{result.confidence} confidence</span>
              </div>

              <p className="text-slate-700 leading-relaxed">{result.summary}</p>

              {result.documentType === 'meter_display' && (
                <div className="grid grid-cols-3 gap-3 pt-2 border-t border-line font-mono tabular-nums">
                  <div>
                    <div className="text-[11px] font-sans text-muted">Cumulative Reading</div>
                    <div className="text-sm font-semibold text-ink mt-0.5">
                      {result.cumulativeKwh !== null ? `${result.cumulativeKwh} kWh` : '—'}
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] font-sans text-muted">Voltage</div>
                    <div className="text-sm font-semibold text-ink mt-0.5">
                      {result.voltage !== null ? `${result.voltage} V` : '—'}
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] font-sans text-muted">Delta Used</div>
                    <div className="text-sm font-semibold text-accent mt-0.5">
                      {deltaPreview !== null ? `${deltaPreview.toFixed(2)} kWh` : 'Baseline set'}
                    </div>
                  </div>
                </div>
              )}

              {result.documentType === 'utility_bill' && (
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-2 border-t border-line font-mono tabular-nums">
                  <div>
                    <div className="text-[11px] font-sans text-muted">Provider</div>
                    <div className="text-xs font-sans font-semibold text-ink mt-0.5 truncate">
                      {result.providerName || '—'}
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] font-sans text-muted">Total Units</div>
                    <div className="text-sm font-semibold text-ink mt-0.5">
                      {result.totalBilledKwh !== null ? `${result.totalBilledKwh} kWh` : '—'}
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] font-sans text-muted">Bill Amount</div>
                    <div className="text-sm font-semibold text-ink mt-0.5">
                      {result.totalBillAmount !== null
                        ? formatCurrency(result.totalBillAmount, result.currency || meter.currency)
                        : '—'}
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] font-sans text-muted">Effective Rate</div>
                    <div className="text-sm font-semibold text-accent mt-0.5">
                      {result.effectiveTariffPerKwh !== null
                        ? `${formatCurrency(result.effectiveTariffPerKwh, result.currency || meter.currency)}/kWh`
                        : '—'}
                    </div>
                  </div>
                </div>
              )}

              {result.warnings.length > 0 && (
                <div className="p-2.5 rounded-lg bg-amber-50 border border-amber-200 text-amber-900 space-y-0.5">
                  {result.warnings.map((w, i) => (
                    <div key={i}>• {w}</div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>

        <div className="px-6 py-4 border-t border-line bg-slate-50/70 flex items-center justify-end gap-2.5">
          <button
            type="button"
            onClick={handleClose}
            className="px-4 py-2 text-xs font-medium text-ink bg-surface border border-line rounded-lg hover:bg-slate-100 cursor-pointer"
          >
            Close
          </button>

          {result?.documentType === 'meter_display' && result.cumulativeKwh !== null && (
            <button
              type="button"
              disabled={applying}
              onClick={() => void handleLogMeter()}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-accent rounded-lg hover:bg-accent-hover disabled:opacity-50 cursor-pointer"
            >
              <CheckCircle2 className="w-3.5 h-3.5" />
              {applying ? 'Saving...' : deltaPreview !== null ? 'Log Delta Usage' : 'Save Baseline Dial Reading'}
            </button>
          )}

          {result?.documentType === 'utility_bill' && result.effectiveTariffPerKwh !== null && (
            <button
              type="button"
              disabled={applying}
              onClick={() => void handleApplyBillTariff()}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-accent rounded-lg hover:bg-accent-hover disabled:opacity-50 cursor-pointer"
            >
              <CheckCircle2 className="w-3.5 h-3.5" />
              {applying ? 'Updating...' : 'Apply Real Tariff to Meter'}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
