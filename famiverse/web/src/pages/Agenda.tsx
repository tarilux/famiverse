import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import { api, type AgendaCategory, type AgendaEvent, type AgendaInput, type AgendaPage, type Countdown } from '../api';
import { PAUSE_KINDS } from '../components/Pauses';
import { Alert, Confirm, useErrorText } from '../components/ui';
import { useI18n } from '../i18n';
import { useSession } from '../session';
import { useWeekdays } from './Missions';

/**
 * Agenda partagé (décisions de Papa du 10 déc. 2026) : liste « à venir » jour par jour et calendrier du mois ;
 * rendez-vous des parents et des enfants de 9 ans et plus ; anniversaires, vacances, pauses et fins d'offres en lecture seule.
 */

export const CATEGORY_ICON: Record<AgendaCategory, string> = { health: '🩺', school: '🏫', sport: '⚽', outing: '🎈', other: '📌' };
const CATEGORIES: AgendaCategory[] = ['health', 'school', 'sport', 'outing', 'other'];
const PERIOD_ICON = { school_holiday: '🏖️', public_holiday: '🎉', family_off: '🏠' } as const;
const pauseIcon = (k: string) => PAUSE_KINDS.find((x) => x.kind === k)?.icon ?? '⏸️';

// ---------------------------------------------------------------- Dates (AAAA-MM-JJ, sans fuseau)
const addDays = (d: string, n: number) => { const x = new Date(`${d}T12:00:00Z`); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
const isoWeekday = (d: string) => { const w = new Date(`${d}T12:00:00Z`).getUTCDay(); return w === 0 ? 7 : w; };
const monthStart = (d: string) => `${d.slice(0, 7)}-01`;
const addMonths = (d: string, n: number) => { const x = new Date(`${monthStart(d)}T12:00:00Z`); x.setUTCMonth(x.getUTCMonth() + n); return x.toISOString().slice(0, 10); };
const daysUntil = (a: string, b: string) => Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / 86_400_000);

function useDateText() {
  const { locale, t } = useI18n();
  return useMemo(() => {
    const loc = locale === 'ar' ? 'ar-MA-u-nu-latn' : 'fr-FR';
    const long = new Intl.DateTimeFormat(loc, { weekday: 'long', day: 'numeric', month: 'long' });
    const month = new Intl.DateTimeFormat(loc, { month: 'long', year: 'numeric' });
    const short = new Intl.DateTimeFormat(loc, { day: 'numeric', month: 'long' });
    const at = (d: string) => new Date(`${d}T12:00:00`);
    return {
      day: (d: string, today: string) => {
        const n = daysUntil(today, d);
        const base = long.format(at(d));
        return n === 0 ? `${t('agenda.today')} · ${base}` : n === 1 ? `${t('agenda.tomorrow')} · ${base}` : base;
      },
      month: (d: string) => month.format(at(d)),
      short: (d: string) => short.format(at(d)),
    };
  }, [locale, t]);
}

const timeText = (e: Pick<AgendaEvent, 'startTime' | 'endTime'>, allDay: string) =>
  e.startTime ? (e.endTime ? `${e.startTime}–${e.endTime}` : e.startTime) : allDay;

// ---------------------------------------------------------------- Comptes à rebours (accueil et agenda)
export function useCountdownText() {
  const { t } = useI18n();
  return (c: Countdown) => {
    const what = c.kind === 'birthday' ? t('agenda.cd.birthday', { name: c.title }) : c.title;
    if (c.inDays === 0) return t('agenda.cd.today', { what });
    if (c.inDays === 1) return t('agenda.cd.tomorrow', { what });
    return t('agenda.cd.days', { n: c.inDays, what });
  };
}
const countdownIcon = (c: Countdown) => (c.kind === 'birthday' ? '🎂' : c.kind === 'school_holiday' ? '🏖️' : '⏳');

