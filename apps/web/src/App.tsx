import { AuthProvider, type UserSummary } from './core/auth/AuthContext';
import { AppRouter } from './app/router';

export function App({ initialUser = null }: { initialUser?: UserSummary | null }) {
  return (
    <AuthProvider initialUser={initialUser}>
      <AppRouter />
    </AuthProvider>
  );
}
