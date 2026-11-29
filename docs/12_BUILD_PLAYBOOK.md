# 12 — Build Playbook (how to build SwasthSetu correctly)

This is the execution guide. `PLAN.md` says *what and when*; `TASKS.md` is the checklist; **this file says how, in what order, with which safeguards**, so the result works and regressions are caught early.

> **Honest framing:** nobody can guarantee zero bugs. The goal is a build where errors are *caught immediately* by types, schemas, database constraints, automated tests and stop-the-line rules, instead of being discovered in the demo. Follow the safeguards in §2 on every task.

---

## 1. Build strategy: walking skeleton, then vertical slices

Do **not** build all backend, then all frontend. Build thin end-to-end slices, each demoable and fully tested before the next starts.

| Slice | Contents | Ends when |
|---|---|---|
| **S0 Skeleton** (M0) | Empty-but-wired monorepo, CI green, DB up, health check, one trivial screen calling the API | `/verify` passes in CI |
| **S1 Safety core** (M1–M3) | Auth + policy + state machine + both triage engines + offline worker intake → RED screen | Playwright offline test: intake → RED → emergency screen with network off |
| **S2 Care loop** (M4–M5) | Sync + audio + ASR + doctor queue + prescription | Case captured offline appears in doctor queue, prescription locked and delivered to the worker's inbox |
| **S3 Patient comms** (M6) | 3-language messages + patient page | Hash of delivered prescription equals stored hash in 3 renders |
| **S4 Completion** (M7) | Facilities + recovery + follow-up + closure | Lab-unavailable scenario recovers; missed follow-up creates a worker task; episode closes |
| **S5 Automation** (M8) | Registry verification, roster onboarding, jobs, anomaly rules, admin console | Doctor auto-approved; admin sees exceptions only; admin gets 403 on all patient data |
| **S6 Proof** (M9–M10) | Evaluation, accessibility, polish, demo | Demo runs cleanly twice in a row |

**Order inside every slice:** data/contract → tests → backend → frontend → e2e → docs. Never start the next slice with red tests in the previous one.

---

## 2. Error-prevention system (apply to every task)

| # | Safeguard | How |
|---|---|---|
| E1 | **Strict typing** | TS `strict`, no `any`; Python fully typed, `mypy --strict` on `triage/`, `policy/`, `episodes/`, `sync/`, `prescriptions/` |
| E2 | **Validate at every boundary** | Pydantic on API input/output; Zod on data read from IndexedDB/network in the web app; reject unknown fields |
| E3 | **Database constraints do the heavy lifting** | FKs, `NOT NULL`, `CHECK` (valid ranges, enums), unique keys (`client_event_id`, `client_clip_id`, `short_code`), triggers blocking UPDATE/DELETE on `prescription_versions` and `audit_events` |
| E4 | **One state machine** | Status changes only via `state_machine.py`; table-driven transitions; invalid transition = typed error; test every (state × event) pair |
| E5 | **Idempotency** | Unique client ids; every mutation safe to retry; tests apply each event twice |
| E6 | **Contract-first API** | FastAPI OpenAPI → `pnpm gen:api` generates TS types; CI fails if generated types differ from committed (drift check) |
| E7 | **Triage parity** | Same `triage_rules.v1.json` + golden scenarios run on TS and Python; canonical JSON output must match exactly |
| E8 | **Property tests** | `hypothesis` (Python) and `fast-check` (TS): monotonicity (more info never lowers level), Stage B ≥ Stage A, sync idempotency, outbox ordering |
| E9 | **i18n parity** | CI script: every key in en/hi/te, placeholders identical, no raw keys at runtime |
| E10 | **Pre-commit hooks** | lint, format, typecheck (fast), secret scan (gitleaks), block committing `.env` |
| E11 | **CI is the judge** | Required checks: lint, types, unit, golden parity, API tests, contract drift, i18n parity, audit (`pip-audit`, `pnpm audit`), offline e2e |
| E12 | **Deterministic tests** | Inject a clock (`now()` provider) and ID generator; seed randomness; no tests depend on wall-clock or network |
| E13 | **Migrations are tested** | CI runs migrate-up on empty DB, seeds, runs tests; also migrate-down/up for the latest migration |
| E14 | **Test data builders** | Factories for users, patients, episodes, vitals, facilities; no ad-hoc inserts in tests |
| E15 | **No silent failures** | Never `except: pass` / empty `catch`. Every caught error is logged (no PHI) or converted to a typed error. Lint rule enforces |
| E16 | **Feature flags for risky parts** | `ML_TRIAGE_ENABLED`, `ASR_MODE`, `REGISTRY_MODE`, `SIMULATED_OTP`; defaults are the safe/simple option |
| E17 | **Allow-list serializers** | Role-specific response DTOs list fields explicitly (patient/worker/doctor views). Never "serialize the model minus a few fields" |
| E18 | **Audit by default** | Decorator on routes; test fails if a patient-data route lacks it |
| E19 | **Visual + a11y checks** | `axe` in Playwright on key screens; screenshot checks for triage band, emergency screen, prescription block |
| E20 | **Coverage gates** | ≥ 90% on triage, policy, state machine, sync, prescriptions, messages; ≥ 75% elsewhere |

