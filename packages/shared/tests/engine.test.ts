import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { assertNoFloats, canonicalJsonString, sha256Hex } from '../src/canonicalJson.js';
import { getSharedPackageRoot, loadDefaultTriageRules } from '../src/nodeLoader.js';
import type { AstCondition, TriageRulesConfig } from '../src/rulesTypes.js';
import {
  evaluateTriage,
  evaluateTriageCanonical,
  fahrenheitTenthsToCelsiusTenths,
  normalize,
  parseTenthsDecimal,
} from '../src/triage/index.js';
import type { RawTriageInputs, TriageOutput } from '../src/triage/types.js';
import type { GeneratedScenario } from './boundaryGenerator.js';
import { naiveEvaluateTriage } from './naiveOracle.js';

function normalAdult(): RawTriageInputs {
  return {
    age_years: 32,
    sex: 'M',
    vitals: {
      pulse: 72,
      sbp: 120,
      dbp: 80,
      spo2: 98,
      temp_dc: 370,
      resp_rate: 16,
      consciousness: 'alert',
      on_supplemental_o2: false,
    },
    danger_signs: {},
    symptoms: [],
  };
}

function outputSignature(out: TriageOutput): string {
  return canonicalJsonString({
    level: out.level,
    urgency: out.urgency,
    primary_pathway: out.primary_pathway,
    active_pathways: out.active_pathways,
    news2_score: out.news2_score,
    fired_rule_ids: out.fired_rule_ids,
    flags: out.flags,
    hard_blocks: out.validation.hard_blocks.map((b) => b.field),
    confirm_prompts: out.validation.confirm_prompts.map((c) => c.field),
  });
}

function mutateAstNumericLeaves(cond: AstCondition, collect: Array<{ label: string; apply: (c: TriageRulesConfig) => void }>, pathPrefix: string, rootCopyFn: () => TriageRulesConfig, targetPath: (c: TriageRulesConfig) => AstCondition, ruleId: string): void {
  // Handled below via recursive path walker on deep-cloned rules object
  void cond;
  void collect;
  void pathPrefix;
  void rootCopyFn;
  void targetPath;
  void ruleId;
}
void mutateAstNumericLeaves;

