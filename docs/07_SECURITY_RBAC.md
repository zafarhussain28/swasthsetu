# 07 — Security, Roles, Privacy

Principle: **access by relationship**, enforced **server-side**, audited, minimal. Admin manages the system but cannot read patient records.

## 1. Role and relationship matrix

| Data | Patient | Worker | Doctor | Admin |
|---|---|---|---|---|
| Own profile | own only | assigned patients only | routed cases only | ❌ |
| Vitals, symptoms, audio, transcript | own (simplified) | assigned patients | cases routed/claimed | ❌ |
| Triage level + reasons | own (simplified) | assigned | routed | ❌ |
| Prescription | own | assigned (to explain) | own cases | ❌ |
| Patient list / search | ❌ | own assigned list | ❌ (queue only) | ❌ |
| Aggregated statistics | ❌ | own village summary | own caseload | ✅ (small-number suppression <5) |
| Audit log | own access history | ❌ | ❌ | ✅ |
| Facility directory | ❌ | read | read | read/write |
| Policy table | ❌ | ❌ | ❌ | ✅ (re-auth) |
| Exceptions queue | ❌ | ❌ | ❌ | ✅ |

**Relationship definitions**
- Worker ↔ patient: `patients.assigned_worker_id = worker.id` and worker active.
- Doctor ↔ case: `care_episodes.assigned_doctor_id = doctor.id` OR `claimed_by = doctor.id` OR an active `referrals` row to them or their specialty; doctor approved. On-duty status and matching facility (`doctor.facility_id == patient.phc_id`) apply to `can_claim_case`, not viewing already-held/routed cases.
- Patient ↔ self: `users.id` linked to `patients.id` via verified phone OTP (or guardian).
- Caregiver: only via an active `caregiver_grants` row created by the patient (or guardian for minors) — `CAREGIVER_LIMITED` scope (next step and tasks only, no clinical detail).
- Break-glass: any on-duty **approved** doctor may view a `SUMMARY_MIN` emergency summary (no audio, transcripts, history, phone, or address) for a RED episode not yet routed, with mandatory reason, short expiry (`policy.break_glass.expiry_minutes`, default 60 min), per-doctor daily cap (`policy.break_glass.daily_cap`), one `access_grants` row, an audit event, and weekly digest inclusion.

## 2. Policy layer

`apps/api/app/policy/` exposes pure functions returning `PolicyDecision(allowed, scope, reason, http_status, rule_id)` where `scope` is one of `NONE`, `FULL_CLINICAL`, `SIMPLIFIED_PATIENT`, `CAREGIVER_LIMITED`, or `SUMMARY_MIN`. Every non-public route declares its policy via `@requires` / dependency and loads context once per request (with `FOR UPDATE` on mutations). Unknown roles or actions deny by default. Wrong-relationship ID lookups return an identical `404` body/shape/code path to missing IDs; role-level blocks (e.g., admin on patient data) return `403`. Every denial writes an audit row (`outcome=denied`, `rule_id`) without exposing `rule_id` or internal reasons to the client.

## 3. Authentication and sessions

- Passwords: argon2id. OTP (email or simulated) for registration, patient login, step-up.
- Access token 15 min; refresh rotation with reuse detection (revoke family on reuse).
- Web cookies: httpOnly, Secure, SameSite=Lax; CSRF token for mutating requests.
- Rate limits: login, OTP request/verify, registration (per IP + per account). Lockout → step-up verification (not admin).
- Bot protection on registration/login (Turnstile/hCaptcha, free).
- Worker: device binding; new device → step-up OTP; offline PIN (local, hashed, attempts limited); max offline window from `policy`.
- Session revocation: admin/system can revoke; revoked tokens rejected; worker app wipes local data on next online contact (and warns about unsynced events).

## 4. Consent and patient control

- Consent text shown in the patient's language, read aloud by the worker; stored with version, language, timestamp, confirming worker. No consent → no audio recording; clinical intake still possible (record `consent_declined`).
- Patient page: "Who viewed my record" (from audit), caregiver add/remove, consent withdrawal request.
- Withdrawal → worker, doctor, and caregiver access closes immediately; the patient retains read access to their own data until deletion completes; break-glass `SUMMARY_MIN` access for an active `RED` episode remains allowed for emergency life safety. Deletion requests queue per policy retention rules (`MEMORY.md` OQ-5).
- Minors: guardian linked and consenting.

## 5. Data protection

- HTTPS only; HSTS; secure headers (CSP, X-Content-Type-Options, frame-ancestors none).
- Encryption at rest via provider; additional app-level encryption for audio refs optional.
- Audio/private files: private bucket; signed URL TTL ≤ 5 minutes; no public listing.
- Logs and error messages: no names, phones, transcripts, vitals. Use opaque IDs and request ids.
- URLs carry opaque IDs only; no PHI in query strings.
- Notification/SMS previews generic.
- Local device: store only assigned patients; clear synced audio on policy; encrypt sensitive Blobs if feasible (WebCrypto with PIN-derived key) — document limitations of browser storage honestly.
- Data minimisation: no Aadhaar, no unnecessary identifiers.
- Alignment target: DPDP Act 2023 principles (purpose limitation, minimisation, consent, retention). State "aligned in design, not certified".

## 6. Anomaly detection and auto-response (simple threshold rules, not ML)

All thresholds in the `policy` table. Each rule writes an audit event with its `rule_id`.

| Rule | Default | Response |
|---|---|---|
| Worker views > N distinct patients in 1 h | 25 | pause session, require step-up, add to weekly review |
| Any access attempt outside assignment | ≥ 3 in 10 min | pause session + exception if repeated |
| Doctor opens non-routed case | any | deny + audit; ≥ 3/day → session pause |
| Login from new device or odd hours | any | step-up OTP |
| Failed logins | 5 / 15 min | lockout 15 min + step-up |
| Break-glass | any | allow, log, include in weekly review |
| Admin policy change | any | re-auth required, audited |
| Registry re-verification fails | any | auto-suspend, revoke sessions, reassign cases |

False positives are resolved by the user re-verifying (OTP), not by an admin.

## 7. Security test checklist (automate)

- IDOR: for each endpoint with ids, wrong-relationship access is denied.
- Role escalation: user cannot call another role's endpoints.
- Admin cannot fetch patient/episode/audio/transcript/prescription endpoints (expect 403).
- Replay/idempotency: duplicate sync events do nothing.
- Prescription immutability: UPDATE/DELETE blocked by trigger; API has no mutation route.
- Audit completeness: sample actions produce audit rows; audit rows cannot be modified.
- Rate limiting and lockout work.
- Token reuse detection works.
- Signed URL expiry works.
- No PHI in logs (grep test with synthetic markers).
- Dependency audit (`pip-audit`, `pnpm audit`) in CI.

## 8. Privacy statements for the app

Short, translated texts: what is collected, why, who sees it, how to withdraw. Keep under one screen. Label demo mode and synthetic data clearly.
