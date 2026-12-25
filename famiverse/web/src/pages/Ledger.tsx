import { useEffect, useState, type FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router';
import { api, type LedgerEntry, type Profile } from '../api';
import { Alert, Confirm, useErrorText } from '../components/ui';
import { useI18n } from '../i18n';
import { useSession } from '../session';
import { ActivityFeed } from './Activity';

/** Motifs écrits par FAMIVERSE : déjà dits dans le libellé, jamais affichés tels quels. */
const SYSTEM_REASONS = ['validation_undo', 'penalty_cancelled', 'penalty_recount', 'goal', 'goal_refund', 'birthday', 'gift', 'character'];

type Filter = 'all' | 'coins' | 'xp';

/** Historique des pièces et de l'XP d'un enfant. Les parents peuvent annuler un ajustement (mouvement inverse). */
export function LedgerHistory({ childId, canCorrect = false, reloadKey = 0, onChanged }: {
  childId: number; canCorrect?: boolean; reloadKey?: number; onChanged?: () => void;
}) {
  const { t, tr, locale } = useI18n();
  const errText = useErrorText();
  const [filter, setFilter] = useState<Filter>('all');
  const [entries, setEntries] = useState<LedgerEntry[] | null>(null);
  const [more, setMore] = useState(false);
  const [error, setError] = useState('');
  const [cancelId, setCancelId] = useState<number | null>(null);
  const [reason, setReason] = useState('');

  const load = async (before?: number) => {
    setError('');
    try {
      const r = await api.ledger({ childId, currency: filter === 'all' ? undefined : filter, before, limit: 30 });
      setEntries((prev) => (before && prev ? [...prev, ...r.entries] : r.entries));
      setMore(r.more);
    } catch (e) { setError(errText(e)); }
  };
  useEffect(() => { setEntries(null); void load(); }, [childId, filter, reloadKey]); // eslint-disable-line react-hooks/exhaustive-deps

  async function cancel(e: FormEvent) {
    e.preventDefault();
    if (!cancelId) return;
    if (!reason.trim()) return setError(t('ledger.reasonRequired'));
    try {
      await api.correctEntry(cancelId, reason.trim());
      setCancelId(null); setReason('');
      await load();
      onChanged?.();
    } catch (err) { setError(errText(err)); }
  }

  const when = (iso: string) => new Intl.DateTimeFormat(locale === 'ar' ? 'ar-MA-u-nu-latn' : 'fr-FR', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(iso));
  const label = (e: LedgerEntry) => {
    if (e.reason === 'birthday' && e.sourceType === 'badge') return t('bday.ledgerBonus');
    if (e.gift) return e.direction === 'credit' ? t('bday.ledgerGiftFrom', { name: e.gift.fromName }) : t('bday.ledgerGiftTo', { name: e.gift.toName });
    if (e.sourceType === 'occurrence' && e.reason === 'penalty') return t('ledger.penalty', { title: e.title ? tr(e.title) : '' });
    if (e.sourceType === 'correction' && e.reason === 'validation_undo') return t('ledger.validationUndo', { title: e.title ? tr(e.title) : '' });
    if (e.sourceType === 'correction' && e.reason === 'penalty_recount') return t('ledger.penaltyRecount');
    if (e.sourceType === 'correction' && e.reason === 'penalty_cancelled') return t('ledger.penaltyCancelled');
    if (e.reason === 'character' && e.sourceType === 'reward_request') return t('ledger.character');
    if (e.reason === 'goal' && e.sourceType === 'reward_request') return t('ledger.goal', { title: e.title ? tr(e.title) : '' });
    if (e.reason === 'goal_refund' && e.sourceType === 'correction') return t('ledger.goalRefund', { title: e.title ? tr(e.title) : '' });
    if (e.sourceType === 'occurrence' && e.title) return tr(e.title);
    return t(`ledger.src.${e.sourceType}`);
  };

  return (
    <section className="card stack">
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <h2 style={{ margin: 0 }}>{t('ledger.history')}</h2>
        <div className="segmented">
          {(['all', 'coins', 'xp'] as const).map((f) => (
            <button key={f} type="button" className={filter === f ? 'on' : ''} onClick={() => setFilter(f)}>{t(`ledger.${f}`)}</button>
          ))}
        </div>
      </div>
      <Alert kind="error">{error}</Alert>
      {entries?.length === 0 && <p className="dim">{t('ledger.none')}</p>}
      <div className="stack" style={{ gap: 0 }}>
        {entries?.map((e) => (
          <div key={e.id} className={`ledger-row ${e.correctedBy ? 'corrected' : ''}`}>
            <span className={`ledger-amount ${e.direction} ${e.currency}`}>
              {e.direction === 'credit' ? '+' : '−'}{e.amount} {e.currency === 'coins' ? '🪙' : '⚡'}
            </span>
            <div className="stack" style={{ gap: 2, flex: 1, minWidth: 0 }}>
              <b>{label(e)}</b>
              {e.reason && e.sourceType !== 'occurrence' && !SYSTEM_REASONS.includes(e.reason) && <span className="small">« {e.reason} »</span>}
              {e.gift?.message && <span className="small">💌 « {e.gift.message} »</span>}
              <span className="dim small">{when(e.createdAt)}{e.actorName ? ` · ${t('ledger.by', { name: e.actorName })}` : ''}</span>
            </div>
            {e.correctedBy && <span className="chip">{t('ledger.corrected')}</span>}
            {canCorrect && e.sourceType === 'adjustment' && !e.gift && !e.correctedBy && cancelId !== e.id && (
              <button type="button" className="btn ghost small" onClick={() => { setCancelId(e.id); setReason(''); }}>{t('ledger.cancel')}</button>
            )}
            {cancelId === e.id && (
              <form className="stack" style={{ width: '100%' }} onSubmit={cancel}>
                <span className="dim small">{t('ledger.cancelHelp')}</span>
                <input className="input" autoFocus maxLength={300} aria-label={t('ledger.cancelReason')} placeholder={t('ledger.cancelReason')} value={reason} onChange={(ev) => setReason(ev.target.value)} />
                <div className="row">
                  <button className="btn danger small">{t('ledger.cancelConfirm')}</button>
                  <button type="button" className="btn ghost small" onClick={() => setCancelId(null)}>{t('common.cancel')}</button>
                </div>
              </form>
            )}
          </div>
        ))}
      </div>
      {more && entries && <button type="button" className="btn ghost" onClick={() => void load(entries[entries.length - 1].id)}>{t('ledger.more')}</button>}
    </section>
  );
}

/** Ajout ou retrait manuel de pièces et/ou d'XP par un parent, avec motif obligatoire et confirmation. */
export function AdjustCard({ child, onDone }: { child: Profile; onDone: () => void }) {
  const { t } = useI18n();
  const errText = useErrorText();
  const empty = { direction: 'credit' as 'credit' | 'debit', coins: '', xp: '', reason: '' };
  const [f, setF] = useState(empty);
  const [ask, setAsk] = useState(false);
  const [msg, setMsg] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const coins = Number(f.coins) || 0, xp = Number(f.xp) || 0;

  function check(e: FormEvent) {
    e.preventDefault();
    setMsg(null);
    if (!coins && !xp) return setMsg({ kind: 'error', text: t('ledger.amountRequired') });
    if (!f.reason.trim()) return setMsg({ kind: 'error', text: t('ledger.reasonRequired') });
    setAsk(true);
  }
  async function apply() {
    setAsk(false);
    try {
      await api.adjust(child.id, { direction: f.direction, coins, xp, reason: f.reason.trim() });
      setF(empty);
      setMsg({ kind: 'ok', text: t('ledger.done') });
      onDone();
    } catch (e) { setMsg({ kind: 'error', text: errText(e) }); }
  }
  const num = (v: string) => v.replace(/\D/g, '').slice(0, 6);

  return (
    <form className="card stack" onSubmit={check}>
      <h2 style={{ margin: 0 }}>{t('ledger.adjust')}</h2>
      <div className="segmented">
        <button type="button" className={f.direction === 'credit' ? 'on' : ''} onClick={() => setF({ ...f, direction: 'credit' })}>➕ {t('ledger.add')}</button>
        <button type="button" className={f.direction === 'debit' ? 'on' : ''} onClick={() => setF({ ...f, direction: 'debit' })}>➖ {t('ledger.remove')}</button>
      </div>
      <div className="grid2">
        <label className="field"><span>🪙 {t('ledger.coins')}</span>
          <input className="input" inputMode="numeric" value={f.coins} placeholder="0" onChange={(e) => setF({ ...f, coins: num(e.target.value) })} /></label>
        <label className="field"><span>⚡ {t('ledger.xp')}</span>
          <input className="input" inputMode="numeric" value={f.xp} placeholder="0" onChange={(e) => setF({ ...f, xp: num(e.target.value) })} /></label>
      </div>
      <label className="field"><span>{t('ledger.reason')}</span>
        <input className="input" maxLength={300} value={f.reason} onChange={(e) => setF({ ...f, reason: e.target.value })} /></label>
      <span className="dim small">{t('ledger.reasonHelp')}</span>
      {msg && <Alert kind={msg.kind}>{msg.text}</Alert>}
      <div><button className={`btn ${f.direction === 'credit' ? 'gold' : 'danger'}`}>{t('ledger.apply')}</button></div>
      {ask && (
        <Confirm
          message={t(f.direction === 'credit' ? 'ledger.confirmAdd' : 'ledger.confirmRemove', { coins, xp, name: child.firstName, reason: f.reason.trim() })}
          onCancel={() => setAsk(false)} onConfirm={() => void apply()} />
      )}
    </form>
  );
}

/** Page « Mon historique » de l'enfant. */
export function MyHistory() {
  const { t } = useI18n();
  const { user, refresh } = useSession();
  const [earned, setEarned] = useState<number | null>(null);
  const [params, setParams] = useSearchParams();
  const view = params.get('vue') === 'pieces' ? 'coins' : 'activity';
  useEffect(() => { void refresh(); api.ledger({ limit: 1 }).then((r) => setEarned(r.balance.coinsEarnedTotal)).catch(() => undefined); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  if (!user) return null;
  return (
    <div className="stack" style={{ gap: 20 }}>
      <div className="row"><Link className="btn ghost small" to="/">{t('common.back')}</Link><h1 style={{ margin: 0 }}>{t('ledger.myHistory')}</h1></div>
      <div className="segmented">
        <button type="button" className={view === 'activity' ? 'on' : ''} onClick={() => setParams({}, { replace: true })}>{t('act.myActivity')}</button>
        <button type="button" className={view === 'coins' ? 'on' : ''} onClick={() => setParams({ vue: 'pieces' }, { replace: true })}>{t('act.myCoins')}</button>
      </div>
      {view === 'activity' ? <ActivityFeed /> : (
        <>
          <div className="row">
            <div className="stat"><b className="coin">🪙 {user.balance?.coins ?? 0}</b><span>{t('child.coins')}</span></div>
            <div className="stat"><b className="xp">⚡ {user.balance?.xp ?? 0}</b><span>{t('child.xp')}</span></div>
          </div>
          {earned !== null && <span className="dim">{t('ledger.earnedTotal', { n: earned })}</span>}
          <LedgerHistory childId={user.id} />
        </>
      )}
    </div>
  );
}
