import type { EditorBlock } from '../api';

/**
 * Texte riche des documents (éditeur façon Quill, décision de Papa du 10 déc. 2026). Le contenu enregistré est la liste
 * d'opérations Quill (« Delta »). Ce fichier est le miroir de server/src/lib/rich.ts : garder les deux identiques.
 */
export interface RichAttrs {
  bold?: true; italic?: true; underline?: true; strike?: true; code?: true;
  color?: string; background?: string; link?: string; script?: 'sub' | 'super'; font?: 'serif' | 'monospace'; size?: 'small' | 'large' | 'huge';
  header?: 1 | 2 | 3; list?: 'bullet' | 'ordered' | 'checked' | 'unchecked'; blockquote?: true; 'code-block'?: true | string;
  indent?: number; align?: 'center' | 'right' | 'justify'; direction?: 'rtl';
}
export type RichInsert = string | { image: number } | { divider: true } | { row: { label: string; value: string } };
export interface RichOp { insert: RichInsert; attributes?: RichAttrs }

export interface Run {
  text: string; bold?: boolean; italic?: boolean; underline?: boolean; strike?: boolean; code?: boolean;
  color?: string; background?: string; link?: string; script?: 'sub' | 'super'; font?: 'serif' | 'monospace'; size?: 'small' | 'large' | 'huge';
}
export interface LineFormat {
  header?: 1 | 2 | 3; list?: 'bullet' | 'ordered' | 'checked' | 'unchecked'; blockquote?: boolean; code?: boolean;
  indent?: number; align?: 'center' | 'right' | 'justify'; rtl?: boolean;
}
export type RichLine =
  | { kind: 'text'; runs: Run[]; format: LineFormat; nl: number } // nl : numéro du « \n » de la ligne dans le document (-1 : aucun)
  | { kind: 'image'; imageId: number }
  | { kind: 'divider' }
  | { kind: 'row'; label: string; value: string };

const INLINE = ['bold', 'italic', 'underline', 'strike', 'code', 'color', 'background', 'link', 'script', 'font', 'size'] as const;
const LINE = ['header', 'list', 'blockquote', 'code-block', 'indent', 'align', 'direction'] as const;
const HEX = /^#[0-9a-f]{6}$/i;

function lineFormat(a: RichAttrs | undefined): LineFormat {
  const f: LineFormat = {};
  if (!a) return f;
  if (a.header) f.header = a.header;
  if (a.list) f.list = a.list;
  if (a.blockquote) f.blockquote = true;
  if (a['code-block']) f.code = true;
  if (a.indent) f.indent = a.indent;
  if (a.align) f.align = a.align;
  if (a.direction === 'rtl') f.rtl = true;
  return f;
}

const roman = (n: number) => [[10, 'x'], [9, 'ix'], [5, 'v'], [4, 'iv'], [1, 'i']].reduce((s, [v, r]) => { while (n >= (v as number)) { s += r; n -= v as number; } return s; }, '');
/** Numéro d'une liste numérotée, comme dans l'éditeur : 1. puis a. puis i. selon le retrait. */
export const orderedMarker = (n: number, level: number) =>
  `${level % 3 === 1 ? String.fromCharCode(96 + ((n - 1) % 26) + 1) : level % 3 === 2 ? roman(n) : n}.`;

/** Opérations → lignes (texte mis en forme, image, séparateur, ligne libellé/valeur). */
export function opsToLines(ops: RichOp[]): RichLine[] {
  const out: RichLine[] = [];
  let runs: Run[] = [];
  let nl = 0;
  ops.forEach((op) => {
    if (typeof op.insert !== 'string') {
      if (runs.length) { out.push({ kind: 'text', runs, format: {}, nl: -1 }); runs = []; }
      const e = op.insert;
      if ('image' in e) out.push({ kind: 'image', imageId: e.image });
      else if ('divider' in e) out.push({ kind: 'divider' });
      else out.push({ kind: 'row', label: e.row.label, value: e.row.value });
      return;
    }
    op.insert.split('\n').forEach((part, i) => {
      if (i > 0) { out.push({ kind: 'text', runs, format: lineFormat(op.attributes), nl: nl++ }); runs = []; }
      if (!part) return;
      const r: Run = { text: part };
      for (const k of INLINE) if (op.attributes?.[k] !== undefined) (r as unknown as Record<string, unknown>)[k] = op.attributes[k];
      runs.push(r);
    });
  });
  if (runs.length) out.push({ kind: 'text', runs, format: {}, nl: -1 });
  const last = out[out.length - 1];
  if (last && last.kind === 'text' && !last.runs.length && !Object.keys(last.format).length) out.pop();
  return out;
}

