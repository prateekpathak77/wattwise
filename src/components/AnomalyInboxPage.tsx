import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Eye,
  Search,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import {
  formatCurrency,
  type AlertStatus,
  type AnomalyAlert,
  type Meter,
  type Reading,
} from '../types/energy';

interface AnomalyInboxPageProps {
  meter: Meter | null;
  alerts: AnomalyAlert[];
  readings: Reading[];
  executiveSummary: string;
  analyzingAi: boolean;
  selectedAlertId: string | null;
  onSelectAlert: (id: string | null) => void;
  onRunAiDetective: () => void;
  onUpdateAlert: (alertId: string, patch: { status?: AlertStatus; userNote?: string }) => Promise<void>;
  onDeleteAlert: (alertId: string) => Promise<void>;
}

const SEVERITY_STYLES: Record<'low' | 'medium' | 'high', string> = {
  high: 'text-rose-700',
  medium: 'text-amber-700',
  low: 'text-slate-600',
};

const STATUS_LABELS: Record<AlertStatus, string> = {
  open: 'Open',
  acknowledged: 'Acknowledged',
  resolved: 'Resolved',
};

export function AnomalyInboxPage({
  meter,
  alerts,
  readings,
  executiveSummary,
  analyzingAi,
  selectedAlertId,
  onSelectAlert,
  onRunAiDetective,
  onUpdateAlert,
  onDeleteAlert,
}: AnomalyInboxPageProps) {
  const [statusFilter, setStatusFilter] = useState<'all' | AlertStatus>('all');
  const [severityFilter, setSeverityFilter] = useState<'all' | 'low' | 'medium' | 'high'>('all');
  const [queryText, setQueryText] = useState('');
  const [noteDraft, setNoteDraft] = useState('');
  const [savingNote, setSavingNote] = useState(false);

  const selectedAlert = useMemo(
    () => alerts.find((a) => a.id === selectedAlertId) || null,
    [alerts, selectedAlertId],
  );

  const linkedReading = useMemo(() => {
    if (!selectedAlert) return null;
    return readings.find((r) => r.id === selectedAlert.readingId) || null;
  }, [selectedAlert, readings]);

  useEffect(() => {
    setNoteDraft(selectedAlert?.userNote || '');
  }, [selectedAlert?.id, selectedAlert?.userNote]);

  const filteredAlerts = useMemo(() => {
    const q = queryText.trim().toLowerCase();
    return alerts.filter((a) => {
      if (statusFilter !== 'all' && a.status !== statusFilter) return false;
      if (severityFilter !== 'all' && a.severity !== severityFilter) return false;
      if (q) {
        const hay = `${a.clusterLabel} ${a.summary} ${a.probableCause} ${a.userNote}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [alerts, statusFilter, severityFilter, queryText]);

  const flaggedReadingsCount = useMemo(
    () => readings.filter((r) => r.anomalyFlag).length,
    [readings],
  );

  const handleSaveNote = async () => {
    if (!selectedAlert) return;
    setSavingNote(true);
    try {
      await onUpdateAlert(selectedAlert.id, { userNote: noteDraft });
    } finally {
      setSavingNote(false);
    }
  };

  if (!meter) {
    return (
      <div className="bg-surface border border-line rounded-xl p-10 text-center text-sm text-muted">
        Select or create a meter to inspect anomaly alerts.
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {/* Header & AI Detective Bar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-lg font-semibold text-ink tracking-tight">Anomaly Inbox</h2>
          <p className="text-xs text-muted mt-0.5">
            {alerts.length} saved alert{alerts.length === 1 ? '' : 's'} · {flaggedReadingsCount} statistical outlier
            {flaggedReadingsCount === 1 ? '' : 's'} detected in current series
          </p>
        </div>

        <button
          type="button"
          onClick={onRunAiDetective}
          disabled={analyzingAi || flaggedReadingsCount === 0}
          className="inline-flex items-center justify-center gap-2 px-4 py-2 bg-accent text-white text-sm font-medium rounded-lg hover:bg-accent-hover transition-colors disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Sparkles className="w-4 h-4" />
          {analyzingAi ? 'Running AI Diagnosis...' : 'Detect & Explain Anomalies'}
        </button>
      </div>

      {/* Executive AI Summary */}
      {executiveSummary && (
        <div className="bg-teal-50/70 border border-teal-200/80 rounded-xl p-4 sm:p-5">
          <div className="text-xs font-semibold text-teal-900 mb-1">Latest Diagnostic Summary</div>
          <p className="text-sm text-teal-950/90 leading-relaxed">{executiveSummary}</p>
        </div>
      )}

      {/* Filter Toolbar */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex items-center p-1 bg-slate-100 rounded-lg">
            {(['all', 'open', 'acknowledged', 'resolved'] as const).map((st) => (
              <button
                key={st}
                type="button"
                onClick={() => setStatusFilter(st)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  statusFilter === st
                    ? 'bg-surface text-ink shadow-xs'
                    : 'text-muted hover:text-ink'
                }`}
              >
                {st === 'all' ? 'All' : STATUS_LABELS[st]}
              </button>
            ))}
          </div>

          <select
            aria-label="Filter by severity"
            value={severityFilter}
            onChange={(e) => setSeverityFilter(e.target.value as 'all' | 'low' | 'medium' | 'high')}
            className="px-3 py-2 bg-surface border border-line rounded-lg text-xs font-medium text-ink focus:border-accent"
          >
            <option value="all">All Severities</option>
            <option value="high">High Severity</option>
            <option value="medium">Medium Severity</option>
            <option value="low">Low Severity</option>
          </select>
        </div>

        <div className="relative w-full md:w-72">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={queryText}
            onChange={(e) => setQueryText(e.target.value)}
            placeholder="Search causes or notes..."
            className="w-full pl-9 pr-3 py-2 bg-surface border border-line rounded-lg text-xs text-ink placeholder:text-slate-400 focus:border-accent"
          />
        </div>
      </div>

      {/* Table / Empty State */}
      {filteredAlerts.length === 0 ? (
        <div className="bg-surface border border-line rounded-xl p-10 text-center">
          <AlertTriangle className="w-6 h-6 text-slate-400 mx-auto mb-3" />
          <div className="text-sm font-medium text-ink mb-1">
            {alerts.length === 0 ? 'No AI anomaly alerts generated yet' : 'No alerts match these filters'}
          </div>
          <p className="text-xs text-muted max-w-md mx-auto">
            {alerts.length === 0
              ? 'Click "Detect & Explain Anomalies" to cluster flagged meter spikes into root causes, estimate excess cost, and generate remediation steps.'
              : 'Try broadening your status, severity, or search filter.'}
          </p>
        </div>
      ) : (
        <div className="bg-surface border border-line rounded-xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-line bg-slate-50/70 text-[11px] font-semibold text-muted">
                  <th className="py-3 px-4">Incident & Root Cause</th>
                  <th className="py-3 px-4 whitespace-nowrap">Detected</th>
                  <th className="py-3 px-4 whitespace-nowrap">Severity</th>
                  <th className="py-3 px-4 text-right whitespace-nowrap">Excess kWh</th>
                  <th className="py-3 px-4 text-right whitespace-nowrap">Cost Impact</th>
                  <th className="py-3 px-4 whitespace-nowrap">Status</th>
                  <th className="py-3 px-4 text-right whitespace-nowrap">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line text-sm">
                {filteredAlerts.map((alert) => {
                  const isSelected = alert.id === selectedAlertId;
                  return (
                    <tr
                      key={alert.id}
                      onClick={() => onSelectAlert(alert.id)}
                      className={`transition-colors cursor-pointer ${
                        isSelected ? 'bg-teal-50/50' : 'hover:bg-slate-50/80'
                      }`}
                    >
                      <td className="py-3.5 px-4 max-w-md">
                        <div className="font-medium text-ink leading-snug">{alert.summary}</div>
                        <div className="text-xs text-muted mt-0.5 truncate">
                          {alert.clusterLabel}
                          {alert.userNote ? ` · Note saved` : ''}
                        </div>
                      </td>
                      <td className="py-3.5 px-4 text-xs font-mono text-muted whitespace-nowrap">
                        {new Date(alert.detectedAt).toLocaleString([], {
                          month: 'short',
                          day: 'numeric',
                          hour: '2-digit',
                          minute: '2-digit',
                          hour12: false,
                        })}
                      </td>
                      <td className={`py-3.5 px-4 text-xs font-semibold capitalize whitespace-nowrap ${SEVERITY_STYLES[alert.severity]}`}>
                        {alert.severity}
                      </td>
                      <td className="py-3.5 px-4 text-right font-mono tabular-nums text-xs text-ink whitespace-nowrap">
                        {alert.excessKwh > 0 ? `+${alert.excessKwh.toFixed(2)}` : alert.excessKwh.toFixed(2)}
                      </td>
                      <td className="py-3.5 px-4 text-right font-mono tabular-nums text-xs font-medium text-ink whitespace-nowrap">
                        {formatCurrency(alert.estimatedExtraCost, meter.currency)}
                      </td>
                      <td className="py-3.5 px-4 text-xs text-muted whitespace-nowrap">
                        {STATUS_LABELS[alert.status]}
                      </td>
                      <td className="py-3.5 px-4 text-right whitespace-nowrap">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onSelectAlert(alert.id);
                          }}
                          className="inline-flex items-center gap-1 text-xs font-medium text-accent hover:text-accent-hover cursor-pointer"
                        >
                          <Eye className="w-3.5 h-3.5" />
                          Inspect
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Slide-Over Investigation Drawer */}
      {selectedAlert && (
        <div className="fixed inset-0 z-50 flex justify-end bg-slate-950/30">
          <div className="w-full max-w-lg bg-surface h-full shadow-2xl border-l border-line flex flex-col">
            <div className="flex items-start justify-between gap-4 px-6 py-5 border-b border-line">
              <div>
                <div className="flex items-center gap-2 text-xs text-muted mb-1">
                  <span className={`font-semibold capitalize ${SEVERITY_STYLES[selectedAlert.severity]}`}>
                    {selectedAlert.severity} severity
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>{selectedAlert.clusterLabel}</span>
                </div>
                <h3 className="text-base font-semibold text-ink leading-snug">{selectedAlert.summary}</h3>
              </div>
              <button
                type="button"
                aria-label="Close investigation drawer"
                onClick={() => onSelectAlert(null)}
                className="p-1.5 text-muted hover:text-ink rounded-lg hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto px-6 py-5 space-y-6">
              {/* Impact Figures */}
              <div className="grid grid-cols-3 gap-3 pb-5 border-b border-line">
                <div>
                  <div className="text-[11px] text-muted">Excess Usage</div>
                  <div className="text-lg font-semibold font-mono tabular-nums text-ink mt-0.5">
                    {selectedAlert.excessKwh > 0 ? '+' : ''}
                    {selectedAlert.excessKwh.toFixed(2)} <span className="text-xs font-normal text-muted">kWh</span>
                  </div>
                </div>
                <div>
                  <div className="text-[11px] text-muted">Extra Cost</div>
                  <div className="text-lg font-semibold font-mono tabular-nums text-rose-700 mt-0.5">
                    {formatCurrency(selectedAlert.estimatedExtraCost, meter.currency)}
                  </div>
                </div>
                <div>
                  <div className="text-[11px] text-muted">Status</div>
                  <div className="text-sm font-semibold text-ink mt-1.5">
                    {STATUS_LABELS[selectedAlert.status]}
                  </div>
                </div>
              </div>

              {/* Linked Reading Telemetry */}
              {linkedReading && (
                <div>
                  <h4 className="text-xs font-semibold text-ink mb-2.5">Primary Trigger Telemetry</h4>
                  <div className="grid grid-cols-2 gap-x-6 gap-y-2 text-xs font-mono tabular-nums bg-slate-50 rounded-lg p-3.5">
                    <div className="flex justify-between">
                      <span className="text-muted font-sans">Actual</span>
                      <span className="text-ink font-medium">{linkedReading.kwh.toFixed(2)} kWh</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-muted font-sans">Predicted</span>
                      <span className="text-accent font-medium">{linkedReading.predictedKwh.toFixed(2)} kWh</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-muted font-sans">Z-Score</span>
                      <span className="text-rose-700 font-semibold">{linkedReading.zScore.toFixed(2)}σ</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-muted font-sans">Confidence</span>
                      <span className="text-ink">{linkedReading.anomalyScore}%</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-muted font-sans">Voltage</span>
                      <span className="text-ink">{linkedReading.voltage.toFixed(1)} V</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-muted font-sans">Ambient</span>
                      <span className="text-ink">{linkedReading.ambientTempC.toFixed(1)} °C</span>
                    </div>
                  </div>
                </div>
              )}

              {/* Root-Cause Diagnosis */}
              <div>
                <h4 className="text-xs font-semibold text-ink mb-2">Probable Root Cause</h4>
                <p className="text-sm text-slate-700 leading-relaxed">{selectedAlert.probableCause}</p>
              </div>

              {/* Recommended Steps */}
              {selectedAlert.recommendedSteps.length > 0 && (
                <div>
                  <h4 className="text-xs font-semibold text-ink mb-2.5">Recommended Remediation</h4>
                  <ol className="space-y-2 text-sm text-slate-700">
                    {selectedAlert.recommendedSteps.map((step, i) => (
                      <li key={i} className="flex items-start gap-2.5 leading-snug">
                        <span className="text-xs font-mono font-semibold text-accent mt-0.5 shrink-0">
                          {i + 1}.
                        </span>
                        <span>{step}</span>
                      </li>
                    ))}
                  </ol>
                </div>
              )}

              {/* Persisted User Investigation Note */}
              <div>
                <label htmlFor="alert-note" className="block text-xs font-semibold text-ink mb-2">
                  Investigation Note
                </label>
                <textarea
                  id="alert-note"
                  rows={3}
                  maxLength={1500}
                  value={noteDraft}
                  onChange={(e) => setNoteDraft(e.target.value)}
                  placeholder="Record breaker inspection results, HVAC schedule fixes, or utility ticket numbers..."
                  className="w-full px-3.5 py-2.5 bg-surface border border-line rounded-lg text-sm text-ink placeholder:text-slate-400 focus:border-accent"
                />
                <div className="flex items-center justify-between mt-2">
                  <span className="text-[11px] text-muted font-mono">{noteDraft.length}/1500</span>
                  <button
                    type="button"
                    onClick={handleSaveNote}
                    disabled={savingNote || noteDraft === selectedAlert.userNote}
                    className="px-3.5 py-1.5 bg-slate-900 text-white text-xs font-medium rounded-lg hover:bg-slate-800 disabled:opacity-40 cursor-pointer"
                  >
                    {savingNote ? 'Saving...' : 'Save Note'}
                  </button>
                </div>
              </div>
            </div>

            {/* Footer Action Buttons */}
            <div className="px-6 py-4 border-t border-line bg-slate-50/70 flex flex-wrap items-center justify-between gap-2.5">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => onUpdateAlert(selectedAlert.id, { status: 'open' })}
                  className={`px-3 py-2 text-xs font-medium rounded-lg border transition-colors cursor-pointer ${
                    selectedAlert.status === 'open'
                      ? 'bg-slate-900 text-white border-slate-900'
                      : 'bg-surface text-ink border-line hover:bg-slate-100'
                  }`}
                >
                  Open
                </button>
                <button
                  type="button"
                  aria-label="Delete alert"
                  onClick={() => void onDeleteAlert(selectedAlert.id)}
                  className="p-2 text-muted hover:text-rose-700 hover:bg-rose-50 rounded-lg transition-colors cursor-pointer"
                  title="Delete alert"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => onUpdateAlert(selectedAlert.id, { status: 'acknowledged' })}
                  className={`px-3.5 py-2 text-xs font-medium rounded-lg border transition-colors cursor-pointer ${
                    selectedAlert.status === 'acknowledged'
                      ? 'bg-amber-600 text-white border-amber-600'
                      : 'bg-surface text-ink border-line hover:bg-slate-100'
                  }`}
                >
                  Acknowledge
                </button>
                <button
                  type="button"
                  onClick={() => onUpdateAlert(selectedAlert.id, { status: 'resolved' })}
                  className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg transition-colors cursor-pointer ${
                    selectedAlert.status === 'resolved'
                      ? 'bg-accent text-white'
                      : 'bg-accent text-white hover:bg-accent-hover'
                  }`}
                >
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  Resolve
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
