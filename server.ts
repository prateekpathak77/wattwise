import 'dotenv/config';
import express, { type Request, type Response, type NextFunction } from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { z } from 'zod';
import { GoogleGenAI } from '@google/genai';
import { predictSingleReading, trainAndScoreReadings } from './src/lib/energyEngine.js';
import { getEffectiveTariff, SUPPORTED_CURRENCIES, type RealtimeWeatherData } from './src/types/energy.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const isProduction = process.env.NODE_ENV === 'production';

// Load Firebase web API key from firebase-applet-config.json for lightweight ID token verification
let firebaseWebApiKey = '';
try {
  const cfgPath = path.resolve(__dirname, 'firebase-applet-config.json');
  if (fs.existsSync(cfgPath)) {
    const raw = JSON.parse(fs.readFileSync(cfgPath, 'utf-8'));
    firebaseWebApiKey = typeof raw.apiKey === 'string' ? raw.apiKey : '';
  }
} catch (err) {
  console.warn('Could not load firebase-applet-config.json:', err instanceof Error ? err.message : String(err));
}

// Shared server-side Gemini client (never exposed to browser)
const geminiApiKey = process.env.GEMINI_API_KEY;
const ai = geminiApiKey
  ? new GoogleGenAI({
      apiKey: geminiApiKey,
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    })
  : null;

interface AuthedRequest extends Request {
  uid?: string;
}

/**
 * Verifies a Firebase Auth ID token using Firebase Identity Toolkit REST lookup (zero IAM required).
 */
