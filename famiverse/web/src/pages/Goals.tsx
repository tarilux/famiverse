import { useEffect, useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import { api, type Goal, type Profile } from '../api';
import { Alert, Avatar, Confirm, useErrorText } from '../components/ui';
import { useI18n } from '../i18n';
import { useSession } from '../session';

type Msg = { kind: 'ok' | 'error'; text: string } | null;

function GoalProgress({ g }: { g: Goal }) {
  const { t } = useI18n();
  const pct = Math.min(100, Math.floor((g.collected / g.targetCoins) * 100));
  return (
    <div className="stack" style={{ gap: 4 }}>
      <div className="progress" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}><div style={{ width: `${pct}%` }} /></div>
      <span className="small coin">{t('goal.progress', { n: g.collected, target: g.targetCoins })}</span>
    </div>
  );
}

function GoalInfo({ g }: { g: Goal }) {
  const { nm, t, formatDate } = useI18n();
  return (
    <span className="dim small">
      {/* Caractères d'isolement : chaque nom garde son montant, aussi en arabe (droite à gauche). */}
      {g.children.map((c) => `⁨${nm(c.name)}${c.coins === undefined ? '' : ` : ${c.coins} 🪙`}⁩`).join(' · ')}
      {g.deadline && g.status === 'open' ? ` · ${t('goal.until', { date: formatDate(g.deadline) })}` : ''}
    </span>
  );
}

function Finished({ goals }: { goals: Goal[] }) {
  const { t, tr, formatDate } = useI18n();
  if (!goals.length) return null;
  return (
    <section className="card stack">
      <h2 style={{ margin: 0 }}>{t('goal.finished')}</h2>
      {goals.map((g) => (
        <div key={g.id} className="occ-row">
          <div className="stack" style={{ gap: 2, flex: 1 }}>
            <b>{tr(g.title)}</b>
            <span className="dim small">{t('goal.progress', { n: g.collected, target: g.targetCoins })}{g.closedAt ? ` · ${formatDate(g.closedAt)}` : ''}</span>
          </div>
          <span className="chip">{t(`goal.status.${g.status}`)}</span>
        </div>
      ))}
    </section>
  );
}

