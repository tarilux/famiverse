import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { api, type Delegation, type Occurrence, type Penalty, type Profile } from '../api';
import { Alert, Avatar, Confirm, useErrorText } from '../components/ui';
import { useI18n } from '../i18n';

/**
 * Écran de validation : missions signalées par les enfants + missions du jour non signalées.
 * Peaufiner (décisions de Papa, 17 déc. 2026) : un bloc par enfant, ✓ / ✕ sur chaque ligne et « Tout valider » ;
 * « Excuser » dans le menu ⋯ ; oublis et missions pas encore faites repliés sous les missions.
 */
export function Validate() {
  const { nm, t, tr, formatDate } = useI18n();
  const errText = useErrorText();
  const [pending, setPending] = useState<Occurrence[]>([]);
  const [today, setToday] = useState('');
  const [todayOpen, setTodayOpen] = useState<Occurrence[]>([]);
  const [msg, setMsg] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const [confirm, setConfirm] = useState<Occurrence[] | null>(null);
  const [kids, setKids] = useState<Profile[]>([]);
  const [menu, setMenu] = useState<number | null>(null);
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const [rejecting, setRejecting] = useState<Occurrence[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');
  const [loaded, setLoaded] = useState(false);
  const [delegations, setDelegations] = useState<Delegation[]>([]);
  const [cancelling, setCancelling] = useState<Delegation | null>(null);
  const [penalties, setPenalties] = useState<{ month: Penalty[]; pending: Penalty[] }>({ month: [], pending: [] });
  const [amounts, setAmounts] = useState<Record<number, string>>({});
  const [excusing, setExcusing] = useState<Penalty | null>(null);
  const [recent, setRecent] = useState<Occurrence[]>([]);
  const [lastDone, setLastDone] = useState<Occurrence[]>([]);
  const [undoing, setUndoing] = useState<Occurrence[] | null>(null);
  const [query, setQuery] = useState('');

  const load = useCallback(async () => {
    try {
      const [p, day, d, pen, c, rv] = await Promise.all([api.pending(), api.occurrences(), api.delegations(), api.penalties(), api.children(), api.validatedRecent()]);
      setRecent(rv.occurrences);
      setKids(c.children);
      setPending(p.occurrences);
      setPenalties({ month: pen.penalties.filter((x) => x.status !== 'pending_parent'), pending: pen.pending });
      setDelegations(d.delegations ?? []);
      setToday(day.today);
      setTodayOpen(day.occurrences.filter((o) => o.status === 'planned' || o.status === 'rejected'));
      setLoaded(true);
    } catch (e) { setMsg({ kind: 'error', text: errText(e) }); }
  }, [errText]);
  useEffect(() => { void load(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Recherche (Papa, 19 déc. 2026) : filtre par titre de la tâche/mission ou prénom de l'enfant,
  // sans tenir compte des majuscules, des accents ni des voyelles arabes.
  const fold0 = (x: string) => x.normalize('NFD').replace(/[\u0300-\u036f\u064b-\u0652\u0670]/g, '').toLowerCase();
  const q = fold0(query.trim());
  const hit = (o: Occurrence) => match(...Object.values(o.title ?? {}), nm(o.childName), o.childName);
  // Le titre est cherché dans toutes ses langues (français et arabe), le prénom aussi sous sa forme arabe.
  const match = (...xs: (string | undefined)[]) => !q || xs.some((x) => x && fold0(x).includes(q));
  const shownPending = pending.filter(hit);
  const shownToday = todayOpen.filter(hit);
  const shownRecent = recent.filter(hit);
  const shownDeleg = delegations.filter((d) => match(...Object.values(d.title ?? {}), d.fromName, d.toName, nm(d.fromName), nm(d.toName)));
  const shownPenPending = penalties.pending.filter((x) => match(...Object.values(x.title ?? {}), x.childName, nm(x.childName)));
  const shownPenMonth = penalties.month.filter((x) => match(...Object.values(x.title ?? {}), x.childName, nm(x.childName)));
  const found = shownPending.length + shownToday.length + shownRecent.length + shownDeleg.length + shownPenPending.length + shownPenMonth.length;
  const all = [...pending, ...todayOpen];
  const totals = (list: Occurrence[]) => list.reduce((a, o) => ({ coins: a.coins + o.coinsPlanned, xp: a.xp + o.xpPlanned }), { coins: 0, xp: 0 });

  async function doValidate(list: Occurrence[]) {
    setConfirm(null); setBusy(true); setMsg(null);
    try {
      const r = await api.validate(list.map((o) => o.id));
      setMsg({ kind: 'ok', text: t('validate.done', { n: r.validated }) });
      setLastDone(list);
      await load();
    } catch (e) { setMsg({ kind: 'error', text: errText(e) }); await load(); }
    setBusy(false);
  }

  /** Annule des validations faites par erreur : les missions reviennent « en attente ». */
  async function doUndo(list: Occurrence[]) {
    setUndoing(null); setBusy(true); setMsg(null); setLastDone([]);
    try {
      const r = await api.unvalidate(list.map((o) => o.id));
      const tot = r.byChild.reduce((a, c) => ({ coins: a.coins + c.coins, xp: a.xp + c.xp }), { coins: 0, xp: 0 });
      setMsg({ kind: 'ok', text: t('validate.undone', { n: r.unvalidated, ...tot }) });
    } catch (e) { setMsg({ kind: 'error', text: errText(e) }); }
    await load();
    setBusy(false);
  }

  /** Action groupée sur la sélection (refuser ou excuser). */
  async function bulk(fn: () => Promise<string>) {
    setBusy(true); setMsg(null);
    try { setMsg({ kind: 'ok', text: await fn() }); } catch (e) { setMsg({ kind: 'error', text: errText(e) }); }
    await load();
    setBusy(false);
  }

  async function act(fn: () => Promise<unknown>) {
    try { await fn(); await load(); } catch (e) { setMsg({ kind: 'error', text: errText(e) }); }
  }

  const row = (o: Occurrence, withChild = false) => (
    <div key={o.id} className="vrow">
      <span className="vpic" aria-hidden="true">{o.picto}</span>
      <span className="vtxt">
        <b>{withChild ? `${nm(o.childName)} — ` : ''}{tr(o.title)}</b>
        <span className="small">
          +{o.coinsPlanned} 🪙{o.offer ? ` ${t('offer.chip', { m: String(o.offer.multiplier).replace('.', ',') })}` : ''} · +{o.xpPlanned} ⚡
          {o.date && withChild ? <span className="dim"> · {formatDate(o.date)}</span> : null}
          {/* Signalée un jour précédent et pas encore validée (Papa, 25 déc. 2026) : elle reste ici, avec sa date. */}
          {!withChild && today && o.date < today ? <b> · 📅 {t('validate.fromDay', { date: formatDate(o.date) })}</b> : null}{o.status === 'rejected' ? <span className="dim"> · {t('occ.status.rejected')}</span> : null}
        </span>
        {o.delegated && o.delegation && <span className="small deleg-note">{t('deleg.fromSibling', { name: o.delegation.fromName })}</span>}
        {menu === o.id && (
          <span className="row" style={{ gap: 6, marginTop: 4 }}>
            <button className="btn ghost small" onClick={() => { setMenu(null); void act(() => api.excuse(o.id)); }}>{t('validate.excuse')}</button>
          </span>
        )}
      </span>
      <button className="round more" aria-label={t('validate.more')} aria-expanded={menu === o.id} onClick={() => setMenu(menu === o.id ? null : o.id)}>⋯</button>
      {o.status !== 'rejected' && <button className="round no" disabled={busy} aria-label={t('validate.reject')} title={t('validate.reject')} onClick={() => { setRejecting([o]); setNote(''); }}>✕</button>}
      <button className="round ok" disabled={busy} aria-label={t('validate.one')} title={t('validate.one')} onClick={() => void doValidate([o])}>✓</button>
    </div>
  );
  const kidColor = (i: number) => ['violet', 'turq', 'rose', 'gold'][i % 4];
  const fold = (key: string, title: string, n: number, pillCls: string, body: ReactNode, warn = false) => (
    <section className="stack" style={{ gap: 10 }}>
      <button className={`fold-head ${warn ? 'warn' : ''}`} aria-expanded={!!open[key] || !!q} onClick={() => setOpen({ ...open, [key]: !open[key] })}>
        <span>{title}</span><span className={`pill ${pillCls}`}>{n}</span><span className="spacer" /><span aria-hidden="true">{open[key] || q ? '▾' : '▸'}</span>
      </button>
      {(open[key] || !!q) && body}
    </section>
  );

  return (
    <div className="stack" style={{ gap: 20 }}>
      <h1>✅ {t('validate.title')}</h1>
      {msg && <Alert kind={msg.kind}>{msg.text}
        {msg.kind === 'ok' && lastDone.length > 0 && (
          <> <button className="btn ghost small" disabled={busy} onClick={() => setUndoing(lastDone)}>{t('validate.undoLast')}</button></>
        )}</Alert>}
      {loaded && all.length === 0 && <div className="card"><p>{t('validate.none')}</p></div>}
      {loaded && all.length + recent.length > 0 && (
        <div className="row" style={{ gap: 8 }}>
          <input className="input" type="search" dir="auto" style={{ flex: 1 }} value={query} placeholder={t('validate.search')}
            aria-label={t('validate.search')} onChange={(e) => setQuery(e.target.value)} />
          {query && <button className="btn ghost small" onClick={() => setQuery('')}>{t('validate.searchClear')}</button>}
        </div>
      )}
      {q && found === 0 && <div className="card"><p className="dim">{t('validate.noMatch', { q: query.trim() })}</p></div>}

      {kids.filter((k) => k.status === 'active').map((k, i) => {
        const mine = shownPending.filter((o) => o.childId === k.id);
        if (q && mine.length === 0) return null; // en recherche : seulement les enfants qui ont un résultat
        return (
          <section key={k.id} className={`card stack vgroup kc-${kidColor(i)}`} style={{ gap: 4 }}>
            <div className="vhead">
              <Avatar profile={k} size={40} />
              <b>{nm(k.firstName)}</b>
              {mine.length > 0 && <span className="pill">{mine.length}</span>}
              <span className="spacer" />
              {mine.length > 1 ? <button className="btn go small" disabled={busy} onClick={() => setConfirm(mine)}>{t('validate.all')}</button>
                : mine.length === 0 ? <span className="dim small">{t('validate.nothingFor')}</span> : null}
            </div>
            {mine.map((o) => row(o))}
          </section>
        );
      })}
      {/* Missions d'un enfant archivé ou inconnu (rare) : affichées à part pour ne rien perdre. */}
      {shownPending.filter((o) => !kids.some((k) => k.status === 'active' && k.id === o.childId)).length > 0 && (
        <section className="card stack vgroup" style={{ gap: 4 }}>
          {shownPending.filter((o) => !kids.some((k) => k.status === 'active' && k.id === o.childId)).map((o) => row(o, true))}
        </section>
      )}

      {shownDeleg.length > 0 && (
        <section className="card stack">
          <h2>{t('deleg.parentTitle')}</h2>
          {shownDeleg.map((d) => (
            <div key={d.id} className="occ-row">
              <span className="stack" style={{ gap: 2, flex: 1 }}>
                <b>{t('deleg.parentRow', { from: d.fromName, to: d.toName, title: tr(d.title) })}</b>
                <span className="dim small">
                  <span className="coin">🪙 {d.coins}</span> · <span className="xp">⚡ {d.xp}</span> · {formatDate(d.date)} · {t(d.status === 'accepted' ? 'deleg.status.accepted' : 'deleg.status.proposed', { to: d.toName })}
                </span>
              </span>
              <button className="btn ghost small" onClick={() => setCancelling(d)}>{t('deleg.cancel')}</button>
            </div>
          ))}
        </section>
      )}

      {shownPenPending.length > 0 && fold('penPending', `⏰ ${t('pen.pendingTitle').replace(' ⏰', '')}`, shownPenPending.length, 'red', (
        <section className="card stack" style={{ borderColor: 'var(--gold)' }}>
          <p className="dim small">{t('pen.pendingHelp')}</p>
          {shownPenPending.map((x) => {
            const val = amounts[x.id] ?? '';
            const n = Number(val);
            const ok = val !== '' && Number.isInteger(n) && n >= 0 && n <= (x.childCoins ?? 0);
            return (
              <div key={x.id} className="occ-row">
                <span className="stack" style={{ gap: 2, flex: 1 }}>
                  <b>{t(x.rank === 1 ? 'pen.row1' : 'pen.row', { child: x.childName, rank: x.rank, title: tr(x.title) })}</b>
                  <span className="dim small">{formatDate(x.date)}{x.others ? ` · ${t('pen.others', { n: x.others })}` : ''} · {t('pen.childHas', { coins: x.childCoins ?? 0 })}</span>
                </span>
                <div className="row" style={{ gap: 6 }}>
                  <input className="input" style={{ width: 80 }} type="number" min={0} max={x.childCoins ?? 0} inputMode="numeric"
                    aria-label={t('pen.amount')} placeholder="🪙" value={val} onChange={(e) => setAmounts((a) => ({ ...a, [x.id]: e.target.value }))} />
                  <button className="btn danger small" disabled={!ok || n === 0} onClick={() => void act(() => api.decidePenalty(x.id, n))}>{t('pen.take')}</button>
                  <button className="btn ghost small" onClick={() => void act(() => api.decidePenalty(x.id, 0))}>{t('pen.none')}</button>
                </div>
              </div>
            );
          })}
        </section>
      ), true)}
      {shownToday.length > 0 && fold('today', `📋 ${t('validate.today')}`, shownToday.length, 'grey', (
        <section className="card stack vgroup" style={{ gap: 4 }}>{shownToday.map((o) => row(o, true))}</section>
      ))}
      {shownPenMonth.length > 0 && fold('month', `🗓️ ${t('pen.monthTitle').replace(' ⏰', '')}`, shownPenMonth.length, 'grey', (
        <section className="card stack">
          {shownPenMonth.map((x) => (
            <div key={x.id} className="occ-row">
              <span className="stack" style={{ gap: 2, flex: 1 }}>
                <b>{t(x.rank === 1 ? 'pen.row1' : 'pen.row', { child: x.childName, rank: x.rank, title: tr(x.title) })}</b>
                <span className="dim small">{formatDate(x.date)}{x.others ? ` · ${t('pen.others', { n: x.others })}` : ''} · {x.status === 'cancelled' ? t('pen.cancelled') : t((x.step === 'coins' || x.step === 'parent') && !x.coinsTaken ? `pen.step.${x.step}None` : `pen.step.${x.step}`, { coins: x.coinsTaken })}</span>
              </span>
              {x.status !== 'cancelled' && <button className="btn ghost small" onClick={() => setExcusing(x)}>{t('validate.excuse')}</button>}
            </div>
          ))}
        </section>
      ))}

      {shownRecent.length > 0 && fold('recent', `↩️ ${t('validate.recentTitle')}`, shownRecent.length, 'grey', (
        <section className="card stack vgroup" style={{ gap: 4 }}>
          <p className="dim small" style={{ margin: 0 }}>{t('validate.recentHelp')}</p>
          {shownRecent.map((o) => (
            <div key={o.id} className="vrow">
              <span className="vpic" aria-hidden="true">{o.picto}</span>
              <span className="vtxt">
                <b>{nm(o.childName)} — {tr(o.title)}</b>
                <span className="small">+{o.coinsAwarded ?? o.coinsPlanned} 🪙 · +{o.xpAwarded ?? o.xpPlanned} ⚡
                  {o.decidedAt ? <span className="dim"> · {t('validate.validatedOn', { date: formatDate(o.decidedAt) })}</span> : null}</span>
              </span>
              <button className="btn ghost small" disabled={busy} onClick={() => setUndoing([o])}>{t('validate.undo')}</button>
            </div>
          ))}
        </section>
      ))}

      {undoing && (
        <Confirm message={undoing.length === 1
          ? t('validate.undoConfirm', { title: tr(undoing[0].title), child: undoing[0].childName, coins: undoing[0].coinsAwarded ?? undoing[0].coinsPlanned, xp: undoing[0].xpAwarded ?? undoing[0].xpPlanned })
          : t('validate.undoConfirmMany', { n: undoing.length })}
          onCancel={() => setUndoing(null)} onConfirm={() => void doUndo(undoing)} />
      )}
      {confirm && (
        <Confirm message={t('validate.confirm', { n: confirm.length, ...totals(confirm) })}
          onCancel={() => setConfirm(null)} onConfirm={() => void doValidate(confirm)} />
      )}
      {excusing && (
        <Confirm message={t(excusing.coinsTaken ? 'pen.excuseConfirmCoins' : 'pen.excuseConfirm', { child: excusing.childName, date: formatDate(excusing.date), coins: excusing.coinsTaken })}
          onCancel={() => setExcusing(null)}
          onConfirm={() => { const x = excusing; setExcusing(null); void act(() => api.excuse(x.occurrenceId)); }} />
      )}
      {cancelling && (
        <Confirm message={t('deleg.cancelConfirm', { from: cancelling.fromName })}
          onCancel={() => setCancelling(null)}
          onConfirm={() => { const d = cancelling; setCancelling(null); void act(() => api.delegationAnswer(d.id, 'cancel')); }} />
      )}
      {rejecting && (
        <div className="modal-backdrop" role="dialog" aria-modal="true">
          <div className="card narrow stack">
            <b>{rejecting.length === 1 ? `${rejecting[0].childName} — ${tr(rejecting[0].title)}` : t('validate.rejectConfirm', { n: rejecting.length })}</b>
            <label className="field"><span>{t('validate.rejectNote')}</span>
              <input className="input" maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} autoFocus /></label>
            <div className="row" style={{ justifyContent: 'flex-end' }}>
              <button className="btn ghost" onClick={() => setRejecting(null)}>{t('common.cancel')}</button>
              <button className="btn danger" onClick={() => { const ids = rejecting.map((o) => o.id); setRejecting(null); void bulk(async () => t('validate.rejected', { n: (await api.rejectMany(ids, note.trim() || undefined)).rejected })); }}>{t('validate.reject')}</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
