# 05 — Triage and Emergency Detection Engine

> **Safety status:** every clinical value in this file is a *starting configuration* drawn from published frameworks (NEWS2, WHO/India ETAT/IMNCI, standard emergency practice). All must be reviewed by a clinician (`clinician_review: pending`). The engine is decision support; a trained worker and a licensed doctor decide. Do not alter thresholds in code — only in `packages/shared/triage_rules.v1.json`.

## 1. Goal and approach

Detect emergencies with **high recall**, even offline, and explain why. Accuracy comes from **independent layers**, any of which can raise an alarm. We accept more false alarms than missed emergencies and **measure both**.

```
Danger-sign checklist + symptom icons ─┐
Manual vitals → NEWS2 + hard-vital rules ─┼─► Stage A (on device, offline) ─► level + reasons
Pathway rules (maternal/child/neonate) ─┘                                        │
Audio → ASR (hi/te) → phrase matching ─┐                                         ▼
Vitals+symptoms+age → ML (optional) ───┴─► Stage B (server, upgrade-only) ─► upgrade? alert
                                                      Final = max(all layers) ; doctor may override with reason
```

## 2. Inputs

- `age_years` (or months for children), `sex`, `pathway` (adult | maternal | child | neonate), `is_pregnant`, `known_conditions` (diabetes, hypertension, COPD/chronic lung disease — if the worker marks chronic hypoxia, use SpO2 Scale 2 per config flag `news2.use_scale2`; default off)
- `symptoms[]` (icon codes), `danger_signs{}` (checklist yes/no/unknown), `free_text`, audio clips (+ later transcript)
- Vitals: `pulse`, `sbp`, `dbp`, `spo2`, `temp_c` (convert °F→°C), `resp_rate`, `consciousness`, `on_supplemental_o2`, each optionally `not_measured` with reason

### Vitals validation (form)

| Field | Hard block (impossible) | Confirm prompt (implausible) |
|---|---|---|
| pulse | < 20 or > 250 | < 35 or > 180 |
| sbp | < 40 or > 300 | < 70 or > 230 |
| dbp | < 20 or > 200 | dbp ≥ sbp is blocked |
| spo2 | < 50 or > 100 | < 80 |
| temp | < 30 °C or > 45 °C (86–113 °F) | < 34 or > 41 |
| resp_rate | < 4 or > 70 | < 8 or > 40 |

Critical readings prompt "re-measure" but **provisional RED shows immediately**; keep both readings (`reading_no`).

## 3. Adult pathway — NEWS2

Per-parameter points (Royal College of Physicians NEWS2; SpO2 Scale 1):

| Param | 3 | 2 | 1 | 0 | 1 | 2 | 3 |
|---|---|---|---|---|---|---|---|
| Resp rate | ≤8 | | 9–11 | 12–20 | | 21–24 | ≥25 |
| SpO2 % (Scale 1) | ≤91 | 92–93 | 94–95 | ≥96 | | | |
| Supplemental O2 | | Yes = 2 | | No = 0 | | | |
| Systolic BP | ≤90 | 91–100 | 101–110 | 111–219 | | | ≥220 |
| Pulse | ≤40 | | 41–50 | 51–90 | 91–110 | 111–130 | ≥131 |
| Consciousness | | | | Alert | | | Confusion/Voice/Pain/Unresponsive = 3 |
| Temp °C | ≤35.0 | | 35.1–36.0 | 36.1–38.0 | 38.1–39.0 | ≥39.1 | |

Thresholds: aggregate 0–4 low; **any single parameter = 3** → urgent review flag; 5–6 medium (urgent); **≥ 7 high (emergency response)**.

**Mapping to our levels (config-driven):**
- `RED`: NEWS2 ≥ 7, OR any **hard-RED vital** (below), OR any **hard-RED danger sign**.
- `YELLOW (urgent, same-day)`: NEWS2 5–6, OR any single parameter = 3 not already RED, OR any YELLOW danger sign.
- `GREEN`: otherwise; with missing data → upgrade per §7.

**Hard-RED vitals (adult)** — each alone → RED:
SpO2 ≤ 91; SBP ≤ 90; RR ≤ 8 or ≥ 25; pulse ≤ 40 or ≥ 131; consciousness ≠ Alert.
Single-3 for temperature ≤ 35.0 and SBP ≥ 220 → YELLOW by default, **RED if any of: chest pain, severe headache, vision change, breathlessness, confusion** (config `escalate_with_symptoms`).

NEWS2 is for adults; do not apply it to children/neonates. Use caution in pregnancy → maternal checklist runs in addition (take the max).

## 4. Danger-sign checklists (always asked; yes / no / not sure)

`not sure` is treated as `yes` for hard-RED signs only when the worker also observes a related abnormal vital; otherwise it adds a YELLOW flag and prompts re-ask. Icons + 3-language labels required.

