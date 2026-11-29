import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { canonicalJsonString, sha256Hex } from '../src/canonicalJson.js';
import { loadDefaultTriageRules, loadReasonKeysManifest } from '../src/nodeLoader.js';
import type { AgePathway, IntegerBand } from '../src/rulesTypes.js';

const VALID_REVIEW_STATUSES = new Set(['pending', 'approved', 'changed', 'rejected']);

function collectReviewStatuses(node: unknown, path: string, out: Array<{ path: string; status: string }>): void {
  if (Array.isArray(node)) {
    node.forEach((item, idx) => collectReviewStatuses(item, `${path}[${idx}]`, out));
    return;
  }
  if (node && typeof node === 'object') {
    const rec = node as Record<string, unknown>;
    if ('clinician_review' in rec) {
      out.push({ path, status: String(rec['clinician_review']) });
    }
    for (const [k, v] of Object.entries(rec)) {
      if (v && typeof v === 'object') {
        collectReviewStatuses(v, `${path}.${k}`, out);
      }
    }
  }
}

function collectReasonKeys(node: unknown, out: Set<string>): void {
  if (Array.isArray(node)) {
    for (const item of node) collectReasonKeys(item, out);
    return;
  }
  if (node && typeof node === 'object') {
    for (const [k, v] of Object.entries(node as Record<string, unknown>)) {
      if ((k === 'reason_key' || k.endsWith('_reason_key')) && typeof v === 'string') {
        out.add(v);
      } else {
        collectReasonKeys(v, out);
      }
    }
  }
}

function assertIntegerDomainComplete(
  bands: readonly IntegerBand[],
  domainMin: number,
  domainMax: number,
  label: string,
): void {
  for (let x = domainMin; x <= domainMax; x += 1) {
    const matches = bands.filter(
      (b) => (b.min === null || x >= b.min) && (b.max === null || x <= b.max),
    );
    expect(matches.length, `${label} value ${x} should match exactly 1 band`).toBe(1);
  }
}

