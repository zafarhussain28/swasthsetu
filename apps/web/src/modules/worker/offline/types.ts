import type {
  AudioLang,
  ConsciousnessLevel,
  DangerSignAnswer,
  Pathway,
  Sex,
  SupportedLang,
  TriageLevel,
  TriageOutput,
  VitalField,
} from '@swasthsetu/shared';

export type PhoneOwner = 'self' | 'family' | 'asha';
export type ConsentChoice = 'agree' | 'decline_recording' | 'decline_all';
export type NotMeasuredReason = 'device_missing' | 'uncooperative' | 'refused' | 'battery_dead';
export type OutboxPriority = 0 | 1 | 2 | 3; // 0=RED, 1=YELLOW, 2=GREEN, 3=other
export type OutboxStatus = 'pending' | 'syncing' | 'synced' | 'rejected';

export interface OfflineSessionRecord {
  id: 'active';
  user_id: string;
  role: 'worker';
  name: string;
  lang_pref: SupportedLang;
  device_id: string;
  cached_refresh_token: string;
  pin_salt_b64: string;
  pin_hash_b64: string;
  pin_attempts: number;
  pin_locked: boolean;
  activated_at: string;
  last_online_auth_at: string;
  offline_max_days: number;
}

export interface OfflinePatientRecord {
  client_patient_id: string;
  server_id: string | null;
  name: string;
  sex: Sex;
  age_value: number;
  age_unit: 'days' | 'months' | 'years';
  village: string;
  phone: string;
  phone_owner: PhoneOwner;
  shared_phone: boolean;
  preferred_lang: SupportedLang;
  allergies: string;
  is_pregnant: boolean;
  postpartum_weeks: number | null;
  consent_choice: ConsentChoice | null;
  consent_recorded_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface OfflineEpisodeRecord {
  client_episode_id: string;
  server_id: string | null;
  client_patient_id: string | null;
  status: string;
  current_level: TriageLevel;
  sync_status: 'pending' | 'synced' | 'failed';
  created_at: string;
  updated_at: string;
}

export interface VitalsDraftState {
  pulse: string;
  sbp: string;
  dbp: string;
  spo2: string;
  temp_value: string;
  temp_unit: 'C' | 'F';
  resp_rate: string;
  consciousness: ConsciousnessLevel | null;
  on_supplemental_o2: boolean;
  not_measured: Partial<Record<VitalField, NotMeasuredReason>>;
}

export interface IntakeDraftRecord {
  id: string;
  client_episode_id: string;
  client_patient_id: string | null;
  step: 1 | 2 | 3 | 4;
  intake_status: 'draft' | 'submitted';
  consent_choice: ConsentChoice | null;
  audio_lang: AudioLang;
  symptoms: string[];
  complaint_notes: string;
  danger_signs: Record<string, DangerSignAnswer>;
  vitals: VitalsDraftState;
  updated_at: string;
}

export interface OfflineVitalsRecord {
  id: string;
  client_episode_id: string;
  vitals: VitalsDraftState;
  recorded_at: string;
}

export interface OfflineAudioClipRecord {
  client_clip_id: string;
  client_episode_id: string;
  intake_id: string;
  audio_lang: AudioLang;
  mime_type: string;
  duration_sec: number;
  noisy_warning: boolean;
  size_bytes: number;
  sha256: string;
  blob: Blob;
  sync_status: 'pending' | 'synced' | 'failed';
  created_at: string;
}

export interface OfflineTriageResultRecord {
  id: string;
  client_episode_id: string;
  stage: 'A' | 'B';
  level: TriageLevel;
  active_pathways: readonly Pathway[];
  result: TriageOutput;
  evaluated_at: string;
}

export interface OfflineTaskRecord {
  id: string;
  client_episode_id: string;
  title: string;
  status: 'pending' | 'done';
  priority: TriageLevel;
  due_at: string;
}

export interface OfflineMessageRecord {
  id: string;
  client_episode_id: string;
  body_en: string;
  body_hi: string;
  body_te: string;
  told_patient: boolean;
  received_at: string;
}

export interface VillageRecord {
  id: string;
  name: string;
  block: string;
  lat: number;
  lng: number;
}

export interface FacilityRecord {
  id: string;
  name: string;
  type: 'DH' | 'CHC' | 'PHC' | 'SUB_CENTRE' | 'LAB' | 'PHARMACY';
  block: string;
  village: string;
  lat: number;
  lng: number;
  phone: string;
  hours: string;
  open_24x7: boolean;
  last_verified: string;
  available: boolean;
  unavailable_reason?: string;
  emergency_capable: boolean;
  capabilities: string[];
  cost_band: string;
  demo: boolean;
}

export interface OutboxEventRecord {
  client_event_id: string;
  type: string;
  entity_id: string;
  payload: Record<string, unknown>;
  priority: OutboxPriority;
  device_time: string;
  attempts: number;
  status: OutboxStatus;
  last_error?: string;
}

export interface MetaRecord {
  key: string;
  value: unknown;
}
