import type { TriageRulesConfig, VitalBounds, VitalField } from '../rulesTypes.js';
import type {
  EffectiveVitals,
  NormalizedTriageInput,
  ValidationBlockItem,
  ValidationResult,
} from './types.js';

type NumericVitalField = 'pulse' | 'sbp' | 'dbp' | 'spo2' | 'temp_dc' | 'resp_rate';

const NUMERIC_VITAL_FIELDS: readonly NumericVitalField[] = [
  'pulse',
  'sbp',
  'dbp',
  'spo2',
  'temp_dc',
  'resp_rate',
];

function boundsForField(
  field: NumericVitalField,
  normalized: NormalizedTriageInput,
  rules: TriageRulesConfig,
): VitalBounds {
  if (field === 'resp_rate' && normalized.primaryPathway === 'neonate') {
    return rules.vital_validation.pathway_overrides.neonate.resp_rate;
  }
  return rules.vital_validation.default_bounds[field];
}

export function validate(
  normalized: NormalizedTriageInput,
  rules: TriageRulesConfig,
): ValidationResult {
  const effectiveVitals: EffectiveVitals = { ...normalized.vitals };
  const hardBlocks: ValidationBlockItem[] = [];
  const confirmPrompts: ValidationBlockItem[] = [];
  const invalidSet = new Set<VitalField>();

  for (const field of NUMERIC_VITAL_FIELDS) {
    const val = effectiveVitals[field];
    if (val === null) {
      continue;
    }
    const bounds = boundsForField(field, normalized, rules);
    if (val < bounds.hard_min || val > bounds.hard_max) {
      hardBlocks.push({
        field,
        reason_key: 'triage.reason.invalid_vital_hard_block',
      });
      invalidSet.add(field);
      effectiveVitals[field] = null;
      continue;
    }
    const belowConfirm = bounds.confirm_min !== null && val < bounds.confirm_min;
    const aboveConfirm = bounds.confirm_max !== null && val > bounds.confirm_max;
    if (belowConfirm || aboveConfirm) {
      confirmPrompts.push({
        field,
        reason_key: 'triage.reason.confirm_vital_implausible',
      });
    }
  }

  for (const cross of rules.vital_validation.cross_field_blocks) {
    const a = effectiveVitals[cross.field_a as NumericVitalField];
    const b = effectiveVitals[cross.field_b as NumericVitalField];
    if (a === null || b === null) {
      continue;
    }
    const triggered =
      (cross.op === 'gte' && a >= b) ||
      (cross.op === 'gt' && a > b) ||
      (cross.op === 'lte' && a <= b) ||
      (cross.op === 'lt' && a < b) ||
      (cross.op === 'eq' && a === b);
    if (triggered) {
      hardBlocks.push({
        field: cross.field_a,
        reason_key: cross.reason_key,
      });
      invalidSet.add(cross.field_a as VitalField);
      effectiveVitals[cross.field_a as NumericVitalField] = null;
    }
  }

  return {
    effectiveVitals,
    hardBlocks,
    confirmPrompts,
    invalidFields: Array.from(invalidSet).sort(),
  };
}
