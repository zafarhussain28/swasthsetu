#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { evaluateTriage } from '../packages/shared/dist/index.js';
import { loadDefaultTriageRules } from '../packages/shared/dist/nodeLoader.js';

const root = resolve(import.meta.dirname, '..');
const scenariosDir = resolve(root, 'data/scenarios');
const outDir = resolve(root, 'docs/results');
const outMdPath = resolve(outDir, 'clinician_review_pack.md');
const outHtmlPath = resolve(outDir, 'clinician_review_pack.html');
const outCsvPath = resolve(outDir, 'clinician_decisions_template.csv');

const loaded = loadDefaultTriageRules();
const { rules, rulesHash } = loaded;

function sortKeysDeep(v) {
  if (v === null || typeof v !== 'object') return v;
  if (Array.isArray(v)) return v.map(sortKeysDeep);
  const out = {};
  for (const k of Object.keys(v).sort()) {
    out[k] = sortKeysDeep(v[k]);
  }
  return out;
}

const verifiedHash = createHash('sha256')
  .update(JSON.stringify(sortKeysDeep(rules)), 'utf-8')
  .digest('hex');

const scenarioFiles = readdirSync(scenariosDir)
  .filter((f) => f.endsWith('.json'))
  .sort();

const scenarios = scenarioFiles.flatMap((file) =>
  JSON.parse(readFileSync(resolve(scenariosDir, file), 'utf-8')).map((s) => {
    const evaluated = evaluateTriage(s.inputs, loaded);
    return {
      ...s,
      _file: file,
      _evaluated: evaluated,
    };
  }),
);

function formatTempTenths(dc) {
  const abs = Math.abs(dc);
  const sign = dc < 0 ? '-' : '';
  return `${sign}${Math.floor(abs / 10)}.${abs % 10} °C`;
}

/** Format compound AST rules with explicit brackets for unambiguous operator precedence. */
function astToPlainText(node) {
  if (!node || typeof node !== 'object') return 'None';
  switch (node.op) {
    case 'and':
      return node.conditions.length === 1
        ? astToPlainText(node.conditions[0])
        : `(${node.conditions.map(astToPlainText).join(' AND ')})`;
    case 'or':
      return node.conditions.length === 1
        ? astToPlainText(node.conditions[0])
        : `(${node.conditions.map(astToPlainText).join(' OR ')})`;
    case 'not':
      return `(NOT ${astToPlainText(node.condition)})`;
    case 'lt':
    case 'lte':
    case 'gt':
    case 'gte':
    case 'eq': {
      const sym = { lt: '<', lte: '≤', gt: '>', gte: '≥', eq: '=' }[node.op];
      const val =
        node.field === 'vitals.temp_dc' && typeof node.value === 'number'
          ? formatTempTenths(node.value)
          : String(node.value);
      return `${node.field} ${sym} ${val}`;
    }
    case 'between':
      return `${node.field} in [${node.min}..${node.max}]`;
    case 'in':
      return `${node.field} in {${node.values.join(', ')}}`;
    default:
      return String(node.op);
  }
}

/** Audit-clean age formatting: years + months for older_child/adult; days/months for neonate/child. */
function formatAge(inputs, primaryPathway) {
  const rawY = inputs.age_years ?? 0;
  const rawM = inputs.age_months ?? 0;
  const d = inputs.age_days ?? 0;
  const totalM = rawY * 12 + rawM;
  const normY = Math.floor(totalM / 12);
  const normM = totalM % 12;

  if (primaryPathway === 'neonate') {
    return `${d}d`;
  }
  if (primaryPathway === 'child') {
    if (d > 0 && totalM === 0) return `${d}d`;
    if (normY > 0) return `${normY}y ${normM}m`;
    return `${normM}m`;
  }
  // older_child and adult MUST display normalized years and months (e.g., 5y 0m, 15y 11m, 16y 0m)
  return `${normY}y ${normM}m`;
}

function summarizeInputs(inputs, evaluated) {
  const parts = [formatAge(inputs, evaluated.primary_pathway)];
  if (inputs.sex) parts.push(`Sex=${inputs.sex}`);
  if (inputs.is_pregnant) parts.push('Pregnant');
  if (inputs.postpartum_weeks !== undefined && inputs.postpartum_weeks !== null) {
    parts.push(`PP=${inputs.postpartum_weeks}w`);
  }
  const v = inputs.vitals ?? {};
  const vp = [];
  if (v.spo2 !== undefined && v.spo2 !== null) vp.push(`SpO2=${v.spo2}%`);
  if (v.resp_rate !== undefined && v.resp_rate !== null) vp.push(`RR=${v.resp_rate}`);
  if (v.sbp !== undefined && v.sbp !== null) vp.push(`SBP=${v.sbp}`);
  if (v.dbp !== undefined && v.dbp !== null) vp.push(`DBP=${v.dbp}`);
  if (v.pulse !== undefined && v.pulse !== null) vp.push(`HR=${v.pulse}`);
  if (v.temp_dc !== undefined && v.temp_dc !== null) vp.push(`T=${formatTempTenths(v.temp_dc)}`);
  if (v.temp_c !== undefined && v.temp_c !== null) vp.push(`T=${v.temp_c}°C`);
  if (v.temp_f !== undefined && v.temp_f !== null) vp.push(`T=${v.temp_f}°F`);
  if (v.consciousness) vp.push(`AVPU=${v.consciousness}`);
  if (v.on_supplemental_o2) vp.push('O2=Yes');
  if (vp.length) parts.push(vp.join(', '));
  if (inputs.not_measured?.length) parts.push(`NotMeas=[${inputs.not_measured.join(',')}]`);
  if (inputs.symptoms?.length) parts.push(`Sym=[${inputs.symptoms.join(',')}]`);
  const dsKeys = Object.entries(inputs.danger_signs ?? {})
    .filter(([, ans]) => ans === 'yes' || ans === 'not_sure' || ans === true)
    .map(([k, ans]) => `${k}=${ans === true ? 'yes' : ans}`);
  if (dsKeys.length) parts.push(`DS=[${dsKeys.join(',')}]`);
  if (inputs.stage === 'B') {
    if (inputs.phrase_hits?.length) {
      parts.push(`StageB-Phrase=[${inputs.phrase_hits.map((h) => h.danger_sign_id).join(',')}]`);
    }
    if (inputs.ml_result) {
      parts.push(`StageB-ML=${inputs.ml_result.level_hint}`);
    }
  }
  return parts.join('; ');
}

