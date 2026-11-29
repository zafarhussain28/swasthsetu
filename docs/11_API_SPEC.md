# 11 — API Specification (v1)

Base path `/api/v1`. JSON. All endpoints require auth unless marked **public**. Every endpoint: Pydantic schema, policy check (`docs/07`), audit hook, rate limit class. Error envelope: `{"error":{"code","message_key","request_id","details?"}}`. Timestamps ISO-8601 UTC. IDs are UUIDs. Mutations accept `Idempotency-Key` header (or `client_event_id` in body for sync).

Roles: **P** patient, **W** worker, **D** doctor, **A** admin, **S** system/job.

## Auth and accounts
| Method & path | Role | Purpose |
|---|---|---|
| POST `/auth/register/doctor` (public, captcha) | – | Start doctor registration |
| POST `/auth/verify-email` (public) | – | Email OTP verify |
| POST `/auth/login` (public, rate-limited) | – | Login; returns session |
| POST `/auth/refresh` | any | Rotate refresh token |
| POST `/auth/logout` | any | Revoke session |
| POST `/auth/otp/request` / `/auth/otp/verify` | P, any step-up | Patient login / step-up |
| POST `/auth/worker/activate` (public) | – | Invite code + OTP + device bind |
| POST `/auth/pin/verify-offline-token` | W | Validate offline unlock window |
| GET `/me` · PATCH `/me` | any | Profile, language, availability (D) |
| GET `/doctors/me/verification` | D | Status + automatic-decision explanation |

## Patients, consent
| Method & path | Role | Purpose |
|---|---|---|
| POST `/patients` | W | Register (dedupe check returns candidates) |
| GET `/patients` | W | Own assigned patients only |
| GET `/patients/{id}` | W, P(self), D(routed) | Detail |
| POST `/patients/{id}/consent` | W | Record consent |
| POST `/patients/{id}/consent/withdraw` | P, W | Withdrawal request |
| POST/DELETE `/patients/{id}/caregivers` | P | Add/remove caregiver grant |
| GET `/patients/{id}/access-history` | P(self) | Who viewed my record |

## Episodes, intake, vitals, triage
| Method & path | Role | Purpose |
|---|---|---|
| POST `/episodes` | W | Create episode (idempotent) |
| GET `/episodes/{id}` | W, D, P(simplified) | Episode view (policy-filtered fields) |
| POST `/episodes/{id}/intake` | W | Symptoms, danger signs, notes |
| POST `/episodes/{id}/vitals` | W | Add reading (reading_no increments) |
| POST `/episodes/{id}/triage/local` | W | Store stage-A result computed on device |
| POST `/episodes/{id}/reassess` | W | New vitals → new triage row |
| POST `/episodes/{id}/cancel` | W | Cancel with reason (false alarm etc.) |
| GET `/episodes/{id}/triage` | W, D | Stage A/B history with reasons |
| POST `/episodes/{id}/emergency/arrival` | W | Confirm arrival at facility |

## Sync and audio
| Method & path | Role | Purpose |
|---|---|---|
| POST `/sync/push` | W | Batch of outbox events ordered by priority; per-event result `applied|duplicate|rejected` |
| GET `/sync/pull?since=` | W | Changes for assigned patients since cursor |
| PUT `/audio/{client_clip_id}` | W | Upload clip (multipart); returns sha256 |
| GET `/audio/{id}/url` | W(assigned), D(routed) | Short-lived signed URL |
| GET `/episodes/{id}/transcripts` | W, D | Transcripts with language, confidence, status |

## Doctor workflow
| Method & path | Role | Purpose |
|---|---|---|
| GET `/queue?status=&level=&village=` | D | Priority queue (server sorted) |
| GET `/queue/stream` (SSE) | D | Live updates and upgrades |
| POST `/episodes/{id}/claim` · `/release` | D | Claim lock |
| POST `/episodes/{id}/override` | D | Severity override with reason |
| POST `/episodes/{id}/prescriptions` | D | Submit prescription (creates version; immutable) |
| POST `/episodes/{id}/prescriptions/{pid}/amend` | D | New version |
| GET `/episodes/{id}/prescriptions` | D, W, P | Versions (policy filtered) |
| POST `/episodes/{id}/escalate` | D | Specialist escalation |
| POST `/doctors/me/duty` | D | On/off duty |
| POST `/emergency/{episode_id}/ack` | D | Acknowledge RED |

