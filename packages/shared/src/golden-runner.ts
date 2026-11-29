/**
 * Golden triage scenario runner placeholder (M0).
 * Replaced with full rule validation + scenario parity execution in M2 (T-033).
 */
import { existsSync, readdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const currentDir = dirname(fileURLToPath(import.meta.url));
const scenariosDir = resolve(currentDir, '../../../data/scenarios');

if (!existsSync(scenariosDir)) {
  console.error(`Scenarios directory missing: ${scenariosDir}`);
  process.exit(1);
}

const files = readdirSync(scenariosDir).filter((f) => f.endsWith('.json'));
console.log(`[golden-runner] Placeholder ready. Scenarios found: ${files.length}`);