async function requireFirebaseAuth(req: AuthedRequest, res: Response, next: NextFunction): Promise<void> {
  const header = req.headers.authorization || '';
  if (!header.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Authentication required. Please sign in again.' });
    return;
  }
  const idToken = header.slice('Bearer '.length).trim();
  if (!idToken || idToken.length > 4096) {
    res.status(401).json({ error: 'Invalid authentication token.' });
    return;
  }
  if (!firebaseWebApiKey) {
    res.status(500).json({ error: 'Firebase authentication configuration is unavailable on the server.' });
    return;
  }

  try {
    const resp = await fetch(
      `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(firebaseWebApiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken }),
      },
    );
    if (!resp.ok) {
      res.status(401).json({ error: 'Session expired or invalid token. Please sign in again.' });
      return;
    }
    const data = (await resp.json()) as { users?: Array<{ localId?: string }> };
    const uid = data?.users?.[0]?.localId;
    if (!uid) {
      res.status(401).json({ error: 'Unable to verify user identity.' });
      return;
    }
    req.uid = uid;
    next();
  } catch (err) {
    console.error('Auth verification error:', err instanceof Error ? err.message : String(err));
    res.status(502).json({ error: 'Unable to verify authentication right now.' });
  }
}

const trainSchema = z.object({
  meterId: z.string().min(1).max(128).regex(/^[a-zA-Z0-9_-]+$/),
  baselineTempC: z.number().min(-20).max(60).default(24),
  zThreshold: z.number().min(1.0).max(6.0).default(2.5),
  readings: z
    .array(
      z.object({
        id: z.string().max(128).optional(),
        meterId: z.string().min(1).max(128),
        timestamp: z.string().min(10).max(40),
        kwh: z.number().min(0).max(100000),
        voltage: z.number().min(0).max(1000),
        current: z.number().min(0).max(10000),
        ambientTempC: z.number().min(-40).max(75),
      }),
    )
    .min(1)
    .max(2000),
});

const detectSchema = z.object({
  meter: z.object({
    id: z.string().min(1).max(128),
    name: z.string().min(1).max(100),
    location: z.string().max(160),
    tariffPerKwh: z.number().min(0).max(10000),
    currency: z.enum(SUPPORTED_CURRENCIES as [string, ...string[]]),
    baselineTempC: z.number().min(-20).max(60),
    peakMultiplier: z.number().min(0.5).max(5).optional(),
    offPeakMultiplier: z.number().min(0.1).max(3).optional(),
  }),
  anomalies: z
    .array(
      z.object({
        id: z.string().min(1).max(128),
        timestamp: z.string().min(10).max(40),
        kwh: z.number(),
        predictedKwh: z.number(),
        residualKwh: z.number(),
        zScore: z.number(),
        voltage: z.number(),
        current: z.number(),
        ambientTempC: z.number(),
        isWeekend: z.boolean(),
        isPeakHour: z.boolean(),
        anomalySeverity: z.enum(['none', 'low', 'medium', 'high']),
      }),
    )
    .min(1)
    .max(40),
  contextStats: z.object({
    totalReadings: z.number().min(0),
    avgKwh: z.number().min(0),
    rmse: z.number().min(0).optional(),
    r2: z.number().optional(),
  }),
});

const detectResponseJsonSchema = {
  type: 'object',
  properties: {
    executiveSummary: {
      type: 'string',
      description: 'Concise 2-3 sentence summary of the detected electricity anomaly patterns and cost impact.',
    },
    clusters: {
      type: 'array',
      description: 'Logical root-cause clusters grouping the flagged anomaly readings (1 to 6 clusters).',
      items: {
        type: 'object',
        properties: {
          clusterLabel: {
            type: 'string',
            description: 'Short category label such as HVAC Run-On, Faulty Compressor, Meter Glitch, Tariff-Window Spike, Phantom Standby, or Outage / Voltage Drop.',
          },
          probableCause: {
            type: 'string',
            description: 'Clear 1-2 sentence technical explanation of why these spikes happened considering hour, weekend flag, ambient temperature, voltage, and residual.',
          },
          severity: {
            type: 'string',
            enum: ['low', 'medium', 'high'],
          },
          summary: {
            type: 'string',
            description: 'One concise headline summarizing the incident for the anomaly inbox (max 160 characters).',
          },
          affectedReadingIds: {
            type: 'array',
            items: { type: 'string' },
            description: 'Exact reading IDs from the input belonging to this cluster.',
          },
          primaryReadingId: {
            type: 'string',
            description: 'The single highest-impact reading ID from affectedReadingIds.',
          },
          excessKwh: {
            type: 'number',
            description: 'Total excess kWh (sum of positive residuals, or absolute deviation for outage dips) across affected readings.',
          },
          estimatedExtraCost: {
            type: 'number',
            description: 'Estimated extra cost in meter currency computed as excessKwh * tariffPerKwh (0 for negative outage dips).',
          },
          recommendedSteps: {
            type: 'array',
            items: { type: 'string' },
            description: '3 to 5 concise, actionable remediation steps for a facility manager or homeowner.',
          },
        },
        required: [
          'clusterLabel',
          'probableCause',
          'severity',
          'summary',
          'affectedReadingIds',
          'primaryReadingId',
          'excessKwh',
          'estimatedExtraCost',
          'recommendedSteps',
        ],
      },
    },
    totalExcessKwh: { type: 'number' },
    totalEstimatedCost: { type: 'number' },
  },
  required: ['executiveSummary', 'clusters', 'totalExcessKwh', 'totalEstimatedCost'],
};

const scanSchema = z.object({
  mimeType: z.enum(['image/jpeg', 'image/png', 'image/webp']),
  base64Data: z.string().min(100).max(6_500_000),
  hint: z.enum(['auto', 'meter_display', 'utility_bill']).default('auto'),
});

const scoreReadingSchema = z.object({
  model: z.object({
    id: z.string().min(1).max(128),
    meterId: z.string().min(1).max(128),
    trainedAt: z.string().min(10).max(40),
    featureWeights: z.record(z.string(), z.number()),
    intercept: z.number(),
    rollingMean: z.number(),
    rollingStd: z.number().min(0),
    mad: z.number().min(0),
    iqr: z.number().min(0),
    rmse: z.number().min(0),
    mae: z.number().min(0),
    r2: z.number(),
    sampleCount: z.number().min(0),
    zThreshold: z.number().min(1).max(6),
    createdAt: z.string().min(10).max(40),
  }),
  baselineTempC: z.number().min(-20).max(60).default(24),
  reading: z.object({
    timestamp: z.string().min(10).max(40),
    kwh: z.number().min(0).max(100000),
    ambientTempC: z.number().min(-40).max(75).default(26),
    lag1Kwh: z.number().min(0).max(100000),
    lag24Kwh: z.number().min(0).max(100000),
    lag168Kwh: z.number().min(0).max(100000).optional(),
  }),
});

const scanResponseJsonSchema = {
  type: 'object',
  properties: {
    documentType: {
      type: 'string',
      enum: ['meter_display', 'utility_bill', 'unknown'],
    },
    confidence: {
      type: 'string',
      enum: ['low', 'medium', 'high'],
    },
    summary: {
      type: 'string',
      description: 'Short plain-English summary of what was read from the image.',
    },
    cumulativeKwh: { type: ['number', 'null'] },
    voltage: { type: ['number', 'null'] },
    current: { type: ['number', 'null'] },
    providerName: { type: ['string', 'null'] },
    billingPeriodStart: { type: ['string', 'null'], description: 'YYYY-MM-DD if legible' },
    billingPeriodEnd: { type: ['string', 'null'], description: 'YYYY-MM-DD if legible' },
    totalBilledKwh: { type: ['number', 'null'] },
    totalBillAmount: { type: ['number', 'null'] },
    effectiveTariffPerKwh: { type: ['number', 'null'] },
    currency: { type: ['string', 'null'], enum: [...SUPPORTED_CURRENCIES, null] },
    warnings: {
      type: 'array',
      items: { type: 'string' },
    },
  },
  required: [
    'documentType',
    'confidence',
    'summary',
    'cumulativeKwh',
    'voltage',
    'current',
    'providerName',
    'billingPeriodStart',
    'billingPeriodEnd',
    'totalBilledKwh',
    'totalBillAmount',
    'effectiveTariffPerKwh',
    'currency',
    'warnings',
  ],
};

// Simple bounded in-memory TTL cache for real-time public APIs (prevents upstream rate limits)
const CACHE_TTL_MS = 10 * 60 * 1000;
const apiCache = new Map<string, { expiresAt: number; data: unknown }>();

function getCached<T>(key: string): T | null {
  const entry = apiCache.get(key);
  if (!entry) return null;
  if (Date.now() > entry.expiresAt) {
    apiCache.delete(key);
    return null;
  }
  return entry.data as T;
}

function setCached(key: string, data: unknown, ttlMs = CACHE_TTL_MS): void {
  if (apiCache.size > 200) {
    const oldestKey = apiCache.keys().next().value;
    if (oldestKey) apiCache.delete(oldestKey);
  }
  apiCache.set(key, { expiresAt: Date.now() + ttlMs, data });
}

const EU_GRID_REGIONS: Record<string, string> = {
  de: 'Germany',
  fr: 'France',
  es: 'Spain',
  it: 'Italy',
  nl: 'Netherlands',
  ch: 'Switzerland',
  at: 'Austria',
  pl: 'Poland',
  be: 'Belgium',
  se: 'Sweden',
  no: 'Norway',
  dk: 'Denmark',
  fi: 'Finland',
  pt: 'Portugal',
  cz: 'Czechia',
  eu: 'European Union',
};

const enrichSchema = z.object({
  meterId: z.string().min(1).max(128).regex(/^[a-zA-Z0-9_-]+$/),
  location: z.string().min(1).max(160),
  baselineTempC: z.number().min(-20).max(60).default(24),
  zThreshold: z.number().min(1.0).max(6.0).default(2.5),
  readings: z
    .array(
      z.object({
        id: z.string().max(128).optional(),
        meterId: z.string().min(1).max(128),
        timestamp: z.string().min(10).max(40),
        kwh: z.number().min(0).max(100000),
        voltage: z.number().min(0).max(1000),
        current: z.number().min(0).max(10000),
        ambientTempC: z.number().min(-40).max(75),
      }),
    )
    .min(1)
    .max(2000),
});

async function fetchOpenMeteoWeather(queryName: string, days = 30): Promise<RealtimeWeatherData> {
  const safeDays = Math.max(1, Math.min(30, Math.round(days)));
  const cleaned = queryName.split('·')[0].trim().slice(0, 100);
  if (!cleaned) {
    throw new Error('Provide a city name (e.g. London, New York, Bengaluru, Tokyo).');
  }

  const cacheKey = `weather:${cleaned.toLowerCase()}:${safeDays}`;
  const hit = getCached<RealtimeWeatherData>(cacheKey);
  if (hit) {
    return { ...hit, cached: true };
  }

  // Strictly hardcoded Open-Meteo Geocoding endpoint
  const geoUrl = new URL('https://geocoding-api.open-meteo.com/v1/search');
  geoUrl.searchParams.set('name', cleaned);
  geoUrl.searchParams.set('count', '1');
  geoUrl.searchParams.set('format', 'json');

  const geoResp = await fetch(geoUrl.toString(), { signal: AbortSignal.timeout(7000) });
  if (!geoResp.ok) {
    throw new Error('Geocoding lookup failed. Please try another city name.');
  }
  const geoJson = (await geoResp.json()) as {
    results?: Array<{
      name: string;
      admin1?: string;
      country?: string;
      country_code?: string;
      latitude: number;
      longitude: number;
      timezone?: string;
    }>;
  };

  const place = geoJson.results?.[0];
  if (!place) {
    throw new Error(`Could not find location "${cleaned}". Try entering a nearby major city.`);
  }

  // Strictly hardcoded Open-Meteo Forecast endpoint (returns past_days + 2 forecast days in GMT for exact ISO matching)
  const wxUrl = new URL('https://api.open-meteo.com/v1/forecast');
  wxUrl.searchParams.set('latitude', String(place.latitude));
  wxUrl.searchParams.set('longitude', String(place.longitude));
  wxUrl.searchParams.set('current', 'temperature_2m,relative_humidity_2m,apparent_temperature,wind_speed_10m');
  wxUrl.searchParams.set('hourly', 'temperature_2m');
  wxUrl.searchParams.set('past_days', String(safeDays));
  wxUrl.searchParams.set('forecast_days', '2');
  wxUrl.searchParams.set('timezone', 'GMT');

  const wxResp = await fetch(wxUrl.toString(), { signal: AbortSignal.timeout(9000) });
  if (!wxResp.ok) {
    throw new Error('Live weather feed is temporarily unavailable.');
  }
  const wx = (await wxResp.json()) as {
    timezone?: string;
    current?: {
      time: string;
      temperature_2m: number;
      relative_humidity_2m: number;
      apparent_temperature: number;
      wind_speed_10m: number;
    };
    hourly?: {
      time: string[];
      temperature_2m: Array<number | null>;
    };
  };

  const times = wx.hourly?.time || [];
  const temps = wx.hourly?.temperature_2m || [];
  const hourly: Array<{ time: string; temperatureC: number }> = [];
  for (let i = 0; i < Math.min(times.length, temps.length); i++) {
    const tVal = temps[i];
    if (typeof tVal === 'number' && Number.isFinite(tVal)) {
      hourly.push({ time: `${times[i]}:00Z`, temperatureC: Number(tVal.toFixed(1)) });
    }
  }

  const nowMs = Date.now();
  const futureTemps = hourly
    .filter((h) => Date.parse(h.time) >= nowMs)
    .slice(0, 24)
    .map((h) => h.temperatureC);

  const labelParts = [place.name, place.admin1, place.country].filter(Boolean);
  const payload = {
    locationLabel: labelParts.join(', '),
    countryCode: place.country_code || '',
    latitude: Number(place.latitude.toFixed(4)),
    longitude: Number(place.longitude.toFixed(4)),
    timezone: place.timezone || wx.timezone || 'UTC',
    fetchedAt: new Date().toISOString(),
    source: 'Open-Meteo Live Weather',
    cached: false,
    current: {
      time: wx.current?.time ? `${wx.current.time}:00Z` : new Date().toISOString(),
      temperatureC: Number((wx.current?.temperature_2m ?? 24).toFixed(1)),
      apparentTempC: Number((wx.current?.apparent_temperature ?? wx.current?.temperature_2m ?? 24).toFixed(1)),
      humidityPct: Math.round(wx.current?.relative_humidity_2m ?? 50),
      windSpeedKmh: Number((wx.current?.wind_speed_10m ?? 0).toFixed(1)),
    },
    hourly,
    forecast24hTemps: futureTemps,
  };

  setCached(cacheKey, payload);
  return payload;
}

async function startServer() {
  const app = express();
  app.disable('x-powered-by');
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
  });
  app.use(express.json({ limit: '8mb' }));

  // Basic health endpoint
  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      service: 'wattwise-api',
      aiConfigured: Boolean(ai),
      realtimeWeather: true,
      realtimeGrid: true,
    });
  });

  // Real-time global ambient weather (Open-Meteo, zero API key, cached)
  app.get('/api/realtime/weather', requireFirebaseAuth, async (req: AuthedRequest, res: Response) => {
    const location = typeof req.query.location === 'string' ? req.query.location.trim() : '';
    const daysRaw = Number(req.query.days ?? 30);
    const days = Number.isFinite(daysRaw) ? Math.max(1, Math.min(30, Math.round(daysRaw))) : 30;
    if (!location || location.length > 160) {
      res.status(400).json({ error: 'Provide a valid city or location name.' });
      return;
    }

    try {
      const data = await fetchOpenMeteoWeather(location, days);
      res.json(data);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to fetch live weather.';
      res.status(502).json({ error: msg });
    }
  });

  // Enrich historical meter readings with real observed Open-Meteo hourly ambient temperatures & retrain
  app.post('/api/realtime/enrich-readings', requireFirebaseAuth, async (req: AuthedRequest, res: Response) => {
    const parsed = enrichSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid weather enrichment payload.' });
      return;
    }

    try {
      const { meterId, location, baselineTempC, zThreshold, readings } = parsed.data;
      const weather = await fetchOpenMeteoWeather(location, 30);
      const hourlyList = (weather.hourly as Array<{ time: string; temperatureC: number }>) || [];
      const hourMap = new Map<string, number>();
      hourlyList.forEach((h) => {
        hourMap.set(h.time.slice(0, 13), h.temperatureC);
      });

      let matchedCount = 0;
      const updatedRaw = readings.map((r) => {
        const key = new Date(r.timestamp).toISOString().slice(0, 13);
        const obsTemp = hourMap.get(key);
        if (obsTemp !== undefined) {
          matchedCount += 1;
          return { ...r, ambientTempC: obsTemp };
        }
        return r;
      });

      const trained = trainAndScoreReadings(updatedRaw, meterId, baselineTempC, zThreshold);
      res.json({
        model: trained.model,
        scoredReadings: trained.scoredReadings,
        matchedCount,
        totalCount: readings.length,
        weatherSummary: {
          locationLabel: weather.locationLabel,
          currentTempC: (weather.current as { temperatureC: number }).temperatureC,
          forecast24hTemps: weather.forecast24hTemps,
        },
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to enrich readings with live weather.';
      res.status(502).json({ error: msg });
    }
  });

  // Real-time national grid carbon intensity & generation mix (UK National Grid ESO + EU Energy-Charts)
  app.get('/api/realtime/grid', requireFirebaseAuth, async (req: AuthedRequest, res: Response) => {
    const region = typeof req.query.region === 'string' ? req.query.region.toLowerCase().trim() : 'uk';
    const isUk = region === 'uk' || region === 'gb';
    if (!isUk && !(region in EU_GRID_REGIONS)) {
      res.status(400).json({ error: 'Unsupported grid region code.' });
      return;
    }

    const cacheKey = `grid:${isUk ? 'uk' : region}`;
    const hit = getCached<Record<string, unknown>>(cacheKey);
    if (hit) {
      res.json({ ...hit, cached: true });
      return;
    }

    try {
      if (isUk) {
        const [intResp, genResp] = await Promise.all([
          fetch('https://api.carbonintensity.org.uk/intensity', { signal: AbortSignal.timeout(7000) }),
          fetch('https://api.carbonintensity.org.uk/generation', { signal: AbortSignal.timeout(7000) }),
        ]);
        if (!intResp.ok || !genResp.ok) {
          throw new Error('UK National Grid feed is temporarily unavailable.');
        }
        const intJson = (await intResp.json()) as {
          data?: Array<{ from: string; intensity?: { actual?: number; forecast?: number; index?: string } }>;
        };
        const genJson = (await genResp.json()) as {
          data?: { from: string; generationmix?: Array<{ fuel: string; perc: number }> };
        };
        const latestInt = intJson.data?.[0];
        const intensityG = latestInt?.intensity?.actual ?? latestInt?.intensity?.forecast ?? null;
        const mix = (genJson.data?.generationmix || [])
          .filter((item) => item.perc > 0)
          .map((item) => ({
            fuel: item.fuel.charAt(0).toUpperCase() + item.fuel.slice(1),
            pct: Number(item.perc.toFixed(1)),
          }))
          .sort((a, b) => b.pct - a.pct);

        const renewableFuels = new Set(['Wind', 'Solar', 'Hydro', 'Biomass']);
        const renewableSharePct = Number(
          mix.filter((m) => renewableFuels.has(m.fuel)).reduce((acc, m) => acc + m.pct, 0).toFixed(1),
        );

        const payload = {
          region: 'uk',
          regionLabel: 'United Kingdom (National Grid ESO)',
          source: 'carbonintensity.org.uk',
          fetchedAt: new Date().toISOString(),
          timestamp: latestInt?.from || genJson.data?.from || new Date().toISOString(),
          cached: false,
          carbonIntensityGPerKwh: intensityG !== null ? Math.round(intensityG) : null,
          co2KgPerKwh: intensityG !== null ? Number((intensityG / 1000).toFixed(3)) : null,
          intensityIndex: latestInt?.intensity?.index || null,
          renewableSharePct,
          totalPowerMw: null,
          fuelMix: mix,
        };
        setCached(cacheKey, payload);
        res.json(payload);
        return;
      }

      // Strictly allowlisted Energy-Charts endpoint for European national grids
      const ecUrl = `https://api.energy-charts.info/public_power?country=${encodeURIComponent(region)}`;
      const ecResp = await fetch(ecUrl, { signal: AbortSignal.timeout(8000) });
      if (ecResp.status === 429) {
        res.status(429).json({
          error: `${EU_GRID_REGIONS[region]} live grid feed is temporarily rate-limited. Try again in a minute or select United Kingdom.`,
        });
        return;
      }
      if (!ecResp.ok) {
        throw new Error(`${EU_GRID_REGIONS[region]} grid telemetry is temporarily unavailable.`);
      }
      const ecJson = (await ecResp.json()) as {
        unix_seconds?: number[];
        production_types?: Array<{ name: string; data: Array<number | null> }>;
      };

      const times = ecJson.unix_seconds || [];
      const lastIdx = times.length - 1;
      if (lastIdx < 0 || !ecJson.production_types?.length) {
        throw new Error('No recent grid telemetry returned.');
      }

      const skipNames = new Set(['Load', 'Cross border electricity trading', 'Residual load', 'Renewable share of generation', 'Renewable share of load']);
      const rows: Array<{ fuel: string; mw: number }> = [];
      let totalMw = 0;
      let renewableSharePct: number | null = null;

      for (const pt of ecJson.production_types) {
        const val = pt.data[lastIdx];
        if (typeof val !== 'number' || !Number.isFinite(val)) continue;
        if (pt.name === 'Renewable share of load' || pt.name === 'Renewable share of generation') {
          if (renewableSharePct === null) renewableSharePct = Number(val.toFixed(1));
          continue;
        }
        if (skipNames.has(pt.name) || val <= 0) continue;
        rows.push({ fuel: pt.name, mw: val });
        totalMw += val;
      }

      const fuelMix = rows
        .map((r) => ({
          fuel: r.fuel,
          pct: totalMw > 0 ? Number(((r.mw / totalMw) * 100).toFixed(1)) : 0,
        }))
        .filter((r) => r.pct >= 0.5)
        .sort((a, b) => b.pct - a.pct)
        .slice(0, 8);

      // Estimate approximate CO2 intensity (gCO2/kWh) from latest fuel mix percentages
      const emissionFactorsG: Record<string, number> = {
        Lignite: 1050,
        'Fossil brown coal / lignite': 1050,
        'Fossil hard coal': 820,
        'Fossil oil': 650,
        'Fossil gas': 410,
        Biomass: 230,
        Waste: 320,
        Geothermal: 38,
        Nuclear: 12,
        Hydro: 24,
        Solar: 45,
        Wind: 11,
      };
      let estIntensityG = 0;
      let weightSum = 0;
      for (const item of fuelMix) {
        const keyMatch = Object.keys(emissionFactorsG).find((k) =>
          item.fuel.toLowerCase().includes(k.toLowerCase()),
        );
        const factor = keyMatch ? emissionFactorsG[keyMatch] : 180;
        estIntensityG += (item.pct / 100) * factor;
        weightSum += item.pct / 100;
      }
      const finalG = weightSum > 0 ? Math.round(estIntensityG / weightSum) : null;
      const computedRenPct =
        renewableSharePct ??
        Number(
          fuelMix
            .filter((f) => /wind|solar|hydro|biomass|geothermal/i.test(f.fuel))
            .reduce((a, b) => a + b.pct, 0)
            .toFixed(1),
        );

      const payload = {
        region,
        regionLabel: `${EU_GRID_REGIONS[region]} (Energy-Charts Live Grid)`,
        source: 'energy-charts.info',
        fetchedAt: new Date().toISOString(),
        timestamp: new Date(times[lastIdx] * 1000).toISOString(),
        cached: false,
        carbonIntensityGPerKwh: finalG,
        co2KgPerKwh: finalG !== null ? Number((finalG / 1000).toFixed(3)) : null,
        intensityIndex: finalG !== null ? (finalG < 120 ? 'low' : finalG < 280 ? 'moderate' : 'high') : null,
        renewableSharePct: computedRenPct,
        totalPowerMw: Math.round(totalMw),
        fuelMix,
      };
      setCached(cacheKey, payload);
      res.json(payload);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to fetch live grid telemetry.';
      res.status(502).json({ error: msg });
    }
  });

  // Server-side multivariate Ridge regression + anomaly scoring
  app.post('/api/model/train', requireFirebaseAuth, (req: AuthedRequest, res: Response) => {
    const parsed = trainSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid training payload', details: parsed.error.flatten().fieldErrors });
      return;
    }

    try {
      const { meterId, baselineTempC, zThreshold, readings } = parsed.data;
      const result = trainAndScoreReadings(readings, meterId, baselineTempC, zThreshold);
      res.json(result);
    } catch (err) {
      console.error('Model training failed:', err instanceof Error ? err.message : String(err));
      res.status(500).json({ error: 'Failed to train regression model.' });
    }
  });

  // Real-time single reading scoring endpoint (for smart meters, ESP32, Home Assistant, or live entry)
  app.post('/api/readings/score', requireFirebaseAuth, (req: AuthedRequest, res: Response) => {
    const parsed = scoreReadingSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid reading payload', details: parsed.error.flatten().fieldErrors });
      return;
    }

    try {
      const { model, baselineTempC, reading } = parsed.data;
      const predictedKwh = predictSingleReading(
        model,
        {
          timestamp: reading.timestamp,
          ambientTempC: reading.ambientTempC,
          lag1Kwh: reading.lag1Kwh,
          lag24Kwh: reading.lag24Kwh,
          lag168Kwh: reading.lag168Kwh,
        },
        baselineTempC,
      );
      const residualKwh = Number((reading.kwh - predictedKwh).toFixed(3));
      const scale = Math.max(0.18, model.rollingStd || 0.5);
      const zScore = Number((residualKwh / scale).toFixed(2));
      const absZ = Math.abs(zScore);
      const anomalyFlag = absZ >= model.zThreshold;
      const anomalySeverity = !anomalyFlag
        ? 'none'
        : absZ >= model.zThreshold + 2.0
        ? 'high'
        : absZ >= model.zThreshold + 0.85
        ? 'medium'
        : 'low';
      const anomalyScore = Math.round(
        Math.max(0, Math.min(100, (absZ / (model.zThreshold + 2.2)) * 90 + (anomalyFlag ? 10 : 0))),
      );

      res.json({
        predictedKwh,
        residualKwh,
        zScore,
        anomalyScore,
        anomalyFlag,
        anomalySeverity,
        anomalyReason: anomalyFlag
          ? `${Math.abs(residualKwh).toFixed(2)} kWh ${residualKwh >= 0 ? 'above' : 'below'} forecast · z=${zScore >= 0 ? '+' : ''}${zScore.toFixed(2)}`
          : 'Within expected regression band',
      });
    } catch (err) {
      console.error('Reading score failed:', err instanceof Error ? err.message : String(err));
      res.status(500).json({ error: 'Failed to score reading.' });
    }
  });

  // Multimodal Gemini Vision scanner for electricity meter displays or utility bills
  app.post('/api/ai/scan-meter-or-bill', requireFirebaseAuth, async (req: AuthedRequest, res: Response) => {
    const parsed = scanSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid image scan request. Upload a JPEG, PNG, or WebP under 4.5MB.' });
      return;
    }

    if (!ai) {
      res.status(503).json({
        error: 'Gemini API key is not configured on the server. Add GEMINI_API_KEY in Settings > Secrets to scan photos.',
      });
      return;
    }

    const { mimeType, base64Data, hint } = parsed.data;
    const hintLine =
      hint === 'meter_display'
        ? 'The user expects this to be a digital or analog electricity meter display photo.'
        : hint === 'utility_bill'
        ? 'The user expects this to be a monthly electricity utility bill photo.'
        : 'Determine automatically whether this image shows an electricity meter display or a utility bill.';

    try {
      const interaction = await ai.interactions.create({
        model: 'gemini-helium',
        system_instruction:
          'You are a careful electrical meter and utility bill OCR auditor. Extract ONLY values that are clearly visible in the image; return null for any field not clearly shown. Never guess digits. Compute effectiveTariffPerKwh = totalBillAmount / totalBilledKwh when both are clearly present.',
        input: [
          {
            type: 'image',
            mime_type: mimeType,
            data: base64Data,
          },
          {
            type: 'text',
            text: `${hintLine} Extract exact numbers and metadata matching the JSON schema. Include a warning if digits are blurry, cropped, or ambiguous.`,
          },
        ],
        store: false,
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: scanResponseJsonSchema,
        },
        generation_config: {
          thinking_level: 'low',
        },
      });

      const rawText = interaction.output_text?.trim();
      if (!rawText) {
        res.status(502).json({ error: 'Gemini returned an empty scan result. Please try a clearer photo.' });
        return;
      }

      const data = JSON.parse(rawText);
      // Authoritative tariff sanity check
      if (
        typeof data.totalBillAmount === 'number' &&
        typeof data.totalBilledKwh === 'number' &&
        data.totalBilledKwh > 0 &&
        data.totalBillAmount >= 0
      ) {
        data.effectiveTariffPerKwh = Number((data.totalBillAmount / data.totalBilledKwh).toFixed(2));
      }

      res.json(data);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      console.error('Gemini scan-meter-or-bill error:', msg);
      if (msg.includes('429') || msg.includes('RESOURCE_EXHAUSTED')) {
        res.status(429).json({ error: 'AI quota limit reached. Please retry shortly.' });
        return;
      }
      res.status(502).json({ error: `Image scan failed: ${msg}` });
    }
  });

  // Server-side Gemini AI Anomaly Detective (structured JSON output)
  app.post('/api/ai/detect-anomalies', requireFirebaseAuth, async (req: AuthedRequest, res: Response) => {
    const parsed = detectSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid anomaly analysis request', details: parsed.error.flatten().fieldErrors });
      return;
    }

    if (!ai) {
      res.status(503).json({
        error: 'Gemini API key is not configured on the server. Add GEMINI_API_KEY in Settings > Secrets to enable AI diagnostics.',
      });
      return;
    }

    const { meter, anomalies, contextStats } = parsed.data;
    const validIds = new Set(anomalies.map((a) => a.id));

    const compactAnomalies = anomalies.map((a) => ({
      id: a.id,
      timestamp: a.timestamp,
      kwh: a.kwh,
      predictedKwh: a.predictedKwh,
      residualKwh: a.residualKwh,
      zScore: a.zScore,
      voltage: a.voltage,
      current: a.current,
      ambientTempC: a.ambientTempC,
      isWeekend: a.isWeekend,
      isPeakHour: a.isPeakHour,
      severity: a.anomalySeverity,
    }));

    const prompt = [
      `Analyze the following flagged electricity meter anomalies for "${meter.name}" (${meter.location}).`,
      `Tariff: ${meter.tariffPerKwh} ${meter.currency}/kWh. Baseline ambient temp: ${meter.baselineTempC}°C.`,
      `Series context: ${contextStats.totalReadings} readings, avg load ${contextStats.avgKwh.toFixed(2)} kWh/hr` +
        (contextStats.rmse !== undefined ? `, RMSE ${contextStats.rmse.toFixed(3)} kWh` : '') +
        (contextStats.r2 !== undefined ? `, R² ${contextStats.r2.toFixed(3)}` : '') + '.',
      `Group related anomalies into 1–6 logical root-cause clusters (e.g., HVAC Run-On, Faulty Appliance/Compressor, Billing/Meter Glitch, Tariff-Window Misuse, Phantom Standby, Voltage Sag / Outage).`,
      `Every reading ID in affectedReadingIds and primaryReadingId MUST be copied verbatim from the list below.`,
      `Compute excessKwh accurately from positive residuals (0 for negative outage dips unless estimating lost load), and compute estimatedExtraCost = max(0, excessKwh) * ${meter.tariffPerKwh}.`,
      `Flagged anomalies JSON:\n${JSON.stringify(compactAnomalies, null, 0)}`,
    ].join('\n\n');

    try {
      const interaction = await ai.interactions.create({
        model: 'gemini-helium',
        system_instruction:
          'You are an experienced electrical energy auditor and anomaly diagnostician. Return strictly grounded, concise, practical root-cause clusters and actionable remediation steps matching the requested JSON schema. Never fabricate reading IDs.',
        input: prompt,
        store: false,
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: detectResponseJsonSchema,
        },
        generation_config: {
          thinking_level: 'low',
        },
      });

      const rawText = interaction.output_text?.trim();
      if (!rawText) {
        res.status(502).json({ error: 'Gemini returned an empty diagnostic response. Please retry.' });
        return;
      }

      const data = JSON.parse(rawText) as {
        executiveSummary: string;
        clusters: Array<{
          clusterLabel: string;
          probableCause: string;
          severity: 'low' | 'medium' | 'high';
          summary: string;
          affectedReadingIds: string[];
          primaryReadingId: string;
          excessKwh: number;
          estimatedExtraCost: number;
          recommendedSteps: string[];
        }>;
        totalExcessKwh: number;
        totalEstimatedCost: number;
      };

      // Sanitize IDs & cost math against authoritative server-side values
      const readingMap = new Map(anomalies.map((a) => [a.id, a]));
      let totalExcessKwh = 0;
      let totalEstimatedCost = 0;

      const sanitizedClusters = (data.clusters || []).slice(0, 8).map((c) => {
        const filteredIds = (c.affectedReadingIds || []).filter((id) => validIds.has(id));
        const safePrimary = validIds.has(c.primaryReadingId)
          ? c.primaryReadingId
          : filteredIds[0] || anomalies[0].id;
        const idsToSum = filteredIds.length > 0 ? filteredIds : [safePrimary];
        const computedExcess = idsToSum.reduce((acc, id) => {
          const item = readingMap.get(id);
          return acc + (item && item.residualKwh > 0 ? item.residualKwh : 0);
        }, 0);
        const computedCost = idsToSum.reduce((acc, id) => {
          const item = readingMap.get(id);
          if (!item || item.residualKwh <= 0) return acc;
          const rate = getEffectiveTariff(meter as Parameters<typeof getEffectiveTariff>[0], item.timestamp);
          return acc + item.residualKwh * rate;
        }, 0);
        const excessKwh = Number((computedExcess > 0 ? computedExcess : Math.max(0, c.excessKwh || 0)).toFixed(2));
        const estimatedExtraCost = Number(
          (computedCost > 0 ? computedCost : excessKwh * meter.tariffPerKwh).toFixed(2),
        );
        totalExcessKwh += excessKwh;
        totalEstimatedCost += estimatedExtraCost;

        return {
          clusterLabel: String(c.clusterLabel || 'Consumption Anomaly').slice(0, 120),
          probableCause: String(c.probableCause || '').slice(0, 400),
          severity: ['low', 'medium', 'high'].includes(c.severity) ? c.severity : 'medium',
          summary: String(c.summary || 'Flagged electricity consumption spike').slice(0, 280),
          affectedReadingIds: idsToSum,
          primaryReadingId: safePrimary,
          excessKwh,
          estimatedExtraCost,
          recommendedSteps: (c.recommendedSteps || []).slice(0, 6).map((s) => String(s).slice(0, 220)),
        };
      });

      res.json({
        executiveSummary: String(data.executiveSummary || '').slice(0, 600),
        clusters: sanitizedClusters,
        totalExcessKwh: Number(totalExcessKwh.toFixed(2)),
        totalEstimatedCost: Number(totalEstimatedCost.toFixed(2)),
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      console.error('Gemini detect-anomalies error:', msg);
      if (msg.includes('429') || msg.includes('RESOURCE_EXHAUSTED')) {
        res.status(429).json({
          error: 'AI quota limit reached. Please retry shortly or check your API billing tier in Settings > Secrets.',
        });
        return;
      }
      if (msg.includes('API_KEY_INVALID') || msg.includes('403') || msg.includes('PERMISSION_DENIED')) {
        res.status(403).json({
          error: 'Gemini API key is invalid or unauthorized. Please check Settings > Secrets.',
        });
        return;
      }
      res.status(502).json({ error: `AI anomaly analysis failed: ${msg}` });
    }
  });

  if (!isProduction) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`WattWise server running on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start WattWise server:', err);
  process.exit(1);
});
