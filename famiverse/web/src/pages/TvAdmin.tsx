import { useEffect, useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import { api, type TabletAccess, type TvAdmin, type TvDevice, type TvPhoto, type TvSettings } from '../api';

type Display = Omit<TvSettings, 'message' | 'messageAt' | 'darkFrom' | 'darkTo'>;
import { Alert, Confirm, useErrorText } from '../components/ui';
import { useI18n } from '../i18n';
import type { MessageKey } from '../i18n/fr';

/** Page des parents pour FAMIVERSE TV : box reliées, message, mode sombre, heures du coucher, album photo de la télé. */
export function TvAdminPage() {
  const { nm, t, formatDate } = useI18n();
  const errText = useErrorText();
  const [data, setData] = useState<TvAdmin | null>(null);
  const [msg, setMsg] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const [name, setName] = useState('');
  const [newCode, setNewCode] = useState<{ name: string; code: string } | null>(null);
  const [message, setMessage] = useState('');
  const [dark, setDark] = useState({ from: '18:00', to: '07:00' });
  const [disp, setDisp] = useState<Display | null>(null);
  const [beds, setBeds] = useState<Record<number, string>>({});
  const [confirm, setConfirm] = useState<{ text: string; run: () => Promise<unknown> } | null>(null);
  const [uploading, setUploading] = useState<{ n: number; total: number } | null>(null);

  const fail = (e: unknown) => setMsg({ kind: 'error', text: errText(e) });
  const ok = () => setMsg({ kind: 'ok', text: t('tv.saved') });
  const load = () => api.tvSettings().then((d) => {
    setData(d);
    setMessage(d.settings.message ?? '');
    setDark({ from: d.settings.darkFrom, to: d.settings.darkTo });
    const { message: _m, messageAt: _a, darkFrom: _f, darkTo: _t, ...rest } = d.settings;
    setDisp(rest);
    setBeds(Object.fromEntries(d.bedtimes.map((b) => [b.childId, b.bedtime ?? ''])));
  }).catch(fail);
  useEffect(() => { void load(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  async function addDevice(e: FormEvent) {
    e.preventDefault(); setMsg(null);
    try { const r = await api.createTvDevice(name.trim()); setNewCode({ name: r.device.name, code: r.code }); setName(''); await load(); } catch (err) { fail(err); }
  }
  async function saveSettings(e: FormEvent) {
    e.preventDefault(); setMsg(null);
    try { await api.saveTvSettings({ message: message.trim() || null, darkFrom: dark.from, darkTo: dark.to }); ok(); await load(); } catch (err) { fail(err); }
  }
  async function saveDisplay(e: FormEvent) {
    e.preventDefault(); setMsg(null);
    if (!disp) return;
    try { await api.saveTvSettings(disp); ok(); await load(); } catch (err) { fail(err); }
  }
  async function saveBeds(e: FormEvent) {
    e.preventDefault(); setMsg(null);
    try { await api.saveBedtimes(Object.entries(beds).map(([id, v]) => ({ childId: Number(id), bedtime: v || null }))); ok(); await load(); } catch (err) { fail(err); }
  }
  async function addPhotos(files: FileList | null) {
    if (!files?.length) return;
    setMsg(null);
    const list = Array.from(files);
    try {
      for (let i = 0; i < list.length; i++) { setUploading({ n: i + 1, total: list.length }); await api.uploadTvPhoto(list[i]); }
      ok();
    } catch (err) { fail(err); } finally { setUploading(null); await load(); }
  }
  // Télé arrêtée par Papa (20 déc. 2026, « jusqu'à nouvel ordre ») : la page ne garde que ce qui sert à la tablette.
  const tv = data?.tvEnabled ?? false;
  const k = (key: string) => (tv ? `tv.${key}` : `screen.${key}`) as MessageKey;
  const origin = window.location.origin.replace('https://', 'http://').replace(':8443', ':8090');

  return (
    <div className="stack" style={{ gap: 16 }}>
      <div className="row"><Link className="btn ghost small" to="/">{t('common.back')}</Link><h1 style={{ margin: 0 }}>{tv ? `📺 ${t('tv.title')}` : `📱 ${t('screen.title')}`}</h1></div>
      <p className="dim" style={{ margin: 0 }}>{t(k('help'))}</p>
      <div className="row">{tv && <a className="btn ghost small" href="/tv" target="_blank" rel="noopener">{t('tv.preview')}</a>}
        <a className="btn ghost small" href="/tablette?apercu" target="_blank" rel="noopener">{t('tablet.preview')}</a></div>
      <Alert kind={msg?.kind ?? 'ok'}>{msg?.text}</Alert>

      {newCode && (
        <section className="card stack" style={{ borderColor: 'var(--gold, #f5b700)' }}>
          <h2 style={{ margin: 0 }}>{t('tv.codeTitle', { name: newCode.name })}</h2>
          <div style={{ fontSize: 34, fontWeight: 800, letterSpacing: '0.2em', direction: 'ltr' }}>{newCode.code}</div>
          <p className="small" style={{ margin: 0 }}>{t('tv.codeHelp')}</p>
          <code style={{ direction: 'ltr', wordBreak: 'break-all' }}>{origin}</code>
          <div><button className="btn gold" onClick={() => setNewCode(null)}>{t('tv.codeDone')}</button></div>
        </section>
      )}

      <section className="card stack">
        <h2 style={{ margin: 0 }}>{t(k('devices'))}</h2>
        <p className="small dim" style={{ margin: 0 }}>{t(k('devicesHelp'))}</p>
        {data?.devices.length === 0 && <p className="dim">{t('tv.noDevice')}</p>}
        {data?.devices.filter((d) => tv || !d.revoked).map((d) => (
          <div key={d.id} className="row" style={{ justifyContent: 'space-between', gap: 8, opacity: d.revoked ? 0.55 : 1 }}>
            <span><b>{d.name}</b> <span className="small dim">· {d.revoked ? t('tv.revoked') : d.lastSeenAt ? t('tv.lastSeen', { when: formatDate(d.lastSeenAt) }) : t('tv.neverSeen')}</span>
              {!d.revoked && <AppVersion d={d} latest={data.latest} />}</span>
            {!d.revoked && <button className="btn ghost small" onClick={() => setConfirm({ text: t('tv.revokeConfirm', { name: d.name }), run: () => api.revokeTvDevice(d.id) })}>{t('tv.revoke')}</button>}
          </div>
        ))}
        <div className="stack" style={{ gap: 6 }}>
          <b>📷 {t(tv ? 'pair.howTitle' : 'screen.howTitle')}</b>
          <span className="small dim">{t(tv ? 'pair.howHelp' : 'screen.howHelp')}</span>
          <Link className="btn gold" to="/relier" style={{ alignSelf: 'flex-start' }}>{t('pair.typeButton')}</Link>
        </div>
        {tv && <><span className="small dim">{t('tv.oldWay')}</span>
        <form className="row" onSubmit={addDevice} style={{ gap: 8 }}>
          <input className="input" required maxLength={40} value={name} placeholder={t('tv.deviceNamePh')} aria-label={t('tv.deviceName')} onChange={(e) => setName(e.target.value)} style={{ flex: 1 }} />
          <button className="btn ghost">{t('tv.addDevice')}</button>
        </form></>}
      </section>

      <TabletHours onError={fail} />

      <form className="card stack" onSubmit={saveSettings}>
        <h2 style={{ margin: 0 }}>💌 {t(k('message'))}</h2>
        <textarea className="input" dir="auto" maxLength={200} rows={2} value={message} placeholder={t('tv.messagePh')} onChange={(e) => setMessage(e.target.value)} />
        <p className="small dim" style={{ margin: 0 }}>{t(k('messageHelp'))}</p>
        {tv && <><h2 style={{ margin: '8px 0 0' }}>🌙 {t('tv.dark')}</h2>
        <p className="small dim" style={{ margin: 0 }}>{t('tv.darkHelp')}</p>
        <div className="grid2">
          <label className="field"><span>{t('tv.darkFrom')}</span><input className="input" type="time" required value={dark.from} onChange={(e) => setDark({ ...dark, from: e.target.value })} /></label>
          <label className="field"><span>{t('tv.darkTo')}</span><input className="input" type="time" required value={dark.to} onChange={(e) => setDark({ ...dark, to: e.target.value })} /></label>
        </div></>}
        <div><button className="btn gold">{t('common.save')}</button></div>
      </form>

      {disp && (
        <form className="card stack" onSubmit={saveDisplay}>
          <h2 style={{ margin: 0 }}>🎛️ {t('tv.display')}</h2>
          <p className="small dim" style={{ margin: 0 }}>{t(k('displayHelp'))}</p>
          <div className="grid2">
            {tv && <label className="field"><span>{t('tv.language')}</span>
              <select className="input" value={disp.language} onChange={(e) => setDisp({ ...disp, language: e.target.value as Display['language'] })}>
                <option value="alternate">{t('tv.lang.alternate')}</option><option value="fr">Français</option><option value="ar">العربية</option>
              </select></label>}
            <label className="field"><span>{t('tv.slideSeconds')}</span>
              <input className="input" type="number" min={10} max={120} required value={disp.slideSeconds} onChange={(e) => setDisp({ ...disp, slideSeconds: Number(e.target.value) })} /></label>
            {tv && <label className="field"><span>{t('tv.clock')}</span>
              <select className="input" value={disp.clock} onChange={(e) => setDisp({ ...disp, clock: e.target.value as Display['clock'] })}>
                {(['top-right', 'top-left', 'bottom-right', 'bottom-left'] as const).map((c) => <option key={c} value={c}>{t(`tv.clock.${c}`)}</option>)}
              </select></label>}
          </div>
          {tv && ([['photos', 'tv.showPhotos'], ['offers', 'tv.showOffers'], ['encouragements', 'tv.showEncouragements'], ['hideCoins', 'tv.hideCoins']] as const).map(([k, label]) => (
            <label key={k} className="row" style={{ gap: 8 }}>
              <input type="checkbox" checked={disp[k]} onChange={(e) => setDisp({ ...disp, [k]: e.target.checked })} /> {t(label)}
            </label>
          ))}
          <h3 style={{ margin: '8px 0 0' }}>{t(k('children'))}</h3>
          <div className="row" style={{ gap: 6 }}>
            {data?.bedtimes.map((b) => {
              const shown = !disp.hiddenChildren.includes(b.childId);
              return <button key={b.childId} type="button" aria-pressed={shown} className={`pick-child ${shown ? 'selected' : ''}`}
                onClick={() => setDisp({ ...disp, hiddenChildren: shown ? [...disp.hiddenChildren, b.childId] : disp.hiddenChildren.filter((x) => x !== b.childId) })}>
                {shown ? '👁️' : '🚫'} {nm(b.firstName)}</button>;
            })}
          </div>
          <h3 style={{ margin: '8px 0 0' }}>📷 {t('tv.wake')}</h3>
          <p className="small dim" style={{ margin: 0 }}>{t('tv.wakeHelp')}</p>
          <div className="segmented" role="group" aria-label={t('tv.wake')}>
            {([50, 70, 100, 200, 0] as const).map((cm) => (
              <button key={cm} type="button" className={disp.wakeCm === cm ? 'on' : ''} aria-pressed={disp.wakeCm === cm}
                onClick={() => setDisp({ ...disp, wakeCm: cm })}>{cm ? t('tv.wakeCm', { n: cm >= 100 ? `${cm / 100} m` : `${cm} cm` }) : t('tv.wakeFar')}</button>
            ))}
          </div>
          {tv && <><h3 style={{ margin: '8px 0 0' }}>😴 {t('tv.quiet')}</h3>
          <p className="small dim" style={{ margin: 0 }}>{t('tv.quietHelp')}</p>
          <div className="grid2">
            <label className="field"><span>{t('tv.darkFrom')}</span><input className="input" type="time" required value={disp.quietFrom} onChange={(e) => setDisp({ ...disp, quietFrom: e.target.value })} /></label>
            <label className="field"><span>{t('tv.darkTo')}</span><input className="input" type="time" required value={disp.quietTo} onChange={(e) => setDisp({ ...disp, quietTo: e.target.value })} /></label>
          </div></>}
          <div><button className="btn gold">{t('common.save')}</button></div>
        </form>
      )}

      {tv && <form className="card stack" onSubmit={saveBeds}>
        <h2 style={{ margin: 0 }}>🛏️ {t('tv.bedtimes')}</h2>
        <p className="small dim" style={{ margin: 0 }}>{t('tv.bedtimesHelp')}</p>
        <div className="grid2">
          {data?.bedtimes.map((b) => (
            <label key={b.childId} className="field"><span>{nm(b.firstName)}</span>
              <input className="input" type="time" value={beds[b.childId] ?? ''} onChange={(e) => setBeds({ ...beds, [b.childId]: e.target.value })} /></label>
          ))}
        </div>
        <div><button className="btn gold">{t('common.save')}</button></div>
      </form>}

      <section className="card stack">
        <h2 style={{ margin: 0 }}>🖼️ {t(k('photos'))}</h2>
        <p className="small dim" style={{ margin: 0 }}>{t(k('photosHelp'))}</p>
        <label className="btn gold" style={{ alignSelf: 'flex-start' }}>
          {uploading ? t('tv.uploading', { n: uploading.n, total: uploading.total }) : t('tv.addPhoto')}
          <input type="file" accept="image/jpeg,image/png,image/webp" multiple hidden disabled={!!uploading} onChange={(e) => { void addPhotos(e.target.files); e.target.value = ''; }} />
        </label>
        {data?.photos.length === 0 && <p className="dim">{t('tv.noPhoto')}</p>}
        <div className="tv-admin-photos">
          {data?.photos.map((p) => <PhotoRow key={p.id} p={p} onSaved={() => { ok(); void load(); }} onError={fail}
            onRemove={() => setConfirm({ text: t('tv.removePhotoConfirm'), run: () => api.deleteTvPhoto(p.id) })} />)}
        </div>
      </section>

      {confirm && <Confirm message={confirm.text} onCancel={() => setConfirm(null)}
        onConfirm={() => { const c = confirm; setConfirm(null); setMsg(null); void c.run().then(load).catch(fail); }} />}
    </div>
  );
}

/** Tablette : heures de connexion des enfants, et exceptions d'un parent pour aujourd'hui (décisions de Papa du 15 déc. 2026). */
function TabletHours({ onError }: { onError: (e: unknown) => void }) {
  const { nm, t } = useI18n();
  const [a, setA] = useState<TabletAccess | null>(null);
  const [busy, setBusy] = useState(false);
  const load = () => api.tabletAccess().then(setA);
  useEffect(() => {
    load().catch(onError);
    const timer = setInterval(() => void load().catch(() => undefined), 30_000);
    return () => clearInterval(timer);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const set = (id: number, mode: 'm30' | 'h1' | 'day' | 'off') => { setBusy(true); api.tabletExtra([id], mode).then(load).catch(onError).finally(() => setBusy(false)); };
  if (!a) return null;
  return (
    <section className="card stack" id="tablette">
      <h2 style={{ margin: 0 }}>📱 {t('tablet.hoursTitle')}</h2>
      <p className="small dim" style={{ margin: 0 }}>{t('tablet.hoursHelp')}</p>
      <p style={{ margin: 0 }}><b>{t('tablet.todayHours', { from: a.today.from, to: a.today.to })}</b> <span className="small dim">· {t(`tablet.reason.${a.today.reason}`)}</span></p>
      {a.children.map((c) => (
        <div key={c.childId} className="row" style={{ justifyContent: 'space-between', gap: 8 }}>
          <span><b>{nm(c.firstName)}</b> <span className="small dim">· {c.allowed ? t(c.extra ? 'tablet.openExtra' : 'tablet.openUntil', { time: c.until ?? '' })
            : c.next ? t(c.next.today ? 'tablet.closedToday' : 'tablet.closedTomorrow', { from: c.next.from, to: c.next.to }) : ''}</span></span>
          <span className="row" style={{ gap: 6 }}>
            <button className="btn ghost small" disabled={busy} onClick={() => set(c.childId, 'm30')}>{t('tablet.plus30')}</button>
            <button className="btn ghost small" disabled={busy} onClick={() => set(c.childId, 'h1')}>{t('tablet.plus60')}</button>
            <button className="btn ghost small" disabled={busy} onClick={() => set(c.childId, 'day')}>{t('tablet.allDay')}</button>
            {c.extra && <button className="btn ghost small" disabled={busy} onClick={() => set(c.childId, 'off')}>{t('tablet.cancelExtra')}</button>}
          </span>
        </div>
      ))}
    </section>
  );
}

function PhotoRow({ p, onSaved, onError, onRemove }: { p: TvPhoto; onSaved: () => void; onError: (e: unknown) => void; onRemove: () => void }) {
  const { t } = useI18n();
  const [caption, setCaption] = useState(p.caption ?? '');
  const [takenOn, setTakenOn] = useState(p.takenOn ?? '');
  const dirty = caption !== (p.caption ?? '') || takenOn !== (p.takenOn ?? '');
  return (
    <div className="tv-admin-photo">
      <img src={p.url} alt="" loading="lazy" />
      <input className="input" dir="auto" maxLength={80} value={caption} placeholder={t('tv.captionPh')} aria-label={t('tv.caption')} onChange={(e) => setCaption(e.target.value)} />
      <input className="input" type="date" value={takenOn} aria-label={t('tv.takenOn')} onChange={(e) => setTakenOn(e.target.value)} />
      <div className="row" style={{ gap: 6 }}>
        {dirty && <button className="btn gold small" onClick={() => api.updateTvPhoto(p.id, { caption: caption.trim() || null, takenOn: takenOn || null }).then(onSaved).catch(onError)}>{t('common.save')}</button>}
        <button className="btn ghost small" onClick={onRemove}>{t('tv.removePhoto')}</button>
      </div>
    </div>
  );
}

/** Version de l'appli de l'écran : à jour, ou mise à jour en attente (décision de Papa du 11 déc. 2026). */
function AppVersion({ d, latest }: { d: TvDevice; latest: TvAdmin['latest'] }) {
  const { t } = useI18n();
  // Pas de version reçue : ancienne appli 1.0.0 (elle ne l'envoie pas) ou page /tv dans un navigateur ; rien si jamais connecté.
  if (!d.app) return d.lastSeenAt ? <span className="small dim"> · {t('tv.app.web')}</span> : null;
  const l = latest[d.app.kind as 'tablet'];
  const behind = !!l && d.app.versionCode !== null && l.versionCode > d.app.versionCode;
  return (
    <span className={`small ${behind ? '' : 'dim'}`}>
      {' · '}{t('tv.app.version', { v: d.app.versionName ?? '?' })}
      {behind ? <b style={{ color: 'var(--gold)' }}> · ⬆️ {t('tv.app.pending', { v: l.versionName })}</b> : l ? ` · ✅ ${t('tv.app.upToDate')}` : ''}
    </span>
  );
}

