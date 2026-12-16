import { useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { api, ApiError } from '../api';
import { Alert, useErrorText } from '../components/ui';
import { useI18n } from '../i18n';
import { useSession } from '../session';

/**
 * Relier une télé ou une tablette (décisions de Papa du 11 déc. 2026) : le parent scanne le QR code affiché par l'écran
 * (qui ouvre cette page avec ?c=CODE), ou tape le code court affiché dessous ; il nomme l'écran et confirme.
 */
export function PairScreen() {
  const { t } = useI18n();
  const { user } = useSession();
  const errText = useErrorText();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const code = (params.get('c') ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);
  const [typed, setTyped] = useState('');
  const [info, setInfo] = useState<{ code: string; kind: 'tv' | 'tablet' } | null>(null);
  const [name, setName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setInfo(null); setError(null); setDone(null);
    if (code.length !== 6 || user?.role !== 'parent') return;
    api.pairInfo(code).then((r) => { setInfo(r); setName(t(r.kind === 'tablet' ? 'pair.defaultTablet' : 'pair.defaultTv')); })
      .catch((e) => setError(e instanceof ApiError && e.status === 404 ? t('pair.expired') : errText(e)));
  }, [code, user?.role]); // eslint-disable-line react-hooks/exhaustive-deps

  if (user?.role !== 'parent') {
    return <div className="card narrow stack"><h1>📺 {t('pair.title')}</h1><p>{t('pair.parentsOnly')}</p><Link className="btn ghost" to="/">{t('common.back')}</Link></div>;
  }

  async function approve(e: FormEvent) {
    e.preventDefault();
    if (!info) return;
    setBusy(true); setError(null);
    try { const r = await api.pairApprove(info.code, name.trim()); setDone(r.device.name); }
    catch (err) { setError(err instanceof ApiError && err.status === 404 ? t('pair.expired') : errText(err)); }
    finally { setBusy(false); }
  }

  return (
    <div className="stack" style={{ gap: 16, maxWidth: 520 }}>
      <div className="row"><Link className="btn ghost small" to="/tele">{t('common.back')}</Link><h1 style={{ margin: 0 }}>📺 {t('pair.title')}</h1></div>
      {done ? (
        <div className="card stack">
          <h2 style={{ margin: 0 }}>✅ {t('pair.done', { name: done })}</h2>
          <p className="dim" style={{ margin: 0 }}>{t('pair.doneHelp')}</p>
          <Link className="btn gold" to="/tele">{t('pair.toTv')}</Link>
        </div>
      ) : info ? (
        <form className="card stack" onSubmit={approve}>
          <h2 style={{ margin: 0 }}>{info.kind === 'tablet' ? '📱' : '📺'} {t(info.kind === 'tablet' ? 'pair.askTablet' : 'pair.askTv')}</h2>
          <p className="dim small" style={{ margin: 0 }}>{t('pair.codeIs', { code: info.code })}</p>
          <label className="field"><span>{t('pair.name')}</span>
            <input className="input" required maxLength={40} value={name} onChange={(e) => setName(e.target.value)} /></label>
          <div className="row" style={{ justifyContent: 'flex-end' }}>
            <Link className="btn ghost" to="/tele">{t('common.cancel')}</Link>
            <button className="btn gold" disabled={busy}>{t('pair.confirm')}</button>
          </div>
        </form>
      ) : (
        <form className="card stack" onSubmit={(e) => { e.preventDefault(); navigate(`/relier?c=${typed.toUpperCase()}`); }}>
          <p style={{ margin: 0 }}>{t('pair.typeHelp')}</p>
          <label className="field"><span>{t('pair.typeCode')}</span>
            <input className="input" required minLength={6} maxLength={6} autoCapitalize="characters" autoComplete="off" value={typed}
              style={{ letterSpacing: '0.3em', fontSize: '1.4rem', textTransform: 'uppercase' }}
              onChange={(e) => setTyped(e.target.value.replace(/[^A-Za-z0-9]/g, '').slice(0, 6))} /></label>
          <button className="btn gold">{t('pair.next')}</button>
        </form>
      )}
      <Alert kind="error">{error}</Alert>
    </div>
  );
}
