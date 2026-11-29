---
trigger: always_on
---

# Clinical safety rules (always on)

SwasthSetu is **decision support for a trained health worker and a licensed doctor**. It is not a medical device and never diagnoses.

1. **Layered detection, upgrade-only.** Final severity = max(hard rules, NEWS2/pathway checklist, ML, speech findings). A later layer may raise severity; **nothing may lower it** except a doctor override with a mandatory reason.
2. **Emergency path is local.** Hard rules, NEWS2, danger-sign checklist and the emergency screen run on-device with no network and no ASR. Never put a cloud call on the RED path.
3. **Missing or doubtful data raises severity, never lowers it.** Unmeasured vital, empty audio, low-confidence transcript → treat as uncertain and escalate.
4. **Clinical thresholds live only in `packages/shared/triage_rules.v1.json`.** No numeric clinical thresholds in application code. Every rule carries `"clinician_review": "pending"` until a human reviewer changes it. Never invent or "improve" thresholds yourself; copy from `docs/05_TRIAGE_ENGINE.md` or leave a `TODO(clinical-review)`.
5. **Two engines, one truth.** The TypeScript engine (worker PWA) and the Python engine (server) must produce identical output on every file in `data/scenarios/`. A mismatch fails CI.
6. **Explain every result.** Each triage output includes the exact rules/factors that fired, in plain language in the user's UI language.
7. **Doctor has the final word.** Overrides are allowed, require a reason, and are logged. The AI never sends a prescription.
8. **Prescription text is immutable once submitted.** Store verbatim + SHA-256 hash; edits create a new version. Never translate, summarize, reformat, or "clean up" it. See `docs/06_I18N_MESSAGING.md`.
9. **Never present synthetic performance as clinical evidence.** Label every metric "prototype / synthetic".
10. **Show the safety banner** ("Decision support only. Not a diagnosis.") on triage result screens and in the doctor case view.
11. **Self-harm / poisoning / snakebite / pregnancy bleeding or fits** are hard-RED danger signs. Do not build chatbot-style advice for emergencies; build communication and routing (call 108/112, nearest emergency-capable facility, minimal summary).
