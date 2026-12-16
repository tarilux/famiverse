import { useEffect, useState } from 'react';
import { BirthdayStrip } from './Birthdays';
import { AgendaStrip } from './Agenda';
import { MenuStrip } from './Meals';
import { Link, useNavigate } from 'react-router';
import { api, type DayMoment, type Delegation, type Occurrence, type Profile, type Sibling } from '../api';
import { Alert, Avatar, useErrorText } from '../components/ui';
import { usePauses } from '../components/Pauses';
import { useI18n } from '../i18n';
import { useSession } from '../session';
import { BadgeStrip } from './Badges';
import { GoalStrip } from './Goals';
import { OfferStrip } from './Offers';
import { ChildMessagesCard } from './Messages';
import { ChildPrintButtons } from './Print';

export function Home() {
  const { user } = useSession();
  return user?.role === 'parent' ? <ParentHome /> : <ChildHome />;
}

export function LevelCard({ child }: { child: Profile }) {
  const { t, tr } = useI18n();
  const lvl = child.level!;
  const xp = child.balance!.xp;
  const pct = lvl.nextThreshold === null ? 100 : Math.round(((xp - lvl.xpThreshold) / (lvl.nextThreshold - lvl.xpThreshold)) * 100);
  return (
    <div className="stack">
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <b>{t('child.level', { n: lvl.number })} · {tr(lvl.name)}</b>
        <span className="xp small">{xp} XP</span>
      </div>
      <div className="progress" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
        <div style={{ width: `${pct}%` }} />
      </div>
      <span className="dim small">
        {lvl.nextThreshold === null ? t('child.maxLevel') : t('child.xpToNext', { n: lvl.nextThreshold - xp })}
      </span>
    </div>
  );
}

