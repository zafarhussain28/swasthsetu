# MEMORY — Decisions, Constraints, State

The agent **must read this before adding anything** and **update it** when it decides, learns, or changes something. Newest entries at the bottom of each section.

## 1. Project constants

- Name: SwasthSetu. Problem statement: SIH26133 (public healthcare access, rural/underserved).
- Type: student major project; prototype; **not a medical device**; synthetic data only.
- Languages: UI `en`, `hi`, `te`; audio `hi`, `te`, `unknown`. **Marathi dropped.**
- Headline metric: care-completion rate. Secondary: time-to-appropriate-care, RED recall, drop-off, recovery rate, offline sync success.
- Cost constraint: **₹0** — free tiers and open source only.

## 2. Decisions (ADR log)

| ID | Decision | Reason |
|---|---|---|
| D-01 | Vitals are **manual entry** by the worker; no Bluetooth sensors | Removes device compatibility and BLE complexity |
| D-02 | Facility directory shows **location + capability only; no medicine/test stock** | Avoids stale-data problem and staff update burden |
| D-03 | Everything free/free-tier; SMS and OTP **simulated** (SMTP optional) | Student project, no budget |
| D-04 | Emergency detection is **layered, upgrade-only**: rules + NEWS2/pathway checklists + phrases (+ optional ML) | Accuracy via redundancy; safety |
| D-05 | Emergency path is **fully on-device**; ASR/ML are Stage B only | Works offline; ASR unreliable on village speech |
| D-06 | Use **IndicWhisper hi/te**, not stock Whisper | Stock Whisper performs poorly zero-shot on Indic languages |
| D-07 | Vitals shown with **Latin digits** in all languages | Unambiguous clinical numbers |
| D-08 | Messages built from **human-verified templates**, not runtime machine translation | Safety and predictability |
| D-09 | Doctor's prescription is **verbatim, immutable, hashed, versioned**; only the wrapper is translated | Requirement from user; legal/clinical integrity |
| D-10 | Roles: patient, worker, doctor (specialist = doctor with specialty), admin. No facility-staff role | Simplicity |
| D-11 | **Admin = exceptions handler**, no PHI access; verification, onboarding, routing, security responses are automated | User requirement; scalability; privacy |
| D-12 | Doctor verification via registry **adapter**: `mock` default, `hpr_sandbox` optional; never auto-approve when registry is unreachable | Honesty and safety |
| D-13 | Worker onboarding by **roster CSV + invite code + OTP + device binding** | No registry exists for ASHAs; automation |
| D-14 | Single React codebase with role route groups; worker is an offline PWA | Less duplication |
| D-15 | FastAPI is the **only** path to the DB (no direct browser DB access); RLS deny-all as defence in depth | Prevent leaks |
| D-16 | Own JWT auth (PyJWT + argon2); optional free SMTP | Control, no paid auth |
| D-17 | Two triage engines (TS + Python) share one rules JSON and golden tests | Offline requirement + server parity |
| D-18 | Distances are **straight-line Haversine**, labelled approximate; no paid routing | Free |
| D-19 | Offline conflict policy: append-only events + server reconciliation; **no CRDT claims** | Honesty, simplicity |
| D-20 | Drop-off handled by **rules** (overdue → worker task), not ML | Synthetic-trained ML adds no real value |
| D-21 | Optional ML layer only if **MIMIC-IV-ED** access is granted; never trained on NEWS2-derived labels | Avoid fake intelligence |
| D-22 | Scheduled jobs via GitHub Actions cron or pg_cron (not in-process on sleeping hosts) | Free hosts sleep |
| D-23 | **Use PostgreSQL 16 via Docker Compose** locally, not SQLite (per `docs/12 §3`; overrides SQLite option in `docs/03` & `04-code-quality.md`) | Triggers, RLS, `SKIP LOCKED` parity |
| D-24 | Same-origin API behind web proxy (`/api/*`) in dev and deploy (per `docs/12 §3`) | Avoids SameSite/CORS cookie breaks |
| D-25 | Serialize `episode_events.sync_seq` inserts with `pg_advisory_xact_lock` so commit order equals sequence order | Prevents skipped/missed sync events under concurrent transactions |
| D-26 | Native PG enums only for stable sets (`role`, `lang`, `audio_lang`, `triage_level`, `pathway`, `consciousness`); `TEXT + CHECK` for evolving sets (`episode_status`, `task_status`, `task.type`, `asr_status`, `facility_type`, `verify_status`, `message.channel`) | Avoids `ALTER TYPE` migrations later |
| D-27 | Primary ASR uses **Cloudflare Workers AI free tier** (`@cf/openai/whisper-large-v3-turbo`) via `AsrProvider` adapter with daily Neuron budget guard & separate cloud-transcription consent (per `docs/13`; overrides IndicWhisper-only primary in D-06/`docs/03`/`docs/05`; `LocalIndicProvider` remains fallback) | Free-tier hosted Hindi/Telugu ASR without local GPU |
| D-28 | `vitals` DB CHECKs block only impossible bounds (nullable for not measured, RR loose `<= 200`); pathway-aware validation (`> 100` neonate hard-block, `> 60` confirm) in app code; clinical thresholds remain config-only | Keeps clinical thresholds out of DB while allowing neonate RR |
| D-29 | `consents.allow_cloud_transcription` is single source of truth; `audio_clips` stores capture-time snapshot | Clear privacy boundary per `docs/13 §7` |
| D-30 | `patients` stores `age_months` and `age_days` alongside `age_years`/`dob` with consistency CHECK | Exact child/neonate age rules |
| D-31 | `escalate_with_symptoms` includes all 5 symptoms (`chest_pain`, `severe_headache`, `vision_change`, `breathlessness`, `confusion`) for both `temp <= 35.0` and `SBP >= 220` (`clinician_review: pending`) | Aligns `docs/05 §3` prose and config |
| D-32 | Patient role has read-only access to public non-PHI `GET /facilities` and patient-scoped tasks via `GET /episodes/{id}` allow-list DTO | Satisfies `docs/02 US-P2` & `docs/11` without PHI leak |
| D-33 | UI i18n `_review: pending` tracked in sidecar `review.json` per namespace (`docs/06 §2`); inline `_review` in API templates and `triage_rules.v1.json` | Keeps i18next key parity clean |
| D-34 | `recovered` is an event in `episode_events`, never a persisted `care_episodes.status`; DB CHECK matches `EpisodeStatus` enum | Multiple blocked tasks keep episode `blocked` until 0 remain |
| D-35 | Prescriptions in `emergency_transfer`/`pending_outcome` do not exit emergency; tasks defer until `outcome_recorded`; claim lock orthogonal to status | Ensures arrival/outcome always closes emergency loop |
| D-36 | Data events (intake/vitals/triage) always persist even if transition returns 409 (`transition_rejected` recorded); effects write to `jobs` transactional outbox | Zero loss of severity-raising offline data |
| D-37 | Consent withdrawal: worker, doctor, and caregiver access is denied immediately; patient keeps access to own data until deletion; break-glass `SUMMARY_MIN` for an active RED episode remains allowed | Balances patient autonomy with emergency life safety |
| D-38 | Policy layer returns `AccessScope` (`NONE`, `FULL_CLINICAL`, `SIMPLIFIED_PATIENT`, `CAREGIVER_LIMITED`, `SUMMARY_MIN`) with allow-list DTOs; wrong-relationship IDs return identical 404 to missing IDs; role blocks return 403 | Prevents IDOR enumeration and over-exposure |

