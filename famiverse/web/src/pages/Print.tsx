import { useEffect, useState, type FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router';
import { api, type OffPeriod, type PrintJob, type PrintSettings, type PrintStatus, type Profile } from '../api';
import { Alert, Avatar, Confirm, useErrorText } from '../components/ui';
import { useI18n } from '../i18n';
import type { MessageKey } from '../i18n/fr';
import { useSession } from '../session';
import { useWeekdays } from './Missions';

type Tab = 'print' | 'queue' | 'auto' | 'settings';
type Msg = { kind: 'ok' | 'error'; text: string } | null;

function useWhen() {
  const { locale } = useI18n();
  return (iso: string) => new Intl.DateTimeFormat(locale === 'ar' ? 'ar-MA-u-nu-latn' : 'fr-FR', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(iso));
}

/** Aperçu 80 mm : c'est l'image noir et blanc exacte qui part à l'imprimante. */
function TicketImage({ src, alt }: { src: string; alt: string }) {
  return <div className="ticket-preview"><img src={src} alt={alt} /></div>;
}

// ===================================================================== Centre d'impression (parents)
export function PrintCenter() {
  const { t } = useI18n();
  const errText = useErrorText();
  const [params] = useSearchParams();
  const [tab, setTab] = useState<Tab>('print');
  const [status, setStatus] = useState<PrintStatus | null>(null);
  const [kids, setKids] = useState<Profile[]>([]);
  const [error, setError] = useState('');
  const loadStatus = () => api.printStatus().then(setStatus).catch((e) => setError(errText(e)));
  useEffect(() => {
    void loadStatus();
    api.children().then((r) => setKids(r.children.filter((k) => k.status !== 'archived'))).catch((e) => setError(errText(e)));
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const state = status?.printer.state;
  return (
    <div className="stack" style={{ gap: 16 }}>
      <div className="row"><Link className="btn ghost small" to="/">{t('common.back')}</Link><h1 style={{ margin: 0 }}>🖨️ {t('print.title')}</h1></div>
      <Alert kind="error">{error}</Alert>
      {status && (
        <div className="card row" style={{ justifyContent: 'space-between' }}>
          <span>
            <span className={`chip ${state === 'ready' || state === 'simulated' ? 'ok' : 'warn'}`}>{t(`print.state.${state}` as MessageKey)}</span>
            {' '}<span className="dim small">{status.queued ? t('print.queuedCount', { n: status.queued }) : t('print.queueEmpty')}</span>
          </span>
          {state === 'absent' && <span className="small dim">{t('print.absentHelp')}</span>}
        </div>
      )}
      <div className="segmented">
        {(['print', 'queue', 'auto', 'settings'] as Tab[]).map((k) => (
          <button key={k} type="button" className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>{t(`print.tab.${k}` as MessageKey)}</button>
        ))}
      </div>
      {tab === 'print' && <PrintTicket kids={kids} initialChild={Number(params.get('child')) || undefined} onSent={() => { void loadStatus(); }} />}
      {tab === 'queue' && <PrintQueue onChanged={() => void loadStatus()} />}
      {tab === 'auto' && status && <AutoPrint status={status} onSaved={() => void loadStatus()} />}
      {tab === 'settings' && status && <PrinterSettings status={status} onSaved={() => void loadStatus()} />}
    </div>
  );
}

function PrintTicket({ kids, initialChild, onSent }: { kids: Profile[]; initialChild?: number; onSent: () => void }) {
  const { nm, t } = useI18n();
  const errText = useErrorText();
  const [childId, setChildId] = useState<number | undefined>(initialChild);
  const [kind, setKind] = useState<'mission_ticket' | 'progress_ticket'>('mission_ticket');
  const [note, setNote] = useState('');
  const [preview, setPreview] = useState<string | null>(null);
  const [msg, setMsg] = useState<Msg>(null);
  useEffect(() => { if (!childId && kids.length) setChildId(kids[0].id); }, [kids]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { setPreview(null); }, [childId, kind, note]);

  const showPreview = () => {
    if (!childId) return;
    const q = new URLSearchParams({ kind, childId: String(childId), ...(kind === 'mission_ticket' && note.trim() ? { note: note.trim() } : {}), t: String(Date.now()) });
    setPreview(`/api/print/preview?${q}`);
  };
  async function send() {
    if (!childId) return;
    setMsg(null);
    try {
      await api.requestPrint({ kind, childId, ...(kind === 'mission_ticket' && note.trim() ? { note: note.trim() } : {}) });
      setMsg({ kind: 'ok', text: t('print.sent') });
      onSent();
    } catch (e) { setMsg({ kind: 'error', text: errText(e) }); }
  }
  if (!kids.length) return <div className="card"><p className="dim">{t('parent.noChildren')}</p></div>;
  return (
    <div className="print-layout">
      <div className="card stack">
        <div className="row">
          {kids.map((k) => (
            <button key={k.id} type="button" className={`pick-child ${childId === k.id ? 'selected' : ''}`} aria-pressed={childId === k.id}
              onClick={() => setChildId(k.id)}><Avatar profile={k} size={28} /> {nm(k.firstName)}</button>
          ))}
        </div>
        <div className="segmented">
          <button type="button" className={kind === 'mission_ticket' ? 'on' : ''} onClick={() => setKind('mission_ticket')}>📋 {t('print.kind.mission_ticket')}</button>
          <button type="button" className={kind === 'progress_ticket' ? 'on' : ''} onClick={() => setKind('progress_ticket')}>⚡ {t('print.kind.progress_ticket')}</button>
        </div>
        {kind === 'mission_ticket' && (
          <label className="field"><span>{t('print.note')}</span>
            <input className="input" maxLength={300} value={note} placeholder={t('print.notePlaceholder')} onChange={(e) => setNote(e.target.value)} /></label>
        )}
        <Alert kind={msg?.kind ?? 'ok'}>{msg?.text}</Alert>
        <div className="row">
          <button type="button" className="btn ghost" onClick={showPreview}>👁️ {t('print.preview')}</button>
          <button type="button" className="btn gold" onClick={() => void send()}>🖨️ {t('print.print')}</button>
        </div>
      </div>
      {preview && <TicketImage src={preview} alt={t('print.preview')} />}
    </div>
  );
}

function PrintQueue({ onChanged }: { onChanged: () => void }) {
  const { nm, t, tr } = useI18n();
  const errText = useErrorText();
  const when = useWhen();
  const [jobs, setJobs] = useState<PrintJob[] | null>(null);
  const [more, setMore] = useState(false);
  const [open, setOpen] = useState<number | null>(null);
  const [msg, setMsg] = useState<Msg>(null);
  const load = async (before?: number) => {
    try {
      const r = await api.printJobs(before);
      setJobs((p) => (before && p ? [...p, ...r.jobs] : r.jobs)); setMore(r.more);
    } catch (e) { setMsg({ kind: 'error', text: errText(e) }); }
  };
  useEffect(() => {
    void load();
    const id = window.setInterval(() => void load(), 5000); // la file avance toute seule
    return () => window.clearInterval(id);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const act = async (fn: () => Promise<unknown>, ok: string) => {
    setMsg(null);
    try { await fn(); setMsg({ kind: 'ok', text: ok }); await load(); onChanged(); } catch (e) { setMsg({ kind: 'error', text: errText(e) }); }
  };
  const label = (j: PrintJob) => (j.payload.test ? t('print.kind.test')
    : `${t(`print.kind.${j.kind}` as MessageKey)}${j.payload.title ? ` · ${tr(j.payload.title as Record<string, string>)}` : ''}`);
  return (
    <section className="card stack">
      <Alert kind={msg?.kind ?? 'ok'}>{msg?.text}</Alert>
      {jobs?.length === 0 && <p className="dim">{t('print.noJobs')}</p>}
      {jobs?.map((j) => (
        <div key={j.id} className="stack" style={{ gap: 8 }}>
          <div className="occ-row">
            <div className="stack" style={{ gap: 2, flex: 1, minWidth: 200 }}>
              <b>{label(j)}{j.childName ? ` · ${nm(j.childName)}` : ''}</b>
              <span className="dim small">
                {when(j.createdAt)} · {t(`print.origin.${j.origin}` as MessageKey)}{j.requestedBy ? ` (${j.requestedBy})` : ''}
              </span>
              {j.status === 'failed' && j.error && <span className="small">⚠️ {t('print.failedWhy', { error: j.error })}</span>}
            </div>
            <span className={`chip ${j.status === 'done' ? 'ok' : j.status === 'failed' ? 'warn' : ''}`}>{t(`print.status.${j.status}` as MessageKey)}</span>
            <div className="row" style={{ gap: 6 }}>
              <button type="button" className="btn ghost small" onClick={() => setOpen(open === j.id ? null : j.id)}>👁️</button>
              {j.status === 'queued' && <button type="button" className="btn ghost small" onClick={() => void act(() => api.cancelPrint(j.id), t('print.cancelled'))}>{t('print.cancel')}</button>}
              {['done', 'failed', 'cancelled'].includes(j.status) && (
                <button type="button" className="btn ghost small" onClick={() => void act(() => api.reprint(j.id), t('print.sent'))}>↻ {t('print.reprint')}</button>
              )}
            </div>
          </div>
          {open === j.id && <TicketImage src={`/api/print/jobs/${j.id}/image`} alt={label(j)} />}
        </div>
      ))}
      {more && jobs && <button type="button" className="btn ghost" onClick={() => void load(jobs[jobs.length - 1].id)}>{t('act.more')}</button>}
    </section>
  );
}

function AutoPrint({ status, onSaved }: { status: PrintStatus; onSaved: () => void }) {
  const { t, formatDate } = useI18n();
  const errText = useErrorText();
  const weekdays = useWeekdays();
  const c = status.auto.config;
  const [f, setF] = useState({ enabled: status.auto.enabled, time: c.time, weekdays: c.weekdays, school: c.skip_school_holidays, pub: c.skip_public_holidays });
  const [msg, setMsg] = useState<Msg>(null);
  async function save(e: FormEvent) {
    e.preventDefault(); setMsg(null);
    try {
      await api.saveAutoPrint({ enabled: f.enabled, time: f.time, weekdays: f.weekdays, skipSchoolHolidays: f.school, skipPublicHolidays: f.pub });
      setMsg({ kind: 'ok', text: t('common.saved') }); onSaved();
    } catch (err) { setMsg({ kind: 'error', text: errText(err) }); }
  }
  return (
    <div className="stack" style={{ gap: 16 }}>
      <form className="card stack" onSubmit={save}>
        <h2 style={{ margin: 0 }}>⏰ {t('print.auto.title')}</h2>
        <p className="dim small" style={{ margin: 0 }}>{t('print.auto.help')}</p>
        <label className="row" style={{ gap: 8 }}><input type="checkbox" checked={f.enabled} onChange={(e) => setF({ ...f, enabled: e.target.checked })} /> {t('print.auto.enabled')}</label>
        <label className="field" style={{ maxWidth: 160 }}><span>{t('print.auto.time')}</span>
          <input className="input" type="time" value={f.time} onChange={(e) => setF({ ...f, time: e.target.value })} required /></label>
        <div className="field"><span>{t('print.auto.days')}</span>
          <div className="row" style={{ gap: 6 }}>
            {weekdays.map(({ d, label }) => (
              <button key={d} type="button" className={`pick-child ${f.weekdays.includes(d) ? 'selected' : ''}`} aria-pressed={f.weekdays.includes(d)}
                onClick={() => setF({ ...f, weekdays: f.weekdays.includes(d) ? f.weekdays.filter((x) => x !== d) : [...f.weekdays, d].sort() })}>
                {label}</button>
            ))}
          </div>
        </div>
        <label className="row" style={{ gap: 8 }}><input type="checkbox" checked={f.school} onChange={(e) => setF({ ...f, school: e.target.checked })} /> {t('print.auto.skipSchool')}</label>
        <label className="row" style={{ gap: 8 }}><input type="checkbox" checked={f.pub} onChange={(e) => setF({ ...f, pub: e.target.checked })} /> {t('print.auto.skipPublic')}</label>
        <p className="small" style={{ margin: 0 }}>
          {status.auto.enabled
            ? status.auto.todayOff ? t('print.auto.todayOff', { reason: t(`print.off.${status.auto.todayOff}` as MessageKey) }) : t('print.auto.todayOn', { time: c.time })
            : t('print.auto.isOff')}
          {status.auto.lastRunAt ? ` · ${t('print.auto.last', { date: formatDate(status.auto.lastRunAt.slice(0, 10)) })}` : ''}
        </p>
        <Alert kind={msg?.kind ?? 'ok'}>{msg?.text}</Alert>
        <div><button className="btn gold">{t('common.save')}</button></div>
      </form>
      <OffCalendar />
    </div>
  );
}

function OffCalendar() {
  const { t, tr, formatDate } = useI18n();
  const errText = useErrorText();
  const [list, setList] = useState<OffPeriod[]>([]);
  const [f, setF] = useState({ kind: 'school_holiday' as OffPeriod['kind'], label: '', startDate: '', endDate: '', source: '' });
  const [msg, setMsg] = useState<Msg>(null);
  const [del, setDel] = useState<OffPeriod | null>(null);
  const load = () => api.calendar().then((r) => setList(r.periods)).catch((e) => setMsg({ kind: 'error', text: errText(e) }));
  useEffect(() => { void load(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  async function add(e: FormEvent) {
    e.preventDefault(); setMsg(null);
    try {
      await api.addOffPeriod({ kind: f.kind, label: f.label.trim(), startDate: f.startDate, endDate: f.endDate || f.startDate, ...(f.source.trim() ? { source: f.source.trim() } : {}) });
      setF({ ...f, label: '', startDate: '', endDate: '', source: '' }); setMsg({ kind: 'ok', text: t('common.saved') }); await load();
    } catch (err) { setMsg({ kind: 'error', text: errText(err) }); }
  }
  return (
    <section className="card stack">
      <h2 style={{ margin: 0 }}>📅 {t('cal.title')}</h2>
      <p className="dim small" style={{ margin: 0 }}>{t('cal.help')}</p>
      {list.length === 0 && <p className="dim">{t('cal.none')}</p>}
      {list.map((p) => (
        <div key={p.id} className="occ-row">
          <div className="stack" style={{ gap: 2, flex: 1, minWidth: 200 }}>
            <b>{tr(p.label)}</b>
            <span className="dim small">{t(`cal.kind.${p.kind}` as MessageKey)} · {p.startDate === p.endDate ? formatDate(p.startDate) : t('cal.range', { from: formatDate(p.startDate), to: formatDate(p.endDate) })}
              {p.source ? ` · ${t('cal.sourceIs', { source: p.source })}` : ''}</span>
          </div>
          <button type="button" className="btn ghost small" onClick={() => setDel(p)}>{t('cal.delete')}</button>
        </div>
      ))}
      <form className="stack" onSubmit={add} style={{ borderTop: '1px solid var(--line)', paddingTop: 12 }}>
        <h3 style={{ margin: 0 }}>{t('cal.add')}</h3>
        <div className="row" style={{ alignItems: 'flex-end' }}>
          <label className="field" style={{ flex: '1 1 160px' }}><span>{t('cal.kind')}</span>
            <select className="input" value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value as OffPeriod['kind'] })}>
              {(['school_holiday', 'public_holiday', 'family_off'] as const).map((k) => <option key={k} value={k}>{t(`cal.kind.${k}` as MessageKey)}</option>)}
            </select></label>
          <label className="field" style={{ flex: '2 1 200px' }}><span>{t('cal.label')}</span>
            <input className="input" required maxLength={80} value={f.label} onChange={(e) => setF({ ...f, label: e.target.value })} /></label>
        </div>
        <div className="row" style={{ alignItems: 'flex-end' }}>
          <label className="field" style={{ flex: '1 1 140px' }}><span>{t('cal.start')}</span>
            <input className="input" type="date" required value={f.startDate} onChange={(e) => setF({ ...f, startDate: e.target.value })} /></label>
          <label className="field" style={{ flex: '1 1 140px' }}><span>{t('cal.end')}</span>
            <input className="input" type="date" min={f.startDate || undefined} value={f.endDate} onChange={(e) => setF({ ...f, endDate: e.target.value })} /></label>
        </div>
        <label className="field"><span>{t('cal.source')}</span>
          <input className="input" maxLength={200} value={f.source} placeholder={t('cal.sourcePlaceholder')} onChange={(e) => setF({ ...f, source: e.target.value })} /></label>
        <Alert kind={msg?.kind ?? 'ok'}>{msg?.text}</Alert>
        <div><button className="btn gold">{t('cal.addBtn')}</button></div>
      </form>
      {del && (
        <Confirm message={t('cal.confirmDelete', { label: tr(del.label) })} onCancel={() => setDel(null)}
          onConfirm={() => { const p = del; setDel(null); api.deleteOffPeriod(p.id).then(load).catch((e) => setMsg({ kind: 'error', text: errText(e) })); }} />
      )}
    </section>
  );
}

function PrinterSettings({ status, onSaved }: { status: PrintStatus; onSaved: () => void }) {
  const { t } = useI18n();
  const errText = useErrorText();
  const [s, setS] = useState<PrintSettings>(status.settings);
  const [msg, setMsg] = useState<Msg>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const num = (v: string, min: number, max: number) => Math.max(min, Math.min(max, Math.round(Number(v) || 0)));
  async function save(e: FormEvent) {
    e.preventDefault(); setMsg(null);
    try {
      await api.savePrintSettings(s); setMsg({ kind: 'ok', text: t('common.saved') }); onSaved();
      setPreview(`/api/print/preview?kind=test&t=${Date.now()}`);
    } catch (err) { setMsg({ kind: 'error', text: errText(err) }); }
  }
  async function test() {
    setMsg(null);
    try { await api.printTest(); setMsg({ kind: 'ok', text: t('print.sent') }); onSaved(); } catch (err) { setMsg({ kind: 'error', text: errText(err) }); }
  }
  return (
    <div className="print-layout">
      <form className="card stack" onSubmit={save}>
        <h2 style={{ margin: 0 }}>⚙️ {t('print.settings.title')}</h2>
        <div className="row" style={{ alignItems: 'flex-end' }}>
          <label className="field" style={{ flex: '1 1 140px' }}><span>{t('print.settings.marginSide')}</span>
            <input className="input" type="number" min={0} max={10} value={s.marginSideMm} onChange={(e) => setS({ ...s, marginSideMm: num(e.target.value, 0, 10) })} /></label>
          <label className="field" style={{ flex: '1 1 140px' }}><span>{t('print.settings.marginBottom')}</span>
            <input className="input" type="number" min={0} max={30} value={s.marginBottomMm} onChange={(e) => setS({ ...s, marginBottomMm: num(e.target.value, 0, 30) })} /></label>
        </div>
        <div className="row" style={{ alignItems: 'flex-end' }}>
          <label className="field" style={{ flex: '1 1 140px' }}><span>{t('print.settings.density')}</span>
            <select className="input" value={s.density} onChange={(e) => setS({ ...s, density: e.target.value as PrintSettings['density'] })}>
              {(['light', 'normal', 'dark'] as const).map((d) => <option key={d} value={d}>{t(`print.density.${d}` as MessageKey)}</option>)}
            </select></label>
          <label className="field" style={{ flex: '1 1 140px' }}><span>{t('print.settings.feed')}</span>
            <input className="input" type="number" min={0} max={15} value={s.feedLines} onChange={(e) => setS({ ...s, feedLines: num(e.target.value, 0, 15) })} /></label>
        </div>
        <label className="row" style={{ gap: 8 }}><input type="checkbox" checked={s.autoCut} onChange={(e) => setS({ ...s, autoCut: e.target.checked })} /> {t('print.settings.cut')}</label>
        <p className="dim small" style={{ margin: 0 }}>{t('print.settings.help')}</p>
        <Alert kind={msg?.kind ?? 'ok'}>{msg?.text}</Alert>
        <div className="row">
          <button className="btn gold">{t('common.save')}</button>
          <button type="button" className="btn ghost" onClick={() => setPreview(`/api/print/preview?kind=test&t=${Date.now()}`)}>👁️ {t('print.preview')}</button>
          <button type="button" className="btn ghost" onClick={() => void test()}>🧪 {t('print.testPrint')}</button>
        </div>
      </form>
      {preview && <TicketImage src={preview} alt={t('print.kind.test')} />}
    </div>
  );
}

// ===================================================================== Enfant
/** Boutons « Imprimer mes missions / ma progression » sur l'accueil de l'enfant (si le parent l'autorise). */
export function ChildPrintButtons() {
  const { t } = useI18n();
  const errText = useErrorText();
  const { user } = useSession();
  const [msg, setMsg] = useState<Msg>(null);
  const [busy, setBusy] = useState(false);
  if (!user || user.permissions?.['print.request'] === false) return null;
  async function go(kind: 'mission_ticket' | 'progress_ticket') {
    setMsg(null); setBusy(true);
    try { await api.requestPrint({ kind }); setMsg({ kind: 'ok', text: t('print.childSent') }); } catch (e) { setMsg({ kind: 'error', text: errText(e) }); }
    setBusy(false);
  }
  return (
    <div className="stack" style={{ gap: 8 }}>
      <div className="row">
        <button type="button" className="btn ghost" disabled={busy} onClick={() => void go('mission_ticket')}>🖨️ {t('print.childMissions')}</button>
        <button type="button" className="btn ghost" disabled={busy} onClick={() => void go('progress_ticket')}>🖨️ {t('print.childProgress')}</button>
      </div>
      <Alert kind={msg?.kind ?? 'ok'}>{msg?.text}</Alert>
    </div>
  );
}
