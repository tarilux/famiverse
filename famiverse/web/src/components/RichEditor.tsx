import { useEffect, useRef, useState, type CSSProperties } from 'react';
import Quill from 'quill';
import 'quill/dist/quill.snow.css';
import { api } from '../api';
import { useI18n } from '../i18n';
import type { MessageKey } from '../i18n/fr';
import { useErrorText } from './ui';
import type { RichOp } from './rich';

/* ---------- Éléments spéciaux : séparateur, image de la famille, ligne « libellé … valeur » ---------- */
type BlotCtor = { new (...a: never[]): object; create(v?: unknown): HTMLElement; blotName: string; tagName: string; className?: string };
const BlockEmbed = Quill.import('blots/block/embed') as unknown as BlotCtor;

class DividerBlot extends BlockEmbed {
  static blotName = 'divider'; static tagName = 'HR'; static className = 'rich-divider';
  static value() { return true; }
}
class FamImageBlot extends BlockEmbed {
  static blotName = 'image'; static tagName = 'FIGURE'; static className = 'rich-image';
  static create(value: unknown) {
    const node = super.create(value);
    const id = Number(value);
    node.setAttribute('contenteditable', 'false');
    node.dataset.id = String(id);
    const img = document.createElement('img');
    img.src = api.documentImageUrl(id); img.alt = '';
    node.appendChild(img);
    return node;
  }
  static value(node: HTMLElement) { return Number(node.dataset.id); }
}
class RowBlot extends BlockEmbed {
  static blotName = 'row'; static tagName = 'DIV'; static className = 'rich-row';
  static create(value: unknown) {
    const v = (value ?? {}) as { label?: string; value?: string };
    const node = super.create(value);
    node.setAttribute('contenteditable', 'false');
    node.dataset.label = v.label ?? ''; node.dataset.value = v.value ?? '';
    const a = document.createElement('span'); a.textContent = v.label ?? ''; a.dir = 'auto';
    const dots = document.createElement('span'); dots.className = 'rich-row-dots';
    const b = document.createElement('b'); b.textContent = v.value ?? ''; b.dir = 'auto';
    node.append(a, dots, b);
    return node;
  }
  static value(node: HTMLElement) { return { label: node.dataset.label ?? '', value: node.dataset.value ?? '' }; }
}
Quill.register({ 'formats/divider': DividerBlot, 'formats/image': FamImageBlot, 'formats/row': RowBlot } as never, true);

/** Palette : nuances de gris d'abord (demande de Papa), puis les couleurs habituelles de Quill. */
export const RICH_COLORS = [
  '#000000', '#333333', '#555555', '#777777', '#999999', '#bbbbbb', '#dddddd',
  '#ffffff', '#e60000', '#ff9900', '#ffff00', '#008a00', '#0066cc', '#9933ff',
  '#f2f2f2', '#facccc', '#ffebcc', '#ffffcc', '#cce8cc', '#cce0f5', '#ebd6ff',
  '#eeeeee', '#f06666', '#ffc266', '#ffff66', '#66b966', '#66a3e0', '#c285ff',
  '#cccccc', '#a10000', '#b26b00', '#b2b200', '#006100', '#0047b2', '#6b24b2',
  '#444444', '#5c0000', '#663d00', '#666600', '#003700', '#002966', '#3d1466',
];

type RowEdit = { index: number | null; at?: number; label: string; value: string };

/** Où poser un élément pleine ligne : avant la ligne si le curseur est à son début ou si elle est vide, sinon juste après. */
function blockSpot(q: Quill): number {
  const sel = q.getSelection(true);
  const index = sel ? sel.index + sel.length : Math.max(0, q.getLength() - 1);
  const [line, offset] = q.getLine(index);
  if (!line) return index;
  const start = q.getIndex(line);
  return line.length() <= 1 || offset === 0 ? start : start + line.length();
}
/** Pose un élément pleine ligne et garde toujours une ligne de texte après lui, pour continuer à écrire. */
function placeBlock(q: Quill, at: number, name: string, value: unknown) {
  q.insertEmbed(at, name, value, 'user');
  if (at + 1 >= q.getLength()) q.insertText(at + 1, '\n', 'user');
  q.setSelection(at + 1, 0, 'user');
}

/**
 * Éditeur de documents façon Quill : on écrit directement dans la page et on met en forme avec la barre d'outils.
 * Contenu non contrôlé : value n'est lu qu'à l'ouverture ; chaque changement est remonté par onChange.
 */
