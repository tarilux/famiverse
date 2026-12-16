import { useEffect, useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import { api, type Badge, type BadgeCategory, type Level, type Profile } from '../api';
import { Alert, Confirm, useErrorText } from '../components/ui';
import { useI18n } from '../i18n';
import { useSession } from '../session';

/** Illustrations provisoires (emoji) tant qu'aucune image n'est fournie pour le badge. */
const ICONS: Record<string, string> = {
  first_mission: '🎯', streak_3: '🔥', streak_7: '🌟', streak_30: '🏆', missions_10: '🥉', missions_25: '🥈', missions_100: '🥇',
  tidying_20: '🧹', educational_20: '📚', no_reminder_10: '🧠', on_time_20: '⏰', no_delay_30: '🚀', helper_5: '💖',
  collective_10: '🤝', family_projects_5: '🏡', first_coin: '🪙', saved_100: '🐷', earned_500: '💎', birthday: '🎂',
  year_end: '🎆', royal: '👑',
};
export const badgeIcon = (b: Pick<Badge, 'code'>) => ICONS[b.code] ?? '🏅';
const CATS: BadgeCategory[] = ['regularity', 'missions', 'autonomy', 'family', 'savings', 'special'];

function BadgeTile({ b, onRevoke }: { b: Badge; onRevoke?: (awardId: number) => void }) {
  const { t, tr, formatDate } = useI18n();
  const last = b.awards[b.awards.length - 1];
  return (
    <div className={`badge-tile ${last ? 'earned' : 'locked'}`}>
      <span className="badge-icon" aria-hidden="true">{badgeIcon(b)}</span>
      <b>{tr(b.name)}</b>
      <span className="small dim">{tr(b.description)}</span>
      {last ? (
        <>
          <span className="small ok-text">✓ {t('badges.on', { date: formatDate(last.awardedAt) })}{b.awards.length > 1 ? ` (×${b.awards.length})` : ''}</span>
          {last.awardedBy && <span className="small dim">{t('badges.by', { name: last.awardedBy })}</span>}
          {last.reason && <span className="small">« {last.reason} »</span>}
          {onRevoke && last.awardedBy && <button type="button" className="btn ghost small" onClick={() => onRevoke(last.id)}>{t('badges.revoke')}</button>}
        </>
      ) : (
        <span className="small dim">🔒 {!b.automatic ? t('badges.manualOnly') : t('badges.locked')}</span>
      )}
    </div>
  );
}

/** Collection classée par catégorie. */
export function BadgeCollection({ list, onRevoke }: { list: Badge[]; onRevoke?: (awardId: number) => void }) {
  const { t } = useI18n();
  return (
    <div className="stack" style={{ gap: 18 }}>
      {CATS.map((c) => {
        const mine = list.filter((b) => b.category === c);
        if (!mine.length) return null;
        return (
          <section key={c} className="stack">
            <h3 style={{ margin: 0 }}>{t(`badgecat.${c}`)}</h3>
            <div className="badge-grid">{mine.map((b) => <BadgeTile key={b.id} b={b} onRevoke={onRevoke} />)}</div>
          </section>
        );
      })}
    </div>
  );
}

/** Aperçu sur l'accueil de l'enfant : derniers badges obtenus. */
export function BadgeStrip() {
  const { t, tr } = useI18n();
  const [list, setList] = useState<Badge[] | null>(null);
  useEffect(() => { api.badges().then((r) => setList(r.badges)).catch(() => setList([])); }, []);
  if (!list) return null;
  const earned = list.filter((b) => b.awards.length)
    .sort((a, b) => b.awards[b.awards.length - 1].awardedAt.localeCompare(a.awards[a.awards.length - 1].awardedAt));
  return (
    <section className="card stack">
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <h2 style={{ margin: 0 }}>{t('badges.earned')}</h2>
        <span className="dim small">{t('badges.count', { n: earned.length, total: list.length })}</span>
      </div>
      {earned.length === 0 ? <p className="dim">{t('badges.none')}</p> : (
        <div className="row" style={{ gap: 10 }}>
          {earned.slice(0, 8).map((b) => <span key={b.id} className="badge-mini" title={tr(b.name)}>{badgeIcon(b)}</span>)}
        </div>
      )}
      <div><Link className="btn ghost small" to="/badges">{t('badges.seeAll')}</Link></div>
    </section>
  );
}

/** Le chemin des niveaux (seuils cumulés, XP jamais remis à zéro). */
export function LevelPath({ xp }: { xp: number }) {
  const { t, tr } = useI18n();
  const [levels, setLevels] = useState<Level[]>([]);
  useEffect(() => { api.levels().then((r) => setLevels(r.levels)).catch(() => undefined); }, []);
  const current = [...levels].reverse().find((l) => xp >= l.xpThreshold)?.number;
  return (
    <section className="card stack">
      <h2 style={{ margin: 0 }}>{t('levels.title')}</h2>
      <ol className="level-path">
        {levels.map((l) => (
          <li key={l.number} className={l.number === current ? 'current' : xp >= l.xpThreshold ? 'done' : ''}>
            <span className="level-num">{l.number}</span>
            <b>{tr(l.name)}</b>
            <span className="dim small">{t('levels.xp', { n: l.xpThreshold })}</span>
            {l.number === current && <span className="chip">{t('levels.current')}</span>}
          </li>
        ))}
      </ol>
    </section>
  );
}

/** Page « Mes badges » de l'enfant. */
export function MyBadges() {
  const { t } = useI18n();
  const { user } = useSession();
  const errText = useErrorText();
  const [list, setList] = useState<Badge[] | null>(null);
  const [error, setError] = useState('');
  useEffect(() => { api.badges().then((r) => setList(r.badges)).catch((e) => setError(errText(e))); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className="stack" style={{ gap: 20 }}>
      <h1>{t('badges.title')}</h1>
      <Alert kind="error">{error}</Alert>
      {list && <span className="dim">{t('badges.count', { n: list.filter((b) => b.awards.length).length, total: list.length })}</span>}
      {list && <BadgeCollection list={list} />}
      {user && <LevelPath xp={user.balance?.xp ?? 0} />}
    </div>
  );
}

/** Section « Badges » de la fiche enfant (parents) : collection, don d'un badge, retrait d'un badge donné par erreur. */
export function ChildBadges({ child }: { child: Profile }) {
  const { t, tr } = useI18n();
  const errText = useErrorText();
  const [list, setList] = useState<Badge[]>([]);
  const [pick, setPick] = useState('');
  const [reason, setReason] = useState('');
  const [msg, setMsg] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const [revoke, setRevoke] = useState<number | null>(null);
  const load = () => api.badges(child.id).then((r) => setList(r.badges)).catch((e) => setMsg({ kind: 'error', text: errText(e) }));
  useEffect(() => { void load(); }, [child.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const year = new Date().getFullYear();
  const givable = list.filter((b) => b.manualAllowed
    && !b.awards.some((a) => (b.category === 'special' ? a.contextYear === year : true)));

  async function give(e: FormEvent) {
    e.preventDefault();
    if (!pick) return;
    setMsg(null);
    try {
      await api.awardBadge(child.id, Number(pick), reason.trim() || null);
      setPick(''); setReason('');
      setMsg({ kind: 'ok', text: t('badges.given') });
      await load();
    } catch (err) { setMsg({ kind: 'error', text: errText(err) }); }
  }

  return (
    <section className="card stack">
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <h2 style={{ margin: 0 }}>{t('badges.childTitle')}</h2>
        <span className="dim small">{t('badges.count', { n: list.filter((b) => b.awards.length).length, total: list.length })}</span>
      </div>
      {child.status !== 'archived' && (
        <form className="stack" onSubmit={give}>
          <h3 style={{ margin: 0 }}>👑 {t('badges.award')}</h3>
          {givable.length === 0 ? <p className="dim small">{t('badges.nothingToGive')}</p> : (
            <>
              <div className="grid2">
                <select className="input" value={pick} onChange={(e) => setPick(e.target.value)} aria-label={t('badges.choose')}>
                  <option value="">{t('badges.choose')}</option>
                  {givable.map((b) => <option key={b.id} value={b.id}>{badgeIcon(b)} {tr(b.name)}</option>)}
                </select>
                <input className="input" maxLength={300} aria-label={t('badges.reason')} placeholder={t('badges.reason')} value={reason} onChange={(e) => setReason(e.target.value)} />
              </div>
              <div><button className="btn gold" disabled={!pick}>{t('badges.give')}</button></div>
            </>
          )}
        </form>
      )}
      {msg && <Alert kind={msg.kind}>{msg.text}</Alert>}
      <BadgeCollection list={list} onRevoke={child.status !== 'archived' ? setRevoke : undefined} />
      {revoke !== null && (
        <Confirm message={t('badges.confirmRevoke')} onCancel={() => setRevoke(null)}
          onConfirm={() => { const id = revoke; setRevoke(null); api.revokeBadge(child.id, id).then(load).catch((e) => setMsg({ kind: 'error', text: errText(e) })); }} />
      )}
    </section>
  );
}
