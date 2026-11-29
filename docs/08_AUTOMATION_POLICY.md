# 08 — Automation Policy (Admin Does Exceptions Only)

Principle: the admin **sets rules once**; the system executes them, logs every automated decision with the rule id, and sends only unclear cases to the **exceptions queue**. The admin dashboard's main widget is "Needs attention" (target: a handful of items).

## 1. Doctor verification (automatic)

```
Register → CAPTCHA → email OTP → professional details
 → automated checks:
     1. registry lookup via adapter (REGISTRY_MODE = mock | hpr_sandbox)
     2. reg number format valid for council
     3. registry status active
     4. fuzzy name match (rapidfuzz, threshold from policy; match mainly on reg number + council)
     5. no duplicate reg number / email / phone
     6. qualification/specialty plausible
 → ALL pass                 → status=approved (approved_by='system', rule_id logged)
 → clear fail (invalid, inactive, duplicate) → status=rejected with reason; user may resubmit
 → anything unclear / registry down / name mismatch → status=pending + exceptions_queue item
```

- **Registry adapter interface** (`apps/api/app/registry/base.py`): `lookup(reg_number, council, year) -> RegistryResult{found, active, name, council, qualification, source, raw_ref}`. Implementations: `MockRegistry` (reads `data/mock_registry.json`, includes clearly labelled demo doctors and some deliberate failures for tests) and `HprSandboxRegistry` (calls ABDM HPR *Search Doctor* sandbox API; needs sandbox credentials; stub with TODO if not available). Production would need government approval/security evaluation — state this in the UI/docs.
- **Never auto-approve when the registry is unreachable.** Retry with backoff (jobs), keep pending.
- Pending/rejected accounts see **no patient data**.
- **Re-verification job** (weekly): re-run lookup; if no longer active → auto-suspend, revoke sessions, reassign open cases, notify the doctor.
- Locum accounts: `locum_expires_at` → auto-inactive on expiry.
- All outcomes audited with rule ids; the doctor sees a clear status screen with the reason.

## 2. Worker onboarding (automatic)

1. PHC/district uploads a roster CSV (`name, phone, village, phc`) — validated, deduped, stored in `roster_entries`.
2. System generates an invite code per entry (one-time, expiring, stored hashed).
3. Worker activates: code + OTP → account created with village/PHC assignment from roster; device bound.
4. Not on roster → auto-reject: "Contact your PHC."
5. Roster entry removed → account deactivated automatically at next job run; sessions revoked.

## 3. Case routing and escalation (automatic)

- Assign new cases to an on-duty approved doctor at the patient's PHC by: language match (spoken languages), specialty if requested, current load (open cases), round-robin tie-break.
- RED: alert + ack timer (`policy.red_ack_minutes`, default 5) → backup doctor → worker sees "Call 108 now".
- Doctor on-duty auto-off after `policy.doctor_idle_minutes` of inactivity; cases return to queue.
- Claim expiry (`policy.claim_minutes`, default 10) returns case to the queue.

## 4. Facility directory (automatic upkeep)

- Seed/import from OpenStreetMap healthcare tags and the demo list; admin can edit capability tags and hours.
- `last_verified_at` ages; entries older than `policy.facility_stale_days` show a "may be outdated" chip and are ranked lower.
- Worker "unavailable" reports: if ≥ `policy.facility_report_threshold` (default 3) distinct workers report within `policy.facility_report_window_h` (default 24 h) → facility auto-marked `available=false` with reason; auto-clears after `policy.facility_unavailable_ttl_h` unless re-reported; triggers recovery for affected tasks.

## 5. Bottlenecks and recovery (automatic)

- If > `policy.bottleneck_episodes` episodes wait on one service for > `policy.bottleneck_days` → create admin alert and auto-reroute eligible tasks to alternatives.
- Missed follow-up rule: task overdue by > `policy.followup_overdue_days` → create worker `visit_patient` task (priority by severity and days overdue). No ML.

## 6. Scheduled jobs

| Job | Frequency | Purpose |
|---|---|---|
| `registry_reverify` | weekly | re-check doctors |
| `registry_retry` | 15 min | retry pending lookups |
| `account_lifecycle` | daily | inactivity, locum expiry, roster removals |
| `facility_staleness` | daily | stale chips, TTL clears |
| `overdue_tasks` | hourly | missed follow-up → worker tasks |
| `anomaly_scan` | 5–15 min | threshold rules (`docs/07`) |
| `retention_purge` | daily | audio/local copy purge, consent-withdrawal deletions |
| `analytics_refresh` | hourly | aggregates (no PHI), small-number suppression |
| `weekly_digest` | weekly | break-glass + exceptions summary for admin |

Deploy via GitHub Actions cron or pg_cron; jobs are idempotent and callable via protected internal endpoints for the demo ("run now" button for admin in demo mode only).

## 6b. Policy table (defaults; admin-editable with re-auth, audited)

| Key | Default | Meaning |
|---|---|---|
| `registry.name_match_threshold` | 85 | fuzzy score for auto-approve |
| `registry.reverify_days` | 7 | re-check interval |
| `offline.max_days` | 7 | max offline session |
| `red.ack_minutes` | 5 | doctor ack before escalation |
| `claim.minutes` | 10 | case claim lock |
| `doctor.idle_minutes` | 30 | auto off-duty |
| `facility.stale_days` | 90 | staleness chip |
| `facility.report_threshold` | 3 | reports to auto-mark unavailable |
| `facility.report_window_h` | 24 | window for reports |
| `facility.unavailable_ttl_h` | 48 | auto-clear |
| `followup.overdue_days` | 2 | create worker visit task |
| `bottleneck.episodes` | 10 | alert threshold |
| `bottleneck.days` | 3 | alert threshold |
| `audio.max_seconds` | 120 | clip limit |
| `audio.max_clips` | 5 | clips per intake |
| `closure.allow_patient_reported` | false | closure verification level |
| `analytics.min_cell` | 5 | small-number suppression |
| `emergency.numbers` | {ambulance:"108", unified:"112"} | per-district configurable |
| `anomaly.worker_views_per_hour` | 25 | threshold |
| `retention.audio_days` | 90 | purge after closure (prototype default) |

## 7. Exceptions queue

Kinds: `doctor_verification_unclear`, `duplicate_registration`, `registry_down_long`, `anomaly_repeat`, `bottleneck`, `facility_conflict`. Each item has details, suggested action, one-click resolve with reason; resolution audited. The admin never needs to open patient records to resolve any of them.

## 8. Honesty requirements

- UI/docs label mock registry, sandbox usage, demo data, simulated SMS/OTP.
- Every automated decision displays "Decided automatically by rule <id>" to the affected user where relevant (e.g., doctor status screen).
