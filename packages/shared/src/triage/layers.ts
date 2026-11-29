import type { TriageLevel, TriageRulesConfig } from '../rulesTypes.js';
import { evaluateAst } from './ast.js';
import type {
  EffectiveVitals,
  LayerEvaluation,
  News2Evaluation,
  NormalizedTriageInput,
  TriageLayer,
  TriageReason,
  ValidationResult,
} from './types.js';

const LEVEL_RANK: Readonly<Record<TriageLevel, number>> = {
  GREEN: 0,
  YELLOW: 1,
  RED: 2,
};

export function maxLevel(a: TriageLevel, b: TriageLevel): TriageLevel {
  return LEVEL_RANK[a] >= LEVEL_RANK[b] ? a : b;
}

function scoreIntegerBands(
  value: number | null,
  bands: readonly { min: number | null; max: number | null; points: 0 | 1 | 2 | 3 }[],
  field: string,
): number {
  if (value === null) {
    return 0;
  }
  for (const band of bands) {
    const minOk = band.min === null || value >= band.min;
    const maxOk = band.max === null || value <= band.max;
    if (minOk && maxOk) {
      return band.points;
    }
  }
  throw new Error(`NEWS2 band gap for '${field}' at value=${value}`);
}

export function computeNews2Tables(
  vitals: EffectiveVitals,
  rules: TriageRulesConfig,
): News2Evaluation {
  const { tables } = rules.news2;
  const respRate = scoreIntegerBands(vitals.resp_rate, tables.resp_rate, 'resp_rate');
  const spo2 = scoreIntegerBands(vitals.spo2, tables.spo2, 'spo2');
  const o2Entry = tables.on_supplemental_o2.find((e) => e.value === vitals.on_supplemental_o2);
  const o2 = o2Entry ? o2Entry.points : 0;
  const sbp = scoreIntegerBands(vitals.sbp, tables.sbp, 'sbp');
  const pulse = scoreIntegerBands(vitals.pulse, tables.pulse, 'pulse');
  let consciousness = 0;
  if (vitals.consciousness !== null) {
    const cEntry = tables.consciousness.find((e) => e.values.includes(vitals.consciousness!));
    consciousness = cEntry ? cEntry.points : 0;
  }
  const tempDc = scoreIntegerBands(vitals.temp_dc, tables.temp_dc, 'temp_dc');

  const breakdown: Record<string, number> = {
    consciousness,
    on_supplemental_o2: o2,
    pulse,
    resp_rate: respRate,
    sbp,
    spo2,
    temp_dc: tempDc,
  };
  const totalScore = respRate + spo2 + o2 + sbp + pulse + consciousness + tempDc;
  const anyScore3 = Object.values(breakdown).some((pts) => pts === 3);

  return { breakdown, totalScore, anyScore3 };
}

function resolveExplainParams(
  paramNames: readonly string[],
  vitals: EffectiveVitals,
): Record<string, string | number> {
  const params: Record<string, string | number> = {};
  for (const name of paramNames) {
    if (name === 'vitals.pulse' && vitals.pulse !== null) params['pulse'] = vitals.pulse;
    else if (name === 'vitals.sbp' && vitals.sbp !== null) params['sbp'] = vitals.sbp;
    else if (name === 'vitals.dbp' && vitals.dbp !== null) params['dbp'] = vitals.dbp;
    else if (name === 'vitals.spo2' && vitals.spo2 !== null) params['spo2'] = vitals.spo2;
    else if (name === 'vitals.temp_dc' && vitals.temp_dc !== null) params['temp_dc'] = vitals.temp_dc;
    else if (name === 'vitals.resp_rate' && vitals.resp_rate !== null) params['resp_rate'] = vitals.resp_rate;
    else if (name === 'vitals.consciousness' && vitals.consciousness !== null)
      params['consciousness'] = vitals.consciousness;
  }
  return params;
}

