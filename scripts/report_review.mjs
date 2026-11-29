#!/usr/bin/env node
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const rulesPath = resolve(root, 'packages/shared/triage_rules.v1.json');
const rules = JSON.parse(readFileSync(rulesPath, 'utf-8'));

const counts = {
  pending: 0,
  approved: 0,
  changed: 0,
  rejected: 0,
};

const entries = [];

function collectReviews(node, path) {
  if (Array.isArray(node)) {
    node.forEach((item, idx) => {
      const label = item && typeof item === 'object' && 'id' in item ? item.id : `[${idx}]`;
      collectReviews(item, `${path}.${label}`);
    });
    return;
  }
  if (node && typeof node === 'object') {
    if (typeof node.clinician_review === 'string') {
      const status = node.clinician_review;
      if (status in counts) {
        counts[status] += 1;
      }
      entries.push({ path: node.id ?? path, status, reviewed_by: node.reviewed_by ?? null });
    }
    for (const [k, v] of Object.entries(node)) {
      if (v && typeof v === 'object') {
        collectReviews(v, path ? `${path}.${k}` : k);
      }
    }
  }
}

collectReviews(rules, 'root');
const total = Object.values(counts).reduce((a, b) => a + b, 0);

console.log(`Clinician Review Report — triage_rules v${rules.version}`);
console.log(`Total reviewable items: ${total}`);
console.log(`  pending : ${counts.pending}`);
console.log(`  approved: ${counts.approved}`);
console.log(`  changed : ${counts.changed}`);
console.log(`  rejected: ${counts.rejected}`);
