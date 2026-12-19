import { useEffect, useState, type FormEvent } from 'react';
import { useSearchParams } from 'react-router';
import { api, type Category, type Reward, type RewardRequest } from '../api';
import { Alert, Confirm, useErrorText } from '../components/ui';
import { useI18n } from '../i18n';
import { useSession } from '../session';
import { ChildGoals, GoalsAdmin } from './Goals';
import { OffersAdmin } from './Offers';

const CAT_ICONS: Record<string, string> = { tv: '📺', cake: '🍰', crown: '👑', map: '🗺️', gift: '🎁', palette: '🎨', toy: '🧸', star: '🌟' };
const catIcon = (c?: Category) => (c?.icon ? CAT_ICONS[c.icon] ?? '🎁' : '🎁');

/** Récompenses groupées par catégorie (les « sans catégorie » à la fin). */
function groupByCategory(rewards: Reward[], cats: Category[]) {
  const groups = cats.map((c) => ({ cat: c as Category | undefined, items: rewards.filter((r) => r.categoryId === c.id) }));
  groups.push({ cat: undefined, items: rewards.filter((r) => !cats.some((c) => c.id === r.categoryId)) });
  return groups.filter((g) => g.items.length);
}

/** Prix payé par l'enfant : celui de l'offre en cours s'il y en a un. */
const priceOf = (r: Reward) => r.offer?.price ?? r.costCoins;

function RequestStatus({ r }: { r: RewardRequest }) {
  const { t } = useI18n();
  return <span className={`chip req-${r.status}`}>{t(`req.status.${r.status}`)}</span>;
}

