export type CurrencyCode =
  | 'USD'
  | 'EUR'
  | 'GBP'
  | 'INR'
  | 'CAD'
  | 'AUD'
  | 'JPY'
  | 'SGD'
  | 'AED'
  | 'CHF'
  | 'BRL'
  | 'ZAR';

export type AnomalySeverity = 'none' | 'low' | 'medium' | 'high';

export type AlertStatus = 'open' | 'acknowledged' | 'resolved';

export type DateRangePreset = '24h' | '7d' | '30d' | 'all';

export type AppPage = 'overview' | 'readings' | 'inbox' | 'appliances' | 'simulator' | 'settings';

export type ApplianceCategory = 'hvac' | 'kitchen' | 'lighting' | 'computing' | 'water' | 'ev' | 'other';

export interface Meter {
  id: string;
  name: string;
  location: string;
  tariffPerKwh: number;
  currency: CurrencyCode;
  baselineTempC: number;
  zThreshold: number;
  peakMultiplier?: number;
  offPeakMultiplier?: number;
  co2KgPerKwh?: number;
  lastCumulativeReading?: number;
  lastCumulativeAt?: string;
  billingCycleStartDay?: number;
  createdAt: string;
  updatedAt: string;
}

export interface Appliance {
  id: string;
  meterId: string;
  name: string;
  category: ApplianceCategory;
  watts: number;
  quantity: number;
  dailyHours: number;
  isAlwaysOn: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface RawReadingInput {
  id?: string;
  meterId: string;
  timestamp: string; // ISO 8601
  kwh: number;
  voltage: number;
  current: number;
  ambientTempC: number;
}

export interface Reading {
  id: string;
  meterId: string;
  timestamp: string; // ISO 8601
  kwh: number;
  voltage: number;
  current: number;
  ambientTempC: number;
  isWeekend: boolean;
  isPeakHour: boolean;
  predictedKwh: number;
  residualKwh: number;
  zScore: number;
  anomalyScore: number; // 0-100 confidence
  anomalyFlag: boolean;
  anomalySeverity: AnomalySeverity;
  anomalyReason: string;
  createdAt: string;
}

export interface AnomalyAlert {
  id: string;
  meterId: string;
  readingId: string;
  detectedAt: string; // ISO
  severity: 'low' | 'medium' | 'high';
  summary: string;
  probableCause: string;
  recommendedSteps: string[];
  excessKwh: number;
  estimatedExtraCost: number;
  status: AlertStatus;
  userNote: string;
  clusterLabel: string;
  createdAt: string;
  updatedAt: string;
}

export interface ModelRecord {
  id: string;
  meterId: string;
  trainedAt: string; // ISO
  featureWeights: Record<string, number>;
  intercept: number;
  rollingMean: number;
  rollingStd: number;
  mad: number;
  iqr: number;
  rmse: number;
  mae: number;
  r2: number;
  sampleCount: number;
  zThreshold: number;
  createdAt: string;
}

export interface GeminiAnomalyCluster {
  clusterLabel: string;
  probableCause: string;
  severity: 'low' | 'medium' | 'high';
  summary: string;
  affectedReadingIds: string[];
  primaryReadingId: string;
  excessKwh: number;
  estimatedExtraCost: number;
  recommendedSteps: string[];
}

export interface GeminiDetectResponse {
  executiveSummary: string;
  clusters: GeminiAnomalyCluster[];
  totalExcessKwh: number;
  totalEstimatedCost: number;
}

export interface GeminiScanResult {
  documentType: 'meter_display' | 'utility_bill' | 'unknown';
  confidence: 'low' | 'medium' | 'high';
  summary: string;
  // Meter display fields
  cumulativeKwh: number | null;
  voltage: number | null;
  current: number | null;
  // Utility bill fields
  providerName: string | null;
  billingPeriodStart: string | null;
  billingPeriodEnd: string | null;
  totalBilledKwh: number | null;
  totalBillAmount: number | null;
  effectiveTariffPerKwh: number | null;
  currency: CurrencyCode | null;
  warnings: string[];
}

export interface RealtimeWeatherData {
  locationLabel: string;
  countryCode: string;
  latitude: number;
  longitude: number;
  timezone: string;
  fetchedAt: string;
  source: string;
  cached: boolean;
  current: {
    time: string;
    temperatureC: number;
    apparentTempC: number;
    humidityPct: number;
    windSpeedKmh: number;
  };
  hourly: Array<{
    time: string;
    temperatureC: number;
  }>;
  forecast24hTemps: number[];
}

export interface GridFuelMixItem {
  fuel: string;
  pct: number;
}

export interface RealtimeGridData {
  region: string;
  regionLabel: string;
  source: string;
  fetchedAt: string;
  timestamp: string;
  cached: boolean;
  carbonIntensityGPerKwh: number | null;
  co2KgPerKwh: number | null;
  intensityIndex: string | null;
  renewableSharePct: number | null;
  totalPowerMw: number | null;
  fuelMix: GridFuelMixItem[];
}

export const SUPPORTED_CURRENCIES: CurrencyCode[] = [
  'USD',
  'EUR',
  'GBP',
  'INR',
  'CAD',
  'AUD',
  'JPY',
  'SGD',
  'AED',
  'CHF',
  'BRL',
  'ZAR',
];

export const CURRENCY_SYMBOLS: Record<CurrencyCode, string> = {
  USD: '$',
  EUR: '€',
  GBP: '£',
  INR: '₹',
  CAD: 'CA$',
  AUD: 'A$',
  JPY: '¥',
  SGD: 'S$',
  AED: 'AED ',
  CHF: 'CHF ',
  BRL: 'R$',
  ZAR: 'R',
};

export const CURRENCY_LABELS: Record<CurrencyCode, string> = {
  USD: 'USD ($)',
  EUR: 'EUR (€)',
  GBP: 'GBP (£)',
  INR: 'INR (₹)',
  CAD: 'CAD (CA$)',
  AUD: 'AUD (A$)',
  JPY: 'JPY (¥)',
  SGD: 'SGD (S$)',
  AED: 'AED',
  CHF: 'CHF',
  BRL: 'BRL (R$)',
  ZAR: 'ZAR (R)',
};

export function formatCurrency(amount: number, currency: CurrencyCode = 'USD'): string {
  const symbol = CURRENCY_SYMBOLS[currency] || '$';
  const abs = Math.abs(amount);
  const decimals = currency === 'JPY' ? 0 : 2;
  const locale = currency === 'INR' ? 'en-IN' : 'en-US';
  const formatted = abs.toLocaleString(locale, {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
  return `${amount < 0 ? '-' : ''}${symbol}${formatted}`;
}

export function getRateTier(date: Date): 'peak' | 'offpeak' | 'standard' {
  const h = date.getHours();
  if ((h >= 9 && h < 12) || (h >= 17 && h < 22)) return 'peak';
  if (h >= 22 || h < 6) return 'offpeak';
  return 'standard';
}

export function getEffectiveTariff(meter: Meter, isoTimestamp: string): number {
  const tier = getRateTier(new Date(isoTimestamp));
  if (tier === 'peak') return meter.tariffPerKwh * (meter.peakMultiplier ?? 1);
  if (tier === 'offpeak') return meter.tariffPerKwh * (meter.offPeakMultiplier ?? 1);
  return meter.tariffPerKwh;
}

export function computeReadingCost(reading: Pick<Reading, 'kwh' | 'timestamp'>, meter: Meter): number {
  return reading.kwh * getEffectiveTariff(meter, reading.timestamp);
}

export function computeApplianceDailyKwh(a: Pick<Appliance, 'watts' | 'quantity' | 'dailyHours' | 'isAlwaysOn'>): number {
  const hrs = a.isAlwaysOn ? 24 : a.dailyHours;
  return (a.watts * a.quantity * hrs) / 1000;
}
