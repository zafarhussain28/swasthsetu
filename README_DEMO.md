# SwasthSetu — Demo Runbook (`demo-v0`)

> **Prototype Notice:** SwasthSetu is a student major project (SIH26133) prototype. It is **not a medical device**. All accounts, facilities, patient records, SMS logs, and doctor registry lookups use **synthetic data only**.

---

## 1. Quick Start (Single Command)

Prerequisites: Node.js `>= 20.18`, `pnpm`, Python `3.11+` (`apps/api/.venv`), and Docker Desktop running PostgreSQL (`swasthsetu-postgres`).

```bash
pnpm demo
```

This single command:
1. Starts `postgres` via `docker compose up -d postgres`.
2. Runs `alembic upgrade head`.
3. Resets and seeds synthetic demo data (`pnpm reset-demo`: 12 villages, 25 facilities, 4 demo accounts).
4. Launches the FastAPI backend on `http://localhost:8100` and the Vite PWA on `http://localhost:5173`.

---

## 2. Demo Credentials (Synthetic Data Only)

| Role | Email | Password | Route |
|---|---|---|---|
| **ASHA / Health Worker** | `worker@demo.swasthsetu.local` | `DemoWorker@2026` | `/worker` |
| **PHC Doctor** | `doctor@demo.swasthsetu.local` | `DemoDoctor@2026` | `/doctor` |
| **Patient** | `patient@demo.swasthsetu.local` | `DemoPatient@2026` | `/patient` |
| **District Admin** | `admin@demo.swasthsetu.local` | `DemoAdmin@2026` | `/admin` |

---

## 3. 5-Minute Live Demo Script (Offline → Online → Care Completion)

1. **Offline Worker Intake & Emergency (`~90s`)**
   - Log in as **Worker** at `http://localhost:5173` (or unlock offline mode with PIN after initial setup).
   - Switch browser DevTools Network tab to **Offline**.
   - Tap **Start new visit**, select **Sunita Devi**, record consent, enter complaints and critical vitals (e.g., SpO2 `88%` or RR `26`).
   - Observe **Stage A on-device triage** produces **RED** in `<1s` with plain-language fired rules, `108/112` call actions, and nearest emergency-capable facilities.
   - Open **Sync center**: the event sits in priority queue (`RED` first) with status `Pending`.
2. **Reconnect & Sync (`~30s`)**
   - Switch browser DevTools Network tab back to **Online** (or tap **Send now**).
   - Outbox pushes to `POST /api/v1/sync/push` and marks `"Sent"` only after server acknowledgment.
3. **Doctor Queue, Claim & Verbatim Prescription (`~60s`)**
   - Open a second window/incognito tab and log in as **Doctor**.
   - See the RED episode at the top of the queue (5 s polling), with the **Safety Banner**, vitals, fired rules, and **Prototype sample transcript**.
   - Click **Claim case**, enter a prescription (e.g., `Tab Paracetamol 500mg SOS`, test `CBC`), and submit.
   - Observe the **verbatim prescription** + **SHA-256 hash** + immutable version notice.
4. **Worker Inbox & Patient Recovery (`~60s`)**
   - In **Worker → Inbox**, view the 3-language wrapper (`EN` / `HI` / `TE`) with `"Draft translation, pending native review"` + verbatim Rx, and tap **Told patient**.
   - Log in as **Patient**: see **My next step**, progress counter (`0 of 2`), and the verbatim prescription.
   - Notice the assigned lab (`Nalgonda Old Lab`) is marked **Preferred lab unavailable**; tap **Recover — find nearest open lab** to reroute to the nearest available lab, then tap **Mark done** to advance progress.
   - Back in **Worker → Tasks**, tap **Prototype: Simulate missed follow-up** to generate a worker `visit_patient` follow-up task.
5. **Admin Non-PHI Aggregates & Mock Verification (`~30s`)**
   - Log in as **Admin**: confirm **zero individual patient records** are visible — only aggregate `RED`/`YELLOW`/`GREEN` counts and **care-completion rate %**.
   - Test **Doctor registration verification (Mock)** with `TSMC-DEMO-2026` / `TSMC` to see the automatic rule decision (`doc.verify.auto_match`) labelled `Prototype — mock registry`.

---

## 4. Known Limitations (Demo Prototype Scope)

- **Audio & ASR:** Voice recording works offline in-browser, while server ASR / Workers AI enrichment is deferred in this demo slice; the doctor view displays a clearly labelled **Prototype sample transcript**.
- **Polling instead of SSE:** Doctor queue polls every 5 seconds.
- **Simulated / Mock Components:** SMS delivery logs, missed follow-up trigger button, and doctor NMC/state council verification are simulated and visibly labelled `Prototype`.
- **Single-laptop setup:** Designed for local demo (`localhost:5173` + `localhost:8100` + Docker Postgres).