export function evaluateHardRules(
  normalized: NormalizedTriageInput,
  validated: ValidationResult,
  news2Eval: News2Evaluation,
  rules: TriageRulesConfig,
): LayerEvaluation {
  let level: TriageLevel = 'GREEN';
  const reasons: TriageReason[] = [];
  const firedRuleIds: string[] = [];
  const activeSet = new Set(normalized.activePathways);
  const ctx = {
    normalized,
    effectiveVitals: validated.effectiveVitals,
    anyNews2Score3: news2Eval.anyScore3,
  };

  for (const sign of rules.danger_signs) {
    if (!sign.active) continue;
    if (!sign.pathways.some((p) => activeSet.has(p))) continue;
    if (normalized.dangerSigns[sign.id] !== 'yes') continue;

    level = maxLevel(level, sign.level);
    firedRuleIds.push(sign.id);
    reasons.push({
      rule_id: sign.id,
      reason_key: sign.reason_key,
      level: sign.level,
      layer: 'danger_sign',
      params: {},
    });
  }

  for (const rule of rules.rules) {
    if (!rule.active) continue;
    if (!rule.pathways.some((p) => activeSet.has(p))) continue;
    if (!evaluateAst(rule.condition, ctx)) continue;

    const layer: TriageLayer = rule.category === 'atypical' ? 'atypical' : 'hard_rule';
    level = maxLevel(level, rule.level);
    firedRuleIds.push(rule.id);
    reasons.push({
      rule_id: rule.id,
      reason_key: rule.reason_key,
      level: rule.level,
      layer,
      params: resolveExplainParams(rule.explain_params, validated.effectiveVitals),
    });
  }

  return { level, reasons, flags: [], firedRuleIds };
}

export function evaluatePathwayScore(
  normalized: NormalizedTriageInput,
  news2Eval: News2Evaluation,
  rules: TriageRulesConfig,
): { evaluation: LayerEvaluation; news2Score: number | null; news2Breakdown: Readonly<Record<string, number>> | null } {
  let level: TriageLevel = 'GREEN';
  const reasons: TriageReason[] = [];
  const flags: string[] = [];
  const firedRuleIds: string[] = [];
  const activeSet = new Set(normalized.activePathways);

  if (activeSet.has('adult')) {
    const mapping = rules.news2.aggregate_mapping;
    const total = news2Eval.totalScore;
    if (total >= mapping.red_min_score) {
      level = maxLevel(level, 'RED');
      firedRuleIds.push('news2_ge_7');
      reasons.push({
        rule_id: 'news2_ge_7',
        reason_key: mapping.red_reason_key,
        level: 'RED',
        layer: 'pathway',
        params: { news2_score: total },
      });
    } else if (total >= mapping.yellow_same_day_min && total <= mapping.yellow_same_day_max) {
      level = maxLevel(level, 'YELLOW');
      flags.push(mapping.yellow_same_day_flag);
      firedRuleIds.push('news2_5_6');
      reasons.push({
        rule_id: 'news2_5_6',
        reason_key: mapping.yellow_same_day_reason_key,
        level: 'YELLOW',
        layer: 'pathway',
        params: { news2_score: total },
      });
    }
    if (news2Eval.anyScore3) {
      level = maxLevel(level, mapping.single_param_min_level);
      firedRuleIds.push('news2_single_param_3');
      reasons.push({
        rule_id: 'news2_single_param_3',
        reason_key: mapping.single_param_reason_key,
        level: mapping.single_param_min_level,
        layer: 'pathway',
        params: {},
      });
    }
    return {
      evaluation: { level, reasons, flags, firedRuleIds },
      news2Score: total,
      news2Breakdown: news2Eval.breakdown,
    };
  }

  if (activeSet.has('older_child') && news2Eval.anyScore3) {
    const minLvl = rules.older_child_policy.single3_min_level;
    level = maxLevel(level, minLvl);
    firedRuleIds.push('older_child_single3_yellow');
    reasons.push({
      rule_id: 'older_child_single3_yellow',
      reason_key: rules.older_child_policy.single3_reason_key,
      level: minLvl,
      layer: 'pathway',
      params: {},
    });
  }

  return {
    evaluation: { level, reasons, flags, firedRuleIds },
    news2Score: null,
    news2Breakdown: null,
  };
}

