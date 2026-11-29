#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const tsxCli = resolve(root, 'packages/shared/node_modules/tsx/dist/cli.mjs');
const runner = resolve(root, 'packages/shared/tests/boundaryGenerator.cli.ts');
const result = spawnSync(process.execPath, [tsxCli, runner, ...process.argv.slice(2)], {
  stdio: 'inherit',
});
process.exit(result.status ?? 1);
