import {
  computeRulesHash,
  evaluateTriage,
  normalize,
  type LoadedTriageRules,
  type Pathway,
  type RawTriageInputs,
  type TriageOutput,
  type TriageRulesConfig,
} from '@swasthsetu/shared';
import rawRulesJson from '../../../../../../packages/shared/triage_rules.v1.json';

export const TRIAGE_RULES = rawRulesJson as TriageRulesConfig;
export const TRIAGE_RULES_HASH = computeRulesHash(TRIAGE_RULES);
export const LOADED_TRIAGE_RULES: LoadedTriageRules = {
  rules: TRIAGE_RULES,
  rulesHash: TRIAGE_RULES_HASH,
};

export function getActivePathwaysLocal(raw: RawTriageInputs): readonly Pathway[] {
  return normalize(raw, TRIAGE_RULES).activePathways;
}

export function evaluateStageALocal(raw: RawTriageInputs): TriageOutput {
  return evaluateTriage({ ...raw, stage: 'A' }, LOADED_TRIAGE_RULES);
}