## 3. Explicitly excluded (do not add)

Bluetooth sensors; medicine stock/availability; IVR; real SMS gateway; ABDM/ABHA production integration; live video; drop-off ML; learned matching/ranking; CRDT; federated learning; cough/image/ECG AI; transport coordination; outbreak ML/heatmaps (simple counts only); full consent-management UI (one consent + caregiver add/remove + withdrawal); separate native apps; Aadhaar collection.

## 4. Assumptions

- Worker has an Android phone with Chrome; intermittent connectivity.
- Doctors work on a laptop/desktop at the PHC with internet.
- Demo runs on a laptop (local api + ml) or free-tier hosts with documented cold starts.
- Clinical thresholds in `docs/05` are starting values pending clinician review.
- Hindi/Telugu strings drafted here are placeholders pending native review.
- Emergency numbers 108 (ambulance) and 112 (unified) are defaults; configurable per district.

## 5. Open questions (agent adds; user resolves)

- OQ-1 *(Resolved for M0–M6)* Use a fictional placeholder district until M7.
- OQ-2 Is PhysioNet/MIMIC access granted? (ML layer on/off)
- OQ-3 Is ABDM HPR sandbox access granted? (otherwise mock registry only)
- OQ-4 Which free host for the API (cold-start tolerance) or local-only demo?
- OQ-5 *(Partially resolved by D-37)* After consent withdrawal, worker/doctor/caregiver access closes while patient retains self-access until deletion and active RED break-glass `SUMMARY_MIN` remains allowed; clinical retention exceptions vs final purge schedule remain to confirm for M8.
- OQ-6 *(Resolved)* Show 108/112 only until a verified official mental-health helpline number is confirmed.
- OQ-7 Post-spike ASR accuracy on rural Hindi/Telugu recordings (`docs/13 §11`, pending `T-063a` and `T-111`).
- OQ-8 Cloudflare Workers AI data-usage and retention terms review (`docs/13 §7`, pending before sending consented audio).
- OQ-9 Clinician review confirmation of neonate RR rule (`> 70` in `triage_rules.v1.json`) vs pathway validation bounds (`> 100` hard-block, `> 60` confirm prompt).