### Stop-the-line rules
If any of these fail, **stop feature work and fix first**: triage parity, IDOR/admin-no-PHI tests, prescription immutability/hash tests, sync idempotency, offline e2e, i18n parity, contract drift.
Never fix a failing test by weakening it, skipping it, or disabling a check. Fix the cause, or write a documented decision in `MEMORY.md`.

### Per-task protocol
1. Re-read the Spec file and rules. 2. Write the plan (🛑 tasks: wait for approval). 3. **Write failing tests first** for logic-heavy code. 4. Implement the smallest thing that passes. 5. Run `/verify`. 6. Self-review (checklist below). 7. Update docs, `TASKS.md`, `MEMORY.md`. 8. Commit with the task id.

**Self-review checklist (answer yes to all):**
- Does it work with the network off, if it is in the worker app?
- Is every user-facing string a key with en/hi/te?
- Is authorization enforced server-side with a relationship check, plus an IDOR test?
- Is there an audit row for each sensitive read/write?
- Are errors typed, logged without PHI, and shown in plain language?
- Are loading, empty and error states handled?
- Is it idempotent where retried?
- Does it avoid anything in the exclusion list?
- Are clinical values read from config, not code?

### When stuck
Limit blind retries to 3. Then: reproduce with a failing test, read the actual error, form one hypothesis, change one thing. If still blocked after the isolated attempt, write the blocker in `MEMORY.md → Blockers` with what you tried and ask the user. Do not invent workarounds that violate rules.

---

## 3. Environment decisions (read before M0)

- **D-23: Use PostgreSQL locally via Docker Compose**, not SQLite. Immutability triggers, RLS and `SKIP LOCKED` job queues are Postgres features; dev/prod divergence causes silent bugs. SQLite is not allowed for tests.
- **D-24: Same-origin API in deployment.** If web and API are on different domains, cookies break (SameSite/third-party cookie rules) and CORS complicates everything. Serve the API behind the web host's rewrite/proxy (e.g., `/api/*` rewrites), or deploy both under one domain. For the local demo, run both behind one dev proxy.
- **Job queue without Redis:** a Postgres `jobs` table with `SELECT … FOR UPDATE SKIP LOCKED` for ASR/notification jobs (free, simple, reliable).
- **Time:** store UTC; display `Asia/Kolkata`; all server timestamps from the DB clock.
- **Node LTS + pnpm; Python 3.11/3.12.** Pin exact versions; commit lockfiles.
- **ffmpeg** required by the ASR service to decode browser audio (webm/opus).
- **HTTPS required** for mic, geolocation and PWA install (localhost is exempt for development).

---

## 4. Milestone-by-milestone build instructions

