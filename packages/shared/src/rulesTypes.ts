export type TriageLevel = 'RED' | 'YELLOW' | 'GREEN';
export type AgePathway = 'neonate' | 'child' | 'older_child' | 'adult';
export type Pathway = AgePathway | 'maternal';
export type SupportedLang = 'en' | 'hi' | 'te';
export type AudioLang = 'hi' | 'te' | 'unknown';
export type ClinicianReviewStatus = 'pending' | 'approved' | 'changed' | 'rejected';
export type ConsciousnessLevel = 'alert' | 'new_confusion' | 'voice' | 'pain' | 'unresponsive';
export type DangerSignAnswer = 'yes' | 'no' | 'not_sure';
export type VitalField = 'pulse' | 'sbp' | 'dbp' | 'spo2' | 'temp_dc' | 'resp_rate' | 'consciousness';
export type Sex = 'M' | 'F' | 'O' | 'U';

export interface ReviewMeta {
  clinician_review: ClinicianReviewStatus;
  reviewed_by: string | null;
  reviewed_at: string | null;
  source_doc: string;
  notes: string;
}

export type AstCondition =
  | { op: 'lt' | 'lte' | 'gt' | 'gte' | 'eq'; field: string; value: number | string | boolean }
  | { op: 'between'; field: string; min: number; max: number }
  | { op: 'in'; field: string; values: readonly (number | string)[] }
  | { op: 'and' | 'or'; conditions: readonly AstCondition[] }
  | { op: 'not'; condition: AstCondition };

export interface VitalBounds {
  hard_min: number;
  hard_max: number;
  confirm_min: number | null;
  confirm_max: number | null;
}

export interface VitalBoundsWithReview extends VitalBounds, ReviewMeta {
  id: string;
}

export interface IntegerBand {
  min: number | null;
  max: number | null;
  points: 0 | 1 | 2 | 3;
}

export interface BooleanScore {
  value: boolean;
  points: 0 | 1 | 2 | 3;
}

export interface EnumScore {
  values: readonly ConsciousnessLevel[];
  points: 0 | 1 | 2 | 3;
}

export interface DangerSignItem extends ReviewMeta {
  id: string;
  active: true;
  pathways: readonly Pathway[];
  level: 'RED' | 'YELLOW';
  label_key: string;
  reason_key: string;
  icon: string;
  linked_vital_condition: AstCondition | null;
}

export type RuleCategory =
  | 'adult_hard_red_vital'
  | 'adult_single3_escalate'
  | 'older_child_universal_red'
  | 'maternal_vital'
  | 'child_vital'
  | 'child_fast_breathing'
  | 'neonate_vital'
  | 'compound_red'
  | 'atypical';

export interface RuleItem extends ReviewMeta {
  id: string;
  active: boolean;
  category: RuleCategory;
  level: TriageLevel;
  pathways: readonly Pathway[];
  condition: AstCondition;
  reason_key: string;
  explain_params: readonly string[];
}

export interface ProposedAdditionItem extends ReviewMeta {
  id: string;
  active: false;
  kind: 'danger_sign' | 'rule';
  level: TriageLevel | 'TBD';
  pathways: readonly Pathway[];
  reason_key: string;
}

export interface RequiredVitalsSpec extends ReviewMeta {
  id: string;
  required_vitals: readonly VitalField[];
  optional_vitals: readonly VitalField[];
  critical_vitals: readonly VitalField[];
}

export interface PrimaryAgeBand extends ReviewMeta {
  id: string;
  pathway: AgePathway;
  min_age_days: number | null;
  max_age_days: number | null;
  min_months: number | null;
  max_months: number | null;
  reason_key: string;
}

