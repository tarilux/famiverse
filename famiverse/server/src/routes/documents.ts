import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { loadImage } from '@napi-rs/canvas';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AppContext } from '../app.js';
import { assertCanAccessChild, requireChildPermission, requireParent, requireUser, type SessionUser } from '../auth.js';
import { ageOn, todayIn } from '../lib/age.js';
import { audit } from '../lib/audit.js';
import { isoNow } from '../lib/dates.js';
import { documentTicket, type DocKind, type DocRow, type EditorBlock, type Loc } from '../lib/documents.js';
import { AppError, badRequest, forbidden, notFound } from '../lib/errors.js';
import { detectImage, MAX_PHOTO_BYTES, MIME_BY_EXT } from '../lib/photos.js';
import { prepareImages } from '../lib/print/render.js';
import { richImageIds, RichContentSchema, richWithoutChecks, type RichOp } from '../lib/rich.js';
import { familyTimezone } from '../lib/profiles.js';

const IdParam = z.object({ id: z.coerce.number().int().positive() });
const DateStr = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((s) => !Number.isNaN(Date.parse(s)));
const Title = z.object({ fr: z.string().trim().max(120).optional(), ar: z.string().trim().max(120).optional() }).strict()
  .refine((v) => Boolean(v.fr || v.ar), { message: 'text.empty' })
  .transform((v) => Object.fromEntries(Object.entries(v).filter(([, s]) => s)) as Record<string, string>);
const Locale = z.enum(['fr', 'ar']);

const ListContent = z.object({ items: z.array(z.object({ text: z.string().trim().min(1).max(200), done: z.boolean().default(false) }).strict()).max(100) }).strict();
const TextContent = z.object({ text: z.string().max(5000) }).strict();
// Éditeur avancé (V1.1) : blocs empilés.
const Line = (max: number) => z.string().trim().min(1).max(max);
const EditorBlockSchema = z.union([
  z.object({ type: z.enum(['title', 'heading', 'text', 'small', 'center', 'bullet']), text: Line(2000) }).strict(),
  z.object({ type: z.literal('check'), text: Line(300), checked: z.boolean().default(false) }).strict(),
  z.object({ type: z.literal('quote'), text: Line(1000), by: z.string().trim().max(60).optional() }).strict(),
  z.object({ type: z.literal('row'), label: Line(80), value: z.string().trim().max(80) }).strict(),
  z.object({ type: z.enum(['divider', 'space']) }).strict(),
  z.object({ type: z.literal('image'), imageId: z.number().int().positive(), caption: z.string().trim().max(120).optional() }).strict(),
]);
const BlocksContent = z.object({ blocks: z.array(EditorBlockSchema).max(200) }).strict();
const CertContent = z.object({ reason: z.string().trim().max(300).default(''), date: DateStr, signedBy: z.string().trim().max(60).default('') }).strict();
const contentSchema = (k: DocKind) => (k === 'list' ? ListContent : k === 'document' ? z.union([RichContentSchema, BlocksContent, TextContent]) : CertContent);

const Create = z.object({
  kind: z.enum(['list', 'document', 'certificate']),
  title: Title,
  childId: z.number().int().positive().nullable().default(null),
  content: z.unknown(),
}).strict();
const Patch = z.object({
  title: Title.optional(),
  childId: z.number().int().positive().nullable().optional(),
  content: z.unknown().optional(),
}).strict();

/** Âge à partir duquel un enfant crée ses propres documents (décision de Papa du 9 déc. 2026). */
export const CHILD_DOC_MIN_AGE = 9;

/**
 * Documents (section 14) : listes à cocher, documents faits de blocs (éditeur avancé V1.1), certificats pour un enfant,
 * supports imprimables. Les parents créent et impriment. Un enfant voit les documents qui lui sont attribués et coche
 * les cases ; dès 9 ans, il crée, modifie et range ses propres listes et documents ; il imprime selon son autorisation
 * « demander une impression ».
 */
