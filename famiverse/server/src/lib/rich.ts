import { z } from 'zod';

/**
 * Documents en « texte riche » (éditeur façon Quill, décision de Papa du 10 déc. 2026).
 * Le contenu est la liste d'opérations Quill (« Delta ») : du texte avec des mises en forme, chaque fin de ligne « \n »
 * portant la mise en forme de sa ligne (titre, liste, alignement…). Trois éléments spéciaux occupent une ligne entière :
 * une image de la famille, un séparateur et une ligne « libellé … valeur ».
 */
const Hex = z.string().regex(/^#[0-9a-fA-F]{6}$/);
const Url = z.string().max(500).regex(/^(https?:\/\/|mailto:)/i);
const Attrs = z.object({
  // dans le texte
  bold: z.literal(true), italic: z.literal(true), underline: z.literal(true), strike: z.literal(true), code: z.literal(true),
  color: Hex, background: Hex, link: Url, script: z.enum(['sub', 'super']),
  font: z.enum(['serif', 'monospace']), size: z.enum(['small', 'large', 'huge']),
  // sur la fin de ligne
  header: z.union([z.literal(1), z.literal(2), z.literal(3)]), list: z.enum(['bullet', 'ordered', 'checked', 'unchecked']),
  blockquote: z.literal(true), 'code-block': z.union([z.literal(true), z.string().max(20)]),
  indent: z.number().int().min(1).max(8), align: z.enum(['center', 'right', 'justify']), direction: z.literal('rtl'),
}).partial().strict();
export const RichOpSchema = z.object({
  insert: z.union([
    z.string().min(1).max(10000),
    z.object({ image: z.number().int().positive() }).strict(),
    z.object({ divider: z.literal(true) }).strict(),
    z.object({ row: z.object({ label: z.string().trim().min(1).max(80), value: z.string().trim().max(80) }).strict() }).strict(),
  ]),
  attributes: Attrs.optional(),
}).strict();
export const MAX_RICH_OPS = 4000;
export const MAX_RICH_CHARS = 40000;
export const RichContentSchema = z.object({ rich: z.array(RichOpSchema).min(1).max(MAX_RICH_OPS) }).strict()
  .refine((c) => c.rich.reduce((n, o) => n + (typeof o.insert === 'string' ? o.insert.length : 1), 0) <= MAX_RICH_CHARS, { message: 'document.too_long' });

export type RichAttrs = z.infer<typeof Attrs>;
export type RichOp = z.infer<typeof RichOpSchema>;
export interface RichContent { rich: RichOp[] }

/** Un morceau de texte et sa mise en forme. */
export interface Run {
  text: string; bold?: boolean; italic?: boolean; underline?: boolean; strike?: boolean; code?: boolean;
  color?: string; background?: string; link?: string; script?: 'sub' | 'super'; font?: 'serif' | 'monospace'; size?: 'small' | 'large' | 'huge';
}
export interface LineFormat {
  header?: 1 | 2 | 3; list?: 'bullet' | 'ordered' | 'checked' | 'unchecked'; blockquote?: boolean; code?: boolean;
  indent?: number; align?: 'center' | 'right' | 'justify'; rtl?: boolean;
}
export type RichLine =
  | { kind: 'text'; runs: Run[]; format: LineFormat }
  | { kind: 'image'; imageId: number }
  | { kind: 'divider' }
  | { kind: 'row'; label: string; value: string };

const INLINE = ['bold', 'italic', 'underline', 'strike', 'code', 'color', 'background', 'link', 'script', 'font', 'size'] as const;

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

/** Opérations Quill → lignes (texte mis en forme, image, séparateur, ligne libellé/valeur). */
export function opsToLines(ops: RichOp[]): RichLine[] {
  const out: RichLine[] = [];
  let runs: Run[] = [];
  for (const op of ops) {
    if (typeof op.insert !== 'string') {
      if (runs.length) { out.push({ kind: 'text', runs, format: {} }); runs = []; }
      const e = op.insert;
      if ('image' in e) out.push({ kind: 'image', imageId: e.image });
      else if ('divider' in e) out.push({ kind: 'divider' });
      else out.push({ kind: 'row', label: e.row.label, value: e.row.value });
      continue;
    }
    const parts = op.insert.split('\n');
    parts.forEach((part, i) => {
      if (i > 0) { out.push({ kind: 'text', runs, format: lineFormat(op.attributes) }); runs = []; }
      if (!part) return;
      const r: Run = { text: part };
      for (const k of INLINE) if (op.attributes?.[k] !== undefined) (r as unknown as Record<string, unknown>)[k] = op.attributes[k];
      runs.push(r);
    });
  }
  if (runs.length) out.push({ kind: 'text', runs, format: {} });
  // Quill termine toujours par une ligne vide : on la retire.
  const last = out[out.length - 1];
  if (last && last.kind === 'text' && !last.runs.length && !Object.keys(last.format).length) out.pop();
  return out;
}

/** Ids des images utilisées (à vérifier : elles doivent appartenir à la famille). */
export const richImageIds = (ops: RichOp[]): number[] =>
  ops.flatMap((o) => (typeof o.insert === 'object' && 'image' in o.insert ? [o.insert.image] : []));

/** Même document, cases cochées mises de côté : ce qu'un enfant peut changer sur un document qui n'est pas le sien. */
export const richWithoutChecks = (ops: RichOp[]): string =>
  JSON.stringify(opsToLines(ops).map((l) => (l.kind === 'text' && l.format.list === 'checked' ? { ...l, format: { ...l.format, list: 'unchecked' } } : l)));
