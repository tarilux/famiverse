import { useEffect, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router';
import { api, type GuestChildIn, type GuestOverview, type GuestOverviewChild, type GuestStay, type GuestTicket, type Profile } from '../api';
import { Logo } from '../components/Logo';
import { Alert, Avatar, AvatarPicker, Confirm, LanguageSwitch, useErrorText } from '../components/ui';
import { useI18n, type Locale } from '../i18n';
import { refreshNames } from '../names';
import { useSession } from '../session';
import { LevelCard } from './Home';

/**
 * Enfants et parents invités (décisions de Papa, 19 déc. 2026) : les administrateurs créent le séjour (dates de début et de fin),
 * l'enfant invité participe comme les autres ; le parent invité suit et valide seulement ses enfants ;
 * ticket « Bravo » avant le départ ; tout est effacé un mois après.
 * Frères et sœurs (Papa, 20 déc. 2026) : un séjour peut compter plusieurs enfants, aux mêmes dates, avec un seul parent ;
 * chacun son enfant modèle et son ticket ; on peut ajouter un frère ou une sœur ensuite.
 */
const TICKETS: GuestTicket[] = ['morning', 'evening', 'manual'];
const fmt = (d: string, locale: Locale) =>
  new Intl.DateTimeFormat(locale === 'ar' ? 'ar-MA-u-nu-latn' : 'fr-FR', { weekday: 'short', day: 'numeric', month: 'long', timeZone: 'UTC' }).format(new Date(`${d}T12:00:00Z`));
const digits = (v: string) => v.replace(/\D/g, '').slice(0, 6);

/** Section « Invités » de la page Famille (administrateurs). */
export function GuestsSection({ onChange }: { onChange?: () => void }) {
  const { t, nm, locale } = useI18n();
  const navigate = useNavigate();
  const errText = useErrorText();
  const [stays, setStays] = useState<GuestStay[] | null>(null);
  const [today, setToday] = useState('');
  const [adding, setAdding] = useState(false);
  const [editDates, setEditDates] = useState<{ id: number; from: string; to: string } | null>(null);
  const [addParent, setAddParent] = useState<{ id: number; firstName: string; pin: string } | null>(null);
  const [sibling, setSibling] = useState<number | null>(null);
  const [erase, setErase] = useState<GuestStay | null>(null);
  const [msg, setMsg] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const [kids, setKids] = useState<Profile[]>([]);
  useEffect(() => { api.children().then((r) => setKids(r.children.filter((c) => !c.guest && c.status === 'active'))).catch(() => undefined); }, []);
  const load = () => api.guests().then((r) => { setStays(r.stays); setToday(r.today); }).catch((e) => setMsg({ kind: 'error', text: errText(e) }));
  useEffect(() => { void load(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  async function run(fn: () => Promise<unknown>, ok?: string) {
    setMsg(null);
    try { await fn(); if (ok) setMsg({ kind: 'ok', text: ok }); await load(); void refreshNames(); onChange?.(); } catch (e) { setMsg({ kind: 'error', text: errText(e) }); }
  }
  const names = (s: GuestStay) => s.children.map((c) => nm(c.firstName)).join(', ');

  return (
    <section className="stack" style={{ gap: 12 }}>
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <h2 className="kid-sec" style={{ margin: 0 }}><span aria-hidden="true">🎒</span>{t('guests.title')}</h2>
        {!adding && <button type="button" className="btn gold" onClick={() => { setAdding(true); setMsg(null); }}>＋ {t('guests.add')}</button>}
      </div>
      <p className="dim small" style={{ margin: 0 }}>{t('guests.help')}</p>
      {msg && <Alert kind={msg.kind}>{msg.text}</Alert>}
      {adding && <GuestForm today={today} kids={kids} onCancel={() => setAdding(false)}
        onDone={() => { setAdding(false); setMsg({ kind: 'ok', text: t('guests.created') }); void load(); void refreshNames(); onChange?.(); }} />}
      {stays?.length === 0 && !adding && <p className="dim">{t('guests.none')}</p>}
      <div className="stack" style={{ gap: 10 }}>
        {stays?.map((s) => {
          const printed = s.children.every((c) => c.ticketPrintedAt);
          return (
          <div key={s.id} className="card stack" style={{ gap: 10, opacity: s.state === 'ended' ? 0.7 : 1 }}>
            <div className="stack" style={{ gap: 2 }}>
              <b>{names(s)} <span className={`chip ${s.state === 'active' ? 'ok' : ''}`}>{t(`guests.state.${s.state}`)}</span></b>
              <span className="small">{t('guests.dates', { from: fmt(s.dateFrom, locale), to: fmt(s.dateTo, locale) })}</span>
              <span className="small dim">{s.parent ? t('guests.withParent', { name: s.parent.firstName }) : t('guests.noParent')}</span>
              {s.state === 'ended' && <span className="small dim">{t('guests.purgeOn', { date: fmt(s.purgeOn, locale) })}</span>}
            </div>
            {s.children.map((c) => (
              <div key={c.id} className="row" style={{ gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
                <button type="button" className="btn ghost" style={{ padding: 0, border: 0 }} onClick={() => navigate(`/enfants/${c.id}`)} aria-label={nm(c.firstName)}>
                  <Avatar profile={c} size={44} /></button>
                <div className="stack" style={{ gap: 2, flex: 1, minWidth: 160 }}>
                  <b>{nm(c.firstName)}{c.balance && <span className="coin small" style={{ marginInlineStart: 8 }}>🪙 {c.balance.coins}</span>}</b>
                  {c.ticketPrintedAt && <span className="small dim">✔️ {t('guests.ticketPrinted')}</span>}
                </div>
                {s.state !== 'ended' && <label className="field" style={{ margin: 0, minWidth: 180 }}><span className="small">🎯 {t('guests.model')}</span>
                  <select className="input" value={c.modelChildId ?? ''} onChange={(e) => void run(() => api.updateGuestChild(s.id, c.id, { modelChildId: e.target.value ? Number(e.target.value) : null }), t('common.saved'))}>
                    <option value="">{t('guests.modelNone')}</option>
                    {kids.map((k) => <option key={k.id} value={k.id}>{nm(k.firstName)}</option>)}
                  </select></label>}
              </div>
            ))}
            <label className="field" style={{ margin: 0 }}><span>🎫 {t('guests.ticket')}</span>
              <select className="input" value={s.ticket} onChange={(e) => void run(() => api.updateGuest(s.id, { ticket: e.target.value as GuestTicket }), t('common.saved'))}>
                {TICKETS.map((k) => <option key={k} value={k}>{t(`guests.ticket.${k}`)}</option>)}
              </select></label>
            {sibling === s.id ? (
              <SiblingForm stay={s} kids={kids} today={today} onCancel={() => setSibling(null)}
                onDone={() => { setSibling(null); setMsg({ kind: 'ok', text: t('guests.siblingAdded') }); void load(); void refreshNames(); onChange?.(); }} />
            ) : editDates?.id === s.id ? (
              <form className="row" style={{ gap: 8, flexWrap: 'wrap' }} onSubmit={(e) => { e.preventDefault(); const d = editDates; setEditDates(null);
                void run(() => api.updateGuest(s.id, { dateFrom: d.from, dateTo: d.to }), t('common.saved')); }}>
                <label className="field" style={{ margin: 0 }}><span>{t('guests.from')}</span>
                  <input className="input" type="date" required value={editDates.from} onChange={(e) => setEditDates({ ...editDates, from: e.target.value })} /></label>
                <label className="field" style={{ margin: 0 }}><span>{t('guests.to')}</span>
                  <input className="input" type="date" required min={today} value={editDates.to} onChange={(e) => setEditDates({ ...editDates, to: e.target.value })} /></label>
                <button className="btn gold small">{t('common.save')}</button>
                <button type="button" className="btn ghost small" onClick={() => setEditDates(null)}>{t('common.cancel')}</button>
              </form>
            ) : addParent?.id === s.id ? (
              <form className="row" style={{ gap: 8, flexWrap: 'wrap' }} onSubmit={(e) => { e.preventDefault(); const p = addParent; setAddParent(null);
                void run(() => api.updateGuest(s.id, { parent: { firstName: p.firstName, pin: p.pin, locale } }), t('common.saved')); }}>
                <label className="field" style={{ margin: 0 }}><span>{t('guests.parentName')}</span>
                  <input className="input" required maxLength={40} value={addParent.firstName} onChange={(e) => setAddParent({ ...addParent, firstName: e.target.value })} /></label>
                <label className="field" style={{ margin: 0 }}><span>{t('guests.parentPin')}</span>
                  <input className="input" type="password" inputMode="numeric" pattern="\d{4,6}" required autoComplete="new-password" value={addParent.pin}
                    onChange={(e) => setAddParent({ ...addParent, pin: digits(e.target.value) })} /></label>
                <button className="btn gold small">{t('common.save')}</button>
                <button type="button" className="btn ghost small" onClick={() => setAddParent(null)}>{t('common.cancel')}</button>
              </form>
            ) : (
              <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
                {s.state !== 'upcoming' && <button type="button" className="btn ghost small" onClick={() => void run(() => api.printGuestTicket(s.id), t('guests.ticketSent'))}>
                  🖨️ {s.children.length > 1 ? t(printed ? 'guests.reprintAll' : 'guests.printAll', { n: s.children.length }) : printed ? t('guests.reprint') : t('guests.printNow')}</button>}
                {s.state !== 'ended' && s.children.length < 8 && <button type="button" className="btn ghost small" onClick={() => { setSibling(s.id); setMsg(null); }}>＋ {t('guests.addSibling')}</button>}
                {s.state !== 'ended' && <button type="button" className="btn ghost small" onClick={() => setEditDates({ id: s.id, from: s.dateFrom, to: s.dateTo })}>📅 {t('guests.changeDates')}</button>}
                {!s.parent && s.state !== 'ended' && <button type="button" className="btn ghost small" onClick={() => setAddParent({ id: s.id, firstName: '', pin: '' })}>＋ {t('guests.addParent')}</button>}
                <button type="button" className="btn ghost small danger" onClick={() => setErase(s)}>🗑️ {t('guests.eraseNow')}</button>
              </div>
            )}
          </div>
          );
        })}
      </div>
      {erase && <Confirm message={t('guests.confirmErase', { name: names(erase) })} onCancel={() => setErase(null)}
        onConfirm={() => { const s = erase; setErase(null); void run(() => api.deleteGuest(s.id), t('guests.erased')); }} />}
    </section>
  );
}

type ChildDraft = { firstName: string; firstNameAr: string; birthDate: string; locale: Locale; avatarKey: string | null; pin: string; model: string; modelTouched: boolean };
const emptyChild = (locale: Locale): ChildDraft => ({ firstName: '', firstNameAr: '', birthDate: '', locale, avatarKey: null, pin: '', model: '', modelTouched: false });

/** Par défaut, l'enfant modèle est l'enfant de la famille dont l'âge est le plus proche (modifiable). */
function modelOf(c: ChildDraft, kids: Profile[]): string {
  if (c.modelTouched) return c.model;
  const b = Date.parse(c.birthDate);
  const withAge = kids.filter((k) => k.birthDate);
  if (!c.birthDate || !withAge.length || Number.isNaN(b)) return kids[0] ? String(kids[0].id) : '';
  return String(withAge.reduce((a, k) => (Math.abs(Date.parse(k.birthDate!) - b) < Math.abs(Date.parse(a.birthDate!) - b) ? k : a)).id);
}
const childIn = (c: ChildDraft, kids: Profile[]): GuestChildIn => {
  const m = modelOf(c, kids);
  return { firstName: c.firstName, firstNameAr: c.firstNameAr.trim() || null, birthDate: c.birthDate, locale: c.locale, avatarKey: c.avatarKey, pin: c.pin, modelChildId: m ? Number(m) : null };
};

function LangSelect({ value, onChange }: { value: Locale; onChange: (l: Locale) => void }) {
  const { t } = useI18n();
  return (
    <select className="input" value={value} onChange={(e) => onChange(e.target.value as Locale)}>
      <option value="fr">{t('lang.fr')}</option><option value="ar">{t('lang.ar')}</option>
    </select>
  );
}

/** Les champs d'un enfant invité (prénom, âge, code, langue, avatar, enfant modèle). */
function ChildFields({ c, set, kids, today }: { c: ChildDraft; set: (c: ChildDraft) => void; kids: Profile[]; today: string }) {
  const { t, nm } = useI18n();
  return (<>
    <div className="grid2">
      <label className="field"><span>{t('children.firstName')}</span>
        <input className="input" required maxLength={40} value={c.firstName} onChange={(e) => set({ ...c, firstName: e.target.value })} /></label>
      <label className="field"><span>{t('children.firstNameAr')}</span>
        <input className="input" dir="rtl" lang="ar" maxLength={40} value={c.firstNameAr} onChange={(e) => set({ ...c, firstNameAr: e.target.value })} /></label>
      <label className="field"><span>{t('children.birthDate')}</span>
        <input className="input" type="date" required max={today} value={c.birthDate} onChange={(e) => set({ ...c, birthDate: e.target.value })} /></label>
      <label className="field"><span>{t('children.pin')}</span>
        <input className="input" type="password" inputMode="numeric" pattern="\d{4,6}" minLength={4} maxLength={6} required autoComplete="new-password"
          value={c.pin} onChange={(e) => set({ ...c, pin: digits(e.target.value) })} /></label>
      <label className="field"><span>{t('common.language')}</span><LangSelect value={c.locale} onChange={(l) => set({ ...c, locale: l })} /></label>
    </div>
    <div className="field"><span className="dim">{t('children.avatar')}</span>
      <AvatarPicker value={c.avatarKey} onChange={(k) => set({ ...c, avatarKey: k })} /></div>
    <label className="field"><span>🎯 {t('guests.model')}</span>
      <select className="input" value={modelOf(c, kids)} onChange={(e) => set({ ...c, model: e.target.value, modelTouched: true })}>
        <option value="">{t('guests.modelNone')}</option>
        {kids.map((k) => <option key={k.id} value={k.id}>{nm(k.firstName)}{k.age != null ? ` (${t('children.age', { n: k.age })})` : ''}</option>)}
      </select></label>
  </>);
}

function GuestForm({ today, kids, onCancel, onDone }: { today: string; kids: Profile[]; onCancel: () => void; onDone: () => void }) {
  const { t, locale } = useI18n();
  const errText = useErrorText();
  const [children, setChildren] = useState<ChildDraft[]>([emptyChild(locale)]);
  const [f, setF] = useState({
    withParent: true, parentName: '', parentPin: '', parentLocale: locale as Locale, dateFrom: today, dateTo: today, ticket: 'morning' as GuestTicket,
  });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true); setError('');
    try {
      await api.createGuest({
        children: children.map((c) => childIn(c, kids)),
        parent: f.withParent ? { firstName: f.parentName, locale: f.parentLocale, pin: f.parentPin } : null,
        dateFrom: f.dateFrom, dateTo: f.dateTo, ticket: f.ticket,
      });
      onDone();
    } catch (err) { setError(errText(err)); } finally { setBusy(false); }
  }
  return (
    <form className="card stack" onSubmit={submit}>
      <h3 style={{ margin: 0 }}>🎒 {t('guests.new')}</h3>
      <div className="grid2">
        <label className="field"><span>{t('guests.from')}</span>
          <input className="input" type="date" required value={f.dateFrom} onChange={(e) => setF({ ...f, dateFrom: e.target.value, dateTo: f.dateTo < e.target.value ? e.target.value : f.dateTo })} /></label>
        <label className="field"><span>{t('guests.to')}</span>
          <input className="input" type="date" required min={f.dateFrom > today ? f.dateFrom : today} value={f.dateTo} onChange={(e) => setF({ ...f, dateTo: e.target.value })} /></label>
      </div>
      {children.map((c, i) => (
        <div key={i} className="stack" style={{ gap: 8 }}>
          <div className="row" style={{ justifyContent: 'space-between' }}>
            <h4 style={{ margin: 0 }}>🧒 {children.length > 1 ? t('guests.childN', { n: i + 1 }) : t('guests.child')}</h4>
            {children.length > 1 && <button type="button" className="btn ghost small danger" onClick={() => setChildren(children.filter((_, j) => j !== i))}>✕ {t('guests.removeChild')}</button>}
          </div>
          <ChildFields c={c} kids={kids} today={today} set={(n) => setChildren(children.map((x, j) => (j === i ? n : x)))} />
        </div>
      ))}
      {children.length < 8 && <div><button type="button" className="btn ghost" onClick={() => setChildren([...children, emptyChild(locale)])}>＋ {t('guests.addChild')}</button></div>}
      <p className="dim small" style={{ margin: 0 }}>{t('guests.modelHelp')}</p>
      <label className="check"><input type="checkbox" checked={f.withParent} onChange={(e) => setF({ ...f, withParent: e.target.checked })} />👤 {t('guests.withParentQ')}</label>
      {f.withParent && (
        <div className="grid2">
          <label className="field"><span>{t('guests.parentName')}</span>
            <input className="input" required maxLength={40} value={f.parentName} onChange={(e) => setF({ ...f, parentName: e.target.value })} /></label>
          <label className="field"><span>{t('guests.parentPin')}</span>
            <input className="input" type="password" inputMode="numeric" pattern="\d{4,6}" minLength={4} maxLength={6} required autoComplete="new-password"
              value={f.parentPin} onChange={(e) => setF({ ...f, parentPin: digits(e.target.value) })} /></label>
          <label className="field"><span>{t('common.language')}</span><LangSelect value={f.parentLocale} onChange={(l) => setF({ ...f, parentLocale: l })} /></label>
        </div>
      )}
      <p className="dim small" style={{ margin: 0 }}>{t('guests.parentHelp')}</p>
      <label className="field"><span>🎫 {t('guests.ticket')}</span>
        <select className="input" value={f.ticket} onChange={(e) => setF({ ...f, ticket: e.target.value as GuestTicket })}>
          {TICKETS.map((k) => <option key={k} value={k}>{t(`guests.ticket.${k}`)}</option>)}
        </select></label>
      <Alert kind="error">{error}</Alert>
      <div className="row">
        <button className="btn gold" disabled={busy}>{t('guests.create')}</button>
        <button type="button" className="btn ghost" onClick={onCancel}>{t('common.cancel')}</button>
      </div>
    </form>
  );
}

/** Ajouter un frère ou une sœur à un séjour déjà créé (mêmes dates, même parent). */
function SiblingForm({ stay, kids, today, onCancel, onDone }: { stay: GuestStay; kids: Profile[]; today: string; onCancel: () => void; onDone: () => void }) {
  const { t, locale } = useI18n();
  const errText = useErrorText();
  const [c, setC] = useState<ChildDraft>(emptyChild(locale));
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true); setError('');
    try { await api.addGuestChild(stay.id, childIn(c, kids)); onDone(); } catch (err) { setError(errText(err)); } finally { setBusy(false); }
  }
  return (
    <form className="stack" style={{ gap: 8 }} onSubmit={submit}>
      <h4 style={{ margin: 0 }}>🧒 {t('guests.siblingTitle')}</h4>
      <ChildFields c={c} set={setC} kids={kids} today={today} />
      <Alert kind="error">{error}</Alert>
      <div className="row">
        <button className="btn gold small" disabled={busy}>{t('guests.addSibling')}</button>
        <button type="button" className="btn ghost small" onClick={onCancel}>{t('common.cancel')}</button>
      </div>
    </form>
  );
}

/** Page unique du parent invité : la progression de ses enfants et leurs missions à valider. */
export function GuestParentApp() {
  const { t, locale } = useI18n();
  const { user, logout, setUser } = useSession();
  const errText = useErrorText();
  const [o, setO] = useState<GuestOverview | null>(null);
  const [msg, setMsg] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const load = () => api.guestOverview().then(setO).catch((e) => setMsg({ kind: 'error', text: errText(e) }));
  useEffect(() => {
    void load();
    const id = window.setInterval(() => void load(), 30_000);
    return () => window.clearInterval(id);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  async function act(fn: () => Promise<unknown>, ok: string) {
    setMsg(null);
    try { await fn(); setMsg({ kind: 'ok', text: ok }); await load(); } catch (e) { setMsg({ kind: 'error', text: errText(e) }); }
  }
  if (!user) return null;
  return (
    <div className="kid-ui">
      <header className="topbar">
        <div className="brand"><Logo size={36} /> <span className="hide-compact">{t('app.name')}</span></div>
        <div className="spacer" />
        <LanguageSwitch onChanged={(l) => void api.updateMe({ locale: l }).then((r) => setUser(r.user)).catch(() => undefined)} />
        <button className="btn ghost small logout-btn" onClick={() => void logout()} aria-label={t('nav.logout')} title={t('nav.logout')}>
          <span aria-hidden="true" className="logout-ico">🚪</span><span className="logout-label">{t('nav.exit')}</span>
        </button>
      </header>
      <main className="shell stack" style={{ gap: 16 }}>
        <h1 style={{ margin: 0 }}>{t('guests.hello', { name: user.firstName })}</h1>
        {o && <span className="small dim">{t('guests.dates', { from: fmt(o.stay.dateFrom, locale), to: fmt(o.stay.dateTo, locale) })}</span>}
        {msg && <Alert kind={msg.kind}>{msg.text}</Alert>}
        {!o ? <p className="dim">{t('common.loading')}</p> : o.children.map((c) => <GuestChildCard key={c.child.id} c={c} act={act} />)}
      </main>
    </div>
  );
}

function GuestChildCard({ c, act }: { c: GuestOverviewChild; act: (fn: () => Promise<unknown>, ok: string) => Promise<void> }) {
  const { t, tr, nm } = useI18n();
  const statusIco = (s: string) => ({ validated: '✅', submitted: '⏳', rejected: '🔁', missed: '⌛' } as Record<string, string>)[s] ?? '⬜';
  return (
    <section className="card stack">
      <div className="row" style={{ gap: 12 }}>
        <Avatar profile={c.child} size={64} />
        <h2 style={{ margin: 0 }}>{nm(c.child.firstName)}</h2>
      </div>
      <div className="row">
        <div className="stat"><b className="coin">🪙 {c.balance.coins}</b><span>{t('child.coins')}</span></div>
        <div className="stat"><b className="xp">⚡ {c.balance.xp}</b><span>{t('child.xp')}</span></div>
      </div>
      {c.child.level && c.child.balance && <LevelCard child={c.child} />}
      <h3 style={{ margin: 0 }}>✅ {t('guests.toValidate')}</h3>
      {c.pending.length === 0 ? <p className="dim" style={{ margin: 0 }}>{t('guests.nothingToValidate')}</p> : (<>
        {c.pending.map((x) => (
          <div key={x.id} className="occ-row">
            <div className="stack" style={{ gap: 2, flex: 1, minWidth: 160 }}>
              <b>{tr(x.title)}</b>
              <span className="small"><span className="coin">🪙 {x.coins}</span> · <span className="xp">⚡ {x.xp}</span></span>
            </div>
            <div className="row" style={{ gap: 6 }}>
              <button type="button" className="btn gold small" onClick={() => void act(() => api.validate([x.id]), t('guests.validated'))}>✅ {t('guests.validate')}</button>
              <button type="button" className="btn ghost small" onClick={() => void act(() => api.reject(x.id), t('guests.rejected'))}>🔁 {t('guests.redo')}</button>
            </div>
          </div>
        ))}
        {c.pending.length > 1 && <div><button type="button" className="btn gold" onClick={() => void act(() => api.validate(c.pending.map((x) => x.id)), t('guests.validated'))}>
          ✅ {t('guests.validateAll', { n: c.pending.length })}</button></div>}
      </>)}
      <h3 style={{ margin: 0 }}>📋 {t('guests.todayMissions')}</h3>
      {c.today.length === 0 ? <p className="dim" style={{ margin: 0 }}>{t('guests.noMissionToday')}</p> : c.today.map((x) => (
        <div key={x.id} className="row" style={{ gap: 8 }}><span aria-hidden="true">{statusIco(x.status)}</span><span>{tr(x.title)}</span></div>
      ))}
    </section>
  );
}
