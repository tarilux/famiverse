import { Link, NavLink, Outlet, useLocation } from 'react-router';
import { api } from '../api';
import { useI18n } from '../i18n';
import type { MessageKey } from '../i18n/fr';
import { useSession } from '../session';
import { native } from '../tablet';
import { Logo } from './Logo';
import { NotificationBell, NotificationCountProvider } from '../pages/Notifications';
import { Avatar, LanguageSwitch } from './ui';
import { moreLinks } from '../pages/More';
import { Suspense, useEffect } from 'react';
import { Bravo } from './Bravo';

export function Layout() {
  const { t } = useI18n();
  const { user, logout, setUser } = useSession();
  const { pathname } = useLocation();
  // Peaufiner (décisions de Papa, 17 déc. 2026) : nouveau style (fond crème, cartes à bord coloré…) pour les enfants,
  // puis pour les parents (« même style partout »).
  useEffect(() => {
    if (user) document.documentElement.dataset.role = user.role;
    else delete document.documentElement.dataset.role;
  }, [user?.role]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!user) return null;
  // Barre avec images (décision de Papa, 17 déc. 2026) : 5 boutons ; les autres pages sont dans « Plus ».
  // « Mon profil » reste aussi accessible par l'avatar en haut.
  const links: [string, MessageKey, string][] = user.role === 'parent'
    ? [['/', 'nav.home', '🏠'], ['/valider', 'nav.validate', '✅'], ['/missions', 'nav.missions', '🎯'], ['/enfants', 'nav.family', '👪'], ['/plus', 'nav.more', '☰']]
    : [['/', 'nav.home', '🏠'], ['/boutique', 'nav.shop', '🛍️'], ['/badges', 'nav.badges', '🏅'], ['/agenda', 'agenda.title', '📅'], ['/plus', 'nav.more', '☰']];
  const inMore = moreLinks(user.role).some(([to]) => pathname === to || pathname.startsWith(`${to}/`))
    && !links.some(([to]) => to !== '/' && pathname.startsWith(to));
  const nav = (cls: string) => (
    <nav className={cls}>
      {links.map(([to, key, ico]) => (
        <NavLink key={to} to={to} end={to === '/'}
          className={({ isActive }) => (isActive || (to === '/missions' && pathname.startsWith('/habitudes')) || (to === '/plus' && inMore) ? 'active' : '')}>
          <span className="nav-ico" aria-hidden="true">{ico}</span><span className="nav-label">{t(key)}</span>
        </NavLink>
      ))}
    </nav>
  );
  return (
    <NotificationCountProvider>
    <div className={`kid-ui ${user.role === 'child' && user.ageBand ? `band-${user.ageBand}` : ''}`}>
      <header className="topbar">
        <div className="brand"><Logo size={36} /> <span className="hide-compact">{t('app.name')}</span></div>
        {nav('nav desktop')}
        <div className="spacer" />
        {user.role === 'parent' && native()?.settings && (
          <button className="btn ghost small" onClick={() => native()?.settings?.()} aria-label={t('tablet.settings')} title={t('tablet.settings')}>⚙️</button>
        )}
        <NotificationBell />
        <LanguageSwitch onChanged={(l) => void api.updateMe({ locale: l }).then((r) => setUser(r.user)).catch(() => undefined)} />
        <Link to="/profil" aria-label={t('nav.profile')} title={t('nav.profile')}><Avatar profile={user} size={36} /></Link>
        {/* Bouton « Sortir » (Papa, 17 déc. 2026 : l'ancien symbole ⏻ n'était pas clair) : une porte et un mot. */}
        <button className="btn ghost small logout-btn" onClick={() => void logout()} aria-label={t('nav.logout')} title={t('nav.logout')}>
          <span aria-hidden="true" className="logout-ico">🚪</span><span className="logout-label">{t('nav.exit')}</span>
        </button>
      </header>
      <main className="shell"><Suspense fallback={<div className="center dim">{t('common.loading')}</div>}><Outlet /></Suspense></main>
      {nav('bottom-nav')}
      {user.role === 'child' && <Bravo />}
    </div>
    </NotificationCountProvider>
  );
}