### M0 — Skeleton
1. pnpm workspace; `apps/web` (Vite React TS), `packages/shared`; `apps/api` (FastAPI) with `pyproject.toml`; `docker-compose.yml` with Postgres.
2. Tooling: ESLint (with no-empty-catch, no-floating-promises), Prettier, Vitest, Playwright; ruff, mypy, pytest; pre-commit with gitleaks.
3. Scripts from AGENTS.md §5, plus `gen:api` and `check:i18n`.
4. CI workflow with all required checks (some as placeholders that pass vacuously **but are wired**).
5. `/healthz` + web page that calls it through the dev proxy.
**Exit gate:** CI green; `pnpm dev` and `uvicorn` (dev port `8100`, avoiding local conflicts on `8000`) run; Postgres up via compose.

### M1 — Domain, auth, policy, audit
1. **Migrations in order:** extensions → enums → users/profiles → patients/consents → episodes/events → intake/vitals/audio → triage_results/overrides → prescriptions/referrals/tasks/recovery → messages → directory → audit/policy/exceptions. After each, run migrate up/down.
2. **Triggers:** raise exception on UPDATE/DELETE of `prescription_versions` and `audit_events`. Test them by attempting both.
3. **RLS:** enable on all tables, no policies for anon/authenticated (deny-all); API connects with its own role.
4. **State machine:** a dict of `(state, event) → (next_state, guard, effects)`. Effects return domain events; the caller persists them in the same transaction. Write the exhaustive test first.
5. **Auth:** argon2id; access JWT 15 min; refresh rotation with family-reuse detection; httpOnly cookies + CSRF; login rate limit; lockout; OTP (simulated by default, logged to a dev-only sink).
6. **Policy:** pure functions `(actor, resource_context) → Decision(allow, reason)`; resource context loaded once per request. Build the **role × relationship × state matrix test** now; every later endpoint reuses it.
7. **Audit:** FastAPI dependency/decorator writing allowed and denied attempts. Test fails if a route under `/patients|/episodes|/audio|/prescriptions` lacks it.
8. **Web scaffolding:** token CSS variables, Tailwind theme, bundled fonts, i18n provider, language switcher, route groups with guards, API client with typed errors, core components (`docs/09`).
**Exit gate:** matrix + IDOR + admin-no-PHI tests green; state machine fully covered; i18n parity check green.

### M2 — Triage engines
1. Write `triage_rules.v1.json` + a JSON Schema validated by both engines at load time.
2. Engine design: **pure functions, no I/O**: `normalize(inputs) → validate → hardRules → pathwayScore → missingData → fuse → explain`. Same module layout in TS and Python.
3. Unit conversion (°F→°C) and rounding rules defined once in the rules file (e.g., round to 1 decimal), implemented identically; test conversion boundaries (e.g., 100.4°F).
4. Output = canonical JSON (sorted keys, fixed precision) so parity is byte-exact.
5. Scenario authoring: generate boundary cases **programmatically** from the rules (every threshold −1/0/+1) plus hand-written clinical vignettes; mark `draft:true`.
6. Parity runner: runs both engines, diffs canonical output, prints first mismatch.
7. Property tests (E8). Reason keys → i18n (en/hi/te).
**Exit gate:** parity 100%; every threshold boundary tested; monotonicity property holds over 10k random inputs.

