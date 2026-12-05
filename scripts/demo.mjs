import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const API_DIR = path.join(ROOT, 'apps', 'api');
const IS_WIN = process.platform === 'win32';
const VENV_PY = path.join(API_DIR, IS_WIN ? '.venv/Scripts/python.exe' : '.venv/bin/python');
const PY = fs.existsSync(VENV_PY) ? VENV_PY : 'python';
const PNPM = IS_WIN ? 'pnpm.cmd' : 'pnpm';

function runStep(cmd, args, cwd = ROOT, allowFailure = false, extraEnv = {}) {
  const res = spawnSync(cmd, args, {
    cwd,
    stdio: 'inherit',
    shell: IS_WIN && cmd.endsWith('.cmd'),
    env: { ...process.env, ...extraEnv },
  });
  if (!allowFailure && res.status !== 0) {
    process.exit(res.status ?? 1);
  }
}

const envPath = path.join(ROOT, '.env');
const envExamplePath = path.join(ROOT, '.env.example');
if (!fs.existsSync(envPath) && fs.existsSync(envExamplePath)) {
  fs.copyFileSync(envExamplePath, envPath);
  console.log('[SwasthSetu demo] Copied .env.example -> .env for local demo.');
}

console.log('[SwasthSetu demo] 1/5 Ensuring Postgres container is running...');
runStep('docker', ['compose', 'up', '-d', 'postgres'], ROOT, true);

console.log('[SwasthSetu demo] 2/5 Applying database migrations...');
runStep(PY, ['-m', 'alembic', 'upgrade', 'head'], API_DIR);

console.log('[SwasthSetu demo] 3/5 Resetting and seeding demo data...');
runStep(PY, [path.join(ROOT, 'scripts', 'seed.py'), '--reset-demo'], ROOT);

console.log('[SwasthSetu demo] 4/5 Building production PWA bundle (for offline Service Worker)...');
runStep(PNPM, ['build'], ROOT, false, { VITE_DEMO_MODE: 'true' });

console.log('[SwasthSetu demo] 5/5 Starting API (8100) + PWA Preview (4173)...');
console.log('');
console.log('  Open: http://localhost:4173');
console.log('  Note: Use an Incognito/private window or second browser for Doctor / Patient / Admin.');
console.log('  Demo accounts (synthetic data only):');
console.log('    Worker:  worker@demo.swasthsetu.local  / DemoWorker@2026  (offline PIN: 1234)');
console.log('    Doctor:  doctor@demo.swasthsetu.local  / DemoDoctor@2026');
console.log('    Patient: patient@demo.swasthsetu.local / DemoPatient@2026');
console.log('    Admin:   admin@demo.swasthsetu.local   / DemoAdmin@2026');
console.log('');

const apiProc = spawn(
  PY,
  ['-m', 'uvicorn', 'app.main:app', '--app-dir', API_DIR, '--port', '8100'],
  { cwd: ROOT, stdio: 'inherit', env: { ...process.env, DEMO_MODE: 'true' } },
);

const webProc = spawn(
  PNPM,
  ['--filter', '@swasthsetu/web', 'preview', '--port', '4173', '--strictPort'],
  {
    cwd: ROOT,
    stdio: 'inherit',
    shell: IS_WIN,
    env: { ...process.env, VITE_DEMO_MODE: 'true' },
  },
);

function shutdown() {
  if (!apiProc.killed) apiProc.kill();
  if (!webProc.killed) webProc.kill();
  process.exit(0);
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

apiProc.on('exit', (code) => {
  if (code && code !== 0) {
    console.error(`[SwasthSetu demo] API exited with code ${code}`);
    shutdown();
  }
});
webProc.on('exit', (code) => {
  if (code && code !== 0) {
    console.error(`[SwasthSetu demo] Web exited with code ${code}`);
    shutdown();
  }
});
