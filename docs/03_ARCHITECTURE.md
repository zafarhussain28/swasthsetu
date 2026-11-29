# 03 — Architecture

## 1. System overview

```
┌───────────────────────── Browser clients (one React/Vite PWA codebase) ─────────────────────────┐
│ /worker (offline PWA)   /patient (mobile web)   /doctor (desktop-first)   /admin (monitor)     │
│  IndexedDB (Dexie) outbox + cache, service worker, MediaRecorder, i18next, Triage engine (TS)   │
└───────────────┬───────────────────────────────────────────────────────────────────────────────┘
                │ HTTPS (REST + SSE/WebSocket)
        ┌───────▼────────┐        ┌──────────────────────┐
        │ FastAPI (api)  │───────►│ PostgreSQL (Supabase  │
        │ auth, policy,  │        │ free tier) + file     │
        │ episodes, sync,│        │ storage (private)     │
        │ messages, jobs │        └──────────────────────┘
        │ Triage engine  │
        │ (Python)       │──── HTTP ───►┌─────────────────────────┐
        └───────┬────────┘              │ ML service (apps/ml)    │
                │ scheduled jobs        │ IndicWhisper hi/te ASR  │
                ▼                       │ optional triage ML      │
        GitHub Actions cron / pg_cron   │ (local GPU/CPU or Colab)│
                                        └─────────────────────────┘
```

Principles: **one domain model, multiple interfaces**; UI is a projection of domain objects; the care episode is the spine; the network is optional for the worker.

## 2. Technology (all free / open source)

| Layer | Choice | Notes |
|---|---|---|
| Frontend | React 18, Vite, TypeScript (strict), Tailwind, Zustand or TanStack Query, react-router | Route groups per role; lazy-loaded |
| PWA / offline | vite-plugin-pwa (Workbox), Dexie (IndexedDB) | Precache shell, fonts, translations, facility seed |
| i18n | i18next + react-i18next | en/hi/te; see `docs/06` |
| Audio | MediaRecorder API (webm/opus on Android Chrome) | Clips stored as Blobs in IndexedDB |
| Maps | Leaflet + OpenStreetMap tiles | Tiles need internet; offline falls back to list + distances |
| Backend | FastAPI, SQLAlchemy 2, Alembic, Pydantic v2 | Python 3.11+ |
| Auth | Own JWT (PyJWT) + argon2 | Email OTP via free SMTP, or console/simulated OTP in demo mode |
| DB | PostgreSQL (Supabase free) in deploy; SQLite for local dev only if migrations stay compatible | RLS deny-all + backend connection |
| Storage | Supabase Storage (private bucket) or local disk in dev | Signed URLs, minutes TTL |
| Jobs | APScheduler in dev; **GitHub Actions cron** or pg_cron in deploy | Free hosts sleep; don't rely on in-process schedulers in deploy |
| Realtime | Server-Sent Events (simple) with polling fallback | Doctor queue updates |
| ASR | AI4Bharat IndicWhisper checkpoints (hi, te) via HF Transformers | Async; local GPU, Colab, or `ASR_MODE=mock` |
| Triage ML (optional) | scikit-learn / XGBoost + SHAP | Only if MIMIC-IV-ED access granted; behind a flag |
| Testing | Vitest, pytest, Playwright | Offline e2e required |
| CI | GitHub Actions | lint, types, tests, golden parity |
| Hosting | Vercel/Netlify/GH Pages (web); Render/Railway/Fly free tier (api) or local for demo | Document cold starts |
| Bot protection | Cloudflare Turnstile or hCaptcha (free) | On registration/login |

## 3. Repo layout

```
apps/web/src/
  app/            router, providers, layout
  modules/
    worker/       registration, intake, audio, vitals, triage-result, emergency, tasks, inbox
    patient/      next-step, medicines, tests, timeline, consent, help
    doctor/       queue, case, prescription, availability, specialist
    admin/        needs-attention, analytics, facilities, roster, policy
  core/
    triage/       TS engine (reads packages/shared/triage_rules.v1.json)
    offline/      dexie db, outbox, sync client, storage-quota
    i18n/         resources (en/hi/te), language switcher
    auth/ api/ ui/ (design system components)
apps/api/app/
  main.py  config.py  db.py
  auth/ policy/ audit/ users/ patients/ episodes/ intake/ triage/ sync/ audio/
  prescriptions/ messages/ facilities/ recovery/ tasks/ analytics/ jobs/ admin/
  episodes/state_machine.py   (only place that changes episode status)
apps/ml/        asr_service.py, phrase_lexicon/, triage_ml/ (optional), notebooks/
packages/shared/ triage_rules.v1.json, schemas, golden-test loader
data/           scenarios/*.json, facilities_seed.json, mock_registry.json, roster_sample.csv
```