export function evaluateMissingData(
  normalized: NormalizedTriageInput,
  validated: ValidationResult,
  news2Eval: News2Evaluation,
  rules: TriageRulesConfig,
): LayerEvaluation {
  let level: TriageLevel = 'GREEN';
  const reasons: TriageReason[] = [];
  const flags: string[] = [];
  const firedRuleIds: string[] = [];
  const activeSet = new Set(normalized.activePathways);
  const { missing_data: md } = rules;

  const requiredVitals = new Set<string>();
  const criticalVitals = new Set<string>();
  for (const pathway of normalized.activePathways) {
    const spec = rules.required_vitals_by_pathway[pathway];
    for (const v of spec.required_vitals) requiredVitals.add(v);
    for (const v of spec.critical_vitals) criticalVitals.add(v);
  }

  const orderedFields = ['pulse', 'sbp', 'dbp', 'spo2', 'temp_dc', 'resp_rate', 'consciousness'] as const;
  const invalidSet = new Set(validated.invalidFields);
  for (const block of validated.hardBlocks) {
    const ruleId = `invalid_vital_${block.field}`;
    level = maxLevel(level, md.missing_required_vital_level);
    firedRuleIds.push(ruleId);
    reasons.push({
      rule_id: ruleId,
      reason_key: block.reason_key,
      level: md.missing_required_vital_level,
      layer: 'validation',
      params: { field: block.field },
    });
  }

  for (const field of orderedFields) {
    if (!requiredVitals.has(field)) continue;
    if (validated.effectiveVitals[field] === null && !invalidSet.has(field)) {
      const ruleId = `missing_required_${field}`;
      level = maxLevel(level, md.missing_required_vital_level);
      firedRuleIds.push(ruleId);
      reasons.push({
        rule_id: ruleId,
        reason_key: md.missing_required_vital_reason_key,
        level: md.missing_required_vital_level,
        layer: 'missing_data',
        params: { field },
      });
    }
  }

  let missingCriticalCount = 0;
  for (const field of orderedFields) {
    if (criticalVitals.has(field) && validated.effectiveVitals[field] === null) {
      missingCriticalCount += 1;
    }
  }
  const hasAnyClinicalComplaint =
    normalized.symptoms.length > 0 ||
    normalized.dangerSignsYes.length > 0 ||
    normalized.dangerSignsNotSure.length > 0;

  if (missingCriticalCount >= md.multiple_critical_missing_min_count && hasAnyClinicalComplaint) {
    level = maxLevel(level, md.multiple_critical_missing_level);
    flags.push(md.multiple_critical_missing_flag);
    firedRuleIds.push('multiple_critical_vitals_missing');
    reasons.push({
      rule_id: 'multiple_critical_vitals_missing',
      reason_key: md.multiple_critical_missing_reason_key,
      level: md.multiple_critical_missing_level,
      layer: 'missing_data',
      params: { count: missingCriticalCount },
    });
  }

  const ctx = {
    normalized,
    effectiveVitals: validated.effectiveVitals,
    anyNews2Score3: news2Eval.anyScore3,
  };

  for (const sign of rules.danger_signs) {
    if (!sign.active) continue;
    if (!sign.pathways.some((p) => activeSet.has(p))) continue;
    if (normalized.dangerSigns[sign.id] !== 'not_sure') continue;

    flags.push(`${md.not_sure_re_ask_flag_prefix}${sign.id}`);
    const linkedAbnormal =
      sign.level === 'RED' &&
      sign.linked_vital_condition !== null &&
      evaluateAst(sign.linked_vital_condition, ctx);

    if (linkedAbnormal) {
      const ruleId = `not_sure_escalated_${sign.id}`;
      level = maxLevel(level, md.not_sure_escalate_level);
      firedRuleIds.push(ruleId);
      reasons.push({
        rule_id: ruleId,
        reason_key: md.not_sure_escalated_reason_key,
        level: md.not_sure_escalate_level,
        layer: 'missing_data',
        params: { danger_sign: sign.id },
      });
    } else {
      const ruleId = `not_sure_${sign.id}`;
      level = maxLevel(level, md.not_sure_default_level);
      firedRuleIds.push(ruleId);
      reasons.push({
        rule_id: ruleId,
        reason_key: md.not_sure_default_reason_key,
        level: md.not_sure_default_level,
        layer: 'missing_data',
        params: { danger_sign: sign.id },
      });
    }
  }

  if (validated.confirmPrompts.length > 0) {
    const confirmRule = rules.vital_validation.confirm_prompt_rule;
    flags.push(confirmRule.flag);
    level = maxLevel(level, confirmRule.min_level);
    for (const prompt of validated.confirmPrompts) {
      flags.push(`confirm:${prompt.field}`);
      const ruleId = `confirm_verify_${prompt.field}`;
      firedRuleIds.push(ruleId);
      reasons.push({
        rule_id: ruleId,
        reason_key: confirmRule.reason_key,
        level: confirmRule.min_level,
        layer: 'validation',
        params: { field: prompt.field },
      });
    }
  }

  return { level, reasons, flags, firedRuleIds };
}
