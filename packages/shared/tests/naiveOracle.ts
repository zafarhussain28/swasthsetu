/**
 * Deliberately naive reference oracle typed directly from docs/05 §§2-4.
 * Imports ONLY types; does NOT import any engine implementation or read triage_rules.v1.json.
 */
import type {
  AgePathway,
  ConsciousnessLevel,
  DangerSignAnswer,
  Pathway,
  TriageLevel,
} from '../src/rulesTypes.js';
import type { RawTriageInputs } from '../src/triage/types.js';

export interface NaiveOracleResult {
  level: TriageLevel;
  urgency: 'none' | 'same_day' | 'immediate';
  primary_pathway: AgePathway;
  active_pathways: Pathway[];
  news2_score: number | null;
  fired_rule_ids: string[];
  flags: string[];
  hard_block_fields: string[];
  confirm_prompt_fields: string[];
}

const RANK: Record<TriageLevel, number> = { GREEN: 0, YELLOW: 1, RED: 2 };
function up(cur: TriageLevel, cand: TriageLevel): TriageLevel {
  return RANK[cand] > RANK[cur] ? cand : cur;
}
function asciiSort(arr: Iterable<string>): string[] {
  return Array.from(new Set(arr)).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}

function naiveTempToDc(v: RawTriageInputs['vitals']): number | null {
  if (!v) return null;
  if (typeof v.temp_dc === 'number') return v.temp_dc;
  if (typeof v.temp_c === 'number' || typeof v.temp_c === 'string') {
    const s = String(v.temp_c).trim();
    const parts = s.split('.');
    const w = Number.parseInt(parts[0] ?? '0', 10);
    const d = parts[1] ? Number.parseInt(parts[1], 10) : 0;
    return w < 0 ? w * 10 - d : w * 10 + d;
  }
  if (typeof v.temp_f === 'number' || typeof v.temp_f === 'string') {
    const s = String(v.temp_f).trim();
    const parts = s.split('.');
    const w = Number.parseInt(parts[0] ?? '0', 10);
    const d = parts[1] ? Number.parseInt(parts[1], 10) : 0;
    const df = w * 10 + d;
    return Math.floor(((df - 320) * 5 + 4) / 9);
  }
  return null;
}

function naiveNews2RespRate(rr: number): number {
  if (rr <= 8) return 3;
  if (rr <= 11) return 1;
  if (rr <= 20) return 0;
  if (rr <= 24) return 2;
  return 3;
}
function naiveNews2Spo2(s: number): number {
  if (s <= 91) return 3;
  if (s <= 93) return 2;
  if (s <= 95) return 1;
  return 0;
}
function naiveNews2Sbp(sbp: number): number {
  if (sbp <= 90) return 3;
  if (sbp <= 100) return 2;
  if (sbp <= 110) return 1;
  if (sbp <= 219) return 0;
  return 3;
}
function naiveNews2Pulse(p: number): number {
  if (p <= 40) return 3;
  if (p <= 50) return 1;
  if (p <= 90) return 0;
  if (p <= 110) return 1;
  if (p <= 130) return 2;
  return 3;
}
function naiveNews2Temp(dc: number): number {
  if (dc <= 350) return 3;
  if (dc <= 360) return 1;
  if (dc <= 380) return 0;
  if (dc <= 390) return 1;
  return 2;
}
function naiveNews2Consciousness(c: ConsciousnessLevel): number {
  return c === 'alert' ? 0 : 3;
}

const ADULT_RED_DS = new Set([
  'chest_pain',
  'severe_breathing_difficulty',
  'unconscious',
  'seizure',
  'stroke_signs',
  'severe_bleeding',
  'snakebite',
  'poisoning_overdose',
  'severe_burns',
  'drowning',
  'self_harm',
  'sudden_severe_headache',
  'severe_abdominal_pain',
]);
const ADULT_YELLOW_DS = new Set([
  'fever_gt_3_days',
  'persistent_vomiting_diarrhoea',
  'diabetic_hyperglycemia_symptoms',
  'leg_swelling_orthopnea',
  'moderate_injury',
  'productive_cough_fever_fast_breathing',
]);
const MATERNAL_RED_DS = new Set([
  'maternal_vaginal_bleeding',
  'maternal_convulsions',
  'maternal_headache_blurred_vision',
  'maternal_severe_hypertension',
  'maternal_reduced_fetal_movement',
  'maternal_fever',
  'maternal_preterm_leaking_or_labour',
  'maternal_severe_abdominal_pain',
  'maternal_breathlessness_at_rest',
  'maternal_heavy_postpartum_bleeding',
]);
const CHILD_RED_DS = new Set([
  'child_unable_to_drink_breastfeed',
  'child_vomits_everything',
  'child_convulsions',
  'child_lethargic_unconscious',
  'child_severe_respiratory_distress',
  'child_central_cyanosis',
  'child_shock_signs',
  'child_severe_dehydration',
  'child_severe_malnutrition_oedema',
]);
const NEONATE_RED_DS = new Set([
  'neonate_apnea_gasping',
  'neonate_severe_respiratory_distress',
  'neonate_central_cyanosis',
  'neonate_shock_signs',
  'neonate_convulsions',
  'neonate_lethargy_unresponsive',
  'neonate_not_feeding',
  'neonate_bulging_fontanelle',
  'neonate_umbilical_redness',
]);

