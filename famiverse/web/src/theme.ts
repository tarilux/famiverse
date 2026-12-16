/** Thème de l'écran (décision de Papa du 11 déc. 2026) : chacun choisit sur son profil ; par défaut « automatique ». */
export type ThemePref = 'auto' | 'light' | 'dark';
const KEY = 'fv.theme';
const COLORS = { dark: '#1a1240', light: '#f6f3ff' };
const media = typeof window !== 'undefined' && window.matchMedia ? window.matchMedia('(prefers-color-scheme: light)') : null;
let current: ThemePref = 'auto';

function paint(): void {
  const mode = current === 'auto' ? (media?.matches ? 'light' : 'dark') : current;
  document.documentElement.dataset.theme = mode;
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', COLORS[mode]);
}

/** Applique un choix (et le garde sur l'appareil pour éviter un éclair de l'autre thème au prochain lancement). */
export function applyTheme(pref: ThemePref | undefined | null): void {
  current = pref === 'light' || pref === 'dark' ? pref : 'auto';
  try { localStorage.setItem(KEY, current); } catch { /* navigation privée */ }
  paint();
}

media?.addEventListener?.('change', () => { if (current === 'auto') paint(); });
