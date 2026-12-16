import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import ar from './ar';
import fr, { type MessageKey } from './fr';

export type Locale = 'fr' | 'ar';
const dicts: Record<Locale, Record<MessageKey, string>> = { fr, ar };
const STORAGE_KEY = 'famiverse.locale';

interface I18n {
  locale: Locale;
  dir: 'ltr' | 'rtl';
  setLocale: (l: Locale) => void;
  t: (key: MessageKey, vars?: Record<string, string | number>) => string;
  /** Texte traduisible venant de la base : {"fr": "...", "ar": "..."} */
  tr: (v: Record<string, string> | null | undefined) => string;
  formatDate: (iso: string) => string;
}

const Ctx = createContext<I18n | null>(null);

export function I18nProvider({ children }: { children: ReactNode }) {
  const [locale, setLocaleState] = useState<Locale>(() => (localStorage.getItem(STORAGE_KEY) as Locale) || 'fr');
  const dir = locale === 'ar' ? 'rtl' : 'ltr';

  useEffect(() => {
    document.documentElement.lang = locale;
    document.documentElement.dir = dir;
  }, [locale, dir]);

  const setLocale = useCallback((l: Locale) => {
    localStorage.setItem(STORAGE_KEY, l);
    setLocaleState(l);
  }, []);

  const value = useMemo<I18n>(() => ({
    locale,
    dir,
    setLocale,
    t: (key, vars) => {
      let s = dicts[locale][key] ?? fr[key] ?? key;
      // Chaque valeur insérée (prénom, nombre, date) est isolée (U+2068…U+2069) : un prénom latin dans une phrase arabe,
      // ou l'inverse, ne mélange plus l'ordre des mots.
      if (vars) for (const [k, v] of Object.entries(vars)) s = s.replaceAll(`{${k}}`, `⁨${String(v)}⁩`);
      return s;
    },
    tr: (v) => (v ? v[locale] || v.fr || Object.values(v)[0] || '' : ''),
    // Chiffres occidentaux (0-9), usage courant au Maroc, en arabe comme en français.
    formatDate: (iso) => new Intl.DateTimeFormat(locale === 'ar' ? 'ar-MA-u-nu-latn' : 'fr-FR', { dateStyle: 'long' })
      .format(new Date(iso.length === 10 ? `${iso}T12:00:00` : iso)),
  }), [locale, dir, setLocale]);

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useI18n(): I18n {
  const v = useContext(Ctx);
  if (!v) throw new Error('I18nProvider manquant');
  return v;
}
