'use client';

import { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { api, getToken, setToken } from './api';

export interface Me {
  id: string;
  email: string;
  name: string;
  role: 'SUPER_ADMIN' | 'ACCOUNT_MANAGER';
  mfaEnabled: boolean;
  canViewFinance: boolean;
  canEnterFinance: boolean;
}

interface AuthCtx {
  user: Me | null;
  loading: boolean;
  isAdmin: boolean;
  signIn: (token: string, user: Me) => void;
  signOut: () => void;
  refresh: () => Promise<void>;
}

const Ctx = createContext<AuthCtx | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<Me | null>(null);
  const [loading, setLoading] = useState(true);

  const refresh = useCallback(async () => {
    if (!getToken()) {
      setUser(null);
      setLoading(false);
      return;
    }
    try {
      setUser(await api<Me>('/auth/me'));
    } catch {
      setUser(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    refresh();
  }, [refresh]);

  const signIn = (token: string, u: Me) => {
    setToken(token);
    setUser(u);
  };
  const signOut = () => {
    setToken(null);
    setUser(null);
    window.location.href = '/login';
  };

  return (
    <Ctx.Provider value={{ user, loading, isAdmin: user?.role === 'SUPER_ADMIN', signIn, signOut, refresh }}>{children}</Ctx.Provider>
  );
}

export function useAuth() {
  const c = useContext(Ctx);
  if (!c) throw new Error('useAuth outside AuthProvider');
  return c;
}
