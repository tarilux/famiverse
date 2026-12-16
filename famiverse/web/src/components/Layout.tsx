import { Link, NavLink, Outlet, useLocation } from 'react-router';
import { api } from '../api';
import { useI18n } from '../i18n';
import type { MessageKey } from '../i18n/fr';
import { useSession } from '../session';
import { native } from '../tablet';
import { Logo } from './Logo';
import { NotificationBell, NotificationCountProvider } from '../pages/Notifications';
import { Avatar, LanguageSwitch } from './ui';

export function Layout() {
  const { t } = useI18n();
  const { user, logout, setUser } = useSession();
  const { pathname } = useLocation();
  if (!user) return null;
  // Parent : « Mon profil » est accessible par l'avatar en haut, pour garder une barre lisible sur téléphone.
  const links: [string, MessageKey][] = user.role === 'parent'
    ? [['/', 'nav.home'], ['/planning', 'nav.planning'], ['/missions', 'nav.missions'], ['/valider', 'nav.validate'], ['/boutique', 'nav.rewards'], ['/enfants', 'nav.family']]
    : [['/', 'nav.home'], ['/planning', 'nav.planning'], ['/boutique', 'nav.shop'], ['/badges', 'nav.badges'], ['/profil', 'nav.profile']];
  const nav = (cls: string) => (
    <nav className={cls}>
      {links.map(([to, key]) => (
        <NavLink key={to} to={to} end={to === '/'}
          className={({ isActive }) => (isActive || (to === '/missions' && pathname.startsWith('/habitudes')) ? 'active' : '')}>{t(key)}</NavLink>
      ))}
    </nav>
  );
  return (
    <NotificationCountProvider>
    <div className={user.role === 'child' && user.ageBand ? `band-${user.ageBand}` : ''}>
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
        <button className="btn ghost small" onClick={() => void logout()} aria-label={t('nav.logout')} title={t('nav.logout')}>
          <span aria-hidden="true">⏻</span> <span className="hide-compact">{t('nav.logout')}</span>
        </button>
      </header>
      <main className="shell"><Outlet /></main>
      {nav('bottom-nav')}
    </div>
    </NotificationCountProvider>
  );
}
