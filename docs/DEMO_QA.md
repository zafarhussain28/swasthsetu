# SwasthSetu — Demo Q&A (Honest Scope & Technical Answers)

> **Prototype Notice:** SwasthSetu is a student major project (SIH26133) prototype. It is **not a medical device**. All data shown in the demo is synthetic.

---

## 1. What is real vs. what is simulated?

| Component | Real in `demo-v0` | Simulated / Deferred |
|---|---|---|
| **Offline PWA & Storage** | Real `vite-plugin-pwa` Service Worker (`sw.js`), IndexedDB/Dexie v2 storage, salted PBKDF2 offline PIN, priority outbox (`RED` first), in-browser audio recording | — |
| **On-Device Stage A Triage** | Real deterministic TS + Python engines (`packages/shared` & `apps/api/app/triage`) evaluating `triage_rules.v1.json` with 100% offline execution | Server Stage B ASR / ML upgrade layer (deferred; doctor UI shows a clearly labelled **Prototype sample transcript**) |
| **Sync & Backend API** | Real FastAPI + PostgreSQL 16 (`POST /api/v1/sync/push`, idempotent `client_event_id`, RED-first, Alembic migrations, SQL triggers) | Real-time SSE stream (replaced by 5-second polling in `demo-v0`) |
| **Doctor Prescription** | Real immutable `prescription_versions` table with SHA-256 hash + DB trigger blocking `UPDATE`/`DELETE` + 3-language wrapper | Native clinician/translator sign-off (messages visibly marked `Draft translation, pending native review`) |
| **Last-Mile Recovery** | Real Haversine rerouting against seeded facility availability + `RecoveryAttempt` DB log + patient/worker task completion | Live facility stock API & real SMS/IVR gateway (SMS logged in `sms_sim_log`; missed follow-up triggered via a `Prototype` button) |
| **Admin & Verification** | Real server-side `@requires_policy` RBAC, append-only `audit_events`, and zero-PHI SQL aggregates | Live NMC/HPR doctor registry API (mock registry lookup visibly labelled `Prototype — mock registry`) |

---

## 2. How was accuracy / correctness checked?

- **Cross-engine parity:** The TypeScript (worker browser) and Python (FastAPI server) triage engines run against **173 golden scenarios** (`143` generated boundary cases + `30` hand-written clinical vignettes) and must produce **byte-identical** results (`pnpm test:golden` and `pytest -m golden`).
- **Independent oracle & mutation testing:** Boundary scenarios are verified against a separate lookup-table reference oracle (`naiveOracle.ts`) and a threshold mutation suite (`80+` single-threshold `±1` mutations, `0` surviving).
- **Property tests:** `10,000` seeded random cases in TS and Hypothesis tests in Python verify **upgrade-only** severity monotonicity (no later layer can downgrade a higher severity).
- **Security & RBAC tests:** Every `/api/v1/*` route is covered by `@requires_policy` enforcement (`test_audit_and_idor.py`), IDOR cross-relationship tests, and DB-level prescription immutability tests (`207` pytest tests + `42` TS/web Vitest tests + `3` Playwright `@offline` E2E tests).

---

## 3. What is NOT clinically reviewed yet?

- All rules and numeric thresholds in `packages/shared/triage_rules.v1.json` (plus emergency waiting instructions `Q-12`/`Q-13` and inactive `proposed_additions` for heat illness and hyperpyrexia) carry `"clinician_review": "pending"` (`93` pending items in `pnpm report:review`).
- No threshold or pathway boundary (`16y` adult cutoff, neonatal/pediatric ranges, or NEWS2 bands) may be presented as clinically validated until a qualified clinician signs off via the generated review pack (`docs/results/clinician_review_pack.html`).
- All Hindi and Telugu triage reason strings and message wrappers carry a draft/pending-native-review status.

---

## 4. Privacy & the Prescription Lock

- **Relationship-based authorization:** Role alone is never enough. Workers see only their assigned patients; doctors see only cases routed/claimed by them; patients see only their own episodes; **Admin never sees individual patient records (zero PHI)** — enforced server-side via `apps/api/app/policy/`.
- **Minimal identifiers:** No Aadhaar or unnecessary PII is collected; consent is captured in the patient's language before visit details start.
- **Audit trail:** Sensitive reads, writes, logins, mock verifications, and demo resets append rows to `audit_events`.
- **Immutable prescription lock:** Once submitted by the doctor, `PrescriptionVersion.body_text` is stored **verbatim**, hashed with **SHA-256**, protected against modification by a PostgreSQL trigger (`UPDATE`/`DELETE` raises an exception), and never translated, summarized, or altered by AI — only the surrounding wrapper text is localized.

---

## 5. Cost (₹0 Budget)

- **₹0 / free-tier & open-source stack:** React + Vite + TypeScript + Dexie (MIT), FastAPI + SQLAlchemy + PostgreSQL 16 (open source), Noto Sans/Devanagari/Telugu self-hosted font subsets, Open-source Whisper/Cloudflare Workers AI free tier (planned for Stage B), and simulated SMS/mock registry in prototype mode. Zero paid APIs, SMS gateways, or cloud GPUs.

---

## 6. Roadmap (Post-`demo-v0`)

1. **Clinician & Native-Language Sign-off:** Complete clinician review of `triage_rules.v1.json` (`Q-01`–`Q-13`) and native Hindi/Telugu review of `review.json` strings.
2. **Stage B ASR & Server Enrichment:** Connect Cloudflare Workers AI Whisper (`@cf/openai/whisper-large-v3-turbo`) for Hindi/Telugu audio transcription with upgrade-only phrase triggers.
3. **Real-Time & Operational Readiness:** Replace 5 s polling with SSE notifications, add roster invite onboarding, patient OTP login, caregiver limited-scope grants, and scheduled overdue follow-up jobs.
