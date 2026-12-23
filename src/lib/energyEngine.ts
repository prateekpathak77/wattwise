import type { AnomalySeverity, ModelRecord, RawReadingInput, Reading } from '../types/energy';

export const FEATURE_NAMES = [
  'lag1',
  'lag24',
  'lag168',
  'hourSin',
  'hourCos',
  'dowSin',
  'dowCos',
  'isWeekend',
  'isPeakHour',
  'tempDelta',
] as const;

export type FeatureName = (typeof FEATURE_NAMES)[number];

export const FEATURE_LABELS: Record<FeatureName, string> = {
  lag1: 'Prior Hour (t-1)',
  lag24: 'Same Hour Yesterday (t-24)',
  lag168: 'Same Hour Last Week (t-168)',
  hourSin: 'Hour Cycle (sin)',
  hourCos: 'Hour Cycle (cos)',
  dowSin: 'Day Cycle (sin)',
  dowCos: 'Day Cycle (cos)',
  isWeekend: 'Weekend Indicator',
  isPeakHour: 'Peak Tariff Window',
  tempDelta: 'Cooling Delta (°C)',
};

export function isPeakHourCheck(date: Date): boolean {
  const h = date.getHours();
  return (h >= 9 && h < 12) || (h >= 17 && h < 22);
}

export function isWeekendCheck(date: Date): boolean {
  const d = date.getDay();
  return d === 0 || d === 6;
}

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
}

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = (sorted.length - 1) * p;
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  if (lo === hi) return sorted[lo];
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (idx - lo);
}

export function computeRobustStats(values: number[]): {
  mean: number;
  std: number;
  mad: number;
  iqr: number;
  q1: number;
  q3: number;
} {
  if (values.length === 0) {
    return { mean: 0, std: 0.5, mad: 0.3, iqr: 0.5, q1: 0, q3: 0.5 };
  }
  const mean = values.reduce((a, b) => a + b, 0) / values.length;
  const variance = values.reduce((acc, v) => acc + (v - mean) ** 2, 0) / Math.max(1, values.length - 1);
  const std = Math.sqrt(variance);
  const med = median(values);
  const absDevs = values.map((v) => Math.abs(v - med));
  const mad = median(absDevs);
  const sorted = [...values].sort((a, b) => a - b);
  const q1 = percentile(sorted, 0.25);
  const q3 = percentile(sorted, 0.75);
  const iqr = q3 - q1;
  return { mean, std, mad, iqr, q1, q3 };
}

/**
 * Solves A * x = b using Gaussian elimination with partial pivoting.
 */
function solveLinearSystem(A: number[][], b: number[]): number[] {
  const n = A.length;
  const M = A.map((row, i) => [...row, b[i]]);

  for (let col = 0; col < n; col++) {
    let pivotRow = col;
    let maxAbs = Math.abs(M[col][col]);
    for (let r = col + 1; r < n; r++) {
      const val = Math.abs(M[r][col]);
      if (val > maxAbs) {
        maxAbs = val;
        pivotRow = r;
      }
    }
    if (pivotRow !== col) {
      const tmp = M[col];
      M[col] = M[pivotRow];
      M[pivotRow] = tmp;
    }
    const diag = M[col][col];
    if (Math.abs(diag) < 1e-10) {
      M[col][col] = 1e-10;
    }
    for (let r = col + 1; r < n; r++) {
      const factor = M[r][col] / M[col][col];
      for (let c = col; c <= n; c++) {
        M[r][c] -= factor * M[col][c];
      }
    }
  }

  const x = new Array(n).fill(0);
  for (let r = n - 1; r >= 0; r--) {
    let sum = M[r][n];
    for (let c = r + 1; c < n; c++) {
      sum -= M[r][c] * x[c];
    }
    x[r] = sum / (Math.abs(M[r][r]) < 1e-10 ? 1e-10 : M[r][r]);
  }
  return x;
}

/**
 * Fits standardized Ridge Regression: (X^T X + lambda * I) beta = X^T y
 * Intercept is unpenalized and coefficients are converted back to raw scale.
 */
