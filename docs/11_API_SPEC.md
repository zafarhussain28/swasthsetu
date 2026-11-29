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

## Notes

- `GET /patients` never supports free-text search across all patients for doctors/admins.
- Responses for patient role omit clinical internals (NEWS2 breakdown, raw transcripts) and use simplified wording.
- Admin endpoints return 403 on any route containing patient-level data (tests enforce this).
