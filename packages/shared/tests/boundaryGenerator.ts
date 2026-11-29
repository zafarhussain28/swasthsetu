import type { Pathway, TriageLevel } from '../src/rulesTypes.js';
import type { RawTriageInputs } from '../src/triage/types.js';
import { naiveEvaluateTriage } from './naiveOracle.js';

export interface GeneratedScenario {
  id: string;
  category: string;
  draft: true;
  reviewed_by: null;
  pathway: Pathway;
  why: string;
  notes: string;
  inputs: RawTriageInputs;
  expected: {
    level: TriageLevel;
    urgency: 'none' | 'same_day' | 'immediate';
    primary_pathway: string;
    active_pathways: readonly string[];
    news2_score: number | null;
    fired_rule_ids: readonly string[];
    flags: readonly string[];
    hard_block_fields: readonly string[];
    confirm_prompt_fields: readonly string[];
  };
}

const NORMAL_ADULT = {
  pulse: 72,
  sbp: 120,
  dbp: 80,
  spo2: 98,
  temp_dc: 370,
  resp_rate: 16,
  consciousness: 'alert' as const,
  on_supplemental_o2: false,
};

const NORMAL_NEONATE = {
  spo2: 98,
  resp_rate: 40,
  temp_dc: 370,
  consciousness: 'alert' as const,
};

const NORMAL_INFANT_LT2M = {
  spo2: 98,
  resp_rate: 38,
  temp_dc: 370,
  consciousness: 'alert' as const,
};

const NORMAL_CHILD = {
  spo2: 98,
  resp_rate: 26,
  temp_dc: 370,
  consciousness: 'alert' as const,
};

const NORMAL_OLDER_CHILD = {
  spo2: 98,
  resp_rate: 18,
  temp_dc: 370,
  consciousness: 'alert' as const,
};

function buildScenario(
  index: number,
  category: string,
  pathway: Pathway,
  why: string,
  inputs: RawTriageInputs,
): GeneratedScenario {
  const oracle = naiveEvaluateTriage(inputs);
  return {
    id: `bnd-${String(index).padStart(3, '0')}-${category}`,
    category,
    draft: true,
    reviewed_by: null,
    pathway,
    why,
    notes: why,
    inputs,
    expected: {
      level: oracle.level,
      urgency: oracle.urgency,
      primary_pathway: oracle.primary_pathway,
      active_pathways: oracle.active_pathways,
      news2_score: oracle.news2_score,
      fired_rule_ids: oracle.fired_rule_ids,
      flags: oracle.flags,
      hard_block_fields: oracle.hard_block_fields,
      confirm_prompt_fields: oracle.confirm_prompt_fields,
    },
  };
}

