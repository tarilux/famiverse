import { useEffect, useState } from 'react';
import { useLocation } from 'react-router';
import { api, type Badge } from '../api';
import { useI18n } from '../i18n';
import { useSession } from '../session';
import { badgeIcon } from '../pages/Badges';

type Seen = { award: number; level: number };
type Show = { kind: 'badge'; badge: Badge } | { kind: 'level'; n: number; name: Record<string, string> };

/**
 * Écran « Bravo ! » (décision de Papa, 17 déc. 2026) : une seule fois, quand l'enfant ouvre l'appli après avoir
 * gagné un badge ou un nouveau niveau. Ce qui a déjà été montré est retenu sur l'appareil.
 */
export function Bravo() {
  const { t, tr } = useI18n();
  const { user } = useSession();
  const { pathname } = useLocation();
  const [show, setShow] = useState<Show | null>(null);
  const [tick, setTick] = useState(0); // après « Super ! », on regarde s'il reste autre chose à fêter
  const key = user ? `fv.bravo.${user.id}` : '';
  const level = user?.level?.number ?? 0;
  useEffect(() => {
    if (!user || user.role !== 'child' || show) return;
    let stop = false;
    api.badges().then(({ badges }) => {
      if (stop) return;
      const awards = badges.flatMap((b) => b.awards.map((a) => ({ b, id: a.id })));
      const maxAward = awards.reduce((m, a) => Math.max(m, a.id), 0);
      const raw = localStorage.getItem(key);
      // Première fois sur cet appareil : on retient l'état actuel sans rien montrer.
      if (!raw) { localStorage.setItem(key, JSON.stringify({ award: maxAward, level } satisfies Seen)); return; }
      const seen = JSON.parse(raw) as Seen;
      const fresh = awards.filter((a) => a.id > seen.award).sort((x, y) => x.id - y.id)[0];
      if (fresh) setShow({ kind: 'badge', badge: fresh.b });
      else if (level > seen.level && user.level) setShow({ kind: 'level', n: level, name: user.level.name });
    }).catch(() => undefined);
    return () => { stop = true; };
  }, [pathname, level, tick]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!show || !user) return null;
  function close() {
    const seen = JSON.parse(localStorage.getItem(key) ?? '{"award":0,"level":0}') as Seen;
    if (show!.kind === 'badge') seen.award = Math.max(seen.award, ...show!.badge.awards.map((a) => a.id));
    else seen.level = show!.n;
    localStorage.setItem(key, JSON.stringify(seen));
    setShow(null);
    setTick((n) => n + 1);
  }
  return (
    <div className="modal-backdrop bravo-backdrop" role="dialog" aria-modal="true" aria-labelledby="bravo-title">
      <div className="bravo">
        <div className="bravo-medal" aria-hidden="true"><span>{show.kind === 'badge' ? badgeIcon(show.badge) : '🏆'}</span></div>
        <div className="bravo-kicker">{t(show.kind === 'badge' ? 'bravo.newBadge' : 'bravo.newLevel')}</div>
        <h2 id="bravo-title">{show.kind === 'badge' ? tr(show.badge.name) : t('kid.levelLine', { n: show.n, name: tr(show.name) })}</h2>
        {show.kind === 'badge' && <p className="dim">{tr(show.badge.description)}</p>}
        <div className="bravo-low">
          <b>{t('bravo.title', { name: user.firstName })}</b>
          <span>{t(show.kind === 'badge' ? 'bravo.badgeText' : 'bravo.levelText')}</span>
          <button type="button" className="btn bravo-btn" onClick={close} autoFocus>{t('bravo.ok')}</button>
        </div>
      </div>
    </div>
  );
}
