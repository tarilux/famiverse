import { useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { api, type AgeBand, type Permission, type Profile } from '../api';
import { PhotoEditor } from '../components/PhotoEditor';
import { Alert, Avatar, AvatarPicker, Confirm, useErrorText } from '../components/ui';
import { useI18n, type Locale } from '../i18n';
import { refreshNames } from '../names';
import { useSession } from '../session';
import { LevelCard } from './Home';
import { AdjustCard, LedgerHistory } from './Ledger';
import { ChildBadges } from './Badges';
import { GuestsSection } from './Guests';

const BANDS: AgeBand[] = ['little_explorer', 'young_adventurer', 'confirmed_explorer', 'great_strategist', 'young_adult'];
const PERMS: Permission[] = ['pin.change', 'avatar.change', 'photo.upload', 'print.request'];

export function ChildrenList() {
  const { nm, t } = useI18n();
  const navigate = useNavigate();
  const errText = useErrorText();
  const [archived, setArchived] = useState(false);
  const [list, setList] = useState<Profile[] | null>(null);
  const [error, setError] = useState('');
  const [reload, setReload] = useState(0);
  useEffect(() => { api.children(archived).then((r) => setList(r.children)).catch((e) => setError(errText(e))); }, [archived, reload]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="stack" style={{ gap: 20 }}>
      <h1>👪 {t('family.title')}</h1>
      {/* Peaufiner (décision de Papa, 17 déc. 2026) : les enfants d'abord, puis les parents. */}
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <h2 className="kid-sec" style={{ margin: 0 }}><span aria-hidden="true">🧒</span>{t('family.children')}</h2>
        <Link className="btn gold" to="/enfants/nouveau">＋ {t('parent.addChild')}</Link>
      </div>
      <label className="check"><input type="checkbox" checked={archived} onChange={(e) => setArchived(e.target.checked)} />{t('children.showArchived')}</label>
      <Alert kind="error">{error}</Alert>
      <div className="grid">
        {list?.map((c, i) => (
          <button key={c.id} className={`card clickable row fam-card kc-${['violet', 'turq', 'rose', 'gold'][i % 4]}`} onClick={() => navigate(`/enfants/${c.id}`)} style={{ opacity: c.status === 'active' ? 1 : 0.6 }}>
            <Avatar profile={c} size={56} />
            <div className="stack" style={{ gap: 2, flex: 1 }}>
              <b>{nm(c.firstName)}{c.guest ? <span className="chip" style={{ marginInlineStart: 6 }}>🎒 {t('guests.badge')}</span> : null}</b>
              <span className="dim small">{c.level ? t('family.levelLine', { age: c.age ?? 0, n: c.level.number }) : t('children.age', { n: c.age ?? 0 })}{c.status !== 'active' ? ` · ${t(`children.status.${c.status!}`)}` : ''}</span>
            </div>
            {c.balance && <b className="coin">🪙 {c.balance.coins} ›</b>}
          </button>
        ))}
      </div>
      <GuestsSection onChange={() => setReload((n) => n + 1)} />
      <ParentsSection />
    </div>
  );
}

export function ChildNew() {
  const { t, locale } = useI18n();
  const navigate = useNavigate();
  const errText = useErrorText();
  const [f, setF] = useState({ firstName: '', firstNameAr: '', birthDate: '', pin: '', locale: locale as Locale, avatarKey: null as string | null });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true); setError('');
    try {
      const r = await api.createChild({ ...f, firstNameAr: f.firstNameAr.trim() || null });
      void refreshNames();
      navigate(`/enfants/${r.child.id}`, { replace: true });
    } catch (err) { setError(errText(err)); } finally { setBusy(false); }
  }

  return (
    <form className="card stack" onSubmit={submit} style={{ maxWidth: 560 }}>
      <h1>{t('children.new')}</h1>
      <label className="field"><span>{t('children.firstName')}</span>
        <input className="input" required maxLength={40} value={f.firstName} onChange={(e) => setF({ ...f, firstName: e.target.value })} /></label>
      <label className="field"><span>{t('children.firstNameAr')}</span>
        <input className="input" dir="rtl" lang="ar" maxLength={40} value={f.firstNameAr} onChange={(e) => setF({ ...f, firstNameAr: e.target.value })} /></label>
      <label className="field"><span>{t('children.birthDate')}</span>
        <input className="input" type="date" required max={new Date().toISOString().slice(0, 10)} value={f.birthDate} onChange={(e) => setF({ ...f, birthDate: e.target.value })} /></label>
      <label className="field"><span>{t('children.pin')}</span>
        <input className="input" type="password" inputMode="numeric" pattern="\d{4,6}" minLength={4} maxLength={6} required autoComplete="new-password"
          value={f.pin} onChange={(e) => setF({ ...f, pin: e.target.value.replace(/\D/g, '') })} /></label>
      <label className="field"><span>{t('common.language')}</span>
        <select className="input" value={f.locale} onChange={(e) => setF({ ...f, locale: e.target.value as Locale })}>
          <option value="fr">{t('lang.fr')}</option><option value="ar">{t('lang.ar')}</option>
        </select></label>
      <div className="field"><span className="dim">{t('children.avatar')}</span>
        <AvatarPicker value={f.avatarKey} onChange={(k) => setF({ ...f, avatarKey: k })} /></div>
      <Alert kind="error">{error}</Alert>
      <div className="row">
        <button className="btn gold" disabled={busy}>{t('children.create')}</button>
        <Link className="btn ghost" to="/enfants">{t('common.cancel')}</Link>
      </div>
    </form>
  );
}

