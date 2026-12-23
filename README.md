# WattWise – AI Electricity Anomaly Detective ⚡🕵️‍♂️

> Real-time electricity monitoring, multivariate expected-usage regression forecasting, multi-tiered statistical anomaly detection, and server-side Gemini AI root-cause diagnostics backed by Firebase Cloud Firestore.

[![React 19](https://img.shields.io/badge/React-19.0-61DAFB?logo=react&logoColor=black)](https://react.dev/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.x-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![Tailwind CSS v4](https://img.shields.io/badge/Tailwind_CSS-v4.x-38B2AC?logo=tailwindcss&logoColor=white)](https://tailwindcss.com/)
[![Firebase](https://img.shields.io/badge/Firebase-Firestore_%26_Auth-FFCA28?logo=firebase&logoColor=black)](https://firebase.google.com/)
[![Gemini AI](https://img.shields.io/badge/Google_Gemini-Interactions_API-4285F4?logo=google&logoColor=white)](https://ai.google.dev/)
[![License: Apache-2.0](https://img.shields.io/badge/License-Apache_2.0-blue.svg)](https://opensource.org/licenses/Apache-2.0)

---

## 🌟 Overview

**WattWise** is a production-ready, full-stack energy intelligence application designed for facility managers, industrial plants, and smart homeowners. It bridges the gap between raw electricity meter readings and actionable energy savings by combining:

1. **Multivariate Ridge Regression**: Automatically learns baseline consumption patterns using 10 cyclical time encodings, lag features ($t-1, t-24, t-168$), peak tariff windows, and ambient temperature deviations.
2. **Robust Statistical Anomaly Detection**: Evaluates actual vs. expected load residuals using rolling Z-scores, Median Absolute Deviation (MAD), and Interquartile Range (IQR) fences ($|z| \ge 2.5\sigma$).
3. **Gemini AI Detective**: Clusters flagged consumption spikes into probable causes (e.g. HVAC run-on, faulty compressors, phantom standby, meter glitches, tariff-window misuse), calculates authoritative Time-of-Day cost impact, and generates practical remediation checklists.
4. **Multimodal Meter & Bill Scanner**: Extracts cumulative kWh, voltage, current, or billing tariff rates directly from photos of digital/analog meter displays or paper utility bills using Gemini Vision.
5. **Real-Time Global Weather & Grid Feeds**: Enriches historical meter readings with observed hourly temperatures via Open-Meteo worldwide and streams live grid carbon intensity & renewable fuel mixes from UK National Grid ESO and European Energy-Charts.
6. **Live Smart-Meter REST API**: Provides a secure `POST /api/readings/score` endpoint for Home Assistant, ESP32, and edge IoT devices to score live telemetry in real-time.

---

## 🏗️ Architecture & Tech Stack

```text
┌─────────────────────────────────────────────────────────────────────────┐
│                           Client (React 19 SPA)                         │
│  Overview Dashboard │ Readings Ledger │ Anomaly Inbox │ Simulator │ ... │
└────────────────────────────────────┬────────────────────────────────────┘
                                     │
           ┌─────────────────────────┴────────────────────────┐
           ▼                                                  ▼
┌───────────────────────────────┐        ┌────────────────────────────────┐
│   Firebase Cloud Firestore    │        │       Express Backend API      │
│  (Users, Meters, Readings,    │        │   • Ridge Training & Scoring   │
│   Appliances, Alerts, Models) │        │   • Server-Side Gemini AI      │
│  + Hardened Security Rules    │        │   • Open-Meteo & Grid Proxies  │
└───────────────────────────────┘        └────────────────┬───────────────┘
                                                          │
                                     ┌────────────────────┴───────────────┐
                                     ▼                                    ▼
                         ┌───────────────────────┐            ┌───────────────────────┐
                         │   Google Gemini API   │            │ Realtime Weather/Grid │
                         │ • Anomaly Clustering  │            │ • Open-Meteo (Global) │
                         │ • Vision OCR Scanner  │            │ • UK National Grid    │
                         └───────────────────────┘            │ • EU Energy-Charts    │
                                                              └───────────────────────┘
```

- **Frontend Framework**: React 19 with TypeScript, bundled by Vite 8.
- **Styling**: Tailwind CSS v4 with modern theme tokens (`Plus Jakarta Sans` & `IBM Plex Mono`).
- **Data Visualizations**: Recharts (`ComposedChart`, `Area`, `Line`, `Scatter`, `BarChart`).
- **Data Persistence**: Firebase Cloud Firestore with hardened, owner-scoped Security Rules (`users/{uid}/*`).
- **Authentication**: Firebase Authentication (Google Sign-In & Email/Password).
- **Backend Runtime**: Node.js & Express (`server.ts` executed via `tsx` in dev, `node` in prod).
- **AI Engine**: `@google/genai` TypeScript SDK (`ai.interactions.create` with `gemini-helium`).
- **Data Import & Export**: PapaParse CSV parser with column mapping, JSON export, and sample CSV templates.

---

## ⚡ Core Features

### 1. Interactive Telemetry Overview Dashboard
- **Live KPI Strip**: Current Load (kWh/h), Predicted Next 24h Usage (ToD-adjusted), Active Anomalies count, and Estimated Excess Cost.
- **Primary Time-Series Chart**: Visualizes actual load line, predicted regression band, and highlighted anomaly markers (red for high severity, amber for medium/low). Click any marker to open its investigation drawer.
- **Secondary Analytics**:
  - Residual scatter plot (Actual − Predicted) with MAD/IQR fences.
  - Hourly load profile comparing weekday vs. weekend diurnal cycles.
  - Regression model performance (RMSE, MAE, $R^2$) and learned feature weights.
  - Real-world 30-day projected bill, peak/off-peak cost split, and carbon footprint ($kg\text{ CO}_2e$).

### 2. Readings Ledger & Smart Ingestion
- Searchable, sortable, and paginated table (25 rows/page) with tariff-tier badges and anomaly indicators.
- **CSV Importer**: Drag-and-drop CSV upload with automatic column detection, manual mapping, out-of-order timestamp sorting, and automatic model retraining.
- **Dual-Mode Manual Entry**:
  - *Interval Usage Mode*: Log discrete interval consumption with live regression forecast previews.
  - *Cumulative Meter Dial Mode*: Enter total odometer readings ($kWh$); WattWise calculates elapsed hours, delta kWh, and hourly averages automatically.
- **Downloadable CSV Template** & Filtered CSV Export.

### 3. Anomaly Inbox & Investigation Drawer
- Filter anomalies by status (`Open`, `Acknowledged`, `Resolved`), severity (`High`, `Medium`, `Low`), or text search.
- **Slide-Over Investigation Drawer**:
  - Detailed telemetry at trigger timestamp (Actual, Predicted, Z-score, Voltage, Ambient Temp).
  - Gemini AI root-cause explanation (e.g. HVAC run-on, equipment surge, phantom standby).
  - Actionable remediation checklist for maintenance teams.
  - Persisted user notes for audit trails and ticket logging.
  - Deduplicated alerting logic to prevent alert noise.

### 4. Appliance Load Inventory
- Bottom-up inventory of circuits, HVAC units, kitchen appliances, and EV chargers.
- Compares rated nameplate daily consumption against metered 7-day averages to identify unmodeled base load or energy leaks.

### 5. What-If Usage & Bill Simulator
- Adjust ambient temperature delta ($-6^\circ\text{C}$ to $+10^\circ\text{C}$), tariff overrides, added appliance kW loads, and overnight phantom standby reductions.
- Live 24-hour baseline vs. scenario projection chart with monthly and annualized financial deltas.

### 6. Gemini Vision Meter & Bill Scanner
- Upload or snap photos of analog dial meters, digital LCD panels, or paper utility bills.
- Multimodal OCR extracts cumulative kWh, voltage, current, billing periods, and effective tariff rates with authoritative sanity checks.

### 7. Real-Time Global Weather & Grid Carbon Sync
- **Worldwide Weather**: Pull live ambient temperature, humidity, wind speed, and 24-hour forecast from Open-Meteo for any city across the globe.
- **Weather Enrichment**: Retroactively replace estimated temperatures in historical readings with real observed hourly weather data and refit the regression baseline.
- **Live National Grid Mix**: Stream real-time carbon intensity ($g\text{CO}_2/kWh$) and generation fuel breakdown from the UK National Grid ESO and European national grids (Germany, France, Spain, Italy, etc.).
- **Auto-Refresh**: Optional 5-minute background polling keeps telemetry synchronised.

### 8. Multi-Currency & Time-of-Day Tariffs
- Fully supports **12 global currencies**: `USD ($)`, `EUR (€)`, `GBP (£)`, `INR (₹)`, `CAD (CA$)`, `AUD (A$)`, `JPY (¥)`, `SGD (S$)`, `AED`, `CHF`, `BRL (R$)`, and `ZAR (R)`.
- Configurable Time-of-Day multipliers for peak hours (09:00–12:00, 17:00–22:00) and off-peak hours (22:00–06:00).

---

## 🚀 Getting Started

### Prerequisites

- **Node.js**: v20.0.0 or higher
- **npm** or **bun**
- **Google Cloud / Firebase Project** with Firestore and Authentication enabled
- **Gemini API Key** from [Google AI Studio](https://aistudio.google.com/)

---

### Installation

1. **Clone the repository:**
   ```bash
   git clone https://github.com/<your-username>/wattwise.git
   cd wattwise
   ```

2. **Install dependencies:**
   ```bash
   npm install
   ```

3. **Configure Environment Variables:**
   Copy `.env.example` to `.env`:
   ```bash
   cp .env.example .env
   ```
   Edit `.env` and fill in your Gemini API key:
   ```env
   # GEMINI_API_KEY: Required for Gemini AI anomaly diagnosis and vision OCR.
   GEMINI_API_KEY="your_actual_gemini_api_key_here"

   # PORT: (Optional) Local server port (defaults to 3000)
   PORT=3000

   # APP_URL: Base URL of the deployment
   APP_URL="http://localhost:3000"
   ```

4. **Configure Firebase Credentials:**
   Ensure `firebase-applet-config.json` exists in the project root:
   ```json
   {
     "projectId": "your-firebase-project-id",
     "appId": "your-web-app-id",
     "apiKey": "your-web-api-key",
     "authDomain": "your-project.firebaseapp.com",
     "firestoreDatabaseId": "(default)",
     "storageBucket": "your-project.firebasestorage.app",
     "messagingSenderId": "your-sender-id"
   }
   ```
   *(Note: If using a custom named database ID in Firestore Enterprise, specify it in `firestoreDatabaseId`.)*

5. **Deploy Firestore Security Rules:**
   Deploy the hardened rules from `firestore.rules` to your Firebase project:
   ```bash
   firebase deploy --only firestore:rules
   ```

---

## 💻 Running the Application

### Development Mode
Runs the Express backend with Vite middleware in development mode:
```bash
npm run dev
```
Open [http://localhost:3000](http://localhost:3000) in your browser.

### Type Checking & Linting
```bash
npm run lint
```

### Production Build
Compile frontend assets into `dist/` and run the full-stack server:
```bash
npm run build
npm start
```

---

## 📡 Backend API Reference

All protected endpoints require a Firebase Auth ID token passed in the `Authorization` header: `Bearer <FIREBASE_ID_TOKEN>`.

| Method | Endpoint | Description |
|---|---|---|
| `GET` | `/api/health` | Healthcheck and service availability |
| `POST` | `/api/model/train` | Fits multivariate Ridge regression and scores readings |
| `POST` | `/api/readings/score` | Scores a single live reading against a model JSON |
| `POST` | `/api/ai/detect-anomalies` | Gemini AI root-cause clustering and remediation steps |
| `POST` | `/api/ai/scan-meter-or-bill` | Gemini Vision OCR for electricity dials or utility bills |
| `GET` | `/api/realtime/weather` | Open-Meteo live weather and 24h temperature forecast |
| `POST` | `/api/realtime/enrich-readings` | Enriches past readings with observed hourly temps |
| `GET` | `/api/realtime/grid` | UK National Grid & European live carbon intensity & fuel mix |

### Live IoT Scoring Example (curl)
```bash
curl -X POST https://your-domain.com/api/readings/score \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer <FIREBASE_ID_TOKEN>" \
  -d '{
    "model": <EXPORTED_MODEL_JSON>,
    "baselineTempC": 24,
    "reading": {
      "timestamp": "2026-12-23T18:00:00.000Z",
      "kwh": 5.4,
      "ambientTempC": 28.5,
      "lag1Kwh": 3.1,
      "lag24Kwh": 3.2
    }
  }'
```

---

## 🗄️ Firestore Database Schema

All user data is strictly scoped under `/users/{userId}/*` in Cloud Firestore:

- **`/users/{userId}/meters/{meterId}`**: Meter metadata, tariff rate, currency, baseline temp, sensitivity threshold ($z$), ToD multipliers, and billing cycle start day.
- **`/users/{userId}/readings/{readingId}`**: Individual hourly telemetry entries (actual kWh, predicted kWh, residual, Z-score, anomaly severity, voltage, current, ambient temperature).
- **`/users/{userId}/appliances/{applianceId}`**: Sub-appliance inventory with wattage, quantity, and daily runtime hours.
- **`/users/{userId}/alerts/{alertId}`**: Saved anomaly incidents with Gemini AI root cause, excess kWh, extra cost, status, and user investigation notes.
- **`/users/{userId}/models/{modelId}`**: Persisted Ridge regression feature weights, intercept, rolling mean/std, RMSE, MAE, and $R^2$ accuracy score.

---

## 🐙 How to Push into a Git Repository

Follow these steps to initialize and push this codebase to GitHub, GitLab, or Bitbucket:

1. **Initialize Git (if not already initialized):**
   ```bash
   git init
   ```

2. **Verify `.gitignore` is in place:**
   Confirm that `.env`, `node_modules`, and `dist` are ignored:
   ```bash
   git status
   ```

3. **Stage all files:**
   ```bash
   git add .
   ```

4. **Commit the files:**
   ```bash
   git commit -m "Initial commit: WattWise – AI Electricity Anomaly Detective"
   ```

5. **Set the main branch and add your remote repository:**
   ```bash
   git branch -M main
   git remote add origin https://github.com/<your-username>/wattwise.git
   ```

6. **Push to the repository:**
   ```bash
   git push -u origin main
   ```

*(Tip: If working directly within Google AI Studio, you can also click the built-in **Push to GitHub** action button in the chat interface to connect and export your repository directly.)*

---

## 🔒 Security Best Practices

- **Zero Hardcoded Secrets**: Gemini API keys and sensitive credentials remain exclusively on the server runtime.
- **Owner-Scoped Firestore Rules**: Strict security rules prevent any cross-user data access; documents can only be created, read, updated, or deleted by the authenticated user whose UID matches the document path.
- **Input Validation**: All Express endpoints validate incoming payloads with strict `zod` schemas.
- **Transient Error Handling**: Dev server WebSocket rejections in cloud iframe containers are safely filtered to ensure uninterrupted user workflows.

---

## 📄 License

This project is licensed under the Apache License, Version 2.0. See the [LICENSE](LICENSE) file for details.