function fitRidge(
  X: number[][],
  y: number[],
  lambda = 2.0,
): { weights: number[]; intercept: number } {
  const n = X.length;
  const p = FEATURE_NAMES.length;
  if (n < 6) {
    const meanY = n > 0 ? y.reduce((a, b) => a + b, 0) / n : 1.5;
    return { weights: new Array(p).fill(0), intercept: round(meanY, 4) };
  }

  // Standardize features
  const means = new Array(p).fill(0);
  const stds = new Array(p).fill(0);
  for (let j = 0; j < p; j++) {
    let s = 0;
    for (let i = 0; i < n; i++) s += X[i][j];
    means[j] = s / n;
    let v = 0;
    for (let i = 0; i < n; i++) v += (X[i][j] - means[j]) ** 2;
    stds[j] = Math.sqrt(v / Math.max(1, n - 1));
    if (stds[j] < 1e-6) stds[j] = 1;
  }

  const meanY = y.reduce((a, b) => a + b, 0) / n;

  // Build X^T X + lambda I
  const XtX: number[][] = Array.from({ length: p }, () => new Array(p).fill(0));
  const Xty: number[] = new Array(p).fill(0);

  for (let i = 0; i < n; i++) {
    const yi = y[i] - meanY;
    const zRow = new Array(p);
    for (let j = 0; j < p; j++) {
      zRow[j] = (X[i][j] - means[j]) / stds[j];
      Xty[j] += zRow[j] * yi;
    }
    for (let j = 0; j < p; j++) {
      for (let k = j; k < p; k++) {
        XtX[j][k] += zRow[j] * zRow[k];
      }
    }
  }

  for (let j = 0; j < p; j++) {
    for (let k = 0; k < j; k++) {
      XtX[j][k] = XtX[k][j];
    }
    XtX[j][j] += lambda;
  }

  const betaZ = solveLinearSystem(XtX, Xty);

  // Convert back to original feature scale
  const weights = new Array(p).fill(0);
  let intercept = meanY;
  for (let j = 0; j < p; j++) {
    weights[j] = betaZ[j] / stds[j];
    intercept -= weights[j] * means[j];
  }

  return { weights, intercept };
}

function round(val: number, decimals = 3): number {
  const f = 10 ** decimals;
  return Math.round(val * f) / f;
}

function buildFeatureVector(
  sorted: RawReadingInput[],
  idx: number,
  baselineTempC: number,
  globalMeanKwh: number,
): { vector: number[]; isWeekend: boolean; isPeakHour: boolean } {
  const r = sorted[idx];
  const d = new Date(r.timestamp);
  const hour = d.getHours() + d.getMinutes() / 60;
  const dow = d.getDay();

  // Lag lookup by index (approx hourly; robust fallback when series has gaps)
  const lag1 = idx >= 1 ? sorted[idx - 1].kwh : globalMeanKwh;
  const lag24 = idx >= 24 ? sorted[idx - 24].kwh : idx >= 1 ? sorted[Math.max(0, idx - 1)].kwh : globalMeanKwh;
  const lag168 = idx >= 168 ? sorted[idx - 168].kwh : lag24;

  const isWeekend = isWeekendCheck(d);
  const isPeakHour = isPeakHourCheck(d);
  const tempDelta = Math.max(-10, r.ambientTempC - baselineTempC);

  const vector = [
    lag1,
    lag24,
    lag168,
    Math.sin((2 * Math.PI * hour) / 24),
    Math.cos((2 * Math.PI * hour) / 24),
    Math.sin((2 * Math.PI * dow) / 7),
    Math.cos((2 * Math.PI * dow) / 7),
    isWeekend ? 1 : 0,
    isPeakHour ? 1 : 0,
    tempDelta,
  ];

  return { vector, isWeekend, isPeakHour };
}

function predictFromWeights(vector: number[], weights: number[], intercept: number): number {
  let pred = intercept;
  for (let j = 0; j < vector.length; j++) {
    pred += weights[j] * vector[j];
  }
  return Math.max(0.05, pred);
}

/**
 * Full two-pass robust Ridge regression training and anomaly scoring pipeline.
 */
