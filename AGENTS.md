# SwasthSetu — Agent Entry Point

You are building **SwasthSetu** (Swasth = healthy, Setu = bridge): an offline-first, voice-first, health-worker-mediated **care-completion and recovery platform** for rural India. It is a **student major project** (Smart India Hackathon SIH26133). It is a **prototype, not a medical device**. Everything must run on **free tiers / open source (₹0)**.

One-line pitch: *Turn a rural teleconsultation into completed care — offline, in the patient's language (Hindi / Telugu / English), through a trusted health worker.*

Headline metric: **care-completion rate** (not bookings, not consultations).

---

## 1. Read order (before writing any code)

1. `docs/01_PROJECT_OVERVIEW.md` — what and why
2. `docs/02_PRD.md` — requirements (FR-/US-/NFR- IDs)
3. `docs/03_ARCHITECTURE.md` — stack, offline design, repo layout
4. `MEMORY.md` — decisions, constraints, exclusions (**check before adding anything**)
5. `PLAN.md` and `TASKS.md` — milestones and the checklist you execute

Read these when you touch the area:        

| Area | File |
|---|---|
| Database, state machine | `docs/04_DATA_MODEL.md` |
| Emergency/triage engine | `docs/05_TRIAGE_ENGINE.md` |
| Languages, messages, prescription | `docs/06_I18N_MESSAGING.md` |
| Roles, privacy, audit | `docs/07_SECURITY_RBAC.md` |
| Admin automation | `docs/08_AUTOMATION_POLICY.md` |
| UI / UX | `docs/09_DESIGN_SYSTEM.md` |
| Scenarios, tests, demo | `docs/10_SCENARIOS_TESTING.md` |
| API contract | `docs/11_API_SPEC.md` |

Enforced rules live in `.agents/rules/`. Slash workflows live in `.agents/workflows/`.

---

## 2. Non-negotiables (summary — full text in `.agents/rules/`)

1. **Emergency detection never depends on the network or on speech recognition.** Rules + NEWS2 + checklist run on-device. Server layers (ASR, ML) may only **upgrade** severity, never downgrade it.
2. **Doctor's prescription text is never changed.** Store verbatim, display verbatim, hash it, version it. Only the wrapper text around it is translated.
3. **No patient data leak.** Authorization is *by relationship* (assigned worker, routed doctor, the patient themself), enforced **server-side** on every request. Admin never sees individual patient records.
4. **Free only.** No paid APIs, no paid SMS/IVR, no paid cloud GPU. See `MEMORY.md` for the exclusion list.
5. **Excluded features stay excluded** (Bluetooth sensors, medicine stock, IVR, ABDM production integration, live video, drop-off ML, federated learning). Do not add them.
6. **Clinical numbers come from config, not code**, and are marked for clinician review. Never invent clinical thresholds.
7. **Hindi/Telugu/English everywhere.** No hard-coded user-facing strings.
8. **Synthetic data only.** Never real patient data.
9. **Offline-first for the worker app.** Capture, triage-A, queue, and the emergency screen work with the network off.
10. **Be honest in docs and UI**: prototype, simulated SMS, mock registry, synthetic data are labelled as such.

---

## 3. Working loop

1. Pick the next unchecked task in `TASKS.md` (respect dependencies).
2. Write a short plan in the task thread; for tasks touching safety, security, or the data model, **stop and show the plan before coding**.
3. Implement with tests (see `docs/10_SCENARIOS_TESTING.md`).
4. Run `/verify` (lint, types, tests). Do not mark a task done if it fails.
5. Tick the task in `TASKS.md`, add a line to the `MEMORY.md` change log, record any new decision.
6. If a requirement is ambiguous, add it to `MEMORY.md → Open questions` and choose the safest, simplest option. Do not silently expand scope.

---

## 4. Repo layout (monorepo)

```
swasthsetu/
├─ apps/
│  ├─ web/          React + Vite + TypeScript PWA (route groups: /worker /patient /doctor /admin)
│  ├─ api/          FastAPI backend (Python 3.11+)
│  └─ ml/           ML service: ASR (IndicWhisper hi/te) + optional triage ML (separate process)
├─ packages/
│  └─ shared/       triage_rules.v1.json, shared types, golden-test loader
├─ data/            scenarios/, facilities seed, mock registry, roster samples, synthetic patients
├─ docs/            specs (read-only for you unless a task says update)
├─ .agents/         rules/, workflows/
├─ AGENTS.md  PLAN.md  TASKS.md  MEMORY.md
```

## 5. Commands (create these scripts in M0 and keep them working)

```
pnpm dev            # web
pnpm test           # web unit tests
pnpm lint && pnpm typecheck
cd apps/api && uvicorn app.main:app --reload --port 8100
cd apps/api && pytest
pnpm test:golden    # triage golden scenarios on the TS engine
pytest -m golden    # same scenarios on the Python engine (results must match)
pnpm test:e2e       # Playwright, incl. offline scenarios
```
