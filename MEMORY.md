# MEMORY — Decisions, Constraints, State

The agent **must read this before adding anything** and **update it** when it decides, learns, or changes something. Newest entries at the bottom of each section.

## 1. Project constants

- Name: SwasthSetu. Problem statement: SIH26133 (public healthcare access, rural/underserved).
- Type: student major project; prototype; **not a medical device**; synthetic data only.
- Languages: UI `en`, `hi`, `te`; audio `hi`, `te`, `unknown`. **Marathi dropped.**
- Headline metric: care-completion rate. Secondary: time-to-appropriate-care, RED recall, drop-off, recovery rate, offline sync success.
- Cost constraint: **₹0** — free tiers and open source only.
- Repo path (after M3 push): `C:\dev\swasthsetu` (fresh clone from `https://github.com/zafarhussain28/swasthsetu`).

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
| D-39 | Switch API dev port from `8000` to `8100` (`apps/web/vite.config.ts`, `package.json`, `.env.example`, `AGENTS.md`, Playwright config note, docs) | Host port `8000` is occupied by `supoclip-backend` |
| D-40 | Resolve 7 of 10 moderate/low `pnpm audit` findings via non-breaking upgrades (`vite@6.4.6`, `vitest@4.1.12`, `tsx@4.23.15`, `eslint@9.39.5`, `typescript-eslint@8.74.0`, `vite-plugin-pwa@1.3.0`); document remaining 3 moderate advisories (`glob`, `minimatch` via `workbox-build`, `i18next@23.16.8`) | Eliminates dev-server/test-runner issues without risky major upgrades |
| D-41 | Local worker demo quick-setup shortcut in `LoginPage.tsx` gated strictly behind `VITE_DEMO_MODE=true` (defaults to `false` in production builds); real worker onboarding is roster CSV + invite code + OTP + device binding in M8 (`D-13` / `T-103`) and `T-123a` tracks removing/disabling the shortcut before final demo | Allows safe M3 offline testing when explicitly enabled without exposing self-registration in production |
| D-42 | M4 ASR & sync stack uses FastAPI + PostgreSQL + local/Supabase private file storage + Cloudflare **Workers AI REST API** (`CF_ACCOUNT_ID` + Workers-AI-only `CF_API_TOKEN` read from `.env` per `docs/13`), with NO Cloudflare Worker, D1, or R2 required | Matches `docs/03`/`docs/13` architecture without unnecessary cloud lock-in |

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

### Pinned tool versions (upgraded in M0/M1 housekeeping for audit cleanliness)
- Runtimes: Node `24.15.0`, `pnpm@9.15.4`, Python `3.11.9` (`.venv`), `postgres:16-alpine` (Docker Compose). API dev port: `8100`.
- Web/Shared: `react@18.3.1`, `vite@6.4.6`, `typescript@5.6.3`, `tailwindcss@3.4.17`, `react-router-dom@7.18.6`, `dexie@4.0.10`, `i18next@23.16.8`, `react-i18next@15.1.3`, `vite-plugin-pwa@1.3.0`, `zod@4.6.6`, `vitest@4.1.12`, `@playwright/test@1.64.0`, `postcss@8.5.34`, `@vitejs/plugin-react@5.1.4`, `eslint@9.39.5`, `prettier@3.4.2`, `openapi-typescript@7.4.4`, `tsx@4.23.15`, `typescript-eslint@8.74.0`.
- API: `fastapi==0.164.0`, `uvicorn==0.34.0`, `sqlalchemy==2.0.36`, `psycopg[binary]==3.2.3`, `alembic==1.14.0`, `pydantic==2.10.3`, `pydantic-settings==2.6.1`, `pyjwt==2.15.0`, `argon2-cffi==23.1.0`, `python-multipart==0.0.33`, `rapidfuzz==3.10.1`, `httpx==0.28.1`, `pytest==8.3.4`, `pytest-asyncio==0.24.0`, `hypothesis==6.122.1`, `ruff==0.8.3`, `mypy==1.13.0`, `pip-audit==2.7.3`.
- Reason for upgrades from initial briefing pins: `pnpm audit --audit-level=high` and `pip-audit` flagged advisories in `vite@5.4.11`, `vitest@2.1.8`, `zod@3.23.8`, `@playwright/test@1.49.1`, `postcss@8.4.49`, `@remix-run/router` (via `react-router-dom@6.28.0`), `fastapi==0.115.6`/`starlette==0.41.3`, `pyjwt==2.10.1`, and `python-multipart==0.0.19`. Housekeeping before T-030 also patched `vite@6.4.6`, `vitest@4.1.12`, `tsx@4.23.15`, `eslint@9.39.5`, `typescript-eslint@8.74.0`, and `vite-plugin-pwa@1.3.0`.

