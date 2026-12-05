import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Navigate } from 'react-router-dom';
import { useAuth, type UserRole } from './AuthContext';
import { ErrorState, LoadingState } from '../ui/States';

export function RequireRole({
  allowed,
  children,
}: {
  allowed: UserRole[];
  children: ReactNode;
}) {
  const { user, loading } = useAuth();
  const { t } = useTranslation(['common', 'errors']);

  if (loading) {
    return <LoadingState label={t('common:states.loading')} />;
  }
  if (!user) {
    return <Navigate to="/login" replace />;
  }
  if (!allowed.includes(user.role)) {
    return (
      <ErrorState
        title={t('errors:session_collision_title')}
        message={t('errors:session_collision_body', {
          role: t(`common:roles.${user.role}`),
        })}
      />
    );
  }
  return <>{children}</>;
}