export function ChildDetail() {
  const { nm, t } = useI18n();
  const { id } = useParams();
  const childId = Number(id);
  const errText = useErrorText();
  const [c, setC] = useState<Profile | null>(null);
  const [form, setForm] = useState({ firstName: '', firstNameAr: '', birthDate: '', locale: 'fr' as Locale });
  const [msg, setMsg] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const [newPin, setNewPin] = useState('');
  const [pinMsg, setPinMsg] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const [confirm, setConfirm] = useState<null | 'disabled' | 'archived'>(null);
  const [ledgerKey, setLedgerKey] = useState(0);
  const refreshChild = () => { api.child(childId).then((r) => load(r.child)).catch(() => undefined); };

  const load = (p: Profile) => { setC(p); setForm({ firstName: p.firstName, firstNameAr: p.firstNameAr ?? '', birthDate: p.birthDate!, locale: p.locale }); };
  useEffect(() => { api.child(childId).then((r) => load(r.child)).catch((e) => setMsg({ kind: 'error', text: errText(e) })); }, [childId]); // eslint-disable-line react-hooks/exhaustive-deps

  async function act(fn: () => Promise<Profile>, ok = true) {
    setMsg(null);
    try { load(await fn()); if (ok) setMsg({ kind: 'ok', text: t('common.saved') }); } catch (e) { setMsg({ kind: 'error', text: errText(e) }); }
  }

  if (!c) return msg ? <Alert kind={msg.kind}>{msg.text}</Alert> : <p className="dim">{t('common.loading')}</p>;

  return (
    <div className="stack" style={{ gap: 20 }}>
      <div className="row">
        <Link className="btn ghost small" to="/enfants">{t('common.back')}</Link>
        <Avatar profile={c} size={56} />
        <div>
          <h1 style={{ margin: 0 }}>{nm(c.firstName)}</h1>
          <span className="dim small">{t('children.age', { n: c.age ?? 0 })} · {t(`children.status.${c.status!}`)}{c.guest ? ` · 🎒 ${t('guests.badge')}` : ''}</span>
        </div>
      </div>
      {msg && <Alert kind={msg.kind}>{msg.text}</Alert>}

      <section className="card stack">
        <h2 style={{ margin: 0 }}>{t('ledger.title')}</h2>
        <div className="row">
          <div className="stat"><b className="coin">🪙 {c.balance!.coins}</b><span>{t('child.coins')}</span></div>
          <div className="stat"><b className="xp">⚡ {c.balance!.xp}</b><span>{t('child.xp')}</span></div>
        </div>
        <LevelCard child={c} />
      </section>
      <div className="ledger-layout">
        {c.status !== 'archived' && <AdjustCard child={c} onDone={() => { refreshChild(); setLedgerKey((k) => k + 1); }} />}
        <LedgerHistory childId={c.id} canCorrect={c.status !== 'archived'} reloadKey={ledgerKey} onChanged={refreshChild} />
      </div>
      <ChildBadges key={ledgerKey} child={c} />
      <div className="row">
        <Link className="btn ghost" to={`/journal?child=${c.id}`}>📜 {t('act.childLink', { name: c.firstName })}</Link>
        {c.status !== 'archived' && <Link className="btn ghost" to={`/impression?child=${c.id}`}>🖨️ {t('print.childLink', { name: c.firstName })}</Link>}
      </div>

      <div className="grid">
        <form className="card stack" onSubmit={(e) => { e.preventDefault(); void act(async () => { const r = (await api.updateChild(c.id, { ...form, firstNameAr: form.firstNameAr.trim() || null })).child; void refreshNames(); return r; }); }}>
          <h2>{t('children.edit')}</h2>
          <label className="field"><span>{t('children.firstName')}</span>
            <input className="input" required maxLength={40} value={form.firstName} onChange={(e) => setForm({ ...form, firstName: e.target.value })} /></label>
          <label className="field"><span>{t('children.firstNameAr')}</span>
            <input className="input" dir="rtl" lang="ar" maxLength={40} value={form.firstNameAr} onChange={(e) => setForm({ ...form, firstNameAr: e.target.value })} /></label>
          <label className="field"><span>{t('children.birthDate')}</span>
            <input className="input" type="date" required value={form.birthDate} onChange={(e) => setForm({ ...form, birthDate: e.target.value })} /></label>
          <label className="field"><span>{t('common.language')}</span>
            <select className="input" value={form.locale} onChange={(e) => setForm({ ...form, locale: e.target.value as Locale })}>
              <option value="fr">{t('lang.fr')}</option><option value="ar">{t('lang.ar')}</option>
            </select></label>
          <button className="btn">{t('common.save')}</button>
        </form>

        <section className="card stack">
          <h2>{t('children.maturity')}</h2>
          <select className="input" aria-label={t('children.maturity')} value={c.ageBandOverride ?? ''}
            onChange={(e) => void act(async () => (await api.updateChild(c.id, { ageBandOverride: (e.target.value || null) as AgeBand | null })).child)}>
            <option value="">{t('children.maturityAuto', { band: t(`band.${c.ageBandAuto!}`) })}</option>
            {BANDS.map((b) => <option key={b} value={b}>{t(`band.${b}`)}</option>)}
          </select>
          <p className="dim small">{t('children.maturityHelp')}</p>
        </section>

        <section className="card stack">
          <h2>{t('children.avatar')}</h2>
          <AvatarPicker value={c.avatarKey} onChange={(k) => void act(async () => (await api.updateChild(c.id, { avatarKey: k })).child, false)} />
        </section>

        <section className="card stack">
          <h2>{t('children.photo')}</h2>
          <PhotoEditor profile={c}
            onUpload={async (f) => { const r = await api.uploadChildPhoto(c.id, f); load(r.user); return r.user; }}
            onCrop={async (cr) => { const r = await api.updateChild(c.id, { photoCrop: cr }); load(r.child); return r.child; }}
            onRemove={async () => { const r = await api.deleteChildPhoto(c.id); load(r.user); return r.user; }} />
        </section>

        <form className="card stack" onSubmit={async (e) => {
          e.preventDefault(); setPinMsg(null);
          try { await api.resetChildPin(c.id, newPin); setNewPin(''); setPinMsg({ kind: 'ok', text: t('children.pinReset') }); }
          catch (err) { setPinMsg({ kind: 'error', text: errText(err) }); }
        }}>
          <h2>{t('children.resetPin')}</h2>
          <label className="field"><span>{t('children.newPin')}</span>
            <input className="input" type="password" inputMode="numeric" pattern="\d{4,6}" minLength={4} maxLength={6} required autoComplete="new-password"
              value={newPin} onChange={(e) => setNewPin(e.target.value.replace(/\D/g, ''))} /></label>
          {pinMsg && <Alert kind={pinMsg.kind}>{pinMsg.text}</Alert>}
          <button className="btn">{t('children.resetPin')}</button>
        </form>

        <section className="card stack">
          <h2>{t('children.permissions')}</h2>
          {PERMS.map((p) => (
            <label key={p} className="check">
              <input type="checkbox" checked={c.permissions?.[p] ?? true}
                onChange={(e) => void act(async () => (await api.setChildPermissions(c.id, { [p]: e.target.checked })).child, false)} />
              {t(`perm.${p}`)}
            </label>
          ))}
        </section>

        <section className="card stack">
          <h2>{t('children.statusTitle')}</h2>
          <p><b>{t(`children.status.${c.status!}`)}</b></p>
          <div className="row">
            {c.status !== 'active' && <button className="btn" onClick={() => void act(async () => (await api.setChildStatus(c.id, 'active')).child)}>{t('children.reactivate')}</button>}
            {c.status === 'active' && <button className="btn ghost" onClick={() => setConfirm('disabled')}>{t('children.disable')}</button>}
            {c.status !== 'archived' && <button className="btn danger" onClick={() => setConfirm('archived')}>{t('children.archive')}</button>}
          </div>
        </section>
      </div>

      {confirm && (
        <Confirm message={t(confirm === 'archived' ? 'children.confirmArchive' : 'children.confirmDisable')}
          onCancel={() => setConfirm(null)}
          onConfirm={() => { const s = confirm; setConfirm(null); void act(async () => (await api.setChildStatus(c.id, s)).child); }} />
      )}
    </div>
  );
}

