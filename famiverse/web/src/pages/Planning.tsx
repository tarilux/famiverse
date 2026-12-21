import { useEffect, useMemo, useState } from 'react';
import { api, type DayMoment, type Occurrence, type OccStatus, type Profile } from '../api';
import { Alert, Avatar, useErrorText } from '../components/ui';
import { PauseManager, usePauses, usePauseText } from '../components/Pauses';
import { useI18n } from '../i18n';
import { useSession } from '../session';
import { MOMENTS, useWeekdays } from './Missions';

type View = 'day' | 'week' | 'month';

// Dates « AAAA-MM-JJ » manipulées en UTC pour éviter les décalages d'heure d'été.
const parse = (d: string) => new Date(`${d}T12:00:00Z`);
const iso = (x: Date) => x.toISOString().slice(0, 10);
const addDays = (d: string, n: number) => { const x = parse(d); x.setUTCDate(x.getUTCDate() + n); return iso(x); };
const weekday = (d: string) => ((parse(d).getUTCDay() + 6) % 7) + 1; // 1 = lundi … 7 = dimanche
const mondayOf = (d: string) => addDays(d, 1 - weekday(d));
const firstOfMonth = (d: string) => `${d.slice(0, 8)}01`;
const addMonths = (d: string, n: number) => { const x = parse(firstOfMonth(d)); x.setUTCMonth(x.getUTCMonth() + n); return iso(x); };

function range(view: View, anchor: string): [string, string] {
  if (view === 'day') return [anchor, anchor];
  if (view === 'week') { const m = mondayOf(anchor); return [m, addDays(m, 6)]; }
  const start = mondayOf(firstOfMonth(anchor));
  return [start, addDays(start, 41)]; // 6 semaines affichées
}

/** Ce qui compte dans le total : ni annulé ni excusé. */
const counts = (o: Occurrence) => o.status !== 'cancelled' && o.status !== 'excused';

const STATUS_ICON: Record<OccStatus, string> = {
  planned: '○', submitted: '⏳', validated: '✓', rejected: '↺', excused: '–', cancelled: '×', missed: '✗',
};

