import { useTranslation } from 'react-i18next';
import { EmptyState, Header, SafetyBanner } from '../../core/ui';

export default function DoctorHome() {
  const { t } = useTranslation(['common', 'doctor']);
  return (
    <div className="min-h-screen bg-paper">
      <Header roleLabel={t('common:roles.doctor')} />
      <main className="mx-auto max-w-5xl space-y-4 p-4">
        <SafetyBanner />
        <h1 className="text-xl font-bold text-ink">{t('doctor:queue.title')}</h1>
        <EmptyState />
      </main>
    </div>
  );
}