export async function documentRoutes(app: FastifyInstance, { db, print, config }: AppContext): Promise<void> {
  const SELECT = `SELECT d.*, c.first_name AS child_name, c.locale AS child_locale FROM document d LEFT JOIN user c ON c.id = d.child_id`;
  type Row = DocRow & { child_name: string | null; child_locale: string | null };
  const dto = (d: Row, u?: SessionUser) => ({
    id: d.id, kind: d.kind, template: d.is_template === 1, builtIn: d.family_id === null, title: JSON.parse(d.title),
    content: JSON.parse(d.content), childId: d.child_id, childName: d.child_name, archived: d.archived_at !== null,
    createdAt: d.created_at, updatedAt: d.updated_at, mine: u ? d.created_by === u.id : false,
  });
  const get = (u: SessionUser, id: number): Row => {
    const d = db.prepare(`${SELECT} WHERE d.id = ?`).get(id) as Row | undefined;
    if (!d) throw notFound('document.not_found');
    if (d.family_id === null) { if (u.role !== 'parent') throw notFound('document.not_found'); return d; }
    if (d.family_id !== u.familyId) throw notFound('document.not_found');
    if (u.role === 'child' && d.child_id !== u.id) throw notFound('document.not_found');
    return d;
  };
  const checkChild = (u: SessionUser, childId: number | null | undefined) => { if (childId) assertCanAccessChild(db, u, childId); };
  const canCreate = (u: SessionUser): boolean => {
    if (u.role === 'parent') return true;
    const c = db.prepare('SELECT birth_date FROM user WHERE id = ?').get(u.id) as { birth_date: string };
    return ageOn(c.birth_date, todayIn(familyTimezone(db, u.familyId))) >= CHILD_DOC_MIN_AGE;
  };
  const requireCreator = (u: SessionUser) => { if (!canCreate(u)) throw new AppError(403, 'document.too_young', { minAge: CHILD_DOC_MIN_AGE }); };
  const parseContent = (u: SessionUser, k: DocKind, c: unknown) => {
    const r = contentSchema(k).safeParse(c);
    if (!r.success) throw badRequest('document.invalid_content');
    // Les images doivent appartenir à la famille.
    const data = r.data as { blocks?: EditorBlock[]; rich?: RichOp[] };
    const ids = [...(data.blocks ?? []).flatMap((b) => (b.type === 'image' ? [b.imageId] : [])), ...richImageIds(data.rich ?? [])];
    for (const id of new Set(ids)) {
      if (!db.prepare('SELECT 1 FROM document_image WHERE id = ? AND family_id = ?').get(id, u.familyId)) throw badRequest('document.invalid_image');
    }
    return r.data;
  };
  const imagePath = (familyId: number | null) => (id: number): string | null => {
    if (familyId === null) return null;
    const r = db.prepare('SELECT path FROM document_image WHERE id = ? AND family_id = ?').get(id, familyId) as { path: string } | undefined;
    return r ? path.join(config.dataDir, 'uploads', r.path) : null;
  };
  const localeOf = (u: SessionUser, d: Row, asked?: Loc): Loc => {
    if (asked) return asked;
    if (d.child_locale === 'ar' || d.child_locale === 'fr') return d.child_locale;
    const f = db.prepare('SELECT default_locale FROM family WHERE id = ?').get(u.familyId) as { default_locale: string };
    return f.default_locale === 'ar' ? 'ar' : 'fr';
  };
  const ticket = (u: SessionUser, d: Row, loc: Loc) => prepareImages(documentTicket(d, loc, d.child_name, imagePath(d.family_id)));

  /** Seules les cases changent (mêmes blocs ou lignes, même ordre) : ce que peut faire un enfant sur un document qui n'est pas le sien. */
  const onlyChecksChanged = (d: Row, next: unknown): boolean => {
    const cur = JSON.parse(d.content) as { items?: { text: string; done: boolean }[]; blocks?: EditorBlock[]; rich?: RichOp[] };
    if (d.kind === 'list') {
      const n = (next as { items: { text: string }[] }).items;
      return !!cur.items && n.length === cur.items.length && n.every((it, i) => it.text === cur.items![i].text);
    }
    if (d.kind === 'document' && cur.rich && Array.isArray((next as { rich?: unknown }).rich)) {
      return richWithoutChecks((next as { rich: RichOp[] }).rich) === richWithoutChecks(cur.rich);
    }
    if (d.kind === 'document' && cur.blocks && Array.isArray((next as { blocks?: unknown }).blocks)) {
      const n = (next as { blocks: EditorBlock[] }).blocks;
      const strip = (b: EditorBlock) => JSON.stringify(b.type === 'check' ? { ...b, checked: false } : b);
      return n.length === cur.blocks.length && n.every((b, i) => strip(b) === strip(cur.blocks![i]));
    }
    return false;
  };

  app.get('/api/documents', async (req) => {
    const u = requireUser(req);
    const q = z.object({ archived: z.enum(['0', '1']).default('0') }).parse(req.query);
    if (u.role === 'child') {
      const own = db.prepare(`${SELECT} WHERE d.family_id = ? AND d.child_id = ? AND d.is_template = 0 AND (d.archived_at IS NULL) = ? ORDER BY d.updated_at DESC`)
        .all(u.familyId, u.id, q.archived === '0' ? 1 : 0) as Row[];
      let canPrint = true;
      try { requireChildPermission(db, u, 'print.request'); } catch { canPrint = false; }
      return { templates: [], documents: own.map((d) => dto(d, u)), canCreate: canCreate(u), canPrint, minAge: CHILD_DOC_MIN_AGE };
    }
    const templates = db.prepare(`${SELECT} WHERE d.is_template = 1 AND (d.family_id IS NULL OR d.family_id = ?) AND d.archived_at IS NULL ORDER BY d.kind, d.id`)
      .all(u.familyId) as Row[];
    const docs = db.prepare(`${SELECT} WHERE d.family_id = ? AND d.is_template = 0 AND (d.archived_at IS NULL) = ? ORDER BY d.updated_at DESC, d.id DESC`)
      .all(u.familyId, q.archived === '0' ? 1 : 0) as Row[];
    return { templates: templates.map((d) => dto(d, u)), documents: docs.map((d) => dto(d, u)), canCreate: true, canPrint: true, minAge: CHILD_DOC_MIN_AGE };
  });

  app.get('/api/documents/:id', async (req) => {
    const u = requireUser(req);
    return { document: dto(get(u, IdParam.parse(req.params).id), u) };
  });

  app.post('/api/documents', async (req, reply) => {
    const u = requireUser(req);
    requireCreator(u);
    const b = Create.parse(req.body);
    // Un enfant crée seulement des listes et des documents, toujours pour lui-même.
    if (u.role === 'child') {
      if (b.kind === 'certificate') throw forbidden();
      b.childId = u.id;
    }
    checkChild(u, b.childId);
    if (b.kind === 'certificate' && !b.childId) throw badRequest('document.child_required');
    const content = parseContent(u, b.kind, b.content);
    const id = Number(db.prepare('INSERT INTO document(family_id, kind, is_template, title, content, child_id, created_by) VALUES (?,?,0,?,?,?,?)')
      .run(u.familyId, b.kind, JSON.stringify(b.title), JSON.stringify(content), b.childId, u.id).lastInsertRowid);
    audit(db, { familyId: u.familyId, actorId: u.id, action: 'document.create', entityType: 'document', entityId: id, data: { kind: b.kind, childId: b.childId } });
    reply.code(201);
    return { document: dto(get(u, id), u) };
  });

  app.patch('/api/documents/:id', async (req) => {
    const u = requireUser(req);
    const d = get(u, IdParam.parse(req.params).id);
    if (d.family_id === null || d.is_template === 1) throw forbidden();
    if (d.archived_at) throw badRequest('document.archived');
    const b = Patch.parse(req.body);
    if (u.role === 'child') {
      if (b.childId !== undefined) throw forbidden();
      if (d.created_by !== u.id) {
        // Document d'un parent : l'enfant coche ou décoche seulement les cases.
        if (b.title !== undefined || b.content === undefined) throw forbidden();
        const next = parseContent(u, d.kind, b.content);
        if (!onlyChecksChanged(d, next)) throw forbidden();
        db.prepare('UPDATE document SET content = ?, updated_at = ? WHERE id = ?').run(JSON.stringify(next), isoNow(), d.id);
        return { document: dto(get(u, d.id), u) };
      }
      requireCreator(u);
    }
    if (b.childId !== undefined) checkChild(u, b.childId);
    if (d.kind === 'certificate' && b.childId === null) throw badRequest('document.child_required');
    const sets: string[] = []; const vals: unknown[] = [];
    if (b.title) { sets.push('title = ?'); vals.push(JSON.stringify(b.title)); }
    if (b.childId !== undefined) { sets.push('child_id = ?'); vals.push(b.childId); }
    if (b.content !== undefined) { sets.push('content = ?'); vals.push(JSON.stringify(parseContent(u, d.kind, b.content))); }
    if (sets.length) {
      db.prepare(`UPDATE document SET ${sets.join(', ')}, updated_at = ? WHERE id = ?`).run(...vals, isoNow(), d.id);
      audit(db, { familyId: u.familyId, actorId: u.id, action: 'document.update', entityType: 'document', entityId: d.id });
    }
    return { document: dto(get(u, d.id), u) };
  });

  // Archiver (jamais de suppression définitive) ; restaurer depuis les archives. Un enfant : seulement ses propres documents.
  app.post('/api/documents/:id/archive', async (req) => {
    const u = requireUser(req);
    const d = get(u, IdParam.parse(req.params).id);
    if (d.family_id === null) throw forbidden();
    if (u.role === 'child' && d.created_by !== u.id) throw forbidden();
    const { archived } = z.object({ archived: z.boolean().default(true) }).strict().parse(req.body ?? {});
    db.prepare('UPDATE document SET archived_at = ?, updated_at = ? WHERE id = ?').run(archived ? isoNow() : null, isoNow(), d.id);
    audit(db, { familyId: u.familyId, actorId: u.id, action: archived ? 'document.archive' : 'document.unarchive', entityType: 'document', entityId: d.id });
    return { document: dto(get(u, d.id), u) };
  });

  app.get('/api/documents/:id/preview', async (req, reply) => {
    const u = requireUser(req);
    const d = get(u, IdParam.parse(req.params).id);
    const { locale } = z.object({ locale: Locale.optional() }).parse(req.query);
    const png = print.render(u.familyId, await ticket(u, d, localeOf(u, d, locale)));
    reply.header('Cache-Control', 'no-store').type('image/png');
    return png;
  });

  /** Aperçu d'un document pas encore enregistré (éditeur) : exactement le ticket qui sera imprimé. */
  app.post('/api/documents/preview', async (req, reply) => {
    const u = requireUser(req);
    requireCreator(u);
    const b = z.object({ title: z.object({ fr: z.string().max(120).optional(), ar: z.string().max(120).optional() }).strict(),
      content: z.unknown(), locale: Locale.default('fr') }).strict().parse(req.body);
    const content = parseContent(u, 'document', b.content);
    const fake = { id: 0, family_id: u.familyId, kind: 'document', is_template: 0, title: JSON.stringify(b.title), content: JSON.stringify(content),
      child_id: null, archived_at: null, created_by: u.id, created_at: '', updated_at: '', child_name: null, child_locale: null } as Row;
    const png = print.render(u.familyId, await ticket(u, fake, b.locale));
    reply.header('Cache-Control', 'no-store').type('image/png');
    return png;
  });

  app.post('/api/documents/:id/print', async (req, reply) => {
    const u = requireUser(req);
    requireChildPermission(db, u, 'print.request');
    const d = get(u, IdParam.parse(req.params).id);
    if (d.archived_at) throw badRequest('document.archived');
    if (u.role === 'child') {
      // Comme les autres impressions d'un enfant : une seule demande en attente à la fois.
      if (db.prepare("SELECT 1 FROM print_job WHERE requested_by = ? AND status IN ('queued','printing')").get(u.id)) throw new AppError(409, 'print.already_queued');
    }
    const { locale } = z.object({ locale: Locale.optional() }).strict().parse(req.body ?? {});
    const loc = localeOf(u, d, locale);
    const spec = await ticket(u, d, loc);
    const id = print.enqueue({ familyId: u.familyId, kind: d.kind === 'certificate' ? 'certificate' : 'document', childId: d.child_id,
      spec, origin: 'manual', requestedBy: u.id, payload: { documentId: d.id, title: JSON.parse(d.title), locale: loc } });
    audit(db, { familyId: u.familyId, actorId: u.id, action: 'print.document', entityType: 'print_job', entityId: id, data: { documentId: d.id, kind: d.kind } });
    void print.kick();
    reply.code(201);
    return { jobId: id };
  });

  // ------------------------------------------------------------------ Images des documents
  /** Envoyer une image (photo, dessin) depuis le téléphone : JPEG, PNG ou WebP, 8 Mo au plus. */
  app.post('/api/documents/images', async (req, reply) => {
    const u = requireUser(req);
    requireCreator(u);
    const file = await req.file({ limits: { fileSize: MAX_PHOTO_BYTES, files: 1 } });
    if (!file) throw badRequest('photo.missing');
    const buf = await file.toBuffer().catch(() => { throw badRequest('photo.too_large'); });
    if (file.file.truncated) throw badRequest('photo.too_large');
    const kind = detectImage(buf);
    if (!kind) throw badRequest('photo.invalid_format');
    let size: { width: number; height: number };
    try { const img = await loadImage(buf); size = { width: img.width, height: img.height }; } catch { throw badRequest('photo.invalid_format'); }
    if (!size.width || !size.height) throw badRequest('photo.invalid_format');
    const rel = path.posix.join('docimages', `${u.familyId}-${Date.now()}-${crypto.randomBytes(4).toString('hex')}.${kind.ext}`);
    const abs = path.join(config.dataDir, 'uploads', rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, buf);
    const id = Number(db.prepare('INSERT INTO document_image(family_id, path, width, height, uploaded_by) VALUES (?,?,?,?,?)')
      .run(u.familyId, rel, size.width, size.height, u.id).lastInsertRowid);
    audit(db, { familyId: u.familyId, actorId: u.id, action: 'document.image', entityType: 'document_image', entityId: id });
    reply.code(201);
    return { image: { id, width: size.width, height: size.height } };
  });

  app.get('/api/documents/images/:id', async (req, reply) => {
    const u = requireUser(req);
    const r = db.prepare('SELECT path FROM document_image WHERE id = ? AND family_id = ?').get(IdParam.parse(req.params).id, u.familyId) as { path: string } | undefined;
    if (!r) throw notFound();
    const abs = path.join(config.dataDir, 'uploads', r.path);
    if (!fs.existsSync(abs)) throw notFound();
    reply.header('Cache-Control', 'private, max-age=86400').type(MIME_BY_EXT[path.extname(abs).slice(1)] ?? 'application/octet-stream');
    return fs.readFileSync(abs);
  });
}
