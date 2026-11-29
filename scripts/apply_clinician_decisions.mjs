#!/usr/bin/env node
/**
 * T-037b: Ingest filled clinician_decisions_template.csv, preview diff,
 * update clinician_review / reviewed_by / reviewed_at in triage_rules.v1.json,
 * re-run both triage engines + parity checks, and regenerate the review pack.
 *
 * Safe by default: runs in DRY-RUN diff mode unless `--apply` is explicitly passed.
 */
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

export function parseCsv(text) {
  const lines = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n').filter((l) => l.trim().length > 0);
  if (lines.length === 0) return [];
  const parseLine = (line) => {
    const out = [];
    let cur = '';
    let inQuotes = false;
    for (let i = 0; i < line.length; i += 1) {
      const ch = line[i];
      if (inQuotes) {
        if (ch === '"' && line[i + 1] === '"') {
          cur += '"';
          i += 1;
        } else if (ch === '"') {
          inQuotes = false;
        } else {
          cur += ch;
        }
      } else if (ch === '"') {
        inQuotes = true;
      } else if (ch === ',') {
        out.push(cur.trim());
        cur = '';
      } else {
        cur += ch;
      }
    }
    out.push(cur.trim());
    return out;
  };

  const headers = parseLine(lines[0]);
  if (headers.join(',') !== 'item_id,decision,new_value,notes') {
    throw new Error(`Invalid CSV header: expected 'item_id,decision,new_value,notes', got '${headers.join(',')}'`);
  }

  return lines.slice(1).map((line) => {
    const cols = parseLine(line);
    return {
      item_id: cols[0] ?? '',
      decision: (cols[1] ?? '').toLowerCase(),
      new_value: cols[2] ?? '',
      notes: cols[3] ?? '',
    };
  });
}

function indexReviewTargets(rules) {
  const targets = new Map();
  const visit = (node) => {
    if (Array.isArray(node)) {
      node.forEach(visit);
      return;
    }
    if (node && typeof node === 'object') {
      if (typeof node.id === 'string' && 'clinician_review' in node) {
        targets.set(node.id, node);
      }
      for (const v of Object.values(node)) {
        if (v && typeof v === 'object') visit(v);
      }
    }
  };
  visit(rules);
  return targets;
}

export function applyClinicianDecisionsToObject(rulesObj, rows, reviewer, reviewedAt) {
  const updated = JSON.parse(JSON.stringify(rulesObj));
  const targets = indexReviewTargets(updated);
  const diff = [];

  for (const row of rows) {
    if (!row.decision) continue;
    if (!['approve', 'change', 'reject'].includes(row.decision)) {
      throw new Error(`Invalid decision '${row.decision}' for item '${row.item_id}'`);
    }
    const target = targets.get(row.item_id);
    if (!target) {
      diff.push({ item_id: row.item_id, kind: 'non_rule_item', decision: row.decision, new_value: row.new_value, notes: row.notes });
      continue;
    }

    const beforeStatus = target.clinician_review;
    const mappedStatus =
      row.decision === 'approve' ? 'approved' : row.decision === 'change' ? 'changed' : 'rejected';

    target.clinician_review = mappedStatus;
    target.reviewed_by = reviewer;
    target.reviewed_at = reviewedAt;
    if (row.notes) {
      target.notes = target.notes ? `${target.notes} [Reviewer: ${row.notes}]` : row.notes;
    }

    let changeDetail = null;
    if (row.decision === 'change' && row.new_value) {
      let parsedChange;
      try {
        parsedChange = JSON.parse(row.new_value);
      } catch {
        parsedChange = { level: row.new_value };
      }
      changeDetail = parsedChange;
      if (parsedChange && typeof parsedChange === 'object' && !Array.isArray(parsedChange)) {
        for (const [k, v] of Object.entries(parsedChange)) {
          if (k in target) target[k] = v;
        }
      }
    }

    diff.push({
      item_id: row.item_id,
      kind: 'rule_target',
      before_status: beforeStatus,
      after_status: mappedStatus,
      changeDetail,
      notes: row.notes,
    });
  }

  return { updated, diff };
}

function main() {
  const args = process.argv.slice(2);
  const csvPathArg = args.find((a) => !a.startsWith('--'));
  if (!csvPathArg) {
    console.error('Usage: node scripts/apply_clinician_decisions.mjs <decisions.csv> [--reviewer "Dr Name"] [--date YYYY-MM-DD] [--apply] [--rules <path>]');
    process.exit(2);
  }
  const apply = args.includes('--apply');
  const revIdx = args.indexOf('--reviewer');
  const reviewer = revIdx >= 0 && args[revIdx + 1] ? args[revIdx + 1] : 'Clinician Reviewer';
  const dateIdx = args.indexOf('--date');
  const reviewedAt = dateIdx >= 0 && args[dateIdx + 1] ? args[dateIdx + 1] : new Date().toISOString().slice(0, 10);
  const rulesIdx = args.indexOf('--rules');
  const root = resolve(import.meta.dirname, '..');
  const rulesPath = rulesIdx >= 0 && args[rulesIdx + 1] ? resolve(args[rulesIdx + 1]) : resolve(root, 'packages/shared/triage_rules.v1.json');

  const csvRows = parseCsv(readFileSync(resolve(csvPathArg), 'utf-8'));
  const rulesObj = JSON.parse(readFileSync(rulesPath, 'utf-8'));
  const { updated, diff } = applyClinicianDecisionsToObject(rulesObj, csvRows, reviewer, reviewedAt);

  console.log(`Clinician CSV Diff Preview (${diff.length} action row(s), mode=${apply ? 'APPLY' : 'DRY-RUN'}):`);
  for (const d of diff) {
    console.log(`  - ${d.item_id}: ${d.kind === 'rule_target' ? `${d.before_status} -> ${d.after_status}` : d.decision}${d.changeDetail ? ` changes=${JSON.stringify(d.changeDetail)}` : ''}`);
  }

  if (!apply) {
    console.log('Dry-run complete. Re-run with --apply after confirming the diff.');
    return;
  }

  writeFileSync(rulesPath, `${JSON.stringify(updated, null, 2)}\n`, 'utf-8');
  console.log(`Updated ${rulesPath}`);

  if (rulesIdx < 0) {
    for (const cmd of [
      ['pnpm', ['test:golden']],
      ['node', ['scripts/generate_clinician_review_pack.mjs']],
    ]) {
      const res = spawnSync(cmd[0], cmd[1], { cwd: root, stdio: 'inherit', shell: process.platform === 'win32' });
      if (res.status !== 0) process.exit(res.status ?? 1);
    }
  }
}

if (import.meta.url === `file://${process.argv[1].replace(/\\/g, '/')}` || process.argv[1]?.endsWith('apply_clinician_decisions.mjs')) {
  main();
}
