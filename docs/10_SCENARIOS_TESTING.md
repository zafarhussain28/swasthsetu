# 10 — Scenarios, Testing, Evaluation, Demo

## 1. Scenario catalog (each must have at least one automated test)

### Connectivity and offline
| ID | Situation | Expected behaviour |
|---|---|---|
| SC-01 | No network during RED | Stage A fires locally; emergency screen; RED queued first; syncs first on reconnect |
| SC-02 | Two cases captured offline (GREEN then RED) | Reconnect → RED pushed first; order verified in server log |
| SC-03 | Sync interrupted mid-batch | Retry is idempotent; no duplicates; audio resumes |
| SC-04 | Device clock wrong | Server flags skew; server time authoritative |
| SC-05 | Storage nearly full | Warn; protect unsent RED; offer to clear synced audio |
| SC-06 | App updated while offline | Cached data migrates; in-progress intake not interrupted |
| SC-07 | Offline > max days | Re-auth required; local data protected until then |
| SC-08 | GPS unavailable/denied | Village selection fallback; distances computed from village centre |

### Language and voice
| ID | Situation | Expected |
|---|---|---|
| SC-10 | Hindi audio, Telugu audio | Correct ASR model; transcript labelled; phrase hits upgrade |
| SC-11 | Mixed Hindi–Telugu / dialect | `unknown` language path; audio always available to doctor |
| SC-12 | Noisy/empty audio | Warning; re-record prompt; triage proceeds without it |
| SC-13 | ASR returns nonsense | Low-confidence flag; never downgrades |
| SC-14 | Patient declines recording | Consent recorded; recorder hidden; clinical intake continues |
| SC-15 | UI language switched mid-intake | Instant; no data loss |
| SC-16 | Prescription in a different language than UI | Shown verbatim; hash matches |

### Clinical safety
| ID | Situation | Expected |
|---|---|---|
| SC-20 | SpO2 ≤ 91 alone | RED |
| SC-21 | NEWS2 ≥ 7 without any danger sign | RED |
| SC-22 | Chest pain with normal vitals | RED (danger sign) |
| SC-23 | Typo in vitals (e.g., SpO2 98 typed as 89) | Re-measure prompt; both readings kept; provisional RED not hidden |
| SC-24 | Missing vitals | Level raised to at least YELLOW with note |
| SC-25 | Elderly diabetic with atypical symptoms | Upgrade per atypical rule |
| SC-26 | Pregnant with BP ≥ threshold or bleeding/fits | RED via maternal checklist |
| SC-27 | Child with danger sign / SpO2 low | RED via ETAT checklist; NEWS2 not used |
| SC-28 | Neonate not feeding/apnea | RED |
| SC-29 | Snakebite / poison / self-harm | RED immediately; routing only; no chatbot advice |
| SC-30 | Server ML says higher than Stage A | Upgrade + alerts to worker and doctor |
| SC-31 | Server ML says lower | No change |
| SC-32 | Doctor overrides to lower | Reason mandatory; logged; counts in evaluation |
| SC-33 | False alarm cancelled | Reason logged; false-alarm metric increments |
| SC-34 | Deterioration after 30 min | Re-triage upgrades; doctor alerted |

### Doctor and prescription
| ID | Situation | Expected |
|---|---|---|
| SC-40 | Two doctors open same case | Claim lock; second sees "being reviewed" |
| SC-41 | Doctor unresponsive on RED | Ack timer → backup doctor → worker prompt to call 108 |
| SC-42 | Doctor loses internet while writing | Draft kept locally; submits on reconnect |
| SC-43 | Prescription amended after sending | New version; notifications; old marked superseded; hash per version |
| SC-44 | Attempt to modify submitted prescription via API/DB | Blocked (trigger + no route) |
| SC-45 | Allergy/pregnancy captured | Shown prominently in case view |

### Access and privacy
| ID | Situation | Expected |
|---|---|---|
| SC-50 | Worker requests unassigned patient ID | 404/403 + audit + anomaly count |
| SC-51 | Doctor requests non-routed case | Denied + audit |
| SC-52 | Admin requests any patient/episode/audio endpoint | 403 |
| SC-53 | Patient requests another patient's record | Denied |
| SC-54 | Caregiver without grant | Denied; with grant → limited view |
| SC-55 | Consent withdrawn | Access closes; deletion queued |
| SC-56 | Break-glass emergency summary | Allowed, minimal fields, audited, in weekly review |
| SC-57 | Lost/stolen worker phone | Session revoked; local data wiped at next contact |
| SC-58 | Brute-force login | Rate-limit → lockout → step-up |
| SC-59 | Shared phone household | Full prescription not pushed to that number |

### Automation
| ID | Situation | Expected |
|---|---|---|
| SC-60 | Doctor registers with valid mock-registry entry | Auto-approved, audited with rule id |
| SC-61 | Invalid/inactive registration | Auto-rejected with reason |
| SC-62 | Duplicate registration number | Both held → exceptions queue |
| SC-63 | Registry unavailable | Pending + retry; never auto-approve |
| SC-64 | Name spelled differently (transliteration) | Matches on reg number; fuzzy name warn |
| SC-65 | Weekly re-verify finds inactive | Auto-suspend, revoke sessions, reassign cases |
| SC-66 | Worker not on roster | Auto-reject message |
| SC-67 | Worker removed from roster | Deactivated; sessions revoked |
| SC-68 | Bot signups | Rate limit + CAPTCHA |

