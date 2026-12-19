import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import type { MessageKey } from './fr';
import { nameIn, onNamesChange, refreshNames } from '../names';

export type Locale = 'fr' | 'ar';
type Dict = Record<MessageKey, string>;
const STORAGE_KEY = 'famiverse.locale';

// Allègement (19 déc. 2026) : chaque appareil ne télécharge que la langue choisie ;
// l'autre n'est chargée que si quelqu'un change de langue.
const loaders: Record<Locale, () => Promise<{ default: Dict }>> = {
  fr: () => import('./fr') as Promise<{ default: Dict }>,
  ar: () => import('./ar'),
};
const loaded: Partial<Record<Locale, Dict>> = {};
const pending: Partial<Record<Locale, Promise<Dict>>> = {};
function loadDict(l: Locale): Promise<Dict> {
  if (loaded[l]) return Promise.resolve(loaded[l]);
  return (pending[l] ??= loaders[l]().then((m) => (loaded[l] = m.default)).catch((e: unknown) => { delete pending[l]; throw e; }));
}
function initialLocale(): Locale {
  return localStorage.getItem(STORAGE_KEY) === 'ar' ? 'ar' : 'fr';
}
// Le téléchargement commence dès l'ouverture, en même temps que le reste.
void loadDict(initialLocale()).catch(() => undefined);

interface I18n {
  locale: Locale;
  dir: 'ltr' | 'rtl';
  setLocale: (l: Locale) => void;
  t: (key: MessageKey, vars?: Record<string, string | number>) => string;
  /** La clé existe-t-elle dans les textes ? */
  has: (key: string) => key is MessageKey;
  /** Texte traduisible venant de la base : {"fr": "...", "ar": "..."} */
  tr: (v: Record<string, string> | null | undefined) => string;
  /** Prénom affiché : sa version arabe quand l'écran est en arabe (si un parent l'a renseignée). */
  nm: (name: string | null | undefined) => string;
  formatDate: (iso: string) => string;
}

const Ctx = createContext<I18n | null>(null);

export function I18nProvider({ children }: { children: ReactNode }) {
  const [locale, setLocaleState] = useState<Locale>(initialLocale);
  const [dict, setDict] = useState<Dict | undefined>(() => loaded[locale]);
  const [failed, setFailed] = useState(false);
  const dir = locale === 'ar' ? 'rtl' : 'ltr';
  const [namesV, setNamesV] = useState(0);
  useEffect(() => { const off = onNamesChange(() => setNamesV((v) => v + 1)); void refreshNames(); return off; }, []);

  useEffect(() => {
    document.documentElement.lang = locale;
    document.documentElement.dir = dir;
  }, [locale, dir]);

  // Première ouverture : attendre les textes de la langue choisie.
  useEffect(() => {
    if (dict) return;
    let alive = true;
    loadDict(locale).then((d) => { if (alive) setDict(d); }).catch(() => { if (alive) setFailed(true); });
    return () => { alive = false; };
  }, [dict, locale]);

  // Changement de langue : on garde l'ancienne langue à l'écran le temps de charger la nouvelle.
  const setLocale = useCallback((l: Locale) => {
    void loadDict(l).then((d) => {
      localStorage.setItem(STORAGE_KEY, l);
      setDict(d);
      setLocaleState(l);
    }).catch(() => undefined);
  }, []);

  const value = useMemo<I18n | null>(() => !dict ? null : ({
    locale,
    dir,
    setLocale,
    has: (key: string): key is MessageKey => key in dict,
    t: (key, vars) => {
      let s = dict[key] ?? key;
      // Chaque valeur insérée (prénom, nombre, date) est isolée (U+2068…U+2069) : un prénom latin dans une phrase arabe,
      // ou l'inverse, ne mélange plus l'ordre des mots.
      // Les prénoms insérés ({name}, {child}) prennent aussi leur version arabe.
      if (vars) for (const [k, v] of Object.entries(vars)) s = s.replaceAll(`{${k}}`, `⁨${k === 'name' || k === 'child' ? nameIn(locale, String(v)) : String(v)}⁩`);
      return s;
    },
    tr: (v) => (v ? v[locale] || v.fr || Object.values(v)[0] || '' : ''),
    nm: (name) => nameIn(locale, name),
    // Chiffres occidentaux (0-9), usage courant au Maroc, en arabe comme en français.
    formatDate: (iso) => new Intl.DateTimeFormat(locale === 'ar' ? 'ar-MA-u-nu-latn' : 'fr-FR', { dateStyle: 'long' })
      .format(new Date(iso.length === 10 ? `${iso}T12:00:00` : iso)),
  }), [dict, locale, dir, setLocale, namesV]);

  if (!value) {
    // Les textes ne sont pas encore là : rien à traduire, on écrit dans les deux langues.
    return failed
      ? <div className="center dim" style={{ padding: 24, textAlign: 'center' }}>
          <p>FAMIVERSE n'a pas pu se charger. · تعذّر تحميل FAMIVERSE.</p>
          <button type="button" className="btn" onClick={() => window.location.reload()}>↻ Réessayer · أعد المحاولة</button>
        </div>
      : <div className="center dim">…</div>;
  }
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useI18n(): I18n {
  const v = useContext(Ctx);
  if (!v) throw new Error('I18nProvider manquant');
  return v;
}
