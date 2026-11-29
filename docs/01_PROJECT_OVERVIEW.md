# 01 — Project Overview

## 1. Summary

**SwasthSetu** is an offline-first, voice-first, health-worker-mediated platform that turns a rural teleconsultation or referral into **completed care**. It is built for Smart India Hackathon problem statement **SIH26133 — Accessibility and quality of public healthcare services, particularly in rural and underserved areas** (MedTech/HealthTech).

Rural India does not lack video-call apps. It lacks a **working chain from a sick person in a village to a completed treatment**. Existing platforms assume a smartphone, literacy, stable internet, and a patient who can act on advice alone. SwasthSetu is the **last-mile care-completion layer**.

> Other platforms optimise for booking a consultation. SwasthSetu optimises for completing an episode of care.

**Languages:** English, Hindi, Telugu (UI); Hindi and Telugu (speech capture). Marathi is out of scope.

**Status:** student prototype. Not a medical device. No real patient data. Free tiers only.

## 2. The problem

| Barrier | What happens | What SwasthSetu does |
|---|---|---|
| Distance/time | Long travel, lost wages | Shows feasible nearby options; reduces repeat trips |
| Workforce shortage | Few doctors/specialists | Priority queue, async review, specialist escalation |
| Language/literacy | Text/English apps exclude people | Voice capture in Hindi/Telugu, icons, 3-language messages |
| Connectivity | Video calls fail | Offline capture, priority sync, local emergency logic |
| Trust | People trust local workers | ASHA/ANM is a first-class operator |
| Fragmented records | Every visit restarts | Longitudinal care episode per patient |
| Last-mile gap | Advice never becomes test/medicine/follow-up | Facility directory, tasks, recovery, follow-up until closure |

## 3. Core idea: the Care Episode

One persistent object ties everything together. It records what the patient needs, what has happened, what is pending, who owns the next step, what is blocked, and when it is complete.

Lifecycle: `Created → Assessed → Triaged → Clinical review → Care plan → In progress → (Blocked → Recovered) → Follow-up → Closed`, plus `Emergency transfer → Pending outcome` for RED cases. Exact transitions: `docs/04_DATA_MODEL.md`.

An episode closes only when required steps are confirmed (test done, medicine collected, follow-up completed) — **not** when a prescription is written.

## 4. Users (4 roles)

| Role | Who | Device | Core job |
|---|---|---|---|
| **Patient / family** | Villager; may have only a feature phone or none | Phone or none | Be examined; (optionally) see their next step |
| **ASHA / ANM worker** | Trusted frontline worker | Android phone, PWA | Register, record voice, enter vitals manually, see triage, act on tasks, follow up |
| **Doctor** (incl. specialist = doctor with specialty) | PHC Medical Officer or specialist | Browser | Review priority queue, prescribe, escalate |
| **Admin** | District/block health officer | Browser | Monitor analytics, handle *exceptions only*; everything else is automated. **No access to individual patient records.** |

Patients can use **Assisted mode** (worker operates) or **Independent mode** (patient uses a simple web page). Both views read the same episode with different permissions.

## 5. Key capabilities (what is in scope)

1. **Worker PWA** (offline): register patient, consent, Hindi/Telugu voice capture, quick-tap symptom icons, danger-sign checklist, **manual vitals entry** (pulse, BP, SpO2, temperature, respiratory rate, consciousness), local triage, task list.
2. **Emergency detection** (layered, upgrade-only): hard rules + NEWS2 / ETAT / maternal checklists + Hindi/Telugu phrase matching + optional ML (MIMIC-based). Emergency screen shows nearest **emergency-capable** facility + one-tap Call 108/112.
3. **Offline store-and-forward sync**: priority (RED first), idempotent, audio after case data.
4. **Doctor dashboard**: live priority queue, case view (vitals, audio, machine transcript, reasons), claim lock, prescription (locked/versioned/hashed), escalate to specialist, override with reason.
5. **Three-language messages** (EN+HI+TE in one) with the doctor's prescription shown **verbatim**.
6. **Facility directory** (location + capability tags, **no stock tracking**): nearest PHC/lab/pharmacy, distance (Haversine), last-verified date.
7. **Care recovery** (one real scenario fully working): lab unavailable → next nearest → else worker task.
8. **Follow-up & closure**: reminders, missed-step worker tasks, patient-reported → worker-verified statuses.
9. **Patient page** (mobile web): "What do I need to do next?"
10. **Automated admin**: doctor verification (mock registry + HPR-sandbox adapter), roster-based worker onboarding, auto-routing, auto-security, scheduled analytics. Admin sees a "Needs attention" list.
11. **Analytics**: care-completion rate, time-to-care, drop-offs, recovery rate, village-level counts (small-number suppression).

## 6. Explicitly out of scope

Bluetooth sensors (vitals are **manual**), medicine stock/availability, IVR voice calls, real SMS gateway (simulated SMS log instead), ABDM/ABHA **production** integration, live video, drop-off ML model (use rules), learned matching/ranking models, CRDT, federated learning, image/cough AI, transport coordination, heatmaps/outbreak ML (use simple counts), consent management UI beyond one consent + caregiver add/remove.

## 7. Worked example (use as the main demo story)

Sunita, 58, remote village, no smartphone, fever + breathlessness + chest discomfort for two days. Nearest PHC 14 km away.

1. ASHA opens the PWA (offline), registers Sunita, reads consent in Telugu (or Hindi), Sunita agrees.
2. Worker selects audio language **Telugu**, records Sunita describing her problem; taps *fever*, *breathlessness*, *chest pain* icons; answers the danger-sign checklist.
3. Worker types vitals: SpO2 89, pulse 110, BP 130/85, temperature 100.8 °F, respiratory rate 26, consciousness Alert.
4. Stage A (on-device): NEWS2 = 8 (SpO2 3, RR 3, pulse 1, temp 1) plus chest-pain danger sign → **RED** with reasons.
5. Emergency screen: Call 108/112, nearest emergency-capable facility with distance, waiting instructions. Episode → *Emergency transfer*.
6. Case queued locally; on reconnect RED syncs first; doctor receives an alert; server transcribes audio and may upgrade (never downgrade).
7. Doctor reviews, prescribes (free text, locked). A three-language message is delivered to the worker app and patient page with the prescription verbatim.
8. Facility directory shows nearest lab/pharmacy. Preferred lab unavailable → recovery engine suggests the next nearest.
9. Sunita misses the test → worker task "Visit Sunita".
10. Worker verifies completion → episode closes. Care-completion metric updates.

## 8. Novelty statement (state honestly)

No single component is new (voice input, offline apps, AI triage, async consults all exist). The contribution is the **integration**: offline capture + Hindi/Telugu voice + health-worker mediation + layered explainable emergency detection + async doctor review + feasibility-aware nearest-facility routing + care recovery + follow-up, all on one shared care-episode state and measured by **care-completion rate**.

## 9. Honest limitations (repeat in report and demo)

- Prototype; needs clinical validation, ethics approval, regulatory clearance before any real use.
- Training/evaluation data are public (e.g., MIMIC-IV-ED, if access is granted) and guideline-derived synthetic scenarios; performance is "prototype evidence".
- Hindi/Telugu speech accuracy on village speech is unproven; speech is never the sole emergency trigger.
- Facility data are demo data; real data needs maintenance.
- Adoption depends on training and incentives for ASHA workers and doctors.
- Registry verification uses a mock registry / sandbox; production needs government approval.
