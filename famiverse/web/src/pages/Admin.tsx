import { useEffect, useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import { api, type AdminCheck, type AdminOverview, type HttpsStatus, type Locale } from '../api';
import { Alert, Confirm, useErrorText } from '../components/ui';
import { useI18n } from '../i18n';
import type { MessageKey } from '../i18n/fr';
import { useSession } from '../session';

type Msg = { kind: 'ok' | 'error'; text: string } | null;

const one = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 1 });
const bytes = (n: number) => (n < 1024 * 1024 ? `${Math.max(n ? 1 : 0, Math.round(n / 1024))} Ko`
  : n < 1024 ** 3 ? `${one.format(n / 1024 / 1024)} Mo` : `${one.format(n / 1024 ** 3)} Go`);

const SHORTCUTS: [string, string, MessageKey][] = [
  ['/enfants', '👨‍👩‍👧', 'adm.go.profiles'], ['/missions', '🎯', 'nav.missions'], ['/boutique', '🎁', 'nav.rewards'],
  ['/impression', '🖨️', 'print.title'], ['/documents', '📄', 'doc.title'], ['/anniversaires', '🎂', 'bday.title'], ['/tele', '📱', 'screen.title'], ['/sauvegardes', '💾', 'bk.title'], ['/journal', '📜', 'act.parentCard'],
];

/** Connexion sécurisée : télécharger le certificat de la maison, l'installer, passer à l'adresse https. */
function HttpsCard() {
  const { t, locale } = useI18n();
  const [s, setS] = useState<HttpsStatus | null>(null);
  useEffect(() => { api.httpsStatus().then(setS).catch(() => setS(null)); }, []);
  if (!s) return null;
  const secure = window.location.protocol === 'https:';
  const host = window.location.hostname;
  const httpsUrl = s.port ? `https://${host}:${s.port}${window.location.pathname}` : null;
  const until = s.notAfter ? new Intl.DateTimeFormat(locale === 'ar' ? 'ar-MA-u-nu-latn' : 'fr-FR', { dateStyle: 'long' }).format(new Date(s.notAfter)) : '';
  const steps = (k: 'android' | 'iphone' | 'windows') => (
    <details>
      <summary><b>{t(`https.dev.${k}` as MessageKey)}</b></summary>
      <ol className="small" style={{ margin: '8px 0 0', paddingInlineStart: 22 }}>
        {[1, 2, 3, 4].map((n) => <li key={n} style={{ marginBottom: 4 }}>{t(`https.${k}.${n}` as MessageKey)}</li>)}
      </ol>
    </details>
  );
  return (
    <section className="card stack">
      <h2 style={{ margin: 0 }}>🔒 {t('https.title')}</h2>
      {!s.enabled ? <p className="dim" style={{ margin: 0 }}>{t('https.off')}</p> : (
        <>
          <b>{secure ? `✅ ${t('https.onThis')}` : `⚠️ ${t('https.notThis')}`}</b>
          <p className="dim small" style={{ margin: 0 }}>{t('https.why')}</p>
          <h3 style={{ margin: '4px 0 0' }}>1. {t('https.step1')}</h3>
          <div className="row"><a className="btn" href="/famiverse-maison.crt" download="famiverse-maison.crt">📥 {t('https.download')}</a></div>
          <h3 style={{ margin: '4px 0 0' }}>2. {t('https.step2')}</h3>
          {steps('android')}{steps('iphone')}{steps('windows')}
          <h3 style={{ margin: '4px 0 0' }}>3. {t('https.step3')}</h3>
          {httpsUrl && <div className="row"><a className="btn gold" href={httpsUrl}>🔒 {httpsUrl.replace(window.location.pathname, '')}</a></div>}
          <p className="dim small" style={{ margin: 0 }}>{t('https.after')}</p>
          <span className="dim small">{t('https.validUntil', { date: until })}</span>
          <span className="dim small" style={{ overflowWrap: 'anywhere' }} dir="ltr">{t('https.fingerprint')} {s.caFingerprint}</span>
        </>
      )}
    </section>
  );
}