export function trainAndScoreReadings(
  rawReadings: RawReadingInput[],
  meterId: string,
  baselineTempC = 24,
  zThreshold = 2.5,
  existingModelId?: string,
): { model: ModelRecord; scoredReadings: Reading[] } {
  const nowIso = new Date().toISOString();
  const sorted = [...rawReadings].sort(
    (a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime(),
  );

  const n = sorted.length;
  const globalMeanKwh = n > 0 ? sorted.reduce((acc, r) => acc + r.kwh, 0) / n : 1.5;

  const featuresMeta = sorted.map((_, idx) =>
    buildFeatureVector(sorted, idx, baselineTempC, globalMeanKwh),
  );
  const X = featuresMeta.map((f) => f.vector);
  const y = sorted.map((r) => r.kwh);

  // Use rows after initial warmup when possible for lag stability
  const startIdx = n >= 48 ? 24 : 0;
  const trainX = X.slice(startIdx);
  const trainY = y.slice(startIdx);

  // Pass 1: Initial Ridge fit
  const pass1 = fitRidge(trainX, trainY, 2.5);
  const pass1Res = trainX.map((row, i) => trainY[i] - predictFromWeights(row, pass1.weights, pass1.intercept));
  const stats1 = computeRobustStats(pass1Res);
  const robustScale1 = Math.max(0.15, 1.4826 * stats1.mad, stats1.std * 0.5);

  // Pass 2: Robust refit excluding severe spikes so baseline is uncontaminated
  const cleanX: number[][] = [];
  const cleanY: number[] = [];
  for (let i = 0; i < trainX.length; i++) {
    if (Math.abs(pass1Res[i]) <= 3.0 * robustScale1) {
      cleanX.push(trainX[i]);
      cleanY.push(trainY[i]);
    }
  }

  const finalFit = cleanX.length >= 12 ? fitRidge(cleanX, cleanY, 2.5) : pass1;

  // Compute predictions and residuals across all readings
  const predictions = X.map((row) => predictFromWeights(row, finalFit.weights, finalFit.intercept));
  const residuals = y.map((val, i) => val - predictions[i]);

  // Metrics on clean evaluation window (or all if small)
  const evalResiduals = residuals.slice(startIdx);
  const evalY = y.slice(startIdx);
  const evalMeanY = evalY.length > 0 ? evalY.reduce((a, b) => a + b, 0) / evalY.length : globalMeanKwh;
  const ssTot = evalY.reduce((acc, v) => acc + (v - evalMeanY) ** 2, 0);
  const ssRes = evalResiduals.reduce((acc, r) => acc + r ** 2, 0);
  const rmse = Math.sqrt(ssRes / Math.max(1, evalResiduals.length));
  const mae = evalResiduals.reduce((acc, r) => acc + Math.abs(r), 0) / Math.max(1, evalResiduals.length);
  const r2 = ssTot > 1e-6 ? Math.max(-1, Math.min(0.999, 1 - ssRes / ssTot)) : 0;

  const resStats = computeRobustStats(evalResiduals);
  const globalRobustStd = Math.max(0.18, 1.4826 * resStats.mad, resStats.std * 0.6);
  const iqrFenceHigh = resStats.q3 + 1.8 * Math.max(resStats.iqr, 0.2);
  const iqrFenceLow = resStats.q1 - 1.8 * Math.max(resStats.iqr, 0.2);

  // Score every reading with rolling z-score + MAD/IQR robustness checks
  const windowSize = 24;
  const scoredReadings: Reading[] = sorted.map((r, i) => {
    const windowStart = Math.max(0, i - windowSize);
    const windowRes = residuals.slice(windowStart, Math.max(windowStart + 1, i));
    const wStats = windowRes.length >= 6 ? computeRobustStats(windowRes) : resStats;
    const effectiveStd = Math.max(globalRobustStd * 0.75, Math.min(globalRobustStd * 1.4, wStats.std || globalRobustStd), 0.18);

    const pred = predictions[i];
    const res = residuals[i];
    const zScore = res / effectiveStd;
    const absZ = Math.abs(zScore);
    const exceedsIqr = res > iqrFenceHigh * 1.25 || res < iqrFenceLow * 1.25;

    const dynamicThreshold = Math.max(0.65, pred * 0.35, zThreshold * effectiveStd);
    const anomalyFlag = absZ >= zThreshold || (exceedsIqr && Math.abs(res) > dynamicThreshold * 0.85);

    let anomalySeverity: AnomalySeverity = 'none';
    if (anomalyFlag) {
      if (absZ >= zThreshold + 2.0 || (res > pred * 0.85 && res > 1.8)) {
        anomalySeverity = 'high';
      } else if (absZ >= zThreshold + 0.85 || Math.abs(res) > pred * 0.5) {
        anomalySeverity = 'medium';
      } else {
        anomalySeverity = 'low';
      }
    }

    // Confidence score (0..100) from z-score + IQR confirmation
    const rawConf = (absZ / (zThreshold + 2.2)) * 82 + (exceedsIqr ? 18 : 0);
    const anomalyScore = Math.round(Math.max(0, Math.min(100, anomalyFlag ? Math.max(42, rawConf) : Math.min(39, rawConf))));

    let anomalyReason = 'Within expected regression band';
    if (anomalyFlag) {
      const dir = res > 0 ? 'above' : 'below';
      const pct = pred > 0.05 ? Math.round((Math.abs(res) / pred) * 100) : 0;
      const meta = featuresMeta[i];
      const ctxParts: string[] = [];
      if (meta.isPeakHour) ctxParts.push('peak tariff');
      if (meta.isWeekend) ctxParts.push('weekend');
      if (r.ambientTempC - baselineTempC >= 8) ctxParts.push(`high ambient (${r.ambientTempC.toFixed(1)}°C)`);
      const ctxSuffix = ctxParts.length > 0 ? ` during ${ctxParts.join(', ')}` : '';
      anomalyReason = `${Math.abs(res).toFixed(2)} kWh (${pct}%) ${dir} forecast · z=${zScore >= 0 ? '+' : ''}${zScore.toFixed(2)}${ctxSuffix}`;
    }

    const id = r.id || `r_${Date.parse(r.timestamp)}_${i}`;

    return {
      id,
      meterId,
      timestamp: new Date(r.timestamp).toISOString(),
      kwh: round(r.kwh, 3),
      voltage: round(r.voltage, 1),
      current: round(r.current, 2),
      ambientTempC: round(r.ambientTempC, 1),
      isWeekend: featuresMeta[i].isWeekend,
      isPeakHour: featuresMeta[i].isPeakHour,
      predictedKwh: round(pred, 3),
      residualKwh: round(res, 3),
      zScore: round(zScore, 2),
      anomalyScore,
      anomalyFlag,
      anomalySeverity,
      anomalyReason,
      createdAt: nowIso,
    };
  });

  const featureWeights: Record<string, number> = {};
  FEATURE_NAMES.forEach((name, idx) => {
    featureWeights[name] = round(finalFit.weights[idx], 4);
  });

  const model: ModelRecord = {
    id: existingModelId || `model_${meterId}`,
    meterId,
    trainedAt: nowIso,
    featureWeights,
    intercept: round(finalFit.intercept, 4),
    rollingMean: round(resStats.mean, 4),
    rollingStd: round(globalRobustStd, 4),
    mad: round(resStats.mad, 4),
    iqr: round(resStats.iqr, 4),
    rmse: round(rmse, 3),
    mae: round(mae, 3),
    r2: round(r2, 3),
    sampleCount: n,
    zThreshold,
    createdAt: nowIso,
  };

  return { model, scoredReadings };
}

/**
 * Predicts a single reading using a persisted model (for instant previews & manual entry).
 */
export function predictSingleReading(
  model: ModelRecord,
  input: {
    timestamp: string;
    ambientTempC: number;
    lag1Kwh: number;
    lag24Kwh: number;
    lag168Kwh?: number;
  },
  baselineTempC: number,
): number {
  const d = new Date(input.timestamp);
  const hour = d.getHours() + d.getMinutes() / 60;
  const dow = d.getDay();
  const values: Record<FeatureName, number> = {
    lag1: input.lag1Kwh,
    lag24: input.lag24Kwh,
    lag168: input.lag168Kwh ?? input.lag24Kwh,
    hourSin: Math.sin((2 * Math.PI * hour) / 24),
    hourCos: Math.cos((2 * Math.PI * hour) / 24),
    dowSin: Math.sin((2 * Math.PI * dow) / 7),
    dowCos: Math.cos((2 * Math.PI * dow) / 7),
    isWeekend: isWeekendCheck(d) ? 1 : 0,
    isPeakHour: isPeakHourCheck(d) ? 1 : 0,
    tempDelta: Math.max(-10, input.ambientTempC - baselineTempC),
  };

  let pred = model.intercept;
  for (const name of FEATURE_NAMES) {
    pred += (model.featureWeights[name] ?? 0) * values[name];
  }
  return round(Math.max(0.05, pred), 3);
}

/**
 * Generates deterministic-seeded pseudo-random numbers for reproducible realistic data.
 */
function createRng(seed: number) {
  let s = seed % 2147483647;
  if (s <= 0) s += 2147483646;
  return () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };
}

