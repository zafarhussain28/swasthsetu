#!/usr/bin/env node
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const rulesPath = resolve(root, 'packages/shared/triage_rules.v1.json');
const outPath = resolve(root, 'packages/shared/reason_keys.generated.json');

const rules = JSON.parse(readFileSync(rulesPath, 'utf-8'));

function collectReasonKeys(node, acc) {
  if (Array.isArray(node)) {
    for (const item of node) collectReasonKeys(item, acc);
    return;
  }
  if (node && typeof node === 'object') {
    for (const [k, v] of Object.entries(node)) {
      if ((k === 'reason_key' || k.endsWith('_reason_key')) && typeof v === 'string') {
        acc.add(v);
      } else {
        collectReasonKeys(v, acc);
      }
    }
  }
}

const keys = new Set([
  // Additional engine-level validation/Stage-B/fallback keys emitted cleanly with i18n
  'triage.reason.invalid_vital_hard_block',
  'triage.reason.confirm_vital_implausible',
  'triage.reason.stage_b_phrase_hit',
  'triage.reason.stage_b_ml_upgrade',
  'triage.reason.green_no_flags',
]);
collectReasonKeys(rules, keys);

const payload = {
  rules_version: rules.version,
  keys: Array.from(keys).sort(),
};

writeFileSync(outPath, `${JSON.stringify(payload, null, 2)}\n`, 'utf-8');
console.log(`Generated ${payload.keys.length} reason keys -> packages/shared/reason_keys.generated.json`);