/** Administration (parents) : réglages de la famille, raccourcis, état du système, sécurité, contrôle de cohérence. */
export function AdminPage() {
  const { nm, t, locale } = useI18n();
  const errText = useErrorText();
  const { user, refresh } = useSession();
  const superAdmin = user?.adminLevel === 'super_admin';
  const [o, setO] = useState<AdminOverview | null>(null);
  const [msg, setMsg] = useState<Msg>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [check, setCheck] = useState<AdminCheck | null>(null);
  const [revoke, setRevoke] = useState<AdminOverview['sessions'][number] | null>(null);
  const [name, setName] = useState('');
  const [lang, setLang] = useState<Locale>('fr');
  const fmt = (iso: string) => new Intl.DateTimeFormat(locale === 'ar' ? 'ar-MA-u-nu-latn' : 'fr-FR', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(iso));
  const load = () => api.adminOverview().then((r) => { setO(r); setName(r.family.name); setLang(r.family.defaultLocale); })
    .catch((e) => setMsg({ kind: 'error', text: errText(e) }));
  useEffect(() => { void load(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  async function run(what: string, fn: () => Promise<unknown>, ok: string) {
    setMsg(null); setBusy(what);
    try { await fn(); setMsg({ kind: 'ok', text: ok }); } catch (e) { setMsg({ kind: 'error', text: errText(e) }); }
    setBusy(null); await load();
  }
  // Sur un autre parent, seul le super administrateur peut agir (le serveur le vérifie aussi).
  const canActOn = (role: string, userId: number) => role === 'child' || userId === user?.id || superAdmin;

  function saveFamily(e: FormEvent) {
    e.preventDefault();
    void run('family', async () => { await api.updateFamily({ name: name.trim(), defaultLocale: lang }); await refresh(); }, t('adm.familySaved'));
  }
  async function runCheck() {
    setMsg(null); setBusy('check');
    try { setCheck(await api.adminCheck()); } catch (e) { setMsg({ kind: 'error', text: errText(e) }); }
    setBusy(null);
  }

  const uptime = (s: number) => (s < 3600 ? t('adm.uptimeMin', { n: Math.max(1, Math.round(s / 60)) })
    : s < 86400 ? t('adm.uptimeH', { n: Math.round(s / 3600) }) : t('adm.uptimeD', { n: Math.floor(s / 86400) }));
  const diskLow = o?.system.disk ? o.system.disk.free / o.system.disk.total < 0.1 : false;

  return (
    <div className="stack" style={{ gap: 16 }}>
      <div className="row"><Link className="btn ghost small" to="/">{t('common.back')}</Link><h1 style={{ margin: 0 }}>⚙️ {t('adm.title')}</h1></div>
      <Alert kind={msg?.kind ?? 'ok'}>{msg?.text}</Alert>

      <section className="admin-grid">
        {SHORTCUTS.map(([to, icon, key]) => (
          <Link key={to} className="card clickable row" to={to} style={{ textDecoration: 'none', color: 'inherit' }}><b>{icon} {t(key)}</b></Link>
        ))}
      </section>

      {o && (
        <>
          <section className="card stack">
            <h2 style={{ margin: 0 }}>🏠 {t('adm.family')}</h2>
            <form className="stack" onSubmit={saveFamily}>
              <label className="stack" style={{ gap: 4 }}>
                <span>{t('adm.familyName')}</span>
                <input value={name} maxLength={60} onChange={(e) => setName(e.target.value)} required />
              </label>
              <label className="stack" style={{ gap: 4 }}>
                <span>{t('adm.defaultLang')}</span>
                <select value={lang} onChange={(e) => setLang(e.target.value as Locale)}>
                  <option value="fr">Français</option><option value="ar">العربية</option>
                </select>
                <span className="dim small">{t('adm.defaultLangHelp')}</span>
              </label>
              <div className="row">
                <button className="btn gold" disabled={!!busy || !name.trim() || (name.trim() === o.family.name && lang === o.family.defaultLocale)}>{t('common.save')}</button>
              </div>
            </form>
            <span className="dim small">
              {t('adm.counts', { children: o.counts.childrenActive, parents: o.counts.parents, tasks: o.counts.tasks, rewards: o.counts.rewards })}
              {' · '}{t('adm.timezone', { tz: o.family.timezone })}
            </span>
            {(o.counts.pendingValidations > 0 || o.counts.pendingRewards > 0) && (
              <div className="row">
                {o.counts.pendingValidations > 0 && <Link className="chip warn" to="/valider">{t('adm.pendingValidations', { n: o.counts.pendingValidations })}</Link>}
                {o.counts.pendingRewards > 0 && <Link className="chip warn" to="/boutique">{t('adm.pendingRewards', { n: o.counts.pendingRewards })}</Link>}
              </div>
            )}
          </section>

          <section className="card stack">
            <h2 style={{ margin: 0 }}>🖥️ {t('adm.system')}</h2>
            <div className="kv">
              <span>{t('adm.version')}</span><b>FAMIVERSE {o.system.version}</b>
              <span>{t('adm.uptime')}</span><b>{uptime(o.system.uptimeSec)}</b>
              <span>{t('adm.printer')}</span><b>{t(`print.state.${o.system.printer}` as MessageKey)}</b>
              <span>{t('adm.lastBackup')}</span>
              <b>{o.system.lastBackup ? `${o.system.lastBackup.verifyResult === 'ok' ? '✅' : '⚠️'} ${fmt(o.system.lastBackup.createdAt)}` : `⚠️ ${t('bk.never')}`}</b>
              <span>{t('adm.autoBackup')}</span>
              <b>{o.system.jobs.backup.enabled ? t('adm.dailyAt', { time: o.system.jobs.backup.time }) : t('adm.off')}</b>
              <span>{t('adm.autoPrint')}</span>
              <b>{o.system.jobs.autoPrint.enabled ? t('adm.dailyAt', { time: o.system.jobs.autoPrint.time }) : t('adm.off')}</b>
              <span>{t('adm.storage')}</span>
              <b>{t('adm.storageDetail', {
                db: bytes(o.system.storage.database), files: bytes(o.system.storage.files),
                prints: bytes(o.system.storage.prints), backups: bytes(o.system.storage.backups),
              })}</b>
              {o.system.disk && (<>
                <span>{t('adm.disk')}</span>
                <b>{diskLow ? '⚠️ ' : ''}{t('adm.diskFree', { free: bytes(o.system.disk.free), total: bytes(o.system.disk.total) })}</b>
              </>)}
            </div>
          </section>

          <section className="card stack">
            <h2 style={{ margin: 0 }}>🔐 {t('adm.security')}</h2>
            <h3 style={{ margin: 0 }}>{t('adm.locked')}</h3>
            {o.locked.length === 0 && <p className="dim" style={{ margin: 0 }}>{t('adm.noLocked')}</p>}
            {o.locked.map((l) => (
              <div key={l.id} className="occ-row">
                <div className="stack" style={{ gap: 2, flex: 1, minWidth: 200 }}>
                  <b>🔒 {nm(l.name)}</b>
                  <span className="dim small">{t('adm.lockedUntil', { date: fmt(l.until), n: l.fails })}</span>
                </div>
                {canActOn(l.role, l.id)
                  ? <button className="btn small" disabled={!!busy} onClick={() => void run(`unlock-${l.id}`, () => api.unlockUser(l.id), t('adm.unlocked', { name: l.name }))}>{t('adm.unlock')}</button>
                  : <span className="dim small">{t('errors.auth.super_admin_only')}</span>}
              </div>
            ))}
            <h3 style={{ margin: '8px 0 0' }}>{t('adm.devices')}</h3>
            <p className="dim small" style={{ margin: 0 }}>{t('adm.devicesHelp')}</p>
            {o.sessions.map((s) => (
              <div key={s.id} className="occ-row">
                <div className="stack" style={{ gap: 2, flex: 1, minWidth: 200 }}>
                  <b>{s.role === 'child' ? '🧒' : '🧑'} {nm(s.name)} · {s.device}</b>
                  <span className="dim small">{t('adm.lastSeen', { date: fmt(s.lastSeenAt) })}</span>
                </div>
                {s.current
                  ? <span className="chip ok">{t('adm.thisDevice')}</span>
                  : canActOn(s.role, s.userId) && <button className="btn ghost small" disabled={!!busy} onClick={() => setRevoke(s)}>{t('adm.disconnect')}</button>}
              </div>
            ))}
          </section>

          <HttpsCard />

          <section className="card stack">
            <h2 style={{ margin: 0 }}>🩺 {t('adm.check')}</h2>
            <p className="dim small" style={{ margin: 0 }}>{t('adm.checkHelp')}</p>
            <div className="row"><button className="btn" disabled={!!busy} onClick={() => void runCheck()}>{busy === 'check' ? t('bk.working') : t('adm.checkRun')}</button></div>
            {check && (
              <div className="stack" style={{ gap: 6 }}>
                <b>{check.ok ? `✅ ${t('adm.checkOk')}` : `⚠️ ${t('adm.checkKo')}`}</b>
                <span className="small">{check.integrity === 'ok' && check.foreignKeys === 0 ? `✓ ${t('adm.checkDb')}` : `✗ ${t('adm.checkDbKo', { detail: check.integrity, n: check.foreignKeys })}`}</span>
                {check.balances.map((b) => (
                  <span key={b.childId} className="small">
                    {b.ok ? '✓' : '✗'} {t('adm.checkBalance', { name: b.name, coins: b.coins, xp: b.xp })}
                    {!b.ok && ` — ${t('adm.checkLedger', { coins: b.ledgerCoins, xp: b.ledgerXp })}`}
                  </span>
                ))}
                <span className="dim small">{fmt(check.checkedAt)}</span>
              </div>
            )}
          </section>
        </>
      )}

      {revoke && (
        <Confirm message={t('adm.disconnectConfirm', { name: revoke.name, device: revoke.device })}
          onCancel={() => setRevoke(null)}
          onConfirm={() => { const s = revoke; setRevoke(null); void run(`revoke-${s.id}`, () => api.revokeSession(s.id), t('adm.disconnected')); }} />
      )}
    </div>
  );
}
