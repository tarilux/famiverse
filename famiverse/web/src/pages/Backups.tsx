import { useEffect, useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import { api, ApiError, type BackupInfo, type BackupsPage } from '../api';
import { Alert, useErrorText } from '../components/ui';
import { useI18n } from '../i18n';
import type { MessageKey } from '../i18n/fr';
import { useSession } from '../session';

type Msg = { kind: 'ok' | 'error'; text: string } | null;

const size = (n: number) => (n < 1024 * 1024 ? `${Math.max(1, Math.round(n / 1024))} Ko` : `${(n / 1024 / 1024).toFixed(1)} Mo`);

/** Sauvegardes (parents) : sauvegarder, vérifier, exporter ; le super administrateur peut aussi programmer, importer et restaurer. */
export function BackupsPage() {
  const { t, locale } = useI18n();
  const errText = useErrorText();
  const { user } = useSession();
  const superAdmin = user?.adminLevel === 'super_admin';
  const [page, setPage] = useState<BackupsPage | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<Msg>(null);
  const [restore, setRestore] = useState<BackupInfo | null>(null);
  const [restarting, setRestarting] = useState(false);
  const when = (iso: string) => new Intl.DateTimeFormat(locale === 'ar' ? 'ar-MA-u-nu-latn' : 'fr-FR', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(iso));
  const load = () => api.backups().then(setPage).catch((e) => setMsg({ kind: 'error', text: errText(e) }));
  useEffect(() => { void load(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const errorOf = (code: unknown) => {
    const c = String(code ?? '').split(':')[0];
    const s = t(`errors.${c}` as MessageKey);
    return s === `errors.${c}` ? c : s;
  };
  async function run(what: string, fn: () => Promise<unknown>, ok: string) {
    setMsg(null); setBusy(what);
    try { await fn(); setMsg({ kind: 'ok', text: ok }); } catch (e) { setMsg({ kind: 'error', text: errText(e) }); }
    setBusy(null); await load();
  }

  if (restarting) return <Restarting />;
  const last = page?.backups.find((b) => b.kind !== 'imported');
  return (
    <div className="stack" style={{ gap: 16 }}>
      <div className="row"><Link className="btn ghost small" to="/">{t('common.back')}</Link><h1 style={{ margin: 0 }}>💾 {t('bk.title')}</h1></div>
      <p className="dim" style={{ margin: 0 }}>{t('bk.intro')}</p>
      <Alert kind={msg?.kind ?? 'ok'}>{msg?.text}</Alert>

      {page && (
        <section className="card stack">
          <div className="row" style={{ justifyContent: 'space-between' }}>
            <div className="stack" style={{ gap: 4 }}>
              {last
                ? <b>{last.verifyResult === 'ok' ? '✅' : '⚠️'} {t('bk.last', { date: when(last.createdAt) })}</b>
                : <b>⚠️ {t('bk.never')}</b>}
              <span className="dim small">
                {page.schedule.enabled ? t('bk.autoOn', { time: page.schedule.time, n: page.schedule.keepVersions }) : t('bk.autoOff')}
              </span>
              <span className="dim small">
                {page.external.configured
                  ? page.external.writable ? t('bk.extOk', { path: page.external.path ?? '' }) : t('bk.extKo', { path: page.external.path ?? '' })
                  : t('bk.extNone')}
              </span>
            </div>
            <button type="button" className="btn gold" disabled={!!busy || !!page.running}
              onClick={() => void run('create', () => api.createBackup(), t('bk.created'))}>
              {busy === 'create' ? t('bk.working') : `💾 ${t('bk.now')}`}
            </button>
          </div>
        </section>
      )}

      <section className="card stack">
        <h2 style={{ margin: 0 }}>{t('bk.versions')}</h2>
        {page?.backups.length === 0 && <p className="dim">{t('bk.none')}</p>}
        {page?.backups.map((b) => (
          <div key={b.file} className="occ-row">
            <div className="stack" style={{ gap: 3, flex: 1, minWidth: 220 }}>
              <b>{when(b.createdAt)} · {t(`bk.kind.${b.kind}` as MessageKey)}</b>
              <span className="dim small">{size(b.size)}{b.createdBy ? ` · ${b.createdBy}` : ''}</span>
              <span className="small">
                {b.verifyResult === 'ok' && <span className="chip ok">✓ {t('bk.verifiedOk')}</span>}
                {b.verifyResult === 'failed' && <span className="chip warn">✗ {t('bk.verifiedKo', { why: errorOf(b.verifyDetails?.error) })}</span>}
                {!b.verifyResult && <span className="chip">{t('bk.notVerified')}</span>}
                {b.external && 'copiedAt' in b.external && <span className="chip ok" style={{ marginInlineStart: 6 }}>⇢ {t('bk.copied')}</span>}
                {b.external && 'error' in b.external && <span className="chip warn" style={{ marginInlineStart: 6 }}>⇢ {t('bk.copyFailed')}</span>}
              </span>
            </div>
            <div className="row" style={{ gap: 6 }}>
              <button type="button" className="btn ghost small" disabled={!!busy}
                onClick={() => void run(`v-${b.file}`, () => api.verifyBackup(b.file), t('bk.verifyDone'))}>
                {busy === `v-${b.file}` ? t('bk.working') : `🔍 ${t('bk.verify')}`}</button>
              <a className="btn ghost small" href={`/api/backups/${b.file}/download`} download>⬇️ {t('bk.download')}</a>
              {superAdmin && b.verifyResult === 'ok' && (
                <button type="button" className="btn ghost small" disabled={!!busy} onClick={() => setRestore(b)}>↺ {t('bk.restore')}</button>
              )}
            </div>
          </div>
        ))}
      </section>

      {superAdmin && page && <Schedule page={page} onSaved={load} />}
      {superAdmin && <ImportCard onDone={load} />}

      <section className="card stack">
        <h2 style={{ margin: 0 }}>📒 {t('bk.journal')}</h2>
        {page?.journal.length === 0 && <p className="dim">{t('bk.noJournal')}</p>}
        {page?.journal.slice(0, 30).map((j, i) => (
          <div key={i} className="small">
            <span className="dim">{when(String(j.at))}</span> · {t(`bk.ev.${String(j.event)}` as MessageKey)}
            {j.file ? <span className="dim"> — {String(j.file)}</span> : null}
            {j.error ? <span> ({errorOf(j.error)})</span> : null}
          </div>
        ))}
      </section>

      {restore && <RestoreDialog b={restore} when={when} onCancel={() => setRestore(null)} onStarted={() => { setRestore(null); setRestarting(true); }} />}
    </div>
  );
}

function Schedule({ page, onSaved }: { page: BackupsPage; onSaved: () => void }) {
  const { t } = useI18n();
  const errText = useErrorText();
  const [f, setF] = useState(page.schedule);
  const [msg, setMsg] = useState<Msg>(null);
  async function save(e: FormEvent) {
    e.preventDefault(); setMsg(null);
    try { await api.saveBackupSchedule({ enabled: f.enabled, time: f.time, keepVersions: f.keepVersions }); setMsg({ kind: 'ok', text: t('common.saved') }); onSaved(); }
    catch (err) { setMsg({ kind: 'error', text: errText(err) }); }
  }
  return (
    <form className="card stack" onSubmit={save}>
      <h2 style={{ margin: 0 }}>⏰ {t('bk.schedule')}</h2>
      <label className="row" style={{ gap: 8 }}><input type="checkbox" checked={f.enabled} onChange={(e) => setF({ ...f, enabled: e.target.checked })} /> {t('bk.scheduleOn')}</label>
      <div className="row" style={{ alignItems: 'flex-end' }}>
        <label className="field" style={{ flex: '1 1 140px' }}><span>{t('print.auto.time')}</span>
          <input className="input" type="time" required value={f.time} onChange={(e) => setF({ ...f, time: e.target.value })} /></label>
        <label className="field" style={{ flex: '1 1 140px' }}><span>{t('bk.keep')}</span>
          <input className="input" type="number" min={1} max={60} value={f.keepVersions}
            onChange={(e) => setF({ ...f, keepVersions: Math.max(1, Math.min(60, Math.round(Number(e.target.value) || 1))) })} /></label>
      </div>
      <p className="dim small" style={{ margin: 0 }}>{t('bk.keepHelp')}</p>
      <Alert kind={msg?.kind ?? 'ok'}>{msg?.text}</Alert>
      <div><button className="btn gold">{t('common.save')}</button></div>
    </form>
  );
}

function ImportCard({ onDone }: { onDone: () => void }) {
  const { t } = useI18n();
  const errText = useErrorText();
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<Msg>(null);
  async function send(e: FormEvent) {
    e.preventDefault();
    if (!file) return;
    setMsg(null); setBusy(true);
    try { await api.importBackup(file); setMsg({ kind: 'ok', text: t('bk.imported') }); setFile(null); onDone(); }
    catch (err) { setMsg({ kind: 'error', text: errText(err) }); }
    setBusy(false);
  }
  return (
    <form className="card stack" onSubmit={send}>
      <h2 style={{ margin: 0 }}>⬆️ {t('bk.import')}</h2>
      <p className="dim small" style={{ margin: 0 }}>{t('bk.importHelp')}</p>
      <input type="file" aria-label={t('bk.import')} accept=".gz,application/gzip" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
      <Alert kind={msg?.kind ?? 'ok'}>{msg?.text}</Alert>
      <div><button className="btn" disabled={!file || busy}>{busy ? t('bk.working') : t('bk.importBtn')}</button></div>
    </form>
  );
}

/** Restauration : explication claire, puis le code du super administrateur. */
function RestoreDialog({ b, when, onCancel, onStarted }: { b: BackupInfo; when: (iso: string) => string; onCancel: () => void; onStarted: () => void }) {
  const { t } = useI18n();
  const errText = useErrorText();
  const [pin, setPin] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function go(e: FormEvent) {
    e.preventDefault(); setError(''); setBusy(true);
    try {
      const r = await api.restoreBackup(b.file, pin);
      if (r.restarting) onStarted(); else { setBusy(false); setError(t('bk.restartManually')); }
    } catch (err) { setBusy(false); setError(err instanceof ApiError && err.code === 'backup.wrong_pin' ? t('errors.backup.wrong_pin') : errText(err)); }
  }
  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true">
      <form className="card narrow stack" onSubmit={go}>
        <h2 style={{ margin: 0 }}>↺ {t('bk.restoreTitle')}</h2>
        <p>{t('bk.restoreWarn', { date: when(b.createdAt) })}</p>
        <ul className="small" style={{ margin: 0, paddingInlineStart: 18 }}>
          <li>{t('bk.restoreStep1')}</li>
          <li>{t('bk.restoreStep2')}</li>
          <li>{t('bk.restoreStep3')}</li>
        </ul>
        <label className="field"><span>{t('bk.restorePin')}</span>
          <input className="input" type="password" inputMode="numeric" autoComplete="off" maxLength={6} value={pin}
            onChange={(e) => setPin(e.target.value.replace(/\D/g, ''))} autoFocus /></label>
        <Alert kind="error">{error}</Alert>
        <div className="row" style={{ justifyContent: 'flex-end' }}>
          <button type="button" className="btn ghost" onClick={onCancel} disabled={busy}>{t('common.cancel')}</button>
          <button className="btn danger" disabled={busy || pin.length < 4}>{busy ? t('bk.working') : t('bk.restoreGo')}</button>
        </div>
      </form>
    </div>
  );
}

/** Pendant le redémarrage : on attend que FAMIVERSE réponde à nouveau, puis on recharge. */
function Restarting() {
  const { t } = useI18n();
  useEffect(() => {
    let stop = false;
    const wait = async () => {
      await new Promise((r) => setTimeout(r, 3000));
      while (!stop) {
        try { const r = await fetch('/api/health', { cache: 'no-store' }); if (r.ok) { window.location.href = '/'; return; } } catch { /* pas encore */ }
        await new Promise((r) => setTimeout(r, 2000));
      }
    };
    void wait();
    return () => { stop = true; };
  }, []);
  return (
    <div className="card stack center" style={{ padding: 32, textAlign: 'center' }}>
      <h2>⏳ {t('bk.restarting')}</h2>
      <p className="dim">{t('bk.restartingHelp')}</p>
    </div>
  );
}
