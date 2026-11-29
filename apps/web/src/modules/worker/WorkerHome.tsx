import { useTranslation } from 'react-i18next';
import { EmptyState, Header, SafetyBanner } from '../../core/ui';

export default function WorkerHome() {
  const { t } = useTranslation(['common', 'worker']);
  return (
    <div className="min-h-screen bg-paper">
      <Header roleLabel={t('common:roles.worker')} showEmergencyButton />
      <main className="mx-auto max-w-xl space-y-4 p-4">
        <SafetyBanner />
        <h1 className="text-xl font-bold text-ink">{t('worker:home.title')}</h1>
        <EmptyState />
      </main>
    </div>
  );
}
