import { describe, expect, it } from 'vitest';
import { assertNoFloats } from '../src/canonicalJson.js';
import { loadDefaultTriageRules } from '../src/nodeLoader.js';
import type { ConsciousnessLevel, DangerSignAnswer, Sex, TriageLevel } from '../src/rulesTypes.js';
import { evaluateTriage } from '../src/triage/engine.js';
import {
  computeNews2Tables,
  evaluateHardRules,
  evaluateMissingData,
  evaluatePathwayScore,
} from '../src/triage/layers.js';
import { normalize } from '../src/triage/normalize.js';
import type { RawTriageInputs } from '../src/triage/types.js';
import { validate } from '../src/triage/validate.js';

const RANK: Readonly<Record<TriageLevel, number>> = { GREEN: 0, YELLOW: 1, RED: 2 };

/** Deterministic xorshift32 PRNG so 10k-case runs are 100% reproducible. */
function makePrng(seed = 26133): () => number {
  let state = seed >>> 0;
  return () => {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    return (state >>> 0) / 4294967296;
  };
}

function randInt(rng: () => number, min: number, max: number): number {
  return min + Math.floor(rng() * (max - min + 1));
}

function pick<T>(rng: () => number, arr: readonly T[]): T {
  return arr[Math.floor(rng() * arr.length)]!;
}

const CONSCIOUSNESS: readonly ConsciousnessLevel[] = [
  'alert',
  'new_confusion',
  'voice',
  'pain',
  'unresponsive',
];
const SEXES: readonly Sex[] = ['M', 'F', 'O', 'U'];
const SYMPTOMS = [
  'fever',
  'cough',
  'chest_pain',
  'severe_headache',
  'vision_change',
  'breathlessness',
  'confusion',
  'epigastric_pain',
  'nausea',
  'fatigue',
  'drowsy',
] as const;
const DANGER_SIGNS = [
  'chest_pain',
  'severe_breathing_difficulty',
  'unconscious',
  'seizure',
  'snakebite',
  'fever_gt_3_days',
  'maternal_vaginal_bleeding',
  'maternal_severe_hypertension',
  'child_unable_to_drink_breastfeed',
  'neonate_not_feeding',
] as const;
const LEVELS: readonly TriageLevel[] = ['GREEN', 'YELLOW', 'RED'];

function generateRandomInputs(rng: () => number): RawTriageInputs {
  const bucket = randInt(rng, 0, 3);
  const ageFields =
    bucket === 0
      ? { age_days: randInt(rng, 0, 28) }
      : bucket === 1
        ? { age_months: randInt(rng, 1, 59) }
        : bucket === 2
          ? { age_years: randInt(rng, 5, 15) }
          : { age_years: randInt(rng, 16, 85) };

  const sex = pick(rng, SEXES);
  const isPregnant = sex === 'F' && bucket >= 2 && rng() < 0.25;
  const postpartumWeeks = sex === 'F' && bucket >= 2 && !isPregnant && rng() < 0.2 ? randInt(rng, 0, 10) : null;

  const maybeNull = <T>(val: T): T | null => (rng() < 0.12 ? null : val);
  const sbpVal = randInt(rng, 45, 250);
  const dbpVal = rng() < 0.15 ? randInt(rng, 25, 150) : Math.max(25, sbpVal - randInt(rng, 10, 60));

  const symptoms = SYMPTOMS.filter(() => rng() < 0.18);
  const ds: Record<string, DangerSignAnswer> = {};
  for (const id of DANGER_SIGNS) {
    const r = rng();
    if (r < 0.08) ds[id] = 'yes';
    else if (r < 0.15) ds[id] = 'not_sure';
    else if (r < 0.4) ds[id] = 'no';
  }

  return {
    ...ageFields,
    sex,
    is_pregnant: isPregnant,
    postpartum_weeks: postpartumWeeks,
    known_conditions: rng() < 0.2 ? ['diabetes'] : [],
    vitals: {
      pulse: maybeNull(randInt(rng, 25, 200)),
      sbp: maybeNull(sbpVal),
      dbp: maybeNull(dbpVal),
      spo2: maybeNull(randInt(rng, 60, 100)),
      temp_dc: maybeNull(randInt(rng, 320, 420)),
      resp_rate: maybeNull(randInt(rng, 5, 85)),
      consciousness: maybeNull(pick(rng, CONSCIOUSNESS)),
      on_supplemental_o2: rng() < 0.15,
    },
    symptoms,
    danger_signs: ds,
  };
}

describe('Triage Property Tests — 10,000 random cases (T-035)', () => {
  const loaded = loadDefaultTriageRules();

  it('enforces fusion monotonicity, Stage B >= Stage A, additive-evidence monotonicity, and zero-float output across 10,000 cases', () => {
    const rng = makePrng(26133);
    const TOTAL = 10000;

    for (let i = 0; i < TOTAL; i += 1) {
      const inputs = generateRandomInputs(rng);
      const norm = normalize(inputs, loaded.rules);
      const val = validate(norm, loaded.rules);
      const activeSet = new Set(norm.activePathways);
      const n2 =
        activeSet.has('adult') || activeSet.has('maternal') || activeSet.has('older_child')
          ? computeNews2Tables(val.effectiveVitals, loaded.rules)
          : { breakdown: {}, totalScore: 0, anyScore3: false };

      const hard = evaluateHardRules(norm, val, n2, loaded.rules);
      const pathway = evaluatePathwayScore(norm, n2, loaded.rules);
      const missing = evaluateMissingData(norm, val, n2, loaded.rules);
      const stageA = evaluateTriage(inputs, loaded);

      assertNoFloats(stageA);

      // 1. Final level >= every component layer
      expect(RANK[stageA.level] >= RANK[hard.level]).toBe(true);
      expect(RANK[stageA.level] >= RANK[pathway.evaluation.level]).toBe(true);
      expect(RANK[stageA.level] >= RANK[missing.level]).toBe(true);

      // 2. Urgency matches level strictly
      expect(stageA.urgency).toBe(
        stageA.level === 'RED' ? 'immediate' : stageA.level === 'YELLOW' ? 'same_day' : 'none',
      );

      // 3. Stage B never lowers Stage A
      const stageB = evaluateTriage(
        {
          ...inputs,
          stage: 'B',
          phrase_hits: rng() < 0.5 ? [{ danger_sign_id: 'chest_pain', level_hint: pick(rng, LEVELS) }] : [],
          ml_result: { level_hint: pick(rng, LEVELS), probability: 50 },
        },
        loaded,
      );
      expect(RANK[stageB.level] >= RANK[stageA.level]).toBe(true);

      // 4. Adding a positive danger sign ('yes') never lowers severity
      const extraDsId = pick(rng, DANGER_SIGNS);
      const withDangerSign = evaluateTriage(
        {
          ...inputs,
          danger_signs: { ...(inputs.danger_signs ?? {}), [extraDsId]: 'yes' },
        },
        loaded,
      );
      expect(RANK[withDangerSign.level] >= RANK[stageA.level]).toBe(true);

      // 5. Adding a symptom to an existing intake never lowers severity
      const extraSym = pick(rng, SYMPTOMS);
      const withSymptom = evaluateTriage(
        {
          ...inputs,
          symptoms: [...(inputs.symptoms ?? []), extraSym],
        },
        loaded,
      );
      expect(RANK[withSymptom.level] >= RANK[stageA.level]).toBe(true);
    }
  }, 30_000);
});
