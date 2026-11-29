import Ajv2020 from 'ajv/dist/2020.js';
import { canonicalJsonString, sha256Hex } from './canonicalJson.js';
import type { LoadedTriageRules, TriageRulesConfig } from './rulesTypes.js';

export function computeRulesHash(rules: TriageRulesConfig): string {
  return sha256Hex(canonicalJsonString(rules));
}

export function validateAndLoadRules(
  rulesInput: unknown,
  schemaInput: object,
): LoadedTriageRules {
  const ajv = new Ajv2020({ allErrors: true, strict: false });
  const validate = ajv.compile(schemaInput);
  if (!validate(rulesInput)) {
    const errors = (validate.errors ?? [])
      .map((err) => `${err.instancePath || '/'}: ${err.message ?? 'schema error'}`)
      .join('; ');
    throw new Error(`Invalid triage_rules.v1.json against schema: ${errors}`);
  }
  const rules = rulesInput as TriageRulesConfig;
  const rulesHash = computeRulesHash(rules);
  return { rules, rulesHash };
}
