import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { api } from './api';
import type { QualityPreset } from '../../../shared/protocol';

export interface Me { id: string; name: string; email: string; role: 'SUPER_ADMIN' | 'STAFF' }
export interface Settings {
  organizationName: string; defaultQuality: QualityPreset; defaultInviteExpirySec: number; defaultMaxDurationSec: number;
  maxOpenSessionsPerStaff: number; sessionDataRetentionDays: number; auditRetentionDays: number;
}
interface AuthState { user: Me | null; settings: Settings | null; timezone: string; loading: boolean; refresh: () => Promise<void>; logout: () => Promise<void> }

const Ctx = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<Me | null>(null);
  const [settings, setSettings] = useState<Settings | null>(null);
  const [timezone, setTimezone] = useState('Asia/Kuala_Lumpur');
  const [loading, setLoading] = useState(true);
  const refresh = useCallback(async () => {
    try {
      const r = await api<{ user: Me; settings: Settings; timezone: string }>('/api/auth/me');
      setUser(r.user); setSettings(r.settings); setTimezone(r.timezone);
    } catch { setUser(null); }
    finally { setLoading(false); }
  }, []);
  const logout = useCallback(async () => { await api('/api/auth/logout', { method: 'POST' }).catch(() => {}); setUser(null); }, []);
  useEffect(() => { void refresh(); }, [refresh]);
  return <Ctx.Provider value={{ user, settings, timezone, loading, refresh, logout }}>{children}</Ctx.Provider>;
}

export function useAuth() {
  const c = useContext(Ctx);
  if (!c) throw new Error('useAuth outside AuthProvider');
  return c;
}

export const isAdmin = (u: Me | null) => u?.role === 'SUPER_ADMIN';

export function useTheme() {
  const [dark, setDark] = useState(() => document.documentElement.classList.contains('dark'));
  const toggle = () => {
    const next = !dark;
    setDark(next);
    document.documentElement.classList.toggle('dark', next);
    localStorage.setItem('adicca:theme', next ? 'dark' : 'light');
  };
  return { dark, toggle };
}

export function initTheme() {
  const saved = localStorage.getItem('adicca:theme');
  const dark = saved ? saved === 'dark' : window.matchMedia?.('(prefers-color-scheme: dark)').matches;
  document.documentElement.classList.toggle('dark', Boolean(dark));
}
