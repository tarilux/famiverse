import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { api, type ActivityCategory, type ActivityEvent, type Profile, type Text } from '../api';
import { Alert, Avatar, useErrorText } from '../components/ui';
import { usePauseText } from '../components/Pauses';
import { useI18n } from '../i18n';
import type { MessageKey } from '../i18n/fr';

const CATEGORIES: ActivityCategory[] = ['missions', 'coins', 'rewards', 'messages', 'badges', 'printing', 'family'];
const ICON: Record<ActivityCategory, string> = { missions: '📋', coins: '🪙', rewards: '🎁', messages: '✉️', badges: '🏅', printing: '🖨️', family: '👨‍👩‍👧‍👦' };

/** Clé de traduction d'une action du journal. */
function keyFor(action: string, has: (k: string) => k is MessageKey): MessageKey {
  const [a, b] = action.split('.');
  let k = `act.${action}`;
  if ((a === 'mission' || a === 'habit') && b !== 'create') k = `act.task.${b}`;
  else if (a === 'exception') k = 'act.exception';
  else if (a === 'child' && b !== 'create' && b !== 'permissions') k = 'act.child.status';
  else if (a === 'parent' && b !== 'create' && b !== 'update') k = 'act.parent.status';
  else if (a === 'photo') k = 'act.photo';
  return has(k) ? k : 'act.other';
}

function useEventText() {
  const { has, nm, t, tr } = useI18n();
  const period = usePauseText();
  return (e: ActivityEvent): { text: string; detail: string | null } => {
    const d = e.data;
    const num = (v: unknown) => (typeof v === 'number' ? v : 0);
    const title = typeof e.title === 'string' ? e.title : tr(e.title as Text | null);
    const amount = [num(d.coins) ? `${num(d.coins)} 🪙` : '', num(d.xp) ? `${num(d.xp)} ⚡` : ''].filter(Boolean).join(' + ');
    // Un enfant qui modifie son propre profil ou sa photo : « a modifié son profil ».
    const self = e.actor && e.children.length === 1 && e.children[0].id === e.actor.id;
    const key = self && e.action === 'profile.update' ? 'act.profile.self' : self && e.action === 'profile.character' ? 'act.profile.character' : self && e.action.startsWith('photo.') ? 'act.photo.self' : keyFor(e.action, has);
    const text = t(key, {
      actor: e.actor?.name ? nm(e.actor.name) : 'FAMIVERSE', title, amount, cost: num(d.cost), to: num(d.to),
      child: e.children.map((c) => nm(c.name)).join(', '), action: e.action,
    });
    let detail: string | null = null;
    if (e.action === 'occurrence.validate' && amount) detail = `+ ${amount}`;
    else if (e.action.startsWith('pause.') && typeof d.from === 'string' && typeof d.to === 'string') detail = period({ from: d.from, to: d.to });
    else if (e.action.startsWith('ledger.adjust') && typeof d.reason === 'string') detail = t('notif.reason', { reason: d.reason });
    else if (e.action === 'ledger.correct' && typeof d.reason === 'string') detail = t('notif.reason', { reason: d.reason });
    else if (e.action === 'badge.award' && typeof d.reason === 'string' && d.reason) detail = `« ${d.reason} »`;
    else if (e.action === 'message.send' && e.text) detail = `« ${e.text.length > 140 ? `${e.text.slice(0, 140)}…` : e.text} »`;
    return { text, detail };
  };
}

/**
 * Liste d'événements du journal, groupés par jour, avec « Voir plus ».
 * Parent : filtres enfant / type / période. Enfant : son historique personnel (filtre par type seulement).
 */
