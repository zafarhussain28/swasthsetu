#!/usr/bin/env node
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const rulesPath = resolve(root, 'packages/shared/triage_rules.v1.json');
const scenariosDir = resolve(root, 'data/scenarios');
const outDir = resolve(root, 'docs/results');
const outPath = resolve(outDir, 'clinician_review_pack.md');

const rules = JSON.parse(readFileSync(rulesPath, 'utf-8'));

function computeHash() {
  function sortKeys(v) {
    if (v === null || typeof v !== 'object') return v;
    if (Array.isArray(v)) return v.map(sortKeys);
    const out = {};
    for (const k of Object.keys(v).sort()) {
      out[k] = sortKeys(v[k]);
    }
    return out;
  }
  return sortKeys(rules);
}

import { createHash } from 'node:crypto';
const rulesHash = createHash('sha256')
  .update(JSON.stringify(computeHash()), 'utf-8')
  .digest('hex');

const scenarioFiles = readdirSync(scenariosDir)
  .filter((f) => f.endsWith('.json'))
  .sort();
const scenarios = scenarioFiles.flatMap((file) =>
  JSON.parse(readFileSync(resolve(scenariosDir, file), 'utf-8')).map((s) => ({
    ...s,
    _file: file,
  })),
);

function formatTempTenths(dc) {
  const abs = Math.abs(dc);
  const sign = dc < 0 ? '-' : '';
  return `${sign}${Math.floor(abs / 10)}.${abs % 10} °C`;
}

function astToPlainText(node) {
  if (!node || typeof node !== 'object') return 'None';
  switch (node.op) {
    case 'and':
      return node.conditions.map(astToPlainText).join(' AND ');
    case 'or':
      return `(${node.conditions.map(astToPlainText).join(' OR ')})`;
    case 'not':
      return `NOT (${astToPlainText(node.condition)})`;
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
      return `${node.field} in [${node.min} .. ${node.max}]`;
    case 'in':
      return `${node.field} in {${node.values.join(', ')}}`;
    default:
      return String(node.op);
  }
}

