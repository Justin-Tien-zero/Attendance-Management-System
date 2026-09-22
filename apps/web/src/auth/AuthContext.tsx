import type { AuthenticatedUser, Locale } from '@ams/shared';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { authApi } from '../api/auth';
import { setSessionLostHandler } from '../api/client';
import { changeLocale, currentLocale } from '../i18n';

interface AuthState {
  user: AuthenticatedUser | null;
  /** 首次載入時尚未確認登入狀態 */
  loading: boolean;
  login: (email: string, password: string) => Promise<AuthenticatedUser>;
  logout: () => Promise<void>;
  refreshUser: () => Promise<void>;
  setUser: (user: AuthenticatedUser | null) => void;
  /** 切換語系：立即生效，已登入時同步到伺服端 */
  setLocale: (locale: Locale) => Promise<void>;
}

const AuthContext = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<AuthenticatedUser | null>(null);
  const [loading, setLoading] = useState(true);

  const refreshUser = useCallback(async () => {
    try {
      const me = await authApi.me();
      setUser(me);
      // 伺服端的語系偏好優先於本機儲存
      if (me.locale !== currentLocale()) await changeLocale(me.locale);
    } catch {
      setUser(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refreshUser();
    setSessionLostHandler(() => setUser(null));
  }, [refreshUser]);

  const login = useCallback(async (email: string, password: string) => {
    const me = await authApi.login({ email, password });
    setUser(me);
    if (me.locale !== currentLocale()) await changeLocale(me.locale);
    return me;
  }, []);

  const logout = useCallback(async () => {
    try {
      await authApi.logout();
    } finally {
      setUser(null);
    }
  }, []);

  const setLocale = useCallback(
    async (locale: Locale) => {
      await changeLocale(locale);
      if (user) {
        await authApi.updateLocale(locale).catch(() => undefined);
        setUser({ ...user, locale });
      }
    },
    [user],
  );

  const value = useMemo(
    () => ({ user, loading, login, logout, refreshUser, setUser, setLocale }),
    [user, loading, login, logout, refreshUser, setLocale],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthState {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
}
