import { useEffect, useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import { api, type Category, type Offer, type OfferCreate, type Profile, type Reward, type Task } from '../api';
import { Alert, Avatar, Confirm, useErrorText } from '../components/ui';
import { useI18n } from '../i18n';
import { useSession } from '../session';

type Msg = { kind: 'ok' | 'error'; text: string } | null;

/** « du 10 au 16 déc. » ou « le 10 déc. » */
export function useOfferDates() {
  const { t, formatDate } = useI18n();
  return (from: string, to: string) => (from === to ? t('offer.oneDay', { date: formatDate(from) }) : t('offer.dates', { from: formatDate(from), to: formatDate(to) }));
}

/** Ce que fait l'offre, en une ligne. */
function OfferLine({ o }: { o: Offer }) {
  const { t, tr } = useI18n();
  if (o.kind === 'coins') {
    const scope = o.taskScope === 'category' && o.category ? tr(o.category.name)
      : o.taskScope === 'tasks' ? o.tasks.map((x) => `⁨${tr(x.title)}⁩`).join(', ') : t('offer.allTasks');
    return <span className="small">{t('offer.coinsLine', { m: String(o.multiplier ?? '') , scope })}</span>;
  }
  return (
    <span className="small">
      🎁 {o.reward ? tr(o.reward.title) : ''}
      {o.price !== null && o.reward ? ` · ${t('offer.priceLine', { price: o.price, cost: o.reward.costCoins })}` : ''}
      {o.quantity !== null ? ` · ${t('offer.stockLine', { remaining: o.remaining ?? 0, quantity: o.quantity })}` : ''}
    </span>
  );
}

// ===================================================================== Accueil (parent et enfant) : offres en cours
export function OfferStrip() {
  const { tr } = useI18n();
  const { user } = useSession();
  const dates = useOfferDates();
  const [offers, setOffers] = useState<Offer[]>([]);
  useEffect(() => { api.offers().then((r) => setOffers(r.offers.filter((o) => o.state === 'active'))).catch(() => undefined); }, []);
  return (
    <>
      {offers.map((o) => (
        <Link key={o.id} className="card clickable stack offer-card" to={user?.role === 'parent' ? '/boutique?vue=offres' : '/boutique'}
          style={{ textDecoration: 'none', color: 'inherit', gap: 4 }}>
          <b>✨ {tr(o.title)} <span className="dim small">· {dates(o.dateFrom, o.dateTo)}</span></b>
          <OfferLine o={o} />
        </Link>
      ))}
    </>
  );
}

// ===================================================================== Parents : onglet « Offres »
interface Draft {
  kind: 'coins' | 'reward'; titleFr: string; titleAr: string; from: string; to: string; childIds: number[];
  multiplier: number; scope: 'all' | 'category' | 'tasks'; categoryId: string; taskIds: number[];
  rewardId: string; price: string; quantity: string;
}

export function OffersAdmin() {
  const { nm, t, tr } = useI18n();
  const errText = useErrorText();
  const dates = useOfferDates();
  const [offers, setOffers] = useState<Offer[]>([]);
  const [finished, setFinished] = useState<Offer[]>([]);
  const [today, setToday] = useState('');
  const [kids, setKids] = useState<Profile[]>([]);
  const [cats, setCats] = useState<Category[]>([]);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [rewards, setRewards] = useState<Reward[]>([]);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [ask, setAsk] = useState<Offer | null>(null);
  const [msg, setMsg] = useState<Msg>(null);
  const load = async () => {
    try {
      const [o, c, k, m, h, r] = await Promise.all([api.offers(), api.children(), api.categories('mission'), api.tasks('mission'), api.tasks('habit'), api.rewards()]);
      setOffers(o.offers); setFinished(o.finished); setToday(o.today);
      setKids(c.children.filter((x) => x.status === 'active')); setCats(k.categories);
      setTasks([...m.tasks, ...h.tasks].filter((x) => x.status !== 'archived')); setRewards(r.rewards.filter((x) => !x.archived));
    } catch (e) { setMsg({ kind: 'error', text: errText(e) }); }
  };
  useEffect(() => { void load(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const open = () => {
    setMsg(null);
    setDraft({ kind: 'coins', titleFr: '', titleAr: '', from: today, to: today, childIds: kids.map((k) => k.id), multiplier: 2, scope: 'all',
      categoryId: '', taskIds: [], rewardId: '', price: '', quantity: '' });
  };
  async function save(e: FormEvent) {
    e.preventDefault();
    if (!draft) return;
    const title = { ...(draft.titleFr.trim() ? { fr: draft.titleFr.trim() } : {}), ...(draft.titleAr.trim() ? { ar: draft.titleAr.trim() } : {}) };
    const body: OfferCreate = { kind: draft.kind, title, dateFrom: draft.from, dateTo: draft.to, childIds: draft.childIds };
    if (draft.kind === 'coins') {
      Object.assign(body, { multiplier: draft.multiplier, taskScope: draft.scope,
        ...(draft.scope === 'category' ? { categoryId: Number(draft.categoryId) } : {}), ...(draft.scope === 'tasks' ? { taskIds: draft.taskIds } : {}) });
    } else {
      Object.assign(body, { rewardId: Number(draft.rewardId), price: draft.price ? Number(draft.price) : null, quantity: draft.quantity ? Number(draft.quantity) : null });
    }
    try {
      await api.createOffer(body);
      setDraft(null); setMsg({ kind: 'ok', text: t('offer.created') });
    } catch (err) { setMsg({ kind: 'error', text: errText(err) }); }
    await load();
  }
  async function stop() {
    if (!ask) return;
    const o = ask; setAsk(null); setMsg(null);
    try { await api.stopOffer(o.id); setMsg({ kind: 'ok', text: t('offer.stopped') }); } catch (e) { setMsg({ kind: 'error', text: errText(e) }); }
    await load();
  }

  const reward = draft ? rewards.find((r) => String(r.id) === draft.rewardId) : undefined;
  const ready = Boolean(draft && (draft.titleFr.trim() || draft.titleAr.trim()) && draft.from && draft.to && draft.to >= draft.from && draft.childIds.length
    && (draft.kind === 'coins'
      ? (draft.scope !== 'category' || draft.categoryId) && (draft.scope !== 'tasks' || draft.taskIds.length)
      : reward && (draft.price || draft.quantity)));
  const set = (p: Partial<Draft>) => setDraft((d) => (d ? { ...d, ...p } : d));

  const form = draft && (
    <form className="card stack" onSubmit={save}>
      <div className="segmented" role="group" aria-label={t('offer.kind')}>
        {(['coins', 'reward'] as const).map((k) => (
          <button key={k} type="button" className={draft.kind === k ? 'on' : ''} aria-pressed={draft.kind === k} onClick={() => set({ kind: k })}>
            {k === 'coins' ? '🪙 ' : '🎁 '}{t(`offer.kind.${k}`)}</button>
        ))}
      </div>
      <div className="grid2">
        <label className="field"><span>{t('rewards.titleFr')}</span>
          <input className="input" dir="ltr" maxLength={120} value={draft.titleFr} onChange={(e) => set({ titleFr: e.target.value })} /></label>
        <label className="field"><span>{t('rewards.titleAr')}</span>
          <input className="input" dir="rtl" lang="ar" maxLength={120} value={draft.titleAr} onChange={(e) => set({ titleAr: e.target.value })} /></label>
      </div>
      <div className="grid2">
        <label className="field"><span>{t('offer.from')}</span>
          <input className="input" type="date" required min={today} value={draft.from} onChange={(e) => set({ from: e.target.value, ...(draft.to < e.target.value ? { to: e.target.value } : {}) })} /></label>
        <label className="field"><span>{t('offer.to')}</span>
          <input className="input" type="date" required min={draft.from || today} value={draft.to} onChange={(e) => set({ to: e.target.value })} /></label>
      </div>

      {draft.kind === 'coins' ? (
        <>
          <div className="stack" style={{ gap: 6 }}>
            <span className="small">{t('offer.multiplier')}</span>
            <div className="segmented">
              {[1.5, 2, 3].map((m) => (
                <button key={m} type="button" className={draft.multiplier === m ? 'on' : ''} aria-pressed={draft.multiplier === m} onClick={() => set({ multiplier: m })}>
                  ×{String(m).replace('.', ',')}</button>
              ))}
            </div>
          </div>
          <div className="stack" style={{ gap: 6 }}>
            <span className="small">{t('offer.scope')}</span>
            <div className="segmented">
              {(['all', 'category', 'tasks'] as const).map((s) => (
                <button key={s} type="button" className={draft.scope === s ? 'on' : ''} aria-pressed={draft.scope === s} onClick={() => set({ scope: s })}>{t(`offer.scope.${s}`)}</button>
              ))}
            </div>
          </div>
          {draft.scope === 'category' && (
            <label className="field"><span>{t('offer.category')}</span>
              <select className="input" value={draft.categoryId} onChange={(e) => set({ categoryId: e.target.value })}>
                <option value="">—</option>
                {cats.map((c) => <option key={c.id} value={c.id}>{tr(c.name)}</option>)}
              </select></label>
          )}
          {draft.scope === 'tasks' && (
            <div className="stack" style={{ gap: 4, maxHeight: 260, overflowY: 'auto' }}>
              <span className="small">{t('offer.tasks')}</span>
              {tasks.map((x) => (
                <label key={x.id} className="row" style={{ gap: 8 }}>
                  <input type="checkbox" checked={draft.taskIds.includes(x.id)}
                    onChange={(e) => set({ taskIds: e.target.checked ? [...draft.taskIds, x.id] : draft.taskIds.filter((y) => y !== x.id) })} />
                  <span>{tr(x.title)} <span className="dim small coin">🪙 {x.coins}</span></span>
                </label>
              ))}
            </div>
          )}
        </>
      ) : (
        <>
          <label className="field"><span>{t('offer.reward')}</span>
            <select className="input" value={draft.rewardId} onChange={(e) => set({ rewardId: e.target.value })}>
              <option value="">—</option>
              {rewards.map((r) => <option key={r.id} value={r.id}>{tr(r.title)} · {r.costCoins} 🪙</option>)}
            </select></label>
          {reward && <span className="dim small">{t('offer.normalPrice', { cost: reward.costCoins })}</span>}
          {reward && !reward.active && <p className="small">💡 {t('offer.hiddenHint')}</p>}
          <div className="grid2">
            <label className="field"><span>🪙 {t('offer.price')}</span>
              <input className="input" inputMode="numeric" value={draft.price} onChange={(e) => set({ price: e.target.value.replace(/\D/g, '').slice(0, 6) })} /></label>
            <label className="field"><span>{t('offer.quantity')}</span>
              <input className="input" inputMode="numeric" value={draft.quantity} onChange={(e) => set({ quantity: e.target.value.replace(/\D/g, '').slice(0, 4) })} /></label>
          </div>
        </>
      )}

      <div className="stack" style={{ gap: 6 }}>
        <span className="small">{t('offer.children')}</span>
        <div className="row" style={{ gap: 6 }}>
          {kids.map((k) => {
            const on = draft.childIds.includes(k.id);
            return (
              <button key={k.id} type="button" className={`pick-child ${on ? 'selected' : ''}`} aria-pressed={on}
                onClick={() => set({ childIds: on ? draft.childIds.filter((x) => x !== k.id) : [...draft.childIds, k.id] })}>
                <Avatar profile={k} size={26} /> {nm(k.firstName)}
              </button>
            );
          })}
        </div>
      </div>
      <div className="row">
        <button className="btn gold" disabled={!ready}>{t('rewards.save')}</button>
        <button type="button" className="btn ghost" onClick={() => setDraft(null)}>{t('common.cancel')}</button>
      </div>
    </form>
  );

  const item = (o: Offer, live: boolean) => (
    <section key={o.id} className="card stack" style={{ gap: 6 }}>
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <b>✨ {tr(o.title)}</b>
        <span className="chip">{t(`offer.state.${o.state}`)}</span>
      </div>
      <OfferLine o={o} />
      <span className="dim small">{dates(o.dateFrom, o.dateTo)} · {o.children.map((c) => `⁨${nm(c.name)}⁩`).join(' · ')}</span>
      {live && <div><button type="button" className="btn ghost small" onClick={() => setAsk(o)}>{t('offer.stop')}</button></div>}
    </section>
  );

  return (
    <div className="stack" style={{ gap: 16 }}>
      <p className="dim small">{t('offer.help')}</p>
      {msg && <Alert kind={msg.kind}>{msg.text}</Alert>}
      {draft ? form : <div><button type="button" className="btn gold" onClick={open} disabled={!kids.length}>{t('offer.new')}</button></div>}
      {offers.length === 0 && !draft && <div className="card"><p className="dim">{t('offer.none')}</p></div>}
      {offers.map((o) => item(o, true))}
      {finished.length > 0 && <h2 style={{ margin: 0 }}>{t('offer.finished')}</h2>}
      {finished.map((o) => item(o, false))}
      {ask && <Confirm message={t('offer.confirmStop', { title: tr(ask.title) })} onCancel={() => setAsk(null)} onConfirm={() => void stop()} />}
    </div>
  );
}