### M3 — Worker PWA (offline)
1. **Dexie schema versioning:** every schema change = a new version with an upgrade function and a test that opens the previous version's data.
2. **Service worker:** precache app shell, fonts, translations, facility bundle; do **not** cache API responses blindly; show a non-intrusive "Update available" that applies only between visits (never mid-intake). Request `navigator.storage.persist()`.
3. **Outbox first:** UI writes → local DB → outbox. A sync manager (not Background Sync dependency) triggers on `online`, app focus, interval, and manual "Send now".
4. **Offline login:** server issues a refresh token at activation; app stores it; local PIN (PBKDF2 via WebCrypto, salted, attempt-limited) unlocks within `offline.max_days`.
5. **Audio:** feature-detect `MediaRecorder` and supported mime types; handle permission denied; stop all tracks after recording; cap duration; store Blob in IndexedDB; waveform/level via `AnalyserNode`; quality warning by RMS threshold.
6. **Intake wizard:** state in one store, autosave each step, resume after reload (kill the tab mid-intake and recover).
7. **Vitals form:** numeric inputs with `inputmode`, validation from `docs/05`, °C/°F toggle, "not measured" with reason, re-measure prompt; **compute triage on every change** and show provisional banner immediately when critical.
8. **Triage band + emergency screen** per `docs/09`: all text from cached i18n; facilities from cached bundle; `tel:` links; Haversine ranking in a pure, tested function; fallback when GPS denied (village centre).
9. **Playwright `@offline` tests:** `context.setOffline(true)` then full intake to RED screen; reload while offline and confirm the shell + data still load.
**Exit gate (S1):** SC-01, SC-08, SC-15 pass; Lighthouse PWA installable; emergency decision < 1 s after last vital.

### M4 — Sync, audio, ASR
1. `/sync/push`: per event, a savepoint in one request transaction; apply by `type` through domain services (never raw inserts); return `applied|duplicate|rejected(code)`; never fail the whole batch for one bad event.
2. Priority: server also sorts defensively (RED first) and records processing order for the test.
3. `/sync/pull`: cursor = monotonically increasing server sequence (a DB sequence column), **not** timestamps.
4. Audio: stream to private storage; verify sha256 from client; reject mismatches; create ASR job after both case data and audio exist.
5. ASR service: loads model once; uses chunking (`chunk_length_s=30`) for clips > 30 s; decodes via ffmpeg; returns text + per-segment confidence proxy; timeouts + retry limit; `ASR_MODE=mock` returns scripted transcripts for tests/demo. Runs as a worker consuming the Postgres jobs table.
6. Phrase matching: normalize Unicode (NFC), strip punctuation, tokenise; fuzzy match only tokens ≥ 4 chars with edit distance ≤ 1; unit-test each lexicon entry with correct and slightly-wrong forms.
7. Stage B = upgrade-only function with property test; on upgrade, enqueue notifications and SSE event.
**Exit gate:** SC-01…03, SC-10…13, SC-30/31 pass; duplicate pushes proven harmless; ASR failure never blocks the queue.

### M5 — Doctor dashboard and prescription
1. **Queue ordering in SQL:** severity rank, then age-weighted score; stable tie-break by created_at, id. Test ordering with fixtures.
2. **Claim lock:** single atomic `UPDATE … WHERE claimed_by IS NULL OR claim_expires_at < now() RETURNING …`; zero rows = already claimed. Test with concurrent requests.
3. **SSE:** authenticated cookie, heartbeat comments every ~15 s, automatic reconnect with `Last-Event-ID`; polling fallback. Disable proxy buffering headers.
4. **Prescription transaction (single DB transaction):** validate claim → insert version (hash) → compose footer snapshot → create messages (M6 hooks) → create tasks → state transition → audit. Any failure rolls back everything.
5. **Verbatim rendering:** text component with `white-space: pre-wrap`, no markdown, no transformations; snapshot tests with Hindi, Telugu, mixed, emoji, long, and newline-heavy samples.
6. **RED ack timer:** job or deadline column checked by the scheduler; backup doctor selection function tested.
7. **Draft autosave:** local only until submit; restore after reconnect.
**Exit gate:** SC-40…45 pass; prescription hash unchanged across store → API → render for all sample texts.

### M6 — Messages and patient page
1. Template registry loader validates all three languages and placeholder parity at startup (fail fast).
2. Builder is a **pure function** `(template_id, variables, prescription_version?) → {en,hi,te, block}`; snapshot tests per template.
3. Delivery writes `messages` + `sms_sim_log` (masked phone) in one transaction; previews use generic text.
4. Patient OTP login (simulated OTP in demo); session scoped to one patient; **allow-list DTO** for the patient view (no NEWS2 breakdown, no raw transcripts).
5. Patient page: "next step" computed from open tasks by priority/due date; progress = verified/total required.
6. Caregiver grants and access-history from audit with tests.
**Exit gate:** SC-50…55, SC-59 pass; hash-equality test across worker inbox, patient page, SMS log.

