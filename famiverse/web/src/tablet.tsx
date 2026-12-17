import { useEffect, useRef, useState } from 'react';
import { api, ApiError } from './api';
import { useI18n } from './i18n';
import { useSession } from './session';

/** Ce que l'appli Android « coquille » de la tablette met à disposition de la page (absent dans un navigateur ordinaire). */
export type ScreenMode = 'board' | 'photos' | 'sleep' | 'session';
interface NativeTablet {
  setMode?: (m: ScreenMode) => void;  // éclairage et caméra
  setCode?: (code: string) => void;   // code de l'écran, pour télécharger les mises à jour
  app?: () => string;                 // « tablet/1/1.0.0 »
  camera?: () => string;              // 'on' | 'off'
  update?: () => void;                // proposer la mise à jour
  settings?: () => void;
  setWake?: (cm: number) => void;     // distance de réveil par la caméra (appli 1.1.0 et plus)
}
declare global { interface Window { FamiverseTablet?: NativeTablet; famiversePresence?: () => void } }
export const native = (): NativeTablet | undefined => window.FamiverseTablet;

export const TABLET_FLAG = 'famiverse.tablet'; // cet appareil est la tablette de la maison (posé après le couplage)
export const isTablet = () => { try { return localStorage.getItem(TABLET_FLAG) === '1'; } catch { return false; } };

/** Durées décidées par Papa (11 déc. 2026 ; veille après 5 min au lieu de 10 depuis le 15 déc.). 💡 1 min sur la page de connexion si personne ne se connecte. */
export const IDLE = { photosMs: 2 * 60_000, sleepMs: 5 * 60_000, logoutMs: 5 * 60_000, warnMs: 30_000, loginMs: 60_000, closingMs: 5 * 60_000 };

/** Temps restant avant de quitter : 5 min connecté, 1 min sur la page de connexion. */
export const remaining = (idleMs: number, loggedIn: boolean) => (loggedIn ? IDLE.logoutMs : IDLE.loginMs) - idleMs;

/**
 * Sur la tablette seulement : déconnexion automatique après 5 min sans toucher, avec « Toujours là ? » 30 s avant,
 * puis retour au tableau. « Se déconnecter » ramène aussi au tableau. Le temps est compté à l'horloge : il continue
 * même si une autre appli est devant.
 */
export function TabletGuard() {
  const { user, loading, logout } = useSession();
  const { t } = useI18n();
  const last = useRef(Date.now());
  const leaving = useRef(false);
  const hadUser = useRef(false);
  const [left, setLeft] = useState<number | null>(null);
  const userId = user?.id ?? null;
  const isChild = user?.role === 'child';
  // Heure de fin des enfants (le Pi décide ; la tablette prévient 5 min avant puis déconnecte).
  const [closing, setClosing] = useState<{ at: number; until: string } | null>(null);
  const [now, setNow] = useState(Date.now());

  useEffect(() => {
    setClosing(null);
    if (userId === null || !isChild) return;
    const leave = () => {
      if (leaving.current) return;
      leaving.current = true;
      void Promise.race([logout().catch(() => undefined), new Promise((r) => setTimeout(r, 4000))]).then(() => window.location.replace('/tablette'));
    };
    let end: number | null = null; // dernière heure de fin connue : elle vaut aussi si le Pi ne répond plus
    const ask = () => api.tabletSession().then((s) => {
      end = s.limited ? Date.now() + (s.secondsLeft ?? 0) * 1000 : null;
      setClosing(end !== null && s.until ? { at: end, until: s.until } : null);
    }).catch((e: unknown) => { if (e instanceof ApiError && e.status === 401) leave(); });
    void ask();
    const poll = setInterval(ask, 20_000);
    const tick = setInterval(() => { setNow(Date.now()); if (end !== null && Date.now() >= end) leave(); }, 1000);
    return () => { clearInterval(poll); clearInterval(tick); };
  }, [userId, isChild, logout]);

  useEffect(() => { native()?.setMode?.('session'); }, []);
  useEffect(() => {
    if (userId !== null) { hadUser.current = true; last.current = Date.now(); return; }
    if (hadUser.current && !leaving.current) { leaving.current = true; window.location.replace('/tablette'); } // « Se déconnecter »
  }, [userId]);

  useEffect(() => {
    if (loading) return;
    const logged = userId !== null;
    const touch = () => { if (remaining(Date.now() - last.current, logged) > 0) { last.current = Date.now(); setLeft(null); } };
    const check = () => {
      if (leaving.current) return;
      const r = remaining(Date.now() - last.current, logged);
      if (r <= 0) {
        leaving.current = true;
        // Même si le Pi ne répond pas, la page de la personne se ferme au bout de 4 s ; /tablette termine la déconnexion.
        const out = logged ? logout().catch(() => undefined) : Promise.resolve();
        void Promise.race([out, new Promise((r) => setTimeout(r, 4000))]).then(() => window.location.replace('/tablette'));
      } else setLeft(logged && r <= IDLE.warnMs ? Math.ceil(r / 1000) : null);
    };
    const events = ['pointerdown', 'keydown', 'input', 'wheel', 'touchmove'] as const;
    events.forEach((e) => window.addEventListener(e, touch, { capture: true, passive: true }));
    document.addEventListener('visibilitychange', check);
    const timer = setInterval(check, 1000);
    return () => {
      events.forEach((e) => window.removeEventListener(e, touch, { capture: true }));
      document.removeEventListener('visibilitychange', check);
      clearInterval(timer);
    };
  }, [userId, loading, logout]);

  if (userId === null) {
    return loading ? null : <a className="btn ghost small" href="/tablette" style={{ position: 'fixed', top: 12, insetInlineStart: 12, zIndex: 40 }}>{t('tablet.backToBoard')}</a>;
  }
  const soon = closing !== null && closing.at - now <= IDLE.closingMs;
  if (left === null) {
    return soon ? (
      <div className="tablet-closing" role="status">🌙 {t('tablet.closing', { time: closing.until, n: Math.max(1, Math.ceil((closing.at - now) / 60_000)) })}</div>
    ) : null;
  }
  // Toucher n'importe où garde la session (l'écouteur ci-dessus ferme ce message).
  return (
    <div className="modal-backdrop" role="alertdialog" aria-modal="true" style={{ zIndex: 100 }}>
      <div className="card narrow stack" style={{ textAlign: 'center' }}>
        <h2 style={{ margin: 0 }}>👋 {t('tablet.stillThere')}</h2>
        <p style={{ margin: 0 }}>{t('tablet.logoutIn', { n: left })}</p>
        <button className="btn" autoFocus>{t('tablet.stay')}</button>
      </div>
    </div>
  );
}