export function RichEditor({ value, onChange }: { value: RichOp[]; onChange: (ops: RichOp[]) => void }) {
  const { t, dir } = useI18n();
  const errText = useErrorText();
  const toolbarRef = useRef<HTMLDivElement>(null);
  const editorRef = useRef<HTMLDivElement>(null);
  const quillRef = useRef<Quill | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const [row, setRow] = useState<RowEdit | null>(null);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!editorRef.current || !toolbarRef.current || quillRef.current) return;
    const q = new Quill(editorRef.current, {
      theme: 'snow',
      placeholder: t('rich.placeholder'),
      modules: {
        toolbar: {
          container: toolbarRef.current,
          handlers: {
            image: () => fileRef.current?.click(),
            divider: () => placeBlock(q, blockSpot(q), 'divider', true),
            row: () => setRow({ index: null, at: blockSpot(q), label: '', value: '' }),
          },
        },
        history: { delay: 800, maxStack: 200, userOnly: true },
      },
    });
    // Images collées depuis internet : refusées (seules les images envoyées dans FAMIVERSE sont imprimables).
    const Delta = Quill.import('delta') as unknown as new () => object;
    q.clipboard.addMatcher('IMG', () => new Delta() as never);
    // Chaque paragraphe prend le sens de sa première lettre (arabe : à droite), comme sur le ticket.
    const autoDir = () => {
      for (const el of q.root.querySelectorAll(':scope > p, :scope > h1, :scope > h2, :scope > h3, :scope > blockquote, :scope > ol > li, .ql-code-block')) {
        if (!el.classList.contains('ql-direction-rtl') && el.getAttribute('dir') !== 'auto') el.setAttribute('dir', 'auto');
      }
    };
    q.setContents(value as never, 'silent');
    q.history.clear();
    autoDir();
    q.on('text-change', () => { autoDir(); onChangeRef.current(q.getContents().ops as RichOp[]); });
    // Un clic sur une ligne « libellé … valeur » la rouvre pour la modifier.
    q.root.addEventListener('click', (e) => {
      const el = (e.target as HTMLElement).closest('.rich-row') as HTMLElement | null;
      if (!el) return;
      const blot = Quill.find(el);
      if (!blot || blot instanceof Quill) return;
      setRow({ index: q.getIndex(blot as never), label: el.dataset.label ?? '', value: el.dataset.value ?? '' });
    });
    quillRef.current = q;
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  async function addImage(file: File) {
    const q = quillRef.current;
    if (!q) return;
    setError(''); setUploading(true);
    const at = blockSpot(q);
    try {
      const r = await api.uploadDocumentImage(file);
      placeBlock(q, Math.min(at, q.getLength()), 'image', r.image.id);
    } catch (e) { setError(errText(e)); }
    setUploading(false);
    if (fileRef.current) fileRef.current.value = '';
  }

  function saveRow() {
    const q = quillRef.current;
    if (!q || !row || !row.label.trim()) return;
    const v = { label: row.label.trim(), value: row.value.trim() };
    if (row.index !== null) {
      q.deleteText(row.index, 1, 'user');
      q.insertEmbed(row.index, 'row', v, 'user');
    } else placeBlock(q, Math.min(row.at ?? q.getLength() - 1, q.getLength()), 'row', v);
    setRow(null);
  }
  function removeRow() {
    const q = quillRef.current;
    if (q && row?.index !== null && row) q.deleteText(row.index!, 1, 'user');
    setRow(null);
  }

  const tip = (k: string) => t(`rich.${k}` as MessageKey);
  // Textes de la bulle des liens (Quill les écrit en anglais avec du CSS). Les menus déroulants prennent le texte des <option>.
  const labels = {
    '--rq-visit': `"${tip('visit')}"`, '--rq-enter': `"${tip('enterLink')}"`, '--rq-edit': `"${tip('editLink')}"`,
    '--rq-remove': `"${tip('removeLink')}"`, '--rq-save': `"${tip('saveLink')}"`,
  } as CSSProperties;

  return (
    <div className="rich-editor" style={labels} dir={dir}>
      <div ref={toolbarRef} className="rich-toolbar" dir="ltr">
        <span className="ql-formats">
          <select className="ql-header" defaultValue="" title={tip('header')}>
            <option value="1">{tip('h1')}</option><option value="2">{tip('h2')}</option><option value="3">{tip('h3')}</option><option value="">{tip('normal')}</option>
          </select>
          <select className="ql-font" defaultValue="" title={tip('font')}>
            <option value="">{tip('sans')}</option><option value="serif">{tip('serif')}</option><option value="monospace">{tip('mono')}</option>
          </select>
          <select className="ql-size" defaultValue="" title={tip('size')}>
            <option value="small">{tip('small')}</option><option value="">{tip('normal')}</option><option value="large">{tip('large')}</option><option value="huge">{tip('huge')}</option>
          </select>
        </span>
        <span className="ql-formats">
          <button type="button" className="ql-bold" title={tip('bold')} />
          <button type="button" className="ql-italic" title={tip('italic')} />
          <button type="button" className="ql-underline" title={tip('underline')} />
          <button type="button" className="ql-strike" title={tip('strike')} />
        </span>
        <span className="ql-formats">
          <button type="button" className="ql-blockquote" title={tip('quote')} />
          <button type="button" className="ql-code-block" title={tip('code')} />
          <button type="button" className="ql-link" title={tip('link')} />
        </span>
        <span className="ql-formats">
          <button type="button" className="ql-list" value="ordered" title={tip('ordered')} />
          <button type="button" className="ql-list" value="bullet" title={tip('bullet')} />
          <button type="button" className="ql-list" value="check" title={tip('check')} />
        </span>
        <span className="ql-formats">
          <button type="button" className="ql-script" value="sub" title={tip('sub')} />
          <button type="button" className="ql-script" value="super" title={tip('super')} />
        </span>
        <span className="ql-formats">
          <button type="button" className="ql-indent" value="-1" title={tip('outdent')} />
          <button type="button" className="ql-indent" value="+1" title={tip('indent')} />
        </span>
        <span className="ql-formats">
          <button type="button" className="ql-direction" value="rtl" title={tip('direction')} />
        </span>
        <span className="ql-formats">
          <select className="ql-color" defaultValue="" title={tip('color')}>
            {RICH_COLORS.map((c) => <option key={c} value={c} />)}
          </select>
          <select className="ql-background" defaultValue="" title={tip('background')}>
            {RICH_COLORS.map((c) => <option key={c} value={c} />)}
          </select>
        </span>
        <span className="ql-formats">
          <select className="ql-align" defaultValue="" title={tip('align')}>
            <option value="" /><option value="center" /><option value="right" /><option value="justify" />
          </select>
        </span>
        <span className="ql-formats">
          <button type="button" className="ql-clean" title={tip('clean')} />
        </span>
        <span className="ql-formats">
          <button type="button" className="ql-divider rich-tool" title={tip('divider')}>➖</button>
          <button type="button" className="ql-row rich-tool" title={tip('row')}>⇄</button>
          {/* Quill dessine lui-même l'icône de l'image : ne rien mettre dedans. */}
          <button type="button" className="ql-image" title={tip('image')} disabled={uploading} />
        </span>
      </div>
      {uploading && <p className="small dim" style={{ margin: '6px 0' }}>⏳ {t('editor.uploading')}</p>}
      <div ref={editorRef} className="rich-paper" />
      <input ref={fileRef} type="file" accept="image/jpeg,image/png,image/webp" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) void addImage(f); }} />
      {error && <div className="alert error" role="alert" style={{ marginTop: 8 }}>{error}</div>}

      {row && (
        <div className="modal-backdrop" role="dialog" aria-modal="true">
          <div className="card narrow stack">
            <h2 style={{ margin: 0 }}>⇄ {tip('row')}</h2>
            <p className="dim small" style={{ margin: 0 }}>{tip('rowHelp')}</p>
            <div className="grid2">
              <label className="field"><span>{t('editor.rowLabel')}</span>
                <input className="input" dir="auto" maxLength={80} value={row.label} autoFocus onChange={(e) => setRow({ ...row, label: e.target.value })} /></label>
              <label className="field"><span>{t('editor.rowValue')}</span>
                <input className="input" dir="auto" maxLength={80} value={row.value} onChange={(e) => setRow({ ...row, value: e.target.value })}
                  onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); saveRow(); } }} /></label>
            </div>
            <div className="row" style={{ justifyContent: 'flex-end', gap: 8 }}>
              {row.index !== null && <button type="button" className="btn ghost danger" onClick={removeRow}>{tip('rowRemove')}</button>}
              <button type="button" className="btn ghost" onClick={() => setRow(null)}>{t('common.cancel')}</button>
              <button type="button" className="btn gold" disabled={!row.label.trim()} onClick={saveRow}>{t('common.confirm')}</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