### Pinned tool versions (upgraded in M0 for zero high/critical audit issues)
- Runtimes: Node `24.15.0`, `pnpm@9.15.4`, Python `3.11.9` (`.venv`), `postgres:16-alpine` (Docker Compose).
- Web/Shared: `react@18.3.1`, `vite@6.4.4`, `typescript@5.6.3`, `tailwindcss@3.4.17`, `react-router-dom@7.18.6`, `dexie@4.0.10`, `i18next@23.16.8`, `react-i18next@15.1.3`, `vite-plugin-pwa@1.2.0`, `zod@4.6.6`, `vitest@4.1.0`, `@playwright/test@1.64.0`, `postcss@8.5.34`, `@vitejs/plugin-react@5.1.4`, `eslint@9.16.0`, `prettier@3.4.2`, `openapi-typescript@7.4.4`.
- API: `fastapi==0.164.0`, `uvicorn==0.34.0`, `sqlalchemy==2.0.36`, `psycopg[binary]==3.2.3`, `alembic==1.14.0`, `pydantic==2.10.3`, `pydantic-settings==2.6.1`, `pyjwt==2.15.0`, `argon2-cffi==23.1.0`, `python-multipart==0.0.33`, `rapidfuzz==3.10.1`, `httpx==0.28.1`, `pytest==8.3.4`, `pytest-asyncio==0.24.0`, `hypothesis==6.122.1`, `ruff==0.8.3`, `mypy==1.13.0`, `pip-audit==2.7.3`.
- Reason for upgrades from initial briefing pins: `pnpm audit --audit-level=high` and `pip-audit` flagged advisories in `vite@5.4.11`, `vitest@2.1.8`, `zod@3.23.8`, `@playwright/test@1.49.1`, `postcss@8.4.49`, `@remix-run/router` (via `react-router-dom@6.28.0`), `fastapi==0.115.6`/`starlette==0.41.3`, `pyjwt==2.10.1`, and `python-multipart==0.0.19`. Upgrading and locking resolved all high/critical/known vulnerabilities.

