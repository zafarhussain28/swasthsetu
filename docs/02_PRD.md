# 02 — Product Requirements Document (PRD)

Priority: **MUST** (MVP, demo depends on it), **SHOULD** (build if time), **COULD** (only if everything else is done).

## 1. Goals and non-goals

**Goals**
- G1. Detect emergencies reliably (high recall) even offline.
- G2. Let a worker complete intake in Hindi/Telugu with minimal typing.
- G3. Give doctors a priority queue and a safe, immutable prescription flow.
- G4. Deliver messages in EN+HI+TE with the prescription verbatim.
- G5. Move episodes to completion with tasks, recovery and follow-up.
- G6. Protect patient data by relationship-based access; automate admin.
- G7. Measure care-completion rate and time-to-care.

**Non-goals:** see `docs/01_PROJECT_OVERVIEW.md §6`.

## 2. Personas

- **Lakshmi, ASHA worker (34):** Android phone, intermittent signal, reads Telugu and some Hindi, little time per patient. Needs big buttons, few steps, offline.
- **Dr. Rao, PHC Medical Officer (41):** busy, many cases, needs prioritisation and everything on one screen; wants to trust but verify AI.
- **Sunita, patient (58):** no smartphone, speaks Telugu, trusts Lakshmi.
- **Ravi, patient (29):** owns a phone, reads Hindi/English, wants to see his next step.
- **Mr. Sharma, district health officer (50):** wants outcomes and bottlenecks, not individual records; no time for manual approvals.

## 3. User stories

### Worker
- US-W1 (MUST) Log in, including offline using cached session + PIN.
- US-W2 (MUST) Register a patient (dedupe check), capture preferred language and consent.
- US-W3 (MUST) Choose audio language (Hindi/Telugu/Not sure) and record, replay, re-record multiple clips.
- US-W4 (MUST) Tap symptom icons and answer the danger-sign checklist.
- US-W5 (MUST) Enter vitals manually with validation and "not measured" option.
- US-W6 (MUST) See a colour-coded triage result with plain-language reasons, instantly and offline.
- US-W7 (MUST) On RED, see the emergency screen: Call 108/112, nearest emergency-capable facility, waiting instructions, location-share notice.
- US-W8 (MUST) See sync status; know what is pending.
- US-W9 (MUST) Receive and read the three-language message and the prescription; mark delivered to patient.
- US-W10 (MUST) See a task list (follow-ups, tests, "visit patient") with priority.
- US-W11 (SHOULD) Re-assess after 30 minutes with new vitals.
- US-W12 (SHOULD) Report a facility as unavailable / info wrong.
- US-W13 (MUST) Cancel an emergency as a false alarm with a reason (logged).

### Doctor
- US-D1 (MUST) Register and be auto-verified; see status.
- US-D2 (MUST) View a live priority queue with RED pinned and alerting.
- US-D3 (MUST) Open a case: vitals, triage reasons, audio, machine transcript, checklist answers, history, allergies, pregnancy.
- US-D4 (MUST) Claim a case (lock) and release it.
- US-D5 (MUST) Write and submit a prescription (free text + structured tests/follow-up); it locks; edits create versions.
- US-D6 (MUST) Override severity with a mandatory reason.
- US-D7 (SHOULD) Escalate to a specialist (doctor with specialty).
- US-D8 (MUST) Set availability and on-duty toggle.
- US-D9 (MUST) Draft saved locally if connection drops.

### Patient
- US-P1 (MUST) Receive EN+HI+TE messages (in-app/simulated SMS) with prescription verbatim.
- US-P2 (SHOULD) Log in (phone + OTP) to a mobile page showing "My next step", progress, medicines, tests, timeline, "Need help?".
- US-P3 (SHOULD) Confirm a step (patient-reported) and request ASHA help.
- US-P4 (SHOULD) See who has viewed my record; add/remove a caregiver.
- US-P5 (COULD) Withdraw consent / request deletion.

### Admin
- US-A1 (MUST) See "Needs attention" exceptions only; see policy table; edit thresholds.
- US-A2 (MUST) See aggregated analytics: care-completion rate, time-to-care, drop-off, recovery rate, village counts (suppress <5).
- US-A3 (MUST) Manage facility directory (capability tags, availability) and upload worker roster CSV.
- US-A4 (SHOULD) Review audit alerts and break-glass events (aggregated).
- US-A5 (MUST) Cannot see any individual patient record (verified by tests).

## 4. Functional requirements

### Accounts & onboarding
- FR-1 (MUST) Roles: patient, worker, doctor, admin. Specialist = doctor with `specialty`.
- FR-2 (MUST) Doctor self-registration → automated verification → auto-approve / auto-reject / exception queue (`docs/08`).
- FR-3 (MUST) Worker onboarding by roster CSV + invite code + OTP + device binding.
- FR-4 (MUST) Account statuses: pending, approved, rejected, suspended, inactive. Pending/rejected see no patient data.
- FR-5 (MUST) Auto-suspend on re-verification failure; revoke sessions; reassign open cases.

### Intake
- FR-6 (MUST) Patient registration with dedupe (name+phone+age+village), offline-safe UUID + short code.
- FR-7 (MUST) Consent text in patient's language; stored with timestamp and worker.
- FR-8 (MUST) Pathway selection by age/pregnancy: adult, maternal, child (<5y), neonate (≤28d).
- FR-9 (MUST) Audio capture (MediaRecorder), language tag, multiple clips, size/duration limits, quality warning.
- FR-10 (MUST) Symptom icons + danger-sign checklist per pathway.
- FR-11 (MUST) Manual vitals form with validation ranges and plausibility warnings (`docs/05`).
- FR-12 (MUST) Allergies and pregnancy fields captured and shown to doctor.

