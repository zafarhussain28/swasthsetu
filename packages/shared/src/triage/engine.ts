import { assertNoFloats, canonicalJsonString } from '../canonicalJson.js';
import type { LoadedTriageRules, TriageLevel } from '../rulesTypes.js';
import {
  computeNews2Tables,
  evaluateHardRules,
  evaluateMissingData,
  evaluatePathwayScore,
  maxLevel,
} from './layers.js';
import { normalize } from './normalize.js';
import {
  TRIAGE_ENGINE_VERSION,
  type LayerEvaluation,
  type NormalizedTriageInput,
  type RawTriageInputs,
  type TriageOutput,
  type TriageReason,
} from './types.js';
import { validate } from './validate.js';

const LEVEL_RANK: Readonly<Record<TriageLevel, number>> = {
  GREEN: 0,
  YELLOW: 1,
  RED: 2,
};

function evaluateStageB(normalized: NormalizedTriageInput): LayerEvaluation {
  if (normalized.stage !== 'B') {
    return { level: 'GREEN', reasons: [], flags: [], firedRuleIds: [] };
  }
  let level: TriageLevel = 'GREEN';
  const reasons: TriageReason[] = [];
  const firedRuleIds: string[] = [];

  for (const hit of normalized.phraseHits) {
    const ruleId = `stage_b_phrase_${hit.danger_sign_id}`;
    level = maxLevel(level, hit.level_hint);
    firedRuleIds.push(ruleId);
    reasons.push({
      rule_id: ruleId,
      reason_key: 'triage.reason.stage_b_phrase_hit',
      level: hit.level_hint,
      layer: 'stage_b',
      params: { danger_sign: hit.danger_sign_id },
    });
  }

  if (normalized.mlResult !== null) {
    const ruleId = 'stage_b_ml_upgrade';
    level = maxLevel(level, normalized.mlResult.level_hint);
    firedRuleIds.push(ruleId);
    reasons.push({
      rule_id: ruleId,
      reason_key: 'triage.reason.stage_b_ml_upgrade',
      level: normalized.mlResult.level_hint,
      layer: 'stage_b',
      params: {},
    });
  }

  return { level, reasons, flags: [], firedRuleIds };
}

function asciiCmp(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function levelToUrgency(level: TriageLevel): 'none' | 'same_day' | 'immediate' {
  if (level === 'RED') return 'immediate';
  if (level === 'YELLOW') return 'same_day';
  return 'none';
}

function sortReasons(reasons: readonly TriageReason[]): TriageReason[] {
  const seen = new Set<string>();
  const deduped: TriageReason[] = [];
  for (const r of reasons) {
    const sig = `${r.rule_id}|${r.reason_key}|${canonicalJsonString(r.params)}`;
    if (!seen.has(sig)) {
      seen.add(sig);
      deduped.push(r);
    }
  }
  return deduped.sort((a, b) => {
    const rankDiff = LEVEL_RANK[b.level] - LEVEL_RANK[a.level];
    if (rankDiff !== 0) return rankDiff;
    const ruleDiff = asciiCmp(a.rule_id, b.rule_id);
    if (ruleDiff !== 0) return ruleDiff;
    const keyDiff = asciiCmp(a.reason_key, b.reason_key);
    if (keyDiff !== 0) return keyDiff;
    const layerDiff = asciiCmp(a.layer, b.layer);
    if (layerDiff !== 0) return layerDiff;
    return asciiCmp(canonicalJsonString(a.params), canonicalJsonString(b.params));
  });
}

export function evaluateTriage(inputs: RawTriageInputs, loaded: LoadedTriageRules): TriageOutput {
  const { rules, rulesHash } = loaded;
  const normalized = normalize(inputs, rules);
  const validated = validate(normalized, rules);
  const activeSet = new Set(normalized.activePathways);
  const news2Eval =
    activeSet.has('adult') || activeSet.has('maternal') || activeSet.has('older_child')
      ? computeNews2Tables(validated.effectiveVitals, rules)
      : { breakdown: {}, totalScore: 0, anyScore3: false };

  const hardEval = evaluateHardRules(normalized, validated, news2Eval, rules);
  const pathwayEval = evaluatePathwayScore(normalized, news2Eval, rules);
  const missingEval = evaluateMissingData(normalized, validated, news2Eval, rules);
  const stageBEval = evaluateStageB(normalized);

  let finalLevel: TriageLevel = 'GREEN';
  for (const layerEval of [hardEval, pathwayEval.evaluation, missingEval, stageBEval]) {
    finalLevel = maxLevel(finalLevel, layerEval.level);
  }

  const allReasons = sortReasons([
    ...hardEval.reasons,
    ...pathwayEval.evaluation.reasons,
    ...missingEval.reasons,
    ...stageBEval.reasons,
  ]);

  const firedRuleIds = Array.from(
    new Set([
      ...hardEval.firedRuleIds,
      ...pathwayEval.evaluation.firedRuleIds,
      ...missingEval.firedRuleIds,
      ...stageBEval.firedRuleIds,
    ]),
  ).sort(asciiCmp);

  const flags = Array.from(
    new Set([
      ...hardEval.flags,
      ...pathwayEval.evaluation.flags,
      ...missingEval.flags,
      ...stageBEval.flags,
    ]),
  ).sort(asciiCmp);

  const hardBlocksSorted = [...validated.hardBlocks].sort((a, b) => asciiCmp(a.field, b.field));
  const confirmPromptsSorted = [...validated.confirmPrompts].sort((a, b) =>
    asciiCmp(a.field, b.field),
  );

  return {
    level: finalLevel,
    urgency: levelToUrgency(finalLevel),
    primary_pathway: normalized.primaryPathway,
    active_pathways: normalized.activePathways,
    news2_score: pathwayEval.news2Score,
    news2_breakdown: pathwayEval.news2Breakdown,
    any_news2_score_3: news2Eval.anyScore3,
    fired_rule_ids: firedRuleIds,
    reasons: allReasons,
    flags,
    validation: {
      hard_blocks: hardBlocksSorted,
      confirm_prompts: confirmPromptsSorted,
    },
    engine_version: TRIAGE_ENGINE_VERSION,
    rules_version: rules.version,
    rules_hash: rulesHash,
    stage: normalized.stage,
  };
}

export function evaluateTriageCanonical(inputs: RawTriageInputs, loaded: LoadedTriageRules): string {
  const output = evaluateTriage(inputs, loaded);
  assertNoFloats(output);
  return canonicalJsonString(output);
}
