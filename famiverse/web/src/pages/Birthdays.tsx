import { useEffect, useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import { api, type Relative, type UpcomingBirthday } from '../api';
import { Alert, Confirm, useErrorText } from '../components/ui';
import { useI18n } from '../i18n';
import { useSession } from '../session';

/**
 * Anniversaires (V1.2) : bandeau de l'accueil (rappels 7 jours avant, pour toute la famille), fête de l'enfant,
 * pièces offertes par les frères et sœurs le jour J ; page des proches pour les parents.
 */
export function BirthdayStrip() {
  const { nm, t, formatDate } = useI18n();
  const { user, refresh } = useSession();
  const errText = useErrorText();
  const [list, setList] = useState<UpcomingBirthday[]>([]);
  const [giftTo, setGiftTo] = useState<UpcomingBirthday | null>(null);
  const [coins, setCoins] = useState('5');
  const [message, setMessage] = useState('');
  const [msg, setMsg] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const load = () => api.birthdays().then((r) => setList(r.upcoming)).catch(() => undefined);
  useEffect(() => { void load().then(() => refresh()); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  if (!user || (!list.length && !msg)) return null;
  const mine = list.find((b) => b.userId === user.id && b.inDays === 0);
  const others = list.filter((b) => b !== mine);
  const who = (b: UpcomingBirthday) => (b.relation ? `${nm(b.name)} (${b.relation})` : nm(b.name));

  async function give(e: FormEvent) {
    e.preventDefault();
    if (!giftTo) return;
    setMsg(null);
    try {
      await api.birthdayGift({ toChildId: giftTo.userId!, coins: Number(coins), ...(message.trim() ? { message: message.trim() } : {}) });
      setMsg({ kind: 'ok', text: t('bday.giftSent', { name: giftTo.name, coins: Number(coins) }) });
      setGiftTo(null); setMessage(''); await refresh();
    } catch (err) { setMsg({ kind: 'error', text: errText(err) }); }
  }

  return (
    <section className="stack" style={{ gap: 10 }}>
      {mine && (
        <div className="card bday-hero stack" style={{ gap: 6 }}>
          <b style={{ fontSize: '1.4rem' }}>🎂 {t('bday.mineTitle', { name: user.firstName })}</b>
          <span>{t('bday.mineGift', { coins: 50, xp: 100 })}</span>
          <span className="small">{t('bday.mineRest')}</span>
        </div>
      )}
      {others.length > 0 && (
        <div className="card stack" style={{ gap: 8 }}>
          <b>🎂 {t('bday.upcoming')}</b>
          {others.map((b) => (
            <div key={b.key} className="row" style={{ justifyContent: 'space-between', gap: 8 }}>
              <span>
                {b.inDays === 0 ? <b>🎉 {t('bday.today', { name: who(b) })}</b>
                  : t(b.inDays === 1 ? 'bday.tomorrow' : 'bday.inDays', { name: who(b), n: b.inDays, date: formatDate(b.date) })}
                {b.age ? <span className="dim small"> · {t('bday.age', { n: b.age })}</span> : null}
              </span>
              {user.role === 'child' && b.isChild && b.inDays === 0 && b.userId !== user.id && (
                <button className="btn gold small" onClick={() => { setGiftTo(b); setMsg(null); }}>🎁 {t('bday.offer')}</button>
              )}
            </div>
          ))}
        </div>
      )}
      <Alert kind={msg?.kind ?? 'ok'}>{msg?.text}</Alert>
      {giftTo && (
        <div className="modal-backdrop" role="dialog" aria-modal="true">
          <form className="card narrow stack" onSubmit={give}>
            <b>🎁 {t('bday.offerTitle', { name: giftTo.name })}</b>
            <label className="field"><span>{t('bday.coins', { n: user.balance?.coins ?? 0 })}</span>
              <input className="input" type="number" min={1} max={user.balance?.coins ?? 1} required value={coins} onChange={(e) => setCoins(e.target.value)} /></label>
            <label className="field"><span>{t('bday.message')}</span>
              <input className="input" dir="auto" maxLength={200} value={message} placeholder={t('bday.messagePh')} onChange={(e) => setMessage(e.target.value)} /></label>
            <div className="row" style={{ justifyContent: 'flex-end' }}>
              <button type="button" className="btn ghost" onClick={() => setGiftTo(null)}>{t('common.cancel')}</button>
              <button className="btn gold">{t('bday.send')}</button>
            </div>
          </form>
        </div>
      )}
    </section>
  );
}

const MONTHS = Array.from({ length: 12 }, (_, i) => i + 1);
const empty = { name: '', relation: '', month: 1, day: 1, year: '' };

/** Page des parents : anniversaires des proches (grands-parents, oncles, cousins… et les parents eux-mêmes). */
export function BirthdaysPage() {
  const { t, locale } = useI18n();
  const errText = useErrorText();
  const [list, setList] = useState<Relative[] | null>(null);
  const [f, setF] = useState(empty);
  const [editing, setEditing] = useState<number | null>(null);
  const [remove, setRemove] = useState<Relative | null>(null);
  const [msg, setMsg] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const load = () => api.birthdays().then((r) => setList(r.relatives)).catch((e) => setMsg({ kind: 'error', text: errText(e) }));
  useEffect(() => { void load(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const monthName = (m: number) => new Intl.DateTimeFormat(locale === 'ar' ? 'ar-MA' : 'fr-FR', { month: 'long' }).format(new Date(Date.UTC(2000, m - 1, 1)));

  async function save(e: FormEvent) {
    e.preventDefault();
    setMsg(null);
    const body = { name: f.name.trim(), relation: f.relation.trim() || null, month: f.month, day: f.day, year: f.year ? Number(f.year) : null };
    try {
      if (editing) await api.updateRelative(editing, body); else await api.createRelative(body);
      setMsg({ kind: 'ok', text: t('bday.saved') }); setF(empty); setEditing(null); await load();
    } catch (err) { setMsg({ kind: 'error', text: errText(err) }); }
  }

  return (
    <div className="stack" style={{ gap: 16 }}>
      <div className="row"><Link className="btn ghost small" to="/">{t('common.back')}</Link><h1 style={{ margin: 0 }}>🎂 {t('bday.title')}</h1></div>
      <p className="dim" style={{ margin: 0 }}>{t('bday.help')}</p>
      <Alert kind={msg?.kind ?? 'ok'}>{msg?.text}</Alert>
      <form className="card stack" onSubmit={save}>
        <h2 style={{ margin: 0 }}>{editing ? t('bday.edit') : t('bday.add')}</h2>
        <div className="grid2">
          <label className="field"><span>{t('bday.name')}</span>
            <input className="input" dir="auto" required maxLength={60} value={f.name} placeholder={t('bday.namePh')} onChange={(e) => setF({ ...f, name: e.target.value })} /></label>
          <label className="field"><span>{t('bday.relation')}</span>
            <input className="input" dir="auto" maxLength={60} value={f.relation} placeholder={t('bday.relationPh')} onChange={(e) => setF({ ...f, relation: e.target.value })} /></label>
          <label className="field"><span>{t('bday.day')}</span>
            <select className="input" value={f.day} onChange={(e) => setF({ ...f, day: Number(e.target.value) })}>
              {Array.from({ length: 31 }, (_, i) => i + 1).map((d) => <option key={d} value={d}>{d}</option>)}
            </select></label>
          <label className="field"><span>{t('bday.month')}</span>
            <select className="input" value={f.month} onChange={(e) => setF({ ...f, month: Number(e.target.value) })}>
              {MONTHS.map((m) => <option key={m} value={m}>{monthName(m)}</option>)}
            </select></label>
          <label className="field"><span>{t('bday.year')}</span>
            <input className="input" type="number" min={1900} max={2100} value={f.year} placeholder={t('bday.yearPh')} onChange={(e) => setF({ ...f, year: e.target.value })} /></label>
        </div>
        <div className="row">
          <button className="btn gold">{editing ? t('common.save') : t('bday.addBtn')}</button>
          {editing && <button type="button" className="btn ghost" onClick={() => { setEditing(null); setF(empty); }}>{t('common.cancel')}</button>}
        </div>
      </form>
      <section className="card stack">
        <h2 style={{ margin: 0 }}>{t('bday.list')}</h2>
        {list?.length === 0 && <p className="dim">{t('bday.none')}</p>}
        {list?.map((r) => (
          <div key={r.id} className="row" style={{ justifyContent: 'space-between', gap: 8 }}>
            <span><b>{r.name}</b>{r.relation ? <span className="dim"> · {r.relation}</span> : null}
              <span className="small"> · {r.day} {monthName(r.month)}{r.year ? ` ${r.year}` : ''}</span></span>
            <span className="row" style={{ gap: 6 }}>
              <button className="btn ghost small" onClick={() => { setEditing(r.id); setF({ name: r.name, relation: r.relation ?? '', month: r.month, day: r.day, year: r.year ? String(r.year) : '' }); }}>{t('bday.editBtn')}</button>
              <button className="btn ghost small" onClick={() => setRemove(r)}>{t('bday.remove')}</button>
            </span>
          </div>
        ))}
      </section>
      {remove && <Confirm message={t('bday.removeConfirm', { name: remove.name })} onCancel={() => setRemove(null)}
        onConfirm={() => { const r = remove; setRemove(null); void api.archiveRelative(r.id).then(load).catch((e) => setMsg({ kind: 'error', text: errText(e) })); }} />}
    </div>
  );
}
