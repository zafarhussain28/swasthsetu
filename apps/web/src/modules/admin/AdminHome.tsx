import { useTranslation } from 'react-i18next';
import { EmptyState, Header } from '../../core/ui';

export default function AdminHome() {
  const { t } = useTranslation(['common', 'admin']);
  return (
    <div className="min-h-screen bg-paper">
      <Header roleLabel={t('common:roles.admin')} />
      <main className="mx-auto max-w-5xl space-y-4 p-4">
        <h1 className="text-xl font-bold text-ink">{t('admin:console.title')}</h1>
        <p className="text-sm text-ink-soft">{t('admin:console.no_phi_notice')}</p>
        <EmptyState />
      </main>
    </div>
  );
}
