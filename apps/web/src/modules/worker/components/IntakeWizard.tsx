import { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Wizard } from '../../../core/ui';
import {
  PRIORITY_FROM_LEVEL,
  createClientUuid,
  enqueueOutboxEvent,
  offlineDb,
} from '../offline/db';
import { buildTriageInputsFromDraft } from '../offline/intakeHelpers';
import { evaluateStageALocal, getActivePathwaysLocal } from '../offline/triageConfig';
import type {
  IntakeDraftRecord,
  OfflineAudioClipRecord,
  OfflinePatientRecord,
  OfflineTriageResultRecord,
} from '../offline/types';
import { ComplaintStep } from './ComplaintStep';
import { DangerSignsStep } from './DangerSignsStep';
import { VitalsStep } from './VitalsStep';

export function IntakeWizard({
  patient,
  initialDraft,
  onSubmitted,
  onCancel,
}: {
  patient: OfflinePatientRecord;
  initialDraft: IntakeDraftRecord;
  onSubmitted: (resultRecord: OfflineTriageResultRecord) => void;
  onCancel: () => void;
}) {
  const { t } = useTranslation(['worker', 'triage', 'common']);
  const [draft, setDraft] = useState<IntakeDraftRecord>(initialDraft);
  const [clips, setClips] = useState<OfflineAudioClipRecord[]>([]);
  const [submitting, setSubmitting] = useState(false);

  const loadClips = useCallback(async () => {
    const rows = await offlineDb.audio_clips
      .where('intake_id')
      .equals(draft.id)
      .toArray();
    setClips(rows);
  }, [draft.id]);

  useEffect(() => {
    void loadClips();
  }, [loadClips]);

  // Autosave every step/field edit directly into Dexie so tab reload recovers exact draft.
  useEffect(() => {
    const saveDraft = async () => {
      await offlineDb.transaction('rw', [offlineDb.intakes, offlineDb.meta], async () => {
        await offlineDb.intakes.put(draft);
        await offlineDb.meta.put({ key: 'active_draft_id', value: draft.id });
      });
    };
    void saveDraft();
  }, [draft]);

  const rawInputs = useMemo(
    () => buildTriageInputsFromDraft(patient, draft),
    [patient, draft],
  );

  const activePathways = useMemo(() => getActivePathwaysLocal(rawInputs), [rawInputs]);
  const provisionalResult = useMemo(() => evaluateStageALocal(rawInputs), [rawInputs]);

  const steps = [
    t('worker:intake.step_complaint'),
    t('worker:intake.step_danger'),
    t('worker:intake.step_vitals'),
    t('worker:intake.step_review'),
  ];

  const handleSubmitIntake = async () => {
    setSubmitting(true);
    try {
      const now = new Date().toISOString();
      const finalResult = evaluateStageALocal(rawInputs);
      const triageRec: OfflineTriageResultRecord = {
        id: createClientUuid(),
        client_episode_id: draft.client_episode_id,
        stage: 'A',
        level: finalResult.level,
        active_pathways: activePathways,
        result: finalResult,
        evaluated_at: now,
      };
      const submittedDraft: IntakeDraftRecord = {
        ...draft,
        intake_status: 'submitted',
        updated_at: now,
      };

      await offlineDb.transaction(
        'rw',
        [
          offlineDb.intakes,
          offlineDb.vitals,
          offlineDb.triage_results,
          offlineDb.episodes,
          offlineDb.outbox,
          offlineDb.meta,
        ],
        async () => {
          await offlineDb.intakes.put(submittedDraft);
          await offlineDb.vitals.put({
            id: createClientUuid(),
            client_episode_id: draft.client_episode_id,
            vitals: draft.vitals,
            recorded_at: now,
          });
          await offlineDb.triage_results.put(triageRec);
          await offlineDb.episodes.put({
            client_episode_id: draft.client_episode_id,
            server_id: null,
            client_patient_id: patient.client_patient_id,
            status: finalResult.level === 'RED' ? 'emergency_transfer' : 'triaged',
            current_level: finalResult.level,
            sync_status: 'pending',
            created_at: now,
            updated_at: now,
          });
          await enqueueOutboxEvent(offlineDb, {
            type: 'intake_submitted',
            entity_id: draft.client_episode_id,
            priority: PRIORITY_FROM_LEVEL[finalResult.level],
            device_time: now,
            payload: {
              client_episode_id: draft.client_episode_id,
              client_patient_id: patient.client_patient_id,
              intake_id: draft.id,
              level: finalResult.level,
              triage_level: finalResult.level,
              urgency: finalResult.urgency,
              rules_hash: finalResult.rules_hash,
              clip_ids: clips.map((c) => c.client_clip_id),
              triage_result: {
                level: finalResult.level,
                urgency: finalResult.urgency,
                primary_pathway: activePathways[0] ?? 'adult',
                news2_score: finalResult.news2_score,
                fired_rule_ids: finalResult.fired_rule_ids,
                reasons: finalResult.reasons,
                engine_version: finalResult.engine_version,
                rules_version: finalResult.rules_version,
                rules_hash: finalResult.rules_hash,
              },
              intake: {
                symptoms: draft.symptoms,
                danger_signs: draft.danger_signs,
                complaint_notes: draft.complaint_notes,
                audio_lang: draft.audio_lang,
              },
              vitals: rawInputs.vitals,
            },
          });
          await offlineDb.meta.delete('active_draft_id');
        },
      );
      onSubmitted(triageRec);
    } finally {
      setSubmitting(false);
    }
  };

  const setStep = (step: 1 | 2 | 3 | 4) => {
    setDraft((prev) => ({ ...prev, step, updated_at: new Date().toISOString() }));
  };

  const toggleSymptom = (id: string) => {
    setDraft((prev) => {
      const exists = prev.symptoms.includes(id);
      const symptoms = exists
        ? prev.symptoms.filter((s) => s !== id)
        : [...prev.symptoms, id];
      return { ...prev, symptoms, updated_at: new Date().toISOString() };
    });
  };

  const yesOrUncertainDangerSigns = Object.entries(draft.danger_signs).filter(
    ([, ans]) => ans === 'yes' || ans === 'not_sure',
  );

  return (
    <div className="space-y-3" data-testid="intake-wizard-container">
      <div className="flex items-center justify-between rounded-panel border border-line bg-surface px-4 py-3 text-sm">
        <div>
          <span className="font-bold text-ink">{patient.name}</span> ·{' '}
          <span className="text-ink-soft">
            {patient.age_value} {patient.age_unit} · {patient.village}
          </span>
        </div>
        <button
          type="button"
          onClick={onCancel}
          data-testid="intake-cancel-btn"
          className="min-h-[44px] rounded-input border border-line bg-paper px-3 py-1.5 text-sm font-medium text-ink"
        >
          {t('common:actions.cancel')}
        </button>
      </div>

      <Wizard
        currentStep={draft.step}
        steps={steps}
        onBack={
          draft.step > 1
            ? () => setStep((draft.step - 1) as 1 | 2 | 3 | 4)
            : undefined
        }
        onNext={
          draft.step < 4
            ? () => setStep((draft.step + 1) as 1 | 2 | 3 | 4)
            : () => void handleSubmitIntake()
        }
        nextDisabled={submitting}
      >
        {draft.step === 1 ? (
          <ComplaintStep
            episodeId={draft.client_episode_id}
            intakeId={draft.id}
            consentChoice={draft.consent_choice}
            audioLang={draft.audio_lang}
            onAudioLangChange={(audio_lang) =>
              setDraft((p) => ({ ...p, audio_lang, updated_at: new Date().toISOString() }))
            }
            clips={clips}
            onClipsChange={loadClips}
            symptoms={draft.symptoms}
            onToggleSymptom={toggleSymptom}
            complaintNotes={draft.complaint_notes}
            onNotesChange={(complaint_notes) =>
              setDraft((p) => ({
                ...p,
                complaint_notes,
                updated_at: new Date().toISOString(),
              }))
            }
          />
        ) : null}

        {draft.step === 2 ? (
          <DangerSignsStep
            activePathways={activePathways}
            answers={draft.danger_signs}
            onAnswer={(id, ans) =>
              setDraft((p) => ({
                ...p,
                danger_signs: { ...p.danger_signs, [id]: ans },
                updated_at: new Date().toISOString(),
              }))
            }
          />
        ) : null}

        {draft.step === 3 ? (
          <VitalsStep
            activePathways={activePathways}
            vitals={draft.vitals}
            onChange={(vitals) =>
              setDraft((p) => ({ ...p, vitals, updated_at: new Date().toISOString() }))
            }
            provisionalResult={provisionalResult}
          />
        ) : null}

        {draft.step === 4 ? (
          <div className="space-y-4" data-testid="intake-review-step">
            <div className="rounded-panel border border-line bg-paper p-3 text-sm">
              <div className="flex items-center justify-between">
                <span className="font-bold text-ink">{t('worker:intake.step_complaint')}</span>
                <button
                  type="button"
                  onClick={() => setStep(1)}
                  className="min-h-[44px] px-2 font-semibold text-brand underline"
                >
                  {t('worker:intake.edit_step')}
                </button>
              </div>
              <p className="mt-1 text-ink-soft">
                {t('worker:intake.clips_recorded', { count: clips.length })} ·{' '}
                {draft.symptoms.length > 0
                  ? draft.symptoms.map((s) => t(`worker:complaint.symptoms.${s}`)).join(', ')
                  : t('worker:intake.none_selected')}
              </p>
            </div>

            <div className="rounded-panel border border-line bg-paper p-3 text-sm">
              <div className="flex items-center justify-between">
                <span className="font-bold text-ink">{t('worker:intake.step_danger')}</span>
                <button
                  type="button"
                  onClick={() => setStep(2)}
                  className="min-h-[44px] px-2 font-semibold text-brand underline"
                >
                  {t('worker:intake.edit_step')}
                </button>
              </div>
              {yesOrUncertainDangerSigns.length === 0 ? (
                <p className="mt-1 text-ink-soft">{t('worker:intake.none_selected')}</p>
              ) : (
                <ul className="mt-1 list-disc space-y-1 pl-5 text-ink">
                  {yesOrUncertainDangerSigns.map(([dsId, ans]) => (
                    <li key={dsId}>
                      {t(`triage:ds.${dsId}`)} — <strong>{t(`worker:danger.ans_${ans}`)}</strong>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <div className="rounded-panel border border-line bg-paper p-3 text-sm">
              <div className="flex items-center justify-between">
                <span className="font-bold text-ink">{t('worker:intake.step_vitals')}</span>
                <button
                  type="button"
                  onClick={() => setStep(3)}
                  className="min-h-[44px] px-2 font-semibold text-brand underline"
                >
                  {t('worker:intake.edit_step')}
                </button>
              </div>
              <dl className="mt-2 grid grid-cols-2 gap-x-4 gap-y-1 tabular-nums text-ink">
                <dt className="text-ink-soft">{t('worker:home.vitals_pulse')}</dt>
                <dd>{draft.vitals.pulse || '—'}</dd>
                <dt className="text-ink-soft">{t('worker:home.vitals_bp')}</dt>
                <dd>
                  {draft.vitals.sbp || '—'} / {draft.vitals.dbp || '—'}
                </dd>
                <dt className="text-ink-soft">{t('worker:home.vitals_spo2')}</dt>
                <dd>{draft.vitals.spo2 ? `${draft.vitals.spo2}%` : '—'}</dd>
                <dt className="text-ink-soft">{t('worker:home.vitals_temp')}</dt>
                <dd>
                  {draft.vitals.temp_value
                    ? `${draft.vitals.temp_value} °${draft.vitals.temp_unit}`
                    : '—'}
                </dd>
                <dt className="text-ink-soft">{t('worker:home.vitals_rr')}</dt>
                <dd>{draft.vitals.resp_rate || '—'}</dd>
              </dl>
            </div>
          </div>
        ) : null}
      </Wizard>
    </div>
  );
}
