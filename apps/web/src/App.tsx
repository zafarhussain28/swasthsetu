import { AuthProvider, type UserSummary } from './core/auth/AuthContext';
import { AppRouter } from './app/router';
import { usePwaLifecycle } from './core/pwa/usePwaLifecycle';

export function App({ initialUser = null }: { initialUser?: UserSummary | null }) {
  usePwaLifecycle(false);
  return (
    <AuthProvider initialUser={initialUser}>
      <AppRouter />
    </AuthProvider>
  );
}