/** Bandeau de l'accueil : rendez-vous du jour et prochains comptes à rebours. */
export function AgendaStrip() {
  const { t } = useI18n();
  const cdText = useCountdownText();
  const [data, setData] = useState<{ events: AgendaEvent[]; countdowns: Countdown[] } | null>(null);
  useEffect(() => { void api.agendaToday().then(setData).catch(() => undefined); }, []);
  if (!data || (!data.events.length && !data.countdowns.length)) return null;
  return (
    <Link to="/agenda" className="card clickable stack agenda-strip" style={{ gap: 8, textDecoration: 'none', color: 'inherit' }}>
      <b>📅 {data.events.length ? t('agenda.todayTitle') : t('agenda.title')}</b>
      {data.events.map((e) => (
        <span key={e.id}>{CATEGORY_ICON[e.category]} <b>{timeText(e, t('agenda.allDay'))}</b> · {e.title}{e.place ? <span className="dim"> · {e.place}</span> : null}</span>
      ))}
      {data.countdowns.slice(0, 3).map((c) => <span key={c.key} className="small">{countdownIcon(c)} {cdText(c)}</span>)}
    </Link>
  );
}

// ---------------------------------------------------------------- Page
type Mode = 'list' | 'month';
const LIST_DAYS = 31;

export function AgendaPage() {
  const { nm, t, tr } = useI18n();
  const { user } = useSession();
  const errText = useErrorText();
  const dt = useDateText();
  const weekdays = useWeekdays();
  const cdText = useCountdownText();
  const [mode, setMode] = useState<Mode>('list');
  const [today, setToday] = useState<string | null>(null);
  const [listTo, setListTo] = useState<number>(LIST_DAYS);
  const [month, setMonth] = useState<string | null>(null);
  const [page, setPage] = useState<AgendaPage | null>(null);
  const [countdowns, setCountdowns] = useState<Countdown[]>([]);
  const [picked, setPicked] = useState<string | null>(null);
  const [open, setOpen] = useState<{ event: AgendaEvent; date: string } | null>(null);
  const [form, setForm] = useState<{ event: AgendaEvent | null; date: string } | null>(null);
  const [msg, setMsg] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);

  // Grille du mois : du lundi avant le 1er au dimanche après le dernier jour.
  const grid = useMemo(() => {
    if (!month) return null;
    const first = month, last = addDays(addMonths(month, 1), -1);
    const from = addDays(first, 1 - isoWeekday(first)), to = addDays(last, 7 - isoWeekday(last));
    const days: string[] = [];
    for (let d = from; d <= to; d = addDays(d, 1)) days.push(d);
    return { from, to, days };
  }, [month]);

  const load = async () => {
    try {
      const td = await api.agendaToday();
      setToday(td.today); setCountdowns(td.countdowns);
      if (!month) setMonth(monthStart(td.today));
      const p = mode === 'list' || !grid ? await api.agenda(td.today, addDays(td.today, listTo - 1)) : await api.agenda(grid.from, grid.to);
      setPage(p);
    } catch (e) { setMsg({ kind: 'error', text: errText(e) }); }
  };
  useEffect(() => { void load(); }, [mode, listTo, mode === 'month' ? grid?.from : null]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!user) return null;

  /** Tout ce qui se passe un jour donné, dans l'ordre : périodes, anniversaires, fins d'offres, rendez-vous. */
  const dayContent = (d: string, first: boolean) => {
    if (!page) return null;
    const periods = page.periods.filter((p) => (p.from === d || (first && p.from < d)) && p.to >= d);
    const pauses = page.pauses.filter((p) => (p.from === d || (first && p.from < d)) && p.to >= d);
    const bdays = page.birthdays.filter((b) => b.date === d);
    const offers = page.offers.filter((o) => o.date === d);
    const events = page.items.filter((i) => i.date === d);
    if (!periods.length && !pauses.length && !bdays.length && !offers.length && !events.length) return null;
    return (
      <>
        {periods.map((p, i) => (
          <div key={`p${i}`} className="agenda-mark">{PERIOD_ICON[p.kind]} {tr(p.label)}
            <span className="dim small"> · {p.from === p.to ? t(`agenda.period.${p.kind}`) : t('agenda.until', { date: dt.short(p.to) })}</span></div>
        ))}
        {pauses.map((p) => (
          <div key={`z${p.id}`} className="agenda-mark">{pauseIcon(p.kind)} {t(p.partial ? 'agenda.pauseLight' : 'agenda.pause', { names: p.children.join(', ') })}
            <span className="dim small"> · {t(`pause.kind.${p.kind}`)}{p.reason ? ` · ${p.reason}` : ''}{p.to !== d ? ` · ${t('agenda.until', { date: dt.short(p.to) })}` : ''}</span></div>
        ))}
        {bdays.map((b, i) => (
          <div key={`b${i}`} className="agenda-mark">🎂 {t('agenda.birthday', { name: b.relation ? `${nm(b.name)} (${b.relation})` : b.name })}
            {b.age ? <span className="dim small"> · {t('bday.age', { n: b.age })}</span> : null}</div>
        ))}
        {offers.map((o) => <div key={`o${o.id}`} className="agenda-mark">🏷️ {t('agenda.offerEnd', { title: tr(o.title) })}</div>)}
        {events.map(({ event: e }) => (
          <button key={e.id} type="button" className={`agenda-event cat-${e.category}`} onClick={() => setOpen({ event: e, date: d })}>
            <span className="agenda-time">{e.endDate && d !== e.date ? t('agenda.allDay') : timeText(e, t('agenda.allDay'))}</span>
            <span className="stack" style={{ gap: 2, flex: 1, minWidth: 0 }}>
              <b>{CATEGORY_ICON[e.category]} {e.title}{e.parentsOnly ? ' 🔒' : ''}{e.repeat !== 'none' ? ' 🔁' : ''}</b>
              <span className="dim small">{[e.endDate && t('agenda.range', { from: dt.short(e.date), to: dt.short(e.endDate) }), e.place, e.persons.map((p) => nm(p.name)).join(', ')].filter(Boolean).join(' · ')}</span>
            </span>
          </button>
        ))}
      </>
    );
  };

  const listDays = () => {
    if (!page || !today) return null;
    const out = [];
    for (let d = page.from, i = 0; d <= page.to; d = addDays(d, 1), i++) {
      const c = dayContent(d, i === 0);
      if (c) out.push(<section key={d} className="card stack agenda-day" style={{ gap: 8 }}><h3 style={{ margin: 0 }}>{dt.day(d, today)}</h3>{c}</section>);
    }
    return out.length ? out : <p className="dim">{t('agenda.nothing')}</p>;
  };

  const marks = (d: string) => {
    if (!page) return [];
    const m: string[] = [];
    for (const i of page.items) if (i.date === d) m.push(`cat-${i.event.category}`);
    if (page.birthdays.some((b) => b.date === d)) m.push('mk-bday');
    if (page.offers.some((o) => o.date === d)) m.push('mk-offer');
    return m.slice(0, 4);
  };
  const off = (d: string) => page?.periods.some((p) => p.from <= d && p.to >= d) || page?.pauses.some((p) => !p.partial && p.from <= d && p.to >= d);

  return (
    <div className="stack" style={{ gap: 16 }}>
      <div className="row" style={{ justifyContent: 'space-between', gap: 8 }}>
        <div className="row"><Link className="btn ghost small" to="/">{t('common.back')}</Link><h1 style={{ margin: 0 }}>📅 {t('agenda.title')}</h1></div>
        {page?.canAdd && <button className="btn gold" onClick={() => setForm({ event: null, date: picked ?? today ?? '' })}>＋ {t('agenda.add')}</button>}
      </div>
      {page && !page.canAdd && <p className="dim small" style={{ margin: 0 }}>{t('agenda.tooYoung', { n: page.minAge })}</p>}
      <Alert kind={msg?.kind ?? 'ok'}>{msg?.text}</Alert>

      {countdowns.length > 0 && (
        <div className="countdowns">
          {countdowns.slice(0, 6).map((c) => (
            <div key={c.key} className="countdown card">
              <b className="countdown-n">{c.inDays === 0 ? '🎉' : c.inDays}</b>
              <span className="small">{countdownIcon(c)} {cdText(c)}</span>
            </div>
          ))}
        </div>
      )}

      <div className="segmented" role="tablist">
        {(['list', 'month'] as const).map((m) => (
          <button key={m} type="button" role="tab" aria-selected={mode === m} className={mode === m ? 'on' : ''} onClick={() => { setMode(m); setPicked(null); }}>
            {t(`agenda.mode.${m}`)}</button>
        ))}
      </div>

      {mode === 'list' && (
        <div className="stack" style={{ gap: 10 }}>
          {listDays()}
          {page && <button className="btn ghost" onClick={() => setListTo(listTo + LIST_DAYS)}>{t('agenda.more')}</button>}
        </div>
      )}

      {mode === 'month' && grid && month && (
        <div className="stack" style={{ gap: 10 }}>
          <div className="row" style={{ justifyContent: 'space-between' }}>
            <button className="btn ghost small" aria-label={t('agenda.prevMonth')} onClick={() => { setMonth(addMonths(month, -1)); setPicked(null); }}>‹</button>
            <b style={{ textTransform: 'capitalize' }}>{dt.month(month)}</b>
            <button className="btn ghost small" aria-label={t('agenda.nextMonth')} onClick={() => { setMonth(addMonths(month, 1)); setPicked(null); }}>›</button>
          </div>
          <div className="month-grid">
            {weekdays.map((w) => <span key={w.d} className="month-head">{w.label}</span>)}
            {grid.days.map((d) => (
              <button key={d} type="button" onClick={() => setPicked(d)}
                className={`month-day${d.slice(0, 7) !== month.slice(0, 7) ? ' other' : ''}${d === today ? ' today' : ''}${d === picked ? ' picked' : ''}${off(d) ? ' off' : ''}`}>
                <span>{Number(d.slice(8, 10))}</span>
                <span className="dots">{marks(d).map((m, i) => <i key={i} className={m} />)}</span>
              </button>
            ))}
          </div>
          {picked && today && (
            <section className="card stack agenda-day" style={{ gap: 8 }}>
              <h3 style={{ margin: 0 }}>{dt.day(picked, today)}</h3>
              {dayContent(picked, true) ?? <p className="dim" style={{ margin: 0 }}>{t('agenda.nothingDay')}</p>}
            </section>
          )}
        </div>
      )}

      {open && today && (
        <EventDetail event={open.event} date={open.date} onClose={() => setOpen(null)}
          onEdit={() => { setForm({ event: open.event, date: open.event.date }); setOpen(null); }}
          onDone={(text) => { setOpen(null); setMsg({ kind: 'ok', text }); void load(); }}
          onError={(text) => setMsg({ kind: 'error', text })} />
      )}
      {form && page && (
        <EventForm event={form.event} date={form.date} page={page} onCancel={() => setForm(null)}
          onSaved={() => { setForm(null); setMsg({ kind: 'ok', text: t('agenda.saved') }); void load(); }} />
      )}
    </div>
  );
}

