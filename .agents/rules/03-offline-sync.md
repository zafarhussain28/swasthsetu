---
trigger: model_decision
description: Apply when touching the worker PWA, IndexedDB, service worker, outbox, sync endpoints, audio upload, or anything that must work with the network off.
---

# Offline-first and sync rules

1. The worker app must complete these with **network disabled**: login (cached session + local PIN), find/register patient, consent, record audio, tap symptoms, danger-sign checklist, enter vitals, local triage (stage A), emergency screen, view assigned tasks, view cached facility list.
2. All writes go to an **append-only outbox** in IndexedDB (Dexie) first. UI reads from local state. The network is a background concern.
3. Every outbox event has a client-generated UUID (`client_event_id`) and the server is **idempotent** on it. Retrying a push must never duplicate data.
4. Sync order: **RED, then YELLOW, then GREEN**; within a level, oldest first. Case data syncs before audio blobs; audio uploads resume/retry separately.
5. Server time is authoritative. Store both `device_time` and `server_time`; flag clock skew over the configured threshold.
6. Conflict policy (prototype): append-only events + server reconciliation, last-write-wins per field with an audit trail. **Do not claim CRDT behavior.**
7. Show state honestly: Online/Offline chip, "Pending sync: N", per-case sync status, last successful sync time. Never show "sent" until the server acknowledged.
8. Service worker: versioned precache; update prompts must not interrupt an in-progress intake. Cached data must survive app updates (migrations for IndexedDB).
9. Storage pressure: warn at the configured quota level; protect unsent RED cases; offer to clear already-synced audio.
10. On logout or session revocation, wipe local patient data (keep nothing the policy says to purge). Unsynced data requires explicit confirmation before wipe.
11. Every offline feature gets a Playwright test that runs with the network off (`context.setOffline(true)`).
