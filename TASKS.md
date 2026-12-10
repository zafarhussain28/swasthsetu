# TASKS — Execution Checklist

Rules: pick the first unchecked task whose dependencies are done. Tick only after `/verify` passes. Spec = file to read first. 🛑 = stop and show your plan before coding. 🧑 = human task (agent: remind the user, do not fake).

## M0 — Foundations
- [x] T-001 Create monorepo layout (`apps/web`, `apps/api`, `apps/ml`, `packages/shared`, `data`). Spec: AGENTS.md §4
- [x] T-002 Web: Vite + React + TS strict + Tailwind + router + Vitest + ESLint + Prettier
- [x] T-003 API: FastAPI + SQLAlchemy 2 + Alembic + Pydantic v2 + pytest + ruff + mypy
- [x] T-004 `.env.example`, config loader, `/healthz` (dep T-003)
- [x] T-005 GitHub Actions CI: lint, types, tests, golden parity placeholder, pip-audit, pnpm audit
- [x] T-006 Seed script skeleton + `reset-demo` command
- [x] T-007 Playwright setup incl. offline test helper

## M1 — Domain, auth, policy, audit
- [x] T-010 🛑 Data model migrations for all tables in `docs/04` (dep T-003)
- [x] T-011 DB protections: immutable `prescription_versions` and `audit_events` via triggers; RLS deny-all
- [x] T-012 🛑 Episode state machine (`episodes/state_machine.py`) + exhaustive tests
- [x] T-013 Auth: password hashing, JWT access/refresh rotation + reuse detection, logout, cookies/CSRF
- [x] T-014 OTP service (simulated + SMTP optional), rate limits, lockout, CAPTCHA hook
- [x] T-015 🛑 Policy layer functions + role×relationship test matrix
- [x] T-016 Audit writer + decorator; audit completeness tests
- [x] T-017 Web: role-based route groups, auth guards, API client with error envelope
- [x] T-018 Design tokens, Tailwind theme, bundled fonts (Noto Sans/Devanagari/Telugu)
- [x] T-019 Core components: Header, language switcher, status chips, wizard, form fields, banners, empty/error/loading
- [x] T-020 i18n scaffold en/hi/te + CI key-parity + placeholder-parity check (Spec: docs/06)
- [x] T-021 IDOR + admin-no-PHI test harness (reusable fixtures)

## M2 — Triage engines
- [x] T-030 🛑 `packages/shared/triage_rules.v1.json` from `docs/05` (all `clinician_review: pending`)
- [x] T-031 TS engine: validation, NEWS2, hard rules, pathways, fusion, missing-data handling, reasons
- [x] T-032 Python engine with identical behaviour
- [x] T-033 Scenario loader + parity test runners (`pnpm test:golden`, `pytest -m golden`)
- [x] T-034 Draft ≥ 150 scenarios in `data/scenarios/` (all pathways, boundaries, atypical, missing data); mark `draft:true`
- [x] T-035 Property tests: monotonicity, stage B ≥ stage A
- [x] T-037a Generate `docs/results/clinician_review_pack.md` (human-readable rules, questions, TODOs, scenario table, review columns)
- [x] T-037b Script (`scripts/apply_clinician_decisions.mjs`) to ingest filled CSV, preview diff, update rules JSON & regenerate pack (do not run until CSV provided)
- [x] T-036 Reason strings i18n keys for every rule (en/hi/te, `_review: pending`)
- [ ] T-037 🧑 Clinician reviews rules + scenarios → fill `reviewed_by`

## M3 — Worker PWA core (offline)
- [x] T-040 PWA setup (manifest, service worker precache incl. fonts, translations, facility seed)
- [x] T-041 Dexie schema + migrations + outbox + sync status store
- [x] T-042 Offline login (cached session + local PIN + max-offline window)
- [x] T-043 Patient registration + dedupe + offline-safe IDs
- [x] T-044 Consent screens in 3 languages (templates `_review: pending`)
- [x] T-045 Audio recorder component (limits, timer, level, playback, re-record, quality warning) + language selector
- [x] T-046 Symptom icon grid + danger-sign checklists per pathway
- [x] T-047 Manual vitals form with validation ranges, °C/°F, not-measured, re-measure prompt
- [x] T-048 Intake wizard (steps, autosave, review)
- [x] T-049 Local triage integration + Triage Result band screen + safety banner
- [x] T-050 🛑 Emergency screen (108/112 `tel:`, nearest emergency-capable facility from cache, instructions, location-share notice, false-alarm cancel)
- [x] T-051 Facility cache bundle + Haversine ranking client-side
- [x] T-052 Home, patients list, tasks, inbox shells; sync center UI
- [x] T-053 Playwright `@offline`: intake → RED screen with network off (SC-01)

## M4 — Sync, audio, ASR
- [ ] T-060 🛑 `/sync/push` idempotent batch apply + priority ordering + per-event results
- [ ] T-061 `/sync/pull` cursor + client apply
- [ ] T-062 Audio upload endpoint + private storage + signed URL + hash verification
- [ ] T-063 ASR service (`apps/ml`) with IndicWhisper hi/te, `ASR_MODE=mock|local|remote`
- [ ] T-064 ASR job queue + transcript persistence + status UI ("transcribing…")
- [ ] T-065 Phrase lexicons hi/te + fuzzy matcher + `phrase_hits`
- [ ] T-066 Stage B orchestration: upgrade-only + notifications to doctor/worker
- [ ] T-067 Tests SC-01…SC-03, SC-10…SC-13, SC-30, SC-31
- [ ] T-068 🧑 Native-speaker review of lexicons; record test phrases

