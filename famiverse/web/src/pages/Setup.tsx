import { useState, type FormEvent } from 'react';
import { api } from '../api';
import { Logo } from '../components/Logo';
import { Alert, LanguageSwitch, useErrorText } from '../components/ui';
import { useI18n } from '../i18n';
import { useSession } from '../session';

export function Setup() {
  const { t, locale } = useI18n();
  const { refresh } = useSession();
  const errText = useErrorText();
  const [f, setF] = useState({ familyName: '', parentFirstName: '', pin: '', pin2: '' });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError('');
    if (f.pin !== f.pin2) return setError(t('setup.pinMismatch'));
    setBusy(true);
    try {
      await api.setup({ familyName: f.familyName, parentFirstName: f.parentFirstName, pin: f.pin, locale });
      await refresh();
    } catch (err) {
      setError(errText(err));
    } finally {
      setBusy(false);
    }
  }

  const pinProps = { type: 'password', inputMode: 'numeric' as const, pattern: '\\d{4,6}', minLength: 4, maxLength: 6, required: true, autoComplete: 'new-password', className: 'input' };
  return (
    <div className="center">
      <form className="card narrow stack" onSubmit={submit}>
        <div className="row" style={{ justifyContent: 'space-between' }}>
          <Logo size={72} />
          <LanguageSwitch />
        </div>
        <h1>{t('setup.title')}</h1>
        <p className="dim">{t('setup.intro')}</p>
        <label className="field"><span>{t('setup.familyName')}</span>
          <input className="input" required maxLength={60} value={f.familyName} onChange={(e) => setF({ ...f, familyName: e.target.value })} /></label>
        <label className="field"><span>{t('setup.parentName')}</span>
          <input className="input" required maxLength={40} value={f.parentFirstName} onChange={(e) => setF({ ...f, parentFirstName: e.target.value })} /></label>
        <label className="field"><span>{t('setup.pin')}</span>
          <input {...pinProps} value={f.pin} onChange={(e) => setF({ ...f, pin: e.target.value.replace(/\D/g, '') })} /></label>
        <label className="field"><span>{t('setup.pinConfirm')}</span>
          <input {...pinProps} value={f.pin2} onChange={(e) => setF({ ...f, pin2: e.target.value.replace(/\D/g, '') })} /></label>
        <Alert kind="error">{error}</Alert>
        <button className="btn gold" disabled={busy}>{t('setup.submit')}</button>
      </form>
    </div>
  );
}