export function ActivityFeed({ kids, initialChild }: { kids?: Profile[]; initialChild?: number }) {
  const { nm, t, locale } = useI18n();
  const errText = useErrorText();
  const text = useEventText();
  const [childId, setChildId] = useState<number | undefined>(initialChild);
  const [category, setCategory] = useState<ActivityCategory | ''>('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [list, setList] = useState<ActivityEvent[] | null>(null);
  const [more, setMore] = useState(false);
  const [error, setError] = useState('');
  const fmtLocale = locale === 'ar' ? 'ar-MA-u-nu-latn' : 'fr-FR';
  const dayOf = (iso: string) => new Intl.DateTimeFormat('en-CA', { year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(iso));
  const dayLabel = (iso: string) => {
    const s = new Intl.DateTimeFormat(fmtLocale, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }).format(new Date(iso));
    return s.charAt(0).toUpperCase() + s.slice(1);
  };
  const time = (iso: string) => new Intl.DateTimeFormat(fmtLocale, { timeStyle: 'short' }).format(new Date(iso));

  const load = async (before?: number) => {
    setError('');
    try {
      const r = await api.activity({ childId, category: category || undefined, from: from || undefined, to: to || undefined, before });
      setList((prev) => (before && prev ? [...prev, ...r.events] : r.events));
      setMore(r.more);
    } catch (e) { setError(errText(e)); }
  };
  useEffect(() => { setList(null); void load(); }, [childId, category, from, to]); // eslint-disable-line react-hooks/exhaustive-deps

  let lastDay = '';
  return (
    <div className="stack" style={{ gap: 14 }}>
      <div className="card stack activity-filters">
        {kids && (
          <div className="row">
            <button type="button" className={`pick-child ${childId === undefined ? 'selected' : ''}`} aria-pressed={childId === undefined}
              onClick={() => setChildId(undefined)}>👨‍👩‍👧‍👦 {t('act.everyone')}</button>
            {kids.map((k) => (
              <button key={k.id} type="button" className={`pick-child ${childId === k.id ? 'selected' : ''}`} aria-pressed={childId === k.id}
                onClick={() => setChildId(k.id)}><Avatar profile={k} size={28} /> {nm(k.firstName)}</button>
            ))}
          </div>
        )}
        <div className="row" style={{ alignItems: 'flex-end' }}>
          <label className="field"><span>{t('act.type')}</span>
            <select className="input" value={category} onChange={(e) => setCategory(e.target.value as ActivityCategory | '')}>
              <option value="">{t('act.allTypes')}</option>
              {CATEGORIES.filter((c) => kids || (c !== 'family' && c !== 'printing')).map((c) => <option key={c} value={c}>{ICON[c]} {t(`act.cat.${c}` as MessageKey)}</option>)}
            </select></label>
          <label className="field"><span>{t('act.from')}</span>
            <input className="input" type="date" value={from} max={to || undefined} onChange={(e) => setFrom(e.target.value)} /></label>
          <label className="field"><span>{t('act.to')}</span>
            <input className="input" type="date" value={to} min={from || undefined} onChange={(e) => setTo(e.target.value)} /></label>
          {(category || from || to) && (
            <button type="button" className="btn ghost small" onClick={() => { setCategory(''); setFrom(''); setTo(''); }}>{t('act.reset')}</button>
          )}
        </div>
      </div>
      <Alert kind="error">{error}</Alert>
      {list === null && !error && <p className="dim">{t('common.loading')}</p>}
      {list?.length === 0 && <div className="card"><p className="dim">{t('act.none')}</p></div>}
      <div className="stack" style={{ gap: 6 }}>
        {list?.map((e) => {
          const day = dayOf(e.at);
          const header = day !== lastDay ? <h3 className="activity-day">{dayLabel(e.at)}</h3> : null;
          lastDay = day;
          const { text: main, detail } = text(e);
          return (
            <div key={e.id} className="stack" style={{ gap: 6 }}>
              {header}
              <div className="activity-row">
                <span className="activity-icon" aria-hidden="true">{e.actor ? ICON[e.category] : '✨'}</span>
                <span className="stack" style={{ gap: 2, flex: 1, minWidth: 0 }}>
                  <span>{main}</span>
                  {detail && <span className="small dim">{detail}</span>}
                  {kids && e.children.length > 0 && (
                    <span className="small">{e.children.map((c) => <span key={c.id} className="chip" style={{ marginInlineEnd: 6 }}>{nm(c.name)}</span>)}</span>
                  )}
                </span>
                <span className="dim small activity-time">{time(e.at)}</span>
              </div>
            </div>
          );
        })}
      </div>
      {more && list && <button type="button" className="btn ghost" onClick={() => void load(list[list.length - 1].id)}>{t('act.more')}</button>}
    </div>
  );
}

/** Page parent : historique de toute la famille. */
export function ActivityPage() {
  const { t } = useI18n();
  const errText = useErrorText();
  const [params] = useSearchParams();
  const [kids, setKids] = useState<Profile[] | null>(null);
  const [error, setError] = useState('');
  useEffect(() => { api.children().then((r) => setKids(r.children)).catch((e) => setError(errText(e))); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const initial = Number(params.get('child')) || undefined;
  return (
    <div className="stack" style={{ gap: 16 }}>
      <div className="row"><Link className="btn ghost small" to="/">{t('common.back')}</Link><h1 style={{ margin: 0 }}>📜 {t('act.title')}</h1></div>
      <p className="dim" style={{ margin: 0 }}>{t('act.intro')}</p>
      <Alert kind="error">{error}</Alert>
      {kids && <ActivityFeed kids={kids} initialChild={initial} />}
    </div>
  );
}