// ---------------------------------------------------------------- Détail d'un rendez-vous
function EventDetail({ event: e, date, onClose, onEdit, onDone, onError }: {
  event: AgendaEvent; date: string; onClose: () => void; onEdit: () => void; onDone: (text: string) => void; onError: (text: string) => void;
}) {
  const { nm, t, formatDate } = useI18n();
  const errText = useErrorText();
  const weekdays = useWeekdays();
  const [confirm, setConfirm] = useState<'all' | 'date' | null>(null);
  const repeatText = e.repeat === 'weekly'
    ? t('agenda.repeat.weeklyOn', { days: (e.weekdays ?? []).map((d) => weekdays[d - 1].label).join(', ') })
    : e.repeat === 'monthly' ? t('agenda.repeat.monthlyOn', { n: Number(e.date.slice(8, 10)) }) : null;
  const act = async (fn: () => Promise<unknown>, text: string) => {
    setConfirm(null);
    try { await fn(); onDone(text); } catch (err) { onError(errText(err)); onClose(); }
  };
  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" onClick={(ev) => { if (ev.target === ev.currentTarget) onClose(); }}>
      <div className="card narrow stack" style={{ gap: 10 }}>
        <h2 style={{ margin: 0 }} dir="auto">{CATEGORY_ICON[e.category]} {e.title}</h2>
        <span>🗓️ {e.endDate ? t('agenda.range', { from: formatDate(e.date), to: formatDate(e.endDate) }) : formatDate(date)} · {e.endDate && date !== e.date ? t('agenda.allDay') : timeText(e, t('agenda.allDay'))}</span>
        {repeatText && <span>🔁 {repeatText}{e.until ? ` · ${t('agenda.until', { date: formatDate(e.until) })}` : ''}</span>}
        {e.place && <span dir="auto">📍 {e.place}</span>}
        <span>👥 {e.persons.map((p) => nm(p.name)).join(', ')}</span>
        {e.note && <p style={{ margin: 0, whiteSpace: 'pre-wrap' }} dir="auto">📝 {e.note}</p>}
        <span className="dim small">
          {[e.remindEve && t('agenda.remind.eve'), e.remindHour && t('agenda.remind.hour')].filter(Boolean).join(' · ') || t('agenda.remind.none')}
          {e.countdown ? ` · ⏳ ${t('agenda.countdown')}` : ''}{e.parentsOnly ? ` · 🔒 ${t('agenda.parentsOnly')}` : ''}
        </span>
        <span className="dim small">{t('agenda.addedBy', { name: e.createdBy.name })}</span>
        <div className="row" style={{ justifyContent: 'flex-end', gap: 6, flexWrap: 'wrap' }}>
          {e.canEdit && e.repeat !== 'none' && <button className="btn ghost small" onClick={() => setConfirm('date')}>{t('agenda.skipDate')}</button>}
          {e.canEdit && <button className="btn ghost small" onClick={() => setConfirm('all')}>{t('agenda.delete')}</button>}
          {e.canEdit && <button className="btn ghost small" onClick={onEdit}>{t('agenda.edit')}</button>}
          <button className="btn gold small" onClick={onClose}>{t('common.close')}</button>
        </div>
      </div>
      {confirm === 'date' && <Confirm message={t('agenda.skipConfirm', { title: e.title, date: formatDate(date) })} onCancel={() => setConfirm(null)}
        onConfirm={() => void act(() => api.skipAgendaDate(e.id, date), t('agenda.skipped'))} />}
      {confirm === 'all' && <Confirm message={t(e.repeat === 'none' ? 'agenda.deleteConfirm' : 'agenda.deleteAllConfirm', { title: e.title })} onCancel={() => setConfirm(null)}
        onConfirm={() => void act(() => api.deleteAgendaEvent(e.id), t('agenda.deleted'))} />}
    </div>
  );
}

