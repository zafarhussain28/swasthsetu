# 04 — Data Model and State Machine

Design the database around the **care journey**, not screens. UI = projection of these objects. Use UUID primary keys, `created_at`, `updated_at`, soft-delete only where stated. All tables: RLS enabled, deny-all for anon/authenticated roles.

## 1. Enums and constrained text sets

Native PostgreSQL enums (stable):
- `role`: patient, worker, doctor, admin
- `lang`: en, hi, te
- `audio_lang`: hi, te, unknown
- `triage_level`: RED, YELLOW, GREEN
- `pathway`: adult, maternal, child, neonate
- `consciousness`: alert, voice, pain, unresponsive, new_confusion

`TEXT` + `CHECK` constraints (evolving sets, avoids `ALTER TYPE`):
- `account_status`: pending, approved, rejected, suspended, inactive
- `episode_status`: see §3
- `task_status`: open, in_progress, done, blocked, cancelled
- `task.type`: visit_patient, get_test, collect_medicine, follow_up_visit, recovery_assist, confirm_arrival, other
- `verify_status`: patient_reported, worker_verified, facility_verified
- `facility_type`: phc, sub_centre, chc, district_hospital, lab, pharmacy
- `asr_status`: pending, done, low_confidence, failed, skipped_silent, deferred
- `message.channel`: inbox, patient_page, sms_sim

## 2. Tables

### Identity and access
- **users**: id, role, name, email (nullable), phone (nullable), `CHECK (email IS NOT NULL OR phone IS NOT NULL)`, password_hash, lang_pref, status, last_login_at, device_ids[]
- **otp_challenges**: id, target_hash, channel, code_hash (never plaintext), purpose, expires_at, attempts, consumed_at, created_at
- **doctor_profiles**: user_id, reg_number, council, reg_year, qualification, specialty, experience_years, facility_id, languages_spoken[], availability_slots(jsonb), on_duty, signature_ref, certificate_ref, verification_state(jsonb: checks, source, score), approved_at, approved_by (`system` or user), reject_reason, locum_expires_at
- **worker_profiles**: user_id, roster_id, village_id, phc_id, active, device_bound_at
- **roster_entries**: id, name, phone, village_id, phc_id, invite_code_hash, activated, removed_at
- **patients**: id, short_code, name, sex, age_years, age_months (nullable), age_days (nullable), dob (nullable), consistency CHECK on age fields, phone (nullable), phone_owner (self|family|asha), village_id, preferred_lang, allergies(text), is_pregnant, gestation_weeks (nullable), guardian_user_id (nullable), assigned_worker_id, consent_id (nullable), shared_phone(bool)
- **consents**: id, patient_id, text_version, lang, allow_cloud_transcription (bool, single source of truth), given_at, confirmed_by_worker_id, withdrawn_at
- **caregiver_grants**: id, patient_id, caregiver_name, caregiver_phone, granted_at, revoked_at
- **access_grants** (break-glass and special): id, user_id, patient_id/episode_id, reason, granted_at, expires_at, reviewed

### Care
- **care_episodes**: id, patient_id, status, pathway, current_level (triage_level), opened_by, assigned_doctor_id (nullable), claimed_by, claim_expires_at, is_emergency, emergency_outcome, closed_at, close_reason
- **episode_events** (append-only, drives analytics): id, episode_id, type, actor_id, payload(jsonb), server_time, device_time, client_event_id (unique), `sync_seq` (monotonic cursor assigned under `pg_advisory_xact_lock` so commit order == sequence order)
- **intakes**: id, episode_id, symptoms[] (standard vocabulary codes), danger_signs(jsonb: id→bool), free_text, audio_lang, worker_id
- **audio_clips**: id, intake_id, client_clip_id (unique), storage_ref, duration_s, size_bytes, sha256, lang, transcript_text, transcript_lang, asr_confidence, asr_status, asr_provider, asr_model, asr_checks(jsonb), consented, cloud_transcription_consented (capture-time snapshot)
- **transcripts** (`docs/13 §9` for multi-language runs on `audio_lang=unknown`): id, audio_clip_id, language, text, probability, checks(jsonb), provider, model, created_at
- **vitals**: id, episode_id, taken_at, pulse, sbp, dbp, spo2, temp_c, resp_rate (DB CHECK <= 200; pathway validation in app), consciousness, on_supplemental_o2 (bool), not_measured(jsonb: field→reason), entered_by, reading_no
- **triage_results**: id, episode_id, stage (A|B), level, news2_score, news2_breakdown(jsonb), fired_rules[] (ids), reasons(jsonb per lang keys), ml_probability (nullable), phrase_hits[], engine_version, rules_version, upgraded_from (nullable), created_at
- **doctor_overrides**: id, episode_id, doctor_id, from_level, to_level, reason

