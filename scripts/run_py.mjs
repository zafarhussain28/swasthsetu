import { existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const candidates = [
  resolve(root, 'apps/api/.venv/Scripts/python.exe'),
  resolve(root, 'apps/api/.venv/bin/python'),
  'python3',
  'python',
];

const pyBin = candidates.find((c) => c === 'python3' || c === 'python' || existsSync(c)) ?? 'python';
const args = process.argv.slice(2);
const result = spawnSync(pyBin, args, { stdio: 'inherit' });
process.exit(result.status ?? 1);
