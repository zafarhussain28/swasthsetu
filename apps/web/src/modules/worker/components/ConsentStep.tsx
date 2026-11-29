import { Volume2, CheckCircle2, MicOff, XCircle } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { SupportedLang } from '@swasthsetu/shared';
import type { ConsentChoice } from '../offline/types';

const LANG_SPEECH_LOCALE: Record<SupportedLang, string> = {
  en: 'en-IN',
  hi: 'hi-IN',
  te: 'te-IN',
};

export function ConsentStep({
  patientName,
  defaultLang,
  value,
  onSelect,
}: {
  patientName: string;
  defaultLang: SupportedLang;
  value: ConsentChoice | null;
  onSelect: (choice: ConsentChoice, lang: SupportedLang) => void;
}) {
  const { t } = useTranslation('worker');
  const [consentLang, setConsentLang] = useState<SupportedLang>(defaultLang);
  const [speechNotice, setSpeechNotice] = useState<string | null>(null);

  const consentText = t('consent.script_text', {
    lng: consentLang,
    name: patientName,
  });

  const handleReadAloud = () => {
    setSpeechNotice(null);
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
      setSpeechNotice(t('consent.tts_unavailable'));
      return;
    }
    try {
      window.speechSynthesis.cancel();
      const utter = new SpeechSynthesisUtterance(consentText);
      utter.lang = LANG_SPEECH_LOCALE[consentLang];
      window.speechSynthesis.speak(utter);
    } catch {
      setSpeechNotice(t('consent.tts_unavailable'));
    }
  };

  return (
    <section className="space-y-4 rounded-panel border border-line bg-surface p-5" data-testid="consent-step">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-lg font-bold text-ink">{t('consent.title')}</h2>
        <div role="group" aria-label={t('consent.script_lang_label')} className="inline-flex rounded-input border border-line bg-paper p-0.5">
          {(['en', 'hi', 'te'] as const).map((lang) => (
            <button
              key={lang}
              type="button"
              onClick={() => setConsentLang(lang)}
              aria-pressed={consentLang === lang}
              data-testid={`consent-lang-${lang}`}
              className={`min-h-[48px] min-w-[48px] rounded-input px-3 text-sm font-semibold ${
                consentLang === lang ? 'bg-brand text-brand-ink' : 'text-ink'
              }`}
            >
              {lang.toUpperCase()}
            </button>
          ))}
        </div>
      </div>

      <div className="rounded-panel border border-line bg-paper p-4 text-base leading-relaxed text-ink" lang={consentLang}>
        <p data-testid="consent-script-text">{consentText}</p>
        <p className="mt-2 text-xs text-ink-soft">{t('consent.prototype_note', { lng: consentLang })}</p>
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <button
          type="button"
          onClick={handleReadAloud}
          data-testid="consent-read-aloud"
          className="inline-flex min-h-[48px] items-center gap-2 rounded-input border border-line bg-paper px-4 py-2 text-sm font-semibold text-brand"
        >
          <Volume2 className="h-4 w-4" aria-hidden="true" />
          <span>{t('consent.read_aloud')}</span>
        </button>
        {speechNotice ? <span className="text-sm text-ink-soft">{speechNotice}</span> : null}
      </div>

      <div className="grid gap-3 pt-2">
        <button
          type="button"
          onClick={() => onSelect('agree', consentLang)}
          aria-pressed={value === 'agree'}
          data-testid="consent-choice-agree"
          className={`flex min-h-[52px] items-center gap-3 rounded-input border px-4 py-3 text-left font-semibold ${
            value === 'agree'
              ? 'border-triage-green bg-triage-green-bg text-triage-green'
              : 'border-line bg-surface text-ink'
          }`}
        >
          <CheckCircle2 className="h-5 w-5 shrink-0" aria-hidden="true" />
          <span>{t('consent.choice_agree')}</span>
        </button>

        <button
          type="button"
          onClick={() => onSelect('decline_recording', consentLang)}
          aria-pressed={value === 'decline_recording'}
          data-testid="consent-choice-decline-recording"
          className={`flex min-h-[52px] items-center gap-3 rounded-input border px-4 py-3 text-left font-semibold ${
            value === 'decline_recording'
              ? 'border-triage-yellow bg-triage-yellow-bg text-triage-yellow'
              : 'border-line bg-surface text-ink'
          }`}
        >
          <MicOff className="h-5 w-5 shrink-0" aria-hidden="true" />
          <span>{t('consent.choice_decline_recording')}</span>
        </button>

        <button
          type="button"
          onClick={() => onSelect('decline_all', consentLang)}
          aria-pressed={value === 'decline_all'}
          data-testid="consent-choice-decline-all"
          className={`flex min-h-[52px] items-center gap-3 rounded-input border px-4 py-3 text-left font-semibold ${
            value === 'decline_all'
              ? 'border-triage-red bg-triage-red-bg text-triage-red'
              : 'border-line bg-surface text-ink'
          }`}
        >
          <XCircle className="h-5 w-5 shrink-0" aria-hidden="true" />
          <span>{t('consent.choice_decline_all')}</span>
        </button>
      </div>
    </section>
  );
}