### Treatment
- **prescription_versions**: id, episode_id, version_no, body_text (verbatim, never modified), structured(jsonb: tests[], follow_up_date, advice), doctor_id, footer_snapshot(jsonb: name, qualification, specialty, reg_number, council, facility), sha256, created_at, supersedes_id (nullable). **Immutable: no UPDATE, no DELETE (DB trigger).**
- **referrals**: id, episode_id, from_doctor_id, to_specialty, to_doctor_id (nullable), status, created_at
- **tasks**: id, episode_id, type (visit_patient, get_test, collect_medicine, follow_up_visit, recovery_assist, confirm_arrival, other), owner_role, owner_user_id, due_at, status, verify_status, evidence(jsonb), created_by (`system|rule_id|user`), blocked_reason
- **recovery_attempts**: id, task_id, original_facility_id, tried_facility_ids[], outcome, created_at

### Messaging
- **messages**: id, episode_id, template_id, variables(jsonb), rendered_en, rendered_hi, rendered_te, prescription_version_id (nullable), recipient (patient|worker), delivered_at, read_at, channel (inbox|patient_page|sms_sim)
- **sms_sim_log**: id, to_phone_masked, message_id, segment_count, created_at

### Directory
- **villages**: id, name, block, district, lat, lng
- **facilities**: id, name, type, lat, lng, address, phone, hours(jsonb), open_24x7, capabilities[] (`emergency`, `lab`, `pharmacy`, `ambulance`, `maternity`, …), tests_offered[], is_demo, available (bool), unavailable_reason, last_verified_at, source
- **facility_reports**: id, facility_id, worker_id, report_type (unavailable|info_wrong), created_at

### Governance
- **audit_events** (append-only, trigger-protected): id, actor_id, actor_role, action, object_type, object_id, outcome (allowed|denied), rule_id (for automated), ip_hash, created_at
- **policy**: key, value(jsonb), description, updated_by, updated_at (see `docs/08` and `docs/13`)
- **exceptions_queue**: id, kind, ref_id, details(jsonb), status, created_at, resolved_by, resolved_at
- **analytics_daily**: materialised aggregates (no PHI)
- **jobs** (`SKIP LOCKED` queue): id, kind, payload(jsonb), priority, status, run_after, attempts, last_error, created_at, updated_at
- **asr_usage_daily** (`docs/13 §6`): date_utc, est_neurons, audio_seconds, calls, failures

## 3. Care episode state machine

Persisted states: `created`, `assessed`, `triaged`, `awaiting_review`, `in_review`, `care_plan`, `in_progress`, `blocked`, `follow_up`, `emergency_transfer`, `pending_outcome`, `closed`, `cancelled`. (`recovered` is emitted as an event in `episode_events`, never persisted as `care_episodes.status`.)