/** Comptes parents : visibles par tous les parents, gérés uniquement par le super administrateur. */
function ParentsSection() {
  const { nm, t } = useI18n();
  const { user } = useSession();
  const errText = useErrorText();
  const isSuper = user?.adminLevel === 'super_admin';
  const [parents, setParents] = useState<Profile[]>([]);
  const [form, setForm] = useState<{ firstName: string; pin: string } | null>(null);
  const [resetFor, setResetFor] = useState<Profile | null>(null);
  const [pin, setPin] = useState('');
  const [msg, setMsg] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const load = () => api.parents().then((r) => setParents(r.parents)).catch((e) => setMsg({ kind: 'error', text: errText(e) }));
  useEffect(() => { void load(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  async function run(fn: () => Promise<unknown>, ok?: string) {
    setMsg(null);
    try { await fn(); await load(); if (ok) setMsg({ kind: 'ok', text: ok }); } catch (e) { setMsg({ kind: 'error', text: errText(e) }); }
  }
  const pinInput = (v: string, on: (s: string) => void) => (
    <input className="input" type="password" inputMode="numeric" pattern="\d{4,6}" minLength={4} maxLength={6} required autoComplete="new-password"
      value={v} onChange={(e) => on(e.target.value.replace(/\D/g, ''))} />
  );

  return (
    <section className="stack">
      <h2 className="kid-sec" style={{ margin: 0 }}><span aria-hidden="true">👑</span>{t('family.parents')}</h2>
      {parents.map((p, i) => (
        <div key={p.id} className={`card occ-row fam-card kc-${['gold', 'rose', 'turq', 'violet'][i % 4]}`} style={{ padding: 14 }}>
          <div className="row" style={{ flex: 1 }}>
            <Avatar profile={p} size={40} />
            <div className="stack" style={{ gap: 0 }}>
              <b>{nm(p.firstName)} {p.adminLevel === 'super_admin' ? '👑' : '⭐'}</b>
              <span className="dim small">{t(`role.${p.adminLevel ?? 'admin'}`)}{p.status !== 'active' ? ` · ${t(`children.status.${p.status!}`)}` : ''}</span>
            </div>
          </div>
          {isSuper && p.adminLevel === 'admin' && (
            <div className="row" style={{ gap: 6 }}>
              <button className="btn ghost small" onClick={() => { setResetFor(p); setPin(''); }}>{t('children.resetPin')}</button>
              {p.status === 'active'
                ? <button className="btn ghost small" onClick={() => void run(() => api.setParentStatus(p.id, 'disabled'))}>{t('children.disable')}</button>
                : <button className="btn small" onClick={() => void run(() => api.setParentStatus(p.id, 'active'))}>{t('children.reactivate')}</button>}
            </div>
          )}
        </div>
      ))}
      <p className="dim small">{t('family.parentHelp')}</p>
      {isSuper && !form && <button className="btn small" style={{ alignSelf: 'flex-start' }} onClick={() => setForm({ firstName: '', pin: '' })}>{t('family.addParent')}</button>}
      {isSuper && form && (
        <form className="stack" onSubmit={(e) => { e.preventDefault(); void run(() => api.createParent({ ...form, locale: 'fr' }), t('family.parentCreated')).then(() => setForm(null)); }}>
          <label className="field"><span>{t('children.firstName')}</span>
            <input className="input" required maxLength={40} value={form.firstName} onChange={(e) => setForm({ ...form, firstName: e.target.value })} /></label>
          <label className="field"><span>{t('setup.pin')}</span>{pinInput(form.pin, (v) => setForm({ ...form, pin: v }))}</label>
          <div className="row">
            <button className="btn gold">{t('common.save')}</button>
            <button type="button" className="btn ghost" onClick={() => setForm(null)}>{t('common.cancel')}</button>
          </div>
        </form>
      )}
      {resetFor && (
        <form className="stack" onSubmit={(e) => { e.preventDefault(); const p = resetFor; setResetFor(null); void run(() => api.resetParentPin(p.id, pin), t('children.pinReset')); }}>
          <label className="field"><span>{nm(resetFor.firstName)} — {t('children.newPin')}</span>{pinInput(pin, setPin)}</label>
          <div className="row">
            <button className="btn">{t('children.resetPin')}</button>
            <button type="button" className="btn ghost" onClick={() => setResetFor(null)}>{t('common.cancel')}</button>
          </div>
        </form>
      )}
      {msg && <Alert kind={msg.kind}>{msg.text}</Alert>}
    </section>
  );
}
