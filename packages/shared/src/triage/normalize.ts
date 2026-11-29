import type {
  AgePathway,
  ConsciousnessLevel,
  DangerSignAnswer,
  Pathway,
  Sex,
  TriageRulesConfig,
  VitalField,
} from '../rulesTypes.js';
import { evaluateAst } from './ast.js';
import type { EffectiveVitals, NormalizedTriageInput, RawTriageInputs } from './types.js';

const CONSCIOUSNESS_SET = new Set<string>([
  'alert',
  'new_confusion',
  'voice',
  'pain',
  'unresponsive',
]);

const SEX_SET = new Set<string>(['M', 'F', 'O', 'U']);

const VITAL_FIELD_SET = new Set<string>([
  'pulse',
  'sbp',
  'dbp',
  'spo2',
  'temp_dc',
  'resp_rate',
  'consciousness',
]);

function requireNonNegativeInt(value: number | null | undefined, field: string): number | null {
  if (value === null || value === undefined) {
    return null;
  }
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0) {
    throw new Error(`Field '${field}' must be a non-negative integer, got: ${String(value)}`);
  }
  return value;
}

function requireStrictInt(value: number | null | undefined, field: string): number | null {
  if (value === null || value === undefined) {
    return null;
  }
  if (typeof value !== 'number' || !Number.isInteger(value)) {
    throw new Error(`Vital field '${field}' must be an integer, got: ${String(value)}`);
  }
  return value;
}

/** Parse numeric or string decimal with at most 1 decimal digit into integer tenths. */
export function parseTenthsDecimal(value: number | string, field: string): number {
  const str = typeof value === 'number' ? (Number.isFinite(value) ? String(value) : 'NaN') : value.trim();
  const match = /^(-?\d+)(?:\.(\d))?$/.exec(str);
  if (!match) {
    throw new Error(`Field '${field}' must have at most 1 decimal place, got: ${String(value)}`);
  }
  const whole = Number.parseInt(match[1] ?? '0', 10);
  const tenth = match[2] ? Number.parseInt(match[2], 10) : 0;
  return whole < 0 ? whole * 10 - tenth : whole * 10 + tenth;
}

/** Convert Fahrenheit in integer tenths to Celsius in integer tenths (half-up, zero floats). */
export function fahrenheitTenthsToCelsiusTenths(tempDf: number): number {
  const numerator = (tempDf - 320) * 5;
  if (numerator >= 0) {
    return Math.floor((numerator + 4) / 9);
  }
  return -Math.floor((-numerator + 4) / 9);
}

function resolveTempDc(
  rawTempDc: number | null | undefined,
  rawTempC: number | string | null | undefined,
  rawTempF: number | string | null | undefined,
): number | null {
  if (rawTempDc !== null && rawTempDc !== undefined) {
    return requireStrictInt(rawTempDc, 'temp_dc');
  }
  if (rawTempC !== null && rawTempC !== undefined) {
    return parseTenthsDecimal(rawTempC, 'temp_c');
  }
  if (rawTempF !== null && rawTempF !== undefined) {
    const tempDf = parseTenthsDecimal(rawTempF, 'temp_f');
    return fahrenheitTenthsToCelsiusTenths(tempDf);
  }
  return null;
}

function resolveAge(inputs: RawTriageInputs, rules: TriageRulesConfig): {
  ageDays: number;
  ageMonths: number;
  ageYears: number;
  canonicalMonths: number;
  effectiveAgeDays: number;
  primaryPathway: AgePathway;
} {
  const daysPerYear = rules.age_pathways.conversion_factors.days_per_year;
  const daysPerMonth = rules.age_pathways.conversion_factors.days_per_month;
  const monthsPerYear = rules.age_pathways.conversion_factors.months_per_year;

  const dOpt = requireNonNegativeInt(inputs.age_days, 'age_days');
  const mOpt = requireNonNegativeInt(inputs.age_months, 'age_months');
  const yOpt = requireNonNegativeInt(inputs.age_years, 'age_years');

  if (dOpt === null && mOpt === null && yOpt === null) {
    throw new Error('At least one of age_days, age_months, or age_years must be provided');
  }

  const ageDays = dOpt ?? 0;
  const ageMonths = mOpt ?? 0;
  const ageYears = yOpt ?? 0;

  const rawTotalMonths = ageYears * monthsPerYear + ageMonths;
  let canonicalMonths: number;
  let resolvedYears: number;

  if (rawTotalMonths === 0 && ageDays <= 28) {
    canonicalMonths = 0;
    resolvedYears = 0;
  } else if (rawTotalMonths === 0 && ageDays >= 29) {
    if (ageDays < daysPerYear) {
      canonicalMonths = Math.floor(ageDays / daysPerMonth);
      resolvedYears = 0;
    } else {
      resolvedYears = Math.floor(ageDays / daysPerYear);
      canonicalMonths =
        resolvedYears * monthsPerYear +
        Math.min(monthsPerYear - 1, Math.floor((ageDays % daysPerYear) / daysPerMonth));
    }
  } else {
    canonicalMonths = rawTotalMonths;
    resolvedYears = Math.floor(rawTotalMonths / monthsPerYear);
  }

  const effectiveAgeDays = ageDays > 0 || canonicalMonths === 0 ? ageDays : canonicalMonths * daysPerMonth;

  const matchedBands = rules.age_pathways.primary_bands.filter((band) => {
    const dayOk =
      (band.min_age_days === null || effectiveAgeDays >= band.min_age_days) &&
      (band.max_age_days === null || effectiveAgeDays <= band.max_age_days);
    const monthOk =
      (band.min_months === null || canonicalMonths >= band.min_months) &&
      (band.max_months === null || canonicalMonths <= band.max_months);
    return dayOk && monthOk;
  });

  if (matchedBands.length !== 1 || !matchedBands[0]) {
    throw new Error(
      `Age routing ambiguity: matched ${matchedBands.length} bands for days=${effectiveAgeDays}, months=${canonicalMonths}`,
    );
  }

  return {
    ageDays,
    ageMonths,
    ageYears: resolvedYears,
    canonicalMonths,
    effectiveAgeDays,
    primaryPathway: matchedBands[0].pathway,
  };
}

