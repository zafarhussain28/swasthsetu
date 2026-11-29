import type {
  AgePathway,
  ConsciousnessLevel,
  DangerSignAnswer,
  Pathway,
  Sex,
  TriageLevel,
  VitalField,
} from '../rulesTypes.js';

export const TRIAGE_ENGINE_VERSION = '1.0.0';

export interface RawVitalsInput {
  pulse?: number | null;
  sbp?: number | null;
  dbp?: number | null;
  spo2?: number | null;
  temp_dc?: number | null;
  temp_c?: number | string | null;
  temp_f?: number | string | null;
  resp_rate?: number | null;
  consciousness?: ConsciousnessLevel | null;
  on_supplemental_o2?: boolean | null;
}

export interface PhraseHitInput {
  danger_sign_id: string;
  phrase?: string;
  level_hint: TriageLevel;
  confidence?: number;
}

export interface MlResultInput {
  level_hint: TriageLevel;
  probability?: number;
  factors?: readonly string[];
}

export interface RawTriageInputs {
  age_days?: number | null;
  age_months?: number | null;
  age_years?: number | null;
  sex?: Sex | null;
  is_pregnant?: boolean | null;
  postpartum_weeks?: number | null;
  known_conditions?: readonly string[];
  vitals?: RawVitalsInput | null;
  not_measured?: readonly string[];
  symptoms?: readonly string[];
  danger_signs?: Readonly<Record<string, DangerSignAnswer | boolean>>;
  stage?: 'A' | 'B';
  phrase_hits?: readonly PhraseHitInput[];
  ml_result?: MlResultInput | null;
}

export interface EffectiveVitals {
  pulse: number | null;
  sbp: number | null;
  dbp: number | null;
  spo2: number | null;
  temp_dc: number | null;
  resp_rate: number | null;
  consciousness: ConsciousnessLevel | null;
  on_supplemental_o2: boolean;
}

export interface NormalizedTriageInput {
  ageDays: number;
  ageMonths: number;
  ageYears: number;
  canonicalMonths: number;
  effectiveAgeDays: number;
  postpartumWeeks: number | null;
  sex: Sex;
  isPregnant: boolean;
  knownConditions: readonly string[];
  primaryPathway: AgePathway;
  maternalActive: boolean;
  activePathways: readonly Pathway[];
  vitals: EffectiveVitals;
  notMeasured: readonly VitalField[];
  symptoms: readonly string[];
  dangerSigns: Readonly<Record<string, DangerSignAnswer>>;
  dangerSignsYes: readonly string[];
  dangerSignsNotSure: readonly string[];
  stage: 'A' | 'B';
  phraseHits: readonly PhraseHitInput[];
  mlResult: MlResultInput | null;
}

export interface ValidationBlockItem {
  field: string;
  reason_key: string;
}

export interface ValidationResult {
  effectiveVitals: EffectiveVitals;
  hardBlocks: readonly ValidationBlockItem[];
  confirmPrompts: readonly ValidationBlockItem[];
  invalidFields: readonly VitalField[];
}

export interface News2Evaluation {
  breakdown: Readonly<Record<string, number>>;
  totalScore: number;
  anyScore3: boolean;
}

export type TriageLayer =
  | 'validation'
  | 'hard_rule'
  | 'danger_sign'
  | 'pathway'
  | 'missing_data'
  | 'atypical'
  | 'stage_b';

export interface TriageReason {
  rule_id: string;
  reason_key: string;
  level: TriageLevel;
  layer: TriageLayer;
  params: Readonly<Record<string, string | number>>;
}

export interface LayerEvaluation {
  level: TriageLevel;
  reasons: readonly TriageReason[];
  flags: readonly string[];
  firedRuleIds: readonly string[];
}

export interface TriageOutput {
  level: TriageLevel;
  urgency: 'none' | 'same_day' | 'immediate';
  primary_pathway: AgePathway;
  active_pathways: readonly Pathway[];
  news2_score: number | null;
  news2_breakdown: Readonly<Record<string, number>> | null;
  any_news2_score_3: boolean;
  fired_rule_ids: readonly string[];
  reasons: readonly TriageReason[];
  flags: readonly string[];
  validation: {
    hard_blocks: readonly ValidationBlockItem[];
    confirm_prompts: readonly ValidationBlockItem[];
  };
  engine_version: string;
  rules_version: string;
  rules_hash: string;
  stage: 'A' | 'B';
}