### Care completion and recovery
| ID | Situation | Expected |
|---|---|---|
| SC-70 | Preferred lab unavailable | Next nearest eligible lab proposed; tasks updated; attempt logged |
| SC-71 | All labs unavailable | Worker `recovery_assist` task |
| SC-72 | Patient says "I cannot travel" | Worker task + alternative search |
| SC-73 | Missed follow-up | Overdue rule → worker visit task |
| SC-74 | 3 workers report facility unavailable | Auto-mark unavailable; recovery triggered |
| SC-75 | Patient-reported "test done" | Needs worker verification to close (policy) |
| SC-76 | Facility data stale | "May be outdated" chip; ranked lower |
| SC-77 | No emergency-capable facility cached | 108/112 only + clear message |
| SC-78 | Episode closure | Only when required tasks verified |

## 2. Test pyramid

- **Unit:** triage engines (every threshold ±1), state machine transitions (valid/invalid), policy matrix, message builder, prescription hash, Haversine ranking, i18n key parity, outbox ordering.
- **Property tests:** triage monotonicity (more info never lowers level; stage B ≥ stage A); idempotent sync (applying any event twice = once).
- **Golden parity:** TS vs Python engines on `data/scenarios/*.json`.
- **Integration (API):** every endpoint: auth, policy, audit, validation, IDOR.
- **E2E (Playwright):** worker offline intake → RED → emergency screen; offline→online sync order; doctor queue + prescription; message render in 3 languages + verbatim prescription; patient page; recovery; admin exceptions; language switching; keyboard/a11y smoke (axe).
- **Security:** checklist in `docs/07 §7`.
- **Load (light):** 50 simulated workers syncing; queue ordering preserved.

## 3. Golden scenario file format

```json
{
  "id": "adult-sunita-001",
  "draft": true,
  "reviewed_by": null,
  "pathway": "adult",
  "inputs": { "age_years": 58, "sex": "F", "vitals": {"pulse":110,"sbp":130,"dbp":85,"spo2":89,"temp_c":38.2,"resp_rate":26,"consciousness":"alert"},
              "symptoms": ["fever","breathlessness","chest_pain"], "danger_signs": {"chest_pain": true} },
  "expected": { "level": "RED", "news2_score": 8, "must_fire": ["news2_ge_7","spo2_le_91","chest_pain"] },
  "notes": "Main demo patient"
}
```
Agent drafts; a clinician/guide reviews and fills `reviewed_by`. The report must say how many scenarios are clinician-reviewed.

## 4. Evaluation protocol (for the report)

| Component | Baseline | Measure |
|---|---|---|
| Triage | NEWS2-only / majority class | RED recall, precision, over-triage, confusion matrix, calibration (if ML) |
| ASR | stock Whisper | WER on ≥ 50 hi + ≥ 50 te team recordings; phrase-detection rate |
| Matching | nearest facility ignoring capability | % cases with capability-feasible facility; mean distance |
| Recovery | no recovery | resolution rate and time on simulated blocked pathways |
| Follow-up | reminder only | completion in simulated cohort with rule-based worker tasks |
| Offline sync | manual re-entry | success rate, order correctness |
| Usability | current paper workflow | task time, errors (≥ 3 participants if possible) |

Label every result **prototype / synthetic**. Do not claim clinical efficacy.

## 5. Simulated cohort (for care-completion metric)

Script generates ~300 synthetic episodes with random blocked steps and missed follow-ups. Run two arms: (A) baseline = nearest static directory + reminder only; (B) SwasthSetu = capability-aware matching + recovery + overdue→worker task. Report completion rate and median time-to-care for each. Parameters and random seed are saved.

## 6. 10-minute demo script

| Time | Moment | Show |
|---|---|---|
| 0:00 | Problem + thesis | care completion, not bookings; 3 languages |
| 1:00 | ASHA intake | language switch to Telugu; record audio; icons; danger signs; manual vitals |
| 2:00 | Offline | network off; capture; local queue; instant RED with reasons (NEWS2 8) |
| 3:00 | Emergency screen | Call 108/112, nearest emergency-capable facility, instructions |
| 4:00 | Reconnect | RED syncs first; doctor alert; server transcript appears; (if any) upgrade |
| 5:00 | Doctor | queue, case view, audio, prescribe → locked; show hash/immutability |
| 5:45 | Messages | 3-language message + verbatim prescription; patient page "next step" |
| 6:30 | Break a step | preferred lab marked unavailable → recovery proposes next lab |
| 7:30 | Follow-up | patient misses test → worker task appears |
| 8:30 | Admin | Needs attention (auto decisions), analytics, small-number suppression |
| 9:30 | Security | IDOR attempt denied live; admin cannot open a patient record |

Fallbacks: pre-recorded Hindi/Telugu audio clips; `ASR_MODE=mock` toggle; seed reset script.
