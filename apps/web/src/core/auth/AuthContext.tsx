import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { z } from 'zod';
import { apiRequest } from '../api/client';
import { offlineDb } from '../../modules/worker/offline/db';
import {
  saveOfflineWorkerSession,
  verifyOfflinePin,
  type VerifyPinResult,
} from '../../modules/worker/offline/offlineAuth';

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
  offlineUnlocked: boolean;
  login: (identifier: string, password: string) => Promise<UserSummary>;
  unlockWithPin: (pin: string) => Promise<VerifyPinResult>;
  setupOfflinePin: (pin: string) => Promise<void>;
  activateDemoWorkerOfflineSession: (input: {
    name: string;
    pin: string;
    langPref?: 'en' | 'hi' | 'te';
  }) => Promise<UserSummary>;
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
  const [offlineUnlocked, setOfflineUnlocked] = useState<boolean>(false);

  const refreshUser = useCallback(async () => {
    setLoading(true);
    try {
      const me = await apiRequest('/api/v1/me', UserSummarySchema);
      setUser(me);
      setOfflineUnlocked(false);
    } catch {
      setUser((prev) => (offlineUnlocked ? prev : null));
    } finally {
      setLoading(false);
    }
  }, [offlineUnlocked]);

  useEffect(() => {
    if (initialUser === null) {
      void refreshUser();
    }
    const onStorage = (e: StorageEvent) => {
      if (e.key === 'swasthsetu_session_role' && initialUser === null) {
        void refreshUser();
      }
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, [initialUser, refreshUser]);

  const login = useCallback(async (identifier: string, password: string) => {
    const res = await apiRequest('/api/v1/auth/login', AuthResponseSchema, {
      method: 'POST',
      body: JSON.stringify({ identifier, password }),
    });
    if (import.meta.env.VITE_DEMO_MODE === 'true' && res.user.role === 'worker') {
      try {
        const existing = await offlineDb.session.get('active');
        if (!existing) {
          await saveOfflineWorkerSession(offlineDb, { user: res.user, pin: '1234' });
        }
      } catch {
        // Ignore IndexedDB error during login
      }
    }
    try {
      window.localStorage.setItem('swasthsetu_session_role', `${res.user.role}:${Date.now()}`);
    } catch {
      // Ignore storage error
    }
    setUser(res.user);
    setOfflineUnlocked(false);
    return res.user;
  }, []);

  const unlockWithPin = useCallback(async (pin: string) => {
    const result = await verifyOfflinePin(offlineDb, pin);
    if (result.ok) {
      setUser(result.user);
      setOfflineUnlocked(true);
    }
    return result;
  }, []);

  const setupOfflinePin = useCallback(
    async (pin: string) => {
      if (!user || user.role !== 'worker') {
        throw new Error('Only signed-in workers can set an offline PIN.');
      }
      await saveOfflineWorkerSession(offlineDb, { user, pin });
    },
    [user],
  );

  // Gated strictly behind VITE_DEMO_MODE=true; real worker onboarding is roster + invite code + OTP in M8 (D-13).
  const activateDemoWorkerOfflineSession = useCallback(
    async ({
      name,
      pin,
      langPref = 'en',
    }: {
      name: string;
      pin: string;
      langPref?: 'en' | 'hi' | 'te';
    }) => {
      if (import.meta.env.VITE_DEMO_MODE !== 'true') {
        throw new Error('Demo worker self-registration is disabled outside demo mode.');
      }
      const cleanName = name.trim();
      if (cleanName.length < 2) {
        throw new Error('Worker name must be at least 2 characters.');
      }
      const demoUser: UserSummary = {
        id: `demo-worker-${Date.now()}`,
        role: 'worker',
        name: cleanName,
        lang_pref: langPref,
        status: 'approved',
      };
      await saveOfflineWorkerSession(offlineDb, { user: demoUser, pin });
      setUser(demoUser);
      setOfflineUnlocked(true);
      return demoUser;
    },
    [],
  );

  const logout = useCallback(async () => {
    try {
      if (typeof navigator === 'undefined' || navigator.onLine) {
        await apiRequest('/api/v1/auth/logout', z.object({ status: z.string() }), {
          method: 'POST',
        });
      }
    } catch {
      // Offline logout clears runtime auth state cleanly.
    } finally {
      setUser(null);
      setOfflineUnlocked(false);
    }
  }, []);

  return (
    <AuthContext.Provider
      value={{
        user,
        loading,
        offlineUnlocked,
        login,
        unlockWithPin,
        setupOfflinePin,
        activateDemoWorkerOfflineSession,
        logout,
        refreshUser,
      }}
    >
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
