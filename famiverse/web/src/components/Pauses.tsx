import { useCallback, useEffect, useState } from 'react';
import { api, type Pause, type PauseKind, type Profile, type Task } from '../api';

export const PAUSE_KINDS: { kind: PauseKind; icon: string }[] = [
  { kind: 'vacation', icon: '🌴' }, { kind: 'illness', icon: '🤒' }, { kind: 'travel', icon: '✈️' }, { kind: 'other', icon: '⏸️' },
];
const kindIcon = (k: PauseKind) => PAUSE_KINDS.find((x) => x.kind === k)?.icon ?? '⏸️';
import { useI18n } from '../i18n';
import { Alert, Avatar, Confirm, useErrorText } from './ui';

/** « du 10 au 15 décembre », ou une seule date si la pause dure un jour. */
export function usePauseText() {
  const { t, formatDate } = useI18n();
  return (p: { from: string; to: string }) => (p.from === p.to ? formatDate(p.from) : t('pause.range', { from: formatDate(p.from), to: formatDate(p.to) }));
}

/** Parent : créer une période de pause, voir celles en cours ou à venir, les arrêter. */
export function PauseManager({ kids, today, pauses, onChanged }: { kids: Profile[]; today: string; pauses: Pause[]; onChanged: () => void }) {
  const { nm, t, tr } = useI18n();
  const errText = useErrorText();
  const period = usePauseText();
  const [open, setOpen] = useState(false);
  const [chosen, setChosen] = useState<number[]>([]);
  const [from, setFrom] = useState(today);
  const [to, setTo] = useState(today);
  const [reason, setReason] = useState('');
  const [kind, setKind] = useState<PauseKind>('vacation');
  const [confirm, setConfirm] = useState(false);
  const [ending, setEnding] = useState<Pause | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  // Pause partielle : missions et habitudes gardées (les autres sont en pause).
  const [partial, setPartial] = useState(false);
  const [tasks, setTasks] = useState<Task[] | null>(null);
  const [keep, setKeep] = useState<number[]>([]);
  useEffect(() => {
    if (!partial || tasks) return;
    Promise.all([api.tasks('habit'), api.tasks('mission')])
      .then(([h, m]) => setTasks([...h.tasks, ...m.tasks].filter((x) => x.status !== 'archived')))
      .catch((e) => { setPartial(false); setError(errText(e)); });
    // errText change à chaque affichage : on ne recharge que si « partielle » est choisie et la liste pas encore là.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [partial, tasks]);
  const theirTasks = (tasks ?? []).filter((x) => x.childIds.some((c) => chosen.includes(c)))
    .sort((a, b) => a.kind.localeCompare(b.kind) || tr(a.title).localeCompare(tr(b.title)));
  const kept = keep.filter((id) => theirTasks.some((x) => x.id === id));
  const active = pauses.filter((p) => p.to >= today);
  const allKids = kids.length > 0 && chosen.length === kids.length;
  const names = (ids: number[]) => kids.filter((k) => ids.includes(k.id)).map((k) => nm(k.firstName)).join(', ');

  async function run(fn: () => Promise<unknown>, after?: () => void) {
    setBusy(true); setError('');
    try { await fn(); after?.(); onChanged(); } catch (e) { setError(errText(e)); } finally { setBusy(false); }
  }

  return (
    <section className="card stack">
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <h3 style={{ margin: 0 }}>⏸️ {t('pause.title')}</h3>
        {!open && <button type="button" className="btn ghost small" onClick={() => setOpen(true)}>{t('pause.add')}</button>}
      </div>
      <Alert kind="error">{error}</Alert>
      {active.map((p) => (
        <div key={p.id} className="occ-row">
          <span className="stack" style={{ gap: 2, flex: 1 }}>
            <b>{kindIcon(p.kind)} {p.children.map((c) => nm(c.name)).join(', ')}</b>
            <span className="dim small">{t(`pause.kind.${p.kind}`)} · {period(p)}{p.reason ? ` · ${p.reason}` : ''} · {t(p.from <= today ? 'pause.current' : 'pause.upcoming')}</span>
            {p.partial && <span className="dim small">✂️ {t('pause.keeps', { list: p.keep.map((k) => tr(k.title)).join(', ') })}</span>}
          </span>
          <button type="button" className="btn ghost small" disabled={busy} onClick={() => setEnding(p)}>{t(p.from <= today ? 'pause.end' : 'pause.remove')}</button>
        </div>
      ))}
      {open && (
        <form className="stack" onSubmit={(e) => { e.preventDefault(); setConfirm(true); }}>
          <p className="dim small" style={{ margin: 0 }}>{t('pause.help')}</p>
          <div className="row" style={{ gap: 6 }}>
            <button type="button" className={`pick-child ${allKids ? 'selected' : ''}`} aria-pressed={allKids}
              onClick={() => setChosen(allKids ? [] : kids.map((k) => k.id))}>{t('planning.all')}</button>
            {kids.map((k) => (
              <button key={k.id} type="button" className={`pick-child ${chosen.includes(k.id) ? 'selected' : ''}`} aria-pressed={chosen.includes(k.id)}
                onClick={() => setChosen((c) => (c.includes(k.id) ? c.filter((x) => x !== k.id) : [...c, k.id]))}>
                <Avatar profile={k} size={26} /> {nm(k.firstName)}
              </button>
            ))}
          </div>
          <div className="row" role="radiogroup" aria-label={t('pause.kindLabel')} style={{ gap: 6 }}>
            {PAUSE_KINDS.map((k) => (
              <button key={k.kind} type="button" role="radio" aria-checked={kind === k.kind} className={`pick-child ${kind === k.kind ? 'selected' : ''}`}
                onClick={() => setKind(k.kind)}>{k.icon} {t(`pause.kind.${k.kind}`)}</button>
            ))}
          </div>
          <div className="row">
            <label className="field"><span>{t('pause.from')}</span>
              <input className="input" type="date" required value={from} onChange={(e) => { setFrom(e.target.value); if (to < e.target.value) setTo(e.target.value); }} /></label>
            <label className="field"><span>{t('pause.to')}</span>
              <input className="input" type="date" required min={from} value={to} onChange={(e) => setTo(e.target.value)} /></label>
          </div>
          <label className="field"><span>{t('pause.reason')}</span>
            <input className="input" maxLength={120} value={reason} onChange={(e) => setReason(e.target.value)} /></label>
          <div className="row" role="radiogroup" aria-label={t('pause.scope')} style={{ gap: 6 }}>
            <button type="button" role="radio" aria-checked={!partial} className={`pick-child ${!partial ? 'selected' : ''}`} onClick={() => setPartial(false)}>⏸️ {t('pause.scopeAll')}</button>
            <button type="button" role="radio" aria-checked={partial} className={`pick-child ${partial ? 'selected' : ''}`} onClick={() => setPartial(true)}>✂️ {t('pause.scopePartial')}</button>
          </div>
          {partial && (
            <div className="stack" style={{ gap: 6 }}>
              <p className="dim small" style={{ margin: 0 }}>{t('pause.partialHelp')}</p>
              {!chosen.length ? <p className="dim small" style={{ margin: 0 }}>{t('pause.pickKidsFirst')}</p>
                : !tasks ? <p className="dim small" style={{ margin: 0 }}>…</p>
                : theirTasks.map((x) => (
                  <label key={x.id} className="check">
                    <input type="checkbox" checked={keep.includes(x.id)}
                      onChange={(e) => setKeep((k) => (e.target.checked ? [...k, x.id] : k.filter((id) => id !== x.id)))} />
                    <span>{x.picto ?? x.pictoSuggested} {tr(x.title)} <span className="dim small">· {t(x.kind === 'habit' ? 'pause.habit' : 'pause.mission')}
                      {chosen.length > 1 ? ` · ${kids.filter((k) => x.childIds.includes(k.id) && chosen.includes(k.id)).map((k) => nm(k.firstName)).join(', ')}` : ''}</span></span>
                  </label>
                ))}
              {chosen.length > 0 && tasks && <b className="small">{t('pause.keptCount', { n: kept.length })}</b>}
            </div>
          )}
          <div className="row" style={{ justifyContent: 'flex-end' }}>
            <button type="button" className="btn ghost" onClick={() => setOpen(false)}>{t('common.cancel')}</button>
            <button className="btn gold" disabled={busy || !chosen.length || !from || !to || to < from || (partial && !kept.length)}>{t('pause.save')}</button>
          </div>
        </form>
      )}
      {confirm && (
        <Confirm message={`${t(partial ? 'pause.confirmPartial' : 'pause.confirm', { children: names(chosen), period: period({ from, to }), n: kept.length })}${from < today ? ` ${t('pause.confirmPast')}` : ''}`}
          onCancel={() => setConfirm(false)}
          onConfirm={() => {
            setConfirm(false);
            void run(() => api.createPause({ childIds: chosen, from, to, reason: reason.trim() || undefined, kind, keepTaskIds: partial ? kept : [] }),
              () => { setOpen(false); setChosen([]); setReason(''); setKind('vacation'); setPartial(false); setKeep([]); });
          }} />
      )}
      {ending && (
        <Confirm message={t(ending.from <= today ? 'pause.endConfirm' : 'pause.removeConfirm', { children: ending.children.map((c) => nm(c.name)).join(', ') })}
          onCancel={() => setEnding(null)}
          onConfirm={() => { const p = ending; setEnding(null); void run(() => api.endPause(p.id)); }} />
      )}
    </section>
  );
}

/** Pauses de la famille (parent) ou de l'enfant connecté. */
export function usePauses() {
  const [data, setData] = useState<{ today: string; pauses: Pause[] }>({ today: '', pauses: [] });
  const reload = useCallback(() => { api.pauses().then(setData).catch(() => undefined); }, []);
  useEffect(reload, [reload]);
  /** Pause en cours aujourd'hui pour un enfant (celle qui finit le plus tard). */
  const currentFor = (childId: number) => data.pauses
    .filter((p) => p.from <= data.today && p.to >= data.today && p.children.some((c) => c.id === childId))
    .sort((a, b) => b.to.localeCompare(a.to))[0];
  return { ...data, reload, currentFor };
}
