import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { api, type Category, type DayMoment, type ExceptionKind, type Profile, type Recurrence, type Task, type TaskException, type Template } from '../api';
import { Alert, Avatar, Confirm, useErrorText } from '../components/ui';
import { useI18n } from '../i18n';

type Kind = 'mission' | 'habit';
export const MOMENTS: DayMoment[] = ['morning', 'after_school', 'evening', 'bedtime'];
const basePath = (kind: Kind) => (kind === 'habit' ? '/habitudes' : '/missions');

/** Onglets Missions / Habitudes en haut des deux listes. */
function KindTabs({ kind }: { kind: Kind }) {
  const { t } = useI18n();
  return (
    <div className="segmented" role="tablist">
      <Link role="tab" aria-selected={kind === 'mission'} className={kind === 'mission' ? 'on' : ''} to="/missions">{t('missions.title')}</Link>
      <Link role="tab" aria-selected={kind === 'habit'} className={kind === 'habit' ? 'on' : ''} to="/habitudes">{t('habits.title')}</Link>
    </div>
  );
}

/** Noms courts des jours (1 = lundi … 7 = dimanche) dans la langue affichée. */
export function useWeekdays() {
  const { locale } = useI18n();
  return useMemo(() => {
    const fmt = new Intl.DateTimeFormat(locale === 'ar' ? 'ar-MA' : 'fr-FR', { weekday: 'short' });
    // 1er janvier 2024 = lundi
    return [1, 2, 3, 4, 5, 6, 7].map((d) => ({ d, label: fmt.format(new Date(Date.UTC(2024, 0, d, 12))) }));
  }, [locale]);
}

export function useRecurrenceText() {
  const { t, formatDate } = useI18n();
  const days = useWeekdays();
  return (task: Pick<Task, 'recurrence' | 'startDate'>) => {
    const r = task.recurrence;
    if (r.type === 'once') return t('missions.on', { date: formatDate(task.startDate) });
    if (r.type === 'daily') return t('rec.daily');
    return r.days.map((d) => days[d - 1].label).join(' · ');
  };
}

export function MissionsList({ kind = 'mission' }: { kind?: Kind }) {
  const { t, tr, formatDate } = useI18n();
  const navigate = useNavigate();
  const errText = useErrorText();
  const recText = useRecurrenceText();
  const [tasks, setTasks] = useState<Task[] | null>(null);
  const [children, setChildren] = useState<Profile[]>([]);
  const [error, setError] = useState('');

  useEffect(() => {
    setTasks(null);
    Promise.all([api.tasks(kind), api.children()])
      .then(([a, b]) => { setTasks(a.tasks); setChildren(b.children); })
      .catch((e) => setError(errText(e)));
  }, [kind]); // eslint-disable-line react-hooks/exhaustive-deps
  const base = basePath(kind);

  const byId = new Map(children.map((c) => [c.id, c]));
  return (
    <div className="stack" style={{ gap: 20 }}>
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <h1>{kind === 'habit' ? t('habits.title') : t('missions.title')}</h1>
        <Link className="btn gold" to={`${base}/nouvelle`}>{kind === 'habit' ? t('habits.new') : t('missions.new')}</Link>
      </div>
      <KindTabs kind={kind} />
      {kind === 'habit' && <p className="dim small">{t('habits.help')}</p>}
      <Alert kind="error">{error}</Alert>
      {tasks?.length === 0 && <div className="card"><p className="dim">{kind === 'habit' ? t('habits.none') : t('missions.none')}</p></div>}
      <div className="grid">
        {tasks?.map((task) => (
          <button key={task.id} className="card clickable stack" onClick={() => navigate(`${base}/${task.id}`)} style={{ opacity: task.status === 'active' ? 1 : 0.6 }}>
            <div className="row" style={{ justifyContent: 'space-between' }}>
              <b>{task.picto ?? task.pictoSuggested} {tr(task.title)}</b>
              {task.status !== 'active' && <span className="chip">{task.status === 'suspended' && task.suspendedUntil
                ? t('missions.suspendedUntil', { date: formatDate(task.suspendedUntil) }) : t(`missions.status.${task.status}`)}</span>}
            </div>
            <span className="dim small">
              {recText(task)}{task.dayMoment ? ` · ${t(`moment.${task.dayMoment as DayMoment}`)}` : ''}{task.dueTime ? ` · ${task.dueTime}` : ''}
              {task.weeklyTarget ? ` · ${t('habits.perWeek', { n: task.weeklyTarget })}` : ''}
              {task.autoValidate ? ` · ⚡ ${t('habits.autoBadge')}` : ''}
              {task.optional ? ` · ⭐ ${t('opt.chip')}` : ''}
              {!task.countsMissed && !task.optional && !task.weeklyTarget ? <> · <span className="chip nc-chip">{t('miss.notCounted')}</span></> : null}
            </span>
            <div className="row" style={{ justifyContent: 'space-between' }}>
              <span><span className="coin">🪙 {task.coins}</span> · <span className="xp">⚡ {task.xp}</span></span>
              <span className="row" style={{ gap: 4 }}>
                {task.childIds.map((id) => byId.get(id) && <Avatar key={id} profile={byId.get(id)!} size={28} />)}
              </span>
            </div>
          </button>
        ))}
      </div>
    </div>
  );
}