// ===================================================================== Enfant : la boutique
export function Shop() {
  const { t, tr, formatDate } = useI18n();
  const { refresh, user } = useSession();
  const errText = useErrorText();
  const [rewards, setRewards] = useState<Reward[]>([]);
  const [cats, setCats] = useState<Category[]>([]);
  const [wallet, setWallet] = useState({ balance: 0, pending: 0, available: 0 });
  const [requests, setRequests] = useState<RewardRequest[]>([]);
  const [ask, setAsk] = useState<Reward | null>(null);
  const [msg, setMsg] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);

  const load = async () => {
    try {
      const [r, c, q] = await Promise.all([api.rewards(), api.categories('reward'), api.rewardRequests()]);
      setRewards(r.rewards); setCats(c.categories); setRequests(q.requests);
      if (r.wallet) setWallet(r.wallet);
    } catch (e) { setMsg({ kind: 'error', text: errText(e) }); }
  };
  useEffect(() => { void load(); void refresh(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const pendingIds = new Set(requests.filter((r) => r.status === 'pending').map((r) => r.rewardId));
  // « Tu peux t'offrir » (décision de Papa, 17 déc. 2026) : ce que l'enfant peut déjà payer, puis la récompense la plus proche.
  const open = rewards.filter((r) => !pendingIds.has(r.id) && r.offer?.remaining !== 0);
  const affordable = open.filter((r) => priceOf(r) <= wallet.available).sort((a, b) => priceOf(b) - priceOf(a));
  const next = open.filter((r) => priceOf(r) > wallet.available).sort((a, b) => priceOf(a) - priceOf(b))[0];
  async function send() {
    if (!ask) return;
    const r = ask; setAsk(null); setMsg(null);
    try { await api.requestReward(r.id); setMsg({ kind: 'ok', text: t('shop.sent') }); await load(); }
    catch (e) { setMsg({ kind: 'error', text: errText(e) }); }
  }
  async function cancel(id: number) {
    setMsg(null);
    try { await api.cancelRewardRequest(id); await load(); } catch (e) { setMsg({ kind: 'error', text: errText(e) }); }
  }

  return (
    <div className="stack" style={{ gap: 20 }}>
      <h1>🛍️ {t('shop.title')}</h1>
      <div className="card row kid-wallet" style={{ justifyContent: 'space-between' }}>
        <span className="kid-cup" aria-hidden="true">🏆</span>
        <div className="stack" style={{ gap: 4, flex: 1, minWidth: 0 }}>
          {user?.level && <span className="kid-level">{t('kid.levelLine', { n: user.level.number, name: tr(user.level.name) })}</span>}
          <b className="coin kid-coins">🪙 {wallet.balance} <span className="small dim">{t('shop.wallet')}</span></b>
          {user?.level && user.balance && (() => {
            const l = user.level; const xp = user.balance.xp;
            const pct = l.nextThreshold === null ? 100 : Math.round(((xp - l.xpThreshold) / (l.nextThreshold - l.xpThreshold)) * 100);
            return (<>
              <div className="progress thin kid-xpbar" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}><div style={{ width: `${pct}%` }} /></div>
              <span className="small dim">{l.nextThreshold === null ? t('child.maxLevel') : t('kid.xpToNext', { n: l.nextThreshold - xp, next: l.number + 1 })}</span>
            </>);
          })()}
        </div>
        {wallet.pending > 0 && (
          <div className="stack" style={{ gap: 2 }}>
            <span className="small">{t('shop.reserved', { n: wallet.pending })}</span>
            <b className="coin">{t('shop.available', { n: wallet.available })}</b>
          </div>
        )}
      </div>
      {msg && <Alert kind={msg.kind}>{msg.text}</Alert>}

      {(affordable.length > 0 || next) && (
        <section className="card stack can-buy">
          {affordable.length > 0 && (<>
            <h2 style={{ margin: 0 }}>🎁 {t('shop.canBuy')}</h2>
            <div className="can-buy-row">
              {affordable.slice(0, 8).map((r, i) => (
                <button key={r.id} type="button" className={`can-buy-item kc-${['gold', 'turq', 'rose', 'violet'][i % 4]}`} onClick={() => setAsk(r)}>
                  <span className="can-buy-pic" aria-hidden="true">{catIcon(cats.find((c) => c.id === r.categoryId))}</span>
                  <b>{tr(r.title)}</b>
                  <span className="coin">🪙 {priceOf(r)}</span>
                  <span className="btn gold small" aria-hidden="true">{t('shop.want')}</span>
                </button>
              ))}
            </div>
          </>)}
          {next && (
            <div className="stack" style={{ gap: 6 }}>
              <span>🚀 {t('shop.nextGoal', { n: priceOf(next) - wallet.available, title: tr(next.title) })}</span>
              <div className="progress thin" role="progressbar" aria-valuenow={wallet.available} aria-valuemin={0} aria-valuemax={priceOf(next)}>
                <div style={{ width: `${Math.min(100, Math.round((Math.max(0, wallet.available) / priceOf(next)) * 100))}%` }} />
              </div>
            </div>
          )}
        </section>
      )}

      <ChildGoals onChanged={() => { void load(); void refresh(); }} />

      {requests.length > 0 && (
        <section className="card stack">
          <h2 style={{ margin: 0 }}>{t('shop.myRequests')}</h2>
          {requests.slice(0, 10).map((r) => (
            <div key={r.id} className="occ-row">
              <div className="stack" style={{ gap: 2, flex: 1 }}>
                <b>{tr(r.title)}</b>
                <span className="small"><span className="coin">🪙 {r.costCoins}</span> · <span className="dim">{formatDate(r.requestedAt)}</span></span>
                {r.decisionNote && <span className="small">💬 {t('req.note', { note: r.decisionNote })}</span>}
              </div>
              <RequestStatus r={r} />
              {r.status === 'pending' && <button type="button" className="btn ghost small" onClick={() => void cancel(r.id)}>{t('shop.cancel')}</button>}
            </div>
          ))}
        </section>
      )}

      {rewards.length === 0 && <div className="card"><p className="dim">{t('shop.empty')}</p></div>}
      {/* Catégories en arche (Peaufiner, 17 déc. 2026) : un toucher descend jusqu'à la catégorie. */}
      {groupByCategory(rewards, cats).length > 1 && (
        <section className="stack" style={{ gap: 10 }}>
          <h2 className="kid-sec" style={{ margin: 0 }}><span aria-hidden="true">🗂️</span>{t('kid.allRewards')}</h2>
          <div className="arch-row">
            {groupByCategory(rewards, cats).map((g, i) => (
              <a key={g.cat?.id ?? 'none'} href={`#cat-${g.cat?.id ?? 'none'}`} className={`arch kc-${['rose', 'gold', 'turq', 'violet'][i % 4]}`}
                onClick={(e) => { e.preventDefault(); document.getElementById(`cat-${g.cat?.id ?? 'none'}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' }); }}>
                <span className="arch-pic" aria-hidden="true">{catIcon(g.cat)}</span>
                <b>{g.cat ? tr(g.cat.name) : t('rewards.noCategory')}</b>
              </a>
            ))}
          </div>
        </section>
      )}
      {groupByCategory(rewards, cats).map((g) => (
        <section key={g.cat?.id ?? 'none'} id={`cat-${g.cat?.id ?? 'none'}`} className="stack" style={{ scrollMarginTop: 80 }}>
          <h2 style={{ margin: 0 }}>{catIcon(g.cat)} {g.cat ? tr(g.cat.name) : t('rewards.noCategory')}</h2>
          <div className="reward-grid">
            {g.items.map((r) => {
              const cost = priceOf(r);
              const missing = cost - wallet.available;
              const pending = pendingIds.has(r.id);
              const soldOut = r.offer?.remaining === 0;
              return (
                <div key={r.id} className={`card reward-card ${r.offer ? 'offer-card' : ''} ${missing <= 0 && !pending && !soldOut ? 'affordable' : ''}`}>
                  <b>{tr(r.title)}</b>
                  {r.description && <span className="small dim">{tr(r.description)}</span>}
                  <span className="reward-price coin">🪙 {cost}
                    {r.offer?.price != null && <span className="dim small" style={{ textDecoration: 'line-through', marginInlineStart: 6 }}>{r.costCoins}</span>}</span>
                  {r.offer && (
                    <span className="small">✨ {soldOut ? t('offer.soldOut') : r.offer.remaining != null ? t('offer.left', { n: r.offer.remaining }) : t('offer.until', { date: formatDate(r.offer.dateTo) })}</span>
                  )}
                  {pending ? <span className="chip req-pending">{t('req.status.pending')}</span>
                    : soldOut ? null
                    : missing > 0 ? <span className="dim small">{t('shop.missing', { n: missing })}</span>
                      : <button type="button" className="btn gold" onClick={() => setAsk(r)}>{t('shop.want')}</button>}
                </div>
              );
            })}
          </div>
        </section>
      ))}
      {ask && <Confirm message={t('shop.confirm', { title: tr(ask.title), cost: priceOf(ask) })} onCancel={() => setAsk(null)} onConfirm={() => void send()} />}
    </div>
  );
}

// ===================================================================== Parents : demandes et catalogue
export function RewardsAdmin() {
  const { t } = useI18n();
  const [params] = useSearchParams();
  const vue = params.get('vue');
  const [tab, setTab] = useState<'requests' | 'catalog' | 'goals' | 'offers'>(vue === 'objectifs' ? 'goals' : vue === 'offres' ? 'offers' : 'requests');
  return (
    <div className="stack" style={{ gap: 20 }}>
      <h1>🛍️ {t('rewards.title')}</h1>
      <div className="segmented">
        <button type="button" className={tab === 'requests' ? 'on' : ''} onClick={() => setTab('requests')}>{t('rewards.tabRequests')}</button>
        <button type="button" className={tab === 'catalog' ? 'on' : ''} onClick={() => setTab('catalog')}>{t('rewards.tabCatalog')}</button>
        <button type="button" className={tab === 'goals' ? 'on' : ''} onClick={() => setTab('goals')}>{t('goal.tab')}</button>
        <button type="button" className={tab === 'offers' ? 'on' : ''} onClick={() => setTab('offers')}>{t('offer.tab')}</button>
      </div>
      {tab === 'requests' ? <RequestsPanel /> : tab === 'catalog' ? <CatalogPanel /> : tab === 'goals' ? <GoalsAdmin /> : <OffersAdmin />}
    </div>
  );
}

function RequestsPanel() {
  const { nm, t, tr, formatDate } = useI18n();
  const errText = useErrorText();
  const [list, setList] = useState<RewardRequest[]>([]);
  const [balances, setBalances] = useState<Map<number, number>>(new Map());
  const [notes, setNotes] = useState<Record<number, string>>({});
  const [accept, setAccept] = useState<RewardRequest | null>(null);
  const [msg, setMsg] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const load = async () => {
    try {
      const [q, c] = await Promise.all([api.rewardRequests(), api.children()]);
      setList(q.requests);
      setBalances(new Map(c.children.map((k) => [k.id, k.balance?.coins ?? 0])));
    } catch (e) { setMsg({ kind: 'error', text: errText(e) }); }
  };
  useEffect(() => { void load(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  async function decide(r: RewardRequest, ok: boolean) {
    setMsg(null); setAccept(null);
    const note = notes[r.id]?.trim() || null;
    try {
      if (ok) { await api.acceptRewardRequest(r.id, note); setMsg({ kind: 'ok', text: t('rewards.accepted', { cost: r.costCoins }) }); }
      else { await api.refuseRewardRequest(r.id, note); setMsg({ kind: 'ok', text: t('rewards.refused') }); }
      await load();
    } catch (e) { setMsg({ kind: 'error', text: errText(e) }); }
  }

  const pending = list.filter((r) => r.status === 'pending');
  const done = list.filter((r) => r.status !== 'pending').slice(0, 20);
  return (
    <div className="stack" style={{ gap: 16 }}>
      {msg && <Alert kind={msg.kind}>{msg.text}</Alert>}
      <section className="card stack">
        <h2 style={{ margin: 0 }}>{t('rewards.pending')}</h2>
        {pending.length === 0 && <p className="dim">{t('rewards.nonePending')}</p>}
        {pending.map((r) => (
          <div key={r.id} className="occ-row">
            <div className="stack" style={{ gap: 2, flex: 1, minWidth: 200 }}>
              <b>{nm(r.childName)} — {tr(r.title)}</b>
              <span className="small"><span className="coin">🪙 {r.costCoins}</span> · <span className="dim">{t('rewards.requestedOn', { date: formatDate(r.requestedAt) })}</span></span>
              <span className="dim small">{t('rewards.balance', { n: balances.get(r.childId) ?? 0 })}</span>
              <input className="input" maxLength={300} aria-label={t('rewards.note')} placeholder={t('rewards.note')} value={notes[r.id] ?? ''}
                onChange={(e) => setNotes({ ...notes, [r.id]: e.target.value })} />
            </div>
            <div className="row" style={{ gap: 6 }}>
              <button type="button" className="btn gold small" onClick={() => setAccept(r)}>{t('rewards.accept')}</button>
              <button type="button" className="btn ghost small" onClick={() => void decide(r, false)}>{t('rewards.refuse')}</button>
            </div>
          </div>
        ))}
      </section>
      {done.length > 0 && (
        <section className="card stack">
          <h2 style={{ margin: 0 }}>{t('rewards.recent')}</h2>
          {done.map((r) => (
            <div key={r.id} className="occ-row">
              <div className="stack" style={{ gap: 2, flex: 1 }}>
                <b>{nm(r.childName)} — {tr(r.title)}</b>
                <span className="small"><span className="coin">🪙 {r.costCoins}</span> · <span className="dim">{formatDate(r.decidedAt ?? r.requestedAt)}{r.decidedBy ? ` · ${r.decidedBy}` : ''}</span></span>
                {r.decisionNote && <span className="small">💬 {r.decisionNote}</span>}
              </div>
              <RequestStatus r={r} />
            </div>
          ))}
        </section>
      )}
      {accept && (
        <Confirm message={t('rewards.confirmAccept', { title: tr(accept.title), name: accept.childName, cost: accept.costCoins })}
          onCancel={() => setAccept(null)} onConfirm={() => void decide(accept, true)} />
      )}
    </div>
  );
}

interface Draft { titleFr: string; titleAr: string; cost: string; categoryId: string; forGuests: boolean }
const toDraft = (r?: Reward, forGuests = false): Draft => ({ titleFr: r?.title.fr ?? '', titleAr: r?.title.ar ?? '', cost: r ? String(r.costCoins) : '', categoryId: r?.categoryId ? String(r.categoryId) : '', forGuests: r?.forGuests ?? forGuests });

function CatalogPanel() {
  const { t, tr } = useI18n();
  const errText = useErrorText();
  const [rewards, setRewards] = useState<Reward[]>([]);
  const [cats, setCats] = useState<Category[]>([]);
  const [editing, setEditing] = useState<number | 'new' | null>(null);
  const [draft, setDraft] = useState<Draft>(toDraft());
  const [archive, setArchive] = useState<Reward | null>(null);
  const [msg, setMsg] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const load = async () => {
    try { const [r, c] = await Promise.all([api.rewards(), api.categories('reward')]); setRewards(r.rewards); setCats(c.categories); }
    catch (e) { setMsg({ kind: 'error', text: errText(e) }); }
  };
  useEffect(() => { void load(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const open = (r?: Reward, forGuests = false) => { setEditing(r ? r.id : 'new'); setDraft(toDraft(r, forGuests)); setMsg(null); };
  async function save(e: FormEvent) {
    e.preventDefault();
    const title = { ...(draft.titleFr.trim() ? { fr: draft.titleFr.trim() } : {}), ...(draft.titleAr.trim() ? { ar: draft.titleAr.trim() } : {}) };
    const body = { title, costCoins: Number(draft.cost), categoryId: draft.categoryId ? Number(draft.categoryId) : null, forGuests: draft.forGuests };
    try {
      if (editing === 'new') await api.createReward(body); else if (editing) await api.updateReward(editing, body);
      setEditing(null); setMsg({ kind: 'ok', text: t('common.saved') }); await load();
    } catch (err) { setMsg({ kind: 'error', text: errText(err) }); }
  }
  async function run(fn: () => Promise<unknown>) {
    setMsg(null);
    try { await fn(); await load(); } catch (e) { setMsg({ kind: 'error', text: errText(e) }); }
  }

  const form = (
    <form className="card stack" onSubmit={save}>
      <div className="grid2">
        <label className="field"><span>{t('rewards.titleFr')}</span>
          <input className="input" dir="ltr" maxLength={120} value={draft.titleFr} onChange={(e) => setDraft({ ...draft, titleFr: e.target.value })} /></label>
        <label className="field"><span>{t('rewards.titleAr')}</span>
          <input className="input" dir="rtl" lang="ar" maxLength={120} value={draft.titleAr} onChange={(e) => setDraft({ ...draft, titleAr: e.target.value })} /></label>
      </div>
      <div className="grid2">
        <label className="field"><span>🪙 {t('rewards.cost')}</span>
          <input className="input" inputMode="numeric" required value={draft.cost} onChange={(e) => setDraft({ ...draft, cost: e.target.value.replace(/\D/g, '').slice(0, 6) })} /></label>
        <label className="field"><span>{t('rewards.category')}</span>
          <select className="input" value={draft.categoryId} onChange={(e) => setDraft({ ...draft, categoryId: e.target.value })}>
            <option value="">{t('rewards.noCategory')}</option>
            {cats.map((c) => <option key={c.id} value={c.id}>{catIcon(c)} {tr(c.name)}</option>)}
          </select></label>
      </div>
      <label className="check"><input type="checkbox" checked={draft.forGuests} onChange={(e) => setDraft({ ...draft, forGuests: e.target.checked })} />🎒 {t('guests.shopFor')}</label>
      <div className="row">
        <button className="btn gold">{t('rewards.save')}</button>
        <button type="button" className="btn ghost" onClick={() => setEditing(null)}>{t('common.cancel')}</button>
      </div>
    </form>
  );

  return (
    <div className="stack" style={{ gap: 16 }}>
      <p className="dim small">{t('rewards.help')}</p>
      {msg && <Alert kind={msg.kind}>{msg.text}</Alert>}
      {editing === 'new' ? form : <div className="row"><button type="button" className="btn gold" onClick={() => open()}>{t('rewards.new')}</button>
        <button type="button" className="btn ghost" onClick={() => open(undefined, true)}>🎒 {t('guests.shopNew')}</button></div>}
      {[...groupByCategory(rewards.filter((r) => !r.forGuests), cats).map((g) => ({ key: String(g.cat?.id ?? 'none'), title: `${catIcon(g.cat)} ${g.cat ? tr(g.cat.name) : t('rewards.noCategory')}`, items: g.items })),
        ...(rewards.some((r) => r.forGuests) ? [{ key: 'guests', title: `🎒 ${t('guests.shop')}`, items: rewards.filter((r) => r.forGuests) }] : [])].map((g) => (
        <section key={g.key} className="card stack">
          <h2 style={{ margin: 0 }}>{g.title}</h2>
          {g.key === 'guests' && <p className="dim small" style={{ margin: 0 }}>{t('guests.shopHelp')}</p>}
          {g.items.map((r) => editing === r.id ? <div key={r.id}>{form}</div> : (
            <div key={r.id} className="occ-row" style={{ opacity: r.active ? 1 : 0.55 }}>
              <div className="stack" style={{ gap: 2, flex: 1, minWidth: 160 }}>
                <b>{tr(r.title)}</b>
                {r.description && <span className="small dim">{tr(r.description)}</span>}
                <span className="coin small">🪙 {r.costCoins}{!r.active ? <span className="dim"> · {t('rewards.hidden')}</span> : null}
                  {r.offer ? <span> · ✨ {tr(r.offer.title)}{r.offer.price != null ? ` : ${r.offer.price} 🪙` : ''}{r.offer.remaining != null ? ` · ${t('offer.left', { n: r.offer.remaining })}` : ''}</span> : null}</span>
              </div>
              <div className="row" style={{ gap: 6 }}>
                <button type="button" className="btn ghost small" onClick={() => open(r)}>{t('rewards.edit')}</button>
                <button type="button" className="btn ghost small" onClick={() => void run(() => api.updateReward(r.id, { active: !r.active }))}>
                  {r.active ? t('rewards.hide') : t('rewards.show')}</button>
                <button type="button" className="btn ghost small" onClick={() => setArchive(r)}>{t('rewards.archive')}</button>
              </div>
            </div>
          ))}
        </section>
      ))}
      {archive && (
        <Confirm message={t('rewards.confirmArchive', { title: tr(archive.title) })} onCancel={() => setArchive(null)}
          onConfirm={() => { const r = archive; setArchive(null); void run(() => api.archiveReward(r.id)); }} />
      )}
    </div>
  );
}