/**
 * Nettoie le contenu de l'éditeur avant l'enregistrement : seules les mises en forme connues sont gardées
 * (un copier-coller peut en apporter d'autres), couleurs en #rrggbb, liens web seulement, texte trop long coupé.
 */
export function cleanOps(ops: RichOp[]): RichOp[] {
  const out: RichOp[] = [];
  for (const op of ops) {
    if (typeof op.insert === 'object') {
      const e = op.insert;
      if ('image' in e && Number.isInteger(e.image)) out.push({ insert: { image: e.image } });
      else if ('divider' in e) out.push({ insert: { divider: true } });
      else if ('row' in e && e.row.label.trim()) out.push({ insert: { row: { label: e.row.label.trim().slice(0, 80), value: e.row.value.trim().slice(0, 80) } } });
      continue;
    }
    if (!op.insert) continue;
    const a: Record<string, unknown> = {};
    const src = (op.attributes ?? {}) as Record<string, unknown>;
    for (const k of [...INLINE, ...LINE]) {
      const v = src[k];
      if (v === undefined || v === null || v === false) continue;
      if ((k === 'color' || k === 'background') && !(typeof v === 'string' && HEX.test(v))) continue;
      if (k === 'link' && !(typeof v === 'string' && /^(https?:\/\/|mailto:)/i.test(v) && v.length <= 500)) continue;
      if (k === 'indent' && !(typeof v === 'number' && v >= 1 && v <= 8)) continue;
      if (k === 'code-block' && typeof v === 'string' && v.length > 20) { a[k] = true; continue; }
      a[k] = v;
    }
    // Un long texte est coupé en morceaux (10 000 caractères au plus par opération).
    for (let i = 0; i < op.insert.length; i += 10000) {
      out.push(Object.keys(a).length ? { insert: op.insert.slice(i, i + 10000), attributes: a as RichAttrs } : { insert: op.insert.slice(i, i + 10000) });
    }
  }
  if (!out.length || typeof out[out.length - 1].insert !== 'string' || !(out[out.length - 1].insert as string).endsWith('\n')) out.push({ insert: '\n' });
  return out;
}

/** Coche ou décoche la case de la ligne qui finit au « \n » numéro nl. */
export function toggleCheck(ops: RichOp[], nl: number): RichOp[] {
  const out: RichOp[] = [];
  let n = 0;
  for (const op of ops) {
    if (typeof op.insert !== 'string' || !op.insert.includes('\n')) { out.push(op); continue; }
    for (const p of op.insert.split(/(\n)/).filter(Boolean)) {
      const a = op.attributes;
      if (p === '\n' && n++ === nl && a && (a.list === 'checked' || a.list === 'unchecked')) {
        out.push({ insert: '\n', attributes: { ...a, list: a.list === 'checked' ? 'unchecked' : 'checked' } });
      } else out.push(a ? { insert: p, attributes: a } : { insert: p });
    }
  }
  return out;
}

/** Le document n'a aucun texte ni élément : rien à enregistrer. */
export const isEmptyRich = (ops: RichOp[]) => !ops.some((o) => typeof o.insert !== 'string' || o.insert.trim());

/** Ancien document fait de blocs (ou support imprimable copié) → texte riche, pour l'ouvrir dans le nouvel éditeur. */
export function blocksToOps(blocks: EditorBlock[]): RichOp[] {
  const ops: RichOp[] = [];
  const line = (text: string, attributes?: RichAttrs, inline?: RichAttrs) => {
    if (text) ops.push(inline ? { insert: text, attributes: inline } : { insert: text });
    ops.push(attributes ? { insert: '\n', attributes } : { insert: '\n' });
  };
  for (const b of blocks) {
    switch (b.type) {
      case 'title': line(b.text, { header: 1, align: 'center' }); break;
      case 'heading': line(b.text, { header: 2 }); break;
      case 'text': for (const l of b.text.split('\n')) line(l); break;
      case 'small': for (const l of b.text.split('\n')) line(l, undefined, { size: 'small' }); break;
      case 'center': line(b.text, { align: 'center' }); break;
      case 'bullet': line(b.text, { list: 'bullet' }); break;
      case 'check': line(b.text, { list: b.checked ? 'checked' : 'unchecked' }); break;
      case 'quote': line(b.by ? `« ${b.text} » — ${b.by}` : `« ${b.text} »`, { blockquote: true }); break;
      case 'row': if (b.label.trim()) ops.push({ insert: { row: { label: b.label, value: b.value } } }); break;
      case 'divider': ops.push({ insert: { divider: true } }); break;
      case 'space': line(''); break;
      case 'image':
        ops.push({ insert: { image: b.imageId } });
        if (b.caption) line(b.caption, { align: 'center' }, { italic: true, size: 'small' });
        break;
    }
  }
  return ops.length ? cleanOps(ops) : [{ insert: '\n' }];
}