## Messages, tasks
| Method & path | Role | Purpose |
|---|---|---|
| GET `/messages` | W, P | Inbox |
| POST `/messages/{id}/read` · `/told-patient` | W, P | Receipts |
| GET `/tasks` | W | Worker tasks |
| PATCH `/tasks/{id}` | W, P | Status/evidence (patient-reported vs worker-verified) |
| POST `/tasks/{id}/cannot-travel` | P, W | Triggers recovery |

## Facilities, recovery
| Method & path | Role | Purpose |
|---|---|---|
| GET `/facilities?type=&cap=&near=lat,lng&limit=` | W, D, P | Search (Haversine; capability filter) |
| GET `/facilities/export` | W | Cache bundle for offline |
| POST `/facilities/{id}/report` | W | Unavailable / info wrong |
| PATCH `/facilities/{id}` | A | Edit capability/hours/availability |
| GET `/tasks/{id}/alternatives` | W | Recovery options |

## Admin and automation
| Method & path | Role | Purpose |
|---|---|---|
| GET `/admin/exceptions` · POST `/admin/exceptions/{id}/resolve` | A | Exceptions only |
| GET `/admin/analytics/summary` | A | Aggregates (suppression applied) |
| GET `/admin/policy` · PUT `/admin/policy/{key}` | A (re-auth) | Policy table |
| POST `/admin/roster/upload` | A | CSV roster |
| GET `/admin/audit/summary` | A | Aggregated audit/anomaly summaries (no patient content) |
| POST `/internal/jobs/{name}/run` | S / demo-admin | Run scheduled job (protected) |
| GET `/healthz` (public) | – | Health |

## Contracts to define in code (shared types)

`TriageResult`, `VitalsInput`, `OutboxEvent`, `SyncPushRequest/Response`, `PrescriptionVersion`, `MessageRendered`, `FacilitySearchResult`, `QueueItem`, `ExceptionItem`, `PolicyItem`. Generate TypeScript types from OpenAPI.

## Endpoint → Policy Mapping (`apps/api/app/policy/`)