// ===================================================================== Enfant : dans la boutique
export function ChildGoals({ onChanged }: { onChanged: () => void }) {
  const { t, tr } = useI18n();
  const errText = useErrorText();
  const [goals, setGoals] = useState<Goal[]>([]);
  const [available, setAvailable] = useState(0);
  const [amounts, setAmounts] = useState<Record<number, string>>({});
  const [giving, setGiving] = useState<{ goal: Goal; coins: number } | null>(null);
  const [msg, setMsg] = useState<Msg>(null);
  const load = () => api.goals().then((r) => { setGoals(r.goals); setAvailable(r.available ?? 0); }).catch((e) => setMsg({ kind: 'error', text: errText(e) }));
  useEffect(() => { void load(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  async function contribute(goal: Goal, coins: number) {
    setGiving(null); setMsg(null);
    try {
      const r = await api.contributeGoal(goal.id, coins);
      setAmounts((a) => ({ ...a, [goal.id]: '' }));
      setMsg({ kind: 'ok', text: t(r.goal.status === 'reached' ? 'goal.reachedNow' : 'goal.thanks', { coins }) });
      onChanged();
    } catch (e) { setMsg({ kind: 'error', text: errText(e) }); }
    await load();
  }

  if (!goals.length && !msg) return null;
  return (
    <section className="stack">
      <h2 style={{ margin: 0 }}>🤝 {t('goal.title')}</h2>
      {msg && <Alert kind={msg.kind}>{msg.text}</Alert>}
      {goals.map((g) => {
        const max = Math.max(0, Math.min(available, g.targetCoins - g.collected));
        const n = Number(amounts[g.id] ?? '');
        return (
          <div key={g.id} className="card stack" style={g.status === 'reached' ? { borderColor: 'var(--gold)' } : undefined}>
            <b>{tr(g.title)}</b>
            <GoalProgress g={g} />
            <GoalInfo g={g} />
            {(g.mine ?? 0) > 0 && <span className="small">{t('goal.mine', { n: g.mine ?? 0 })}</span>}
            {g.status === 'reached' ? <b>🎉 {t('goal.waitGive')}</b>
              : max === 0 ? <span className="dim small">{t('goal.noCoins')}</span> : (
                <form className="row" style={{ gap: 6 }} onSubmit={(e) => { e.preventDefault(); if (n >= 1 && n <= max) setGiving({ goal: g, coins: n }); }}>
                  <input className="input" style={{ width: 110 }} inputMode="numeric" aria-label={t('goal.amount')} placeholder={t('goal.max', { n: max })} value={amounts[g.id] ?? ''}
                    onChange={(e) => setAmounts((a) => ({ ...a, [g.id]: e.target.value.replace(/\D/g, '').slice(0, 6) }))} />
                  <button className="btn gold" disabled={!(n >= 1 && n <= max)}>{t('goal.contribute')}</button>
                </form>
              )}
          </div>
        );
      })}
      {giving && (
        <Confirm message={t('goal.confirmContribute', { coins: giving.coins, title: tr(giving.goal.title) })} onCancel={() => setGiving(null)}
          onConfirm={() => void contribute(giving.goal, giving.coins)} />
      )}
    </section>
  );
}

// ===================================================================== Accueil (parent et enfant) : rappel court
export function GoalStrip() {
  const { t, tr } = useI18n();
  const { user } = useSession();
  const [goals, setGoals] = useState<Goal[]>([]);
  useEffect(() => { api.goals().then((r) => setGoals(r.goals)).catch(() => undefined); }, []);
  return (
    <>
      {goals.map((g) => (
        <Link key={g.id} className="card clickable stack" to={user?.role === 'parent' ? '/boutique?vue=objectifs' : '/boutique'}
          style={{ textDecoration: 'none', color: 'inherit', gap: 6, ...(g.status === 'reached' ? { borderColor: 'var(--gold)' } : {}) }}>
          <b>🤝 {tr(g.title)}{g.status === 'reached' ? ` — ${t(user?.role === 'parent' ? 'goal.toGive' : 'goal.waitGive')}` : ''}</b>
          <GoalProgress g={g} />
        </Link>
      ))}
    </>
  );
}

// ===================================================================== Parents : onglet « Objectifs communs »
interface Draft { titleFr: string; titleAr: string; target: string; deadline: string; childIds: number[] }

export function GoalsAdmin() {
  const { nm, t, tr } = useI18n();
  const errText = useErrorText();
  const [goals, setGoals] = useState<Goal[]>([]);
  const [finished, setFinished] = useState<Goal[]>([]);
  const [today, setToday] = useState('');
  const [kids, setKids] = useState<Profile[]>([]);
  const [editing, setEditing] = useState<number | 'new' | null>(null);
  const [draft, setDraft] = useState<Draft>({ titleFr: '', titleAr: '', target: '', deadline: '', childIds: [] });
  const [ask, setAsk] = useState<{ goal: Goal; action: 'give' | 'cancel' } | null>(null);
  const [msg, setMsg] = useState<Msg>(null);
  const load = async () => {
    try {
      const [g, c] = await Promise.all([api.goals(), api.children()]);
      setGoals(g.goals); setFinished(g.finished); setToday(g.today); setKids(c.children.filter((k) => k.status === 'active'));
    } catch (e) { setMsg({ kind: 'error', text: errText(e) }); }
  };
  useEffect(() => { void load(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const open = (g?: Goal) => {
    setMsg(null); setEditing(g ? g.id : 'new');
    setDraft(g ? { titleFr: g.title.fr ?? '', titleAr: g.title.ar ?? '', target: String(g.targetCoins), deadline: g.deadline ?? '', childIds: g.children.map((c) => c.id) }
      : { titleFr: '', titleAr: '', target: '', deadline: '', childIds: kids.map((k) => k.id) });
  };
  async function save(e: FormEvent) {
    e.preventDefault();
    const title = { ...(draft.titleFr.trim() ? { fr: draft.titleFr.trim() } : {}), ...(draft.titleAr.trim() ? { ar: draft.titleAr.trim() } : {}) };
    const body = { title, targetCoins: Number(draft.target), deadline: draft.deadline || null };
    try {
      if (editing === 'new') await api.createGoal({ ...body, childIds: draft.childIds }); else if (editing) await api.updateGoal(editing, body);
      setEditing(null); setMsg({ kind: 'ok', text: t('common.saved') });
    } catch (err) { setMsg({ kind: 'error', text: errText(err) }); }
    await load();
  }
  async function act() {
    if (!ask) return;
    const { goal, action } = ask; setAsk(null); setMsg(null);
    try {
      if (action === 'give') await api.giveGoal(goal.id); else await api.cancelGoal(goal.id);
      setMsg({ kind: 'ok', text: t(action === 'give' ? 'goal.given' : 'goal.cancelled') });
    } catch (e) { setMsg({ kind: 'error', text: errText(e) }); }
    await load();
  }

  const ready = Boolean((draft.titleFr.trim() || draft.titleAr.trim()) && Number(draft.target) > 0 && (editing !== 'new' || draft.childIds.length >= 2));
  const form = (
    <form className="card stack" onSubmit={save}>
      <div className="grid2">
        <label className="field"><span>{t('rewards.titleFr')}</span>
          <input className="input" dir="ltr" maxLength={120} value={draft.titleFr} onChange={(e) => setDraft({ ...draft, titleFr: e.target.value })} /></label>
        <label className="field"><span>{t('rewards.titleAr')}</span>
          <input className="input" dir="rtl" lang="ar" maxLength={120} value={draft.titleAr} onChange={(e) => setDraft({ ...draft, titleAr: e.target.value })} /></label>
      </div>
      <div className="grid2">
        <label className="field"><span>🪙 {t('goal.target')}</span>
          <input className="input" inputMode="numeric" required value={draft.target} onChange={(e) => setDraft({ ...draft, target: e.target.value.replace(/\D/g, '').slice(0, 6) })} /></label>
        <label className="field"><span>{t('goal.deadline')}</span>
          <input className="input" type="date" min={today} value={draft.deadline} onChange={(e) => setDraft({ ...draft, deadline: e.target.value })} /></label>
      </div>
      {editing === 'new' && (
        <div className="stack" style={{ gap: 6 }}>
          <span className="small">{t('goal.children')}</span>
          <div className="row" style={{ gap: 6 }}>
            {kids.map((k) => {
              const on = draft.childIds.includes(k.id);
              return (
                <button key={k.id} type="button" className={`pick-child ${on ? 'selected' : ''}`} aria-pressed={on}
                  onClick={() => setDraft({ ...draft, childIds: on ? draft.childIds.filter((x) => x !== k.id) : [...draft.childIds, k.id] })}>
                  <Avatar profile={k} size={26} /> {nm(k.firstName)}
                </button>
              );
            })}
          </div>
        </div>
      )}
      <div className="row">
        <button className="btn gold" disabled={!ready}>{t('rewards.save')}</button>
        <button type="button" className="btn ghost" onClick={() => setEditing(null)}>{t('common.cancel')}</button>
      </div>
    </form>
  );

  return (
    <div className="stack" style={{ gap: 16 }}>
      <p className="dim small">{t('goal.help')}</p>
      {msg && <Alert kind={msg.kind}>{msg.text}</Alert>}
      {editing === 'new' ? form : kids.length < 2 ? <p className="dim">{t('errors.goal.two_children')}</p>
        : <div><button type="button" className="btn gold" onClick={() => open()}>{t('goal.new')}</button></div>}
      {goals.length === 0 && editing !== 'new' && <div className="card"><p className="dim">{t('goal.none')}</p></div>}
      {goals.map((g) => editing === g.id ? <div key={g.id}>{form}</div> : (
        <section key={g.id} className="card stack" style={g.status === 'reached' ? { borderColor: 'var(--gold)' } : undefined}>
          <div className="row" style={{ justifyContent: 'space-between' }}>
            <b>{tr(g.title)}</b>
            <span className="chip">{t(`goal.status.${g.status}`)}</span>
          </div>
          <GoalProgress g={g} />
          <GoalInfo g={g} />
          <div className="row" style={{ gap: 6 }}>
            {g.status === 'reached' && <button type="button" className="btn gold small" onClick={() => setAsk({ goal: g, action: 'give' })}>{t('goal.give')}</button>}
            {g.status === 'open' && <button type="button" className="btn ghost small" onClick={() => open(g)}>{t('rewards.edit')}</button>}
            <button type="button" className="btn ghost small" onClick={() => setAsk({ goal: g, action: 'cancel' })}>{t('goal.cancel')}</button>
          </div>
        </section>
      ))}
      <Finished goals={finished} />
      {ask && (
        <Confirm message={t(ask.action === 'give' ? 'goal.confirmGive' : 'goal.confirmCancel', { title: tr(ask.goal.title), coins: ask.goal.collected })}
          onCancel={() => setAsk(null)} onConfirm={() => void act()} />
      )}
    </div>
  );
}