export function naiveEvaluateTriage(inputs: RawTriageInputs): NaiveOracleResult {
  const days = inputs.age_days ?? 0;
  const months = inputs.age_months ?? 0;
  const years = inputs.age_years ?? 0;
  const rawTotalM = years * 12 + months;
  let canonM = rawTotalM;
  if (rawTotalM === 0 && days <= 28) canonM = 0;
  else if (rawTotalM === 0 && days >= 29) {
    canonM =
      days < 365
        ? Math.floor(days / 30)
        : Math.floor(days / 365) * 12 + Math.min(11, Math.floor((days % 365) / 30));
  }
  let primary: AgePathway;
  if (canonM === 0 && days <= 28) primary = 'neonate';
  else if (canonM <= 59) primary = 'child';
  else if (canonM <= 191) primary = 'older_child';
  else primary = 'adult';

  const maternal =
    Boolean(inputs.is_pregnant) ||
    (inputs.postpartum_weeks !== null &&
      inputs.postpartum_weeks !== undefined &&
      inputs.postpartum_weeks >= 0 &&
      inputs.postpartum_weeks <= 6);
  const active: Pathway[] = maternal ? [primary, 'maternal'] : [primary];

  const notMeasured = new Set(inputs.not_measured ?? []);
  const rv = inputs.vitals ?? {};
  let pulse = notMeasured.has('pulse') ? null : (rv.pulse ?? null);
  let sbp = notMeasured.has('sbp') ? null : (rv.sbp ?? null);
  let dbp = notMeasured.has('dbp') ? null : (rv.dbp ?? null);
  let spo2 = notMeasured.has('spo2') ? null : (rv.spo2 ?? null);
  let tempDc =
    notMeasured.has('temp_dc') || notMeasured.has('temp_c') || notMeasured.has('temp_f')
      ? null
      : naiveTempToDc(rv);
  let rr = notMeasured.has('resp_rate') ? null : (rv.resp_rate ?? null);
  const cons = notMeasured.has('consciousness') ? null : (rv.consciousness ?? null);
  const o2 = Boolean(rv.on_supplemental_o2);

  const hardBlocks: string[] = [];
  const confirms: string[] = [];
  const fired: string[] = [];
  const flags: string[] = [];
  let level: TriageLevel = 'GREEN';

  // Validation per docs/05 §2 table (+ neonate RR override per D-28)
  if (pulse !== null) {
    if (pulse < 20 || pulse > 250) {
      hardBlocks.push('pulse');
      fired.push('invalid_vital_pulse');
      pulse = null;
      level = up(level, 'YELLOW');
    } else if (pulse < 35 || pulse > 180) {
      confirms.push('pulse');
    }
  }
  if (sbp !== null) {
    if (sbp < 40 || sbp > 300) {
      hardBlocks.push('sbp');
      fired.push('invalid_vital_sbp');
      sbp = null;
      level = up(level, 'YELLOW');
    } else if (sbp < 70 || sbp > 230) {
      confirms.push('sbp');
    }
  }
  if (dbp !== null) {
    if (dbp < 20 || dbp > 200) {
      hardBlocks.push('dbp');
      fired.push('invalid_vital_dbp');
      dbp = null;
      level = up(level, 'YELLOW');
    }
  }
  if (dbp !== null && sbp !== null && dbp >= sbp) {
    hardBlocks.push('dbp');
    fired.push('invalid_vital_dbp');
    dbp = null;
    level = up(level, 'YELLOW');
  }
  if (spo2 !== null) {
    if (spo2 < 50 || spo2 > 100) {
      hardBlocks.push('spo2');
      fired.push('invalid_vital_spo2');
      spo2 = null;
      level = up(level, 'YELLOW');
    } else if (spo2 < 80) {
      confirms.push('spo2');
    }
  }
  if (tempDc !== null) {
    if (tempDc < 300 || tempDc > 450) {
      hardBlocks.push('temp_dc');
      fired.push('invalid_vital_temp_dc');
      tempDc = null;
      level = up(level, 'YELLOW');
    } else if (tempDc < 340 || tempDc > 410) {
      confirms.push('temp_dc');
    }
  }
  if (rr !== null) {
    const rrHardMax = primary === 'neonate' ? 100 : 70;
    const rrConfirmMax = primary === 'neonate' ? 60 : 40;
    if (rr < 4 || rr > rrHardMax) {
      hardBlocks.push('resp_rate');
      fired.push('invalid_vital_resp_rate');
      rr = null;
      level = up(level, 'YELLOW');
    } else if (rr < 8 || rr > rrConfirmMax) {
      confirms.push('resp_rate');
    }
  }
  if (confirms.length > 0) {
    flags.push('verify_reading');
    level = up(level, 'YELLOW');
    for (const cf of confirms) {
      flags.push(`confirm:${cf}`);
      fired.push(`confirm_verify_${cf}`);
    }
  }

  // Adult NEWS2 breakdown lookup (for adult, maternal, older_child single3)
  const pRr = rr !== null ? naiveNews2RespRate(rr) : 0;
  const pSpo2 = spo2 !== null ? naiveNews2Spo2(spo2) : 0;
  const pO2 = o2 ? 2 : 0;
  const pSbp = sbp !== null ? naiveNews2Sbp(sbp) : 0;
  const pPulse = pulse !== null ? naiveNews2Pulse(pulse) : 0;
  const pCons = cons !== null ? naiveNews2Consciousness(cons) : 0;
  const pTemp = tempDc !== null ? naiveNews2Temp(tempDc) : 0;
  const news2Total = pRr + pSpo2 + pO2 + pSbp + pPulse + pCons + pTemp;
  const any3 =
    primary === 'adult' || maternal || primary === 'older_child'
      ? [pRr, pSpo2, pO2, pSbp, pPulse, pCons, pTemp].some((x) => x === 3)
      : false;

  const dsMap: Record<string, DangerSignAnswer> = {};
  for (const [k, val] of Object.entries(inputs.danger_signs ?? {})) {
    dsMap[k] = val === true ? 'yes' : val === false ? 'no' : val;
  }
  const syms = new Set(inputs.symptoms ?? []);
  const conds = new Set(inputs.known_conditions ?? []);
  const dsYes = new Set(Object.entries(dsMap).filter(([, v]) => v === 'yes').map(([k]) => k));

  // Danger signs ('yes')
  for (const [ds, ans] of Object.entries(dsMap)) {
    if (ans !== 'yes') continue;
    if ((primary === 'adult' || primary === 'older_child') && ADULT_RED_DS.has(ds)) {
      level = up(level, 'RED');
      fired.push(ds);
    } else if ((primary === 'adult' || primary === 'older_child') && ADULT_YELLOW_DS.has(ds)) {
      level = up(level, 'YELLOW');
      fired.push(ds);
    } else if (maternal && MATERNAL_RED_DS.has(ds)) {
      level = up(level, 'RED');
      fired.push(ds);
    } else if (primary === 'child' && CHILD_RED_DS.has(ds)) {
      level = up(level, 'RED');
      fired.push(ds);
    } else if (primary === 'neonate' && NEONATE_RED_DS.has(ds)) {
      level = up(level, 'RED');
      fired.push(ds);
    }
  }

  // Hard & compound rules by pathway
  const escalateSymMatch =
    ['chest_pain', 'severe_headache', 'vision_change', 'breathlessness', 'confusion'].some((x) =>
      syms.has(x),
    ) ||
    [
      'chest_pain',
      'sudden_severe_headache',
      'maternal_headache_blurred_vision',
      'severe_breathing_difficulty',
    ].some((x) => dsYes.has(x)) ||
    cons === 'new_confusion';

  if (primary === 'adult') {
    if (spo2 !== null && spo2 <= 91) {
      level = up(level, 'RED');
      fired.push('adult_hard_red_spo2_le_91');
    }
    if (sbp !== null && sbp <= 90) {
      level = up(level, 'RED');
      fired.push('adult_hard_red_sbp_le_90');
    }
    if (rr !== null && (rr <= 8 || rr >= 25)) {
      level = up(level, 'RED');
      fired.push('adult_hard_red_rr_le_8_or_ge_25');
    }
    if (pulse !== null && (pulse <= 40 || pulse >= 131)) {
      level = up(level, 'RED');
      fired.push('adult_hard_red_pulse_le_40_or_ge_131');
    }
    if (cons !== null && cons !== 'alert') {
      level = up(level, 'RED');
      fired.push('adult_hard_red_consciousness_not_alert');
    }
    if (tempDc !== null && tempDc <= 350 && escalateSymMatch) {
      level = up(level, 'RED');
      fired.push('adult_single3_temp_low_with_symptoms_red');
    }
    if (sbp !== null && sbp >= 220 && escalateSymMatch) {
      level = up(level, 'RED');
      fired.push('adult_single3_sbp_high_with_symptoms_red');
    }
  }

  if (primary === 'older_child') {
    if (spo2 !== null && spo2 <= 91) {
      level = up(level, 'RED');
      fired.push('older_child_universal_red_spo2');
    }
    if (cons !== null && cons !== 'alert') {
      level = up(level, 'RED');
      fired.push('older_child_universal_red_consciousness');
    }
    if (any3) {
      level = up(level, 'YELLOW');
      fired.push('older_child_single3_yellow');
    }
  }

  if (maternal) {
    if ((sbp !== null && sbp >= 160) || (dbp !== null && dbp >= 110)) {
      level = up(level, 'RED');
      fired.push('maternal_severe_hypertension_vital');
    }
  }

  if (primary === 'child') {
    if (spo2 !== null && spo2 < 90) {
      level = up(level, 'RED');
      fired.push('child_spo2_lt_90');
    }
    if (cons !== null && cons !== 'alert') {
      level = up(level, 'RED');
      fired.push('child_consciousness_not_alert_red');
    }
    if (rr !== null) {
      if (canonM < 2 && rr >= 60) {
        level = up(level, 'YELLOW');
        fired.push('child_fast_breathing_lt_2m');
      } else if (canonM >= 2 && canonM <= 11 && rr >= 50) {
        level = up(level, 'YELLOW');
        fired.push('child_fast_breathing_2_11m');
      } else if (canonM >= 12 && canonM <= 59 && rr >= 40) {
        level = up(level, 'YELLOW');
        fired.push('child_fast_breathing_1_5y');
      }
    }
  }

  if (primary === 'neonate') {
    if (rr !== null && rr > 70) {
      level = up(level, 'RED');
      fired.push('neonate_rr_gt_70');
    }
    if (spo2 !== null && spo2 < 91) {
      level = up(level, 'RED');
      fired.push('neonate_spo2_lt_91');
    }
    if (tempDc !== null && (tempDc < 355 || tempDc >= 380)) {
      level = up(level, 'RED');
      fired.push('neonate_temp_abnormal');
    }
    if (cons !== null && cons !== 'alert') {
      level = up(level, 'RED');
      fired.push('neonate_consciousness_not_alert_red');
    }
  }

  if (primary === 'adult' || primary === 'older_child') {
    if (
      (dsYes.has('diabetic_hyperglycemia_symptoms') || syms.has('diabetic_hyperglycemia_symptoms')) &&
      ((cons !== null && cons !== 'alert') ||
        syms.has('drowsy') ||
        syms.has('confusion') ||
        syms.has('confused'))
    ) {
      level = up(level, 'RED');
      fired.push('diabetic_hyperglycemia_drowsy_confused_red');
    }
  }

  if (primary === 'adult' || maternal) {
    const ageY = rawTotalM > 0 ? Math.floor(rawTotalM / 12) : days >= 365 ? Math.floor(days / 365) : 0;
    const atRisk = ageY >= 60 || conds.has('diabetes') || inputs.sex === 'F';
    const atypSym = ['epigastric_pain', 'nausea', 'fatigue', 'breathlessness'].some(
      (s) => syms.has(s) || dsYes.has(s),
    );
    if (atRisk && atypSym) {
      level = up(level, 'YELLOW');
      fired.push('atypical_cardiac_risk_yellow');
      if (any3) {
        level = up(level, 'RED');
        fired.push('atypical_cardiac_risk_red');
      }
    }
  }

  // NEWS2 adult scoring
  if (primary === 'adult') {
    if (news2Total >= 7) {
      level = up(level, 'RED');
      fired.push('news2_ge_7');
    } else if (news2Total >= 5) {
      level = up(level, 'YELLOW');
      flags.push('urgency=same_day');
      fired.push('news2_5_6');
    }
    if (any3) {
      level = up(level, 'YELLOW');
      fired.push('news2_single_param_3');
    }
  }

  // Missing data + not_sure
  const reqVitals =
    primary === 'adult' || maternal
      ? new Map<string, unknown>([
          ['pulse', pulse],
          ['sbp', sbp],
          ['spo2', spo2],
          ['temp_dc', tempDc],
          ['resp_rate', rr],
          ['consciousness', cons],
        ])
      : new Map<string, unknown>([
          ['spo2', spo2],
          ['temp_dc', tempDc],
          ['resp_rate', rr],
          ['consciousness', cons],
        ]);
  const hardBlockSet = new Set(hardBlocks);
  for (const [f, val] of reqVitals.entries()) {
    if (val === null && !hardBlockSet.has(f)) {
      level = up(level, 'YELLOW');
      fired.push(`missing_required_${f}`);
    }
  }
  const critKeys =
    primary === 'adult' || maternal
      ? ['spo2', 'sbp', 'resp_rate', 'consciousness']
      : primary === 'neonate'
        ? ['spo2', 'resp_rate', 'temp_dc', 'consciousness']
        : ['spo2', 'resp_rate', 'consciousness'];
  const valLookup: Record<string, unknown> = {
    spo2,
    sbp,
    resp_rate: rr,
    temp_dc: tempDc,
    consciousness: cons,
  };
  const missCrit = critKeys.filter((k) => valLookup[k] === null).length;
  if (
    missCrit >= 2 &&
    (syms.size > 0 || dsYes.size > 0 || Object.values(dsMap).includes('not_sure'))
  ) {
    level = up(level, 'YELLOW');
    flags.push('multiple_critical_vitals_missing');
    fired.push('multiple_critical_vitals_missing');
  }

  // not_sure handling
  for (const [ds, ans] of Object.entries(dsMap)) {
    if (ans !== 'not_sure') continue;
    const isApplicable =
      ((primary === 'adult' || primary === 'older_child') &&
        (ADULT_RED_DS.has(ds) || ADULT_YELLOW_DS.has(ds))) ||
      (maternal && MATERNAL_RED_DS.has(ds)) ||
      (primary === 'child' && CHILD_RED_DS.has(ds)) ||
      (primary === 'neonate' && NEONATE_RED_DS.has(ds));
    if (!isApplicable) continue;
    flags.push(`re_ask:${ds}`);
    let linkedAbnormal = false;
    if (ds === 'severe_breathing_difficulty' || ds === 'maternal_breathlessness_at_rest') {
      linkedAbnormal = (spo2 !== null && spo2 <= 93) || (rr !== null && rr >= 25) || (rr !== null && rr <= 8);
    } else if (
      ds === 'chest_pain' ||
      ds === 'snakebite' ||
      ds === 'poisoning_overdose' ||
      ds === 'severe_burns' ||
      ds === 'self_harm' ||
      ds === 'severe_abdominal_pain' ||
      ds === 'maternal_reduced_fetal_movement' ||
      ds === 'maternal_preterm_leaking_or_labour'
    ) {
      linkedAbnormal = any3;
    } else if (ds === 'unconscious' || ds === 'seizure' || ds === 'maternal_convulsions' || ds === 'child_unable_to_drink_breastfeed' || ds === 'child_vomits_everything' || ds === 'child_convulsions' || ds === 'child_severe_dehydration' || ds === 'neonate_convulsions' || ds === 'neonate_lethargy_unresponsive') {
      linkedAbnormal = cons !== null && cons !== 'alert';
    }
    if (linkedAbnormal) {
      level = up(level, 'RED');
      fired.push(`not_sure_escalated_${ds}`);
    } else {
      level = up(level, 'YELLOW');
      fired.push(`not_sure_${ds}`);
    }
  }

  if (inputs.stage === 'B') {
    for (const hit of inputs.phrase_hits ?? []) {
      level = up(level, hit.level_hint);
      fired.push(`stage_b_phrase_${hit.danger_sign_id}`);
    }
    if (inputs.ml_result) {
      level = up(level, inputs.ml_result.level_hint);
      fired.push('stage_b_ml_upgrade');
    }
  }

  return {
    level,
    urgency: level === 'RED' ? 'immediate' : level === 'YELLOW' ? 'same_day' : 'none',
    primary_pathway: primary,
    active_pathways: active,
    news2_score: primary === 'adult' ? news2Total : null,
    fired_rule_ids: asciiSort(fired),
    flags: asciiSort(flags),
    hard_block_fields: asciiSort(hardBlocks),
    confirm_prompt_fields: asciiSort(confirms),
  };
}