interface FormState {
  templateId: number | null; titleFr: string; titleAr: string; descFr: string; descAr: string; categoryId: number | null;
  coins: number; xp: number; childIds: number[]; recType: Recurrence['type']; days: number[];
  startDate: string; endDate: string; dueTime: string; dayMoment: DayMoment | ''; weeklyTarget: string; autoValidate: boolean;
  optional: boolean; countsMissed: boolean; picto: string;
}

export function MissionForm({ kind = 'mission' }: { kind?: Kind }) {
  const { nm, t, tr, locale, formatDate } = useI18n();
  const { id } = useParams();
  const editing = id !== undefined;
  const navigate = useNavigate();
  const errText = useErrorText();
  const weekdays = useWeekdays();
  const [children, setChildren] = useState<Profile[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [templates, setTemplates] = useState<Template[]>([]);
  const [task, setTask] = useState<Task | null>(null);
  const [showLib, setShowLib] = useState(!editing);
  const [f, setF] = useState<FormState | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [confirmArchive, setConfirmArchive] = useState(false);
  const [until, setUntil] = useState('');
  const [today, setToday] = useState('');
  const base = basePath(kind);
  const isHabit = kind === 'habit';

  useEffect(() => {
    (async () => {
      try {
        const [c, cat, tpl, occ] = await Promise.all([api.children(), api.categories(), api.templates(), api.occurrences()]);
        setChildren(c.children); setCategories(cat.categories); setTemplates(tpl.templates); setToday(occ.today);
        if (editing) {
          const tk = (await api.task(Number(id))).task;
          setTask(tk);
          setF({
            templateId: tk.templateId, titleFr: tk.title.fr ?? '', titleAr: tk.title.ar ?? '', descFr: tk.description?.fr ?? '', descAr: tk.description?.ar ?? '',
            categoryId: tk.categoryId, coins: tk.coins, xp: tk.xp, childIds: tk.childIds.filter((cid) => c.children.some((k) => k.id === cid)), recType: tk.recurrence.type,
            days: tk.recurrence.type === 'weekly' ? tk.recurrence.days : [], startDate: tk.startDate, endDate: tk.endDate ?? '', dueTime: tk.dueTime ?? '',
            dayMoment: (tk.dayMoment as DayMoment | null) ?? '', weeklyTarget: tk.weeklyTarget ? String(tk.weeklyTarget) : '', autoValidate: tk.autoValidate,
            optional: tk.optional, countsMissed: tk.countsMissed, picto: tk.picto ?? '',
          });
        } else {
          setF({ templateId: null, titleFr: '', titleAr: '', descFr: '', descAr: '', categoryId: null,
            coins: isHabit ? 3 : 10, xp: isHabit ? 5 : 15, childIds: [], recType: isHabit ? 'daily' : 'once', days: [],
            startDate: occ.today, endDate: '', dueTime: '', dayMoment: '', weeklyTarget: '', autoValidate: false, optional: false, countsMissed: true, picto: '' });
        }
      } catch (e) { setError(errText(e)); }
    })();
  }, [id, kind]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!f) return error ? <Alert kind="error">{error}</Alert> : <p className="dim">{t('common.loading')}</p>;

  const pick = (tp: Template) => {
    setF({ ...f, templateId: tp.id, titleFr: tp.title.fr ?? '', titleAr: tp.title.ar ?? '', categoryId: tp.categoryId, coins: tp.coins, xp: tp.xp });
    setShowLib(false);
  };
  const ages = (tp: Template) => tp.suggestedMinAge == null ? t('missions.allAges')
    : tp.suggestedMaxAge == null ? t('missions.agesFrom', { min: tp.suggestedMinAge }) : t('missions.ages', { min: tp.suggestedMinAge, max: tp.suggestedMaxAge });
  const toggle = (list: number[], v: number) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError('');
    if (!f) return;
    if (!f.titleFr.trim() && !f.titleAr.trim()) return setError(t('missions.titleRequired'));
    if (!f.childIds.length) return setError(t('missions.childrenRequired'));
    const recurrence: Recurrence = f.recType === 'weekly' ? { type: 'weekly', days: f.days.length ? f.days : [1] } : { type: f.recType } as Recurrence;
    const title = { ...(f.titleFr.trim() ? { fr: f.titleFr.trim() } : {}), ...(f.titleAr.trim() ? { ar: f.titleAr.trim() } : {}) };
    const desc = { ...(f.descFr.trim() ? { fr: f.descFr.trim() } : {}), ...(f.descAr.trim() ? { ar: f.descAr.trim() } : {}) };
    const body = {
      title, description: Object.keys(desc).length ? desc : null, categoryId: f.categoryId, coins: f.coins, xp: f.xp,
      childIds: f.childIds, recurrence, startDate: f.startDate, endDate: f.recType === 'once' ? null : f.endDate || null, dueTime: f.dueTime || null,
      dayMoment: f.dayMoment || null, weeklyTarget: isHabit && f.weeklyTarget ? Number(f.weeklyTarget) : null,
      ...(isHabit ? { autoValidate: f.autoValidate } : {}),
      optional: f.optional, countsMissed: f.countsMissed, picto: f.picto || null,
    };
    setBusy(true);
    try {
      if (editing) await api.updateTask(Number(id), body);
      else await api.createTask({ ...body, templateId: f.templateId, kind });
      navigate(base);
    } catch (err) { setError(errText(err)); } finally { setBusy(false); }
  }

  async function setStatus(s: 'active' | 'suspended' | 'archived') {
    setError('');
    try {
      setTask((await api.setTaskStatus(Number(id), s, s === 'suspended' && until ? until : null)).task);
      setUntil('');
      if (s === 'archived') navigate(base);
    } catch (e) { setError(errText(e)); }
  }

  return (
    <div className="stack" style={{ gap: 20, maxWidth: 760 }}>
      <div className="row"><Link className="btn ghost small" to={base}>{t('common.back')}</Link>
        <h1 style={{ margin: 0 }}>{isHabit ? (editing ? t('habits.edit') : t('habits.new')) : (editing ? t('missions.edit') : t('missions.new'))}</h1></div>

      {!editing && (
        <section className="card stack">
          <button type="button" className="btn ghost small" style={{ alignSelf: 'flex-start' }} onClick={() => setShowLib(!showLib)}>📚 {t('missions.library')}</button>
          {showLib && (
            <>
              <p className="dim small">{t('missions.libraryHelp')}</p>
              <div className="lib-list">
                {templates.map((tp) => (
                  <button key={tp.id} type="button" className={`lib-item ${f.templateId === tp.id ? 'selected' : ''}`} onClick={() => pick(tp)}>
                    <b>{tr(tp.title)}</b>
                    <span className="small"><span className="coin">🪙 {tp.coins}</span> · <span className="xp">⚡ {tp.xp}</span> · <span className="dim">{ages(tp)}</span></span>
                  </button>
                ))}
              </div>
            </>
          )}
        </section>
      )}

      <form className="card stack" onSubmit={submit}>
        <div className="grid2">
          <label className="field"><span>{t('missions.titleFr')}</span>
            <input className="input" dir="ltr" maxLength={120} value={f.titleFr} onChange={(e) => setF({ ...f, titleFr: e.target.value })} /></label>
          <label className="field"><span>{t('missions.titleAr')}</span>
            <input className="input" dir="rtl" lang="ar" maxLength={120} value={f.titleAr} onChange={(e) => setF({ ...f, titleAr: e.target.value })} /></label>
        </div>
        <label className="field"><span>{t('missions.description')}</span>
          <textarea className="input" rows={2} maxLength={1000} dir={locale === 'ar' ? 'rtl' : 'ltr'}
            value={locale === 'ar' ? f.descAr : f.descFr} onChange={(e) => setF(locale === 'ar' ? { ...f, descAr: e.target.value } : { ...f, descFr: e.target.value })} /></label>
        <div className="grid3">
          <label className="field"><span>{t('missions.category')}</span>
            <select className="input" value={f.categoryId ?? ''} onChange={(e) => setF({ ...f, categoryId: e.target.value ? Number(e.target.value) : null })}>
              <option value="">{t('missions.noCategory')}</option>
              {categories.map((c) => <option key={c.id} value={c.id}>{tr(c.name)}</option>)}
            </select></label>
          <label className="field"><span>🪙 {t('missions.coins')}</span>
            <input className="input" type="number" min={0} max={10000} value={f.coins} onChange={(e) => setF({ ...f, coins: Math.max(0, Number(e.target.value)) })} /></label>
          <label className="field"><span>⚡ {t('missions.xp')}</span>
            <input className="input" type="number" min={0} max={10000} value={f.xp} onChange={(e) => setF({ ...f, xp: Math.max(0, Number(e.target.value)) })} /></label>
        </div>

        <div className="field"><span className="dim">{t('missions.children')}</span>
          <div className="row">
            {children.map((c) => (
              <button key={c.id} type="button" className={`pick-child ${f.childIds.includes(c.id) ? 'selected' : ''}`}
                aria-pressed={f.childIds.includes(c.id)} onClick={() => setF({ ...f, childIds: toggle(f.childIds, c.id) })}>
                <Avatar profile={c} size={32} /> {nm(c.firstName)}
              </button>
            ))}
          </div>
        </div>

        <div className="field"><span className="dim">{t('missions.recurrence')}</span>
          <div className="segmented">
            {(isHabit ? (['daily', 'weekly'] as const) : (['once', 'daily', 'weekly'] as const)).map((r) => (
              <button key={r} type="button" className={f.recType === r ? 'on' : ''} onClick={() => setF({ ...f, recType: r })}>{t(`rec.${r}`)}</button>
            ))}
          </div>
          {f.recType === 'weekly' && (
            <div className="row" style={{ marginTop: 8 }}>
              {weekdays.map(({ d, label }) => (
                <button key={d} type="button" className={`day ${f.days.includes(d) ? 'on' : ''}`} aria-pressed={f.days.includes(d)}
                  onClick={() => setF({ ...f, days: toggle(f.days, d).sort() })}>{label}</button>
              ))}
            </div>
          )}
        </div>

        <div className="grid3">
          <label className="field"><span>{f.recType === 'once' ? t('missions.date') : t('missions.startDate')}</span>
            <input className="input" type="date" required value={f.startDate} onChange={(e) => setF({ ...f, startDate: e.target.value })} /></label>
          {f.recType !== 'once' && (
            <label className="field"><span>{t('missions.endDate')}</span>
              <input className="input" type="date" min={f.startDate} value={f.endDate} onChange={(e) => setF({ ...f, endDate: e.target.value })} /></label>
          )}
          <label className="field"><span>{t('missions.dueTime')}</span>
            <input className="input" type="time" value={f.dueTime} onChange={(e) => setF({ ...f, dueTime: e.target.value })} /></label>
        </div>

        <div className="grid3">
          <label className="field"><span>{t('moment.label')}</span>
            <select className="input" value={f.dayMoment} onChange={(e) => setF({ ...f, dayMoment: e.target.value as DayMoment | '' })}>
              <option value="">{t('moment.any')}</option>
              {MOMENTS.map((m) => <option key={m} value={m}>{t(`moment.${m}`)}</option>)}
            </select></label>
          {isHabit && (
            <label className="field"><span>{t('habits.weeklyTarget')}</span>
              <input className="input" type="number" min={1} max={7} value={f.weeklyTarget} title={t('habits.weeklyTargetHelp')}
                onChange={(e) => setF({ ...f, weeklyTarget: e.target.value === '' ? '' : String(Math.min(7, Math.max(1, Number(e.target.value)))) })} /></label>
          )}
        </div>
        {isHabit && (
          <label className="check">
            <input type="checkbox" checked={f.autoValidate} onChange={(e) => setF({ ...f, autoValidate: e.target.checked })} />
            <span className="stack" style={{ gap: 2 }}>
              <b>{t('habits.autoValidate')}</b>
              <span className="dim small">{t('habits.autoValidateHelp')}</span>
            </span>
          </label>
        )}

        {/* « L'oubli compte » (décision de Papa, 17 déc. 2026) : coché par défaut, séparé de « Bonus ». */}
        <label className="check counts-check">
          <input type="checkbox" checked={f.countsMissed} onChange={(e) => setF({ ...f, countsMissed: e.target.checked })} />
          <span className="stack" style={{ gap: 2 }}>
            <b>⚠️ {t('miss.label')}</b>
            <span className="dim small">{t('miss.help')}</span>
          </span>
        </label>

        <label className="check">
          <input type="checkbox" checked={f.optional} onChange={(e) => setF({ ...f, optional: e.target.checked })} />
          <span className="stack" style={{ gap: 2 }}>
            <b>⭐ {t('opt.label')}</b>
            <span className="dim small">{t('opt.help')}</span>
          </span>
        </label>

        <div className="field"><span className="dim">{t('picto.label')}</span>
          <div className="row picto-row" style={{ gap: 4 }}>
            <button type="button" className={`picto-pick ${f.picto === '' ? 'selected' : ''}`} onClick={() => setF({ ...f, picto: '' })}
              title={t('picto.auto')}>{task && !f.picto ? task.pictoSuggested : '✨'} <span className="small">{t('picto.autoShort')}</span></button>
            {PICTOS.map((p) => (
              <button key={p} type="button" className={`picto-pick ${f.picto === p ? 'selected' : ''}`} aria-pressed={f.picto === p} onClick={() => setF({ ...f, picto: p })}>{p}</button>
            ))}
          </div>
          <span className="dim small">{t('picto.help')}</span>
        </div>

        <Alert kind="error">{error}</Alert>
        <div className="row">
          <button className="btn gold" disabled={busy}>{editing ? t('common.save') : isHabit ? t('habits.create') : t('missions.create')}</button>
          {task && <button type="button" className="btn danger" onClick={() => setConfirmArchive(true)}>{t('missions.archive')}</button>}
        </div>
      </form>

      {task && task.status !== 'archived' && <TaskPhoto task={task} onChange={setTask} />}

      {task && task.status !== 'archived' && (
        <section className="card stack">
          <h3 style={{ margin: 0 }}>⏸ {t('missions.pause')}</h3>
          {task.status === 'suspended' ? (
            <div className="row">
              <span className="chip">{task.suspendedUntil ? t('missions.suspendedUntil', { date: formatDate(task.suspendedUntil) }) : t('missions.status.suspended')}</span>
              <button type="button" className="btn" onClick={() => void setStatus('active')}>{t('missions.resume')}</button>
            </div>
          ) : (
            <div className="row" style={{ alignItems: 'flex-end' }}>
              <label className="field"><span>{t('missions.suspendUntil')}</span>
                <input className="input" type="date" min={today} value={until} onChange={(e) => setUntil(e.target.value)} /></label>
              <button type="button" className="btn ghost" onClick={() => void setStatus('suspended')}>{t('missions.suspend')}</button>
            </div>
          )}
        </section>
      )}

      {task && task.status !== 'archived' && task.recurrence.type !== 'once' && (
        <Exceptions task={task} today={today} kids={children.filter((c) => task.childIds.includes(c.id))} />
      )}
      {confirmArchive && <Confirm message={isHabit ? t('habits.confirmArchive') : t('missions.confirmArchive')} onCancel={() => setConfirmArchive(false)} onConfirm={() => { setConfirmArchive(false); void setStatus('archived'); }} />}
    </div>
  );
}