### Triage & emergency
- FR-13 (MUST) Stage A on-device engine (rules + NEWS2/pathway checklist + local phrase hints from icons).
- FR-14 (MUST) Stage B server: ASR (IndicWhisper hi/te), phrase matching, optional ML. Upgrade-only.
- FR-15 (MUST) Output: level (RED/YELLOW/GREEN), reasons, contributing rules, confidence flags, engine version.
- FR-16 (MUST) Emergency screen with nearest emergency-capable facility, Call 108/112 (`tel:`), call PHC, share-location notice, waiting instructions.
- FR-17 (MUST) RED alert to doctor; ack timer; escalation to backup doctor; "call 108 now" prompt.
- FR-18 (MUST) Episode state `Emergency transfer → Pending outcome`; worker confirms arrival.
- FR-19 (SHOULD) Re-assessment flow; deterioration upgrades level.

### Sync
- FR-20 (MUST) Outbox, idempotent push, priority ordering, audio separate, retry/backoff.
- FR-21 (MUST) Sync status UI; clock-skew flag.

### Doctor workflow
- FR-22 (MUST) Priority queue sorted by severity then age-weighted waiting time; filters; live updates (WebSocket/SSE with polling fallback).
- FR-23 (MUST) Claim lock with expiry; banner on concurrent update.
- FR-24 (MUST) Prescription: submit → locked record (text, doctor id, time, SHA-256); amendment = new version; footer with name, qualification, specialty, registration number, council, facility, timestamp added by system.
- FR-25 (SHOULD) Specialist escalation with the same case view.
- FR-26 (MUST) Severity override with reason, logged.

### Messaging
- FR-27 (MUST) Message builder: EN+HI+TE template blocks + verbatim prescription block; delivered to worker inbox, patient page, simulated SMS log.
- FR-28 (MUST) Generic lock-screen/preview text; full text only after opening in-app.

### Last mile & recovery
- FR-29 (MUST) Facility directory with type, location, hours, phone, capability tags (`open_24x7`, `emergency`, `lab`, `pharmacy`, `ambulance`), `last_verified_at`. **No stock.**
- FR-30 (MUST) Nearest lab/pharmacy/PHC via Haversine with straight-line caveat.
- FR-31 (MUST) Recovery: lab unavailable → next nearest eligible → else worker task. Log each recovery attempt.
- FR-32 (MUST) Facility "unavailable" auto-set when N worker reports within window; auto-clear on schedule.

### Follow-up & closure
- FR-33 (MUST) Tasks with owner, due date, status, evidence; statuses patient-reported / worker-verified.
- FR-34 (MUST) Reminders (in-app + simulated SMS, three languages); missed step → worker task (rule-based).
- FR-35 (MUST) Closure rule: all required steps verified per policy.

### Patient page
- FR-36 (SHOULD) Phone+OTP login; own-episode view only; "next step" first screen.

### Admin & automation
- FR-37 (MUST) Policy table (thresholds) editable by admin with re-auth; changes audited.
- FR-38 (MUST) Scheduled jobs (`docs/08`): re-verification, inactivity, retention purge, analytics refresh, facility staleness, anomaly checks.
- FR-39 (MUST) Analytics from the same event data: completion rate, time-to-care, drop-off, recovery, referral/diagnostic/follow-up completion, offline sync success.

### Security
- FR-40 (MUST) Relationship-based authorization, audit log, anomaly rules, break-glass, session management (`docs/07`).

## 5. Non-functional requirements

- NFR-1 Offline: all US-W1…W7, W10 work with network off.
- NFR-2 Emergency local decision < 1 s after final vitals entered on a mid-range Android phone.
- NFR-3 Worker app initial load < 3 s on 4G after first install; installable PWA.
- NFR-4 Accessibility WCAG 2.1 AA; 48px targets; works at 200% zoom.
- NFR-5 i18n: 100% keys in en/hi/te; layouts tolerate +40% string length.
- NFR-6 Security: OWASP ASVS L1-ish checklist in `docs/07`; zero IDOR failures.
- NFR-7 Cost: ₹0 (free tiers; document limits and sleep behavior).
- NFR-8 Reliability: sync idempotent; no data loss across 100 randomized offline/online cycles in test.
- NFR-9 Observability: structured logs without PHI; health endpoint.
- NFR-10 Browser support: latest Chrome/Edge on Android and desktop; Firefox desktop for doctor/admin.

## 6. Success metrics (prototype, synthetic — label accordingly)

| Metric | Target |
|---|---|
| RED recall on scenario set (n≥150, clinician-reviewed) | ≥ 95% |
| RED recall on MIMIC held-out (if ML layer built) | report; no hard target |
| False-alarm (over-triage) rate | report, not minimised at expense of recall |
| Hindi / Telugu ASR WER on team recordings (≥50 phrases each) | report |
| Danger-phrase detection rate on those recordings | report |
| Offline sync success | 100% over test runs; RED-first order correct |
| Care-completion rate in simulated cohort | compare baseline vs recovery+follow-up |
| Doctor time per case in demo | report |
| IDOR/authorization test failures | 0 |

## 7. Release scope

- **MVP (demo-critical):** all MUST items.
- **Next:** SHOULD items in the order listed in `PLAN.md`.
- **Later:** COULD items.

## 8. Acceptance for the final demo

The 10-minute demo script in `docs/10_SCENARIOS_TESTING.md §6` runs end-to-end without manual database edits, including: offline capture, RED triage with reasons, emergency screen, priority sync, doctor prescription, three-language message with verbatim prescription, patient page, deliberate lab failure with recovery, missed follow-up task, admin exceptions + analytics, and a live IDOR attempt being denied.