describe('TS Triage Engine, Oracle Parity & Mutation Tests (T-031)', () => {
  const loaded = loadDefaultTriageRules();
  const repoRoot = resolve(getSharedPackageRoot(), '../..');
  const generatedPath = resolve(repoRoot, 'data/scenarios/boundary_generated.json');
  const scenarios = JSON.parse(readFileSync(generatedPath, 'utf-8')) as GeneratedScenario[];

  it('converts Fahrenheit to integer tenths C with exact half-up rounding and rejects invalid decimals/floats', () => {
    expect(fahrenheitTenthsToCelsiusTenths(986)).toBe(370);
    expect(fahrenheitTenthsToCelsiusTenths(1004)).toBe(380);
    expect(fahrenheitTenthsToCelsiusTenths(1008)).toBe(382);
    expect(fahrenheitTenthsToCelsiusTenths(1022)).toBe(390);
    expect(parseTenthsDecimal('100.4', 'temp_f')).toBe(1004);
    expect(parseTenthsDecimal(38.2, 'temp_c')).toBe(382);

    expect(() => parseTenthsDecimal('38.25', 'temp_c')).toThrow();
    expect(() =>
      normalize({ age_years: 30, vitals: { pulse: 72.5 } }, loaded.rules),
    ).toThrow();
  });

  it('enforces deterministic canonical JSON (UTF-8, sorted keys, no floats, agreed test vector) & deterministic field ordering', () => {
    const vector = {
      z_unicode: 'आपातकाल అత్యవసరం',
      a_nested: { b: 2, a: 1 },
      m_list: [3, true, null, 'ok'],
    };
    const canonical = canonicalJsonString(vector);
    expect(canonical).toBe(
      '{"a_nested":{"a":1,"b":2},"m_list":[3,true,null,"ok"],"z_unicode":"आपातकाल అత్యవసరం"}',
    );
    expect(sha256Hex(canonical)).toBe(
      'e90eb0a08dad0f228911bf61e505d9271374133942489d4dd02247674c52ac22',
    );
    expect(sha256Hex(canonical)).toBe(
      createHash('sha256').update(canonical, 'utf-8').digest('hex'),
    );
    expect(() => assertNoFloats({ ok: 1, bad: 1.5 })).toThrow();

    // Multi-rule adult RED + YELLOW + missing check: reasons sorted RED then YELLOW, then rule_id ascending
    const complex = evaluateTriage(
      {
        ...normalAdult(),
        sex: 'F',
        symptoms: ['epigastric_pain'],
        danger_signs: { chest_pain: 'not_sure', severe_bleeding: 'yes' },
        vitals: { ...normalAdult().vitals, spo2: 90, resp_rate: 8 },
      },
      loaded,
    );
    expect(complex.level).toBe('RED');
    expect(complex.urgency).toBe('immediate');
    expect(complex.fired_rule_ids).toEqual(
      [...complex.fired_rule_ids].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)),
    );
    expect(complex.flags).toEqual(
      [...complex.flags].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)),
    );
    const rank = { RED: 2, YELLOW: 1, GREEN: 0 };
    for (let i = 1; i < complex.reasons.length; i += 1) {
      const prev = complex.reasons[i - 1]!;
      const cur = complex.reasons[i]!;
      const prevRank = rank[prev.level];
      const curRank = rank[cur.level];
      expect(prevRank >= curRank).toBe(true);
      if (prevRank === curRank) {
        expect(prev.rule_id <= cur.rule_id).toBe(true);
      }
    }
    expect(() => assertNoFloats(complex)).not.toThrow();
    expect(evaluateTriageCanonical(normalAdult(), loaded)).toBe(
      evaluateTriageCanonical(normalAdult(), loaded),
    );
  });

  it('matches the independent naive oracle on ALL generated boundary scenarios without circularity', () => {
    expect(scenarios.length).toBeGreaterThanOrEqual(115);
    for (const s of scenarios) {
      expect(s.why.length).toBeGreaterThan(5);
      const oracle = naiveEvaluateTriage(s.inputs);
      const engine = evaluateTriage(s.inputs, loaded);
      assertNoFloats(engine);

      // Expected in file equals naive oracle
      expect(s.expected.level, `${s.id} oracle expected level`).toBe(oracle.level);
      expect(s.expected.urgency, `${s.id} oracle expected urgency`).toBe(oracle.urgency);

      // Engine agrees with naive oracle
      expect(engine.level, `${s.id} level mismatch`).toBe(oracle.level);
      expect(engine.urgency, `${s.id} urgency mismatch`).toBe(oracle.urgency);
      expect(engine.primary_pathway, `${s.id} primary_pathway`).toBe(oracle.primary_pathway);
      expect(engine.active_pathways, `${s.id} active_pathways`).toEqual(oracle.active_pathways);
      expect(engine.news2_score, `${s.id} news2_score`).toBe(oracle.news2_score);
      expect(engine.fired_rule_ids, `${s.id} fired_rule_ids`).toEqual(oracle.fired_rule_ids);
      expect(engine.flags, `${s.id} flags`).toEqual(oracle.flags);
      expect(
        engine.validation.hard_blocks.map((b) => b.field),
        `${s.id} hard_blocks`,
      ).toEqual(oracle.hard_block_fields);
      expect(
        engine.validation.confirm_prompts.map((c) => c.field),
        `${s.id} confirm_prompts`,
      ).toEqual(oracle.confirm_prompt_fields);
    }
  });

  it('mutation check: changing any single numeric threshold by ±1 breaks at least one boundary scenario', () => {
    const baseline = scenarios.map((s) => outputSignature(evaluateTriage(s.inputs, loaded)));

    const cloneRules = (): TriageRulesConfig =>
      JSON.parse(JSON.stringify(loaded.rules)) as TriageRulesConfig;

    const mutations: Array<{ name: string; mutate: (r: TriageRulesConfig) => void }> = [];

    // 1. NEWS2 table band edges (min/max)
    const tableNames = ['resp_rate', 'spo2', 'sbp', 'pulse', 'temp_dc'] as const;
    for (const tbl of tableNames) {
      loaded.rules.news2.tables[tbl].forEach((band, idx) => {
        if (band.min !== null) {
          mutations.push({
            name: `news2.tables.${tbl}[${idx}].min (${band.min} -> ${band.min + 1})`,
            mutate: (r) => {
              r.news2.tables[tbl][idx]!.min = band.min! + 1;
            },
          });
        }
        if (band.max !== null) {
          mutations.push({
            name: `news2.tables.${tbl}[${idx}].max (${band.max} -> ${band.max - 1})`,
            mutate: (r) => {
              r.news2.tables[tbl][idx]!.max = band.max! - 1;
            },
          });
        }
      });
    }

    // 2. NEWS2 aggregate mapping cutoffs
    mutations.push({
      name: 'news2.aggregate_mapping.red_min_score (7 -> 8)',
      mutate: (r) => {
        (r.news2.aggregate_mapping as { red_min_score: number }).red_min_score = 8;
      },
    });
    mutations.push({
      name: 'news2.aggregate_mapping.yellow_same_day_min (5 -> 6)',
      mutate: (r) => {
        (r.news2.aggregate_mapping as { yellow_same_day_min: number }).yellow_same_day_min = 6;
      },
    });
    mutations.push({
      name: 'news2.aggregate_mapping.yellow_same_day_max (6 -> 5)',
      mutate: (r) => {
        (r.news2.aggregate_mapping as { yellow_same_day_max: number }).yellow_same_day_max = 5;
      },
    });

    // 3. Age pathways bounds
    loaded.rules.age_pathways.primary_bands.forEach((band, idx) => {
      if (band.min_age_days !== null && band.min_age_days > 0) {
        mutations.push({
          name: `age_pathways[${idx}].min_age_days +1`,
          mutate: (r) => {
            r.age_pathways.primary_bands[idx]!.min_age_days = band.min_age_days! + 1;
          },
        });
      }
      if (band.max_age_days !== null) {
        mutations.push({
          name: `age_pathways[${idx}].max_age_days -1`,
          mutate: (r) => {
            r.age_pathways.primary_bands[idx]!.max_age_days = band.max_age_days! - 1;
          },
        });
      }
      if (band.min_months !== null && band.min_months > 0) {
        mutations.push({
          name: `age_pathways[${idx}].min_months +1`,
          mutate: (r) => {
            r.age_pathways.primary_bands[idx]!.min_months = band.min_months! + 1;
          },
        });
      }
      if (band.max_months !== null && band.max_months > 0) {
        mutations.push({
          name: `age_pathways[${idx}].max_months -1`,
          mutate: (r) => {
            r.age_pathways.primary_bands[idx]!.max_months = band.max_months! - 1;
          },
        });
      }
    });

    // 4. Validation bounds (default + neonate RR override)
    const boundKeys = ['pulse', 'sbp', 'dbp', 'spo2', 'temp_dc', 'resp_rate'] as const;
    for (const bk of boundKeys) {
      const b = loaded.rules.vital_validation.default_bounds[bk];
      mutations.push({
        name: `vital_validation.${bk}.hard_min (+1)`,
        mutate: (r) => {
          r.vital_validation.default_bounds[bk].hard_min = b.hard_min + 1;
        },
      });
      mutations.push({
        name: `vital_validation.${bk}.hard_max (-1)`,
        mutate: (r) => {
          r.vital_validation.default_bounds[bk].hard_max = b.hard_max - 1;
        },
      });
      if (b.confirm_min !== null) {
        mutations.push({
          name: `vital_validation.${bk}.confirm_min (+1)`,
          mutate: (r) => {
            r.vital_validation.default_bounds[bk].confirm_min = b.confirm_min! + 1;
          },
        });
      }
      if (b.confirm_max !== null) {
        mutations.push({
          name: `vital_validation.${bk}.confirm_max (-1)`,
          mutate: (r) => {
            r.vital_validation.default_bounds[bk].confirm_max = b.confirm_max! - 1;
          },
        });
      }
    }
    const neoRr = loaded.rules.vital_validation.pathway_overrides.neonate.resp_rate;
    mutations.push(
      {
        name: 'neonate.resp_rate.hard_min (+1)',
        mutate: (r) => {
          r.vital_validation.pathway_overrides.neonate.resp_rate.hard_min = neoRr.hard_min + 1;
        },
      },
      {
        name: 'neonate.resp_rate.hard_max (-1)',
        mutate: (r) => {
          r.vital_validation.pathway_overrides.neonate.resp_rate.hard_max = neoRr.hard_max - 1;
        },
      },
      {
        name: 'neonate.resp_rate.confirm_min (+1)',
        mutate: (r) => {
          r.vital_validation.pathway_overrides.neonate.resp_rate.confirm_min =
            neoRr.confirm_min! + 1;
        },
      },
      {
        name: 'neonate.resp_rate.confirm_max (-1)',
        mutate: (r) => {
          r.vital_validation.pathway_overrides.neonate.resp_rate.confirm_max =
            neoRr.confirm_max! - 1;
        },
      },
    );

    // 5. Missing data & confirm prompt rule
    mutations.push({
      name: 'missing_data.multiple_critical_missing_min_count (2 -> 3)',
      mutate: (r) => {
        r.missing_data.multiple_critical_missing_min_count = 3;
      },
    });
    mutations.push({
      name: 'vital_validation.confirm_prompt_rule.min_level (YELLOW -> GREEN)',
      mutate: (r) => {
        r.vital_validation.confirm_prompt_rule.min_level = 'GREEN';
      },
    });

    // 6. Active AST rule numeric thresholds (walks AST tree by JSON path)
    function collectAstNumericMutations(cond: AstCondition, getCond: (r: TriageRulesConfig) => AstCondition, prefix: string): void {
      if (cond.op === 'lt' || cond.op === 'lte' || cond.op === 'gt' || cond.op === 'gte') {
        if (typeof cond.value === 'number') {
          const delta = cond.op === 'lt' || cond.op === 'lte' ? -1 : 1;
          mutations.push({
            name: `${prefix}.${cond.field}(${cond.op} ${cond.value} -> ${cond.value + delta})`,
            mutate: (r) => {
              const target = getCond(r) as { value: number };
              target.value = cond.value as number + delta;
            },
          });
        }
      } else if (cond.op === 'between') {
        mutations.push({
          name: `${prefix}.${cond.field}(between ${cond.min}..${cond.max} -> min+1)`,
          mutate: (r) => {
            const target = getCond(r) as { min: number };
            target.min = cond.min + 1;
          },
        });
      } else if (cond.op === 'and' || cond.op === 'or') {
        cond.conditions.forEach((sub, subIdx) => {
          collectAstNumericMutations(
            sub,
            (r) => (getCond(r) as { conditions: AstCondition[] }).conditions[subIdx]!,
            `${prefix}.${cond.op}[${subIdx}]`,
          );
        });
      } else if (cond.op === 'not') {
        collectAstNumericMutations(
          cond.condition,
          (r) => (getCond(r) as { condition: AstCondition }).condition,
          `${prefix}.not`,
        );
      }
    }

    loaded.rules.rules.forEach((rule, idx) => {
      if (!rule.active) return;
      // Skip child_fast_breathing age < 2 / between 2..11 / 12..59 inner bounds? No — let's check if age boundaries exist for them!
      collectAstNumericMutations(rule.condition, (r) => r.rules[idx]!.condition, rule.id);
    });
    collectAstNumericMutations(
      loaded.rules.age_pathways.maternal_overlay.condition,
      (r) => r.age_pathways.maternal_overlay.condition,
      'maternal_overlay',
    );

    expect(mutations.length).toBeGreaterThanOrEqual(80);
    const survivors: string[] = [];

    for (const m of mutations) {
      const mutatedRules = cloneRules();
      m.mutate(mutatedRules);
      const mutatedLoaded = { rules: mutatedRules, rulesHash: loaded.rulesHash };
      const changed = scenarios.some((s, i) => {
        try {
          const sig = outputSignature(evaluateTriage(s.inputs, mutatedLoaded));
          return sig !== baseline[i];
        } catch {
          return true;
        }
      });
      if (!changed) {
        survivors.push(m.name);
      }
    }

    expect(survivors, `Surviving mutations: ${survivors.join(', ')}`).toEqual([]);
  });

  it('enforces Stage B upgrade-only invariant and ignores inactive proposed_additions', () => {
    const base = normalAdult();
    const stageBNoDowngrade = evaluateTriage(
      {
        ...base,
        danger_signs: { chest_pain: 'yes' },
        stage: 'B',
        ml_result: { level_hint: 'GREEN', probability: 0.05 },
      },
      loaded,
    );
    expect(stageBNoDowngrade.level).toBe('RED');
    expect(stageBNoDowngrade.urgency).toBe('immediate');

    // Proposed addition ID must NOT fire when passed as danger sign
    const proposedTest = evaluateTriage(
      {
        ...base,
        sex: 'F',
        is_pregnant: true,
        danger_signs: { proposed_maternal_foul_discharge: 'yes' },
      },
      loaded,
    );
    expect(proposedTest.level).toBe('GREEN');
  });

  it('matches canonical rule IDs/thresholds and reads all rules from config with zero hardcoded thresholds', () => {
    const spo2Rule = loaded.rules.rules.find((r) => r.id === 'adult_hard_red_spo2_le_91');
    expect(spo2Rule?.condition).toEqual({ op: 'lte', field: 'vitals.spo2', value: 91 });
    expect(loaded.rules.news2.aggregate_mapping.red_min_score).toBe(7);
    expect(loaded.rules.news2.tables.spo2[0]).toEqual({ min: null, max: 91, points: 3 });

    // Exact adult scenario verification: 35y F, SpO2 89, RR 26, SBP 88, Temp 38.5 C, Pulse 115, severe_breathing_difficulty
    const exactAdult = evaluateTriage(
      {
        age_years: 35,
        sex: 'F',
        vitals: {
          spo2: 89,
          resp_rate: 26,
          sbp: 88,
          temp_c: 38.5,
          pulse: 115,
          consciousness: 'alert',
          on_supplemental_o2: false,
        },
        symptoms: ['breathing_difficulty'],
        danger_signs: { severe_breathing_difficulty: 'yes' },
      },
      loaded,
    );
    expect(exactAdult.level).toBe('RED');
    expect(exactAdult.news2_score).toBe(12);
    expect(exactAdult.fired_rule_ids).toEqual([
      'adult_hard_red_rr_le_8_or_ge_25',
      'adult_hard_red_sbp_le_90',
      'adult_hard_red_spo2_le_91',
      'news2_ge_7',
      'news2_single_param_3',
      'severe_breathing_difficulty',
    ]);

    // Mutate cloned rules config: rename rule ID + move SpO2 threshold from 91 -> 85 and confirm engine follows config, not hardcoded numbers
    const cloned = JSON.parse(JSON.stringify(loaded.rules)) as TriageRulesConfig;
    const targetRule = cloned.rules.find((r) => r.id === 'adult_hard_red_spo2_le_91')!;
    targetRule.id = 'renamed_spo2_rule_lt_86';
    (targetRule.condition as { value: number }).value = 85;
    cloned.news2.tables.spo2[0]!.max = 85;
    cloned.news2.tables.spo2[1]!.min = 86;

    const customLoaded = { rules: cloned, rulesHash: loaded.rulesHash };
    const at89 = evaluateTriage(
      { ...normalAdult(), vitals: { ...normalAdult().vitals, spo2: 89 } },
      customLoaded,
    );
    expect(at89.fired_rule_ids).not.toContain('adult_hard_red_spo2_le_91');
    expect(at89.fired_rule_ids).not.toContain('renamed_spo2_rule_lt_86');

    const at84 = evaluateTriage(
      { ...normalAdult(), vitals: { ...normalAdult().vitals, spo2: 84 } },
      customLoaded,
    );
    expect(at84.fired_rule_ids).toContain('renamed_spo2_rule_lt_86');
    expect(at84.level).toBe('RED');

    // Assert engine TS sources never reference stale/wrong rule ID literals
    for (const file of ['ast.ts', 'engine.ts', 'layers.ts', 'normalize.ts', 'validate.ts']) {
      const src = readFileSync(resolve(getSharedPackageRoot(), 'src/triage', file), 'utf-8');
      expect(src).not.toMatch(/le_90|news2_aggregate_7_plus|adult_hard_red_/);
    }
  });
});