| From | Event | Actors | To | Guard / side-effects |
|---|---|---|---|---|
| created | intake_saved | worker | assessed | requires intake + vitals or "not measured" |
| assessed | triage_done | worker, system | triaged | stage A result stored |
| triaged | route_red (level=RED) | worker, system | emergency_transfer | set `is_emergency`, alert doctor, create `confirm_arrival` task, start ack timer |
| triaged | route_standard (YELLOW/GREEN) | worker, system | awaiting_review | queue by priority |
| awaiting_review | doctor_claim | doctor | in_review | claim lock |
| emergency_transfer, pending_outcome | doctor_claim | doctor | same state | claim lock orthogonal to status |
| in_review | claim_expired | system | awaiting_review | clear claim lock |
| emergency_transfer, pending_outcome | claim_expired | system | same state | clear claim lock |
| in_review | doctor_release | doctor | awaiting_review | claimant only; clear lock; if referral active return to referring queue with note |
| emergency_transfer, pending_outcome | doctor_release | doctor | same state | claimant only; clear lock |
| in_review, emergency_transfer, pending_outcome | doctor_escalate | doctor | awaiting_review (in_review) / same | claimant only; `to_doctor_id != actor_id`; create referral; clear lock |
| awaiting_review, emergency_transfer, pending_outcome | referral_timeout | system | same state | fallback to PHC queue after `referral.timeout_minutes` |
| emergency_transfer | doctor_acknowledged | doctor | emergency_transfer | mark RED ack |
| emergency_transfer | red_ack_timeout | system | emergency_transfer | reassign to backup doctor; notify worker "call 108 now" |
| in_review | prescription_submitted | doctor | care_plan | claimant; create version + messages + tasks (or default `follow_up_visit` via `followup.default_days`, or explicit no-further-steps reason) |
| emergency_transfer, pending_outcome | prescription_submitted | doctor | same state | claimant; create version + messages; defer task creation until `outcome_recorded` |
| care_plan, in_progress, blocked, follow_up | prescription_amended | doctor | same (or `in_progress` from `follow_up` if new required tasks) | create new version + messages; update/add tasks |
| awaiting_review, in_review, care_plan, in_progress, blocked, follow_up | override_to_red | doctor | emergency_transfer | `current_level != RED`; reason mandatory; preserve claim lock; alert doctor; create `confirm_arrival` |
| emergency_transfer, pending_outcome | override_downgrade | doctor | in_review | claimant only; reason mandatory; cancel `confirm_arrival`; notify worker |
| in_review | override_downgrade | doctor | in_review | claimant only; reason mandatory (YELLOW -> GREEN) |
| care_plan | tasks_started | worker, system | in_progress | at least 1 non-followup task |
| care_plan | no_tasks_to_follow_up | worker, system | follow_up | 0 non-followup tasks (e.g. default follow-up only) |
| in_progress, blocked | task_blocked | worker, patient, system | blocked | run recovery engine |
| blocked | recovery_succeeded | worker, system | `in_progress` if 0 blocked tasks left else `blocked` | emit `recovered` event; log attempt |
| blocked | recovery_failed | worker, system | `in_progress` if 0 blocked tasks left else `blocked` | create worker `recovery_assist` task; log attempt |
| in_progress | all_required_done | worker, system | follow_up | all required non-followup tasks `done` |
| follow_up | follow_up_done_and_verified | worker, system | closed | closure policy satisfied (`verify_status >= worker_verified`, or explicit no-further-steps reason) |
| emergency_transfer | arrival_confirmed | worker, doctor | pending_outcome | complete `confirm_arrival` task |
| pending_outcome | outcome_recorded | doctor | `in_review`, `care_plan`, or `closed` | `care_plan` requires prescription (materializes deferred tasks); `closed` requires reason |
| triaged..follow_up, emergency_transfer, pending_outcome | new_deterioration | worker, system | `triaged` (non-RED), `emergency_transfer` (if upgraded to RED during review), or same (already RED) | preserve claim lock; alert claimant if upgraded; no duplicate `confirm_arrival` when already RED |
| any (non-terminal) | cancelled_by_worker | worker | cancelled | assigned worker + reason code; if emergency/prescribed, notify doctor + audit review flag |
| cancelled | reopen_cancelled | doctor | triaged | reason mandatory |

Rules: only `state_machine.py` mutates status; every transition writes an `episode_events` row and an audit row; invalid transitions raise a typed error (`409`) and record a rejected event without discarding clinical data. Claim lock (`claimed_by`, `claim_expires_at`) is orthogonal to status.

**Closure policy (default):** all required tasks `done` AND each task's verification ≥ `worker_verified` (patient-reported alone is not enough unless policy `closure.allow_patient_reported=true`).

## 4. Prescription integrity

- `body_text` stored exactly as submitted (UTF-8, no normalization beyond what the DB driver requires; keep line breaks).
- `sha256` computed over `body_text` bytes; recomputed on read and shown to admin-free verification endpoint for tests.
- Footer is composed separately from the doctor's profile at submission time and stored as `footer_snapshot`.
- Amend → new row, `version_no+1`, `supersedes_id` set; old versions remain readable by authorized users and flagged "superseded".
- Delivery uses the **specific version id**.

## 5. Indexes / queries to support

- Doctor queue: `(assigned_doctor_id|null, status, current_level, created_at)`.
- Worker tasks: `(owner_user_id, status, due_at)`.
- Facility search: lat/lng bounding box then Haversine; `(type, available)`; GIN on `capabilities`.
- Idempotency: unique `client_event_id`, `client_clip_id`.
- Audit: `(object_type, object_id, created_at)`, `(actor_id, created_at)`.

## 6. Seed data (synthetic, labelled demo)

3 districts' worth is unnecessary: seed 1 district, 3 blocks, ~12 villages, ~25 facilities (≥3 emergency-capable, ≥4 labs, ≥4 pharmacies, one lab marked unavailable for the recovery demo), 5 demo doctors (one specialist), 5 demo workers via roster, 30 synthetic patients, scenario files in `data/scenarios/`.