### M7 — Directory, recovery, follow-up
1. Facility search: bounding-box prefilter in SQL, Haversine in code/SQL, capability filter, availability, staleness penalty; deterministic ordering; unit tests with known coordinates.
2. Facility bundle export (versioned) cached by the PWA; stale bundle warning.
3. **Recovery algorithm:** given a blocked task → find eligible alternatives (capability + availability + distance ≤ policy radius) → choose best by distance then freshness → create new task linked to the old one → log `recovery_attempts` → if none, create `recovery_assist` task. Idempotent per blocked task.
4. Reports → auto-unavailable job → triggers recovery for open tasks at that facility.
5. Task engine: tasks generated from the doctor's structured plan; verification levels; closure evaluator is a pure function with a test table.
6. Overdue rule job; reminders created as messages in three languages.
**Exit gate:** SC-70…78 pass, including the deliberate-failure demo path.

### M8 — Automation and admin
1. Registry adapter interface; `MockRegistry` with fixtures for pass, inactive, duplicate, name-mismatch, registry-down cases.
2. Verification pipeline = pure function returning `Decision(status, rule_id, reasons)`; unit-test the full decision table; persistence layer only applies it.
3. Jobs: each idempotent, protected by a Postgres advisory lock, with a "run now" internal endpoint (demo mode); GitHub Actions cron calls it with a secret.
4. Anomaly rules read thresholds from the policy table; each produces an audit row with `rule_id`; test each rule's threshold ±1.
5. Analytics: SQL views/materialised tables from `episode_events`; **suppression applied in SQL/server**, never in the browser.
6. Admin UI: "Needs attention" first; all other pages aggregated; verify (tests) that no admin API returns patient-level fields.
**Exit gate:** SC-56…58, SC-60…68 pass; fuzz test: admin token against every route → no patient data.

### M9 — Evaluation
1. Scripts generate tables/figures into `docs/results/` with the label "prototype / synthetic" and the git commit hash.
2. Triage: RED recall/precision, over-triage, confusion matrix on golden + (optional) MIMIC split.
3. ASR: run on the team's recordings; per-language WER and phrase detection; state limitations.
4. Cohort experiment with fixed seed; save parameters.
5. Offline sync stress: 100 randomized online/offline cycles; assert no loss/duplication and correct priority order.
6. Security checklist run recorded in `docs/results/security.md`.

### M10 — Polish and demo
1. Axe + manual keyboard and screen-reader pass; fix contrast issues.
2. Native-speaker review of all `_review: pending` strings; humans clear flags.
3. Performance: bundle budgets, lazy-load role modules, verify emergency < 1 s on a throttled mid-range profile.
4. Demo tooling: `reset-demo`, scripted seed, pre-recorded Hindi/Telugu audio, mock toggles, offline toggle instructions.
5. Rehearse `docs/10 §6` twice; fix anything that needs manual DB edits.

---

## 5. Known pitfalls (check each; they commonly cause "works on my machine" failures)