## 6. Current state (agent updates at the end of every working session)

- Last completed task: T-020 (Milestone M1 Exit Gate passed: all T-010..T-021 verified)
- In progress: M2 T-030 🛑 (`triage_rules.v1.json` plan awaiting user approval)
- Blockers: _none_
- Next up: Review `apps/api/tests/fixtures/policy_expected_matrix.csv` and approve T-030 🛑 plan

## 7. Change log (newest last)

- 2026-11-28 T-001..T-007 M0 complete: monorepo scaffolded, Docker Compose `postgres:16-alpine` verified, `pnpm reset-demo` and `/healthz` live DB check passed, security audits clean (`0` high/critical in `pnpm audit`, `0` in `pip-audit`), Playwright `@offline` smoke passed.
- 2026-11-28 T-010..T-011 Implemented ordered Alembic migrations (`0001`–`0007`), SQLAlchemy models, `updated_at` triggers, advisory-lock-serialized `episode_events.sync_seq`, `prescription_versions`/`audit_events` immutability triggers, and RLS deny-all for `anon`/`authenticated`; verified upgrade/downgrade/upgrade and 32 pytest checks.
- 2026-11-28 T-012 Implemented table-driven `episodes/state_machine.py` + transactional `episodes/service.py` (`FOR NO KEY UPDATE`, idempotent `client_event_id`, transactional outbox `jobs`, stuck-blocked sweeper, `0008` migration removing persisted `'recovered'`), synced `docs/04 §3`, and verified 44 pytest tests + `mypy --strict`.
- 2026-11-28 T-013..T-014 Implemented argon2id password hashing, 15m JWTs, refresh token rotation with family reuse detection, httpOnly/SameSite=Lax cookies + double-submit CSRF, hashed OTPs (simulated sink + SMTP hook), 5-failure/15m brute-force lockout + step-up unlock, Turnstile/dev CAPTCHA hook, and `/auth/*` + `/me` endpoints; verified 49 pytest tests + `mypy --strict`.
- 2026-11-29 T-015, T-016, T-021 Implemented 45 relationship-based policy checks with `AccessScope` allow-list DTOs, migration `0009` security policy keys, independent 132-row expected CSV matrix, Hypothesis property tests, `@requires_policy` route-coverage guard, append-only audit writer & redacted admin summary, identical-404 masking, TOCTOU `FOR UPDATE` suspension test, and reusable IDOR/admin-no-PHI harness; updated `docs/07` and `docs/11`; verified 189 pytest tests + `mypy --strict`.
- 2026-11-29 T-017..T-020 Completed M1 web foundation: lazy role route groups (`/worker`, `/doctor`, `/patient`, `/admin`), `AuthProvider` + `RequireRole`, CSRF/refresh API client + OpenAPI typegen (`gen:api`, `check:contract`), light/dark design tokens + bundled Noto Sans/Devanagari/Telugu font subsets, core UI components (`Header`, `StatusChip`, `Wizard`, `FormField`, `SafetyBanner`, `TranscriptBanner`, `States`, `Toast`), 8-namespace en/hi/te i18n with `review.json` sidecars + `check:i18n`; M1 exit gate passed.

## 8. Glossary

- **Care episode:** bounded patient journey with required steps and completion criteria.
- **Assisted mode / Independent mode:** worker-operated vs patient-operated access to the same episode.
- **Stage A / Stage B:** on-device triage vs server-side enrichment (ASR, phrases, ML), upgrade-only.
- **Hard-RED:** a single vital or danger sign that alone forces RED.
- **NEWS2:** National Early Warning Score 2 (adult physiological score).
- **ETAT / IMNCI:** WHO emergency triage (children) / integrated childhood illness protocols.
- **Break-glass:** audited emergency access to a minimum summary.
- **Exceptions queue:** the only things the admin handles manually.
- **Golden scenarios:** reviewed test vignettes with expected levels, used for both triage engines.
