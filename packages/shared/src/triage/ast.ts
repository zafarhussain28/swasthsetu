import type { AstCondition } from '../rulesTypes.js';
import type { EffectiveVitals, NormalizedTriageInput } from './types.js';

export interface AstContext {
  normalized: NormalizedTriageInput;
  effectiveVitals: EffectiveVitals;
  anyNews2Score3: boolean;
}

function resolveField(field: string, ctx: AstContext): unknown {
  switch (field) {
    case 'is_pregnant':
      return ctx.normalized.isPregnant;
    case 'postpartum_weeks':
      return ctx.normalized.postpartumWeeks;
    case 'sex':
      return ctx.normalized.sex;
    case 'known_conditions':
      return ctx.normalized.knownConditions;
    case 'symptoms':
      return ctx.normalized.symptoms;
    case 'danger_signs_yes':
      return ctx.normalized.dangerSignsYes;
    case 'age.years':
      return ctx.normalized.ageYears;
    case 'age.canonical_months':
      return ctx.normalized.canonicalMonths;
    case 'age.effective_days':
      return ctx.normalized.effectiveAgeDays;
    case 'derived.any_news2_score_3':
      return ctx.anyNews2Score3;
    case 'vitals.pulse':
      return ctx.effectiveVitals.pulse;
    case 'vitals.sbp':
      return ctx.effectiveVitals.sbp;
    case 'vitals.dbp':
      return ctx.effectiveVitals.dbp;
    case 'vitals.spo2':
      return ctx.effectiveVitals.spo2;
    case 'vitals.temp_dc':
      return ctx.effectiveVitals.temp_dc;
    case 'vitals.resp_rate':
      return ctx.effectiveVitals.resp_rate;
    case 'vitals.consciousness':
      return ctx.effectiveVitals.consciousness;
    case 'vitals.on_supplemental_o2':
      return ctx.effectiveVitals.on_supplemental_o2;
    default:
      throw new Error(`Unknown AST field reference: ${field}`);
  }
}

export function evaluateAst(condition: AstCondition, ctx: AstContext): boolean {
  switch (condition.op) {
    case 'and':
      return condition.conditions.every((sub) => evaluateAst(sub, ctx));
    case 'or':
      return condition.conditions.some((sub) => evaluateAst(sub, ctx));
    case 'not':
      return !evaluateAst(condition.condition, ctx);
    case 'lt':
    case 'lte':
    case 'gt':
    case 'gte': {
      const actual = resolveField(condition.field, ctx);
      if (typeof actual !== 'number' || typeof condition.value !== 'number') {
        return false;
      }
      if (condition.op === 'lt') return actual < condition.value;
      if (condition.op === 'lte') return actual <= condition.value;
      if (condition.op === 'gt') return actual > condition.value;
      return actual >= condition.value;
    }
    case 'eq': {
      const actual = resolveField(condition.field, ctx);
      if (actual === null || actual === undefined) {
        return false;
      }
      return actual === condition.value;
    }
    case 'between': {
      const actual = resolveField(condition.field, ctx);
      if (typeof actual !== 'number') {
        return false;
      }
      return actual >= condition.min && actual <= condition.max;
    }
    case 'in': {
      const actual = resolveField(condition.field, ctx);
      if (actual === null || actual === undefined) {
        return false;
      }
      if (Array.isArray(actual)) {
        return actual.some((item) => condition.values.includes(item as number | string));
      }
      return condition.values.includes(actual as number | string);
    }
  }
}
