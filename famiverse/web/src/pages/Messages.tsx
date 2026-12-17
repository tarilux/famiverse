import { useEffect, useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import { api, type Message, type Profile } from '../api';
import { Alert, Avatar, Confirm, useErrorText } from '../components/ui';
import { useI18n } from '../i18n';
import { useSession } from '../session';
import { useNotificationCount } from './Notifications';

function useWhen() {
  const { locale } = useI18n();
  return (iso: string) => new Intl.DateTimeFormat(locale === 'ar' ? 'ar-MA-u-nu-latn' : 'fr-FR', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(iso));
}

export function MessagesPage() {
  const { user } = useSession();
  return user?.role === 'parent' ? <ParentMessages /> : <ChildMessages />;
}

// ===================================================================== Parents
function ParentMessages() {
  const { nm, t, formatDate } = useI18n();
  const errText = useErrorText();
  const when = useWhen();
  const [kids, setKids] = useState<Profile[]>([]);
  const [list, setList] = useState<Message[]>([]);
  const [f, setF] = useState({ to: 'all', content: '', expiresOn: '' });
  const [msg, setMsg] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const [withdraw, setWithdraw] = useState<number | null>(null);
  const [today, setToday] = useState('');
  const load = async () => {
    try {
      const [c, m, o] = await Promise.all([api.children(), api.messages(), api.occurrences()]);
      setKids(c.children.filter((k) => k.status !== 'archived')); setList(m.messages); setToday(o.today);
    } catch (e) { setMsg({ kind: 'error', text: errText(e) }); }
  };
  useEffect(() => { void load(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  async function send(e: FormEvent) {
    e.preventDefault();
    setMsg(null);
    if (!f.content.trim()) return setMsg({ kind: 'error', text: t('msg.contentRequired') });
    try {
      await api.sendMessage({ content: f.content.trim(), toAll: f.to === 'all', childId: f.to === 'all' ? null : Number(f.to), expiresOn: f.expiresOn || null });
      setF({ ...f, content: '', expiresOn: '' });
      setMsg({ kind: 'ok', text: t('msg.sent') });
      await load();
    } catch (err) { setMsg({ kind: 'error', text: errText(err) }); }
  }

  return (
    <div className="stack" style={{ gap: 20 }}>
      <h1>✉️ {t('msg.title')}</h1>
      <form className="card stack" onSubmit={send}>
        <h2 style={{ margin: 0 }}>{t('msg.write')}</h2>
        <div className="field"><span className="dim">{t('msg.to')}</span>
          <div className="row">
            <button type="button" className={`pick-child ${f.to === 'all' ? 'selected' : ''}`} aria-pressed={f.to === 'all'} onClick={() => setF({ ...f, to: 'all' })}>
              👨‍👩‍👧‍👦 {t('msg.toAll')}</button>
            {kids.map((k) => (
              <button key={k.id} type="button" className={`pick-child ${f.to === String(k.id) ? 'selected' : ''}`} aria-pressed={f.to === String(k.id)}
                onClick={() => setF({ ...f, to: String(k.id) })}><Avatar profile={k} size={28} /> {nm(k.firstName)}</button>
            ))}
          </div>
        </div>
        <label className="field"><span>{t('msg.content')}</span>
          <textarea className="input" rows={3} maxLength={1000} value={f.content} onChange={(e) => setF({ ...f, content: e.target.value })} /></label>
        <label className="field" style={{ maxWidth: 260 }}><span>{t('msg.expires')}</span>
          <input className="input" type="date" min={today} value={f.expiresOn} onChange={(e) => setF({ ...f, expiresOn: e.target.value })} /></label>
        {msg && <Alert kind={msg.kind}>{msg.text}</Alert>}
        <div><button className="btn gold">{t('msg.send')}</button></div>
      </form>

      <section className="card stack">
        <h2 style={{ margin: 0 }}>{t('msg.history')}</h2>
        {list.length === 0 && <p className="dim">{t('msg.none')}</p>}
        {list.map((m) => (
          <div key={m.id} className="occ-row" style={{ opacity: m.expired ? 0.55 : 1 }}>
            <div className="stack" style={{ gap: 4, flex: 1, minWidth: 220 }}>
              <span className="dim small">
                {t('msg.from', { name: m.author })} <span className="flip">→</span> {m.toAll ? t('msg.toAll') : m.recipients?.map((r) => nm(r.name)).join(', ')} · <bdi>{when(m.createdAt)}</bdi>
                {m.expiresOn ? ` · ${m.expired ? t('msg.withdrawn') : t('msg.until', { date: formatDate(m.expiresOn) })}` : ''}
              </span>
              <span className="msg-text">{m.content}</span>
              <span className="small">
                {m.recipients?.map((r) => (
                  <span key={r.childId} className={`chip ${r.readAt ? 'ok' : ''}`} style={{ marginInlineEnd: 6 }}>
                    {nm(r.name)} : {r.readAt ? `✓ ${t('msg.read')}` : t('msg.notRead')}
                  </span>
                ))}
              </span>
            </div>
            {!m.expired && <button type="button" className="btn ghost small" onClick={() => setWithdraw(m.id)}>{t('msg.withdraw')}</button>}
          </div>
        ))}
      </section>
      {withdraw !== null && (
        <Confirm message={t('msg.confirmWithdraw')} onCancel={() => setWithdraw(null)}
          onConfirm={() => { const id = withdraw; setWithdraw(null); api.withdrawMessage(id).then(load).catch((e) => setMsg({ kind: 'error', text: errText(e) })); }} />
      )}
    </div>
  );
}

// ===================================================================== Enfants
function MessageItem({ m, onRead }: { m: Message; onRead: (id: number) => void }) {
  const { t } = useI18n();
  const when = useWhen();
  return (
    <div className={`card msg-card ${m.read ? '' : 'unread'}`}>
      <span className="dim small">💌 {t('msg.from', { name: m.author })} · <bdi>{when(m.createdAt)}</bdi></span>
      <span className="msg-text">{m.content}</span>
      {!m.read && <div><button type="button" className="btn gold small" onClick={() => onRead(m.id)}>{t('msg.markRead')}</button></div>}
    </div>
  );
}

function ChildMessages() {
  const { t } = useI18n();
  const errText = useErrorText();
  const [list, setList] = useState<Message[] | null>(null);
  const [error, setError] = useState('');
  const { refresh } = useNotificationCount();
  const load = () => api.messages().then((r) => setList(r.messages)).catch((e) => setError(errText(e)));
  useEffect(() => { void load(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const read = (id: number) => { api.readMessage(id).then(() => { refresh(); return load(); }).catch((e) => setError(errText(e))); };
  return (
    <div className="stack" style={{ gap: 16 }}>
      <div className="row"><Link className="btn ghost small" to="/">{t('common.back')}</Link><h1 style={{ margin: 0 }}>💌 {t('msg.myMessages')}</h1></div>
      <Alert kind="error">{error}</Alert>
      {list?.length === 0 && <div className="card"><p className="dim">{t('msg.childNone')}</p></div>}
      {list?.map((m) => <MessageItem key={m.id} m={m} onRead={read} />)}
    </div>
  );
}

/** Sur l'accueil de l'enfant : les messages non lus (ou le dernier), avec lien vers tous les messages. */
export function ChildMessagesCard() {
  const { t } = useI18n();
  const [list, setList] = useState<Message[]>([]);
  const { refresh } = useNotificationCount();
  const load = () => api.messages().then((r) => setList(r.messages)).catch(() => undefined);
  useEffect(() => { void load(); }, []);
  if (!list.length) return null;
  const unread = list.filter((m) => !m.read);
  const show = unread.length ? unread.slice(0, 3) : list.slice(0, 1);
  return (
    <section className="stack">
      <h2>💌 {t('msg.myMessages')}</h2>
      {show.map((m) => <MessageItem key={m.id} m={m} onRead={(id) => { api.readMessage(id).then(() => { refresh(); return load(); }).catch(() => undefined); }} />)}
      <div><Link className="btn ghost small" to="/messages">{t('msg.seeAll')}</Link></div>
    </section>
  );
}