describe('triage_rules.v1.json validation & completeness (T-030)', () => {
  const { rules, rulesHash } = loadDefaultTriageRules();
  const reasonManifest = loadReasonKeysManifest();

  it('validates against triage_rules.schema.json and computes canonical sha256 matching node:crypto', () => {
    expect(rules.version).toBe('1.0.0');
    expect(rulesHash).toMatch(/^[a-f0-9]{64}$/);
    const expected = createHash('sha256').update(canonicalJsonString(rules), 'utf-8').digest('hex');
    expect(rulesHash).toBe(expected);
    expect(sha256Hex('abc')).toBe(createHash('sha256').update('abc', 'utf-8').digest('hex'));
  });

  it('uses valid clinician_review status enum values everywhere without assuming fixed status', () => {
    const found: Array<{ path: string; status: string }> = [];
    collectReviewStatuses(rules, 'root', found);
    expect(found.length).toBeGreaterThanOrEqual(80);
    for (const item of found) {
      expect(VALID_REVIEW_STATUSES.has(item.status), `Invalid status at ${item.path}`).toBe(true);
    }
  });

  it('has unique stable IDs across rules, danger_signs, and proposed_additions (all inactive)', () => {
    const allIds = [
      ...rules.danger_signs.map((d) => d.id),
      ...rules.rules.map((r) => r.id),
      ...rules.proposed_additions.map((p) => p.id),
    ];
    expect(new Set(allIds).size).toBe(allIds.length);
    for (const proposed of rules.proposed_additions) {
      expect(proposed.active).toBe(false);
    }
  });

  it('has complete, non-overlapping NEWS2 integer bands over full allowed vital domains', () => {
    const { tables } = rules.news2;
    const { default_bounds } = rules.vital_validation;

    assertIntegerDomainComplete(
      tables.resp_rate,
      default_bounds.resp_rate.hard_min,
      default_bounds.resp_rate.hard_max,
      'NEWS2 resp_rate',
    );
    assertIntegerDomainComplete(
      tables.spo2,
      default_bounds.spo2.hard_min,
      default_bounds.spo2.hard_max,
      'NEWS2 spo2',
    );
    assertIntegerDomainComplete(
      tables.sbp,
      default_bounds.sbp.hard_min,
      default_bounds.sbp.hard_max,
      'NEWS2 sbp',
    );
    assertIntegerDomainComplete(
      tables.pulse,
      default_bounds.pulse.hard_min,
      default_bounds.pulse.hard_max,
      'NEWS2 pulse',
    );
    assertIntegerDomainComplete(
      tables.temp_dc,
      default_bounds.temp_dc.hard_min,
      default_bounds.temp_dc.hard_max,
      'NEWS2 temp_dc',
    );

    const boolPoints = tables.on_supplemental_o2.map((entry) => entry.value);
    expect(new Set(boolPoints)).toEqual(new Set([false, true]));
    expect(boolPoints.length).toBe(2);

    const coveredConsciousness = tables.consciousness.flatMap((c) => c.values);
    expect(new Set(coveredConsciousness)).toEqual(new Set(rules.vital_validation.consciousness_values));
    expect(coveredConsciousness.length).toBe(rules.vital_validation.consciousness_values.length);
  });

  it('has complete, non-overlapping age pathways from 0 days through 120 years', () => {
    const resolveBand = (ageDays: number, canonicalMonths: number): AgePathway[] =>
      rules.age_pathways.primary_bands
        .filter((band) => {
          const dayOk =
            (band.min_age_days === null || ageDays >= band.min_age_days) &&
            (band.max_age_days === null || ageDays <= band.max_age_days);
          const monthOk =
            (band.min_months === null || canonicalMonths >= band.min_months) &&
            (band.max_months === null || canonicalMonths <= band.max_months);
          return dayOk && monthOk;
        })
        .map((band) => band.pathway);

    for (let d = 0; d <= 28; d += 1) {
      expect(resolveBand(d, 0)).toEqual(['neonate']);
    }
    for (let d = 29; d <= 59; d += 1) {
      expect(resolveBand(d, Math.floor(d / 30))).toEqual(['child']);
    }
    for (let m = 2; m <= 59; m += 1) {
      expect(resolveBand(m * 30, m)).toEqual(['child']);
    }
    for (let m = 60; m <= 191; m += 1) {
      expect(resolveBand(m * 30, m)).toEqual(['older_child']);
    }
    for (let m = 192; m <= 1440; m += 1) {
      expect(resolveBand(m * 30, m)).toEqual(['adult']);
    }
  });

  it('has complete, non-overlapping child fast-breathing rules across 0-59 canonical months', () => {
    const fbRules = rules.rules.filter((r) => r.category === 'child_fast_breathing');
    expect(fbRules.length).toBe(3);
    for (let m = 0; m <= 59; m += 1) {
      const matched = fbRules.filter((rule) => {
        if (rule.condition.op !== 'and') return false;
        const ageClause = rule.condition.conditions[0];
        if (!ageClause) return false;
        if (ageClause.op === 'lt' && typeof ageClause.value === 'number') {
          return m < ageClause.value;
        }
        if (ageClause.op === 'between') {
          return m >= ageClause.min && m <= ageClause.max;
        }
        return false;
      });
      expect(matched.length, `child fast breathing month ${m}`).toBe(1);
    }
  });

  it('verifies every reason_key exists in reason_keys.generated.json and checks integer F->C vectors', () => {
    const usedKeys = new Set<string>();
    collectReasonKeys(rules, usedKeys);
    const manifestKeys = new Set(reasonManifest.keys);
    for (const key of usedKeys) {
      expect(manifestKeys.has(key), `Missing ${key} in reason_keys.generated.json`).toBe(true);
    }

    for (const vec of rules.units.temperature_conversion.test_vectors) {
      const computed = Math.floor(((vec.input_f_tenths - 320) * 5 + 4) / 9);
      expect(computed).toBe(vec.expected_temp_dc);
    }
  });
});