export interface TriageRulesConfig {
  $schema?: string;
  version: string;
  clinician_review: ClinicianReviewStatus;
  reviewed_by: string | null;
  reviewed_at: string | null;
  units: {
    temperature_canonical: 'temp_dc';
    temperature_conversion: ReviewMeta & {
      id: string;
      formula: '((temp_df - 320) * 5 + 4) // 9';
      rounding: 'half_up_integer_tenths_c';
      max_input_decimals: 1;
      test_vectors: readonly {
        input_f_tenths: number;
        expected_temp_dc: number;
        display_c: string;
      }[];
    };
  };
  vital_validation: ReviewMeta & {
    id: string;
    integer_fields: readonly string[];
    one_decimal_input_fields: readonly ('temp_c' | 'temp_f')[];
    consciousness_values: readonly ConsciousnessLevel[];
    default_bounds: Record<'pulse' | 'sbp' | 'dbp' | 'spo2' | 'temp_dc' | 'resp_rate', VitalBounds>;
    cross_field_blocks: readonly {
      id: string;
      field_a: string;
      op: 'gte' | 'gt' | 'lte' | 'lt' | 'eq';
      field_b: string;
      reason_key: string;
    }[];
    pathway_overrides: {
      neonate: {
        resp_rate: VitalBoundsWithReview;
      };
    };
    confirm_prompt_rule: ReviewMeta & {
      id: string;
      min_level: TriageLevel;
      flag: 'verify_reading';
      reason_key: string;
    };
  };
  age_pathways: {
    conversion_factors: {
      days_per_year: 365;
      days_per_month: 30;
      months_per_year: 12;
    };
    primary_bands: readonly PrimaryAgeBand[];
    maternal_overlay: ReviewMeta & {
      id: string;
      pathway: 'maternal';
      applies_in_addition: true;
      max_postpartum_weeks: number;
      condition: AstCondition;
      reason_key: string;
    };
  };
  required_vitals_by_pathway: Record<Pathway, RequiredVitalsSpec>;
  news2: ReviewMeta & {
    id: string;
    use_scale2: boolean;
    applies_to: readonly Pathway[];
    secondary_check_for: readonly string[];
    abnormal_vital_definition: 'any_parameter_news2_score_3';
    tables: {
      resp_rate: readonly IntegerBand[];
      spo2: readonly IntegerBand[];
      on_supplemental_o2: readonly BooleanScore[];
      sbp: readonly IntegerBand[];
      pulse: readonly IntegerBand[];
      consciousness: readonly EnumScore[];
      temp_dc: readonly IntegerBand[];
    };
    aggregate_mapping: {
      red_min_score: 7;
      yellow_same_day_min: 5;
      yellow_same_day_max: 6;
      yellow_same_day_flag: 'urgency=same_day';
      single_param_score: 3;
      single_param_min_level: 'YELLOW';
      green_max_score: 4;
      red_reason_key: string;
      yellow_same_day_reason_key: string;
      single_param_reason_key: string;
    };
  };
  older_child_policy: ReviewMeta & {
    id: string;
    uses_adult_danger_signs: true;
    computes_news2_aggregate: false;
    single3_min_level: 'YELLOW';
    single3_reason_key: string;
    clinician_question: string;
  };
  danger_signs: readonly DangerSignItem[];
  rules: readonly RuleItem[];
  missing_data: ReviewMeta & {
    id: string;
    missing_required_vital_level: TriageLevel;
    missing_required_vital_reason_key: string;
    multiple_critical_missing_min_count: number;
    multiple_critical_missing_level: TriageLevel;
    multiple_critical_missing_flag: string;
    multiple_critical_missing_reason_key: string;
    not_sure_default_level: TriageLevel;
    not_sure_escalate_level: TriageLevel;
    not_sure_re_ask_flag_prefix: string;
    not_sure_default_reason_key: string;
    not_sure_escalated_reason_key: string;
  };
  emergency_numbers: ReviewMeta & {
    id: string;
    ambulance: string;
    unified: string;
  };
  proposed_additions: readonly ProposedAdditionItem[];
}

export interface LoadedTriageRules {
  rules: TriageRulesConfig;
  rulesHash: string;
}
