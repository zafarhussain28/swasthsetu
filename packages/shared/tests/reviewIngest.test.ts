import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  applyClinicianDecisionsToObject,
  parseCsv,
} from '../../../scripts/apply_clinician_decisions.mjs';
import { getSharedPackageRoot, loadDefaultTriageRules } from '../src/nodeLoader.js';
import { validateAndLoadRules } from '../src/rulesLoader.js';

describe('Clinician Review CSV Ingestion (T-037b)', () => {
  const { rules } = loadDefaultTriageRules();
  const schema = JSON.parse(
    readFileSync(resolve(getSharedPackageRoot(), 'triage_rules.schema.json'), 'utf-8'),
  ) as object;

  it('parses clinician CSV template and applies approve/change/reject updates cleanly in memory without mutating files', () => {
    const sampleCsv = [
      'item_id,decision,new_value,notes',
      'Q-01,approve,,Confirmed News2 weights',
      'neonate_rr_gt_70,approve,,Verified India DHR cutoff',
      'adult_hard_red_spo2_le_91,change,"{""level"":""RED""}",Keep RED cutoff',
      'proposed_neonate_early_jaundice,reject,,Deferred to v2',
    ].join('\n');

    const rows = parseCsv(sampleCsv);
    expect(rows).toHaveLength(4);

    const { updated, diff } = applyClinicianDecisionsToObject(
      rules,
      rows,
      'Dr. A. Kumar (MCI-12345)',
      '2026-11-29',
    );

    expect(diff).toHaveLength(4);
    const loadedUpdated = validateAndLoadRules(updated, schema);
    const rrRule = loadedUpdated.rules.rules.find((r) => r.id === 'neonate_rr_gt_70');
    const spo2Rule = loadedUpdated.rules.rules.find((r) => r.id === 'adult_hard_red_spo2_le_91');
    const rejectedProposed = loadedUpdated.rules.proposed_additions.find(
      (p) => p.id === 'proposed_neonate_early_jaundice',
    );

    expect(rrRule?.clinician_review).toBe('approved');
    expect(rrRule?.reviewed_by).toBe('Dr. A. Kumar (MCI-12345)');
    expect(rrRule?.reviewed_at).toBe('2026-11-29');
    expect(spo2Rule?.clinician_review).toBe('changed');
    expect(rejectedProposed?.clinician_review).toBe('rejected');
  });
});