### Frontend dependency audit log (`pnpm audit`, pre-T-030)
Initial count: 10 findings (9 moderate, 1 low; 0 high/critical). After non-breaking upgrades: **3 moderate remaining (0 low, 0 high, 0 critical)**:

| Package | Severity | Scope | Advisory | Status & Rationale |
|---|---|---|---|---|
| `esbuild` (`<=0.24.2`) | Moderate | Dev-only (`vite`, `tsx`, `vitest`) | `GHSA-67mh-4wv8-2f99` | **Fixed** via `vite@6.4.6` & `tsx@4.23.15` (`esbuild@0.28.2`) |
| `vitest` (`<4.1.11`) | Moderate | Dev-only (`apps/web`, `packages/shared`) | `GHSA-82fw-gwwq-j7x9` | **Fixed** via `vitest@4.1.12` |
| `@vitest/mocker` (`<4.1.11`, `<4.1.12`) | Moderate (2 advisories) | Dev-only (`vitest`) | `GHSA-82fw-gwwq-j7x9`, `GHSA-qxg6-89mg-rqv8` | **Fixed** via `vitest@4.1.12` |
| `vite` (`=6.4.4`) | Moderate | Dev-only (`apps/web`) | `GHSA-8g5g-mxqh-grgj` | **Fixed** via `vite@6.4.6` |
| `@eslint/plugin-kit` (`<0.3.4`) | Low | Dev-only (`eslint@9.16.0`) | `GHSA-xffm-g5w8-qvg7` | **Fixed** via `eslint@9.39.5` (`@eslint/plugin-kit@0.4.1`) |
| `minimatch` (eslint path `<11.0.1`) | Moderate | Dev-only (`typescript-eslint@8.18.0`) | `GHSA-g3hv-75wg-m249` | **Fixed** via `typescript-eslint@8.74.0` (`minimatch@11.x`) |
| `glob` (`<=14.0.1`) | Moderate | Dev/build-only (`vite-plugin-pwa@1.3.0 > workbox-build@7.4.1 > glob@11.1.0`) | `GHSA-3g3m-2fjr-6pw4` | **Deferred**: requires breaking override (`glob 11 -> 14`) inside upstream Workbox |
| `minimatch` (workbox path `<11.0.1`) | Moderate | Dev/build-only (`vite-plugin-pwa > workbox-build > glob@11.1.0 > minimatch@10.2.6`) | `GHSA-g3hv-75wg-m249` | **Deferred**: tied to `workbox-build > glob@11.1.0`; build-only globs |
| `i18next` (`23.16.8`, `<26.3.4`) | Moderate | **Runtime** (`apps/web`, `react-i18next@15.1.3`) | `GHSA-6jcc-5g8w-32mx` | **Deferred**: `23 -> 26` is a 3-major breaking upgrade; issue only triggers if untrusted input is passed to `addResourceBundle(..., deep=true, overwrite=true)` (we only load static bundled JSON) |

## 6. Current state (agent updates at the end of every working session)

- Last completed task: T-053 (M3 Worker PWA Core & Emergency Screen accepted pending post-M3 checks; moved repo path to `C:\dev\swasthsetu` after push)
- In progress: Stopping before M4 (`T-060`) — awaiting user `"Start M4"`
- Blockers: _none_
- Next up: Wait for `"Start M4"`; M4 reads `CF_ACCOUNT_ID` & Workers-AI-only `CF_API_TOKEN` from local `.env` for Workers AI REST API (`docs/13`, no CF Worker/D1/R2); wait for clinician CSV before running `scripts/apply_clinician_decisions.mjs` (`T-037`)

## 7. Change log (newest last)

