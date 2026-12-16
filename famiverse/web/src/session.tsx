import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { api, ApiError, type Family, type Profile } from './api';
import { useI18n } from './i18n';
import { applyTheme, type ThemePref } from './theme';

interface Session {
  loading: boolean;
  needsSetup: boolean;
  user: Profile | null;
  family: Family | null;
  refresh: () => Promise<void>;
  setUser: (u: Profile) => void;
  logout: () => Promise<void>;
}

const Ctx = createContext<Session | null>(null);

export function SessionProvider({ children }: { children: ReactNode }) {
  const { setLocale } = useI18n();
  const [state, setState] = useState<{ loading: boolean; needsSetup: boolean; user: Profile | null; family: Family | null }>(
    { loading: true, needsSetup: false, user: null, family: null },
  );

  const refresh = useCallback(async () => {
    try {
      const me = await api.me();
      setLocale(me.user.locale);
      setState({ loading: false, needsSetup: false, user: me.user, family: me.family });
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) {
        const s = await api.setupStatus().catch(() => ({ needsSetup: false }));
        setState({ loading: false, needsSetup: s.needsSetup, user: null, family: null });
      } else {
        setState((s) => ({ ...s, loading: false }));
      }
    }
  }, [setLocale]);

  useEffect(() => { void refresh(); }, [refresh]);

  const setUser = useCallback((u: Profile) => {
    setLocale(u.locale);
    setState((s) => ({ ...s, user: u }));
  }, [setLocale]);

  const logout = useCallback(async () => {
    await api.logout().catch(() => undefined);
    setState((s) => ({ ...s, user: null, family: null }));
  }, []);

  // Thème du profil connecté ; sans profil (écran « Qui es-tu ? »), automatique.
  const pref = (state.user?.displayPrefs as { theme?: ThemePref } | undefined)?.theme;
  useEffect(() => { if (!state.loading) applyTheme(state.user ? pref : 'auto'); }, [state.loading, state.user, pref]);

  return <Ctx.Provider value={{ ...state, refresh, setUser, logout }}>{children}</Ctx.Provider>;
}

export function useSession(): Session {
  const v = useContext(Ctx);
  if (!v) throw new Error('SessionProvider manquant');
  return v;
}
