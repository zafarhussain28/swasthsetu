/**
 * Verify committed apps/web/src/core/api/generated.ts matches FastAPI OpenAPI schema.
 */
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const apiDir = resolve(root, 'apps/api');
const webDir = resolve(root, 'apps/web');
const committedPath = resolve(webDir, 'src/core/api/generated.ts');
const tmpJson = resolve(webDir, 'src/core/api/.openapi.drift.json');
const tmpTs = resolve(webDir, 'src/core/api/.generated.drift.ts');

if (!existsSync(committedPath)) {
  console.error('[check:contract] Missing generated.ts — run pnpm gen:api');
  process.exit(1);
}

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
  console.error(pyExport.stderr);
  process.exit(1);
}
writeFileSync(tmpJson, pyExport.stdout, 'utf8');

const gen = spawnSync(
  'pnpm',
  ['exec', 'openapi-typescript', 'src/core/api/.openapi.drift.json', '-o', 'src/core/api/.generated.drift.ts'],
  { cwd: webDir, shell: true, encoding: 'utf8' },
);
rmSync(tmpJson, { force: true });

if (gen.status !== 0) {
  console.error(gen.stderr || gen.stdout);
  rmSync(tmpTs, { force: true });
  process.exit(1);
}

const committed = readFileSync(committedPath, 'utf8').replace(/\r\n/g, '\n');
const fresh = readFileSync(tmpTs, 'utf8').replace(/\r\n/g, '\n');
rmSync(tmpTs, { force: true });

if (committed !== fresh) {
  console.error('[check:contract] OpenAPI TypeScript contract drift detected! Run pnpm gen:api.');
  process.exit(1);
}
console.log('[check:contract] OpenAPI contract types match FastAPI schema.');
