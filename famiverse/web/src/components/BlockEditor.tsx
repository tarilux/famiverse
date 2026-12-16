import { useRef, useState } from 'react';
import { api, type EditorBlock, type EditorBlockType, type TicketBlock } from '../api';
import { useI18n } from '../i18n';
import type { MessageKey } from '../i18n/fr';
import { useErrorText } from './ui';

/** Éditeur avancé de documents (V1.1) : des blocs empilés, qu'on ajoute, déplace et retire. */
export const MAX_BLOCKS = 200;
const ICONS: Record<EditorBlockType, string> = {
  title: '🔠', heading: '🅷', text: '¶', small: '🔡', center: '↔️', bullet: '•', check: '☑️', quote: '❝', row: '⇄', divider: '➖', space: '⬜', image: '🖼️',
};
const ORDER: EditorBlockType[] = ['title', 'heading', 'text', 'bullet', 'check', 'quote', 'row', 'small', 'center', 'divider', 'space', 'image'];

export function emptyBlock(type: Exclude<EditorBlockType, 'image'>): EditorBlock {
  switch (type) {
    case 'check': return { type, text: '', checked: false };
    case 'quote': return { type, text: '', by: '' };
    case 'row': return { type, label: '', value: '' };
    case 'divider': case 'space': return { type };
    default: return { type, text: '' };
  }
}

/** Ancien document texte → blocs (un paragraphe = un bloc). */
export const textToBlocks = (text: string): EditorBlock[] =>
  text.split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean).map((p) => ({ type: 'text', text: p }));

/** Support imprimable fourni (blocs du ticket) → blocs de l'éditeur, pour en faire une copie modifiable. */
export function ticketToBlocks(list: TicketBlock[]): EditorBlock[] {
  const out: EditorBlock[] = [];
  for (const b of list) {
    const text = b.text ?? '';
    if (['title', 'heading', 'text', 'small', 'center'].includes(b.t) && text) out.push({ type: b.t as 'text', text });
    else if (b.t === 'subtitle' && text) out.push({ type: 'center', text });
    else if (b.t === 'check' && text) out.push({ type: 'check', text, checked: Boolean(b.checked) });
    else if (b.t === 'quote' && text) out.push({ type: 'quote', text, ...(b.by ? { by: b.by } : {}) });
    else if (b.t === 'row' && b.label) out.push({ type: 'row', label: b.label, value: b.value ?? '' });
    else if (b.t === 'divider') out.push({ type: 'divider' });
    else if (b.t === 'space') out.push({ type: 'space' });
  }
  return out;
}

/** Retire les blocs vides avant l'enregistrement (un texte vide n'a rien à imprimer). */
export function cleanBlocks(blocks: EditorBlock[]): EditorBlock[] {
  return blocks.flatMap((b): EditorBlock[] => {
    if ('text' in b) {
      const text = b.text.trim();
      if (!text) return [];
      return [b.type === 'quote' ? { ...b, text, by: b.by?.trim() || undefined } : { ...b, text }];
    }
    if (b.type === 'row') return b.label.trim() ? [{ ...b, label: b.label.trim(), value: b.value.trim() }] : [];
    if (b.type === 'image') return [{ ...b, caption: b.caption?.trim() || undefined }];
    return [b];
  });
}

