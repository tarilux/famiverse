import { useCallback, useEffect, useState } from 'react';
import { api, ApiError, type Profile, type TabletAccess, type TabletChildAccess } from '../api';
import { Logo } from '../components/Logo';
import { Alert, Avatar, LanguageSwitch, PinPad, useErrorText } from '../components/ui';
import { useI18n } from '../i18n';
import { useSession } from '../session';
import { isTablet } from '../tablet';

export function Login() {
  const { nm, t, setLocale } = useI18n();
  const { refresh } = useSession();
  const errText = useErrorText();
  const [profiles, setProfiles] = useState<Profile[] | null>(null);
  const [selected, setSelected] = useState<Profile | null>(null);
  const [error, setError] = useState('');
  const [errTick, setErrTick] = useState(0);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api.profiles().then((r) => {
      setProfiles(r.profiles);
      // Depuis la tablette, toucher la photo d'un enfant ouvre directement son code (/?profil=3).
      const id = Number(new URLSearchParams(window.location.search).get('profil'));
      const p = id ? r.profiles.find((x) => x.id === id) : undefined;
      if (p) { setSelected(p); setLocale(p.locale); }
      if (id) window.history.replaceState(null, '', window.location.pathname);
    }).catch((e) => setError(errText(e)));
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Sur la tablette : heures de connexion des enfants (le Pi refuse de toute façon hors de ces heures).
  const [access, setAccess] = useState<TabletAccess | null>(null);
  useEffect(() => {
    if (!isTablet()) return;
    const ask = () => void api.tabletAccess().then(setAccess).catch(() => undefined);
    ask();
    const timer = setInterval(ask, 20_000);
    return () => clearInterval(timer);
  }, []);
  const closedFor = (id: number) => access?.children.find((c) => c.childId === id && !c.allowed) ?? null;
  const hours = (n: TabletChildAccess['next']) => (n ? t(n.today ? 'tablet.opensToday' : 'tablet.opensTomorrow', { from: n.from, to: n.to }) : '');
  const closed = selected ? closedFor(selected.id) : null;

  const submit = useCallback(async (pin: string) => {
    if (!selected || busy) return;
    setBusy(true);
    setError('');
    try {
      await api.login(selected.id, pin);
      await refresh();
    } catch (e) {
      if (e instanceof ApiError && e.code === 'auth.invalid' && typeof e.details?.remainingBeforeLock === 'number') {
        setError(t('login.wrongPin', { n: e.details.remainingBeforeLock }));
      } else if (e instanceof ApiError && e.code === 'auth.locked') {
        setError(t('login.locked', { min: Math.ceil(Number(e.details?.retryAfterSec ?? 60) / 60) }));
      } else if (e instanceof ApiError && e.code === 'tablet.closed') {
        const d = e.details as NonNullable<TabletChildAccess['next']>;
        setError(`${t('errors.tablet.closed')} ${t(d.today ? 'tablet.opensToday' : 'tablet.opensTomorrow', { from: d.from, to: d.to })}`);
      } else {
        setError(errText(e));
      }
      setErrTick((n) => n + 1);
    } finally {
      setBusy(false);
    }
  }, [selected, busy, refresh, t, errText]);

  return (
    <div className="center">
      <div className="stack" style={{ alignItems: 'center', width: '100%' }}>
        <Logo size={96} />
        <h1 style={{ letterSpacing: '0.06em' }}>{t('app.name')}</h1>
        {!selected ? (
          <>
            <h2 className="dim">{t('login.title')}</h2>
            <div className="profile-pick">
              {profiles?.map((p) => (
                <button key={p.id} style={closedFor(p.id) ? { opacity: 0.6 } : undefined} onClick={() => { setSelected(p); setLocale(p.locale); setError(''); }}>
                  <Avatar profile={p} size={84} />
                  <span>{nm(p.firstName)}</span>
                  {closedFor(p.id) && <span className="badge-role" aria-hidden="true">🌙</span>}
                  {p.role === 'parent' && <span className="badge-role">{p.adminLevel === 'super_admin' ? '👑' : '⭐'}</span>}
                </button>
              ))}
            </div>
            <Alert kind="error">{error}</Alert>
            <LanguageSwitch />
          </>
        ) : (
          <div className="card narrow stack" style={{ alignItems: 'center' }}>
            <Avatar profile={selected} size={96} />
            {closed ? (
              <div className="stack" style={{ textAlign: 'center' }} role="status">
                <h2 style={{ margin: 0 }}>🌙 {t('tablet.closedTitle', { name: selected.firstName })}</h2>
                <p style={{ margin: 0 }}>{hours(closed.next)}</p>
                <p className="small dim" style={{ margin: 0 }}>{t('tablet.askParent')}</p>
              </div>
            ) : <>
            <h2 style={{ textAlign: 'center' }}>{t('login.enterPin', { name: selected.firstName })}</h2>
            <PinPad key={`${selected.id}-${errTick}`} onSubmit={submit} busy={busy} error={errTick > 0 && !!error} />
            </>}
            <Alert kind="error">{error}</Alert>
            <button className="btn ghost small" onClick={() => { setSelected(null); setError(''); setErrTick(0); }}>
              {t('login.change')}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