export function Planning() {
  const { nm, t, locale, formatDate } = useI18n();
  const { user } = useSession();
  const errText = useErrorText();
  const isParent = user?.role === 'parent';
  const [view, setView] = useState<View>('day');
  const [today, setToday] = useState('');
  const [anchor, setAnchor] = useState('');
  const [childId, setChildId] = useState<number | null>(null);
  const [children, setChildren] = useState<Profile[]>([]);
  const [list, setList] = useState<Occurrence[] | null>(null);
  const [error, setError] = useState('');
  const [version, setVersion] = useState(0);
  const { pauses, reload } = usePauses();
  const period = usePauseText();

  useEffect(() => {
    api.occurrences().then((r) => { setToday(r.today); setAnchor(r.today); }).catch((e) => setError(errText(e)));
    if (isParent) api.children().then((r) => setChildren(r.children)).catch(() => undefined);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const [from, to] = anchor ? range(view, anchor) : ['', ''];
  useEffect(() => {
    if (!from) return;
    setList(null);
    api.occurrences({ from, to, childId: childId ?? undefined })
      .then((r) => setList(r.occurrences.filter((o) => o.status !== 'cancelled')))
      .catch((e) => setError(errText(e)));
  }, [from, to, childId, version]); // eslint-disable-line react-hooks/exhaustive-deps

  const byDate = useMemo(() => {
    const m = new Map<string, Occurrence[]>();
    for (const o of list ?? []) m.set(o.date, [...(m.get(o.date) ?? []), o]);
    return m;
  }, [list]);
  const kids = useMemo(() => new Map(children.map((c) => [c.id, c])), [children]);

  if (!anchor) return error ? <Alert kind="error">{error}</Alert> : <p className="dim">{t('common.loading')}</p>;

  const lang = locale === 'ar' ? 'ar-MA-u-nu-latn' : 'fr-FR';
  const rawTitle = view === 'day'
    ? new Intl.DateTimeFormat(lang, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }).format(parse(anchor))
    : view === 'week' ? t('planning.weekOf', { date: formatDate(from) })
      : new Intl.DateTimeFormat(lang, { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(parse(firstOfMonth(anchor)));
  const title = rawTitle.charAt(0).toUpperCase() + rawTitle.slice(1);
  const step = (dir: 1 | -1) => setAnchor(view === 'day' ? addDays(anchor, dir) : view === 'week' ? addDays(anchor, 7 * dir) : addMonths(anchor, dir));
  const openDay = (d: string) => { setAnchor(d); setView('day'); };
  const views: View[] = isParent ? ['day', 'week', 'month'] : ['day', 'week'];

  return (
    <div className="stack" style={{ gap: 16 }}>
      <h1>{t('planning.title')}</h1>
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <div className="segmented">
          {views.map((v) => <button key={v} type="button" className={view === v ? 'on' : ''} onClick={() => setView(v)}>{t(`planning.${v}`)}</button>)}
        </div>
        <div className="row" style={{ gap: 6 }}>
          <button type="button" className="btn ghost small" onClick={() => step(-1)} aria-label={t('planning.prev')}><span className="flip">‹</span></button>
          <button type="button" className="btn ghost small" onClick={() => setAnchor(today)}>{t('planning.today')}</button>
          <button type="button" className="btn ghost small" onClick={() => step(1)} aria-label={t('planning.next')}><span className="flip">›</span></button>
        </div>
      </div>
      {isParent && children.length > 1 && (
        <div className="row" style={{ gap: 6 }}>
          <button type="button" className={`pick-child ${childId === null ? 'selected' : ''}`} onClick={() => setChildId(null)}>{t('planning.all')}</button>
          {children.map((c) => (
            <button key={c.id} type="button" className={`pick-child ${childId === c.id ? 'selected' : ''}`} onClick={() => setChildId(c.id)}>
              <Avatar profile={c} size={26} /> {nm(c.firstName)}
            </button>
          ))}
        </div>
      )}
      {isParent && children.length > 0 && <PauseManager kids={children} today={today} pauses={pauses} onChanged={() => { reload(); setVersion((v) => v + 1); }} />}
      <h2 style={{ margin: 0 }}>{title}</h2>
      {pauses.filter((p) => p.from <= to && p.to >= from && (childId === null || p.children.some((c) => c.id === childId))).map((p) => (
        <span key={p.id} className="dim small">⏸️ {isParent ? `${p.children.map((c) => nm(c.name)).join(', ')} : ` : ''}{t(p.partial ? 'pause.lineLight' : 'pause.line', { period: period(p) })}{p.reason ? ` · ${p.reason}` : ''}</span>
      ))}
      <Alert kind="error">{error}</Alert>
      {list === null ? <p className="dim">{t('common.loading')}</p>
        : view === 'day' ? <DayView items={byDate.get(anchor) ?? []} kids={isParent ? kids : null} />
          : view === 'week' ? <WeekView from={from} today={today} byDate={byDate} kids={isParent ? kids : null} onOpen={openDay} />
            : <MonthView from={from} anchor={anchor} today={today} byDate={byDate} onOpen={openDay} />}
    </div>
  );
}

function OccLine({ o, kid, compact = false }: { o: Occurrence; kid?: Profile; compact?: boolean }) {
  const { t, tr } = useI18n();
  return (
    <div className={`plan-item st-${o.status} ${compact ? 'compact' : ''}`} title={t(`occ.status.${o.status}`)}>
      <span className="plan-status" aria-label={t(`occ.status.${o.status}`)}>{STATUS_ICON[o.status]}</span>
      {kid && <Avatar profile={kid} size={compact ? 20 : 28} />}
      <span className="plan-title">{tr(o.title)}</span>
      {!compact && (
        <>
          <span className={`chip kind-${o.kind}`}>{t(`kind.${o.kind}`)}</span>
          {o.dueAt && <span className="dim small">{o.dueAt.slice(11, 16)}</span>}
          <span className="small"><span className="coin">🪙 {o.coinsAwarded ?? o.coinsPlanned}</span> · <span className="xp">⚡ {o.xpAwarded ?? o.xpPlanned}</span></span>
          <span className="chip">{t(`occ.status.${o.status}`)}</span>
        </>
      )}
    </div>
  );
}

function DayView({ items, kids }: { items: Occurrence[]; kids: Map<number, Profile> | null }) {
  const { t } = useI18n();
  if (!items.length) return <div className="card"><p className="dim">{t('planning.empty')}</p></div>;
  const groups: (DayMoment | null)[] = [...MOMENTS, null];
  return (
    <div className="stack">
      {groups.map((m) => {
        const mine = items.filter((o) => (o.dayMoment ?? null) === m)
          .sort((a, b) => (a.dueAt ?? '99').localeCompare(b.dueAt ?? '99') || a.childName.localeCompare(b.childName));
        if (!mine.length) return null;
        return (
          <section key={m ?? 'none'} className="card stack" style={{ gap: 6 }}>
            <h3 style={{ margin: 0 }}>{m ? t(`moment.${m}`) : t('moment.none')}</h3>
            {mine.map((o) => <OccLine key={o.id} o={o} kid={kids?.get(o.childId)} />)}
          </section>
        );
      })}
    </div>
  );
}

function WeekView({ from, today, byDate, kids, onOpen }: {
  from: string; today: string; byDate: Map<string, Occurrence[]>; kids: Map<number, Profile> | null; onOpen: (d: string) => void;
}) {
  const days = useWeekdays();
  return (
    <div className="week-grid">
      {days.map(({ d, label }) => {
        const date = addDays(from, d - 1);
        const items = byDate.get(date) ?? [];
        return (
          <div key={date} className={`card week-col ${date === today ? 'is-today' : ''}`}>
            <button type="button" className="week-head" onClick={() => onOpen(date)}>
              <span className="dim small">{label}</span> <b>{Number(date.slice(8))}</b>
            </button>
            {items.map((o) => <OccLine key={o.id} o={o} kid={kids?.get(o.childId)} compact />)}
          </div>
        );
      })}
    </div>
  );
}

function MonthView({ from, anchor, today, byDate, onOpen }: {
  from: string; anchor: string; today: string; byDate: Map<string, Occurrence[]>; onOpen: (d: string) => void;
}) {
  const { t } = useI18n();
  const days = useWeekdays();
  const month = anchor.slice(0, 7);
  return (
    <div className="stack" style={{ gap: 6 }}>
      <div className="month-grid">
        {days.map(({ d, label }) => <div key={d} className="month-head dim small">{label}</div>)}
        {Array.from({ length: 42 }, (_, i) => {
          const date = addDays(from, i);
          const items = (byDate.get(date) ?? []).filter(counts);
          const done = items.filter((o) => o.status === 'validated').length;
          const full = items.length > 0 && done === items.length;
          return (
            <button key={date} type="button" onClick={() => onOpen(date)}
              className={`month-cell ${date.slice(0, 7) !== month ? 'out' : ''} ${date === today ? 'is-today' : ''} ${full ? 'full' : ''}`}>
              <b>{Number(date.slice(8))}</b>
              {items.length > 0 && <span className="small">{done}/{items.length}</span>}
            </button>
          );
        })}
      </div>
      <span className="dim small">{t('planning.legend')}</span>
    </div>
  );
}
