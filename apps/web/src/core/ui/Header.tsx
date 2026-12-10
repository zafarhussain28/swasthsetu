import { OctagonAlert } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { switchLanguage, type SupportedLang } from '../i18n';
import { StatusChip } from './StatusChip';

const LANG_OPTIONS: Array<{ code: SupportedLang; label: string }> = [
  { code: 'en', label: 'EN' },
  { code: 'hi', label: 'हिं' },
  { code: 'te', label: 'తె' },
];

export function Header({
  roleLabel,
  pendingSyncCount = 0,
  showEmergencyButton = false,
  onEmergencyClick,
}: {
  roleLabel?: string;
  pendingSyncCount?: number;
  showEmergencyButton?: boolean;
  onEmergencyClick?: () => void;
}) {
  const { t, i18n } = useTranslation('common');
  const [online, setOnline] = useState<boolean>(
    typeof navigator !== 'undefined' ? navigator.onLine : true,
  );

  useEffect(() => {
    const onOnline = () => setOnline(true);
    const onOffline = () => setOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  const currentLang = (i18n.language as SupportedLang) || 'en';
  const isDemoMode = import.meta.env.VITE_DEMO_MODE === 'true';

  return (
    <header className="border-b border-line bg-surface">
      {isDemoMode ? (
        <div
          role="status"
          data-testid="header-demo-ribbon"
          className="bg-triage-yellow-bg px-4 py-1 text-center text-xs font-bold text-triage-yellow border-b border-triage-yellow/30"
        >
          {t('demo.ribbon')}
        </div>
      ) : null}
      <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-4 py-3">
        <div className="flex items-center gap-3">
          <span className="text-xl font-bold text-brand">{t('app.name')}</span>
          {roleLabel ? (
            <span className="rounded-chip border border-line bg-paper px-3 py-1 text-sm font-medium text-ink-soft">
              {roleLabel}
            </span>
          ) : null}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <StatusChip status={online ? 'online' : 'offline'} />
          {pendingSyncCount > 0 ? (
            <StatusChip
              status="pending"
              label={t('header.sync_pending', { count: pendingSyncCount })}
            />
          ) : null}

          <div
            role="group"
            aria-label={t('header.language_label')}
            className="inline-flex rounded-input border border-line bg-paper p-0.5"
          >
            {LANG_OPTIONS.map((opt) => (
              <button
                key={opt.code}
                type="button"
                aria-pressed={currentLang === opt.code}
                onClick={() => void switchLanguage(opt.code)}
                data-testid={`lang-btn-${opt.code}`}
                className={`min-h-[48px] min-w-[48px] rounded-input px-3 text-sm font-semibold ${
                  currentLang === opt.code
                    ? 'bg-brand text-brand-ink'
                    : 'text-ink hover:bg-surface'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          {showEmergencyButton ? (
            <button
              type="button"
              onClick={onEmergencyClick}
              data-testid="header-emergency-btn"
              className="inline-flex min-h-[48px] items-center gap-2 rounded-input bg-triage-red px-4 py-2 text-sm font-bold text-white"
            >
              <OctagonAlert className="h-4 w-4" aria-hidden="true" />
              <span>{t('header.emergency_btn')}</span>
            </button>
          ) : null}
        </div>
      </div>
    </header>
  );
}
