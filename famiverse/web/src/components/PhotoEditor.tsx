import { useRef, useState, type PointerEvent } from 'react';
import type { Crop, Profile } from '../api';
import { useI18n } from '../i18n';
import { Alert, Avatar, useErrorText } from './ui';

/** Import, remplacement et recadrage d'une photo de profil (le recadrage est enregistré, l'image d'origine conservée). */
export function PhotoEditor({ profile, onUpload, onCrop, onRemove, disabled }: {
  profile: Profile;
  onUpload: (f: File) => Promise<Profile>;
  onCrop: (c: Crop) => Promise<Profile>;
  onRemove?: () => Promise<Profile>;
  disabled?: boolean;
}) {
  const { t } = useI18n();
  const errText = useErrorText();
  const own = profile.ownPhoto ?? profile; // la photo elle-même, pas le personnage
  const [crop, setCrop] = useState<Crop>(own.photoCrop ?? { x: 50, y: 50, zoom: 1 });
  const [msg, setMsg] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const drag = useRef<{ x: number; y: number; crop: Crop } | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  async function run(fn: () => Promise<Profile>, okText?: string) {
    setBusy(true); setMsg(null);
    try {
      const p = await fn();
      setCrop((p.ownPhoto ?? p).photoCrop ?? { x: 50, y: 50, zoom: 1 });
      if (okText) setMsg({ kind: 'ok', text: okText });
    } catch (e) { setMsg({ kind: 'error', text: errText(e) }); } finally { setBusy(false); }
  }

  const onDown = (e: PointerEvent<HTMLDivElement>) => {
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
    drag.current = { x: e.clientX, y: e.clientY, crop };
  };
  const onMove = (e: PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d) return;
    // Faire glisser vers la droite montre la partie gauche de l'image.
    const k = 100 / (220 * d.crop.zoom);
    const clamp = (v: number) => Math.min(100, Math.max(0, v));
    setCrop({ ...d.crop, x: clamp(d.crop.x - (e.clientX - d.x) * k), y: clamp(d.crop.y - (e.clientY - d.y) * k) });
  };

  return (
    <div className="stack">
      {own.photoUrl ? (
        <>
          <div className="cropper" onPointerDown={disabled ? undefined : onDown} onPointerMove={onMove} onPointerUp={() => { drag.current = null; }}>
            <img src={own.photoUrl} alt="" draggable={false}
              style={{ objectPosition: `${crop.x}% ${crop.y}%`, transform: `scale(${crop.zoom})`, transformOrigin: `${crop.x}% ${crop.y}%` }} />
          </div>
          <p className="dim small" style={{ textAlign: 'center' }}>{t('profile.cropHelp')}</p>
          <label className="field"><span>{t('profile.zoom')}</span>
            <input type="range" min={1} max={4} step={0.05} value={crop.zoom} disabled={disabled}
              onChange={(e) => setCrop({ ...crop, zoom: Number(e.target.value) })} /></label>
          <div className="row">
            <button className="btn small" disabled={busy || disabled} onClick={() => void run(() => onCrop(crop), t('common.saved'))}>{t('profile.saveCrop')}</button>
            <button className="btn ghost small" disabled={busy || disabled} onClick={() => fileInput.current?.click()}>{t('profile.replacePhoto')}</button>
            {onRemove && <button className="btn danger small" disabled={busy || disabled} onClick={() => void run(onRemove)}>{t('children.removePhoto')}</button>}
          </div>
        </>
      ) : (
        <div className="row">
          <Avatar profile={{ ...profile, photoUrl: null }} size={72} />
          <button className="btn small" disabled={busy || disabled} onClick={() => fileInput.current?.click()}>{t('profile.importPhoto')}</button>
        </div>
      )}
      <input ref={fileInput} type="file" accept="image/jpeg,image/png,image/webp" hidden
        onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void run(() => onUpload(f)); }} />
      {msg && <Alert kind={msg.kind}>{msg.text}</Alert>}
    </div>
  );
}
