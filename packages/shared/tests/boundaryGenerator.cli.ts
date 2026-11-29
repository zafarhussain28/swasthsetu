import { writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { generateBoundaryScenarios } from './boundaryGenerator.js';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const outPath = resolve(repoRoot, 'data/scenarios/boundary_generated.json');
const scenarios = generateBoundaryScenarios();

writeFileSync(outPath, `${JSON.stringify(scenarios, null, 2)}\n`, 'utf-8');
console.log(`Generated ${scenarios.length} oracle-verified boundary scenarios -> data/scenarios/boundary_generated.json`);