/**
 * Generates realistic hourly electricity telemetry (30 days = 720 readings)
 * featuring daily curves, weekend drops, heatwave spikes, phantom standby drift,
 * and clearly injected anomalies.
 */
export function generateRealisticSeedData(
  meterId: string,
  days = 30,
  baselineTempC = 24,
): RawReadingInput[] {
  const rng = createRng(meterId.split('').reduce((acc, ch) => acc + ch.charCodeAt(0) * 31, 4219));
  const totalHours = days * 24;
  const end = new Date();
  end.setMinutes(0, 0, 0);
  const startMs = end.getTime() - (totalHours - 1) * 3600 * 1000;

  const readings: RawReadingInput[] = [];

  for (let i = 0; i < totalHours; i++) {
    const ts = new Date(startMs + i * 3600 * 1000);
    const hour = ts.getHours();
    const dayIndex = Math.floor(i / 24);
    const isWeekend = isWeekendCheck(ts);

    // Ambient temperature: diurnal wave + heatwave around days 19–22
    const diurnalTemp = 6.5 * Math.sin(((hour - 9) * Math.PI) / 12);
    const heatwave = dayIndex >= days - 11 && dayIndex <= days - 8 ? 5.8 : 0;
    const ambientTempC = baselineTempC + 2.5 + diurnalTemp + heatwave + (rng() - 0.5) * 1.6;

    // Realistic commercial/office daily load profile (kWh per hour)
    let baseLoad = 0.85; // standby
    if (hour >= 6 && hour < 9) baseLoad = 1.6 + (hour - 6) * 0.7;
    else if (hour >= 9 && hour < 12) baseLoad = 3.6 + rng() * 0.35;
    else if (hour >= 12 && hour < 14) baseLoad = 3.1 + rng() * 0.25;
    else if (hour >= 14 && hour < 17) baseLoad = 3.9 + rng() * 0.4;
    else if (hour >= 17 && hour < 21) baseLoad = 2.9 - (hour - 17) * 0.35;
    else if (hour >= 21 && hour < 23) baseLoad = 1.25;

    if (isWeekend) {
      baseLoad *= hour >= 9 && hour < 20 ? 0.48 : 0.78;
    }

    // Cooling load sensitivity
    const coolingKwh = Math.max(0, ambientTempC - baselineTempC) * (isWeekend ? 0.06 : 0.14);
    // Gradual phantom standby creep in last 5 days
    const standbyCreep = dayIndex >= days - 5 && hour < 6 ? 0.32 : 0;

    let kwh = Math.max(0.35, baseLoad + coolingKwh + standbyCreep + (rng() - 0.5) * 0.28);
    let voltage = 231 - (kwh > 4.2 ? 3.5 : 0) + (rng() - 0.5) * 2.4;

    // Inject realistic anomalies across the timeline (guaranteed visible in 7d & 30d views)
    const hoursFromEnd = totalHours - 1 - i;

    // 1. Overnight HVAC run-on (recent — within 24h)
    if (hoursFromEnd === 18 || hoursFromEnd === 17) {
      kwh += 3.85;
      voltage -= 4.2;
    }
    // 2. Sudden peak tariff equipment surge (within 48h)
    else if (hoursFromEnd === 38) {
      kwh += 4.6;
      voltage -= 5.1;
    }
    // 3. Faulty compressor short-cycle (within 4 days)
    else if (hoursFromEnd === 84 || hoursFromEnd === 85) {
      kwh += 3.2;
    }
    // 4. Billing / meter glitch spike (within 7 days)
    else if (hoursFromEnd === 132) {
      kwh += 6.4;
      voltage = 219.4;
    }
    // 5. Weekend HVAC left running (within 10 days)
    else if (hoursFromEnd === 210 || hoursFromEnd === 211) {
      kwh += 3.4;
    }
    // 6. Unexpected overnight power drop / outage dip (within 14 days)
    else if (hoursFromEnd === 318) {
      kwh = 0.08;
      voltage = 198.5;
    }
    // 7. Heatwave chiller overload (within 18 days)
    else if (hoursFromEnd === 420 || hoursFromEnd === 421) {
      kwh += 4.25;
      voltage -= 4.8;
    }
    // 8. Early month anomalous load surge
    else if (hoursFromEnd === 540) {
      kwh += 3.9;
    }

    const powerFactor = 0.92;
    const current = (kwh * 1000) / Math.max(180, voltage * powerFactor);

    readings.push({
      id: `r_${ts.getTime()}_${i}`,
      meterId,
      timestamp: ts.toISOString(),
      kwh: round(kwh, 3),
      voltage: round(voltage, 1),
      current: round(current, 2),
      ambientTempC: round(ambientTempC, 1),
    });
  }

  return readings;
}