export function BlockEditor({ blocks, onChange }: { blocks: EditorBlock[]; onChange: (b: EditorBlock[]) => void }) {
  const { t } = useI18n();
  const errText = useErrorText();
  const fileRef = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState('');
  const label = (type: EditorBlockType) => t(`editor.block.${type}` as MessageKey);
  const set = (i: number, b: EditorBlock) => onChange(blocks.map((x, j) => (j === i ? b : x)));
  const move = (i: number, d: -1 | 1) => {
    const j = i + d;
    if (j < 0 || j >= blocks.length) return;
    const next = [...blocks];
    [next[i], next[j]] = [next[j], next[i]];
    onChange(next);
  };
  const full = blocks.length >= MAX_BLOCKS;

  async function addImage(file: File) {
    setError(''); setUploading(true);
    try {
      const r = await api.uploadDocumentImage(file);
      onChange([...blocks, { type: 'image', imageId: r.image.id }]);
    } catch (e) { setError(errText(e)); }
    setUploading(false);
    if (fileRef.current) fileRef.current.value = '';
  }

  return (
    <div className="stack" style={{ gap: 10 }}>
      {blocks.length === 0 && <p className="dim" style={{ margin: 0 }}>{t('editor.empty')}</p>}
      {blocks.map((b, i) => (
        <div key={i} className="editor-block">
          <div className="row" style={{ justifyContent: 'space-between', gap: 6 }}>
            <span className="small dim">{ICONS[b.type]} {label(b.type)}</span>
            <div className="row" style={{ gap: 4 }}>
              <button type="button" className="btn ghost small" aria-label={t('editor.up')} disabled={i === 0} onClick={() => move(i, -1)}>↑</button>
              <button type="button" className="btn ghost small" aria-label={t('editor.down')} disabled={i === blocks.length - 1} onClick={() => move(i, 1)}>↓</button>
              <button type="button" className="btn ghost small" aria-label={t('editor.remove')} onClick={() => onChange(blocks.filter((_, j) => j !== i))}>✕</button>
            </div>
          </div>
          {(b.type === 'title' || b.type === 'heading' || b.type === 'center' || b.type === 'bullet') && (
            <input className="input" dir="auto" maxLength={2000} value={b.text} aria-label={label(b.type)} onChange={(e) => set(i, { ...b, text: e.target.value })} />
          )}
          {(b.type === 'text' || b.type === 'small') && (
            <textarea className="input" dir="auto" rows={3} maxLength={2000} value={b.text} aria-label={label(b.type)} onChange={(e) => set(i, { ...b, text: e.target.value })} />
          )}
          {b.type === 'check' && (
            <div className="row" style={{ gap: 8 }}>
              <input type="checkbox" checked={b.checked} aria-label={t('editor.checked')} style={{ width: 20, height: 20 }} onChange={(e) => set(i, { ...b, checked: e.target.checked })} />
              <input className="input" style={{ flex: 1 }} dir="auto" maxLength={300} value={b.text} aria-label={label(b.type)} onChange={(e) => set(i, { ...b, text: e.target.value })} />
            </div>
          )}
          {b.type === 'quote' && (
            <>
              <textarea className="input" dir="auto" rows={2} maxLength={1000} value={b.text} aria-label={label(b.type)} onChange={(e) => set(i, { ...b, text: e.target.value })} />
              <input className="input" dir="auto" maxLength={60} value={b.by ?? ''} placeholder={t('editor.quoteBy')} aria-label={t('editor.quoteBy')} onChange={(e) => set(i, { ...b, by: e.target.value })} />
            </>
          )}
          {b.type === 'row' && (
            <div className="grid2">
              <input className="input" dir="auto" maxLength={80} value={b.label} placeholder={t('editor.rowLabel')} aria-label={t('editor.rowLabel')} onChange={(e) => set(i, { ...b, label: e.target.value })} />
              <input className="input" dir="auto" maxLength={80} value={b.value} placeholder={t('editor.rowValue')} aria-label={t('editor.rowValue')} onChange={(e) => set(i, { ...b, value: e.target.value })} />
            </div>
          )}
          {b.type === 'divider' && <hr className="editor-divider" />}
          {b.type === 'image' && (
            <>
              <img className="editor-image" src={api.documentImageUrl(b.imageId)} alt={b.caption || label('image')} />
              <input className="input" dir="auto" maxLength={120} value={b.caption ?? ''} placeholder={t('editor.caption')} aria-label={t('editor.caption')} onChange={(e) => set(i, { ...b, caption: e.target.value })} />
            </>
          )}
        </div>
      ))}
      {error && <div className="alert error" role="alert">{error}</div>}
      <div className="stack" style={{ gap: 6 }}>
        <span className="small">{full ? t('editor.full', { n: MAX_BLOCKS }) : t('editor.add')}</span>
        <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
          {ORDER.map((type) => type === 'image' ? (
            <button key={type} type="button" className="btn small" disabled={full || uploading} onClick={() => fileRef.current?.click()}>
              {ICONS[type]} {uploading ? t('editor.uploading') : label(type)}</button>
          ) : (
            <button key={type} type="button" className="btn ghost small" disabled={full} onClick={() => onChange([...blocks, emptyBlock(type)])}>{ICONS[type]} {label(type)}</button>
          ))}
        </div>
        <input ref={fileRef} type="file" accept="image/jpeg,image/png,image/webp" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) void addImage(f); }} />
      </div>
    </div>
  );
}

/** Affichage à l'écran d'un document fait de blocs. onToggle : cocher / décocher une case (index du bloc). */
export function BlocksView({ blocks, onToggle }: { blocks: EditorBlock[]; onToggle?: (i: number) => void }) {
  return (
    <div className="stack doc-view" style={{ gap: 8 }}>
      {blocks.map((b, i) => {
        switch (b.type) {
          case 'title': return <h2 key={i} dir="auto" style={{ margin: 0, textAlign: 'center' }}>{b.text}</h2>;
          case 'heading': return <h3 key={i} dir="auto" style={{ margin: '6px 0 0' }}>{b.text}</h3>;
          case 'text': return <p key={i} dir="auto" style={{ margin: 0, whiteSpace: 'pre-wrap' }}>{b.text}</p>;
          case 'small': return <p key={i} dir="auto" className="small dim" style={{ margin: 0, whiteSpace: 'pre-wrap' }}>{b.text}</p>;
          case 'center': return <p key={i} dir="auto" style={{ margin: 0, textAlign: 'center' }}>{b.text}</p>;
          case 'bullet': return <p key={i} dir="auto" style={{ margin: 0 }}>•&nbsp; {b.text}</p>;
          case 'check': return (
            <label key={i} className="check" dir="auto">
              <input type="checkbox" checked={b.checked} disabled={!onToggle} onChange={() => onToggle?.(i)} /> {b.text}
            </label>
          );
          case 'quote': return <blockquote key={i} dir="auto" className="doc-quote">« {b.text} »{b.by ? <span className="small dim"> — {b.by}</span> : null}</blockquote>;
          case 'row': return <div key={i} className="row" style={{ justifyContent: 'space-between' }}><span dir="auto">{b.label}</span><b dir="auto">{b.value}</b></div>;
          case 'divider': return <hr key={i} className="editor-divider" />;
          case 'space': return <div key={i} style={{ height: 12 }} />;
          case 'image': return (
            <figure key={i} style={{ margin: 0, textAlign: 'center' }}>
              <img className="editor-image" src={api.documentImageUrl(b.imageId)} alt={b.caption ?? ''} />
              {b.caption && <figcaption className="small dim" dir="auto">{b.caption}</figcaption>}
            </figure>
          );
        }
        return null;
      })}
    </div>
  );
}
