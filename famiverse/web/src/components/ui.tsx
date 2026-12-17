import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ApiError, type Profile } from '../api';
import { useI18n } from '../i18n';
import type { MessageKey } from '../i18n/fr';

export const AVATARS: Record<string, string> = {
  wizard: '🧙', fairy: '🧚', unicorn: '🦄', dragon: '🐉', owl: '🦉', fox: '🦊', cat: '🐱', lion: '🦁',
  panda: '🐼', rocket: '🚀', astronaut: '🧑‍🚀', robot: '🤖', star: '⭐', crown: '👑', butterfly: '🦋', dolphin: '🐬',
};

export function Avatar({ profile, size = 64 }: { profile: Pick<Profile, 'firstName' | 'avatarKey' | 'photoUrl' | 'photoCrop'>; size?: number }) {
  const { nm } = useI18n();
  const crop = profile.photoCrop ?? { x: 50, y: 50, zoom: 1 };
  return (
    <div className="avatar" style={{ width: size, height: size }} aria-hidden="true">
      {profile.photoUrl ? (
        <img src={profile.photoUrl} alt="" style={{ objectPosition: `${crop.x}% ${crop.y}%`, transform: `scale(${crop.zoom})`, transformOrigin: `${crop.x}% ${crop.y}%` }} />
      ) : (
        <span className="emoji" style={{ fontSize: size * 0.55 }}>
          {profile.avatarKey ? AVATARS[profile.avatarKey] ?? '✨' : nm(profile.firstName).slice(0, 1).toUpperCase()}
        </span>
      )}
    </div>
  );
}

export function AvatarPicker({ value, onChange, disabled }: { value: string | null; onChange: (k: string) => void; disabled?: boolean }) {
  return (
    <div className="avatar-picker" role="radiogroup">
      {Object.entries(AVATARS).map(([k, e]) => (
        <button key={k} type="button" role="radio" aria-checked={value === k} aria-label={k}
          className={value === k ? 'selected' : ''} disabled={disabled} onClick={() => onChange(k)}>{e}</button>
      ))}
    </div>
  );
}

/** Pavé numérique pour la saisie du code (chiffres toujours de gauche à droite, même en arabe). */
export function PinPad({ length = 6, min = 4, onSubmit, busy, error }: {
  length?: number; min?: number; onSubmit: (pin: string) => void; busy?: boolean; error?: boolean;
}) {
  const { t } = useI18n();
  const [pin, setPin] = useState('');
  const pinRef = useRef('');
  pinRef.current = pin;
  useEffect(() => { if (error) setPin(''); }, [error]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement) return;
      if (/^\d$/.test(e.key)) setPin((p) => (p.length < length ? p + e.key : p));
      else if (e.key === 'Backspace') setPin((p) => p.slice(0, -1));
      else if (e.key === 'Enter' && pinRef.current.length >= min) onSubmit(pinRef.current);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [length, min, onSubmit]);

  const press = (d: string) => setPin((p) => (p.length < length ? p + d : p));
  return (
    <div className={error ? 'shake' : ''}>
      <div className="pin-dots" aria-label={`${pin.length}/${length}`}>
        {Array.from({ length }, (_, i) => <span key={i} className={i < pin.length ? 'on' : ''} />)}
      </div>
      <div className="pinpad">
        {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((d) => (
          <button key={d} type="button" onClick={() => press(d)} disabled={busy}>{d}</button>
        ))}
        <button type="button" className="text" onClick={() => setPin((p) => p.slice(0, -1))} disabled={busy}>{t('pin.delete')}</button>
        <button type="button" onClick={() => press('0')} disabled={busy}>0</button>
        <button type="button" className="text" onClick={() => onSubmit(pin)} disabled={busy || pin.length < min} aria-label="OK">✓</button>
      </div>
    </div>
  );
}

export function Confirm({ message, onConfirm, onCancel }: { message: string; onConfirm: () => void; onCancel: () => void }) {
  const { t } = useI18n();
  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true">
      <div className="card narrow stack">
        <p>{message}</p>
        <div className="row" style={{ justifyContent: 'flex-end' }}>
          <button className="btn ghost" onClick={onCancel}>{t('common.cancel')}</button>
          <button className="btn danger" onClick={onConfirm} autoFocus>{t('common.confirm')}</button>
        </div>
      </div>
    </div>
  );
}

/** Traduit une erreur renvoyée par le serveur en message lisible. */
export function useErrorText() {
  const { t } = useI18n();
  return (e: unknown): string => {
    if (e instanceof ApiError) {
      const key = `errors.${e.code}` as MessageKey;
      const s = t(key);
      return s === key ? t('errors.generic') : s;
    }
    return t('errors.generic');
  };
}

export function Alert({ kind, children }: { kind: 'error' | 'ok'; children: ReactNode }) {
  return children ? <div className={`alert ${kind}`} role={kind === 'error' ? 'alert' : 'status'}>{children}</div> : null;
}

export function LanguageSwitch({ onChanged }: { onChanged?: (l: 'fr' | 'ar') => void }) {
  const { locale, setLocale, t } = useI18n();
  const next = locale === 'fr' ? 'ar' : 'fr';
  return (
    <button className="btn ghost small" onClick={() => { setLocale(next); onChanged?.(next); }}>
      {locale === 'fr' ? t('lang.ar') : t('lang.fr')}
    </button>
  );
}
