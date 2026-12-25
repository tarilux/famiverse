import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { api } from '../api';
import { useI18n } from '../i18n';
import { useSession } from '../session';
import { Alert, Avatar, useErrorText } from './ui';

/** Profil : créer ou modifier son personnage, et choisir ce qui s'affiche (personnage, ou photo / avatar). */
export function CharacterCard({ allowed }: { allowed: boolean }) {
  const { t } = useI18n();
  const { user, setUser } = useSession();
  const errText = useErrorText();
  const [err, setErr] = useState('');
  if (!user || user.guest) return null;
  const ch = user.character ?? { made: false, shown: false };
  const show = async (v: boolean) => {
    setErr('');
    try { setUser((await api.showCharacter(v)).user); } catch (e) { setErr(errText(e)); }
  };
  return (
    <section className="card stack">
      <h2>{t('chr.title')}</h2>
      {allowed ? (
        <>
          <div className="row"><Avatar profile={user} size={88} /><p className="dim" style={{ flex: 1, margin: 0 }}>{t(ch.made ? 'chr.cardMade' : 'chr.cardNone')}</p></div>
          <Link className="btn" style={{ justifyContent: 'center', textAlign: 'center' }} to="/personnage">{t(ch.made ? 'chr.edit' : 'chr.create')}</Link>
          {ch.made && (
            <div className="segmented" role="radiogroup" aria-label={t('chr.shownLabel')}>
              {([true, false] as const).map((v) => (
                <button key={String(v)} type="button" role="radio" aria-checked={ch.shown === v} className={ch.shown === v ? 'on' : ''} onClick={() => void show(v)}>
                  {v ? t('chr.showCharacter') : t(user.ownPhoto?.photoUrl ? 'chr.showPhoto' : 'chr.showAvatar')}</button>
              ))}
            </div>
          )}
        </>
      ) : <p className="dim">{t('profile.noPermission')}</p>}
      <Alert kind="error">{err}</Alert>
      {user.role === 'parent' && <Fetes />}
    </section>
  );
}

/** Parent : ouvrir la collection « Fêtes » jusqu'à une date (Ramadan, Aïd… changent de date chaque année). */
function Fetes() {
  const { t, locale } = useI18n();
  const errText = useErrorText();
  const [until, setUntil] = useState<string | null | undefined>(undefined);
  const [date, setDate] = useState('');
  const [err, setErr] = useState('');
  useEffect(() => { api.character().then((s) => setUntil(s.fetesUntil)).catch((e) => setErr(errText(e))); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const save = async (v: string | null) => {
    setErr('');
    try { setUntil((await api.setCharacterFetes(v)).fetesUntil); setDate(''); } catch (e) { setErr(errText(e)); }
  };
  const long = (d: string) => new Intl.DateTimeFormat(locale === 'ar' ? 'ar-MA-u-nu-latn' : 'fr-FR', { dateStyle: 'long' }).format(new Date(`${d}T12:00:00`));
  return (
    <div className="stack" style={{ borderTop: '1px solid var(--glass-border)', paddingTop: 14 }}>
      <h3 style={{ margin: 0 }}>🌙 {t('chr.fetesTitle')}</h3>
      <p className="dim small" style={{ margin: 0 }}>{t('chr.fetesHelp')}</p>
      {until ? (
        <div className="row"><b style={{ flex: 1 }}>{t('chr.fetesOpen', { date: long(until) })}</b>
          <button type="button" className="btn ghost small" onClick={() => void save(null)}>{t('chr.fetesClose')}</button></div>
      ) : until === null && (
        <form className="row" onSubmit={(e) => { e.preventDefault(); void save(date); }}>
          <label className="field" style={{ flex: 1 }}><span>{t('chr.fetesUntil')}</span>
            <input className="input" type="date" required value={date} onChange={(e) => setDate(e.target.value)} /></label>
          <button className="btn small" style={{ alignSelf: 'flex-end' }}>{t('chr.fetesOpenBtn')}</button>
        </form>
      )}
      <Alert kind="error">{err}</Alert>
    </div>
  );
}
