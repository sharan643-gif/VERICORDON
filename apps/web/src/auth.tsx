import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { setCsrfToken } from './api';

export interface AuthUser {
  id: string;
  email: string;
  name: string;
}
export interface AuthOrg {
  id: string;
  name: string;
  slug?: string;
}
export interface AuthState {
  user: AuthUser;
  org: AuthOrg;
  role: 'owner' | 'admin' | 'member' | 'viewer';
  csrfToken: string;
}

interface AuthContextValue {
  auth: AuthState | null;
  loading: boolean;
  login: (email: string, password: string) => Promise<void>;
  register: (input: { email: string; password: string; name: string; orgName: string }) => Promise<void>;
  logout: () => Promise<void>;
  refresh: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

async function rawMe(): Promise<AuthState | null> {
  try {
    const res = await fetch('/api/v1/auth/me', { credentials: 'include' });
    if (!res.ok) return null;
    return (await res.json()) as AuthState;
  } catch {
    return null;
  }
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [auth, setAuth] = useState<AuthState | null>(null);
  const [loading, setLoading] = useState(true);

  const refresh = useCallback(async () => {
    const me = await rawMe();
    setAuth(me);
    setCsrfToken(me?.csrfToken ?? null);
    setLoading(false);
  }, []);

  useEffect(() => {
    void refresh();
    const onUnauthorized = () => {
      setAuth(null);
      setCsrfToken(null);
    };
    window.addEventListener('vc:unauthorized', onUnauthorized);
    return () => window.removeEventListener('vc:unauthorized', onUnauthorized);
  }, [refresh]);

  const login = useCallback(async (email: string, password: string) => {
    const res = await fetch('/api/v1/auth/login', {
      method: 'POST',
      credentials: 'include',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email, password }),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body?.error?.message ?? `Login failed (HTTP ${res.status})`);
    const next: AuthState = { user: body.user, org: body.org, role: body.role, csrfToken: body.csrfToken };
    setAuth(next);
    setCsrfToken(next.csrfToken);
  }, []);

  const register = useCallback(async (input: { email: string; password: string; name: string; orgName: string }) => {
    const res = await fetch('/api/v1/auth/register', {
      method: 'POST',
      credentials: 'include',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(input),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body?.error?.message ?? `Registration failed (HTTP ${res.status})`);
    const next: AuthState = { user: body.user, org: body.org, role: body.role, csrfToken: body.csrfToken };
    setAuth(next);
    setCsrfToken(next.csrfToken);
  }, []);

  const logout = useCallback(async () => {
    try {
      await fetch('/api/v1/auth/logout', { method: 'POST', credentials: 'include' });
    } catch {
      /* ignore */
    }
    setAuth(null);
    setCsrfToken(null);
  }, []);

  const value = useMemo(() => ({ auth, loading, login, register, logout, refresh }), [auth, loading, login, register, logout, refresh]);
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