| Endpoint | Policy Function | Scopes / Notes |
|---|---|---|
| GET `/me`, PATCH `/me`, GET `/doctors/me/verification` | `can_view_own_status` | Self only (all account statuses) |
| POST `/patients` | `can_create_patient` | Active approved worker |
| GET `/patients` | `can_list_patients` | Assigned worker list only; 403 for D/A/P |
| GET `/patients/{id}` | `can_view_patient` | `FULL_CLINICAL` (W/D), `SIMPLIFIED_PATIENT` (P), `CAREGIVER_LIMITED` (caregiver), `SUMMARY_MIN` (break-glass); 404 masking on wrong relationship |
| POST `/patients/{id}/consent` | `can_record_consent` | Assigned active worker |
| POST `/patients/{id}/consent/withdraw` | `can_request_consent_withdrawal` | Patient self/guardian or assigned worker |
| POST/DELETE `/patients/{id}/caregivers` | `can_manage_caregivers` | Patient self or guardian |
| GET `/patients/{id}/access-history` | `can_view_access_history` | Patient self or guardian |
| POST `/episodes` | `can_create_episode` | Assigned active worker |
| GET `/episodes/{id}` | `can_view_episode` | Scope-projected allow-list DTO |
| POST `/episodes/{id}/intake`, `/vitals`, `/triage/local` | `can_record_intake_vitals_triage` | Assigned active worker, non-terminal episode |
| POST `/episodes/{id}/reassess` | `can_reassess_episode` | Assigned active worker, non-terminal episode |
| POST `/episodes/{id}/cancel` | `can_cancel_episode` | Assigned active worker |
| POST `/episodes/{id}/reopen` | `can_reopen_episode` | Approved doctor on `cancelled` episode |
| GET `/episodes/{id}/triage` | `can_view_episode` | `FULL_CLINICAL` (W/D) |
| POST `/episodes/{id}/emergency/arrival` | `can_confirm_arrival` | Assigned worker or routed/claimed doctor |
| POST `/sync/push`, GET `/sync/pull` | `can_submit_sync_event` | Active worker; per-event assignment check |
| PUT `/audio/{client_clip_id}` | `can_upload_audio` | Assigned worker, recording consent |
| GET `/audio/{id}/url` | `can_view_audio` | `FULL_CLINICAL` (W/D only) |
| GET `/episodes/{id}/transcripts` | `can_view_transcripts` | `FULL_CLINICAL` (W/D), respects cloud-transcription consent |
| GET `/queue`, GET `/queue/stream` | `can_view_queue` | Approved doctor only |
| POST `/episodes/{id}/claim` | `can_claim_case` | Approved on-duty doctor (PHC match or referral) |
| POST `/episodes/{id}/release` | `can_release_case` | Claimant doctor |
| POST `/episodes/{id}/override` | `can_override` | Claimant doctor (or routed RED) |
| POST `/episodes/{id}/prescriptions` | `can_prescribe` | Claimant doctor, non-terminal |
| POST `/episodes/{id}/prescriptions/{pid}/amend` | `can_amend_prescription` | Approved treating/PHC doctor |
| GET `/episodes/{id}/prescriptions` | `can_view_prescription` | `FULL_CLINICAL` (W/D), `SIMPLIFIED_PATIENT` (P) |
| POST `/episodes/{id}/escalate` | `can_escalate_case` | Claimant doctor |
| POST `/doctors/me/duty` | `can_set_duty` | Approved doctor |
| POST `/emergency/{episode_id}/ack` | `can_ack_emergency` | Routed/PHC approved doctor |
| POST `/emergency/{episode_id}/break-glass` | `can_break_glass` | On-duty approved doctor on unrouted RED (`SUMMARY_MIN`) |
| GET `/messages`, POST `/messages/{id}/read`, `/told-patient` | `can_view_messages` / `can_ack_message` | Assigned worker, patient, caregiver (`CAREGIVER_LIMITED`) |
| GET `/tasks` | `can_view_tasks` | Assigned worker, patient (`SIMPLIFIED_PATIENT`), caregiver (`CAREGIVER_LIMITED`) |
| PATCH `/tasks/{id}`, POST `/tasks/{id}/cannot-travel` | `can_update_task` / `can_patient_update_limited` | Worker owner or patient reported-only |
| GET `/facilities`, GET `/facilities/export`, GET `/tasks/{id}/alternatives` | `can_view_facilities` | Approved W/D/P/A |
| POST `/facilities/{id}/report` | `can_report_facility` | Approved active worker |
| PATCH `/facilities/{id}` | `can_manage_facilities` | Approved admin |
| GET `/admin/exceptions`, POST `/admin/exceptions/{id}/resolve` | `can_review_exceptions` | Approved admin (no PHI) |
| GET `/admin/analytics/summary` | `can_view_aggregates` | Approved admin (suppressed `<5`) |
| GET/PUT `/admin/policy*` | `can_manage_policy` | Approved admin + `reauth.window_minutes` |
| POST `/admin/roster/upload` | `can_manage_roster` | Approved admin |
| GET `/admin/audit/summary` | `can_view_audit` | Approved admin (aggregated/redacted, no patient IDs) |
| POST `/internal/jobs/{name}/run` | `can_run_internal_job` | System secret or demo-mode admin |

## Notes

- `GET /patients` never supports free-text search across all patients for doctors/admins.
- Responses for patient role omit clinical internals (NEWS2 breakdown, raw transcripts) and use simplified wording.
- Admin endpoints return 403 on any route containing patient-level data (tests enforce this).
