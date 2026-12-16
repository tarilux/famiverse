import { useCallback, useEffect, useState } from 'react';
import { api, type Delegation, type Occurrence, type Penalty } from '../api';
import { Alert, Confirm, useErrorText } from '../components/ui';
import { useI18n } from '../i18n';

/** Écran de validation : missions signalées par les enfants + missions du jour non signalées. */
export function Validate() {
  const { t, tr, formatDate } = useI18n();
  const errText = useErrorText();
  const [pending, setPending] = useState<Occurrence[]>([]);
  const [todayOpen, setTodayOpen] = useState<Occurrence[]>([]);
  const [sel, setSel] = useState<Set<number>>(new Set());
  const [msg, setMsg] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const [confirm, setConfirm] = useState(false);
  const [rejecting, setRejecting] = useState<Occurrence[] | null>(null);
  const [excusingMany, setExcusingMany] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');
  const [loaded, setLoaded] = useState(false);
  const [delegations, setDelegations] = useState<Delegation[]>([]);
  const [cancelling, setCancelling] = useState<Delegation | null>(null);
  const [penalties, setPenalties] = useState<{ month: Penalty[]; pending: Penalty[] }>({ month: [], pending: [] });
  const [amounts, setAmounts] = useState<Record<number, string>>({});
  const [excusing, setExcusing] = useState<Penalty | null>(null);

  const load = useCallback(async () => {
    try {
      const [p, today, d, pen] = await Promise.all([api.pending(), api.occurrences(), api.delegations(), api.penalties()]);
      setPending(p.occurrences);
      setPenalties({ month: pen.penalties.filter((x) => x.status !== 'pending_parent'), pending: pen.pending });
      setDelegations(d.delegations ?? []);
      setTodayOpen(today.occurrences.filter((o) => o.status === 'planned' || o.status === 'rejected'));
      setSel(new Set(p.occurrences.map((o) => o.id)));
      setLoaded(true);
    } catch (e) { setMsg({ kind: 'error', text: errText(e) }); }
  }, [errText]);
  useEffect(() => { void load(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const all = [...pending, ...todayOpen];
  const chosen = all.filter((o) => sel.has(o.id));
  const rejectable = chosen.filter((o) => o.status !== 'rejected'); // déjà « à refaire » : rien à refuser
  const totals = chosen.reduce((a, o) => ({ coins: a.coins + o.coinsPlanned, xp: a.xp + o.xpPlanned }), { coins: 0, xp: 0 });
  const toggle = (id: number) => setSel((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });

  async function doValidate() {
    setConfirm(false);
    try {
      const r = await api.validate(chosen.map((o) => o.id));
      setMsg({ kind: 'ok', text: t('validate.done', { n: r.validated }) });
      await load();
    } catch (e) { setMsg({ kind: 'error', text: errText(e) }); await load(); }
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

  const row = (o: Occurrence) => (
    <div key={o.id} className="occ-row">
      <label className="check" style={{ flex: 1 }}>
        <input type="checkbox" checked={sel.has(o.id)} onChange={() => toggle(o.id)} />
        <span className="stack" style={{ gap: 2 }}>
          <b>{o.childName} — {tr(o.title)}</b>
          <span className="dim small">
            <span className="coin">🪙 {o.coinsPlanned}</span>{o.offer ? ` ${t('offer.chip', { m: String(o.offer.multiplier).replace('.', ',') })}` : ''} · <span className="xp">⚡ {o.xpPlanned}</span>
            {o.date ? ` · ${formatDate(o.date)}` : ''}{o.status === 'rejected' ? ` · ${t('occ.status.rejected')}` : ''}
          </span>
          {o.delegated && o.delegation && <span className="small deleg-note">{t('deleg.fromSibling', { name: o.delegation.fromName })}</span>}
        </span>
      </label>
      <div className="row" style={{ gap: 6 }}>
        <button className="btn ghost small" onClick={() => { setRejecting([o]); setNote(''); }}>{t('validate.reject')}</button>
        <button className="btn ghost small" onClick={() => void act(() => api.excuse(o.id))}>{t('validate.excuse')}</button>
      </div>
    </div>
  );

  return (
    <div className="stack" style={{ gap: 20 }}>
      <h1>{t('validate.title')}</h1>
      {msg && <Alert kind={msg.kind}>{msg.text}</Alert>}
      {loaded && all.length === 0 && <div className="card"><p>{t('validate.none')}</p></div>}

      {penalties.pending.length > 0 && (
        <section className="card stack" style={{ borderColor: 'var(--gold)' }}>
          <h2>{t('pen.pendingTitle')}</h2>
          <p className="dim small">{t('pen.pendingHelp')}</p>
          {penalties.pending.map((x) => {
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
      )}

      {delegations.length > 0 && (
        <section className="card stack">
          <h2>{t('deleg.parentTitle')}</h2>
          {delegations.map((d) => (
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

      {pending.length > 0 && (
        <section className="card stack">
          <h2>{t('validate.submitted')}</h2>
          {pending.map(row)}
        </section>
      )}
      {todayOpen.length > 0 && (
        <section className="card stack">
          <h2>{t('validate.today')}</h2>
          {todayOpen.map(row)}
        </section>
      )}

      {penalties.month.length > 0 && (
        <section className="card stack">
          <h2>{t('pen.monthTitle')}</h2>
          {penalties.month.map((x) => (
            <div key={x.id} className="occ-row">
              <span className="stack" style={{ gap: 2, flex: 1 }}>
                <b>{t(x.rank === 1 ? 'pen.row1' : 'pen.row', { child: x.childName, rank: x.rank, title: tr(x.title) })}</b>
                <span className="dim small">{formatDate(x.date)}{x.others ? ` · ${t('pen.others', { n: x.others })}` : ''} · {x.status === 'cancelled' ? t('pen.cancelled') : t((x.step === 'coins' || x.step === 'parent') && !x.coinsTaken ? `pen.step.${x.step}None` : `pen.step.${x.step}`, { coins: x.coinsTaken })}</span>
              </span>
              {x.status !== 'cancelled' && <button className="btn ghost small" onClick={() => setExcusing(x)}>{t('validate.excuse')}</button>}
            </div>
          ))}
        </section>
      )}

      {all.length > 0 && (
        <div className="sticky-actions row">
          <div className="row" style={{ gap: 6 }}>
            {chosen.length < all.length && <button className="btn ghost small" onClick={() => setSel(new Set(all.map((o) => o.id)))}>{t('validate.selectAll')}</button>}
            {chosen.length > 0 && <button className="btn ghost small" onClick={() => setSel(new Set())}>{t('validate.selectNone')}</button>}
          </div>
          {chosen.length > 0 && (
            <div className="row" style={{ gap: 6 }}>
              <button className="btn ghost small" disabled={busy || !rejectable.length} onClick={() => { setRejecting(rejectable); setNote(''); }}>{t('validate.rejectSelected', { n: rejectable.length })}</button>
              <button className="btn ghost small" disabled={busy} onClick={() => setExcusingMany(true)}>{t('validate.excuseSelected', { n: chosen.length })}</button>
              <button className="btn gold small" disabled={busy} onClick={() => setConfirm(true)}>{t('validate.selected', { n: chosen.length })}</button>
            </div>
          )}
        </div>
      )}

      {confirm && (
        <Confirm message={t('validate.confirm', { n: chosen.length, coins: totals.coins, xp: totals.xp })}
          onCancel={() => setConfirm(false)} onConfirm={() => void doValidate()} />
      )}
      {excusingMany && (
        <Confirm message={t('validate.excuseConfirm', { n: chosen.length })} onCancel={() => setExcusingMany(false)}
          onConfirm={() => { const ids = chosen.map((o) => o.id); setExcusingMany(false); void bulk(async () => t('validate.excused', { n: (await api.excuseMany(ids)).excused })); }} />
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
