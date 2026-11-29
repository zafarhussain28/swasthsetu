import { useTranslation } from 'react-i18next';
import { EmptyState, Header } from '../../core/ui';

export default function PatientHome() {
  const { t } = useTranslation(['common', 'patient']);
  return (
    <div className="min-h-screen bg-paper">
      <Header roleLabel={t('common:roles.patient')} />
      <main className="mx-auto max-w-xl space-y-4 p-4">
        <h1 className="text-xl font-bold text-ink">{t('patient:next_step.title')}</h1>
        <EmptyState />
      </main>
    </div>
  );
}