**Adult hard-RED:**
chest pain/pressure (esp. with sweating, arm/jaw radiation, or breathlessness); severe difficulty breathing / cannot speak full sentences; unconscious or not responding normally; seizure now or just occurred; stroke signs (face droop, arm/leg weakness, slurred speech, sudden confusion); severe bleeding / vomiting blood / black stool; snakebite; ingestion of poison/pesticide/overdose; severe burns; drowning/near-drowning; self-harm attempt or stated intent; sudden severe headache ("worst ever"); severe abdominal pain with rigid abdomen or collapse.

**Adult YELLOW:** fever > 3 days; persistent vomiting/diarrhoea with weakness; blood sugar symptoms in a known diabetic (very thirsty, drowsy, fruity breath → treat as RED if drowsy/confused); new swelling of legs with breathlessness on lying flat; moderate injury; productive cough with fever and fast breathing.

**Maternal (pregnant, any trimester, or ≤ 6 weeks postpartum) hard-RED:**
vaginal bleeding; convulsions/fits; severe headache with blurred vision; severe hypertension (SBP ≥ 160 or DBP ≥ 110 — `TODO(clinical-review)`); reduced/absent fetal movement; fever with pregnancy; leaking fluid or labour pains before 37 weeks; severe abdominal pain; breathlessness at rest; heavy postpartum bleeding.

**Child 1 month – 5 years hard-RED (ETAT/IMNCI-style general danger signs + ABCD):**
unable to drink/breastfeed; vomits everything; convulsions (now or this illness); lethargic/unconscious; severe respiratory distress (chest indrawing, grunting, stridor when calm); central cyanosis; SpO2 < 90 (`TODO(clinical-review)`, WHO ETAT value); signs of shock (cold hands, weak fast pulse, capillary refill > 3 s if worker trained); severe dehydration signs (sunken eyes, skin pinch very slow, drinking poorly); severe malnutrition visible wasting with oedema.
**Fast breathing (YELLOW → RED with any danger sign):** ≥ 60/min (< 2 months), ≥ 50 (2–11 months), ≥ 40 (1–5 years) (`TODO(clinical-review)`).

**Neonate (≤ 28 days) hard-RED** (India DHR neonatal emergency signs): apnea or gasping; severe respiratory distress (severe retractions, grunting, RR > 70); central cyanosis or SpO2 < 91; shock signs (cold, mottled/grey); convulsions; lethargy/unresponsive; temperature < 35.5 °C or ≥ 38 °C (`TODO(clinical-review)`); not feeding; bulging fontanelle; umbilical redness spreading.

## 5. Speech layer (Stage B)

