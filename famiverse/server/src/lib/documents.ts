import type { Block, TicketSpec } from './print/render.js';
import { opsToLines, orderedMarker, type RichContent, type RichOp } from './rich.js';

/** Documents simples de la V1 (section 14) : listes, documents texte, certificats, supports imprimables. */
export type DocKind = 'list' | 'document' | 'certificate' | 'printable';
export type Loc = 'fr' | 'ar';

export interface DocRow {
  id: number; family_id: number | null; kind: DocKind; is_template: number; title: string; content: string;
  child_id: number | null; archived_at: string | null; created_by: number | null; created_at: string; updated_at: string;
}

export interface ListContent { items: { text: string; done: boolean }[] }
export interface TextContent { text: string }

/** Blocs de l'éditeur avancé (V1.1) : empilés de haut en bas, imprimés sur le ticket 80 mm. */
export type EditorBlock =
  | { type: 'title' | 'heading' | 'text' | 'small' | 'center' | 'bullet'; text: string }
  | { type: 'check'; text: string; checked: boolean }
  | { type: 'quote'; text: string; by?: string }
  | { type: 'row'; label: string; value: string }
  | { type: 'divider' | 'space' }
  | { type: 'image'; imageId: number; caption?: string };
export interface BlocksContent { blocks: EditorBlock[] }

/** Ancien document texte → blocs (un paragraphe = un bloc de texte). */
export const textToBlocks = (text: string): EditorBlock[] =>
  text.split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean).map((p) => ({ type: 'text' as const, text: p }));

/** Blocs de l'éditeur → blocs du ticket. imagePath : chemin absolu d'une image de la famille (null si introuvable). */
export function editorToTicket(blocks: EditorBlock[], imagePath: (id: number) => string | null): Block[] {
  const out: Block[] = [];
  for (const b of blocks) {
    switch (b.type) {
      case 'title': case 'heading': case 'text': case 'small': case 'center': out.push({ t: b.type, text: b.text }); break;
      case 'bullet': out.push({ t: 'text', text: `•  ${b.text}` }); break;
      case 'check': out.push({ t: 'check', text: b.text, checked: b.checked }); break;
      case 'quote': out.push({ t: 'quote', text: b.text, ...(b.by ? { by: b.by } : {}) }); break;
      case 'row': out.push({ t: 'row', label: b.label, value: b.value }); break;
      case 'divider': out.push({ t: 'divider' }); break;
      case 'space': out.push({ t: 'space', h: 28 }); break;
      case 'image': {
        const p = imagePath(b.imageId);
        if (p) out.push({ t: 'image', path: p, ...(b.caption ? { caption: b.caption } : {}) });
        break;
      }
    }
  }
  return out;
}
/** Texte riche (éditeur façon Quill) → blocs du ticket. Couleurs : imprimées en noir ; fonds : en gris clair. */
export function richToTicket(ops: RichOp[], imagePath: (id: number) => string | null): Block[] {
  const out: Block[] = [];
  const counters: number[] = []; // numéros des listes numérotées, par niveau de retrait
  for (const l of opsToLines(ops)) {
    if (l.kind !== 'text' || l.format.list !== 'ordered') counters.length = 0;
    if (l.kind === 'image') { const p = imagePath(l.imageId); if (p) out.push({ t: 'image', path: p }); continue; }
    if (l.kind === 'divider') { out.push({ t: 'divider' }); continue; }
    if (l.kind === 'row') { out.push({ t: 'row', label: l.label, value: l.value }); continue; }
    const f = l.format, level = f.indent ?? 0;
    let marker: string | undefined, check: boolean | undefined;
    if (f.list === 'bullet') marker = level % 2 ? '◦' : '•';
    else if (f.list === 'ordered') {
      counters.length = level + 1;
      counters[level] = (counters[level] ?? 0) + 1;
      marker = orderedMarker(counters[level], level);
    } else if (f.list === 'checked' || f.list === 'unchecked') check = f.list === 'checked';
    const size = f.header === 1 ? 40 : f.header === 2 ? 32 : f.header === 3 ? 28 : f.code ? 21 : 25;
    out.push({ t: 'rich', runs: l.runs, size, bold: Boolean(f.header), rtl: f.rtl, align: f.align, indent: level,
      ...(marker !== undefined ? { marker } : {}), ...(check !== undefined ? { check } : {}),
      quote: f.blockquote, code: f.code, before: f.header ? 8 : 0 });
  }
  return out;
}
export interface CertificateContent { reason: string; date: string; signedBy: string }

const L = {
  fr: { awardedTo: 'décerné à', date: 'Date', signature: 'Signature', done: '{done} / {total} cochés' },
  ar: { awardedTo: 'تُمنح إلى', date: 'التاريخ', signature: 'التوقيع', done: '{done} / {total} منجزة' },
};

const pick = (json: string, loc: Loc) => {
  const o = JSON.parse(json) as Record<string, string>;
  return o[loc] || o.fr || o.ar || Object.values(o)[0] || '';
};

export const dateText = (date: string, loc: Loc) => new Intl.DateTimeFormat(loc === 'ar' ? 'ar-MA-u-nu-latn' : 'fr-FR',
  { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${date}T12:00:00Z`));

/** Ticket 80 mm d'un document. childName : enfant concerné (certificat). imagePath : images de l'éditeur. */
export function documentTicket(d: DocRow, loc: Loc, childName: string | null, imagePath: (id: number) => string | null = () => null): TicketSpec {
  const title = pick(d.title, loc);
  const c = JSON.parse(d.content) as Record<string, unknown>;
  const t = L[loc];
  let blocks: Block[] = [];
  if (d.kind === 'list') {
    const items = (c as unknown as ListContent).items ?? [];
    blocks = [{ t: 'title', text: title }, ...(childName ? [{ t: 'small' as const, text: childName }] : []), { t: 'divider' },
      ...items.map((i): Block => ({ t: 'check', text: i.text, checked: i.done })),
      { t: 'divider' }, { t: 'small', text: t.done.replace('{done}', String(items.filter((i) => i.done).length)).replace('{total}', String(items.length)) }];
  } else if (d.kind === 'document') {
    const body = Array.isArray(c.rich) ? richToTicket((c as unknown as RichContent).rich, imagePath)
      : editorToTicket(Array.isArray(c.blocks) ? (c.blocks as EditorBlock[]) : textToBlocks((c as unknown as TextContent).text ?? ''), imagePath);
    blocks = [{ t: 'title', text: title }, { t: 'divider' }, ...body];
  } else if (d.kind === 'certificate') {
    const cc = c as unknown as CertificateContent;
    blocks = [{ t: 'space', h: 8 }, { t: 'title', text: '🏅' }, { t: 'title', text: title }, { t: 'divider' },
      { t: 'center', text: t.awardedTo }, { t: 'title', text: childName ?? '' }, { t: 'space', h: 6 },
      ...(cc.reason ? [{ t: 'text' as const, text: cc.reason }] : []), { t: 'space', h: 10 },
      { t: 'row', label: t.date, value: cc.date ? dateText(cc.date, loc) : '' },
      { t: 'row', label: t.signature, value: cc.signedBy ?? '', bold: true }, { t: 'space', h: 8 }];
  } else {
    const byLoc = (c.blocks ?? {}) as Record<string, Block[]>;
    blocks = byLoc[loc] ?? byLoc.fr ?? [];
  }
  return { header: true, rtl: loc === 'ar', blocks };
}