function ParentHome() {
  const { t, formatDate } = useI18n();
  const { currentFor } = usePauses();
  const { user, family } = useSession();
  const navigate = useNavigate();
  const errText = useErrorText();
  const [children, setChildren] = useState<Profile[] | null>(null);
  const [pending, setPending] = useState(0);
  const [rewardPending, setRewardPending] = useState(0);
  const [today, setToday] = useState<Occurrence[]>([]);
  const [error, setError] = useState('');
  useEffect(() => {
    Promise.all([api.children(), api.pending(), api.occurrences(), api.rewardRequests({ status: 'pending' })])
      .then(([c, p, o, r]) => { setChildren(c.children); setPending(p.occurrences.length); setToday(o.occurrences); setRewardPending(r.requests.length); })
      .catch((e) => setError(errText(e)));
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const counts = (id: number) => {
    const mine = today.filter((o) => o.childId === id && o.status !== 'cancelled' && o.status !== 'excused');
    return { done: mine.filter((o) => o.status === 'validated').length, total: mine.length };
  };

  return (
    <div className="stack" style={{ gap: 20 }}>
      <div>
        <h1>{t('parent.hello', { name: user!.firstName })}</h1>
        <p className="dim">{family?.name} · {t('parent.overview')}</p>
      </div>
      <Alert kind="error">{error}</Alert>
      {pending > 0 && (
        <button className="card clickable row" onClick={() => navigate('/valider')} style={{ borderColor: 'var(--gold)' }}>
          <span style={{ fontSize: '1.8rem' }}>✅</span>
          <b>{t('parent.pendingCount', { n: pending })}</b>
        </button>
      )}
      <div className="home-links">
        <Link className="card clickable row" to="/agenda" style={{ textDecoration: 'none', color: 'inherit' }}>
          <b>📅 {t('agenda.homeCard')}</b>
        </Link>
        <Link className="card clickable row" to="/repas" style={{ textDecoration: 'none', color: 'inherit' }}>
          <b>🍽️ {t('meal.homeCard')}</b>
        </Link>
        <Link className="card clickable row" to="/messages" style={{ textDecoration: 'none', color: 'inherit' }}>
          <b>{t('msg.parentCard')}</b>
        </Link>
        <Link className="card clickable row" to="/journal" style={{ textDecoration: 'none', color: 'inherit' }}>
          <b>📜 {t('act.parentCard')}</b>
        </Link>
        <Link className="card clickable row" to="/impression" style={{ textDecoration: 'none', color: 'inherit' }}>
          <b>🖨️ {t('print.title')}</b>
        </Link>
        <Link className="card clickable row" to="/documents" style={{ textDecoration: 'none', color: 'inherit' }}>
          <b>📄 {t('doc.homeCard')}</b>
        </Link>
        <Link className="card clickable row" to="/bibliotheque" style={{ textDecoration: 'none', color: 'inherit' }}>
          <b>📚 {t('lib.title')}</b>
        </Link>
        <Link className="card clickable row" to="/anniversaires" style={{ textDecoration: 'none', color: 'inherit' }}>
          <b>🎂 {t('bday.title')}</b>
        </Link>
        <Link className="card clickable row" to="/tele" style={{ textDecoration: 'none', color: 'inherit' }}>
          <b>📺 {t('tv.title')}</b>
        </Link>
        <Link className="card clickable row" to="/administration" style={{ textDecoration: 'none', color: 'inherit' }}>
          <b>⚙️ {t('adm.title')}</b>
        </Link>
      </div>
      <AgendaStrip />
      <MenuStrip />
      <BirthdayStrip />
      <OfferStrip />
      <GoalStrip />
      {rewardPending > 0 && (
        <button className="card clickable row" onClick={() => navigate('/boutique')} style={{ borderColor: 'var(--gold)' }}>
          <span style={{ fontSize: '1.8rem' }}>🛍️</span>
          <b>{t('rewards.pendingCount', { n: rewardPending })}</b>
        </button>
      )}
      {children && children.length === 0 && (
        <div className="card stack">
          <p>{t('parent.noChildren')}</p>
          <div><Link className="btn gold" to="/enfants/nouveau">{t('parent.addChild')}</Link></div>
        </div>
      )}
      <div className="grid">
        {children?.map((c) => (
          <button key={c.id} className="card clickable stack" onClick={() => navigate(`/enfants/${c.id}`)}>
            <div className="row">
              <Avatar profile={c} size={56} />
              <div>
                <h3 style={{ margin: 0 }}>{c.firstName}</h3>
                <span className="dim small">{t('children.age', { n: c.age ?? 0 })} · {t(`band.${c.ageBand!}`)}</span>
              </div>
            </div>
            <LevelCard child={c} />
            <div className="row" style={{ justifyContent: 'space-between' }}>
              <span className="coin">🪙 <b>{c.balance!.coins}</b> {t('child.coins')}</span>
              {currentFor(c.id) && <span className="chip">⏸️ {t('pause.until', { date: formatDate(currentFor(c.id)!.to) })}</span>}
              {counts(c.id).total > 0 && <span className="dim small">{t('parent.todayCount', counts(c.id))}</span>}
            </div>
          </button>
        ))}
      </div>

    </div>
  );
}

function ChildHome() {
  const { t, tr, formatDate } = useI18n();
  const { currentFor } = usePauses();
  const { user, refresh } = useSession();
  const errText = useErrorText();
  const me = user!;
  const [list, setList] = useState<Occurrence[] | null>(null);
  const [week, setWeek] = useState<Occurrence[]>([]);
  const [error, setError] = useState('');
  const [incoming, setIncoming] = useState<Delegation[]>([]);
  const [siblings, setSiblings] = useState<Sibling[]>([]);
  const [giving, setGiving] = useState<Occurrence | null>(null);
  const [missedCount, setMissedCount] = useState(0);
  const load = async () => {
    try {
      const [r, dl, pen] = await Promise.all([api.occurrences(), api.delegations(), api.penalties()]);
      setMissedCount(pen.penalties.filter((x) => x.status !== 'cancelled').length);
      setIncoming(dl.incoming ?? []);
      setSiblings(dl.siblings ?? []);
      // Les missions annulées sont cachées, sauf celles confiées à un frère ou une sœur (« Confiée à … »).
      setList(r.occurrences.filter((o) => o.status !== 'cancelled' || (o.delegation?.status === 'accepted' && o.delegation.fromChildId === me.id)));
      // Progression de la semaine (lundi → dimanche) pour les habitudes avec objectif
      const d = new Date(`${r.today}T12:00:00Z`);
      const monday = new Date(d); monday.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
      const sunday = new Date(monday); sunday.setUTCDate(monday.getUTCDate() + 6);
      const w = await api.occurrences({ from: monday.toISOString().slice(0, 10), to: sunday.toISOString().slice(0, 10), kind: 'habit' });
      setWeek(w.occurrences);
    } catch (e) { setError(errText(e)); }
  };
  useEffect(() => { void refresh(); void load(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  async function done(o: Occurrence) {
    setError('');
    // refresh() : une habitude en validation automatique change tout de suite les pièces et l'XP affichés.
    try { await api.submit(o.id); await Promise.all([load(), refresh()]); } catch (e) { setError(errText(e)); }
  }
  async function delegationAct(fn: () => Promise<unknown>) {
    setError('');
    try { await fn(); await load(); } catch (e) { setError(errText(e)); await load(); }
  }
  const pause = currentFor(me.id);
  const small = me.ageBand === 'little_explorer';
  // V1.2 : moins de 9 ans → grandes images (photo ou pictogramme) pour lire les missions sans difficulté.
  const young = (me.age ?? 99) < 9;
  // Proposée par moi, sans réponse encore
  const pendingOut = (o: Occurrence) => o.delegation?.status === 'proposed' && o.delegation.fromChildId === me.id;
  // Peut être confiée : pas encore faite, pas déjà reçue d'un autre, pas de proposition en cours, et quelqu'un à qui la confier.
  const canGive = (o: Occurrence) => (o.status === 'planned' || o.status === 'rejected') && !o.delegated && !o.delegation && siblings.length > 0;
  const doubled = (o: Occurrence) => o.delegateCoins;
  // Facultatives (bonus, pas de pénalité) affichées à part ; le jour d'anniversaire, toutes sauf l'hygiène le sont.
  const missions = list?.filter((o) => o.kind === 'mission' && !o.optional) ?? null;
  const habits = list?.filter((o) => o.kind === 'habit' && !o.optional) ?? [];
  const bonus = list?.filter((o) => o.optional) ?? [];
  const weekDone = (taskId: number) => week.filter((o) => o.taskId === taskId && o.status === 'validated').length;
  const card = (o: Occurrence) => (
    <div key={o.id} className={`card mission-card st-${o.status} ${young ? 'young' : ''}`}>
      <div className={`mission-picto ${young ? 'big' : ''}`} aria-hidden="true">
        {young && o.photoUrl ? <img src={o.photoUrl} alt="" /> : o.picto}
      </div>
      <div className="stack" style={{ gap: 4, flex: 1 }}>
        <b className="mission-title">{tr(o.title)}{o.optional ? <span className="chip opt-chip">⭐ {t('opt.chip')}</span> : null}</b>
        <span className="small">
          <span className="coin">🪙 {o.coinsPlanned}</span>{o.offer ? <span className="chip offer-chip">{t('offer.chip', { m: String(o.offer.multiplier).replace('.', ',') })}</span> : null} · <span className="xp">⚡ {o.xpPlanned}</span>
          {o.dueAt ? <span className="dim"> · {t('child.before', { time: o.dueAt.slice(11, 16) })}</span> : null}
          {o.dayMoment ? <span className="dim"> · {t(`moment.${o.dayMoment as DayMoment}`)}</span> : null}
        </span>
        {o.kind === 'habit' && o.weeklyTarget ? (
          <span className="habit-progress">{t('child.weekProgress', { done: weekDone(o.taskId), target: o.weeklyTarget })}</span>
        ) : null}
        {o.status === 'rejected' && o.decisionNote && <span className="small">💬 {t('child.parentNote', { note: o.decisionNote })}</span>}
        {o.delegated && o.delegation && <span className="small deleg-note">{t('deleg.fromSibling', { name: o.delegation.fromName })}</span>}
      </div>
      <div className="mission-action">
        {pendingOut(o) ? (
          <>
            <span className="chip">{t('deleg.waiting', { name: o.delegation!.toName })}</span>
            <button className="btn ghost small" onClick={() => void delegationAct(() => api.delegationAnswer(o.delegation!.id, 'withdraw'))}>{t('deleg.withdraw')}</button>
          </>
        ) : o.status === 'cancelled' && o.delegation ? (
          <span className="chip">{t('deleg.given', { name: o.delegation.toName })}</span>
        ) : (
          <>
            {canGive(o) && <button className="btn ghost small" onClick={() => setGiving(o)}>{t('deleg.button')}</button>}
            {o.status === 'planned' && <button className="btn gold" onClick={() => void done(o)}>{t('child.done')}</button>}
            {o.status === 'rejected' && <button className="btn" onClick={() => void done(o)}>{t('child.retry')}</button>}
          </>
        )}
        {o.status === 'submitted' && <span className="chip">{t('child.waiting')}</span>}
        {o.status === 'validated' && <span className="chip ok">✓ {t('child.earned', { coins: o.coinsAwarded ?? 0, xp: o.xpAwarded ?? 0 })}</span>}
        {o.status === 'excused' && <span className="chip">{t('occ.status.excused')}</span>}
      </div>
    </div>
  );
  return (
    <div className="stack" style={{ gap: 20 }}>
      <div className="card row" style={{ gap: 20 }}>
        <Avatar profile={me} size={small ? 110 : 88} />
        <div className="stack" style={{ flex: 1, minWidth: 200 }}>
          <h1>{small ? t('child.welcomeSmall', { name: me.firstName }) : t('child.welcome', { name: me.firstName })} ✨</h1>
          <LevelCard child={me} />
        </div>
      </div>
      <div className="row">
        <div className="stat"><b className="coin">🪙 {me.balance!.coins}</b><span>{t('child.coins')}</span></div>
        <div className="stat"><b className="xp">⚡ {me.balance!.xp}</b><span>{t('child.xp')}</span></div>
        <Link className="btn ghost" to="/historique">📜 {t('ledger.seeHistory')}</Link>
        <Link className="btn ghost" to="/documents">📄 {t('doc.mine')}</Link>
        <Link className="btn ghost" to="/bibliotheque">📚 {t('lib.title')}</Link>
        <Link className="btn ghost" to="/agenda">📅 {t('agenda.title')}</Link>
        <Link className="btn ghost" to="/repas">🍽️ {t('meal.title')}</Link>
      </div>
      <AgendaStrip />
      <MenuStrip />
      <BirthdayStrip />
      <ChildMessagesCard />
      {incoming.length > 0 && (
        <section className="card stack deleg-incoming">
          <h2>{t('deleg.incomingTitle')}</h2>
          {incoming.map((d) => (
            <div key={d.id} className="occ-row">
              <div className="stack" style={{ gap: 2, flex: 1 }}>
                <b>{t('deleg.incoming', { name: d.fromName, title: tr(d.title) })}</b>
                <span className="small">{t('deleg.reward', { coins: d.coins, xp: d.xp })}</span>
              </div>
              <div className="row" style={{ gap: 6 }}>
                <button className="btn ghost small" onClick={() => void delegationAct(() => api.delegationAnswer(d.id, 'refuse'))}>{t('deleg.refuse')}</button>
                <button className="btn gold small" onClick={() => void delegationAct(() => api.delegationAnswer(d.id, 'accept'))}>{t('deleg.accept')}</button>
              </div>
            </div>
          ))}
        </section>
      )}
      <section className="stack">
        <h2>{t('child.todayMissions')}</h2>
        {missedCount > 0 && <span className="dim small">{t('pen.childMonth', { n: missedCount })}</span>}
        <Alert kind="error">{error}</Alert>
        {pause && <div className="card"><b>⏸️ {t('pause.childUntil', { date: formatDate(pause.to) })}</b>{pause.reason ? <p className="dim small">{pause.reason}</p> : null}</div>}
        {missions?.length === 0 && !pause && !bonus.length && <div className="card"><p>{t('child.noMissions')}</p></div>}
        {missions?.map(card)}
      </section>
      {habits.length > 0 && (
        <section className="stack">
          <h2>{t('child.todayHabits')}</h2>
          {habits.map(card)}
        </section>
      )}
      {bonus.length > 0 && (
        <section className="stack">
          <h2>⭐ {t('opt.title')}</h2>
          <span className="dim small">{t('opt.childHelp')}</span>
          {bonus.map(card)}
        </section>
      )}
      <OfferStrip />
      <GoalStrip />
      <BadgeStrip />
      <ChildPrintButtons />
      {giving && (
        <div className="modal-backdrop" role="dialog" aria-modal="true">
          <div className="card narrow stack">
            <b>{t('deleg.choose', { title: tr(giving.title) })}</b>
            <p className="small">{t('deleg.explain', { coins: doubled(giving), xp: giving.xpPlanned })}</p>
            <div className="stack" style={{ gap: 8 }}>
              {siblings.map((s) => (
                <button key={s.id} className="btn ghost row" style={{ justifyContent: 'flex-start', gap: 12 }}
                  onClick={() => { const o = giving; setGiving(null); void delegationAct(() => api.delegate(o.id, s.id)); }}>
                  <Avatar profile={s} size={40} /> {t('deleg.send', { name: s.firstName })}
                </button>
              ))}
            </div>
            <div className="row" style={{ justifyContent: 'flex-end' }}>
              <button className="btn ghost" onClick={() => setGiving(null)}>{t('common.cancel')}</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
