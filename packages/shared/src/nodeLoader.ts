import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { validateAndLoadRules } from './rulesLoader.js';
import type { LoadedTriageRules } from './rulesTypes.js';

const PACKAGE_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

let cached: LoadedTriageRules | null = null;

export function getSharedPackageRoot(): string {
  return PACKAGE_ROOT;
}

export function loadDefaultTriageRules(): LoadedTriageRules {
  if (cached !== null) {
    return cached;
  }
  const rulesRaw = readFileSync(resolve(PACKAGE_ROOT, 'triage_rules.v1.json'), 'utf-8');
  const schemaRaw = readFileSync(resolve(PACKAGE_ROOT, 'triage_rules.schema.json'), 'utf-8');
  cached = validateAndLoadRules(JSON.parse(rulesRaw), JSON.parse(schemaRaw) as object);
  return cached;
}

export function loadReasonKeysManifest(): { rules_version: string; keys: string[] } {
  const raw = readFileSync(resolve(PACKAGE_ROOT, 'reason_keys.generated.json'), 'utf-8');
  return JSON.parse(raw) as { rules_version: string; keys: string[] };
}