const PICTOS = ['🪥', '🛁', '🧼', '👕', '👟', '🛏️', '🧸', '🧹', '📝', '📖', '🎒', '🍽️', '🗑️', '🐾', '🪴', '🥣', '😴', '⚽', '🎵', '🎨', '🤝', '💛', '💧', '🕌', '⭐'];

/** Photo d'une mission (V1.2) : montrée en grand aux enfants de moins de 9 ans, à la place du pictogramme. */
function TaskPhoto({ task, onChange }: { task: Task; onChange: (t: Task) => void }) {
  const { t } = useI18n();
  const errText = useErrorText();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  async function run(fn: () => Promise<{ task: Task }>) {
    setError(''); setBusy(true);
    try { onChange((await fn()).task); } catch (e) { setError(errText(e)); } finally { setBusy(false); }
  }
  return (
    <section className="card stack">
      <h3 style={{ margin: 0 }}>📷 {t('picto.photoTitle')}</h3>
      <p className="dim small" style={{ margin: 0 }}>{t('picto.photoHelp')}</p>
      {task.photoUrl && <img src={task.photoUrl} alt="" className="task-photo" />}
      <div className="row">
        <label className={`btn ${busy ? 'disabled' : ''}`}>
          {task.photoUrl ? t('picto.photoChange') : t('picto.photoAdd')}
          <input type="file" accept="image/jpeg,image/png,image/webp" hidden disabled={busy}
            onChange={(e) => { const file = e.target.files?.[0]; e.target.value = ''; if (file) void run(() => api.uploadTaskPhoto(task.id, file)); }} />
        </label>
        {task.photoUrl && <button type="button" className="btn ghost" disabled={busy} onClick={() => void run(() => api.deleteTaskPhoto(task.id))}>{t('picto.photoRemove')}</button>}
      </div>
      <Alert kind="error">{error}</Alert>
    </section>
  );
}

