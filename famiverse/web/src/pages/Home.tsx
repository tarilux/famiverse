import { useEffect, useState } from 'react';
import { ReadingCard } from './Reading';
import { BirthdayStrip } from './Birthdays';
import { AgendaStrip } from './Agenda';
import { MEALS } from '../features';
import { MenuStrip } from './Meals';
import { Link, useNavigate } from 'react-router';
import { api, type DayMoment, type Delegation, type Goal, type Occurrence, type Profile, type Reward, type Sibling } from '../api';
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

/** Couleurs des cartes de mission (Peaufiner, 17 déc. 2026) : bordure et pastille, en alternance. */
const KID_COLORS = ['violet', 'rose', 'turq', 'gold'] as const;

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
  const { nm, t, formatDate, locale } = useI18n();
  const { currentFor } = usePauses();
  const { user } = useSession();
  const navigate = useNavigate();
  const errText = useErrorText();
  const [children, setChildren] = useState<Profile[] | null>(null);
  const [pendingList, setPendingList] = useState<Occurrence[] | null>(null);
  const pending = pendingList?.length ?? null;
  const [rewardPending, setRewardPending] = useState(0);
  const [today, setToday] = useState<Occurrence[]>([]);
  const [error, setError] = useState('');
  useEffect(() => {
    Promise.all([api.children(), api.pending(), api.occurrences(), api.rewardRequests({ status: 'pending' })])
      .then(([c, p, o, r]) => { setChildren(c.children); setPendingList(p.occurrences); setToday(o.occurrences); setRewardPending(r.requests.length); })
      .catch((e) => setError(errText(e)));
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const counts = (id: number) => {
    const mine = today.filter((o) => o.childId === id && o.status !== 'cancelled' && o.status !== 'excused');
    return { done: mine.filter((o) => o.status === 'validated').length, total: mine.length, 
      // Toutes les missions signalées pas encore validées, même celles des jours précédents (Papa, 25 déc. 2026).
      waiting: (pendingList ?? []).filter((o) => o.childId === id).length };
  };
  const longDate = new Intl.DateTimeFormat(locale === 'ar' ? 'ar-MA' : 'fr-FR', { weekday: 'long', day: 'numeric', month: 'long' }).format(new Date());

  // Simplifier (décision de Papa, 17 déc. 2026) : ce qui demande une action d'abord, puis les enfants d'un coup d'œil.
  // Les autres pages sont rangées dans « Plus » (barre du bas).
  return (
    <div className="stack" style={{ gap: 16 }}>
      <div className="parent-hello">
        <Avatar profile={user!} size={64} />
        <div className="stack" style={{ gap: 2 }}>
          <h1 className="hello-title" style={{ margin: 0 }}>{t('parent.helloBig', { name: user!.firstName })}</h1>
          <span className="dim">{longDate.charAt(0).toUpperCase() + longDate.slice(1)}</span>
        </div>
      </div>
      <Alert kind="error">{error}</Alert>
      {/* Peaufiner (17 déc. 2026) : ce qui demande une action, en grosses tuiles. */}
      {((pending ?? 0) > 0 || rewardPending > 0) && (
        <div className="ptiles">
          {(pending ?? 0) > 0 && (
            <button className="ptile green" onClick={() => navigate('/valider')} aria-label={t('parent.pendingCount', { n: pending! })}>
              <big>{pending}</big><span>✅ {t('parent.tileValidate')}</span>
            </button>
          )}
          {rewardPending > 0 && (
            <button className="ptile gold" onClick={() => navigate('/boutique')} aria-label={t('rewards.pendingCount', { n: rewardPending })}>
              <big>{rewardPending}</big><span>🛍️ {t('parent.tileRewards')}</span>
            </button>
          )}
        </div>
      )}
      {pending === 0 && rewardPending === 0 && <p className="dim small">{t('validate.none')}</p>}
      {children && children.length > 0 && <h2 className="kid-sec"><span aria-hidden="true">🧒</span>{t('parent.kidsToday')}</h2>}
      {children && children.length === 0 && (
        <div className="card stack">
          <p>{t('parent.noChildren')}</p>
          <div><Link className="btn gold" to="/enfants/nouveau">{t('parent.addChild')}</Link></div>
        </div>
      )}
      <div className="kid-list">
        {children?.map((c, i) => {
          const n = counts(c.id);
          const pauseAny = currentFor(c.id);
          // Pause partielle : les missions gardées restent à faire, on garde donc le compteur.
          const pause = pauseAny && !pauseAny.partial ? pauseAny : undefined;
          return (
            <button key={c.id} className={`card clickable kid-row kc-${KID_COLORS[i % KID_COLORS.length]}`} onClick={() => navigate(`/enfants/${c.id}`)}>
              <Avatar profile={c} size={48} />
              <div className="stack" style={{ gap: 6, flex: 1, minWidth: 0 }}>
                <div className="row" style={{ justifyContent: 'space-between', gap: 8 }}>
                  <b>{nm(c.firstName)}</b>
                  {pause ? <span className="chip">⏸️ {t('pause.until', { date: formatDate(pause.to) })}</span>
                    : n.total > 0 ? <b className="kid-count">{n.done} / {n.total}</b> : null}
                </div>
                {!pause && n.total > 0 && (
                  <div className="progress thin" role="progressbar" aria-label={t('parent.todayCount', n)}
                    aria-valuenow={n.done} aria-valuemin={0} aria-valuemax={n.total}>
                    <div style={{ width: `${Math.round((n.done / n.total) * 100)}%` }} />
                  </div>
                )}
                {n.waiting > 0 && <span className="kid-sub">⏳ {t('parent.kidWaiting', { n: n.waiting })}</span>}
                {pauseAny?.partial && <span className="kid-sub">✂️ {t('pause.lightUntil', { date: formatDate(pauseAny.to) })}</span>}
              </div>
              <span className="coin kid-coins">🪙 <b>{c.balance!.coins}</b></span>
            </button>
          );
        })}
      </div>
      <AgendaStrip />
      {MEALS && <MenuStrip />}
      <BirthdayStrip />
      <OfferStrip />
      <GoalStrip />
    </div>
  );
}

/** Les 4 moments de la journée (décision de Papa, 17 déc. 2026). */
export const MOMENT_ORDER: DayMoment[] = ['morning', 'after_school', 'evening', 'bedtime'];
export const MOMENT_ICON: Record<DayMoment, string> = { morning: '🌅', after_school: '🎒', evening: '🌆', bedtime: '🌙' };

/**
 * Moment en cours, à l'heure de la famille : Matin avant 12 h, Après l'école de 12 h à 18 h
 * (déjà ouvert à midi pour les jours sans école), Soir de 18 h à 21 h, Avant de se coucher ensuite.
 */
export function currentMoment(timeZone?: string, now = new Date()): DayMoment {
  let h = now.getHours() + now.getMinutes() / 60;
  try {
    const parts = new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(now);
    h = Number(parts.find((x) => x.type === 'hour')!.value) + Number(parts.find((x) => x.type === 'minute')!.value) / 60;
  } catch { /* fuseau inconnu : heure de l'appareil */ }
  return h < 12 ? 'morning' : h < 18 ? 'after_school' : h < 21 ? 'evening' : 'bedtime';
}


/**
 * « Mon objectif » (décision de Papa, 17 déc. 2026) : l'objectif commun s'il y en a un,
 * sinon la récompense la plus proche que l'enfant ne peut pas encore payer.
 */
function KidGoalCard() {
  const { t, tr } = useI18n();
  const [goal, setGoal] = useState<Goal | null>(null);
  const [next, setNext] = useState<{ r: Reward; have: number; price: number } | null>(null);
  useEffect(() => {
    Promise.all([api.goals(), api.rewards()]).then(([g, r]) => {
      const open = g.goals.find((x) => x.status === 'open') ?? g.goals[0] ?? null;
      setGoal(open);
      const have = r.wallet?.available ?? 0;
      const priced = r.rewards.filter((x) => x.offer?.remaining !== 0).map((x) => ({ r: x, price: x.offer?.price ?? x.costCoins }));
      const n = priced.filter((x) => x.price > have).sort((a, b) => a.price - b.price)[0];
      setNext(n ? { r: n.r, have, price: n.price } : null);
    }).catch(() => undefined);
  }, []);
  const item = goal
    ? { title: tr(goal.title), have: goal.collected, price: goal.targetCoins, ico: '🤝', common: true }
    : next ? { title: tr(next.r.title), have: next.have, price: next.price, ico: '🎁', common: false } : null;
  if (!item) return null;
  const pct = Math.min(100, Math.round((Math.max(0, item.have) / item.price) * 100));
  const left = Math.max(0, item.price - item.have);
  return (
    <section className="stack" style={{ gap: 10 }}>
      <h2 className="kid-sec"><span aria-hidden="true">🎯</span>{t(item.common ? 'kid.commonGoal' : 'kid.myGoal')}</h2>
      <Link to="/boutique" className="kid-goal">
        <span className="kid-goal-pic" aria-hidden="true">{item.ico}</span>
        <span className="stack" style={{ gap: 4, flex: 1 }}>
          <b>{item.title}</b>
          <span className="progress kid-bar" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}><span style={{ width: `${pct}%` }} /></span>
          <span className="small dim">🪙 {t('kid.goalOf', { a: Math.max(0, item.have), b: item.price })}</span>
        </span>
        <span className="kid-goal-left">{left > 0 ? <><big>{left}</big> {t(item.common ? 'kid.goalLeftCommon' : 'kid.goalLeft')}</> : t('kid.goalReady')}<span aria-hidden="true"> 🚀</span></span>
      </Link>
    </section>
  );
}

