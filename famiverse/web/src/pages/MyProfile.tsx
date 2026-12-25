import { useState, type FormEvent } from 'react';
import { api } from '../api';
import { CharacterCard } from '../components/CharacterCard';
import { PhotoEditor } from '../components/PhotoEditor';
import { Alert, AvatarPicker, useErrorText } from '../components/ui';
import { useI18n } from '../i18n';
import { useSession } from '../session';
import { applyTheme, type ThemePref } from '../theme';

export function MyProfile() {
  const { t } = useI18n();
  const { user, setUser } = useSession();
  const errText = useErrorText();
  const me = user!;
  const can = (p: 'pin.change' | 'avatar.change' | 'photo.upload') => me.role === 'parent' || me.permissions?.[p] !== false;

  const [pins, setPins] = useState({ current: '', next: '' });
  const [pinMsg, setPinMsg] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const [avatarErr, setAvatarErr] = useState('');
  const theme: ThemePref = (me.displayPrefs as { theme?: ThemePref } | undefined)?.theme ?? 'auto';
  const [themeErr, setThemeErr] = useState('');
  async function chooseTheme(p: ThemePref) {
    setThemeErr('');
    applyTheme(p); // tout de suite, sans attendre le serveur
    try { setUser((await api.updateMe({ displayPrefs: { theme: p } })).user); } catch (e) { applyTheme(theme); setThemeErr(errText(e)); }
  }

  async function changePin(e: FormEvent) {
    e.preventDefault();
    setPinMsg(null);
    try {
      await api.changePin(pins.current, pins.next);
      setPins({ current: '', next: '' });
      setPinMsg({ kind: 'ok', text: t('profile.pinChanged') });
    } catch (err) { setPinMsg({ kind: 'error', text: errText(err) }); }
  }

  const pinInput = (v: string, on: (s: string) => void, label: string) => (
    <label className="field"><span>{label}</span>
      <input className="input" type="password" inputMode="numeric" pattern="\d{4,6}" minLength={4} maxLength={6} required
        autoComplete="off" value={v} onChange={(e) => on(e.target.value.replace(/\D/g, ''))} /></label>
  );

  return (
    <div className="stack" style={{ gap: 20 }}>
      <h1>{t('profile.title')}</h1>
      <div className="grid">
        <section className="card stack">
          <h2>{t('profile.theme')}</h2>
          <div className="segmented" role="radiogroup" aria-label={t('profile.theme')}>
            {(['auto', 'light', 'dark'] as const).map((p) => (
              <button key={p} type="button" role="radio" aria-checked={theme === p} className={theme === p ? 'on' : ''} onClick={() => void chooseTheme(p)}>
                {t(`profile.theme.${p}`)}</button>
            ))}
          </div>
          <p className="dim small" style={{ margin: 0 }}>{t('profile.themeHelp')}</p>
          <Alert kind="error">{themeErr}</Alert>
        </section>
        <CharacterCard allowed={can('avatar.change')} />
        <section className="card stack">
          <h2>{t('profile.photo')}</h2>
          {can('photo.upload') ? (
            <PhotoEditor profile={me}
              onUpload={async (f) => { const r = await api.uploadMyPhoto(f); setUser(r.user); return r.user; }}
              onCrop={async (c) => { const r = await api.updateMe({ photoCrop: c }); setUser(r.user); return r.user; }}
              onRemove={async () => { const r = await api.deleteMyPhoto(); setUser(r.user); return r.user; }} />
          ) : <p className="dim">{t('profile.noPermission')}</p>}
        </section>

        <section className="card stack">
          <h2>{t('profile.chooseAvatar')}</h2>
          {can('avatar.change') ? (
            <AvatarPicker value={me.avatarKey} onChange={async (k) => {
              setAvatarErr('');
              try { setUser((await api.updateMe({ avatarKey: k })).user); } catch (e) { setAvatarErr(errText(e)); }
            }} />
          ) : <p className="dim">{t('profile.noPermission')}</p>}
          <Alert kind="error">{avatarErr}</Alert>
        </section>

        <section className="card">
          <form className="stack" onSubmit={changePin}>
            <h2>{t('profile.changePin')}</h2>
            {can('pin.change') ? (
              <>
                {pinInput(pins.current, (s) => setPins({ ...pins, current: s }), t('profile.currentPin'))}
                {pinInput(pins.next, (s) => setPins({ ...pins, next: s }), t('profile.newPin'))}
                {pinMsg && <Alert kind={pinMsg.kind}>{pinMsg.text}</Alert>}
                <button className="btn">{t('common.save')}</button>
              </>
            ) : <p className="dim">{t('profile.noPermission')}</p>}
          </form>
        </section>
      </div>
    </div>
  );
}
