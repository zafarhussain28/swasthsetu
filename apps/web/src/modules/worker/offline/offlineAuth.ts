import type { UserSummary } from '../../../core/auth/AuthContext';
import { createClientUuid, type SwasthSetuOfflineDB } from './db';
import type { OfflineSessionRecord } from './types';

export const MAX_PIN_ATTEMPTS = 5;
export const DEFAULT_OFFLINE_MAX_DAYS = 7;
const PBKDF2_ITERATIONS = 100_000;

function toBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i] ?? 0);
  }
  return btoa(binary);
}

function fromBase64(b64: string): Uint8Array {
  const binary = atob(b64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

function constantTimeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= (a[i] ?? 0) ^ (b[i] ?? 0);
  }
  return diff === 0;
}

async function derivePinHash(pin: string, salt: Uint8Array): Promise<Uint8Array> {
  const enc = new TextEncoder();
  const keyMaterial = await crypto.subtle.importKey('raw', enc.encode(pin), 'PBKDF2', false, [
    'deriveBits',
  ]);
  const bits = await crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      salt: salt as BufferSource,
      iterations: PBKDF2_ITERATIONS,
      hash: 'SHA-256',
    },
    keyMaterial,
    256,
  );
  return new Uint8Array(bits);
}

export function isValidPinFormat(pin: string): boolean {
  return /^\d{4,6}$/.test(pin);
}

export async function saveOfflineWorkerSession(
  db: SwasthSetuOfflineDB,
  input: {
    user: UserSummary;
    pin: string;
    cachedRefreshToken?: string;
    deviceId?: string;
    offlineMaxDays?: number;
    nowIso?: string;
  },
): Promise<OfflineSessionRecord> {
  if (input.user.role !== 'worker') {
    throw new Error('Offline PIN unlock is restricted to worker accounts.');
  }
  if (!isValidPinFormat(input.pin)) {
    throw new Error('PIN must be 4 to 6 digits.');
  }
  const salt = new Uint8Array(16);
  crypto.getRandomValues(salt);
  const hash = await derivePinHash(input.pin, salt);
  const now = input.nowIso ?? new Date().toISOString();

  const existing = await db.session.get('active');
  const record: OfflineSessionRecord = {
    id: 'active',
    user_id: input.user.id,
    role: 'worker',
    name: input.user.name,
    lang_pref: input.user.lang_pref,
    device_id: input.deviceId ?? existing?.device_id ?? createClientUuid(),
    cached_refresh_token: input.cachedRefreshToken ?? existing?.cached_refresh_token ?? 'offline-cached',
    pin_salt_b64: toBase64(salt),
    pin_hash_b64: toBase64(hash),
    pin_attempts: 0,
    pin_locked: false,
    activated_at: existing?.activated_at ?? now,
    last_online_auth_at: now,
    offline_max_days: input.offlineMaxDays ?? DEFAULT_OFFLINE_MAX_DAYS,
  };
  await db.session.put(record);
  return record;
}

export function getOfflineWindowStatus(
  session: OfflineSessionRecord,
  now = new Date(),
): { expired: boolean; daysRemaining: number } {
  const lastAuthMs = Date.parse(session.last_online_auth_at);
  const maxMs = session.offline_max_days * 24 * 60 * 60 * 1000;
  const elapsed = Math.max(0, now.getTime() - lastAuthMs);
  const expired = Number.isNaN(lastAuthMs) || elapsed > maxMs;
  const daysRemaining = expired
    ? 0
    : Math.max(0, Math.ceil((maxMs - elapsed) / (24 * 60 * 60 * 1000)));
  return { expired, daysRemaining };
}

export type VerifyPinResult =
  | { ok: true; user: UserSummary; daysRemaining: number }
  | {
      ok: false;
      reason: 'no_session' | 'expired' | 'locked' | 'invalid_pin';
      remainingAttempts: number;
    };

export async function verifyOfflinePin(
  db: SwasthSetuOfflineDB,
  pin: string,
  now = new Date(),
): Promise<VerifyPinResult> {
  const session = await db.session.get('active');
  if (!session) {
    return { ok: false, reason: 'no_session', remainingAttempts: 0 };
  }
  const windowStatus = getOfflineWindowStatus(session, now);
  if (windowStatus.expired) {
    return { ok: false, reason: 'expired', remainingAttempts: 0 };
  }
  if (session.pin_locked || session.pin_attempts >= MAX_PIN_ATTEMPTS) {
    return { ok: false, reason: 'locked', remainingAttempts: 0 };
  }
  if (!isValidPinFormat(pin)) {
    const nextAttempts = session.pin_attempts + 1;
    const locked = nextAttempts >= MAX_PIN_ATTEMPTS;
    await db.session.update('active', { pin_attempts: nextAttempts, pin_locked: locked });
    return {
      ok: false,
      reason: locked ? 'locked' : 'invalid_pin',
      remainingAttempts: Math.max(0, MAX_PIN_ATTEMPTS - nextAttempts),
    };
  }

  const salt = fromBase64(session.pin_salt_b64);
  const expectedHash = fromBase64(session.pin_hash_b64);
  const candidateHash = await derivePinHash(pin, salt);
  if (!constantTimeEqual(candidateHash, expectedHash)) {
    const nextAttempts = session.pin_attempts + 1;
    const locked = nextAttempts >= MAX_PIN_ATTEMPTS;
    await db.session.update('active', { pin_attempts: nextAttempts, pin_locked: locked });
    return {
      ok: false,
      reason: locked ? 'locked' : 'invalid_pin',
      remainingAttempts: Math.max(0, MAX_PIN_ATTEMPTS - nextAttempts),
    };
  }

  await db.session.update('active', { pin_attempts: 0, pin_locked: false });
  return {
    ok: true,
    user: {
      id: session.user_id,
      role: 'worker',
      name: session.name,
      lang_pref: session.lang_pref,
      status: 'active',
    },
    daysRemaining: windowStatus.daysRemaining,
  };
}
