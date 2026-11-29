import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { z } from 'zod';
import { apiRequest } from '../api/client';

export type UserRole = 'worker' | 'doctor' | 'patient' | 'admin';

export const UserSummarySchema = z.object({
  id: z.string(),
  role: z.enum(['worker', 'doctor', 'patient', 'admin']),
  name: z.string(),
  lang_pref: z.enum(['en', 'hi', 'te']),
  status: z.string(),
});

export type UserSummary = z.infer<typeof UserSummarySchema>;

const AuthResponseSchema = z.object({
  user: UserSummarySchema,
  csrf_token: z.string(),
});

interface AuthContextValue {
  user: UserSummary | null;
  loading: boolean;
  login: (identifier: string, password: string) => Promise<UserSummary>;
  logout: () => Promise<void>;
  refreshUser: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({
  children,
  initialUser = null,
}: {
  children: ReactNode;
  initialUser?: UserSummary | null;
}) {
  const [user, setUser] = useState<UserSummary | null>(initialUser);
  const [loading, setLoading] = useState<boolean>(initialUser === null);

  const refreshUser = useCallback(async () => {
    setLoading(true);
    try {
      const me = await apiRequest('/api/v1/me', UserSummarySchema);
      setUser(me);
    } catch {
      setUser(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (initialUser === null) {
      void refreshUser();
    }
  }, [initialUser, refreshUser]);

  const login = useCallback(async (identifier: string, password: string) => {
    const res = await apiRequest('/api/v1/auth/login', AuthResponseSchema, {
      method: 'POST',
      body: JSON.stringify({ identifier, password }),
    });
    setUser(res.user);
    return res.user;
  }, []);

  const logout = useCallback(async () => {
    try {
      await apiRequest('/api/v1/auth/logout', z.object({ status: z.string() }), {
        method: 'POST',
      });
    } finally {
      setUser(null);
    }
  }, []);

  return (
    <AuthContext.Provider value={{ user, loading, login, logout, refreshUser }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used inside AuthProvider');
  }
  return ctx;
}
