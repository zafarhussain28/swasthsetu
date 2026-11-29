/**
 * Export FastAPI OpenAPI schema and generate TypeScript contract types.
 */
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const apiDir = resolve(root, 'apps/api');
const webDir = resolve(root, 'apps/web');
const outTs = resolve(webDir, 'src/core/api/generated.ts');
const tmpJson = resolve(webDir, 'src/core/api/.openapi.tmp.json');

const pyCandidates = [
  resolve(apiDir, '.venv/Scripts/python.exe'),
  resolve(apiDir, '.venv/bin/python'),
  'python3',
  'python',
];
const pyBin = pyCandidates.find((c) => c === 'python3' || c === 'python' || existsSync(c)) ?? 'python';

const pyExport = spawnSync(
  pyBin,
  ['-c', 'import json; from app.main import app; print(json.dumps(app.openapi()))'],
  { cwd: apiDir, encoding: 'utf8' },
);
if (pyExport.status !== 0) {
  console.error(pyExport.stderr || 'Failed to export FastAPI OpenAPI schema');
  process.exit(1);
}

mkdirSync(dirname(outTs), { recursive: true });
writeFileSync(tmpJson, pyExport.stdout, 'utf8');

const gen = spawnSync(
  'pnpm',
  ['exec', 'openapi-typescript', 'src/core/api/.openapi.tmp.json', '-o', 'src/core/api/generated.ts'],
  { cwd: webDir, shell: true, encoding: 'utf8' },
);
rmSync(tmpJson, { force: true });

if (gen.status !== 0) {
  console.error(gen.stderr || gen.stdout || 'Failed to run openapi-typescript');
  process.exit(1);
}
console.log(`[gen:api] Generated ${outTs}`);