- 2026-11-28 T-001..T-007 M0 complete: monorepo scaffolded, Docker Compose `postgres:16-alpine` verified, `pnpm reset-demo` and `/healthz` live DB check passed, security audits clean (`0` high/critical in `pnpm audit`, `0` in `pip-audit`), Playwright `@offline` smoke passed.
- 2026-11-28 T-010..T-011 Implemented ordered Alembic migrations (`0001`–`0007`), SQLAlchemy models, `updated_at` triggers, advisory-lock-serialized `episode_events.sync_seq`, `prescription_versions`/`audit_events` immutability triggers, and RLS deny-all for `anon`/`authenticated`; verified upgrade/downgrade/upgrade and 32 pytest checks.
- 2026-11-28 T-012 Implemented table-driven `episodes/state_machine.py` + transactional `episodes/service.py` (`FOR NO KEY UPDATE`, idempotent `client_event_id`, transactional outbox `jobs`, stuck-blocked sweeper, `0008` migration removing persisted `'recovered'`), synced `docs/04 §3`, and verified 44 pytest tests + `mypy --strict`.
- 2026-11-28 T-013..T-014 Implemented argon2id password hashing, 15m JWTs, refresh token rotation with family reuse detection, httpOnly/SameSite=Lax cookies + double-submit CSRF, hashed OTPs (simulated sink + SMTP hook), 5-failure/15m brute-force lockout + step-up unlock, Turnstile/dev CAPTCHA hook, and `/auth/*` + `/me` endpoints; verified 49 pytest tests + `mypy --strict`.
- 2026-11-29 T-015, T-016, T-021 Implemented 45 relationship-based policy checks with `AccessScope` allow-list DTOs, migration `0009` security policy keys, independent 132-row expected CSV matrix, Hypothesis property tests, `@requires_policy` route-coverage guard, append-only audit writer & redacted admin summary, identical-404 masking, TOCTOU `FOR UPDATE` suspension test, and reusable IDOR/admin-no-PHI harness; updated `docs/07` and `docs/11`; verified 189 pytest tests + `mypy --strict`.
- 2026-11-29 T-017..T-020 Completed M1 web foundation: lazy role route groups (`/worker`, `/doctor`, `/patient`, `/admin`), `AuthProvider` + `RequireRole`, CSRF/refresh API client + OpenAPI typegen (`gen:api`, `check:contract`), light/dark design tokens + bundled Noto Sans/Devanagari/Telugu font subsets, core UI components (`Header`, `StatusChip`, `Wizard`, `FormField`, `SafetyBanner`, `TranscriptBanner`, `States`, `Toast`), 8-namespace en/hi/te i18n with `review.json` sidecars + `check:i18n`; M1 exit gate passed.
- 2026-11-29 Housekeeping & T-030: Switched API dev port `8000 -> 8100` (D-39); resolved 7/10 npm audit findings via non-breaking upgrades and logged remaining 3 in audit table (D-40); authored `packages/shared/triage_rules.schema.json` (Draft 2020-12, `additionalProperties: false`, closed 10-op AST), `packages/shared/triage_rules.v1.json` (`temp_dc` tenths integer, verbatim `docs/05` rules + `older_child` policy + `proposed_additions` `active: false`), `packages/shared/reason_keys.generated.json` (84 keys), `scripts/report_review.mjs` (`90` pending), migration `0010_triage_rules_hash`, and TS+Python schema/completeness/hash-parity loaders & tests (196 pytest passed, 8 shared Vitest passed, TS/PY `rules_hash` byte-identical).
- 2026-11-29 T-031: Implemented pure TS triage engine (`packages/shared/src/triage/{types,ast,normalize,validate,layers,engine}.ts`), independent naive oracle (`tests/naiveOracle.ts`), mutation-checking suite (`0` surviving across `80+` single-threshold `±1` mutations), canonical JSON + integer-only output with explicit `urgency`, and generated 143 oracle-verified boundary scenarios (`data/scenarios/boundary_generated.json`) using age-plausible vitals (`why` on every row). Full `/verify` before commit: `ruff` pass, `mypy app` 36 files 0 errors, `pytest -q` 196 passed, `pytest -m golden` 1 passed, `pnpm lint` 0 errors, `pnpm typecheck` 0 errors, `pnpm test` 18 passed (13 shared + 5 web), `pnpm check:i18n` 8 namespaces verified, `pnpm check:contract` schema matched, `vite build` clean (`7.48s`), `pnpm test:e2e -- --grep "@offline"` 1 passed (`10.5s`), `pnpm audit --audit-level=high` 0 high/critical (`3` moderate), `pip-audit --local` 0 issues on `requirements.txt` runtime packages (dev `pytest 8.3.4` + venv `setuptools 65.5.0` flagged).
- 2026-11-29 T-032..T-035, T-037a: Implemented pure Python triage engine (`apps/api/app/triage/{models,ast_eval,normalize,validate,layers,engine,cli_parity}.py`), cross-engine byte-exact parity runners (`pnpm test:golden`, `pytest -m golden`, `.github/workflows/ci.yml` `golden-parity` job), 30 hand-written clinical vignettes (`data/scenarios/clinical_vignettes.json`, 173 total scenarios incl. `adult-sunita-001`), property tests (`10,000` seeded random cases in TS + `250` Hypothesis examples in Python enforcing fusion monotonicity, Stage B >= Stage A, and additive-evidence monotonicity), and generated `docs/results/clinician_review_pack.md` via `scripts/generate_clinician_review_pack.mjs` (paused after T-037a for clinician review).
- 2026-11-29 M2 Revisions, T-037b, T-036 & M2 Exit Gate: Implemented doubtful-reading `YELLOW` + `verify_reading` (`vital_validation.confirm_prompt_rule`) across rules, TS/Python engines, and `naiveOracle.ts` + mutation test; added inactive `proposed_heat_illness_danger_sign` (`RED`, adult/older_child) and `proposed_hyperpyrexia_ge_40c` (`TBD`, all pathways) + `Q-09`..`Q-11` (`⚠ TEAM-CHOSEN` markers for pediatric linked vitals); regenerated 143 oracle-verified scenarios (`bnd-003-age` infant RR=38) and 87 reason keys (`rules_hash` `f599c963f127c7702befaee29a8a2086a5051ac452a1be772dbb10fc916ab669`); updated `scripts/generate_clinician_review_pack.mjs` to output cover sheet + glossary + `clinician_review_pack.html` + `clinician_decisions_template.csv` (168 rows); added `scripts/apply_clinician_decisions.mjs` (T-037b, dry-run/apply tested in memory only) and `en`/`hi`/`te` translations (`_review: pending`) + `check:i18n` parity for all 87 reason keys and 38 danger-sign labels (T-036). M2 Exit Gate `/verify` passed: `pnpm lint`, `pnpm typecheck`, `pnpm build` (4.67s), `pnpm test` (`15` shared + `6` web passed), `pnpm test:golden` (`173` scenarios byte-exact parity), `pnpm check:i18n` (8 namespaces + triage keys), `pnpm check:contract`, `pnpm report:review` (`93` pending), `ruff` 0 errors, `mypy app` (`43` source files), `pytest -q` (`201` passed), `pytest -m golden` (`2` passed, `199` deselected), `pnpm test:e2e -- --grep "@offline"` (`1` passed, `42.8s`), `pnpm audit` (`3` moderate: `glob@11.1.0`, `minimatch@10.2.6` via `vite-plugin-pwa`, `i18next@23.16.8`; `0` high/critical), `pip-audit --local` (`0` issues in production `apps/api/requirements.txt`; `6` advisories across dev `pytest==8.3.4` (`PYSEC-2026-1845` -> `9.0.3`) and venv `setuptools==65.5.0` (`5` advisories)).
- 2026-11-29 GitHub push & M3 T-040..T-049: Committed M2 baseline (`9561e6c`), renamed `master -> main`, ran pre-push audit (`216` tracked files, `.agents/` tracked, `0` `.env`/secret matches, `0` files >10MB), pushed `main` cleanly to `https://github.com/zafarhussain28/swasthsetu`. Implemented `T-040..T-049`: `vite-plugin-pwa` manifest + precache (`38` entries, `1445.93 KiB`, update banner blocked mid-intake), synthetic seed bundle `data/facilities.seed.json` (`1` district, `3` blocks, `12` villages, `25` demo facilities incl. unavailable lab for recovery demo), Dexie v1->v2 migration + priority outbox (`0=RED,1=YELLOW,2=GREEN,3=other`) + wipe-on-logout guard, salted PBKDF2 offline PIN unlock (5-attempt lock, 7-day window), patient registration + dedupe + 3-language consent with TTS + recording decline gate, MediaRecorder audio capture + RMS noise check + IndexedDB Blobs, symptom icon grid + pathway danger-sign checklists, live-evaluating vitals form (`°C/°F`, not measured, verify banner), multi-step intake wizard with autosave & reload recovery, and Stage A `TriageResultScreen` (<1s). Installed dev-only `fake-indexeddb@6.2.8` (`0` new vulnerabilities). Verified: `pnpm lint`, `pnpm typecheck`, `pnpm check:i18n`, `pnpm test` (`15` shared + `11` web passed), `pnpm build` clean, `pnpm test:e2e -- --grep "@offline"` passed (`22.5s`), `pnpm audit --audit-level=high` exit 0 (`3` moderate). Stopped at `T-050 🛑`.
- 2026-11-29 repo pushed to GitHub (`34dddf5860fb8bd8fbcd52779b3b022ad2006a75`, branch `main` on `https://github.com/zafarhussain28/swasthsetu`).
- 2026-11-29 M3 Exit Gate passed. T-050..T-053 committed (`54040bc`) and pushed. EmergencyScreen (B1-B9: persistent red button, renders-before-save, 108/112 tiles, facility ranker docs/05§9, Q-12/Q-13 waiting instructions, non-PHI share, false-alarm cancel, deterministic outbox IDs), FacilityFinderPanel, SyncCenterPanel, WorkerHome full tab nav, worker-offline.spec.ts @offline E2E (SC-01). Dev upgrades: pytest==9.2.0, pytest-asyncio==1.5.0, setuptools==84.2.1. Clinician pack: 170 CSV rows (Q-12 waiting instructions, Q-13 snakebite restriction). Rules hash unchanged: f599c963f127c7702befaee29a8a2086a5051ac452a1be772dbb10fc916ab669. Gate: lint 0, typecheck 0, 32 tests passed, 173 golden scenarios TS/Python parity, i18n 8 namespaces, build 38 precached 1502 KiB, 0 high/critical audit, e2e @offline 3 passed.
- 2026-12-04 M3 acceptance checks & repo move prep (`C:\dev\swasthsetu`): Confirmed zero `spo2 <= 90` drift (only `adult_hard_red_sbp_le_90`; `adult_hard_red_spo2_le_91` and `news2_ge_7` intact); added config-vs-engine parity tests (`engine.test.ts`, `test_triage_engine.py`), `data-fired-rule-ids`/`data-rule-id` DOM attributes (`TriageResultScreen.tsx`), adult/child checklist pathway isolation UI test (`workerOffline.test.tsx`), M3 sync-honesty check (`WorkerHome.tsx` + `workerOffline.test.tsx` + E2E), explicit Share preview non-PHI UI/payload test (`workerEmergency.test.tsx`), gated demo worker shortcut behind `VITE_DEMO_MODE=true` (default `false`; added `T-123a` to remove/disable before final demo build; D-41), clarified M4 Workers AI REST API scope (`D-42`, no CF Worker/D1/R2), and regenerated clinician review pack (`Q-01`–`Q-13`, portable CSV link, hash `f599c963...`, HTML/CSV verified). Full check: `typecheck` 0 errors, `eslint --max-warnings=0` 0 issues, `check:i18n` 8 namespaces, `shared` 16 passed, `web` 21 passed, `test:golden` 173 scenarios byte-exact parity, `ruff` clean, `mypy` 43 files clean, `pytest -q` 202 passed, `pytest -m golden` 2 passed, `vite build` clean (prod bundle `demo-worker-register-card: false`), `@offline` E2E 3 passed.
- 2026-12-05 Demo Sprint S1 (Sync & Seed): Added `POST /api/v1/sync/push` (`apps/api/app/routers/sync.py`) with RED-first priority sorting, `client_event_id` idempotency, relationship policy + audit, and deferred handling for unlinked manual emergencies; implemented `apps/api/app/seed_demo.py` + `scripts/seed.py` (`pnpm reset-demo` seeds 12 villages, 25 facilities, 4 demo accounts); wired `syncClient.ts` (`pushPendingOutboxOnce` on online login/reconnect/`SyncCenterPanel`) marking outbox `"Sent"` only after server ack. Verified: `pnpm reset-demo`, Python `ruff` + `mypy` (45 files) + `5 passed` (`test_sync_push.py` + `test_audit_and_idor.py`), Web `typecheck` + `eslint` + `check:i18n` + `21 passed`.
- 2026-12-05 Demo Sprint S2 (Doctor Dashboard): Added `GET /api/v1/doctor/queue` (RED-first, PHC/assigned scoped) & `POST /api/v1/episodes/{id}/claim` (state-machine lock, `apps/api/app/routers/doctor.py`); enriched `FULL_CLINICAL` episode detail (`core_access.py` + `serializers.py`); built `DoctorHome.tsx` (5 s polling, RED banner, age/sex, vitals, danger signs, viewer-language triage reasons, safety banner, prototype sample transcript, claim lock). Verified: `ruff` + `mypy` (46 files) + `pytest tests/test_doctor_queue.py tests/test_audit_and_idor.py` (`5 passed`), Web `typecheck` + `eslint` + `check:i18n` + `22 passed`.
- 2026-12-05 Demo Sprint S3 (Prescription): Added `POST /api/v1/episodes/{id}/prescriptions` (`doctor.py`) creating immutable verbatim `PrescriptionVersion` (SHA-256 + `footer_snapshot`), running `PRESCRIPTION_SUBMITTED` state transition, creating `get_test` + `follow_up_visit` tasks, and generating EN/HI/TE messages with `"Draft translation, pending native review"` + verbatim body; added Rx form + SHA-256 card to `DoctorHome.tsx`. Verified: `ruff` + `mypy` (46 files) + `pytest tests/test_doctor_queue.py` (incl. DB immutability trigger block, SHA-256, EN/HI/TE verbatim body), Web `typecheck` + `eslint` + `check:i18n` + `22 passed`.
- 2026-12-05 Demo Sprint S4 (Worker Inbox & Patient Page): Added `GET /api/v1/worker/inbox`, `POST /api/v1/messages/{id}/ack` (`"Told patient"`), and `GET /api/v1/patient/episodes` (`apps/api/app/routers/care.py`) with relationship policy + audit; wired `WorkerHome.tsx` Inbox + server patient hydration (`Sunita Devi`) and `PatientHome.tsx` next-step card, progress counter, and verbatim Rx view. Verified: `ruff` + `mypy` (47 files) + `pytest tests/test_care_messages.py tests/test_audit_and_idor.py` (`5 passed`), Web `eslint --max-warnings=0` + `check:i18n` + `24 passed`.
- 2026-12-05 Demo Sprint S5 (Last Mile & Recovery): Added `GET /api/v1/facilities`, `POST /api/v1/tasks/{id}/recover` (Haversine-nearest open lab + `RecoveryAttempt` + event), `POST /api/v1/tasks/{id}/complete`, `GET /api/v1/worker/tasks`, and `POST /api/v1/episodes/{id}/simulate-missed-followup` (`care.py`); updated `PatientHome.tsx` (unavailable lab badge + Recover button + Mark done) and `WorkerHome.tsx` (`Tasks` tab with server tasks & `"Prototype: Simulate missed follow-up"`). Verified: `ruff` + `mypy` (47 files) + `pytest tests/test_recovery_and_tasks.py tests/test_audit_and_idor.py` (`5 passed`), Web `typecheck` + `eslint --max-warnings=0` + `check:i18n` + `25 passed`.
- 2026-12-05 Demo Sprint S6 (Admin Aggregates & Mock Doctor Verification): Added `apps/api/app/routers/admin.py` (`GET /api/v1/admin/summary` non-PHI counts by `RED`/`YELLOW`/`GREEN` + care-completion rate; `POST /api/v1/admin/verify-doctor-mock` returning rule-based mock registry decision + audit event + `"Prototype — mock registry"` label), registered in `main.py`, and built `AdminHome.tsx` + `en`/`hi`/`te` `admin.json`. Verified: `ruff` + `mypy` (48 files) + `pytest tests/test_admin_slice.py tests/test_audit_and_idor.py` (`5 passed`), Web `typecheck` + `eslint --max-warnings=0` + `check:i18n` + `26 passed`.
- 2026-12-05 Demo Sprint S7 (Freeze `demo-v0`): Added single-command runner `scripts/demo.mjs` (`pnpm demo`: starts Postgres, runs `alembic upgrade head`, `pnpm reset-demo`, and launches API `8100` + Web `5173`) and `README_DEMO.md` (credentials, 5-min demo script, prototype limitations). Verified full suite: `pnpm reset-demo`, `ruff`, `mypy` (`48` files), `pytest -q` (`207` passed), `pytest -m golden` (`2` passed), `pnpm test:golden` (`173` scenarios byte-exact), `pnpm lint`, `pnpm typecheck`, `pnpm check:i18n` (`8` namespaces), `pnpm test` (`16` shared + `26` web), `pnpm build` (`38` precached `1558.69 KiB`), `pnpm test:e2e -- --grep "@offline"` (`3` passed). Tagged `demo-v0`.