export function generateBoundaryScenarios(): GeneratedScenario[] {
  const specs: Array<{
    category: string;
    pathway: Pathway;
    why: string;
    inputs: RawTriageInputs;
  }> = [
    // Age pathway boundaries with age-plausible normal vitals
    {
      category: 'age',
      pathway: 'neonate',
      why: 'Tests neonate lower age bound (0 days) with normal newborn RR=40.',
      inputs: { age_days: 0, sex: 'M', vitals: NORMAL_NEONATE },
    },
    {
      category: 'age',
      pathway: 'neonate',
      why: 'Tests neonate upper age bound (28 days) with normal newborn RR=40.',
      inputs: { age_days: 28, sex: 'F', vitals: NORMAL_NEONATE },
    },
    {
      category: 'age',
      pathway: 'child',
      why: 'Tests neonate->child transition boundary at 29 days with resting infant RR=38.',
      inputs: { age_days: 29, sex: 'F', vitals: NORMAL_INFANT_LT2M },
    },
    {
      category: 'age',
      pathway: 'child',
      why: 'Tests child upper age bound (59 months / under 5 years) with normal toddler RR=26.',
      inputs: { age_months: 59, sex: 'M', vitals: NORMAL_CHILD },
    },
    {
      category: 'age',
      pathway: 'older_child',
      why: 'Tests child->older_child transition boundary at 60 months (5 years) with normal RR=18.',
      inputs: { age_months: 60, sex: 'M', vitals: NORMAL_OLDER_CHILD },
    },
    {
      category: 'age',
      pathway: 'older_child',
      why: 'Tests older_child upper bound (15y 11m = 191 months) before adult cutoff.',
      inputs: { age_years: 15, age_months: 11, sex: 'F', vitals: NORMAL_OLDER_CHILD },
    },
    {
      category: 'age',
      pathway: 'adult',
      why: 'Tests older_child->adult transition at 16 years (192 months) enabling NEWS2.',
      inputs: { age_years: 16, sex: 'M', vitals: NORMAL_ADULT },
    },
    {
      category: 'age',
      pathway: 'maternal',
      why: 'Tests postpartum lower boundary (0 weeks, immediate postpartum) triggering maternal overlay.',
      inputs: { age_years: 24, sex: 'F', postpartum_weeks: 0, vitals: NORMAL_ADULT },
    },
    {
      category: 'age',
      pathway: 'maternal',
      why: 'Tests postpartum upper boundary (6 weeks) triggering maternal overlay.',
      inputs: { age_years: 24, sex: 'F', postpartum_weeks: 6, vitals: NORMAL_ADULT },
    },
    {
      category: 'age',
      pathway: 'adult',
      why: 'Tests postpartum +1 boundary (7 weeks) no longer triggering maternal overlay.',
      inputs: { age_years: 24, sex: 'F', postpartum_weeks: 7, vitals: NORMAL_ADULT },
    },

    // Fahrenheit conversion test vectors (zero float error)
    {
      category: 'temp_f',
      pathway: 'adult',
      why: 'Tests integer F->C conversion exact vector 98.6 F -> 370 dc (37.0 C).',
      inputs: { age_years: 30, sex: 'M', vitals: { ...NORMAL_ADULT, temp_dc: null, temp_f: 98.6 } },
    },
    {
      category: 'temp_f',
      pathway: 'adult',
      why: 'Tests integer F->C conversion exact vector 100.4 F -> 380 dc (38.0 C, NEWS2=0).',
      inputs: { age_years: 30, sex: 'M', vitals: { ...NORMAL_ADULT, temp_dc: null, temp_f: 100.4 } },
    },
    {
      category: 'temp_f',
      pathway: 'adult',
      why: 'Tests integer F->C half-up rounding vector 100.8 F -> 382 dc (38.2 C, NEWS2 +1).',
      inputs: { age_years: 30, sex: 'M', vitals: { ...NORMAL_ADULT, temp_dc: null, temp_f: 100.8 } },
    },
    {
      category: 'temp_f',
      pathway: 'adult',
      why: 'Tests integer F->C exact vector 102.2 F -> 390 dc (39.0 C, NEWS2 +1).',
      inputs: { age_years: 30, sex: 'M', vitals: { ...NORMAL_ADULT, temp_dc: null, temp_f: 102.2 } },
    },

    // Adult NEWS2 SpO2 every edge (-1 / 0 / +1)
    { category: 'news2_spo2', pathway: 'adult', why: 'Tests SpO2=91 hard-RED & NEWS2 +3 cutoff.', inputs: { age_years: 40, sex: 'M', vitals: { ...NORMAL_ADULT, spo2: 91 } } },
    { category: 'news2_spo2', pathway: 'adult', why: 'Tests SpO2=92 (+2 band lower edge) -> GREEN.', inputs: { age_years: 40, sex: 'M', vitals: { ...NORMAL_ADULT, spo2: 92 } } },
    { category: 'news2_spo2', pathway: 'adult', why: 'Tests SpO2=93 (+2 band upper edge) -> GREEN.', inputs: { age_years: 40, sex: 'M', vitals: { ...NORMAL_ADULT, spo2: 93 } } },
    { category: 'news2_spo2', pathway: 'adult', why: 'Tests SpO2=94 (+1 band lower edge) -> GREEN.', inputs: { age_years: 40, sex: 'M', vitals: { ...NORMAL_ADULT, spo2: 94 } } },
    { category: 'news2_spo2', pathway: 'adult', why: 'Tests SpO2=95 (+1 band upper edge) -> GREEN.', inputs: { age_years: 40, sex: 'M', vitals: { ...NORMAL_ADULT, spo2: 95 } } },
    { category: 'news2_spo2', pathway: 'adult', why: 'Tests SpO2=96 (0-point normal lower edge) -> GREEN.', inputs: { age_years: 40, sex: 'M', vitals: { ...NORMAL_ADULT, spo2: 96 } } },

    // Adult NEWS2 Resp Rate every edge
    { category: 'news2_rr', pathway: 'adult', why: 'Tests RR=8 hard-RED (+3 upper bradypnea edge).', inputs: { age_years: 40, sex: 'M', vitals: { ...NORMAL_ADULT, resp_rate: 8 } } },
    { category: 'news2_rr', pathway: 'adult', why: 'Tests RR=9 (+1 lower edge) -> GREEN.', inputs: { age_years: 40, sex: 'M', vitals: { ...NORMAL_ADULT, resp_rate: 9 } } },
    { category: 'news2_rr', pathway: 'adult', why: 'Tests RR=11 (+1 upper edge) -> GREEN.', inputs: { age_years: 40, sex: 'M', vitals: { ...NORMAL_ADULT, resp_rate: 11 } } },
    { category: 'news2_rr', pathway: 'adult', why: 'Tests RR=12 (0-point lower edge) -> GREEN.', inputs: { age_years: 40, sex: 'M', vitals: { ...NORMAL_ADULT, resp_rate: 12 } } },
    { category: 'news2_rr', pathway: 'adult', why: 'Tests RR=20 (0-point upper edge) -> GREEN.', inputs: { age_years: 40, sex: 'M', vitals: { ...NORMAL_ADULT, resp_rate: 20 } } },
    { category: 'news2_rr', pathway: 'adult', why: 'Tests RR=21 (+2 lower edge) -> GREEN.', inputs: { age_years: 40, sex: 'M', vitals: { ...NORMAL_ADULT, resp_rate: 21 } } },
    { category: 'news2_rr', pathway: 'adult', why: 'Tests RR=24 (+2 upper edge) -> GREEN.', inputs: { age_years: 40, sex: 'M', vitals: { ...NORMAL_ADULT, resp_rate: 24 } } },
    { category: 'news2_rr', pathway: 'adult', why: 'Tests RR=25 hard-RED (+3 tachypnea lower edge).', inputs: { age_years: 40, sex: 'M', vitals: { ...NORMAL_ADULT, resp_rate: 25 } } },

    // Adult NEWS2 SBP every edge
    { category: 'news2_sbp', pathway: 'adult', why: 'Tests SBP=90 hard-RED (+3 hypotension cutoff).', inputs: { age_years: 45, sex: 'M', vitals: { ...NORMAL_ADULT, sbp: 90 } } },
    { category: 'news2_sbp', pathway: 'adult', why: 'Tests SBP=91 (+2 lower edge) -> GREEN.', inputs: { age_years: 45, sex: 'M', vitals: { ...NORMAL_ADULT, sbp: 91 } } },
    { category: 'news2_sbp', pathway: 'adult', why: 'Tests SBP=100 (+2 upper edge) -> GREEN.', inputs: { age_years: 45, sex: 'M', vitals: { ...NORMAL_ADULT, sbp: 100 } } },
    { category: 'news2_sbp', pathway: 'adult', why: 'Tests SBP=101 (+1 lower edge) -> GREEN.', inputs: { age_years: 45, sex: 'M', vitals: { ...NORMAL_ADULT, sbp: 101 } } },
    { category: 'news2_sbp', pathway: 'adult', why: 'Tests SBP=110 (+1 upper edge) -> GREEN.', inputs: { age_years: 45, sex: 'M', vitals: { ...NORMAL_ADULT, sbp: 110 } } },
    { category: 'news2_sbp', pathway: 'adult', why: 'Tests SBP=111 (0-point lower edge) -> GREEN.', inputs: { age_years: 45, sex: 'M', vitals: { ...NORMAL_ADULT, sbp: 111 } } },
    { category: 'news2_sbp', pathway: 'adult', why: 'Tests SBP=219 (0-point upper edge) -> GREEN.', inputs: { age_years: 45, sex: 'M', vitals: { ...NORMAL_ADULT, sbp: 219 } } },
    { category: 'news2_sbp', pathway: 'adult', why: 'Tests SBP=220 single-3 alone -> YELLOW (not hard-RED without symptoms).', inputs: { age_years: 45, sex: 'M', vitals: { ...NORMAL_ADULT, sbp: 220 } } },
    { category: 'news2_sbp', pathway: 'adult', why: 'Tests SBP=220 + severe_headache symptom -> escalates to RED.', inputs: { age_years: 45, sex: 'M', vitals: { ...NORMAL_ADULT, sbp: 220 }, symptoms: ['severe_headache'] } },

    // Adult NEWS2 Pulse every edge
    { category: 'news2_pulse', pathway: 'adult', why: 'Tests pulse=40 hard-RED (+3 bradycardia cutoff).', inputs: { age_years: 45, sex: 'M', vitals: { ...NORMAL_ADULT, pulse: 40 } } },
    { category: 'news2_pulse', pathway: 'adult', why: 'Tests pulse=41 (+1 lower edge) -> GREEN.', inputs: { age_years: 45, sex: 'M', vitals: { ...NORMAL_ADULT, pulse: 41 } } },
    { category: 'news2_pulse', pathway: 'adult', why: 'Tests pulse=50 (+1 upper edge) -> GREEN.', inputs: { age_years: 45, sex: 'M', vitals: { ...NORMAL_ADULT, pulse: 50 } } },
    { category: 'news2_pulse', pathway: 'adult', why: 'Tests pulse=51 (0-point lower edge) -> GREEN.', inputs: { age_years: 45, sex: 'M', vitals: { ...NORMAL_ADULT, pulse: 51 } } },
    { category: 'news2_pulse', pathway: 'adult', why: 'Tests pulse=90 (0-point upper edge) -> GREEN.', inputs: { age_years: 45, sex: 'M', vitals: { ...NORMAL_ADULT, pulse: 90 } } },
    { category: 'news2_pulse', pathway: 'adult', why: 'Tests pulse=91 (+1 lower edge) -> GREEN.', inputs: { age_years: 45, sex: 'M', vitals: { ...NORMAL_ADULT, pulse: 91 } } },
    { category: 'news2_pulse', pathway: 'adult', why: 'Tests pulse=110 (+1 upper edge) -> GREEN.', inputs: { age_years: 45, sex: 'M', vitals: { ...NORMAL_ADULT, pulse: 110 } } },
    { category: 'news2_pulse', pathway: 'adult', why: 'Tests pulse=111 (+2 lower edge) -> GREEN.', inputs: { age_years: 45, sex: 'M', vitals: { ...NORMAL_ADULT, pulse: 111 } } },
    { category: 'news2_pulse', pathway: 'adult', why: 'Tests pulse=130 (+2 upper edge) -> GREEN.', inputs: { age_years: 45, sex: 'M', vitals: { ...NORMAL_ADULT, pulse: 130 } } },
    { category: 'news2_pulse', pathway: 'adult', why: 'Tests pulse=131 hard-RED (+3 tachycardia cutoff).', inputs: { age_years: 45, sex: 'M', vitals: { ...NORMAL_ADULT, pulse: 131 } } },

    // Adult NEWS2 Temperature tenths every edge
    { category: 'news2_temp', pathway: 'adult', why: 'Tests temp=350 dc (35.0 C) single-3 alone -> YELLOW.', inputs: { age_years: 45, sex: 'M', vitals: { ...NORMAL_ADULT, temp_dc: 350 } } },
    { category: 'news2_temp', pathway: 'adult', why: 'Tests temp=350 dc + breathlessness -> escalates to RED.', inputs: { age_years: 45, sex: 'M', vitals: { ...NORMAL_ADULT, temp_dc: 350 }, symptoms: ['breathlessness'] } },
    { category: 'news2_temp', pathway: 'adult', why: 'Tests temp=351 dc (+1 lower edge) -> GREEN.', inputs: { age_years: 45, sex: 'M', vitals: { ...NORMAL_ADULT, temp_dc: 351 } } },
    { category: 'news2_temp', pathway: 'adult', why: 'Tests temp=360 dc (+1 upper edge) -> GREEN.', inputs: { age_years: 45, sex: 'M', vitals: { ...NORMAL_ADULT, temp_dc: 360 } } },
    { category: 'news2_temp', pathway: 'adult', why: 'Tests temp=361 dc (0-point lower edge) -> GREEN.', inputs: { age_years: 45, sex: 'M', vitals: { ...NORMAL_ADULT, temp_dc: 361 } } },
    { category: 'news2_temp', pathway: 'adult', why: 'Tests temp=380 dc (0-point upper edge) -> GREEN.', inputs: { age_years: 45, sex: 'M', vitals: { ...NORMAL_ADULT, temp_dc: 380 } } },
    { category: 'news2_temp', pathway: 'adult', why: 'Tests temp=381 dc (+1 lower edge) -> GREEN.', inputs: { age_years: 45, sex: 'M', vitals: { ...NORMAL_ADULT, temp_dc: 381 } } },
    { category: 'news2_temp', pathway: 'adult', why: 'Tests temp=390 dc (+1 upper edge) -> GREEN.', inputs: { age_years: 45, sex: 'M', vitals: { ...NORMAL_ADULT, temp_dc: 390 } } },
    { category: 'news2_temp', pathway: 'adult', why: 'Tests temp=391 dc (+2 pyrexia lower edge) -> GREEN.', inputs: { age_years: 45, sex: 'M', vitals: { ...NORMAL_ADULT, temp_dc: 391 } } },

    // Consciousness, Supplemental O2 & NEWS2 aggregates (4/5/6/7)
    { category: 'news2_cons', pathway: 'adult', why: 'Tests consciousness=new_confusion hard-RED (+3).', inputs: { age_years: 45, sex: 'M', vitals: { ...NORMAL_ADULT, consciousness: 'new_confusion' } } },
    { category: 'news2_agg', pathway: 'adult', why: 'Tests NEWS2 aggregate=4 without single-3 stays GREEN.', inputs: { age_years: 50, sex: 'M', vitals: { ...NORMAL_ADULT, resp_rate: 22, temp_dc: 385, pulse: 95 } } },
    { category: 'news2_agg', pathway: 'adult', why: 'Tests NEWS2 aggregate=5 -> YELLOW with urgency=same_day.', inputs: { age_years: 50, sex: 'M', vitals: { ...NORMAL_ADULT, resp_rate: 22, temp_dc: 385, pulse: 95, spo2: 94 } } },
    { category: 'news2_agg', pathway: 'adult', why: 'Tests NEWS2 aggregate=6 -> YELLOW with urgency=same_day.', inputs: { age_years: 50, sex: 'M', vitals: { ...NORMAL_ADULT, resp_rate: 22, spo2: 92, temp_dc: 385, pulse: 95 } } },
    { category: 'news2_agg', pathway: 'adult', why: 'Tests NEWS2 aggregate=7 without single-3 -> RED.', inputs: { age_years: 50, sex: 'M', vitals: { ...NORMAL_ADULT, resp_rate: 22, spo2: 92, temp_dc: 392, pulse: 95 } } },
    { category: 'news2_o2', pathway: 'adult', why: 'Tests on_supplemental_o2 (+2) contributing to NEWS2=5 -> YELLOW same_day.', inputs: { age_years: 50, sex: 'M', vitals: { ...NORMAL_ADULT, on_supplemental_o2: true, resp_rate: 22, spo2: 94 } } },

    // Maternal boundaries
    { category: 'maternal', pathway: 'maternal', why: 'Tests maternal SBP=159, DBP=109 just below severe hypertension cutoff.', inputs: { age_years: 26, sex: 'F', is_pregnant: true, vitals: { ...NORMAL_ADULT, sbp: 159, dbp: 109 } } },
    { category: 'maternal', pathway: 'maternal', why: 'Tests maternal SBP=160 severe hypertension hard-RED cutoff.', inputs: { age_years: 26, sex: 'F', is_pregnant: true, vitals: { ...NORMAL_ADULT, sbp: 160, dbp: 95 } } },
    { category: 'maternal', pathway: 'maternal', why: 'Tests maternal DBP=110 severe hypertension hard-RED cutoff.', inputs: { age_years: 26, sex: 'F', is_pregnant: true, vitals: { ...NORMAL_ADULT, sbp: 150, dbp: 110 } } },

    // Child boundaries
    { category: 'child', pathway: 'child', why: 'Tests child <2m RR=59 just below fast-breathing cutoff (>=60).', inputs: { age_days: 40, sex: 'M', vitals: { ...NORMAL_INFANT_LT2M, resp_rate: 59 } } },
    { category: 'child', pathway: 'child', why: 'Tests child <2m RR=60 fast-breathing YELLOW cutoff.', inputs: { age_days: 40, sex: 'M', vitals: { ...NORMAL_INFANT_LT2M, resp_rate: 60 } } },
    { category: 'child', pathway: 'child', why: 'Tests child 2-11m lower age boundary (2 months) with RR=50 fast breathing YELLOW.', inputs: { age_months: 2, sex: 'F', vitals: { ...NORMAL_CHILD, resp_rate: 50 } } },
    { category: 'child', pathway: 'child', why: 'Tests child 2-11m RR=49 just below fast-breathing cutoff (>=50).', inputs: { age_months: 6, sex: 'F', vitals: { ...NORMAL_CHILD, resp_rate: 49 } } },
    { category: 'child', pathway: 'child', why: 'Tests child 2-11m RR=50 fast-breathing YELLOW cutoff.', inputs: { age_months: 6, sex: 'F', vitals: { ...NORMAL_CHILD, resp_rate: 50 } } },
    { category: 'child', pathway: 'child', why: 'Tests child 12-59m lower age boundary (12 months) with RR=40 fast breathing YELLOW.', inputs: { age_months: 12, sex: 'M', vitals: { ...NORMAL_CHILD, resp_rate: 40 } } },
    { category: 'child', pathway: 'child', why: 'Tests child 12-59m RR=39 just below fast-breathing cutoff (>=40).', inputs: { age_months: 24, sex: 'M', vitals: { ...NORMAL_CHILD, resp_rate: 39 } } },
    { category: 'child', pathway: 'child', why: 'Tests child 12-59m RR=40 fast-breathing YELLOW cutoff.', inputs: { age_months: 24, sex: 'M', vitals: { ...NORMAL_CHILD, resp_rate: 40 } } },
    { category: 'child', pathway: 'child', why: 'Tests child SpO2=90 just above ETAT hypoxemia cutoff (<90).', inputs: { age_months: 18, sex: 'F', vitals: { ...NORMAL_CHILD, spo2: 90 } } },
    { category: 'child', pathway: 'child', why: 'Tests child SpO2=89 triggering ETAT hard-RED (<90).', inputs: { age_months: 18, sex: 'F', vitals: { ...NORMAL_CHILD, spo2: 89 } } },

    // Older child & Neonate boundaries
    { category: 'older_child', pathway: 'older_child', why: 'Tests older_child SpO2=92 just above universal RED cutoff (<=91).', inputs: { age_years: 10, sex: 'M', vitals: { ...NORMAL_OLDER_CHILD, spo2: 92 } } },
    { category: 'older_child', pathway: 'older_child', why: 'Tests older_child SpO2=91 universal hard-RED cutoff.', inputs: { age_years: 10, sex: 'M', vitals: { ...NORMAL_OLDER_CHILD, spo2: 91 } } },
    { category: 'older_child', pathway: 'older_child', why: 'Tests older_child adult single-3 vital (pulse=131) -> interim YELLOW only.', inputs: { age_years: 10, sex: 'M', vitals: { ...NORMAL_OLDER_CHILD, pulse: 131 } } },
    { category: 'neonate', pathway: 'neonate', why: 'Tests neonate RR=60 confirm upper edge -> GREEN without confirm/verify_reading.', inputs: { age_days: 7, sex: 'M', vitals: { ...NORMAL_NEONATE, resp_rate: 60 } } },
    { category: 'neonate', pathway: 'neonate', why: 'Tests neonate RR=61 confirm prompt (>60) -> doubtful reading forces YELLOW + verify_reading.', inputs: { age_days: 7, sex: 'M', vitals: { ...NORMAL_NEONATE, resp_rate: 61 } } },
    { category: 'neonate', pathway: 'neonate', why: 'Tests neonate RR=70 just below hard-RED (>70) -> YELLOW + confirm/verify_reading.', inputs: { age_days: 7, sex: 'M', vitals: { ...NORMAL_NEONATE, resp_rate: 70 } } },
    { category: 'neonate', pathway: 'neonate', why: 'Tests neonate RR=71 triggering hard-RED (>70) with confirm/verify_reading.', inputs: { age_days: 7, sex: 'M', vitals: { ...NORMAL_NEONATE, resp_rate: 71 } } },
    { category: 'neonate', pathway: 'neonate', why: 'Tests neonate RR=100 max valid override (hard_max=100) + RED + verify_reading.', inputs: { age_days: 7, sex: 'M', vitals: { ...NORMAL_NEONATE, resp_rate: 100 } } },
    { category: 'neonate', pathway: 'neonate', why: 'Tests neonate RR=101 hard-blocked by neonate override (>100) -> missing/invalid.', inputs: { age_days: 7, sex: 'M', vitals: { ...NORMAL_NEONATE, resp_rate: 101 } } },
    { category: 'neonate', pathway: 'neonate', why: 'Tests neonate SpO2=90 triggering RED (<91).', inputs: { age_days: 7, sex: 'F', vitals: { ...NORMAL_NEONATE, spo2: 90 } } },
    { category: 'neonate', pathway: 'neonate', why: 'Tests neonate SpO2=91 just above RED cutoff (<91).', inputs: { age_days: 7, sex: 'F', vitals: { ...NORMAL_NEONATE, spo2: 91 } } },
    { category: 'neonate', pathway: 'neonate', why: 'Tests neonate hypothermia temp=354 dc (35.4 C < 35.5 C) -> RED.', inputs: { age_days: 7, sex: 'F', vitals: { ...NORMAL_NEONATE, temp_dc: 354 } } },
    { category: 'neonate', pathway: 'neonate', why: 'Tests neonate temp=355 dc (35.5 C) normothermic lower bound -> GREEN.', inputs: { age_days: 7, sex: 'F', vitals: { ...NORMAL_NEONATE, temp_dc: 355 } } },
    { category: 'neonate', pathway: 'neonate', why: 'Tests neonate temp=379 dc (37.9 C) just below fever RED cutoff (38.0 C).', inputs: { age_days: 7, sex: 'F', vitals: { ...NORMAL_NEONATE, temp_dc: 379 } } },
    { category: 'neonate', pathway: 'neonate', why: 'Tests neonate temp=380 dc (38.0 C >= 38.0 C) -> RED.', inputs: { age_days: 7, sex: 'F', vitals: { ...NORMAL_NEONATE, temp_dc: 380 } } },

    // Atypical, Missing Data, Not Sure
    { category: 'atypical', pathway: 'adult', why: 'Tests age=59 male + epigastric_pain does not trigger atypical (cutoff age >= 60).', inputs: { age_years: 59, sex: 'M', vitals: NORMAL_ADULT, symptoms: ['epigastric_pain'] } },
    { category: 'atypical', pathway: 'adult', why: 'Tests age=60 male + epigastric_pain triggers atypical YELLOW.', inputs: { age_years: 60, sex: 'M', vitals: NORMAL_ADULT, symptoms: ['epigastric_pain'] } },
    { category: 'atypical', pathway: 'adult', why: 'Tests age=60 + epigastric_pain + NEWS2 score-3 temp=350 escalates to RED.', inputs: { age_years: 60, sex: 'M', vitals: { ...NORMAL_ADULT, temp_dc: 350 }, symptoms: ['epigastric_pain'] } },
    { category: 'missing', pathway: 'adult', why: 'Tests 1 missing critical vital + symptom stays YELLOW without multi-critical flag.', inputs: { age_years: 35, sex: 'M', vitals: { ...NORMAL_ADULT, spo2: null }, not_measured: ['spo2'], symptoms: ['fever'] } },
    { category: 'missing', pathway: 'adult', why: 'Tests >=2 missing critical vitals + symptom adds multiple_critical_vitals_missing.', inputs: { age_years: 35, sex: 'M', vitals: { ...NORMAL_ADULT, spo2: null, sbp: null }, not_measured: ['spo2', 'sbp'], symptoms: ['fever'] } },
    { category: 'not_sure', pathway: 'adult', why: 'Tests not_sure chest_pain with normal vitals -> YELLOW + re_ask flag.', inputs: { age_years: 45, sex: 'M', vitals: NORMAL_ADULT, danger_signs: { chest_pain: 'not_sure' } } },
    { category: 'not_sure', pathway: 'adult', why: 'Tests not_sure severe_breathing_difficulty + SpO2=92 escalates to RED + re_ask flag.', inputs: { age_years: 45, sex: 'M', vitals: { ...NORMAL_ADULT, spo2: 92 }, danger_signs: { severe_breathing_difficulty: 'not_sure' } } },

    // Validation hard_min / hard_max / confirm_min / confirm_max every edge
    { category: 'validation', pathway: 'adult', why: 'Tests pulse hard_min=20 blocked at 19 -> hard_block + invalid YELLOW.', inputs: { age_years: 35, sex: 'M', vitals: { ...NORMAL_ADULT, pulse: 19 } } },
    { category: 'validation', pathway: 'adult', why: 'Tests pulse=20 accepted + confirm prompt (confirm_min=35) -> RED.', inputs: { age_years: 35, sex: 'M', vitals: { ...NORMAL_ADULT, pulse: 20 } } },
    { category: 'validation', pathway: 'adult', why: 'Tests pulse=34 confirm prompt (below confirm_min=35) -> RED + confirm.', inputs: { age_years: 35, sex: 'M', vitals: { ...NORMAL_ADULT, pulse: 34 } } },
    { category: 'validation', pathway: 'adult', why: 'Tests pulse=35 confirm_min edge (no confirm prompt) -> RED.', inputs: { age_years: 35, sex: 'M', vitals: { ...NORMAL_ADULT, pulse: 35 } } },
    { category: 'validation', pathway: 'adult', why: 'Tests pulse=180 confirm_max edge (no confirm prompt) -> RED.', inputs: { age_years: 35, sex: 'M', vitals: { ...NORMAL_ADULT, pulse: 180 } } },
    { category: 'validation', pathway: 'adult', why: 'Tests pulse=181 above confirm_max=180 -> RED + confirm.', inputs: { age_years: 35, sex: 'M', vitals: { ...NORMAL_ADULT, pulse: 181 } } },
    { category: 'validation', pathway: 'adult', why: 'Tests pulse=250 hard_max edge accepted + confirm -> RED.', inputs: { age_years: 35, sex: 'M', vitals: { ...NORMAL_ADULT, pulse: 250 } } },
    { category: 'validation', pathway: 'adult', why: 'Tests pulse=251 hard_max+1 blocked -> invalid YELLOW.', inputs: { age_years: 35, sex: 'M', vitals: { ...NORMAL_ADULT, pulse: 251 } } },

    { category: 'validation', pathway: 'adult', why: 'Tests SBP=39 hard_min-1 blocked -> invalid YELLOW.', inputs: { age_years: 35, sex: 'M', vitals: { ...NORMAL_ADULT, dbp: 30, sbp: 39 } } },
    { category: 'validation', pathway: 'adult', why: 'Tests SBP=40 hard_min accepted + confirm -> RED.', inputs: { age_years: 35, sex: 'M', vitals: { ...NORMAL_ADULT, dbp: 30, sbp: 40 } } },
    { category: 'validation', pathway: 'adult', why: 'Tests SBP=69 confirm_min-1 -> RED + confirm.', inputs: { age_years: 35, sex: 'M', vitals: { ...NORMAL_ADULT, dbp: 40, sbp: 69 } } },
    { category: 'validation', pathway: 'adult', why: 'Tests SBP=70 confirm_min edge -> RED without confirm.', inputs: { age_years: 35, sex: 'M', vitals: { ...NORMAL_ADULT, dbp: 40, sbp: 70 } } },
    { category: 'validation', pathway: 'adult', why: 'Tests SBP=230 confirm_max edge -> YELLOW single-3 without confirm.', inputs: { age_years: 35, sex: 'M', vitals: { ...NORMAL_ADULT, sbp: 230 } } },
    { category: 'validation', pathway: 'adult', why: 'Tests SBP=231 above confirm_max=230 -> YELLOW + confirm.', inputs: { age_years: 35, sex: 'M', vitals: { ...NORMAL_ADULT, sbp: 231 } } },
    { category: 'validation', pathway: 'adult', why: 'Tests SBP=300 hard_max accepted + confirm -> YELLOW single-3.', inputs: { age_years: 35, sex: 'M', vitals: { ...NORMAL_ADULT, sbp: 300 } } },
    { category: 'validation', pathway: 'adult', why: 'Tests SBP=301 hard_max+1 blocked -> invalid YELLOW.', inputs: { age_years: 35, sex: 'M', vitals: { ...NORMAL_ADULT, sbp: 301 } } },

    { category: 'validation', pathway: 'adult', why: 'Tests DBP=19 hard_min-1 blocked -> invalid YELLOW.', inputs: { age_years: 35, sex: 'M', vitals: { ...NORMAL_ADULT, dbp: 19 } } },
    { category: 'validation', pathway: 'adult', why: 'Tests DBP=20 hard_min accepted -> GREEN.', inputs: { age_years: 35, sex: 'M', vitals: { ...NORMAL_ADULT, dbp: 20 } } },
    { category: 'validation', pathway: 'adult', why: 'Tests DBP=200 hard_max accepted (with SBP=210) -> GREEN.', inputs: { age_years: 35, sex: 'M', vitals: { ...NORMAL_ADULT, sbp: 210, dbp: 200 } } },
    { category: 'validation', pathway: 'adult', why: 'Tests DBP=201 hard_max+1 blocked -> invalid YELLOW.', inputs: { age_years: 35, sex: 'M', vitals: { ...NORMAL_ADULT, sbp: 210, dbp: 201 } } },
    { category: 'validation', pathway: 'adult', why: 'Tests cross-field block DBP >= SBP (DBP=120, SBP=120) -> invalid YELLOW.', inputs: { age_years: 35, sex: 'M', vitals: { ...NORMAL_ADULT, sbp: 120, dbp: 120 } } },

    { category: 'validation', pathway: 'adult', why: 'Tests SpO2=49 hard_min-1 blocked -> invalid YELLOW.', inputs: { age_years: 35, sex: 'M', vitals: { ...NORMAL_ADULT, spo2: 49 } } },
    { category: 'validation', pathway: 'adult', why: 'Tests SpO2=50 hard_min accepted + confirm -> RED.', inputs: { age_years: 35, sex: 'M', vitals: { ...NORMAL_ADULT, spo2: 50 } } },
    { category: 'validation', pathway: 'adult', why: 'Tests SpO2=79 confirm_min-1 -> RED + confirm.', inputs: { age_years: 35, sex: 'M', vitals: { ...NORMAL_ADULT, spo2: 79 } } },
    { category: 'validation', pathway: 'adult', why: 'Tests SpO2=80 confirm_min edge -> RED without confirm.', inputs: { age_years: 35, sex: 'M', vitals: { ...NORMAL_ADULT, spo2: 80 } } },
    { category: 'validation', pathway: 'adult', why: 'Tests SpO2=100 hard_max accepted -> GREEN.', inputs: { age_years: 35, sex: 'M', vitals: { ...NORMAL_ADULT, spo2: 100 } } },
    { category: 'validation', pathway: 'adult', why: 'Tests SpO2=101 hard_max+1 blocked -> invalid YELLOW.', inputs: { age_years: 35, sex: 'M', vitals: { ...NORMAL_ADULT, spo2: 101 } } },

    { category: 'validation', pathway: 'adult', why: 'Tests temp_dc=299 hard_min-1 blocked -> invalid YELLOW.', inputs: { age_years: 35, sex: 'M', vitals: { ...NORMAL_ADULT, temp_dc: 299 } } },
    { category: 'validation', pathway: 'adult', why: 'Tests temp_dc=300 hard_min accepted + confirm -> single-3 YELLOW.', inputs: { age_years: 35, sex: 'M', vitals: { ...NORMAL_ADULT, temp_dc: 300 } } },
    { category: 'validation', pathway: 'adult', why: 'Tests temp_dc=339 confirm_min-1 -> single-3 YELLOW + confirm.', inputs: { age_years: 35, sex: 'M', vitals: { ...NORMAL_ADULT, temp_dc: 339 } } },
    { category: 'validation', pathway: 'adult', why: 'Tests temp_dc=340 confirm_min edge -> single-3 YELLOW without confirm.', inputs: { age_years: 35, sex: 'M', vitals: { ...NORMAL_ADULT, temp_dc: 340 } } },
    { category: 'validation', pathway: 'adult', why: 'Tests temp_dc=410 confirm_max edge -> NEWS2 +2 GREEN without confirm.', inputs: { age_years: 35, sex: 'M', vitals: { ...NORMAL_ADULT, temp_dc: 410 } } },
    { category: 'validation', pathway: 'adult', why: 'Tests temp_dc=411 confirm_max+1 (>41.0 C) -> doubtful reading forces YELLOW + verify_reading.', inputs: { age_years: 35, sex: 'M', vitals: { ...NORMAL_ADULT, temp_dc: 411 } } },
    { category: 'validation', pathway: 'adult', why: 'Tests temp_dc=450 hard_max accepted + confirm -> doubtful reading forces YELLOW + verify_reading.', inputs: { age_years: 35, sex: 'M', vitals: { ...NORMAL_ADULT, temp_dc: 450 } } },
    { category: 'validation', pathway: 'adult', why: 'Tests temp_dc=451 hard_max+1 blocked -> invalid YELLOW.', inputs: { age_years: 35, sex: 'M', vitals: { ...NORMAL_ADULT, temp_dc: 451 } } },

    { category: 'validation', pathway: 'adult', why: 'Tests adult RR=3 hard_min-1 blocked -> invalid YELLOW.', inputs: { age_years: 35, sex: 'M', vitals: { ...NORMAL_ADULT, resp_rate: 3 } } },
    { category: 'validation', pathway: 'adult', why: 'Tests adult RR=4 hard_min accepted + confirm -> RED.', inputs: { age_years: 35, sex: 'M', vitals: { ...NORMAL_ADULT, resp_rate: 4 } } },
    { category: 'validation', pathway: 'adult', why: 'Tests adult RR=7 confirm_min-1 -> RED + confirm.', inputs: { age_years: 35, sex: 'M', vitals: { ...NORMAL_ADULT, resp_rate: 7 } } },
    { category: 'validation', pathway: 'adult', why: 'Tests adult RR=40 confirm_max edge -> RED without confirm.', inputs: { age_years: 35, sex: 'M', vitals: { ...NORMAL_ADULT, resp_rate: 40 } } },
    { category: 'validation', pathway: 'adult', why: 'Tests adult RR=41 confirm_max+1 -> RED + confirm.', inputs: { age_years: 35, sex: 'M', vitals: { ...NORMAL_ADULT, resp_rate: 41 } } },
    { category: 'validation', pathway: 'adult', why: 'Tests adult RR=70 hard_max accepted + confirm -> RED.', inputs: { age_years: 35, sex: 'M', vitals: { ...NORMAL_ADULT, resp_rate: 70 } } },
    { category: 'validation', pathway: 'adult', why: 'Tests adult RR=71 hard_max+1 blocked -> invalid YELLOW.', inputs: { age_years: 35, sex: 'M', vitals: { ...NORMAL_ADULT, resp_rate: 71 } } },
    { category: 'validation', pathway: 'neonate', why: 'Tests neonate RR=3 hard_min-1 blocked -> invalid YELLOW.', inputs: { age_days: 7, sex: 'M', vitals: { ...NORMAL_NEONATE, resp_rate: 3 } } },
    { category: 'validation', pathway: 'neonate', why: 'Tests neonate RR=4 hard_min accepted + confirm -> doubtful reading forces YELLOW + verify_reading.', inputs: { age_days: 7, sex: 'M', vitals: { ...NORMAL_NEONATE, resp_rate: 4 } } },
    { category: 'validation', pathway: 'neonate', why: 'Tests neonate RR=7 confirm_min-1 -> doubtful reading forces YELLOW + verify_reading.', inputs: { age_days: 7, sex: 'M', vitals: { ...NORMAL_NEONATE, resp_rate: 7 } } },
    { category: 'validation', pathway: 'neonate', why: 'Tests neonate RR=8 confirm_min edge -> GREEN without confirm.', inputs: { age_days: 7, sex: 'M', vitals: { ...NORMAL_NEONATE, resp_rate: 8 } } },
  ];

  return specs.map((spec, idx) =>
    buildScenario(idx + 1, spec.category, spec.pathway, spec.why, spec.inputs),
  );
}
