# SwasthSetu — Demo Runbook (`demo-v0`)

> **Prototype Notice:** SwasthSetu is a student major project (SIH26133) prototype. It is **not a medical device**. All accounts, facilities, patient records, SMS logs, and doctor registry lookups use **synthetic data only**.

---

## 1. Fresh Clone Setup (First Time Only)

Prerequisites: Node.js `>= 20.18`, `pnpm` (`>= 9.15`), **Python 3.11 or 3.12** (recommended for prebuilt wheels), and Docker Desktop.

```bash
git clone https://github.com/zafarhussain28/swasthsetu.git
cd swasthsetu
pnpm install

# Create Python 3.11/3.12 venv for the API backend
cd apps/api
# Windows PowerShell:
py -3.11 -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
# macOS / Linux:
# python3.11 -m venv .venv
# .venv/bin/pip install -r requirements.txt
cd ../..
```

*(Note: `pnpm demo` automatically copies `.env.example` to `.env` if `.env` is missing.)*

---

## 2. Quick Start (Single Command)

```bash
pnpm demo
```

This single command:
1. Copies `.env.example` → `.env` if needed.
2. Starts `postgres` via `docker compose up -d postgres`.
3. Runs `alembic upgrade head`.
4. Resets and seeds synthetic demo data (`pnpm reset-demo`, `< 20s`: 12 villages, 25 facilities incl. unavailable lab, `Sunita Devi`, and 4 demo accounts).
5. Builds the production PWA bundle (`VITE_DEMO_MODE=true`) so the Service Worker is active for offline reload.
6. Launches FastAPI on `http://localhost:8100` and `vite preview` (proxying `/api` → `:8100`) on **`http://localhost:4173`**.

---

## 3. Demo Credentials & Multi-Role Browser Rule

> **Important (One-Browser Session Collision):** Authentication uses `httpOnly` cookies scoped to `localhost:4173`. Logging in as Doctor in a second tab of the same browser replaces the Worker cookie. Open **Worker** in your main browser window, and open **Doctor**, **Patient**, or **Admin** in an **Incognito / Private window** or a second browser.

| Role | Email | Password | Route | Notes |
|---|---|---|---|---|
| **ASHA / Health Worker** | `worker@demo.swasthsetu.local` | `DemoWorker@2026` | `/worker` | Demo offline PIN: `1234` (auto-saved on first online worker login) |
| **PHC Doctor** | `doctor@demo.swasthsetu.local` | `DemoDoctor@2026` | `/doctor` | Open in Incognito / 2nd browser |
| **Patient** | `patient@demo.swasthsetu.local` | `DemoPatient@2026` | `/patient` | Open in Incognito / 2nd browser |
| **District Admin** | `admin@demo.swasthsetu.local` | `DemoAdmin@2026` | `/admin` | Includes `Reset demo data` link in demo mode |

---

## 4. 5-Minute Live Demo Script (Offline → Online → Care Completion)

1. **Visit Once Online, Then Go Offline (`~90s`)**
   - Open `http://localhost:4173` in Chrome/Edge and log in as **Worker** (`worker@demo.swasthsetu.local` / `DemoWorker@2026`). This caches the PWA shell (`sw.js`), facility directory, `Sunita Devi`, and offline PIN `1234`.
   - Open DevTools → Network → switch to **Offline**, then **reload** the page.
   - Unlock with PIN **`1234`** (or continue if active).
   - Tap **Start new visit**, select **Sunita Devi**, record consent, enter complaints and critical vitals (e.g., SpO2 `88%` or RR `26`).
   - Observe **Stage A on-device triage** produces **RED** in `<1s` with plain-language fired rules, `108/112` call actions, and nearest emergency-capable facilities.
   - Open **Sync center**: the event sits in priority queue (`RED` first) with status `Pending`.
2. **Reconnect & Sync (`~30s`)**
   - Switch Network back to **Online** (or tap **Send now**).
   - Outbox pushes to `POST /api/v1/sync/push` and marks `"Sent"` only after server acknowledgment.
3. **Doctor Queue, Claim & Verbatim Prescription (`~60s`)**
   - In an **Incognito / Private window**, open `http://localhost:4173` and log in as **Doctor**.
   - See the RED episode at the top of the queue (5 s polling), with the **Safety Banner**, vitals, fired rules, and **Prototype sample transcript**.
   - Click **Claim case**, enter a prescription (e.g., `Tab Paracetamol 500mg SOS`, test `CBC`), and submit.
   - Observe the **verbatim prescription** + **SHA-256 hash** + immutable version notice.
4. **Worker Inbox & Patient Recovery (`~60s`)**
   - In **Worker → Inbox**, view the 3-language wrapper (`EN` / `HI` / `TE`) with `"Draft translation, pending native review"` + verbatim Rx, and tap **Told patient**.
   - In another Incognito/browser session, log in as **Patient**: see **My next step**, progress counter (`0 of 2`), and the verbatim prescription.
   - Notice the assigned lab (`Nalgonda Old Lab`) shows **Preferred lab unavailable**; tap **Recover — find nearest open lab** to reroute to the nearest available lab, then tap **Mark done**.
   - Back in **Worker → Tasks**, tap **Prototype: Simulate missed follow-up** to generate a worker `visit_patient` follow-up task.
5. **Admin Non-PHI Aggregates, Mock Verification & Reset (`~30s`)**
   - Log in as **Admin**: confirm **zero individual patient records** are visible — only aggregate `RED`/`YELLOW`/`GREEN` counts and **care-completion rate %**.
   - Test **Doctor registration verification (Mock)** with `TSMC-DEMO-2026` / `TSMC` to see `doc.verify.auto_match` labelled `Prototype — mock registry`.
   - Click **Reset demo data** (top-right, visible in demo mode only) or run `pnpm reset-demo` (`< 20s`) to restore the clean starting state.

---

## 5. Known Limitations (Demo Prototype Scope)

- **Audio & ASR:** Voice recording works offline in-browser, while server ASR / Workers AI enrichment is deferred in this demo slice; the doctor view displays a clearly labelled **Prototype sample transcript**.
- **Polling instead of SSE:** Doctor queue polls every 5 seconds.
- **Simulated / Mock Components:** SMS delivery logs, missed follow-up trigger button, and doctor NMC/state council verification are simulated and visibly labelled `Prototype`.