### Sanity sample: 15 hand-verified boundary scenarios (`data/scenarios/boundary_generated.json`)
| ID | Pathway | Level | Urgency | NEWS2 | Fired Rule IDs | Verification Note |
|---|---|---|---|---|---|---|
| `bnd-001-age` | `neonate` | `GREEN` | `none` | `null` | `[]` | 0d neonate, RR=40 normal newborn |
| `bnd-003-age` | `child` | `GREEN` | `none` | `null` | `[]` | 29d neonate->child transition, RR=38 (<2m normal) |
| `bnd-008-age` | `maternal` | `GREEN` | `none` | `0` | `[]` | `postpartum_weeks=0` triggers `["adult","maternal"]` |
| `bnd-012-temp_f` | `adult` | `GREEN` | `none` | `0` | `[]` | `100.4 F -> 380 dc` (`38.0 C`, exact integer F->C) |
| `bnd-014-temp_f` | `adult` | `GREEN` | `none` | `1` | `[]` | `102.2 F -> 390 dc` (`39.0 C`, NEWS2 +1) |
| `bnd-028-news2_rr` | `adult` | `RED` | `immediate` | `3` | `adult_hard_red_rr_le_8_or_ge_25,news2_single_param_3` | Adult RR=25 hard-RED cutoff |
| `bnd-046-news2_pulse` | `adult` | `GREEN` | `none` | `2` | `[]` | Adult pulse=130 (+2 upper edge, not RED) |
| `bnd-058-news2_agg` | `adult` | `GREEN` | `none` | `4` | `[]` | Aggregate NEWS2=4 without single-3 stays GREEN |
| `bnd-064-maternal` | `maternal` | `RED` | `immediate` | `0` | `maternal_severe_hypertension_vital` | Maternal SBP=160 severe hypertension hard-RED |
| `bnd-069-child` | `child` | `GREEN` | `none` | `null` | `[]` | Child 2–11m RR=49 just below fast-breathing cutoff |
| `bnd-073-child` | `child` | `YELLOW` | `same_day` | `null` | `child_fast_breathing_1_5y` | Child 12–59m RR=40 IMNCI fast breathing YELLOW |
| `bnd-079-neonate` | `neonate` | `GREEN` | `none` | `null` | `[]` | Neonate RR=60 confirm upper edge, no confirm prompt |
| `bnd-087-neonate` | `neonate` | `RED` | `immediate` | `null` | `neonate_temp_abnormal` | Neonate temp=`354 dc` (`35.4 C < 35.5 C`) hard-RED |
| `bnd-095-missing` | `adult` | `YELLOW` | `same_day` | `0` | `missing_required_sbp,missing_required_spo2,multiple_critical_vitals_missing` | `>=2` critical vitals missing + fever adds flag |
| `bnd-140-validation` | `neonate` | `YELLOW` | `same_day` | `null` | `invalid_vital_resp_rate` | Neonate RR=3 `<4` hard-blocked -> invalid YELLOW |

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
