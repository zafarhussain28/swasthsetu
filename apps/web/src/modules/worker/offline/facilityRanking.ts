import { haversineKm } from './facilities';
import type { FacilityRecord } from './types';

export const DEFAULT_STALE_DAYS = 30;

export interface RankedFacilityItem {
  facility: FacilityRecord;
  distanceKm: number | null;
  ageDays: number;
  isStale: boolean;
}

/**
 * Evaluates whether a facility is open at `now` (IST, Asia/Kolkata UTC+05:30).
 */
export function isFacilityOpenNow(facility: FacilityRecord, now = new Date()): boolean {
  if (facility.open_24x7 || /24x7/i.test(facility.hours)) {
    return true;
  }
  const match = /(\d{1,2}):(\d{2})\s*-\s*(\d{1,2}):(\d{2})/.exec(facility.hours);
  if (!match) {
    return false;
  }
  const startMin =
    Number.parseInt(match[1] ?? '0', 10) * 60 + Number.parseInt(match[2] ?? '0', 10);
  const endMin =
    Number.parseInt(match[3] ?? '0', 10) * 60 + Number.parseInt(match[4] ?? '0', 10);

  const utcMinutes = now.getUTCHours() * 60 + now.getUTCMinutes();
  const istMinutes = (utcMinutes + 330) % (24 * 60);
  return istMinutes >= startMin && istMinutes <= endMin;
}

export function getFacilityStaleness(
  facility: FacilityRecord,
  now = new Date(),
  staleDays = DEFAULT_STALE_DAYS,
): { ageDays: number; isStale: boolean } {
  const verifiedMs = Date.parse(facility.last_verified);
  if (Number.isNaN(verifiedMs)) {
    return { ageDays: staleDays + 1, isStale: true };
  }
  const ageDays = Math.max(0, Math.floor((now.getTime() - verifiedMs) / (24 * 60 * 60 * 1000)));
  return { ageDays, isStale: ageDays > staleDays };
}

/**
 * Emergency selection per docs/05 §9:
 * capabilities include 'emergency' AND (open_24x7 OR open now).
 * Does NOT restrict by facility type (so 24x7 emergency-tagged PHCs qualify).
 */
export function qualifiesForEmergency(facility: FacilityRecord, now = new Date()): boolean {
  const hasEmergencyCap = facility.capabilities.includes('emergency');
  return hasEmergencyCap && (facility.open_24x7 || isFacilityOpenNow(facility, now));
}

function toRankedItem(
  facility: FacilityRecord,
  coords: { lat: number; lng: number } | null,
  now: Date,
): RankedFacilityItem {
  const distanceKm = coords ? haversineKm(coords.lat, coords.lng, facility.lat, facility.lng) : null;
  const { ageDays, isStale } = getFacilityStaleness(facility, now);
  return { facility, distanceKm, ageDays, isStale };
}

function compareRankedItems(a: RankedFacilityItem, b: RankedFacilityItem): number {
  if (a.facility.available !== b.facility.available) {
    return a.facility.available ? -1 : 1;
  }
  if (a.distanceKm !== null && b.distanceKm !== null && a.distanceKm !== b.distanceKm) {
    return a.distanceKm - b.distanceKm;
  }
  if (a.distanceKm !== null && b.distanceKm === null) return -1;
  if (a.distanceKm === null && b.distanceKm !== null) return 1;
  return a.facility.name.localeCompare(b.facility.name);
}

/**
 * Ranks emergency-capable facilities. Unavailable facilities stay in the list
 * greyed out BELOW available facilities so workers see both options clearly.
 */
export function rankEmergencyFacilities(
  facilities: readonly FacilityRecord[],
  coords: { lat: number; lng: number } | null,
  now = new Date(),
): RankedFacilityItem[] {
  return facilities
    .filter((f) => qualifiesForEmergency(f, now))
    .map((f) => toRankedItem(f, coords, now))
    .sort(compareRankedItems);
}

export function findNearestPhc(
  facilities: readonly FacilityRecord[],
  coords: { lat: number; lng: number } | null,
  now = new Date(),
): RankedFacilityItem | null {
  const phcs = facilities
    .filter((f) => f.type === 'PHC')
    .map((f) => toRankedItem(f, coords, now))
    .sort(compareRankedItems);
  return phcs[0] ?? null;
}

export function rankAllFacilities(
  facilities: readonly FacilityRecord[],
  typeFilter: FacilityRecord['type'] | 'ALL',
  coords: { lat: number; lng: number } | null,
  now = new Date(),
): RankedFacilityItem[] {
  return facilities
    .filter((f) => typeFilter === 'ALL' || f.type === typeFilter)
    .map((f) => toRankedItem(f, coords, now))
    .sort(compareRankedItems);
}
