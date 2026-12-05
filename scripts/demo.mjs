import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const API_DIR = path.join(ROOT, 'apps', 'api');
const IS_WIN = process.platform === 'win32';
const VENV_PY = path.join(API_DIR, IS_WIN ? '.venv/Scripts/python.exe' : '.venv/bin/python');
const PY = fs.existsSync(VENV_PY) ? VENV_PY : 'python';

function runStep(cmd, args, cwd = ROOT, allowFailure = false) {
  const res = spawnSync(cmd, args, {
    cwd,
    stdio: 'inherit',
    shell: IS_WIN && cmd.endsWith('.cmd'),
  });
  if (!allowFailure && res.status !== 0) {
    process.exit(res.status ?? 1);
  }
}

console.log('[SwasthSetu demo] 1/4 Ensuring Postgres container is running...');
runStep('docker', ['compose', 'up', '-d', 'postgres'], ROOT, true);

console.log('[SwasthSetu demo] 2/4 Applying database migrations...');
runStep(PY, ['-m', 'alembic', 'upgrade', 'head'], API_DIR);

console.log('[SwasthSetu demo] 3/4 Resetting and seeding demo data...');
runStep(PY, [path.join(ROOT, 'scripts', 'seed.py'), '--reset-demo'], ROOT);

console.log('[SwasthSetu demo] 4/4 Starting API (8100) + Web (5173)...');
console.log('');
console.log('  Open: http://localhost:5173');
console.log('  Demo accounts (synthetic data only):');
console.log('    Worker:  worker@demo.swasthsetu.local  / DemoWorker@2026');
console.log('    Doctor:  doctor@demo.swasthsetu.local  / DemoDoctor@2026');
console.log('    Patient: patient@demo.swasthsetu.local / DemoPatient@2026');
console.log('    Admin:   admin@demo.swasthsetu.local   / DemoAdmin@2026');
console.log('');

const apiProc = spawn(
  PY,
  ['-m', 'uvicorn', 'app.main:app', '--app-dir', API_DIR, '--port', '8100'],
  { cwd: ROOT, stdio: 'inherit' },
);

const webCmd = IS_WIN ? 'pnpm.cmd' : 'pnpm';
const webProc = spawn(webCmd, ['--filter', '@swasthsetu/web', 'dev', '--port', '5173'], {
  cwd: ROOT,
  stdio: 'inherit',
  shell: IS_WIN,
});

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
