import { Building2, Flag, Phone } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { enqueueOutboxEvent, offlineDb } from '../offline/db';
import { rankAllFacilities } from '../offline/facilityRanking';
import type { FacilityRecord, VillageRecord } from '../offline/types';

const FACILITY_TYPES: ReadonlyArray<FacilityRecord['type'] | 'ALL'> = [
  'ALL',
  'DH',
  'CHC',
  'PHC',
  'SUB_CENTRE',
  'LAB',
  'PHARMACY',
];

export function FacilityFinderPanel() {
  const { t } = useTranslation('worker');
  const [facilities, setFacilities] = useState<FacilityRecord[]>([]);
  const [villages, setVillages] = useState<VillageRecord[]>([]);
  const [selectedType, setSelectedType] = useState<FacilityRecord['type'] | 'ALL'>('ALL');
  const [selectedVillageId, setSelectedVillageId] = useState<string>('vil-01');

  const loadData = useCallback(async () => {
    const [facs, vils] = await Promise.all([
      offlineDb.facilities.toArray(),
      offlineDb.villages.toArray(),
    ]);
    setFacilities(facs);
    setVillages(vils);
    if (vils.length > 0 && !vils.some((v) => v.id === selectedVillageId)) {
      setSelectedVillageId(vils[0]?.id ?? '');
    }
  }, [selectedVillageId]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const refCoords = useMemo(() => {
    const v = villages.find((item) => item.id === selectedVillageId);
    return v ? { lat: v.lat, lng: v.lng } : null;
  }, [villages, selectedVillageId]);

  const ranked = useMemo(
    () => rankAllFacilities(facilities, selectedType, refCoords),
    [facilities, selectedType, refCoords],
  );

  const handleReportUnavailable = async (f: FacilityRecord) => {
    const now = new Date().toISOString();
    await offlineDb.transaction('rw', [offlineDb.facilities, offlineDb.outbox], async () => {
      await offlineDb.facilities.update(f.id, {
        available: false,
        unavailable_reason: 'Reported unavailable by worker (offline)',
      });
      await enqueueOutboxEvent(offlineDb, {
        type: 'facility_unavailability_reported',
        entity_id: f.id,
        priority: 3,
        device_time: now,
        payload: { facility_id: f.id },
      });
    });
    await loadData();
  };

  return (
    <section className="space-y-3" data-testid="facility-finder-panel">
      <div className="flex items-center gap-2">
        <Building2 className="h-5 w-5 text-brand" aria-hidden="true" />
        <h2 className="text-lg font-bold text-ink">{t('facilities.title')}</h2>
      </div>

      <div className="flex flex-wrap gap-2">
        <label htmlFor="finder-village" className="sr-only">
          {t('register.village')}
        </label>
        <select
          id="finder-village"
          value={selectedVillageId}
          onChange={(e) => setSelectedVillageId(e.target.value)}
          className="min-h-[48px] rounded-input border border-line bg-surface px-3 py-2 text-sm text-ink"
        >
          {villages.map((v) => (
            <option key={v.id} value={v.id}>
              {v.name} ({v.block})
            </option>
          ))}
        </select>

        <div className="flex flex-wrap gap-1">
          {FACILITY_TYPES.map((ft) => (
            <button
              key={ft}
              type="button"
              aria-pressed={selectedType === ft}
              onClick={() => setSelectedType(ft)}
              className={`min-h-[44px] rounded-input border px-2.5 py-1 text-xs font-semibold ${
                selectedType === ft
                  ? 'border-brand bg-brand text-brand-ink'
                  : 'border-line bg-surface text-ink'
              }`}
            >
              {ft}
            </button>
          ))}
        </div>
      </div>

      {ranked.length === 0 ? (
        <p className="rounded-panel border border-line bg-surface p-4 text-sm text-ink-soft">
          {t('facilities.empty')}
        </p>
      ) : (
        <div className="space-y-2">
          {ranked.map(({ facility: f, distanceKm, ageDays, isStale }) => (
            <div
              key={f.id}
              data-testid={`finder-row-${f.id}`}
              className={`rounded-panel border p-3.5 ${
                f.available
                  ? 'border-line bg-surface text-ink'
                  : 'border-line bg-paper/60 text-ink-soft opacity-65'
              }`}
            >
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <div className="font-bold">{f.name}</div>
                  <div className="text-xs text-ink-soft">
                    {f.type} · {f.hours}
                    {distanceKm !== null
                      ? ` · ${t('emergency.approx_km', { km: distanceKm })}`
                      : ''}
                  </div>
                </div>
                <div className="flex flex-wrap gap-1">
                  {!f.available ? (
                    <span className="rounded-chip border border-triage-red/40 bg-triage-red-bg px-2 py-0.5 text-xs font-bold text-triage-red">
                      {t('emergency.reported_unavailable')}
                    </span>
                  ) : null}
                  {isStale ? (
                    <span className="rounded-chip border border-triage-yellow/40 bg-triage-yellow-bg px-2 py-0.5 text-xs font-bold text-triage-yellow">
                      {t('emergency.stale_verified', { days: ageDays })}
                    </span>
                  ) : null}
                </div>
              </div>
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <a
                  href={`tel:${f.phone}`}
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-input border border-line bg-paper px-3 py-1.5 text-xs font-semibold text-brand"
                >
                  <Phone className="h-3.5 w-3.5" aria-hidden="true" />
                  <span className="tabular-nums">{f.phone}</span>
                </a>
                {f.available ? (
                  <button
                    type="button"
                    onClick={() => void handleReportUnavailable(f)}
                    className="inline-flex min-h-[44px] items-center gap-1.5 rounded-input border border-line bg-paper px-3 py-1.5 text-xs font-medium text-ink-soft"
                  >
                    <Flag className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>{t('facilities.report_unavailable')}</span>
                  </button>
                ) : null}
              </div>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