## 4. Offline architecture (worker PWA)

**Local DB (Dexie) tables:** `session`, `patients`, `episodes`, `intakes`, `vitals`, `audio_clips` (Blob), `triage_results`, `tasks`, `messages`, `facilities`, `outbox`, `meta` (last sync, schema version).

**Outbox event:** `{ client_event_id (uuid), type, entity_id, payload, priority (0=RED,1=YELLOW,2=GREEN,3=other), device_time, attempts, status }`.

**Sync protocol**
1. `POST /sync/push` with batches ordered by priority. Server applies each event idempotently by `client_event_id` and returns per-event result (`applied | duplicate | rejected(reason)`).
2. Audio: `PUT /audio/{client_clip_id}` after the owning case is acknowledged; resumable by retry; server returns hash for verification.
3. `GET /sync/pull?since=<server_cursor>` returns updates for the worker's assigned patients: new messages, task changes, doctor decisions, facility changes.
4. Conflicts: append-only events + server reconciliation; per-field last-write-wins with audit entry. **No CRDT claims.**
5. Backoff with jitter; resume on `online` event and on app focus; show status in UI.

**Triage Stage A** runs in the client from `packages/shared/triage_rules.v1.json`. **Stage B** runs on the server after sync (ASR, phrase matching, optional ML) and can only upgrade severity; the server pushes an "upgrade" notification to doctor and worker.

**Offline session:** refresh token kept in IndexedDB; unlocked with a local PIN; max offline window from `policy.offline_max_days` (default 7); then re-auth required.

## 5. Backend module responsibilities

- `policy/` — all authorization decisions (`can_view_patient(user, patient)`, `can_open_case(user, case)`, …). Single source of truth; tested exhaustively.
- `audit/` — append-only writer, used by decorators/middleware on every sensitive route.
- `episodes/state_machine.py` — allowed transitions, guards, side-effects (create tasks, notifications).
- `triage/` — Python engine (parity with TS), result persistence, Stage B orchestration.
- `sync/` — idempotent event application, cursor-based pull.
- `prescriptions/` — immutable versions, hashing, footer composition.
- `messages/` — template registry, builder, delivery to inbox/patient page/simulated SMS log.
- `facilities/` + `recovery/` — Haversine search, capability filter, unavailability reports, recovery attempts.
- `jobs/` — scheduled tasks (see `docs/08`).
- `analytics/` — SQL views/materialized tables from `episode_events`.

## 6. Authentication and sessions

- Registration → email OTP → account state machine (`docs/08`).
- Web: httpOnly, Secure, SameSite=Lax cookies; CSRF token on state-changing requests.
- Roles in token claims are hints only; **authoritative checks hit the DB via `policy/`**.
- Admin and doctor: optional TOTP (nice-to-have). Admin: re-auth for sensitive actions.
- Worker device binding: device id stored at activation; new device → step-up OTP.

## 7. Configuration

Env vars (`.env.example` with placeholders): `API_PORT=8100`, `DATABASE_URL`, `JWT_SECRET`, `ASR_MODE=mock|local|remote`, `ASR_URL`, `ML_TRIAGE_ENABLED=false`, `REGISTRY_MODE=mock|hpr_sandbox`, `SMTP_*` (optional), `SIMULATED_OTP=true` (dev/demo), `STORAGE_MODE=local|supabase`, `TURNSTILE_*` (optional).

Runtime policy values live in the `policy` DB table (`docs/08`), not env vars.

## 8. Error handling and logging

- Error envelope: `{ "error": { "code": "POLICY_DENIED", "message_key": "errors.policy_denied", "request_id": "..." } }`.
- Structured JSON logs with request id; **no PHI**; redact by default.
- `/healthz` (api, db, ml reachability).

## 9. Deployment (free)

- Demo-grade: run api + ml locally on a laptop, web on Vercel or local; or api on a free host with documented cold starts.
- ASR is async; show "transcribing…" and never block triage.
- Seed script creates demo users (labelled `demo`), facilities, roster, scenarios, a mock registry.

## 10. Key design decisions (also in MEMORY.md)

1. Single frontend codebase with role route groups (less duplication than separate apps).
2. Frontend never queries the DB directly.
3. Two triage engines (TS, Python) bound by one rules file and golden tests.
4. Prescription is an immutable, hashed, versioned record.
5. Admin is an exception handler, not an approver of every action.
6. Distances are straight-line (Haversine) and labelled approximate; no paid routing API.
