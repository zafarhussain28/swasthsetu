import seedBundle from '../../../../../../data/facilities.seed.json';
import type { SwasthSetuOfflineDB } from './db';
import type { FacilityRecord, VillageRecord } from './types';

export interface FacilitiesSeedBundle {
  demo: boolean;
  version: string;
  district: string;
  blocks: string[];
  villages: VillageRecord[];
  facilities: FacilityRecord[];
}

export const STATIC_FACILITY_SEED = seedBundle as FacilitiesSeedBundle;

export async function seedOfflineBundleIfEmpty(db: SwasthSetuOfflineDB): Promise<void> {
  const alreadySeeded = await db.meta.get('bundle_seeded');
  if (alreadySeeded?.value === true) {
    return;
  }
  const facCount = await db.facilities.count();
  if (facCount === 0) {
    await db.facilities.bulkPut(STATIC_FACILITY_SEED.facilities);
  }
  const vilCount = await db.villages.count();
  if (vilCount === 0) {
    await db.villages.bulkPut(STATIC_FACILITY_SEED.villages);
  }
  await db.meta.put({ key: 'bundle_seeded', value: true });
}

/**
 * Pure great-circle distance in kilometres (Haversine formula), rounded to 1 decimal place.
 */
export function haversineKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const rEarthKm = 6371;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Math.round(rEarthKm * c * 10) / 10;
}