/** Jours particuliers d'une tâche récurrente : jour sauté, jour de repos, report. */
function Exceptions({ task, today, kids }: { task: Task; today: string; kids: Profile[] }) {
  const { nm, t, formatDate } = useI18n();
  const errText = useErrorText();
  const [list, setList] = useState<TaskException[]>([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const empty = { date: today, kind: 'skip' as ExceptionKind, postponedTo: '', childId: '', reason: '' };
  const [n, setN] = useState(empty);
  const load = () => api.exceptions(task.id).then((r) => setList(r.exceptions)).catch((e) => setError(errText(e)));
  useEffect(() => { void load(); }, [task.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const nameOf = (id: number | null) => (id === null ? t('exc.allChildren') : nm(kids.find((k) => k.id === id)?.firstName) || '?');

  async function add(e: FormEvent) {
    e.preventDefault();
    setError(''); setBusy(true);
    try {
      await api.addException(task.id, {
        date: n.date, kind: n.kind, postponedTo: n.kind === 'postpone' ? n.postponedTo || null : null,
        childId: n.childId ? Number(n.childId) : null, reason: n.reason.trim() || null,
      });
      setN({ ...empty, date: n.date });
      await load();
    } catch (err) { setError(errText(err)); } finally { setBusy(false); }
  }
  async function remove(x: TaskException) {
    setError('');
    try { await api.deleteException(task.id, x.id); await load(); } catch (err) { setError(errText(err)); }
  }

  return (
    <section className="card stack">
      <h3 style={{ margin: 0 }}>📅 {t('exc.title')}</h3>
      <p className="dim small">{t('exc.help')}</p>
      {list.length === 0 ? <p className="dim">{t('exc.none')}</p> : (
        <div className="stack" style={{ gap: 8 }}>
          {list.map((x) => (
            <div key={x.id} className="occ-row">
              <div className="stack" style={{ gap: 2, flex: 1 }}>
                <b>{formatDate(x.date)} · {t(`exc.kind.${x.kind}`)}{x.postponedTo ? ` (${t('exc.postponedLabel', { date: formatDate(x.postponedTo) })})` : ''}</b>
                <span className="dim small">{nameOf(x.childId)}{x.reason ? ` · ${x.reason}` : ''}</span>
              </div>
              {x.date > today && <button type="button" className="btn ghost small" onClick={() => void remove(x)}>{t('exc.remove')}</button>}
            </div>
          ))}
        </div>
      )}
      <form className="stack" onSubmit={add}>
        <div className="grid3">
          <label className="field"><span>{t('exc.date')}</span>
            <input className="input" type="date" required min={today} value={n.date} onChange={(e) => setN({ ...n, date: e.target.value })} /></label>
          <label className="field"><span>{t('exc.type')}</span>
            <select className="input" value={n.kind} onChange={(e) => setN({ ...n, kind: e.target.value as ExceptionKind })}>
              {(['skip', 'rest', 'postpone'] as const).map((k) => <option key={k} value={k}>{t(`exc.kind.${k}`)}</option>)}
            </select></label>
          {n.kind === 'postpone' && (
            <label className="field"><span>{t('exc.postponedTo')}</span>
              <input className="input" type="date" required min={n.date} value={n.postponedTo} onChange={(e) => setN({ ...n, postponedTo: e.target.value })} /></label>
          )}
        </div>
        <div className="grid2">
          <label className="field"><span>{t('exc.child')}</span>
            <select className="input" value={n.childId} onChange={(e) => setN({ ...n, childId: e.target.value })}>
              <option value="">{t('exc.allChildren')}</option>
              {kids.map((k) => <option key={k.id} value={k.id}>{nm(k.firstName)}</option>)}
            </select></label>
          <label className="field"><span>{t('exc.reason')}</span>
            <input className="input" maxLength={300} value={n.reason} onChange={(e) => setN({ ...n, reason: e.target.value })} /></label>
        </div>
        <Alert kind="error">{error}</Alert>
        <div><button className="btn" disabled={busy}>{t('exc.add')}</button></div>
      </form>
    </section>
  );
}