| Area | Pitfall | Prevention |
|---|---|---|
| Cookies | Web and API on different domains break auth | D-24 same-origin proxy; test login in the deployed setup early |
| PWA | Service worker serves stale code after deploy | Versioned precache; update prompt between visits; test upgrade path |
| IndexedDB | Browser may evict storage | `navigator.storage.persist()`; warn on low quota; never rely on it as the only copy once online |
| Dexie | Schema upgrade breaks old data | Version with upgrade fn; migration test with fixture DB |
| Audio | Different mime types per browser; mic permission denied | Feature-detect; clear error UI; icons/checklist still work |
| Audio size | Free hosts limit request body | Opus codec; 120 s cap; chunked upload/retry |
| ASR | CPU inference is slow; >30 s clips | Async only; chunking; mock mode for demo; never block triage |
| ASR | ffmpeg missing | Check at startup; clear error |
| SSE | Proxies buffer events | Heartbeats, no-transform headers, polling fallback |
| Free DB | Project may pause when idle; connection limits | Keep a scheduled ping/job; pool size small; document |
| Free API host | Cold starts | Local demo path; warm-up before demo |
| Time | Device clock wrong; timezone confusion | Server time authoritative; UTC storage; IST display |
| Unicode | Hindi/Telugu normalization differences break matching and hashing | NFC for matching only; **never** alter prescription text; hash raw stored bytes |
| Fonts | Missing glyphs offline | Bundle/precache Noto subsets; visual test |
| Geolocation | Needs HTTPS and permission | Village fallback; explain why location is requested |
| `tel:` links | Don't work on desktop | Show number text too |
| Triage drift | TS and Python diverge | Parity in CI |
| Authorization | One forgotten check leaks data | Central policy, route audit test, admin fuzz test |
| Scope | Feature creep | Exclusion list, PRD-only rule |

---

## 6. Milestone prompts for the agent (paste one per session)

**M1:** "Execute T-010…T-021. First show your plan for the migrations, state machine table and policy matrix. Write the state-machine and policy tests before implementing. Done only when IDOR and admin-no-PHI tests pass."

**M2:** "Execute T-030…T-036 per docs/05 and docs/12 §4 M2. Pure functions, canonical JSON output, programmatic boundary scenarios, parity runner, property tests. Mark all scenarios draft and all rules clinician_review pending."

**M3:** "Execute T-040…T-053. Build outbox-first, offline-first. Every screen follows docs/09 and has loading/empty/error states. Finish with Playwright offline tests. Stop and show your plan before the emergency screen (T-050)."

**M4:** "Execute T-060…T-068. Idempotent sync with priority ordering, cursor by server sequence, audio upload with hash check, ASR worker with mock mode, upgrade-only Stage B. Prove with the listed scenarios."

**M5:** "Execute T-070…T-079. Atomic claim, SSE with fallback, single-transaction prescription submit, verbatim rendering snapshot tests in Hindi/Telugu/mixed text. Show plan before T-074."

**M6:** "Execute T-080…T-087. Pure message builder with template validation at startup, allow-list DTOs for the patient view, hash equality across all renders."

**M7:** "Execute T-090…T-097. Deterministic facility ranking, idempotent recovery engine, closure evaluator as a pure function. Show plan before T-093."

**M8:** "Execute T-100…T-109. Verification pipeline as a pure decision function, idempotent jobs with advisory locks, anomaly rules from the policy table, analytics suppression server-side, admin fuzz test."

**M9–M10:** "Execute T-110…T-126. Generate results with scripts, label everything prototype/synthetic, run the security checklist, rehearse the demo twice, list what humans must still do."

---

## 7. Final acceptance checklist (release gate)

- [ ] CI green on main: lint, types, unit, parity, API, drift, i18n, audit, offline e2e.
- [ ] Demo script runs twice consecutively without manual DB edits.
- [ ] Network-off intake → RED screen works after a cold reload.
- [ ] RED syncs before GREEN after reconnect (log evidence).
- [ ] Prescription hash identical in DB, API, worker inbox, patient page, SMS log; update/delete attempts fail.
- [ ] Admin token returns no patient-level data on any route (fuzz test).
- [ ] Wrong-relationship access denied on every ID endpoint.
- [ ] All strings exist in en/hi/te; `_review` flags either cleared by humans or listed in the report as pending.
- [ ] Clinician review status of rules and scenarios stated honestly.
- [ ] Results tables regenerate from scripts and carry the prototype/synthetic label.
- [ ] README documents free-tier setup, limits, cold starts, and the simulated parts (SMS, OTP, registry).
- [ ] No excluded feature has crept in; no paid dependency.