- ASR: AI4Bharat **IndicWhisper** checkpoints, language-specific `hi` / `te` (selected by the worker's audio-language choice; `unknown` → run both and keep the higher-confidence result). **Do not use stock Whisper.**
- Reported benchmark WER (Vistaar): Hindi ≈ 13.6%, Telugu ≈ 28.8% on benchmark audio; village speech is likely worse → **never the sole trigger**, always label transcript as machine-generated, always let the doctor play audio.
- Phrase matching: `apps/ml/phrase_lexicon/{hi,te}.json` maps phrases (Devanagari/Telugu script, plus common transliterations) → danger-sign ids with `level_hint`. Use fuzzy matching (token set + edit distance ≤ 1 for ≥ 4-letter tokens) to tolerate ASR errors.
- Starter lexicon (**native-speaker review required**):

| Meaning | Hindi | Telugu |
|---|---|---|
| chest pain | सीने में दर्द | ఛాతిలో నొప్పి |
| cannot breathe | सांस नहीं आ रही | ఊపిరి ఆడటం లేదు |
| unconscious | बेहोश | స్పృహ తప్పింది |
| fits/seizure | दौरा / मिर्गी | మూర్ఛ |
| bleeding | खून बह रहा | రక్తస్రావం |
| snakebite | सांप ने काटा | పాము కరిచింది |
| poison | ज़हर | విషం |

- Output: `phrase_hits[] = {danger_sign_id, phrase, start_s?, confidence}`. A hit **upgrades** to its `level_hint`; it never downgrades.
- ASR failure/empty/low confidence → `asr_status=failed` or low-confidence flag; add a **uncertainty note** for the doctor; do not downgrade.

## 6. ML layer (optional, Stage B, behind `ML_TRIAGE_ENABLED`)

Build only if **MIMIC-IV-ED** access is granted (credentialed PhysioNet; adult US ED data; distribution shift to rural India must be stated).

- Data: public MIMIC-IV-ED benchmark pipeline (≈ 449k visits, open-source code `nliulab/mimic4ed-benchmark`). Features at triage: age, sex, temp, HR, RR, SpO2, SBP, DBP, pain, chief-complaint category (TF-IDF/keywords). Outcome: **critical outcome** (ICU/death/…) and **hospitalization**; ESI as an auxiliary label.
- Models: logistic regression baseline; XGBoost; calibrated probabilities (isotonic/Platt). Deep models are not needed (benchmarks show no gain).
- Explainability: SHAP top-3 factors in plain language.
- Use: `ml_probability ≥ threshold_high_recall` → upgrade one level (never downgrade). Threshold chosen on validation to reach target recall for critical outcomes (report the false-alarm cost).
- **If you only have synthetic labels derived from NEWS2, do NOT train a model** — it would relearn the formula. Disable the ML layer and say so.
- Evaluate: recall on critical, AUROC/AUPRC, calibration curve, confusion matrix, subgroup (age, sex) analysis. Label all numbers "prototype".

## 7. Fusion algorithm (both engines implement exactly this)

```
level = GREEN
reasons = []

# 1. hard rules (always evaluated)
for r in hard_rules_matching(inputs): level = max(level, r.level); reasons += r.explain

# 2. pathway scoring
adult: n = news2(vitals); apply thresholds → level; reasons += breakdown
maternal/child/neonate: run pathway checklist + vitals rules; also adult NEWS2 for pregnant adults; take max

# 3. missing data handling
for each required vital not measured / invalid:
    level = max(level, YELLOW); reasons += "not measured: <field>"
if ≥ 2 critical vitals missing and any symptom present: level = max(level, YELLOW)
if danger_sign == "not sure": add flag; re-ask prompt

# 4. Stage B (server only)
level = max(level, phrase_level, ml_level)

# 5. output
{level, news2_score, breakdown, fired_rule_ids[], reasons[], flags[], engine_version, rules_version, stage}
```

**Invariant (property test):** for any inputs, `level_final ≥ level_of_each_layer`; adding information never lowers level; stage B never returns lower than stage A for the same case.

**Atypical presentations** (config): age ≥ 60, diabetes, or female with "epigastric pain/nausea/fatigue/breathlessness" → treat as chest-pain-equivalent YELLOW flag (RED if any abnormal vital). `TODO(clinical-review)`.

**Re-assessment:** worker can re-enter vitals after 30 min; new `triage_results` row; if worsened, auto transition per state machine.

## 8. Output and explanation

Reason text is generated from i18n keys with variables, e.g. `triage.reason.spo2_low` → "Oxygen level 89% is low" / Hindi / Telugu. Show top reasons first (max 5), then "all factors" expand. Always show the safety banner (`triage.banner.decision_support`).

## 9. Emergency screen (client, offline)

On `RED` (or manual Emergency button):
1. Big red banner: word **EMERGENCY / आपातकाल / అత్యవసరం** + icon + reasons.
2. **Call 108** and **Call 112** buttons (`tel:`), numbers from `policy`/config per district (default 108 ambulance, 112 unified). Call nearest facility button.
3. **Nearest emergency-capable facility** (filter `capabilities ∋ emergency` AND (`open_24x7` OR open now)), ranked by Haversine distance from the worker's location (GPS if permitted; else selected village). Show distance as "≈ X km straight-line". Nearest PHC as second option. If none found in cache: show 108/112 only plus message.
4. Notice: "Your location is shared with: <doctor, 108>" only if the user taps Share; explicit permission.
5. Waiting instructions per pathway (short protocol cards, e.g., "Sit upright", "Do not give food or drink", "Keep warm") from reviewed content files — no AI-generated advice at runtime.
6. Episode → `emergency_transfer`; create `confirm_arrival` task; queue RED sync with top priority.
7. False alarm: worker can cancel with a reason (logged, counted).

Emergency mode is a **communication and routing** feature, not a chatbot and not a medical authority.

## 10. Rules file schema (`packages/shared/triage_rules.v1.json`)

```json
{
  "version": "1.0.0",
  "clinician_review": "pending",
  "news2": { "tables": { "...": "..." }, "use_scale2": false },
  "hard_red_vitals": [ { "id": "spo2_le_91", "field": "spo2", "op": "<=", "value": 91, "level": "RED", "reason_key": "triage.reason.spo2_low" } ],
  "danger_signs": [ { "id": "chest_pain", "pathways": ["adult"], "level": "RED", "label_key": "ds.chest_pain", "icon": "heart-pulse" } ],
  "escalate_with_symptoms": { "single3_temp_low": ["chest_pain","confusion"] },
  "pathways": { "child": { }, "neonate": { }, "maternal": { } },
  "missing_data": { "required_vitals": ["pulse","sbp","spo2","temp_c","resp_rate","consciousness"] }
}
```

## 11. Evaluation protocol

- **Golden scenarios** `data/scenarios/*.json`: ≥ 150 vignettes spanning every category (adult, maternal, child, neonate, rural-specific, atypical, missing data, boundary values for each NEWS2 cut-off). Fields: `id`, `inputs`, `expected_level`, `expected_rules`, `reviewed_by` (null until a clinician signs), `notes`. Agent may draft; mark `reviewed_by: null` and `draft: true`.
- **Boundary tests:** every threshold ±1.
- **Parity:** TS and Python engines produce identical `level`, `news2_score`, `fired_rule_ids` on all scenarios.
- **Metrics:** RED recall (target ≥ 95%), RED precision, over-triage rate, confusion matrix; ASR WER and phrase-detection on ≥ 50 recorded phrases per language; if ML: AUROC/AUPRC/calibration.
- Report all as "prototype / synthetic".