## M5 — Doctor dashboard and prescription
- [ ] T-070 Queue endpoint (priority + age-weighted) + SSE stream
- [ ] T-071 Doctor queue UI (tabs, filters, RED pin + alert, upgrade animation)
- [ ] T-072 Claim lock + expiry + concurrent-update banner
- [ ] T-073 Case view (vitals history, audio player, transcript label, danger answers, allergies, pregnancy)
- [ ] T-074 🛑 Prescription submit/amend (immutable, SHA-256, footer snapshot) + integrity tests
- [ ] T-075 Severity override with mandatory reason + logging
- [ ] T-076 RED ack timer, backup doctor routing, worker "call 108 now" prompt
- [ ] T-077 Specialist escalation (doctor with specialty)
- [ ] T-078 Doctor availability/on-duty UI + draft autosave offline
- [ ] T-079 Tests SC-40…SC-45

## M6 — Messages and patient page
- [ ] T-080 Template registry + builder (EN/HI/TE + verbatim prescription block + footer)
- [ ] T-081 Delivery: worker inbox, patient page, SMS simulator log (segment estimate), generic previews
- [ ] T-082 Hash-equality test between stored, delivered, and rendered prescription text
- [ ] T-083 Patient OTP login + own-episode view
- [ ] T-084 "My next step" page + progress + medicines + tests + timeline + help request
- [ ] T-085 Caregiver grants, access history, consent withdrawal flow
- [ ] T-086 Shared-phone handling
- [ ] T-087 🧑 Native review of all templates and patient-page strings

## M7 — Directory, recovery, follow-up
- [ ] T-090 Facilities seed (≥ 25, incl. unavailable lab) + admin edit
- [ ] T-091 Search API (Haversine, capability filters, staleness ranking) + export bundle
- [ ] T-092 Worker reports → auto-unavailable job + TTL clear
- [ ] T-093 🛑 Recovery engine (lab scenario end-to-end) + attempts log + worker assist task
- [ ] T-094 Tasks model + UI; verification levels (patient-reported / worker-verified)
- [ ] T-095 Overdue → worker visit task rule; reminders (3 languages)
- [ ] T-096 Closure policy + episode close
- [ ] T-097 Tests SC-70…SC-78

## M8 — Automation and admin
- [ ] T-100 Registry adapter interface + `MockRegistry` + `HprSandboxRegistry` stub
- [ ] T-101 🛑 Doctor registration + auto-verification flow + exceptions
- [ ] T-102 Re-verification job + auto-suspend + session revoke + case reassignment
- [ ] T-103 Roster CSV upload + invite codes + worker activation + device binding
- [ ] T-104 Policy table + admin editor (re-auth, audit)
- [ ] T-105 Scheduled jobs + GitHub Actions cron + protected run endpoints
- [ ] T-106 Anomaly rules + auto-response + weekly digest
- [ ] T-107 Analytics aggregates (no PHI, min-cell suppression) + admin dashboard
- [ ] T-108 Exceptions queue UI ("Needs attention")
- [ ] T-109 Tests SC-56…SC-58, SC-60…SC-68

## M9 — Evaluation
- [ ] T-110 Evaluation scripts: triage metrics, confusion matrix, parity report
- [ ] T-111 ASR evaluation script (WER, phrase detection) for hi/te recordings
- [ ] T-112 🧑 (optional) MIMIC-IV-ED pipeline + XGBoost/calibration/SHAP; wire behind `ML_TRIAGE_ENABLED`
- [ ] T-113 Simulated cohort experiment (baseline vs SwasthSetu) with fixed seed
- [ ] T-114 Offline sync stress test (randomized cycles), light load test
- [ ] T-115 Security checklist run + dependency audit
- [ ] T-116 Results tables in `docs/results/` labelled "prototype/synthetic"

## M10 — Polish and demo
- [ ] T-120 Accessibility audit (axe + manual keyboard/screen reader pass)
- [ ] T-121 🧑 Native-speaker i18n review pass; clear `_review` flags only via human
- [ ] T-122 Performance pass (bundle size, first load, emergency < 1 s)
- [ ] T-123 Demo seed/reset, mock toggles, pre-recorded audio set
- [ ] T-123a Remove or disable all `DEMO_MODE` / `VITE_DEMO_MODE` demo shortcuts (worker self-registration, auto-PIN `1234`, `simulate-missed-followup`, `verify-doctor-mock`, `reset-demo`, patient help stub, demo seed accounts) before final production build (real flows in T-084, T-100, T-101, T-103)
- [ ] T-124 README (setup, free-tier deploy, limitations, how to run demo)
- [ ] T-125 Demo rehearsal ×2 against `docs/10 §6`
- [ ] T-126 Report assets: architecture figure, novelty statement, limitations, metrics tables

## Cross-cutting (check on every task)
- [ ] Rules in `.agents/rules/` respected
- [ ] No hard-coded user strings; 3 languages present
- [ ] Authorization + audit + IDOR test for any new endpoint
- [ ] Docs updated; MEMORY.md change log updated