// ---------------------------------------------------------------- Ajouter / modifier
function EventForm({ event, date, page, onCancel, onSaved }: {
  event: AgendaEvent | null; date: string; page: AgendaPage; onCancel: () => void; onSaved: () => void;
}) {
  const { nm, t } = useI18n();
  const { user } = useSession();
  const errText = useErrorText();
  const weekdays = useWeekdays();
  const [f, setF] = useState(() => ({
    title: event?.title ?? '', category: event?.category ?? ('other' as AgendaCategory), place: event?.place ?? '', note: event?.note ?? '',
    date: event?.date ?? date, allDay: event ? !event.startTime : false, startTime: event?.startTime ?? '', endTime: event?.endTime ?? '',
    repeat: event?.repeat ?? ('none' as AgendaEvent['repeat']), weekdays: event?.weekdays ?? [isoWeekday(event?.date ?? date)], until: event?.until ?? '', endDate: event?.endDate ?? '',
    remindEve: event?.remindEve ?? true, remindHour: event?.remindHour ?? false, countdown: event?.countdown ?? false, parentsOnly: event?.parentsOnly ?? false,
    personIds: event?.persons.map((p) => p.id) ?? (user ? [user.id] : []),
  }));
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const toggle = (l: number[], v: number) => (l.includes(v) ? l.filter((x) => x !== v) : [...l, v]);

  async function save(e: FormEvent) {
    e.preventDefault();
    setError(null);
    if (!f.personIds.length) { setError(t('agenda.needPerson')); return; }
    if (!f.allDay && !f.startTime) { setError(t('agenda.needTime')); return; }
    const multi = f.repeat === 'none' && !!f.endDate;
    if (multi && f.endDate <= f.date) { setError(t('agenda.endDateAfter')); return; }
    const body: AgendaInput = {
      title: f.title.trim(), category: f.category, place: f.place.trim() || null, note: f.note.trim() || null, date: f.date,
      startTime: f.allDay ? null : f.startTime, endTime: f.allDay || multi || !f.endTime ? null : f.endTime, repeat: f.repeat,
      ...(f.repeat === 'weekly' ? { weekdays: [...f.weekdays].sort() } : {}), until: f.repeat === 'none' || !f.until ? null : f.until,
      endDate: multi ? f.endDate : null,
      remindEve: f.remindEve, remindHour: f.allDay ? false : f.remindHour, countdown: f.countdown, parentsOnly: user?.role === 'parent' ? f.parentsOnly : false,
      personIds: f.personIds,
    };
    setBusy(true);
    try {
      if (event) await api.updateAgendaEvent(event.id, body); else await api.createAgendaEvent(body);
      onSaved();
    } catch (err) { setError(errText(err)); } finally { setBusy(false); }
  }

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true">
      <form className="card stack agenda-form" style={{ gap: 12 }} onSubmit={save}>
        <h2 style={{ margin: 0 }}>{event ? t('agenda.editTitle') : t('agenda.addTitle')}</h2>
        <label className="field"><span>{t('agenda.f.title')}</span>
          <input className="input" dir="auto" required maxLength={80} value={f.title} placeholder={t('agenda.f.titlePh')} onChange={(e) => setF({ ...f, title: e.target.value })} /></label>
        <div className="field"><span className="dim">{t('agenda.f.category')}</span>
          <div className="row" style={{ gap: 6 }}>
            {CATEGORIES.map((c) => (
              <button key={c} type="button" className={`day ${f.category === c ? 'on' : ''}`} aria-pressed={f.category === c} onClick={() => setF({ ...f, category: c })}>
                {CATEGORY_ICON[c]} {t(`agenda.cat.${c}`)}</button>
            ))}
          </div>
        </div>
        <div className="field"><span className="dim">{t('agenda.f.persons')}</span>
          <div className="row" style={{ gap: 6 }}>
            {page.members.map((m) => (
              <button key={m.id} type="button" className={`pick-child ${f.personIds.includes(m.id) ? 'selected' : ''}`} style={{ paddingInlineStart: 12 }}
                aria-pressed={f.personIds.includes(m.id)} onClick={() => setF({ ...f, personIds: toggle(f.personIds, m.id) })}>{nm(m.name)}</button>
            ))}
          </div>
        </div>
        <div className="grid3">
          <label className="field"><span>{f.repeat !== 'none' ? t('agenda.f.startDate') : f.endDate ? t('agenda.f.firstDay') : t('agenda.f.date')}</span>
            <input className="input" type="date" required value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} /></label>
          {!f.allDay && <label className="field"><span>{t('agenda.f.start')}</span>
            <input className="input" type="time" required value={f.startTime} onChange={(e) => setF({ ...f, startTime: e.target.value })} /></label>}
          {!f.allDay && !(f.repeat === 'none' && f.endDate) && <label className="field"><span>{t('agenda.f.end')}</span>
            <input className="input" type="time" min={f.startTime || undefined} value={f.endTime} onChange={(e) => setF({ ...f, endTime: e.target.value })} /></label>}
        </div>
        <label className="check"><input type="checkbox" checked={f.allDay} onChange={(e) => setF({ ...f, allDay: e.target.checked })} /><b>{t('agenda.f.allDay')}</b></label>
        <div className="field"><span className="dim">{t('agenda.f.repeat')}</span>
          <div className="segmented">
            {(['none', 'weekly', 'monthly'] as const).map((r) => (
              <button key={r} type="button" className={f.repeat === r ? 'on' : ''} onClick={() => setF({ ...f, repeat: r })}>{t(`agenda.repeat.${r}`)}</button>
            ))}
          </div>
          {f.repeat === 'weekly' && (
            <div className="row" style={{ marginTop: 8 }}>
              {weekdays.map(({ d, label }) => (
                <button key={d} type="button" className={`day ${f.weekdays.includes(d) ? 'on' : ''}`} aria-pressed={f.weekdays.includes(d)}
                  onClick={() => setF({ ...f, weekdays: toggle(f.weekdays, d) })}>{label}</button>
              ))}
            </div>
          )}
          {f.repeat === 'none' && (
            <label className="field" style={{ marginTop: 8 }}><span>{t('agenda.f.endDate')}</span>
              <input className="input" type="date" min={addDays(f.date, 1)} value={f.endDate} onChange={(e) => setF({ ...f, endDate: e.target.value })} /></label>
          )}
          {f.repeat !== 'none' && (
            <label className="field" style={{ marginTop: 8 }}><span>{t('agenda.f.until')}</span>
              <input className="input" type="date" min={f.date} value={f.until} onChange={(e) => setF({ ...f, until: e.target.value })} /></label>
          )}
        </div>
        <div className="grid2">
          <label className="field"><span>{t('agenda.f.place')}</span>
            <input className="input" dir="auto" maxLength={80} value={f.place} placeholder={t('agenda.f.placePh')} onChange={(e) => setF({ ...f, place: e.target.value })} /></label>
          <label className="field"><span>{t('agenda.f.note')}</span>
            <input className="input" dir="auto" maxLength={300} value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} /></label>
        </div>
        <div className="field"><span className="dim">{t('agenda.f.remind')}</span>
          <label className="check"><input type="checkbox" checked={f.remindEve} onChange={(e) => setF({ ...f, remindEve: e.target.checked })} />{t('agenda.remind.eve')}</label>
          <label className="check" style={{ opacity: f.allDay ? 0.5 : 1 }}>
            <input type="checkbox" disabled={f.allDay} checked={f.remindHour && !f.allDay} onChange={(e) => setF({ ...f, remindHour: e.target.checked })} />{t('agenda.remind.hour')}</label>
        </div>
        <label className="check"><input type="checkbox" checked={f.countdown} onChange={(e) => setF({ ...f, countdown: e.target.checked })} />
          <span className="stack" style={{ gap: 2 }}><b>⏳ {t('agenda.countdown')}</b><span className="dim small">{t('agenda.countdownHelp')}</span></span></label>
        {user?.role === 'parent' && (
          <label className="check"><input type="checkbox" checked={f.parentsOnly} onChange={(e) => setF({ ...f, parentsOnly: e.target.checked })} />
            <span className="stack" style={{ gap: 2 }}><b>🔒 {t('agenda.parentsOnly')}</b><span className="dim small">{t('agenda.parentsOnlyHelp')}</span></span></label>
        )}
        <Alert kind="error">{error}</Alert>
        <div className="row" style={{ justifyContent: 'flex-end' }}>
          <button type="button" className="btn ghost" onClick={onCancel}>{t('common.cancel')}</button>
          <button className="btn gold" disabled={busy}>{event ? t('common.save') : t('agenda.addBtn')}</button>
        </div>
      </form>
    </div>
  );
}