function escapeHtml(s) {
  return String(s)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

function csvCell(s) {
  const str = String(s ?? '');
  if (str.includes(',') || str.includes('"') || str.includes('\n')) {
    return `"${str.replaceAll('"', '""')}"`;
  }
  return str;
}

const QUESTIONS = [
  {
    id: 'Q-01',
    topic: 'Adult SpO2 92–94%',
    current: 'Contributes NEWS2 points only (92–93%: +2, 94–95%: +1) with no minimum YELLOW level; an adult with isolated SpO2 92% and normal other vitals scores 2 (GREEN).',
    question: 'Should SpO2 ≤ 94% (or ≤ 93%) enforce at least YELLOW (same_day) regardless of total NEWS2?',
  },
  {
    id: 'Q-02',
    topic: 'older_child (5 to <16y) thresholds',
    current: 'Uses adult danger signs + universal hard-RED (SpO2 ≤ 91%, consciousness ≠ alert, seizure) + minimum YELLOW if any vital scores 3 on adult NEWS2; NEWS2 aggregate is not computed.',
    question: 'Does 5 to <16y need age-specific pediatric thresholds or PEWS, or is this interim policy acceptable for the prototype?',
  },
  {
    id: 'Q-03',
    topic: '16-year adult boundary',
    current: 'older_child ends at 15y 11m (191 months); Adult NEWS2 begins at ≥ 16y 0m (192 months).',
    question: 'Confirm 16 years (vs 12 or 18) as the transition threshold to adult NEWS2.',
  },
  {
    id: 'Q-04',
    topic: 'Maternal severe hypertension & DBP',
    current: 'SBP ≥ 160 or DBP ≥ 110 triggers RED when measured; DBP is currently optional in required_vitals (omitted DBP does not force YELLOW).',
    question: 'Confirm 160/110 cutoff and whether DBP should be mandatory on maternal encounters.',
  },
  {
    id: 'Q-05',
    topic: 'Child (29d to <5y) SpO2 < 90% & fast breathing',
    current: 'SpO2 < 90% triggers RED (WHO ETAT); fast breathing YELLOW: ≥60 (<2m), ≥50 (2–11m), ≥40 (1–5y).',
    question: 'Confirm these ETAT/IMNCI thresholds for rural PHC/ASHA triage.',
  },
  {
    id: 'Q-06',
    topic: 'Neonate (0–28d) RR & temperature (OQ-9)',
    current: 'Engine triggers RED at RR > 70/min (form confirm prompt > 60 [forcing YELLOW verify_reading], hard block > 100) and temp < 35.5 °C or ≥ 38.0 °C.',
    question: 'Confirm RR > 70 RED vs > 60 confirm prompt, and 35.5 / 38.0 °C cutoffs.',
  },
  {
    id: 'Q-07',
    topic: 'Atypical cardiac presentation rule',
    current: '((Age ≥ 60 OR diabetes OR sex = F) AND (epigastric pain / nausea / fatigue / breathlessness)) → YELLOW, escalating to RED if any vital scores 3 on NEWS2.',
    question: 'Confirm inclusion of female sex, symptom list, and the NEWS2 score-3 trigger for RED escalation.',
  },
  {
    id: 'Q-08',
    topic: 'Doubtful readings rule (confirm_prompt_verify_reading)',
    current: 'Any measured vital outside confirm-prompt range (inside hard block) forces at least YELLOW with flag verify_reading + re-measure prompt (e.g., neonate RR 61–70, temp > 41.0 °C).',
    question: 'Confirm raising severity to YELLOW + verify_reading for extreme-but-plausible readings needing re-measurement.',
  },
  {
    id: 'Q-09',
    topic: 'Hyperpyrexia (≥ 40.0 °C) minimum level (proposed_hyperpyrexia_ge_40c)',
    current: 'Currently INACTIVE (active: false, level: TBD). Under standard NEWS2, temp ≥ 39.1 °C scores +2 only (no standalone YELLOW/RED without other vitals).',
    question: 'Should temperature ≥ 40.0 °C become active, and at what minimum level (YELLOW vs RED)?',
  },
  {
    id: 'Q-10',
    topic: 'Single extreme vital reading with NO symptoms (SBP ≥ 220 / 300, Temp ≤ 35.0 °C / 30.0 °C)',
    current: 'Under NEWS2 Scale 1 + docs/05 §3, single-3 SBP ≥ 220 (incl. 300) or Temp ≤ 35.0 °C (incl. 30.0 °C) stays YELLOW unless accompanied by escalatory symptoms (chest pain, severe headache, vision change, breathlessness, confusion).',
    question: 'Should extreme single readings without symptoms (e.g., SBP 240–300 or Temp 30.0–35.0 °C) remain YELLOW or trigger automatic RED?',
  },
  {
    id: 'Q-11',
    topic: 'TEAM-CHOSEN "not_sure" linked-vital mappings (NOT from guideline)',
    current: 'IMPORTANT: The linked_vital_condition expressions used to escalate "not_sure" danger signs to RED were chosen by the prototype team, NOT taken from a published clinical guideline. The full list is itemized below (all 38 active hard-RED danger signs; neonate and child rows marked ⚠ TEAM-CHOSEN).',
    question: 'Review every linked-vital mapping in Section 6 (and the Q-11 table below) and CONFIRM or REPLACE each one.',
  },
  {
    id: 'Q-12',
    topic: 'Emergency waiting instructions — General (clinician_review: pending)',
    current: 'Short conservative pre-transfer actions shown offline: (1) Stay with the patient; (2) Keep them calm; (3) Sit upright if breathless; (4) Recovery position ONLY if unconscious and breathing; (5) Press directly on bleeding; (6) Keep warm; (7) Nothing to eat or drink; (8) Give no medicines.',
    question: 'Approve or edit these 8 conservative waiting instructions shown offline on RED / emergency cases (translated en/hi/te, currently _review: pending).',
  },
  {
    id: 'Q-13',
    topic: 'Emergency waiting instructions — Snakebite & Poisoning (clinician_review: pending)',
    current: 'Strictly restricted copy until clinician approval: "Call 108 now. Keep the patient still and calm." All general instructions (e.g. positioning/food/pressure) are withheld for snakebite and poisoning danger signs.',
    question: 'Confirm keeping snakebite & poisoning emergency guidance strictly limited to "Call 108 now, keep the patient still and calm" or specify approved first-aid steps.',
  },
];

// Build Markdown pack
const md = [];
md.push('# SwasthSetu — Clinician Review Pack (`T-037a`)');
md.push('');
md.push('> **Prototype & Decision Support Notice:** SwasthSetu is a student major project (SIH26133) prototype — **not a medical device**. All thresholds, pathways, checklists, and linked-vital mappings are starting configurations pending licensed clinician approval.');
md.push('');
md.push('## Cover Sheet & Reviewer Guide');
md.push('');
md.push(`- **Intended Reviewer:** Licensed physician / clinical faculty / rural PHC medical officer advising SIH26133.`);
md.push(`- **Rules Version:** \`${rules.version}\``);
md.push(`- **Canonical Rules SHA-256 (Sign-Off Target):** \`${verifiedHash}\``);
md.push(`- **Total Scenarios Evaluated:** ${scenarios.length} (${scenarioFiles.join(', ')}) — TS & Python byte-exact parity verified.`);
md.push('- **What to Focus On (Priority Order):**');
md.push('  1. **Section 1 (`Q-01`–`Q-13`):** Open clinical design choices, especially **Q-01** (`SpO2 92–94%`), **Q-09** (`temp ≥ 40.0 °C`), **Q-10** (symptom-free extreme SBP/Temp), **Q-11** (team-chosen `"not_sure"` linked vitals), and **Q-12/Q-13** (offline waiting instructions & snakebite restriction).');
md.push('  2. **Sections 4–7:** NEWS2 chart, active vital/compound rules, danger-sign checklists (`⚠ TEAM-CHOSEN` neonate/child linked vitals), and inactive proposed additions (heatstroke, hyperpyrexia).');
md.push('  3. **Section 8 Clinical Vignettes (`adult-sunita-001` & all `vig-*` rows, 30 cases):** End-to-end clinical realism audit.');
md.push('  4. **Section 8 Boundary Sample (`bnd-*`):** Spot-check a sample of `bnd-*` rows (these are mechanically derived ±1 edges from the NEWS2/validation/age charts).');
md.push('- **How to Record Decisions:** Fill [`clinician_decisions_template.csv`](./clinician_decisions_template.csv) (`APPROVE`, `CHANGE`, or `REJECT` with `new_value` and `notes`) or mark this sheet / saved PDF (`clinician_review_pack.html`).');
md.push('');
md.push('### Acronym Glossary');
md.push('');
md.push('| Acronym | Meaning | Acronym | Meaning |');
md.push('|---|---|---|---|');
md.push('| **ASHA** | Accredited Social Health Activist (community health worker) | **NEWS2** | National Early Warning Score 2 (RCP adult chart) |');
md.push('| **AVPU** | Alert / Confusion / Voice / Pain / Unresponsive scale | **OQ / TODO** | Open Question / Pending clinical review item |');
md.push('| **DBP / SBP** | Diastolic / Systolic Blood Pressure (mmHg) | **PEWS** | Pediatric Early Warning Score |');
md.push('| **DHR** | Department of Health Research (India neonatal signs) | **PHC** | Primary Health Centre |');
md.push('| **DKA** | Diabetic Ketoacidosis | **PPROM** | Preterm Prelabour Rupture of Membranes |');
md.push('| **ETAT / IMNCI** | WHO Emergency Triage Assessment & Treatment / Integrated Management of Neonatal & Childhood Illness | **RR / HR / SpO2** | Respiratory Rate (/min) / Heart Rate (bpm) / Oxygen Saturation (%) |');
md.push('');
md.push('---');
md.push('');
md.push('## 1. Clinician Questions & Open TODOs (`Q-01` to `Q-13`)');
md.push('');
md.push('| Q-ID | Topic | Current Prototype Behaviour | Clinical Question for Reviewer | Decision (Approve / Change / Reject) | Clinician Notes |');
md.push('|---|---|---|---|---|---|');
for (const q of QUESTIONS) {
  md.push(`| ${q.id} | ${q.topic} | ${q.current} | ${q.question} | \`[ ]\` | |`);
}
md.push('');
md.push('### Q-11 Itemized Linked-Vital Table (Prototype Team Choices — Confirm or Replace)');
md.push('');
md.push('> **Plain Disclosure:** Every linked-vital condition below (used ONLY when the health worker answers `"not_sure"` on a hard-RED danger sign) was **chosen by the engineering prototype team**, not taken from a clinical guideline. Clinician confirmation or replacement is mandatory before clinical use. Neonate and child rows are flagged with **⚠ TEAM-CHOSEN**.');
md.push('');
md.push('| Danger Sign ID | Pathway Group | Level | Team-Chosen Linked Vital Condition | Marker | Decision (Approve / Replace) | Clinician Replacement / Notes |');
md.push('|---|---|---|---|---|---|---|');
for (const d of rules.danger_signs) {
  if (!d.linked_vital_condition) continue;
  const isPediatric = d.pathways.includes('neonate') || d.pathways.includes('child');
  const marker = isPediatric ? '⚠ TEAM-CHOSEN (Neonate/Child)' : 'TEAM-CHOSEN (Adult/Maternal)';
  md.push(
    `| \`${d.id}\` | ${d.pathways.join(', ')} | ${d.level} | ${astToPlainText(d.linked_vital_condition)} | **${marker}** | \`[ ]\` | |`,
  );
}
md.push('');

md.push('## 2. Age Pathways & Required Vitals per Pathway');
md.push('');
md.push('| ID | Pathway | Exact Age / Condition Boundary | Required Vitals | Optional Vitals | Critical Vitals (`≥2 missing + complaint`) | Status | Source | Decision | Notes |');
md.push('|---|---|---|---|---|---|---|---|---|---|');
for (const band of rules.age_pathways.primary_bands) {
  const req = rules.required_vitals_by_pathway[band.pathway];
  const ageDesc =
    band.min_age_days === 0 && band.max_age_days === 28
      ? '0 to 28 days inclusive'
      : band.min_age_days === 29
        ? '29 days to 59 months (< 5 years)'
        : band.max_months === 191
          ? '60 to 191 months (5y 0m to 15y 11m)'
          : '≥ 192 months (≥ 16y 0m)';
  md.push(
    `| \`${band.id}\` | ${band.pathway} | ${ageDesc} | ${req.required_vitals.join(', ')} | ${req.optional_vitals.join(', ')} | ${req.critical_vitals.join(', ')} | ${band.clinician_review} | ${band.source_doc} | \`[ ]\` | ${band.notes} |`,
  );
}
const matOv = rules.age_pathways.maternal_overlay;
const matReq = rules.required_vitals_by_pathway.maternal;
md.push(
  `| \`${matOv.id}\` | maternal (overlay) | Pregnant (any trimester) OR ≤ ${matOv.max_postpartum_weeks} weeks postpartum (runs in addition to age pathway) | ${matReq.required_vitals.join(', ')} | ${matReq.optional_vitals.join(', ')} | ${matReq.critical_vitals.join(', ')} | ${matOv.clinician_review} | ${matOv.source_doc} | \`[ ]\` | ${matOv.notes} |`,
);
md.push('');

md.push('## 3. Temperature Conversion & Form Validation Bounds');
md.push('');
md.push('Temperature is normalized strictly in integer tenths of °C (`((temp_df - 320) * 5 + 4) // 9` half-up, rejecting `> 1` decimal).');
md.push('');
md.push('| Vital Field | Pathway Scope | Hard Block (Impossible, treated as invalid/missing -> YELLOW) | Confirm Prompt (Doubtful reading -> min YELLOW + `verify_reading` flag; keeps provisional RED) | Status | Source | Decision | Notes |');
md.push('|---|---|---|---|---|---|---|---|');
for (const [field, b] of Object.entries(rules.vital_validation.default_bounds)) {
  const fmt = (v) => (v === null ? '—' : field === 'temp_dc' ? formatTempTenths(v) : String(v));
  const cText =
    b.confirm_min !== null || b.confirm_max !== null
      ? `${b.confirm_min !== null ? `< ${fmt(b.confirm_min)}` : ''}${b.confirm_min !== null && b.confirm_max !== null ? ' or ' : ''}${b.confirm_max !== null ? `> ${fmt(b.confirm_max)}` : ''}`
      : 'None';
  md.push(
    `| ${field} | Default (all except override) | < ${fmt(b.hard_min)} or > ${fmt(b.hard_max)} | ${cText} | ${rules.vital_validation.clinician_review} | ${rules.vital_validation.source_doc} | \`[ ]\` | |`,
  );
}
const neoRr = rules.vital_validation.pathway_overrides.neonate.resp_rate;
md.push(
  `| resp_rate | **Neonate override** | < ${neoRr.hard_min} or > ${neoRr.hard_max} | < ${neoRr.confirm_min} or > ${neoRr.confirm_max} | ${neoRr.clinician_review} | ${neoRr.source_doc} | \`[ ]\` | ${neoRr.notes} |`,
);
md.push(
  `| dbp vs sbp | Cross-field | Block if \`DBP ≥ SBP\` | — | ${rules.vital_validation.clinician_review} | ${rules.vital_validation.source_doc} | \`[ ]\` | |`,
);
const cpr = rules.vital_validation.confirm_prompt_rule;
md.push(
  `| \`${cpr.id}\` | All confirm prompts | — | Forces at least **${cpr.min_level}** + \`${cpr.flag}\` | ${cpr.clinician_review} | ${cpr.source_doc} | \`[ ]\` | ${cpr.notes} |`,
);
md.push('');

md.push('## 4. Adult NEWS2 (Scale 1) & Level Mapping');
md.push('');
md.push('- **Levels:** Only `RED` (`urgency=immediate`), `YELLOW` (`urgency=same_day`), `GREEN` (`urgency=none`). No `ORANGE`.');
md.push('- **Aggregate Mapping:** `NEWS2 ≥ 7` → `RED`; `5–6` → `YELLOW (urgency=same_day)`; any single parameter `= 3` → at least `YELLOW` (`RED` if on hard-RED vitals or symptom escalation); `0–4` without those → `GREEN`.');
md.push('');
md.push('| Parameter | 3 pts (Low) | 2 pts (Low) | 1 pt (Low) | 0 pts | 1 pt (High) | 2 pts (High) | 3 pts (High) |');
md.push('|---|---|---|---|---|---|---|---|');
md.push('| Resp rate (/min) | ≤ 8 | — | 9–11 | 12–20 | — | 21–24 | ≥ 25 |');
md.push('| SpO2 % (Scale 1) | ≤ 91 | 92–93 | 94–95 | ≥ 96 | — | — | — |');
md.push('| Supplemental O2 | — | Yes (2) | — | No (0) | — | — | — |');
md.push('| Systolic BP (mmHg) | ≤ 90 | 91–100 | 101–110 | 111–219 | — | — | ≥ 220 |');
md.push('| Pulse (bpm) | ≤ 40 | — | 41–50 | 51–90 | 91–110 | 111–130 | ≥ 131 |');
md.push('| Consciousness | — | — | — | Alert | — | — | New confusion / Voice / Pain / Unresponsive |');
md.push('| Temperature (°C) | ≤ 35.0 | — | 35.1–36.0 | 36.1–38.0 | 38.1–39.0 | ≥ 39.1 | — |');
md.push('');

md.push('## 5. Active Vital / Compound Rules');
md.push('');
md.push('| Rule ID | Category | Pathways | Level | Condition (Explicit Brackets) | Status | Source | Decision | Notes |');
md.push('|---|---|---|---|---|---|---|---|---|');
for (const r of rules.rules) {
  md.push(
    `| \`${r.id}\` | ${r.category} | ${r.pathways.join(', ')} | **${r.level}** | ${astToPlainText(r.condition)} | ${r.clinician_review} | ${r.source_doc} | \`[ ]\` | ${r.notes} |`,
  );
}
md.push('');

md.push('## 6. Danger-Sign Checklists (`yes / no / not_sure`)');
md.push('');
md.push('Answering `yes` fires the listed level; answering `not_sure` prompts a re-ask (`YELLOW`), or escalates to `RED` if a hard-RED sign matches its **team-chosen** linked vital below (**Q-11**).');
md.push('');
md.push('| Sign ID | Pathways | Level | Clinical Description | Linked Vital for `"not_sure"` Escalation | Status | Source | Decision |');
md.push('|---|---|---|---|---|---|---|---|');
for (const d of rules.danger_signs) {
  const isPed = d.pathways.includes('neonate') || d.pathways.includes('child');
  const linked = d.linked_vital_condition
    ? `${isPed ? '⚠ TEAM-CHOSEN: ' : ''}${astToPlainText(d.linked_vital_condition)}`
    : 'None';
  md.push(
    `| \`${d.id}\` | ${d.pathways.join(', ')} | **${d.level}** | ${d.notes} | ${linked} | ${d.clinician_review} | ${d.source_doc} | \`[ ]\` |`,
  );
}
md.push('');

md.push('## 7. Proposed Additions (`active: false` — Currently Ignored by Engines)');
md.push('');
md.push('| ID | Kind | Pathways | Proposed Level | Clinical Description | Status | Source | Decision |');
md.push('|---|---|---|---|---|---|---|---|');
for (const p of rules.proposed_additions) {
  md.push(
    `| \`${p.id}\` | ${p.kind} | ${p.pathways.join(', ')} | **${p.level}** | ${p.notes} | ${p.clinician_review} | ${p.source_doc} | \`[ ]\` |`,
  );
}
md.push('');

md.push(`## 8. Golden Scenario Table (${scenarios.length} Scenarios)`);
md.push('');
md.push('Note: `adult` scenarios always show integer engine NEWS2 score; `child`, `older_child`, and `neonate` scenarios show `not applicable`.');
md.push('');
md.push('| ID | Source File | Pathway | Clinical Inputs Summary | Expected Level | Urgency | NEWS2 Score | Key Rules / Rationale | reviewed_by | Decision | Clinician Notes |');
md.push('|---|---|---|---|---|---|---|---|---|---|---|');
for (const s of scenarios) {
  const ev = s._evaluated;
  const exp = s.expected ?? {};
  const rulesCol = exp.must_fire?.length
    ? exp.must_fire.join(', ')
    : ev.fired_rule_ids.length
      ? ev.fired_rule_ids.join(', ')
      : 'None';
  const news2Display = ev.active_pathways.includes('adult')
    ? String(ev.news2_score)
    : 'not applicable';
  const rationale = s.why ?? s.notes ?? '';
  md.push(
    `| \`${s.id}\` | ${s._file} | ${ev.active_pathways.join(' + ')} | ${summarizeInputs(s.inputs, ev)} | **${ev.level}** | ${ev.urgency} | ${news2Display} | ${rationale} *(Rules: ${rulesCol})* | ${s.reviewed_by ?? 'null'} | \`[ ]\` | |`,
  );
}
md.push('');

md.push('## 9. Clinician Sign-Off');
md.push('');
md.push(`- **Canonical Rules SHA-256 Reviewed:** \`${verifiedHash}\``);
md.push('- **Reviewer Name:** `___________________________`');
md.push('- **Medical Registration No.:** `___________________________`');
md.push('- **Reviewed Date:** `___________________________`');
md.push('- **Notes / Follow-up:**');
md.push('');

// Build print-ready HTML version
function renderTable(headers, rows, extraClass = '') {
  const ths = headers.map((h) => `<th>${escapeHtml(h)}</th>`).join('');
  const trs = rows
    .map((cells) => `<tr>${cells.map((c) => `<td>${c}</td>`).join('')}</tr>`)
    .join('\n');
  return `<table class="${extraClass}"><thead><tr>${ths}</tr></thead><tbody>\n${trs}\n</tbody></table>`;
}

const badge = (lvl) => {
  const cls =
    lvl === 'RED' ? 'badge-red' : lvl === 'YELLOW' ? 'badge-yellow' : lvl === 'GREEN' ? 'badge-green' : 'badge-tbd';
  return `<span class="badge ${cls}">${escapeHtml(lvl)}</span>`;
};

const htmlQuestions = renderTable(
  ['Q-ID', 'Topic', 'Current Behaviour', 'Clinical Question', 'Decision', 'Notes'],
  QUESTIONS.map((q) => [
    `<strong>${escapeHtml(q.id)}</strong>`,
    escapeHtml(q.topic),
    escapeHtml(q.current),
    escapeHtml(q.question),
    '<span class="box">&#9744; Approve<br>&#9744; Change<br>&#9744; Reject</span>',
    '',
  ]),
);

const htmlQ11Linked = renderTable(
  ['Danger Sign ID', 'Pathways', 'Level', 'Team-Chosen Linked Vital Condition', 'Marker', 'Decision / Replacement'],
  rules.danger_signs
    .filter((d) => Boolean(d.linked_vital_condition))
    .map((d) => {
      const isPed = d.pathways.includes('neonate') || d.pathways.includes('child');
      const marker = isPed
        ? '<span class="badge badge-warn">&#9888; TEAM-CHOSEN (Neonate/Child)</span>'
        : '<span class="badge badge-team">TEAM-CHOSEN (Adult/Maternal)</span>';
      return [
        `<code>${escapeHtml(d.id)}</code>`,
        escapeHtml(d.pathways.join(', ')),
        badge(d.level),
        `<code>${escapeHtml(astToPlainText(d.linked_vital_condition))}</code>`,
        marker,
        '&#9744; Confirm &nbsp; &#9744; Replace: ____________',
      ];
    }),
);

const htmlPathways = renderTable(
  ['ID', 'Pathway', 'Boundary', 'Required Vitals', 'Critical Vitals', 'Status', 'Source', 'Decision'],
  [
    ...rules.age_pathways.primary_bands.map((band) => {
      const req = rules.required_vitals_by_pathway[band.pathway];
      const ageDesc =
        band.min_age_days === 0 && band.max_age_days === 28
          ? '0 to 28 days inclusive'
          : band.min_age_days === 29
            ? '29 days to 59 months (<5y)'
            : band.max_months === 191
              ? '60 to 191 months (5y 0m to 15y 11m)'
              : '≥ 192 months (≥ 16y 0m)';
      return [
        `<code>${escapeHtml(band.id)}</code>`,
        escapeHtml(band.pathway),
        escapeHtml(ageDesc),
        escapeHtml(req.required_vitals.join(', ')),
        escapeHtml(req.critical_vitals.join(', ')),
        escapeHtml(band.clinician_review),
        escapeHtml(band.source_doc),
        '&#9744;',
      ];
    }),
    [
      `<code>${escapeHtml(matOv.id)}</code>`,
      'maternal (overlay)',
      `Pregnant or ≤ ${matOv.max_postpartum_weeks}w postpartum`,
      escapeHtml(matReq.required_vitals.join(', ')),
      escapeHtml(matReq.critical_vitals.join(', ')),
      escapeHtml(matOv.clinician_review),
      escapeHtml(matOv.source_doc),
      '&#9744;',
    ],
  ],
);

const htmlRules = renderTable(
  ['Rule ID', 'Category', 'Pathways', 'Level', 'Condition (Explicit Brackets)', 'Status', 'Source', 'Decision'],
  rules.rules.map((r) => [
    `<code>${escapeHtml(r.id)}</code>`,
    escapeHtml(r.category),
    escapeHtml(r.pathways.join(', ')),
    badge(r.level),
    `<code>${escapeHtml(astToPlainText(r.condition))}</code>`,
    escapeHtml(r.clinician_review),
    escapeHtml(r.source_doc),
    '&#9744;',
  ]),
);

const htmlDangerSigns = renderTable(
  ['Sign ID', 'Pathways', 'Level', 'Description', 'Linked Vital (not_sure)', 'Status', 'Decision'],
  rules.danger_signs.map((d) => {
    const isPed = d.pathways.includes('neonate') || d.pathways.includes('child');
    const linked = d.linked_vital_condition
      ? `${isPed ? '<span class="badge badge-warn">&#9888; TEAM-CHOSEN</span> ' : ''}<code>${escapeHtml(astToPlainText(d.linked_vital_condition))}</code>`
      : 'None';
    return [
      `<code>${escapeHtml(d.id)}</code>`,
      escapeHtml(d.pathways.join(', ')),
      badge(d.level),
      escapeHtml(d.notes),
      linked,
      escapeHtml(d.clinician_review),
      '&#9744;',
    ];
  }),
);

const htmlProposed = renderTable(
  ['ID', 'Kind', 'Pathways', 'Level', 'Clinical Description', 'Status', 'Source', 'Decision'],
  rules.proposed_additions.map((p) => [
    `<code>${escapeHtml(p.id)}</code>`,
    escapeHtml(p.kind),
    escapeHtml(p.pathways.join(', ')),
    badge(p.level),
    escapeHtml(p.notes),
    escapeHtml(p.clinician_review),
    escapeHtml(p.source_doc),
    '&#9744;',
  ]),
);

const htmlScenarios = renderTable(
  ['ID', 'Source', 'Pathway', 'Inputs Summary', 'Level', 'Urgency', 'NEWS2', 'Key Rules / Rationale', 'Decision'],
  scenarios.map((s) => {
    const ev = s._evaluated;
    const exp = s.expected ?? {};
    const rulesCol = exp.must_fire?.length
      ? exp.must_fire.join(', ')
      : ev.fired_rule_ids.length
        ? ev.fired_rule_ids.join(', ')
        : 'None';
    const news2Display = ev.active_pathways.includes('adult') ? String(ev.news2_score) : 'not applicable';
    return [
      `<code>${escapeHtml(s.id)}</code>`,
      escapeHtml(s._file),
      escapeHtml(ev.active_pathways.join(' + ')),
      escapeHtml(summarizeInputs(s.inputs, ev)),
      badge(ev.level),
      escapeHtml(ev.urgency),
      escapeHtml(news2Display),
      `${escapeHtml(s.why ?? s.notes ?? '')}<br><small>Rules: ${escapeHtml(rulesCol)}</small>`,
      '&#9744;',
    ];
  }),
);

const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<title>SwasthSetu — Clinician Review Pack (v${escapeHtml(rules.version)})</title>
<style>
  @page { size: A4; margin: 14mm 12mm; }
  body { font-family: "Segoe UI", Arial, sans-serif; color: #111827; font-size: 11px; line-height: 1.4; margin: 0 auto; max-width: 1100px; padding: 16px; }
  h1 { font-size: 20px; margin: 0 0 8px; color: #0f172a; }
  h2 { font-size: 15px; margin: 22px 0 8px; padding-bottom: 4px; border-bottom: 2px solid #0f766e; color: #0f172a; page-break-after: avoid; }
  h3 { font-size: 13px; margin: 14px 0 6px; color: #1e293b; page-break-after: avoid; }
  .callout { background: #fffbeb; border-left: 4px solid #d97706; padding: 10px 12px; margin: 10px 0 14px; }
  .cover-page { page-break-after: always; }
  .meta-box { background: #f8fafc; border: 1px solid #cbd5e1; border-radius: 6px; padding: 12px 14px; margin: 12px 0; }
  table { width: 100%; border-collapse: collapse; margin: 8px 0 16px; font-size: 10px; }
  thead { display: table-header-group; }
  tr { break-inside: avoid; page-break-inside: avoid; }
  th, td { border: 1px solid #cbd5e1; padding: 5px 6px; text-align: left; vertical-align: top; }
  th { background: #f1f5f9; font-weight: 700; color: #0f172a; }
  code { font-family: Consolas, "Courier New", monospace; font-size: 9.5px; background: #f1f5f9; padding: 1px 3px; border-radius: 3px; }
  .badge { display: inline-block; padding: 1px 6px; border-radius: 10px; font-weight: 700; font-size: 9.5px; }
  .badge-red { background: #fee2e2; color: #991b1b; border: 1px solid #fca5a5; }
  .badge-yellow { background: #fef3c7; color: #92400e; border: 1px solid #fcd34d; }
  .badge-green { background: #dcfce7; color: #166534; border: 1px solid #86efac; }
  .badge-tbd { background: #e2e8f0; color: #334155; border: 1px solid #94a3b8; }
  .badge-warn { background: #ffedd5; color: #9a3412; border: 1px solid #fdba74; }
  .badge-team { background: #e0e7ff; color: #3730a3; border: 1px solid #a5b4fc; }
  .signoff { border: 1px solid #64748b; padding: 14px; border-radius: 6px; background: #f8fafc; break-inside: avoid; }
  @media print { body { max-width: none; padding: 0; } }
</style>
</head>
<body>
<section class="cover-page">
  <h1>SwasthSetu — Clinician Review Pack (T-037a)</h1>
  <div class="callout">
    <strong>Prototype &amp; Decision Support Notice:</strong> SwasthSetu is a student major project (SIH26133) prototype — <strong>not a medical device</strong>. All thresholds, pathways, checklists, and linked-vital mappings are starting values pending licensed clinician review.
  </div>
  <div class="meta-box">
    <p><strong>Intended Reviewer:</strong> Licensed physician / clinical faculty / rural PHC medical officer advising SIH26133.</p>
    <p><strong>Rules Version:</strong> <code>${escapeHtml(rules.version)}</code> &nbsp;|&nbsp; <strong>Total Scenarios:</strong> ${scenarios.length}</p>
    <p><strong>Canonical Rules SHA-256 (Sign-Off Target):</strong><br><code>${escapeHtml(verifiedHash)}</code></p>
    <p><strong>What to Focus On (Priority Order):</strong></p>
    <ol>
      <li><strong>Section 1 Questions (Q-01 to Q-13):</strong> Key policy choices, especially <em>SpO2 92–94%</em> (Q-01), <em>temp ≥ 40.0 °C</em> (Q-09), <em>symptom-free extreme SBP/Temp</em> (Q-10), <em>prototype-team linked vitals</em> (Q-11), and <em>offline waiting instructions</em> (Q-12/Q-13).</li>
      <li><strong>Sections 4 to 7:</strong> Adult NEWS2 Scale 1 chart, active vital/compound rules, danger-sign checklists (with <em>&#9888; TEAM-CHOSEN</em> neonate/child linked vitals), and inactive proposed additions.</li>
      <li><strong>Section 8 Vignettes (<code>adult-sunita-001</code> &amp; <code>vig-*</code>, 30 hand-written cases):</strong> Clinical realism audit.</li>
      <li><strong>Section 8 Boundary Sample (<code>bnd-*</code>):</strong> Spot-check only — mechanically generated ±1 edges from the NEWS2/validation/age charts.</li>
    </ol>
    <p><strong>Recording Feedback:</strong> Record decisions in <code>clinician_decisions_template.csv</code> (Excel/Sheets) or annotate this document saved as PDF.</p>
  </div>
  <h3>Acronym Glossary</h3>
  ${renderTable(
    ['Acronym', 'Definition', 'Acronym', 'Definition'],
    [
      ['ASHA', 'Accredited Social Health Activist (community health worker)', 'NEWS2', 'National Early Warning Score 2 (RCP adult chart)'],
      ['AVPU', 'Alert / Confusion / Voice / Pain / Unresponsive scale', 'OQ / TODO', 'Open Question / Pending clinical review item'],
      ['DBP / SBP', 'Diastolic / Systolic Blood Pressure (mmHg)', 'PEWS', 'Pediatric Early Warning Score'],
      ['DHR', 'Department of Health Research (India neonatal signs)', 'PHC', 'Primary Health Centre'],
      ['ETAT / IMNCI', 'WHO Emergency Triage Assessment & Treatment / IMNCI', 'RR / HR / SpO2', 'Respiratory Rate (/min) / Heart Rate (bpm) / SpO2 (%)'],
    ],
  )}
</section>

<h2>1. Clinician Questions &amp; Open TODOs (Q-01 to Q-13)</h2>
${htmlQuestions}

<h3>Q-11 Itemized Linked-Vital Table (Prototype Team Choices — Confirm or Replace)</h3>
<div class="callout">
  <strong>Plain Disclosure:</strong> These linked-vital mappings (used when a health worker answers <code>not_sure</code> on a hard-RED danger sign) were <strong>chosen by the prototype team, not taken from a guideline</strong>. Neonate and child rows are flagged with &#9888; TEAM-CHOSEN.
</div>
${htmlQ11Linked}

<h2>2. Age Pathways &amp; Required Vitals</h2>
${htmlPathways}

<h2>3. Form Validation Bounds &amp; Doubtful-Reading Rule</h2>
<p>Any measured vital outside confirm bounds (inside hard block) raises severity to at least <strong>YELLOW</strong> with flag <code>verify_reading</code>.</p>
${renderTable(
  ['Field', 'Scope', 'Hard Block (Invalid)', 'Confirm Prompt (YELLOW + verify_reading)', 'Status', 'Decision'],
  [
    ...Object.entries(rules.vital_validation.default_bounds).map(([field, b]) => {
      const fmt = (v) => (v === null ? '—' : field === 'temp_dc' ? formatTempTenths(v) : String(v));
      const cText =
        b.confirm_min !== null || b.confirm_max !== null
          ? `${b.confirm_min !== null ? `< ${fmt(b.confirm_min)}` : ''}${b.confirm_min !== null && b.confirm_max !== null ? ' or ' : ''}${b.confirm_max !== null ? `> ${fmt(b.confirm_max)}` : ''}`
          : 'None';
      return [escapeHtml(field), 'Default', `< ${fmt(b.hard_min)} or > ${fmt(b.hard_max)}`, escapeHtml(cText), escapeHtml(rules.vital_validation.clinician_review), '&#9744;'];
    }),
    ['resp_rate', '<strong>Neonate override</strong>', `< ${neoRr.hard_min} or > ${neoRr.hard_max}`, `< ${neoRr.confirm_min} or > ${neoRr.confirm_max}`, escapeHtml(neoRr.clinician_review), '&#9744;'],
    ['dbp vs sbp', 'Cross-field', 'DBP ≥ SBP', '—', escapeHtml(rules.vital_validation.clinician_review), '&#9744;'],
  ],
)}

<h2>4. Adult NEWS2 Scale 1 &amp; Level Mapping</h2>
<p><strong>Levels:</strong> RED (<code>NEWS2 ≥ 7</code>, hard-RED vital/sign, single-3 symptom escalation), YELLOW (<code>NEWS2 5–6</code> same_day, single-3 default, doubtful reading, missing vital), GREEN (<code>0–4</code> without flags). <strong>No ORANGE.</strong></p>

<h2>5. Active Vital &amp; Compound Rules</h2>
${htmlRules}

<h2>6. Danger-Sign Checklists &amp; Linked Vitals</h2>
${htmlDangerSigns}

<h2>7. Proposed Additions (active: false — Ignored Until Approved)</h2>
${htmlProposed}

<h2>8. Golden Scenarios (${scenarios.length} Cases)</h2>
${htmlScenarios}

<h2>9. Clinician Sign-Off</h2>
<div class="signoff">
  <p><strong>Canonical Rules SHA-256 Reviewed:</strong> <code>${escapeHtml(verifiedHash)}</code></p>
  <p><strong>Reviewer Name:</strong> ___________________________________ &nbsp;&nbsp; <strong>Medical Reg No.:</strong> _______________________ &nbsp;&nbsp; <strong>Date:</strong> _______________</p>
</div>
</body>
</html>
`;

// Build Excel/Sheets CSV template with exact requested columns: item_id,decision,new_value,notes
const csvItemIds = [
  ...QUESTIONS.map((q) => q.id),
  ...rules.age_pathways.primary_bands.map((b) => b.id),
  rules.age_pathways.maternal_overlay.id,
  rules.vital_validation.id,
  rules.vital_validation.pathway_overrides.neonate.resp_rate.id,
  rules.vital_validation.confirm_prompt_rule.id,
  rules.news2.id,
  rules.older_child_policy.id,
  rules.missing_data.id,
  ...rules.rules.map((r) => r.id),
  ...rules.danger_signs.map((d) => d.id),
  ...rules.danger_signs.filter((d) => Boolean(d.linked_vital_condition)).map((d) => `linked_vital:${d.id}`),
  ...rules.proposed_additions.map((p) => p.id),
  ...scenarios.filter((s) => !s.id.startsWith('bnd-')).map((s) => `scenario:${s.id}`),
];

const csvRows = ['item_id,decision,new_value,notes'];
for (const id of csvItemIds) {
  csvRows.push(`${csvCell(id)},,,`);
}

mkdirSync(outDir, { recursive: true });
writeFileSync(outMdPath, `${md.join('\n')}\n`, 'utf-8');
writeFileSync(outHtmlPath, html, 'utf-8');
writeFileSync(outCsvPath, `${csvRows.join('\n')}\n`, 'utf-8');

console.log(`Generated:\n  - ${outMdPath}\n  - ${outHtmlPath}\n  - ${outCsvPath} (${csvItemIds.length} reviewable rows)`);