function summarizeInputs(inputs) {
  const parts = [];
  if (inputs.age_days !== undefined && inputs.age_days !== null) parts.push(`${inputs.age_days}d`);
  else if (inputs.age_months !== undefined && inputs.age_months !== null) parts.push(`${inputs.age_months}m`);
  else if (inputs.age_years !== undefined && inputs.age_years !== null) parts.push(`${inputs.age_years}y`);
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

const lines = [];
lines.push('# SwasthSetu — Clinician Review Pack (`T-037a`)');
lines.push('');
lines.push('> **Prototype & Decision Support Notice:** SwasthSetu is a student prototype (SIH26133) — **not a medical device**. All numeric thresholds, pathways, and checklists below are starting values pending licensed clinician review. Nothing is altered in application code.');
lines.push('');
lines.push(`- **Rules Version:** \`${rules.version}\``);
lines.push(`- **Canonical Rules SHA-256:** \`${rulesHash}\``);
lines.push(`- **Scenarios Included:** ${scenarios.length} (${scenarioFiles.join(', ')})`);
lines.push('- **Review Options per Row:** `APPROVE` | `CHANGE: <new value>` | `REJECT: <reason>`');
lines.push('');

lines.push('## 1. Clinician Questions & Open TODOs');
lines.push('');
lines.push('| Q-ID | Topic | Current Prototype Behaviour | Clinical Question for Reviewer | Decision (Approve / Change / Reject) | Clinician Notes |');
lines.push('|---|---|---|---|---|---|');
lines.push('| Q-01 | Adult `SpO2 92–94%` | Contributes NEWS2 points only (`92–93%`: `+2`, `94–95%`: `+1`) with **no minimum YELLOW level**; an adult with isolated `SpO2 92%` and normal other vitals scores `2` (`GREEN`). | Should `SpO2 ≤ 94%` (or `≤ 93%`) enforce at least `YELLOW` (`same_day`) regardless of total NEWS2? | `[ ]` | |');
lines.push('| Q-02 | `older_child` (`5 to <16y`) thresholds | Evaluates adult danger signs + universal hard-RED (`SpO2 ≤ 91%`, `consciousness ≠ alert`, `seizure`) + minimum `YELLOW` if any vital scores `3` on adult NEWS2; NEWS2 aggregate is **not** computed. | Does `5 to <16y` need age-specific pediatric thresholds or PEWS, or is this interim policy acceptable for the prototype? | `[ ]` | |');
lines.push('| Q-03 | `16`-year adult boundary | `older_child` ends at `15y 11m` (`191` months); Adult NEWS2 starts at `>= 16 years` (`192` months). | Confirm `16` years (vs `12` or `18`) as the adult NEWS2 cutoff. | `[ ]` | |');
lines.push('| Q-04 | Maternal severe hypertension & DBP | `SBP ≥ 160` or `DBP ≥ 110` triggers `RED` when measured; `DBP` is currently optional in `required_vitals` (so omitted DBP does not force `YELLOW`). | Confirm `160/110` cutoff and whether `DBP` should be mandatory on maternal encounters. | `[ ]` | |');
lines.push('| Q-05 | Child (`29d to <5y`) `SpO2 < 90%` & fast breathing | `SpO2 < 90%` triggers `RED` (WHO ETAT); fast breathing `YELLOW`: `≥60` (`<2m`), `≥50` (`2–11m`), `≥40` (`1–5y`). | Confirm these ETAT/IMNCI thresholds for rural PHC/ASHA workflow. | `[ ]` | |');
lines.push('| Q-06 | Neonate (`0–28d`) RR & temperature (`OQ-9`) | Engine triggers `RED` at `RR > 70/min` (confirm prompt `> 60`, impossible hard-block `> 100`) and `temp < 35.5 °C` or `≥ 38.0 °C`. | Confirm `RR > 70` RED vs `> 60` confirm prompt, and `35.5 / 38.0 °C` cutoffs. | `[ ]` | |');
lines.push('| Q-07 | Atypical cardiac presentation rule | `(Age ≥ 60 OR diabetes OR sex == F)` AND `(epigastric pain / nausea / fatigue / breathlessness)` → `YELLOW`, escalating to `RED` if any vital scores `3` on NEWS2. | Confirm inclusion of female sex and symptom list, and the NEWS2 score-3 trigger for RED escalation. | `[ ]` | |');
lines.push('| Q-08 | Proposed Additions (`active: false`) | Currently **inactive** (`maternal fever + foul discharge`, `neonate day-1/palms jaundice`, `standalone neonate chest indrawing`). | Approve activating any of these 3 items or keep rejected/deferred? | `[ ]` | |');
lines.push('');

lines.push('## 2. Age Pathways & Required Vitals per Pathway');
lines.push('');
lines.push('| ID | Pathway | Exact Age / Condition Boundary | Required Vitals | Optional Vitals | Critical Vitals (`≥2 missing + complaint`) | Status | Source | Decision | Notes |');
lines.push('|---|---|---|---|---|---|---|---|---|---|');
for (const band of rules.age_pathways.primary_bands) {
  const req = rules.required_vitals_by_pathway[band.pathway];
  const ageDesc =
    band.min_age_days === 0 && band.max_age_days === 28
      ? '0 to 28 days inclusive'
      : band.min_age_days === 29
        ? '29 days to 59 months (< 5 years)'
        : band.max_months === 191
          ? '60 to 191 months (5 to < 16 years)'
          : '≥ 192 months (≥ 16 years)';
  lines.push(
    `| \`${band.id}\` | ${band.pathway} | ${ageDesc} | ${req.required_vitals.join(', ')} | ${req.optional_vitals.join(', ')} | ${req.critical_vitals.join(', ')} | ${band.clinician_review} | ${band.source_doc} | \`[ ]\` | ${band.notes} |`,
  );
}
const matOv = rules.age_pathways.maternal_overlay;
const matReq = rules.required_vitals_by_pathway.maternal;
lines.push(
  `| \`${matOv.id}\` | maternal (overlay) | Pregnant (any trimester) OR ≤ ${matOv.max_postpartum_weeks} weeks postpartum (runs in addition to age pathway) | ${matReq.required_vitals.join(', ')} | ${matReq.optional_vitals.join(', ')} | ${matReq.critical_vitals.join(', ')} | ${matOv.clinician_review} | ${matOv.source_doc} | \`[ ]\` | ${matOv.notes} |`,
);
lines.push('');

lines.push('## 3. Temperature Conversion & Form Validation Bounds');
lines.push('');
lines.push('Temperature is normalized strictly in integer tenths of °C (`((temp_df - 320) * 5 + 4) // 9` half-up, rejecting `> 1` decimal).');
lines.push('');
lines.push('| Vital Field | Pathway Scope | Hard Block (Impossible, treated as invalid/missing) | Confirm Prompt ("Re-measure"; keeps provisional RED visible) | Status | Source | Decision | Notes |');
lines.push('|---|---|---|---|---|---|---|---|');
for (const [field, b] of Object.entries(rules.vital_validation.default_bounds)) {
  const fmt = (v) => (v === null ? '—' : field === 'temp_dc' ? formatTempTenths(v) : String(v));
  lines.push(
    `| ${field} | Default (all except override) | < ${fmt(b.hard_min)} or > ${fmt(b.hard_max)} | ${b.confirm_min !== null ? `< ${fmt(b.confirm_min)}` : ''}${b.confirm_min !== null && b.confirm_max !== null ? ' or ' : ''}${b.confirm_max !== null ? `> ${fmt(b.confirm_max)}` : b.confirm_min === null ? 'None' : ''} | ${rules.vital_validation.clinician_review} | ${rules.vital_validation.source_doc} | \`[ ]\` | |`,
  );
}
const neoRr = rules.vital_validation.pathway_overrides.neonate.resp_rate;
lines.push(
  `| resp_rate | **Neonate override** | < ${neoRr.hard_min} or > ${neoRr.hard_max} | < ${neoRr.confirm_min} or > ${neoRr.confirm_max} | ${neoRr.clinician_review} | ${neoRr.source_doc} | \`[ ]\` | ${neoRr.notes} |`,
);
lines.push(
  `| dbp vs sbp | Cross-field | Block if \`DBP ≥ SBP\` | — | ${rules.vital_validation.clinician_review} | ${rules.vital_validation.source_doc} | \`[ ]\` | |`,
);
lines.push('');

lines.push('## 4. Adult NEWS2 (Scale 1) & Level Mapping');
lines.push('');
lines.push('- **Levels:** Only `RED` (`urgency=immediate`), `YELLOW` (`urgency=same_day`), `GREEN` (`urgency=none`). No `ORANGE`.');
lines.push('- **Aggregate Mapping:** `NEWS2 ≥ 7` → `RED`; `5–6` → `YELLOW (urgency=same_day)`; any single parameter `= 3` → at least `YELLOW` (`RED` if on hard-RED vitals or symptom escalation); `0–4` without those → `GREEN`.');
lines.push('');
lines.push('| Parameter | 3 pts (Low) | 2 pts (Low) | 1 pt (Low) | 0 pts | 1 pt (High) | 2 pts (High) | 3 pts (High) |');
lines.push('|---|---|---|---|---|---|---|---|');
lines.push('| Resp rate (/min) | ≤ 8 | — | 9–11 | 12–20 | — | 21–24 | ≥ 25 |');
lines.push('| SpO2 % (Scale 1) | ≤ 91 | 92–93 | 94–95 | ≥ 96 | — | — | — |');
lines.push('| Supplemental O2 | — | Yes (2) | — | No (0) | — | — | — |');
lines.push('| Systolic BP (mmHg) | ≤ 90 | 91–100 | 101–110 | 111–219 | — | — | ≥ 220 |');
lines.push('| Pulse (bpm) | ≤ 40 | — | 41–50 | 51–90 | 91–110 | 111–130 | ≥ 131 |');
lines.push('| Consciousness | — | — | — | Alert | — | — | New confusion / Voice / Pain / Unresponsive |');
lines.push('| Temperature (°C) | ≤ 35.0 | — | 35.1–36.0 | 36.1–38.0 | 38.1–39.0 | ≥ 39.1 | — |');
lines.push('');

lines.push('## 5. Active Vital / Compound Rules');
lines.push('');
lines.push('| Rule ID | Category | Pathways | Level | Condition | Status | Source | Decision | Notes |');
lines.push('|---|---|---|---|---|---|---|---|---|');
for (const r of rules.rules) {
  lines.push(
    `| \`${r.id}\` | ${r.category} | ${r.pathways.join(', ')} | **${r.level}** | ${astToPlainText(r.condition)} | ${r.clinician_review} | ${r.source_doc} | \`[ ]\` | ${r.notes} |`,
  );
}
lines.push('');

lines.push('## 6. Danger-Sign Checklists (`yes / no / not_sure`)');
lines.push('');
lines.push('Answering `yes` fires the listed level; answering `not_sure` prompts a re-ask (`YELLOW`), or escalates to `RED` if a hard-RED sign has its linked abnormal vital present.');
lines.push('');
lines.push('| Sign ID | Pathways | Level | Clinical Description | Linked Vital for `"not_sure"` Escalation | Status | Source | Decision |');
lines.push('|---|---|---|---|---|---|---|---|');
for (const d of rules.danger_signs) {
  const linked = d.linked_vital_condition ? astToPlainText(d.linked_vital_condition) : 'None';
  lines.push(
    `| \`${d.id}\` | ${d.pathways.join(', ')} | **${d.level}** | ${d.notes} | ${linked} | ${d.clinician_review} | ${d.source_doc} | \`[ ]\` |`,
  );
}
lines.push('');

lines.push('## 7. Proposed Additions (`active: false` — Currently Ignored by Engines)');
lines.push('');
lines.push('| ID | Kind | Pathways | Proposed Level | Clinical Description | Status | Source | Decision |');
lines.push('|---|---|---|---|---|---|---|---|');
for (const p of rules.proposed_additions) {
  lines.push(
    `| \`${p.id}\` | ${p.kind} | ${p.pathways.join(', ')} | **${p.level}** | ${p.notes} | ${p.clinician_review} | ${p.source_doc} | \`[ ]\` |`,
  );
}
lines.push('');

lines.push(`## 8. Golden Scenario Table (${scenarios.length} Scenarios)`);
lines.push('');
lines.push('| ID | Source File | Pathway | Clinical Inputs Summary | Expected Level | Urgency | NEWS2 | Key Rules / Rationale | reviewed_by | Decision | Clinician Notes |');
lines.push('|---|---|---|---|---|---|---|---|---|---|---|');
for (const s of scenarios) {
  const exp = s.expected ?? {};
  const rulesCol = exp.must_fire?.length
    ? exp.must_fire.join(', ')
    : exp.fired_rule_ids?.length
      ? exp.fired_rule_ids.join(', ')
      : '—';
  const rationale = s.why ?? s.notes ?? '';
  lines.push(
    `| \`${s.id}\` | ${s._file} | ${s.pathway} | ${summarizeInputs(s.inputs)} | **${exp.level ?? '—'}** | ${exp.urgency ?? '—'} | ${exp.news2_score === null || exp.news2_score === undefined ? '—' : exp.news2_score} | ${rationale} *(Rules: ${rulesCol})* | ${s.reviewed_by ?? 'null'} | \`[ ]\` | |`,
  );
}
lines.push('');

lines.push('## 9. Clinician Sign-Off');
lines.push('');
lines.push('- **Reviewer Name:** `___________________________`');
lines.push('- **Medical Registration No.:** `___________________________`');
lines.push('- **Reviewed Date:** `___________________________`');
lines.push('- **Notes / Follow-up:**');
lines.push('');

mkdirSync(outDir, { recursive: true });
writeFileSync(outPath, `${lines.join('\n')}\n`, 'utf-8');
console.log(`Generated ${outPath} (${scenarios.length} scenarios, ${rules.rules.length} rules, ${rules.danger_signs.length} danger signs).`);