export function normalize(inputs: RawTriageInputs, rules: TriageRulesConfig): NormalizedTriageInput {
  const age = resolveAge(inputs, rules);

  const sexRaw = inputs.sex ?? 'U';
  if (!SEX_SET.has(sexRaw)) {
    throw new Error(`Invalid sex value: ${String(sexRaw)}`);
  }
  const sex = sexRaw as Sex;
  const isPregnant = Boolean(inputs.is_pregnant);
  const postpartumWeeks = requireNonNegativeInt(inputs.postpartum_weeks, 'postpartum_weeks');

  const rawVitals = inputs.vitals ?? {};
  const consciousnessRaw = rawVitals.consciousness ?? null;
  if (consciousnessRaw !== null && !CONSCIOUSNESS_SET.has(consciousnessRaw)) {
    throw new Error(`Invalid consciousness value: ${String(consciousnessRaw)}`);
  }

  const notMeasuredList: VitalField[] = [];
  for (const field of inputs.not_measured ?? []) {
    const canonicalField = field === 'temp_c' || field === 'temp_f' ? 'temp_dc' : field;
    if (!VITAL_FIELD_SET.has(canonicalField)) {
      throw new Error(`Invalid field in not_measured: ${field}`);
    }
    if (!notMeasuredList.includes(canonicalField as VitalField)) {
      notMeasuredList.push(canonicalField as VitalField);
    }
  }
  const notMeasuredSet = new Set<string>(notMeasuredList);

  const vitals: EffectiveVitals = {
    pulse: notMeasuredSet.has('pulse') ? null : requireStrictInt(rawVitals.pulse, 'pulse'),
    sbp: notMeasuredSet.has('sbp') ? null : requireStrictInt(rawVitals.sbp, 'sbp'),
    dbp: notMeasuredSet.has('dbp') ? null : requireStrictInt(rawVitals.dbp, 'dbp'),
    spo2: notMeasuredSet.has('spo2') ? null : requireStrictInt(rawVitals.spo2, 'spo2'),
    temp_dc: notMeasuredSet.has('temp_dc')
      ? null
      : resolveTempDc(rawVitals.temp_dc, rawVitals.temp_c, rawVitals.temp_f),
    resp_rate: notMeasuredSet.has('resp_rate')
      ? null
      : requireStrictInt(rawVitals.resp_rate, 'resp_rate'),
    consciousness: notMeasuredSet.has('consciousness')
      ? null
      : (consciousnessRaw as ConsciousnessLevel | null),
    on_supplemental_o2: Boolean(rawVitals.on_supplemental_o2),
  };

  const symptoms = Array.from(new Set(inputs.symptoms ?? [])).sort();
  const knownConditions = Array.from(new Set(inputs.known_conditions ?? [])).sort();

  const dangerSigns: Record<string, DangerSignAnswer> = {};
  const dangerSignsYes: string[] = [];
  const dangerSignsNotSure: string[] = [];

  for (const key of Object.keys(inputs.danger_signs ?? {}).sort()) {
    const rawAns = inputs.danger_signs?.[key];
    let normalizedAns: DangerSignAnswer;
    if (rawAns === true || rawAns === 'yes') {
      normalizedAns = 'yes';
      dangerSignsYes.push(key);
    } else if (rawAns === false || rawAns === 'no') {
      normalizedAns = 'no';
    } else if (rawAns === 'not_sure') {
      normalizedAns = 'not_sure';
      dangerSignsNotSure.push(key);
    } else {
      throw new Error(`Invalid danger_sign answer for '${key}': ${String(rawAns)}`);
    }
    dangerSigns[key] = normalizedAns;
  }

  const baseNormalized: NormalizedTriageInput = {
    ageDays: age.ageDays,
    ageMonths: age.ageMonths,
    ageYears: age.ageYears,
    canonicalMonths: age.canonicalMonths,
    effectiveAgeDays: age.effectiveAgeDays,
    postpartumWeeks,
    sex,
    isPregnant,
    knownConditions,
    primaryPathway: age.primaryPathway,
    maternalActive: false,
    activePathways: [age.primaryPathway],
    vitals,
    notMeasured: notMeasuredList.sort(),
    symptoms,
    dangerSigns,
    dangerSignsYes,
    dangerSignsNotSure,
    stage: inputs.stage ?? 'A',
    phraseHits: inputs.phrase_hits ?? [],
    mlResult: inputs.ml_result ?? null,
  };

  const maternalActive = evaluateAst(rules.age_pathways.maternal_overlay.condition, {
    normalized: baseNormalized,
    effectiveVitals: vitals,
    anyNews2Score3: false,
  });

  const activePathways: Pathway[] = maternalActive
    ? [age.primaryPathway, 'maternal']
    : [age.primaryPathway];

  return {
    ...baseNormalized,
    maternalActive,
    activePathways,
  };
}