function ChildHome() {
  const { t, tr, formatDate } = useI18n();
  const { currentFor } = usePauses();
  const { user, family, refresh } = useSession();
  const errText = useErrorText();
  const me = user!;
  const [opened, setOpened] = useState<Record<string, boolean>>({});
  const [list, setList] = useState<Occurrence[] | null>(null);
  const [week, setWeek] = useState<Occurrence[]>([]);
  const [error, setError] = useState('');
  const [incoming, setIncoming] = useState<Delegation[]>([]);
  const [siblings, setSiblings] = useState<Sibling[]>([]);
  const [giving, setGiving] = useState<Occurrence | null>(null);
  const [missedCount, setMissedCount] = useState(0);
  const [past, setPast] = useState<Occurrence[]>([]);
  const load = async () => {
    try {
      const [r, dl, pen] = await Promise.all([api.occurrences(), api.delegations(), api.penalties()]);
      // Derniers jours : les oublis et les « Pas faite » restent visibles (le statut arrive après le délai de grâce de 48 h).
      const back = (n: number) => { const d = new Date(`${r.today}T12:00:00Z`); d.setUTCDate(d.getUTCDate() - n); return d.toISOString().slice(0, 10); };
      const old = await api.occurrences({ from: back(4), to: back(1) });
      setPast(old.occurrences.filter((o) => o.bookId === null).filter((o) => o.status === 'missed' || (o.status === 'excused' && o.notDone)).reverse().slice(0, 6));
      setMissedCount(pen.penalties.filter((x) => x.status !== 'cancelled').length);
      setIncoming(dl.incoming ?? []);
      setSiblings(dl.siblings ?? []);
      // Les missions annulées sont cachées, sauf celles confiées à un frère ou une sœur (« Confiée à … »).
      // Les chapitres de lecture sont dans « Ma lecture », pas dans les missions du jour.
      setList(r.occurrences.filter((o) => o.bookId === null).filter((o) => o.status !== 'cancelled' || (o.delegation?.status === 'accepted' && o.delegation.fromChildId === me.id)));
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
  async function undo(o: Occurrence) {
    setError('');
    try { await api.unsubmit(o.id); await Promise.all([load(), refresh()]); } catch (e) { setError(errText(e)); await load(); }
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
  const card = (o: Occurrence, i = 0, past = false) => (
    <div key={o.id} className={`card mission-card st-${o.status} ${young ? 'young' : ''} kc-${KID_COLORS[i % KID_COLORS.length]}`}>
      <div className={`mission-picto ${young ? 'big' : ''}`} aria-hidden="true">
        {young && o.photoUrl ? <img src={o.photoUrl} alt="" /> : o.picto}
      </div>
      <div className="stack" style={{ gap: 4, flex: 1 }}>
        <b className="mission-title">{tr(o.title)}{o.optional ? <span className="chip opt-chip">⭐ {t('opt.chip')}</span> : null}</b>
        {/* Mission ou habitude, et « Oubli non compté » (décisions de Papa, 17 déc. 2026). */}
        <span className="kind-line">
          <span className={`kind-tag k-${o.kind}`}>{t(`kind.${o.kind}`)}</span>
          {!o.countsMissed && !o.optional && !o.weeklyTarget && <span className="nc-chip">{t('miss.notCounted')}</span>}
          {past && <span className="dim small">{formatDate(o.date)}</span>}
        </span>
        <span className="small">
          <span className="coin">🪙 {o.coinsPlanned}</span>{o.offer ? <span className="chip offer-chip">{t('offer.chip', { m: String(o.offer.multiplier).replace('.', ',') })}</span> : null} · <span className="xp">⚡ {o.xpPlanned}</span>
          {o.dueAt ? <span className="dim"> · {t('child.before', { time: o.dueAt.slice(11, 16) })}</span> : null}
          {/* Le moment est déjà le titre du groupe : on ne le répète que pour les missions bonus. */}
          {o.optional && o.dayMoment ? <span className="dim"> · {t(`moment.${o.dayMoment as DayMoment}`)}</span> : null}
        </span>
        {o.kind === 'habit' && o.weeklyTarget && !past ? (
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
        {/* Peaufiner (décision de Papa, 17 déc. 2026) : « ⏳ En attente » jusqu'à la validation, puis « ✓ Fait ». */}
        {o.status === 'submitted' && <span className="chip kid-wait" title={t('child.waiting')}>{t('kid.waiting')}</span>}
        {o.status === 'validated' && <span className="chip ok kid-done" title={t('child.earned', { coins: o.coinsAwarded ?? 0, xp: o.xpAwarded ?? 0 })}>{t('kid.done')}</span>}
        {o.childUndo && <button className="btn ghost small kid-undo" title={t('child.undoHelp')} onClick={() => void undo(o)}>{t('child.undo')}</button>}
        {o.status === 'excused' && (o.notDone ? <span className="chip kid-notdone">{t('miss.notDone')}</span> : <span className="chip">{t('occ.status.excused')}</span>)}
        {o.status === 'missed' && <span className="chip kid-missed">✕ {t('miss.missed')}</span>}
      </div>
    </div>
  );
  // Simplifier (décisions de Papa, 17 déc. 2026) : les missions d'abord, rangées par moment.
  // Seul le moment en cours est ouvert ; un moment passé reste ouvert tant qu'il reste quelque chose à faire ;
  // les moments à venir sont repliés et s'ouvrent d'un toucher.
  const now = currentMoment(family?.timezone);
  const todo = (o: Occurrence) => o.status === 'planned' || o.status === 'rejected';
  const daily = [...(missions ?? []), ...habits];
  const groups = ([...MOMENT_ORDER, null] as (DayMoment | null)[])
    .map((m) => ({ m, items: daily.filter((o) => (o.dayMoment ?? null) === m) }))
    .filter((g) => g.items.length > 0);
  const openByDefault = (m: DayMoment | null, items: Occurrence[]) => {
    if (m === null || m === now) return true;
    return MOMENT_ORDER.indexOf(m) < MOMENT_ORDER.indexOf(now) && items.some(todo);
  };
  return (
    <div className="stack" style={{ gap: 16 }}>
      <div className="hello kid-hello">
        <Avatar profile={me} size={76} />
        <div className="stack" style={{ gap: 4, flex: 1, minWidth: 0 }}>
          <h1 className="hello-title">{small ? t('child.welcomeSmall', { name: me.firstName }) : t('child.welcome', { name: me.firstName })}</h1>
          {me.level && <span className="kid-level">🏅 {t('kid.levelLine', { n: me.level.number, name: tr(me.level.name) })}</span>}
          <span className="row" style={{ gap: 8 }}>
            <span className="chip hello-chip coin" title={t('child.coins')}>🪙 {me.balance!.coins}</span>
            <span className="chip hello-chip xp" title={t('child.xp')}>⚡ {me.balance!.xp}</span>
          </span>
        </div>
      </div>
      <Alert kind="error">{error}</Alert>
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
      <KidGoalCard />
      <section className="stack" aria-label={t('child.todayMissions')}>
        {daily.length > 0 && <h2 className="kid-sec"><span aria-hidden="true">🧩</span>{t('kid.missions')} <span className="dim">({daily.filter(todo).length})</span></h2>}
        {pause && <div className="card"><b>{pause.partial ? `✂️ ${t('pause.childLight', { date: formatDate(pause.to) })}` : `⏸️ ${t('pause.childUntil', { date: formatDate(pause.to) })}`}</b>{pause.reason ? <p className="dim small">{pause.reason}</p> : null}</div>}
        {list && daily.length === 0 && (!pause || pause.partial) && !bonus.length && <div className="card"><p>{t('child.noMissions')}</p></div>}
        {groups.map(({ m, items }) => {
          const key = m ?? 'none';
          const open = opened[key] ?? openByDefault(m, items);
          const done = items.filter((o) => !todo(o)).length;
          return (
            <div key={key} className={`moment ${m === now ? 'now' : ''}`}>
              <button className={`moment-head ${open ? 'open' : ''}`} aria-expanded={open} onClick={() => setOpened({ ...opened, [key]: !open })}>
                <span aria-hidden="true" className="moment-ico">{m ? MOMENT_ICON[m] : '🗓️'}</span>
                <b>{m ? t(`moment.${m}`) : t('moment.none')}</b>
                <span className="spacer" />
                <span className={`moment-count ${done === items.length ? 'all' : ''}`}>{done === items.length ? '✓ ' : ''}{done} / {items.length}</span>
                <span className="chev" aria-hidden="true">▾</span>
              </button>
              {open && <div className="stack moment-items">{items.map((o, i) => card(o, i))}</div>}
            </div>
          );
        })}
        {missedCount > 0 && <span className="dim small">{t('pen.childMonth', { n: missedCount })}</span>}
      </section>
      <ReadingCard />
      {past.length > 0 && (
        <section className="stack">
          <h2 className="kid-sec">{t('miss.recent')}</h2>
          {past.map((o, i) => card(o, i, true))}
        </section>
      )}
      {bonus.length > 0 && (
        <section className="stack">
          <h2>⭐ {t('opt.title')}</h2>
          <span className="dim small">{t('opt.childHelp')}</span>
          {bonus.map((o, i) => card(o, i + 1))}
        </section>
      )}
      <ChildMessagesCard />
      <AgendaStrip />
      {MEALS && <MenuStrip />}
      <BirthdayStrip />
      <div className="card"><LevelCard child={me} /></div>
      <OfferStrip />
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
