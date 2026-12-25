import { Link } from 'react-router';
import { MEALS } from '../features';
import { useI18n } from '../i18n';
import type { MessageKey } from '../i18n/fr';
import { useSession } from '../session';

/** Pages rangées dans « Plus » (décision de Papa, 17 déc. 2026 : la barre du bas garde 5 boutons). */
export function moreLinks(role: 'parent' | 'child', guest = false): [string, MessageKey, string][] {
  const links: [string, MessageKey, string][] = role === 'parent'
    ? [['/bilan', 'bilan.title', '📊'], ['/lecture', 'read.parentTitle', '📖'], ['/planning', 'nav.planning', '📋'], ['/boutique', 'nav.rewards', '🛍️'], ['/agenda', 'agenda.homeCard', '📅'], ['/repas', 'meal.homeCard', '🍽️'],
      ['/messages', 'more.messages', '✉️'], ['/journal', 'act.parentCard', '📜'], ['/impression', 'print.title', '🖨️'], ['/documents', 'doc.homeCard', '📄'],
      ['/bibliotheque', 'lib.title', '📚'], ['/anniversaires', 'bday.title', '🎂'], ['/tele', 'screen.title', '📱'], ['/administration', 'adm.title', '⚙️'],
      ['/personnage', 'chr.title', '🎨'], ['/appli', 'mobile.title', '📱'], ['/profil', 'nav.profile', '👤']]
    : [['/lecture', 'read.title', '📖'], ['/planning', 'nav.planning', '📋'], ['/historique', 'ledger.seeHistory', '📜'], ['/documents', 'doc.mine', '📄'], ['/bibliotheque', 'lib.title', '📚'],
      ['/repas', 'meal.title', '🍽️'], ['/personnage', 'chr.title', '🎨'], ['/appli', 'mobile.title', '📱'], ['/profil', 'nav.profile', '👤']];
  return links.filter(([to]) => (MEALS || to !== '/repas') && (!guest || to !== '/personnage'));
}

export function MorePage() {
  const { t } = useI18n();
  const { user } = useSession();
  if (!user) return null;
  return (
    <div className="stack">
      <h1>{t('nav.more')}</h1>
      <div className="more-grid">
        {moreLinks(user.role, !!user.guest).map(([to, key, ico]) => (
          <Link key={to} className="card clickable more-tile" to={to}>
            <span className="more-ico" aria-hidden="true">{ico}</span>
            <b>{t(key)}</b>
          </Link>
        ))}
      </div>
    </div>
  );
}
