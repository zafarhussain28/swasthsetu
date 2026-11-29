import {
  Thermometer,
  Wind,
  HeartPulse,
  Droplets,
  Brain,
  Bandage,
  Baby,
  Activity,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { AudioLang } from '@swasthsetu/shared';
import type { ConsentChoice, OfflineAudioClipRecord } from '../offline/types';
import { AudioRecorder } from './AudioRecorder';

export const SYMPTOM_ITEMS = [
  { id: 'fever', icon: Thermometer },
  { id: 'cough', icon: Wind },
  { id: 'breathing_difficulty', icon: Wind },
  { id: 'chest_pain', icon: HeartPulse },
  { id: 'abdominal_pain', icon: Activity },
  { id: 'nausea_vomiting', icon: Droplets },
  { id: 'diarrhoea', icon: Droplets },
  { id: 'headache', icon: Brain },
  { id: 'dizziness', icon: Brain },
  { id: 'weakness_fatigue', icon: Activity },
  { id: 'injury', icon: Bandage },
  { id: 'poor_feeding', icon: Baby },
] as const;

export function ComplaintStep({
  episodeId,
  intakeId,
  consentChoice,
  audioLang,
  onAudioLangChange,
  clips,
  onClipsChange,
  symptoms,
  onToggleSymptom,
  complaintNotes,
  onNotesChange,
}: {
  episodeId: string;
  intakeId: string;
  consentChoice: ConsentChoice | null;
  audioLang: AudioLang;
  onAudioLangChange: (lang: AudioLang) => void;
  clips: readonly OfflineAudioClipRecord[];
  onClipsChange: () => Promise<void>;
  symptoms: readonly string[];
  onToggleSymptom: (id: string) => void;
  complaintNotes: string;
  onNotesChange: (text: string) => void;
}) {
  const { t } = useTranslation('worker');

  return (
    <div className="space-y-5" data-testid="complaint-step">
      <AudioRecorder
        episodeId={episodeId}
        intakeId={intakeId}
        consentChoice={consentChoice}
        audioLang={audioLang}
        onAudioLangChange={onAudioLangChange}
        clips={clips}
        onClipsChange={onClipsChange}
      />

      <div className="space-y-2">
        <h3 className="text-base font-bold text-ink">{t('complaint.symptoms_title')}</h3>
        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
          {SYMPTOM_ITEMS.map(({ id, icon: Icon }) => {
            const active = symptoms.includes(id);
            return (
              <button
                key={id}
                type="button"
                aria-pressed={active}
                onClick={() => onToggleSymptom(id)}
                data-testid={`symptom-btn-${id}`}
                className={`flex min-h-[56px] items-center gap-2 rounded-input border px-3 py-2.5 text-left text-sm font-semibold ${
                  active
                    ? 'border-brand bg-brand/10 text-brand'
                    : 'border-line bg-surface text-ink'
                }`}
              >
                <Icon className="h-5 w-5 shrink-0" aria-hidden="true" />
                <span className="leading-snug">{t(`complaint.symptoms.${id}`)}</span>
              </button>
            );
          })}
        </div>
      </div>

      <div className="flex flex-col gap-1.5">
        <label htmlFor="complaint-notes" className="text-base font-medium text-ink">
          {t('complaint.notes_label')}
        </label>
        <textarea
          id="complaint-notes"
          rows={2}
          value={complaintNotes}
          onChange={(e) => onNotesChange(e.target.value)}
          placeholder={t('complaint.notes_placeholder')}
          className="rounded-input border border-line bg-surface p-3 text-base text-ink"
        />
      </div>
    </div>
  );
}
