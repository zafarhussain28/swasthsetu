/**
 * Golden triage scenario parity runner (M2, T-033).
 * Compares TypeScript and Python canonical JSON outputs across all files in data/scenarios/,
 * printing the first mismatch with both outputs side-by-side.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadDefaultTriageRules } from './nodeLoader.js';
import { evaluateTriage, evaluateTriageCanonical } from './triage/engine.js';
import type { RawTriageInputs } from './triage/types.js';

interface ScenarioExpected {
  level?: string;
  urgency?: string;
  news2_score?: number | null;
  fired_rule_ids?: string[];
  must_fire?: string[];
}

interface ScenarioEntry {
  id: string;
  inputs: RawTriageInputs;
  expected?: ScenarioExpected;
}

const currentDir = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(currentDir, '../../..');
const scenariosDir = resolve(repoRoot, 'data/scenarios');

if (!existsSync(scenariosDir)) {
  console.error(`Scenarios directory missing: ${scenariosDir}`);
  process.exit(1);
}

const files = readdirSync(scenariosDir)
  .filter((f) => f.endsWith('.json'))
  .sort();

const loaded = loadDefaultTriageRules();
const emitJsonOnly = process.argv.includes('--emit-json');
const tsOnly = process.argv.includes('--ts-only');
const tsOutputs: Record<string, string> = {};
const loadedScenarios: Array<{ file: string; scenario: ScenarioEntry }> = [];

for (const file of files) {
  const fullPath = resolve(scenariosDir, file);
  const items = JSON.parse(readFileSync(fullPath, 'utf-8')) as ScenarioEntry[];
  for (const scenario of items) {
    loadedScenarios.push({ file, scenario });
    const tsCanon = evaluateTriageCanonical(scenario.inputs, loaded);
    tsOutputs[scenario.id] = tsCanon;

    if (!emitJsonOnly && scenario.expected) {
      const res = evaluateTriage(scenario.inputs, loaded);
      if (scenario.expected.level !== undefined && res.level !== scenario.expected.level) {
        console.error(`Expected level mismatch on ${file}:${scenario.id}: got ${res.level}, expected ${scenario.expected.level}`);
        process.exit(1);
      }
      if (scenario.expected.urgency !== undefined && res.urgency !== scenario.expected.urgency) {
        console.error(`Expected urgency mismatch on ${file}:${scenario.id}: got ${res.urgency}, expected ${scenario.expected.urgency}`);
        process.exit(1);
      }
      if (scenario.expected.news2_score !== undefined && res.news2_score !== scenario.expected.news2_score) {
        console.error(`Expected news2_score mismatch on ${file}:${scenario.id}: got ${String(res.news2_score)}, expected ${String(scenario.expected.news2_score)}`);
        process.exit(1);
      }
      if (scenario.expected.must_fire) {
        const fired = new Set(res.fired_rule_ids);
        const missing = scenario.expected.must_fire.filter((r) => !fired.has(r));
        if (missing.length > 0) {
          console.error(`Missing must_fire rules on ${file}:${scenario.id}: ${missing.join(', ')}`);
          process.exit(1);
        }
      }
    }
  }
}

if (emitJsonOnly) {
  process.stdout.write(JSON.stringify(tsOutputs));
  process.exit(0);
}

if (tsOnly) {
  console.log(`[golden-runner] TS scenario validation PASSED across ${loadedScenarios.length} scenarios (${files.length} file(s)).`);
  process.exit(0);
}

const pyCandidates = [
  resolve(repoRoot, 'apps/api/.venv/Scripts/python.exe'),
  resolve(repoRoot, 'apps/api/.venv/bin/python'),
  'python3',
  'python',
];
const pyBin = pyCandidates.find((c) => c === 'python3' || c === 'python' || existsSync(c)) ?? 'python';
const pyProc = spawnSync(pyBin, ['-m', 'app.triage.cli_parity', scenariosDir], {
  cwd: resolve(repoRoot, 'apps/api'),
  encoding: 'utf-8',
});

if (pyProc.status !== 0) {
  console.error(`Python parity helper failed (${String(pyProc.status)}):\n${pyProc.stderr}`);
  process.exit(1);
}

const pyOutputs = JSON.parse(pyProc.stdout) as Record<string, string>;

for (const { file, scenario } of loadedScenarios) {
  const tsCanon = tsOutputs[scenario.id];
  const pyCanon = pyOutputs[scenario.id];
  if (tsCanon !== pyCanon) {
    console.error(`\n[GOLDEN PARITY MISMATCH] ${file} -> scenario '${scenario.id}'`);
    console.error(`TS OUTPUT: ${tsCanon ?? '<missing>'}`);
    console.error(`PY OUTPUT: ${pyCanon ?? '<missing>'}`);
    process.exit(1);
  }
}

console.log(`[golden-runner] Byte-exact parity PASSED across ${loadedScenarios.length} scenarios (${files.length} file(s)).`);
