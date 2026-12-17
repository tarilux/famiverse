import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AppContext } from '../app.js';
import { requireParent, requireUser, type SessionUser } from '../auth.js';
import type { DB } from '../db.js';
import { todayIn } from '../lib/age.js';
import { audit } from '../lib/audit.js';
import { isoNow } from '../lib/dates.js';
import { AppError, badRequest, notFound } from '../lib/errors.js';
import { detectImage, MAX_PHOTO_BYTES, MIME_BY_EXT } from '../lib/photos.js';
import { familyTimezone } from '../lib/profiles.js';

const IdParam = z.object({ id: z.coerce.number().int().positive() });
const Amount = z.number().int().min(0).max(10_000);
const BookCreate = z.object({
  title: z.string().trim().min(1).max(120),
  chapters: z.number().int().min(1).max(300),
  // Valeurs proposées au départ (décision de Papa, 17 déc. 2026) : 2 pièces + 10 XP par chapitre.
  coins: Amount.default(2),
  xp: Amount.default(10),
  childIds: z.array(z.number().int().positive()).min(1).max(20),
}).strict();
const BookPatch = BookCreate.partial().strict();

interface BookRow { id: number; family_id: number; title: string; chapters: number; coins: number; xp: number; cover_path: string | null; archived_at: string | null; created_at: string }
type ChapterState = 'read' | 'waiting' | 'redo' | 'todo';
interface ChapterOcc { id: number; chapter: number; status: string; coins_awarded: number | null; xp_awarded: number | null; decided_at: string | null }

/** État de chaque chapitre pour un enfant : la dernière occurrence de chaque chapitre compte. */
export function bookProgress(db: DB, b: BookRow, childId: number) {
  const rows = db.prepare(`SELECT id, chapter, status, coins_awarded, xp_awarded, decided_at FROM occurrence
    WHERE book_id = ? AND child_id = ? ORDER BY id`).all(b.id, childId) as ChapterOcc[];
  const last = new Map<number, ChapterOcc>();
  for (const r of rows) last.set(r.chapter, r);
  const states: (ChapterState | null)[] = [];
  let coins = 0, xp = 0;
  for (let c = 1; c <= b.chapters; c++) {
    const o = last.get(c);
    const s: ChapterState | null = !o ? null : o.status === 'validated' ? 'read' : o.status === 'submitted' ? 'waiting'
      : o.status === 'rejected' ? 'redo' : o.status === 'planned' ? 'todo' : null;
    states.push(s);
  }
  for (const r of rows) if (r.status === 'validated') { coins += r.coins_awarded ?? 0; xp += r.xp_awarded ?? 0; }
  const read = states.filter((s) => s === 'read').length;
  const waiting = states.filter((s) => s === 'waiting').length;
  // Dans l'ordre (décision de Papa) : le prochain est le premier chapitre ni lu ni en attente.
  const idx = states.findIndex((s) => s !== 'read' && s !== 'waiting');
  const finishedAt = read === b.chapters
    ? rows.filter((r) => r.status === 'validated').reduce((m, r) => (r.decided_at && r.decided_at > m ? r.decided_at : m), '') || null : null;
  // Chapitre envoyé et pas encore validé : l'enfant peut annuler son « J'ai lu ».
  const waitingId = [...last.values()].filter((r) => r.status === 'submitted').sort((x, y) => y.chapter - x.chapter)[0]?.id ?? null;
  return { childId, states, read, waiting, waitingId, next: idx === -1 ? null : idx + 1, nextRedo: idx !== -1 && states[idx] === 'redo', coins, xp, finishedAt };
}

/** Espace Lecture (décisions de Papa du 17 déc. 2026). */
export async function bookRoutes(app: FastifyInstance, ctx: AppContext): Promise<void> {
  const { db } = ctx;
  const kidsOf = (bookId: number) => (db.prepare('SELECT child_id FROM book_child WHERE book_id = ? ORDER BY child_id').all(bookId) as { child_id: number }[]).map((r) => r.child_id);
  const coverUrl = (b: BookRow) => (b.cover_path ? `/api/books/${b.id}/cover?v=${encodeURIComponent(b.cover_path.split('/').pop()!)}` : null);
  const getBook = (u: SessionUser, id: number): BookRow => {
    const b = db.prepare('SELECT * FROM book WHERE id = ? AND family_id = ?').get(id, u.familyId) as BookRow | undefined;
    if (!b || (u.role === 'child' && !kidsOf(b.id).includes(u.id))) throw notFound('book.not_found');
    return b;
  };
  const dto = (u: SessionUser, b: BookRow) => {
    const kids = kidsOf(b.id);
    return {
      id: b.id, title: b.title, chapters: b.chapters, coins: b.coins, xp: b.xp, coverUrl: coverUrl(b), archived: b.archived_at !== null, createdAt: b.created_at,
      childIds: kids,
      progress: (u.role === 'child' ? [u.id] : kids).map((c) => bookProgress(db, b, c)),
    };
  };
  const checkChildren = (u: SessionUser, ids: number[]) => {
    const uniq = [...new Set(ids)];
    const n = (db.prepare(`SELECT count(*) AS n FROM user WHERE role = 'child' AND family_id = ? AND status <> 'archived' AND id IN (${uniq.map(() => '?').join(',')})`)
      .get(u.familyId, ...uniq) as { n: number }).n;
    if (n !== uniq.length) throw badRequest('book.invalid_children');
    return uniq;
  };

  /** Livres en cours (et terminés) ; l'enfant ne voit que les siens. Avec le récapitulatif des récompenses de lecture. */
  app.get('/api/books', async (req) => {
    const u = requireUser(req);
    const q = z.object({ includeArchived: z.enum(['0', '1']).default('0'), childId: z.coerce.number().int().positive().optional() }).parse(req.query);
    const rows = db.prepare(`SELECT * FROM book WHERE family_id = ? ${q.includeArchived === '1' ? '' : 'AND archived_at IS NULL'} ORDER BY created_at DESC, id DESC`)
      .all(u.familyId) as BookRow[];
    const childId = u.role === 'child' ? u.id : q.childId;
    const books = rows.filter((b) => !childId || kidsOf(b.id).includes(childId)).map((b) => dto(u, b));
    let summary = null;
    if (childId) {
      const s = db.prepare(`SELECT COUNT(*) AS chapters, COALESCE(SUM(o.coins_awarded), 0) AS coins, COALESCE(SUM(o.xp_awarded), 0) AS xp
        FROM occurrence o JOIN book b ON b.id = o.book_id WHERE o.child_id = ? AND b.family_id = ? AND o.status = 'validated'`).get(childId, u.familyId) as { chapters: number; coins: number; xp: number };
      const finished = rows.filter((b) => kidsOf(b.id).includes(childId) && bookProgress(db, b, childId).finishedAt).length;
      summary = { ...s, booksFinished: finished };
    }
    return { books, summary };
  });

  app.get('/api/books/:id', async (req) => {
    const u = requireUser(req);
    return { book: dto(u, getBook(u, IdParam.parse(req.params).id)) };
  });

  app.post('/api/books', async (req, reply) => {
    const u = requireParent(req);
    const b = BookCreate.parse(req.body);
    const kids = checkChildren(u, b.childIds);
    const id = db.transaction(() => {
      const r = db.prepare('INSERT INTO book(family_id, title, chapters, coins, xp, created_by) VALUES (?,?,?,?,?,?)').run(u.familyId, b.title, b.chapters, b.coins, b.xp, u.id);
      const bookId = Number(r.lastInsertRowid);
      for (const c of kids) db.prepare('INSERT INTO book_child(book_id, child_id) VALUES (?,?)').run(bookId, c);
      audit(db, { familyId: u.familyId, actorId: u.id, action: 'book.create', entityType: 'book', entityId: bookId, data: { childIds: kids, chapters: b.chapters, coins: b.coins, xp: b.xp } });
      return bookId;
    })();
    reply.code(201);
    return { book: dto(u, getBook(u, id)) };
  });

  app.patch('/api/books/:id', async (req) => {
    const u = requireParent(req);
    const bk = getBook(u, IdParam.parse(req.params).id);
    const b = BookPatch.parse(req.body);
    const kids = b.childIds ? checkChildren(u, b.childIds) : null;
    if (b.chapters !== undefined) {
      // On ne peut pas enlever un chapitre déjà signalé ou lu.
      const max = (db.prepare("SELECT COALESCE(MAX(chapter), 0) AS m FROM occurrence WHERE book_id = ? AND status IN ('submitted','validated','rejected')").get(bk.id) as { m: number }).m;
      if (b.chapters < max) throw badRequest('book.chapters_below_read');
    }
    db.transaction(() => {
      const map: Record<string, string> = { title: 'title', chapters: 'chapters', coins: 'coins', xp: 'xp' };
      const entries = Object.entries(b).filter(([k, v]) => k in map && v !== undefined);
      if (entries.length) db.prepare(`UPDATE book SET ${entries.map(([k]) => `${map[k]} = ?`).join(', ')} WHERE id = ?`).run(...entries.map(([, v]) => v), bk.id);
      if (kids) {
        // Un enfant retiré garde son historique (occurrences) ; il ne voit simplement plus le livre.
        db.prepare('DELETE FROM book_child WHERE book_id = ?').run(bk.id);
        for (const c of kids) db.prepare('INSERT INTO book_child(book_id, child_id) VALUES (?,?)').run(bk.id, c);
      }
      audit(db, { familyId: u.familyId, actorId: u.id, action: 'book.update', entityType: 'book', entityId: bk.id, data: { fields: Object.keys(b) } });
    })();
    return { book: dto(u, getBook(u, bk.id)) };
  });

  /** Ranger un livre (jamais supprimé : l'historique des chapitres et des pièces reste). */
  app.post('/api/books/:id/archive', async (req) => {
    const u = requireParent(req);
    const bk = getBook(u, IdParam.parse(req.params).id);
    const b = z.object({ archived: z.boolean().default(true) }).strict().parse(req.body ?? {});
    db.prepare('UPDATE book SET archived_at = ? WHERE id = ?').run(b.archived ? isoNow() : null, bk.id);
    audit(db, { familyId: u.familyId, actorId: u.id, action: b.archived ? 'book.archive' : 'book.unarchive', entityType: 'book', entityId: bk.id });
    return { book: dto(u, getBook(u, bk.id)) };
  });

  /**
   * L'enfant a fini le prochain chapitre : prépare l'occurrence du chapitre (dans l'ordre), que l'appli envoie ensuite
   * à « J'ai fini ! » (/api/occurrences/:id/submit), exactement comme une mission.
   */
  app.post('/api/books/:id/next', async (req) => {
    const u = requireUser(req);
    if (u.role !== 'child') throw new AppError(403, 'forbidden');
    const bk = getBook(u, IdParam.parse(req.params).id);
    if (bk.archived_at) throw badRequest('book.archived');
    const p = bookProgress(db, bk, u.id);
    if (p.next === null) throw new AppError(409, p.waiting ? 'book.waiting' : 'book.finished');
    const chapter = p.next;
    const today = todayIn(familyTimezone(db, u.familyId));
    const occId = db.transaction(() => {
      // Déjà une occurrence « à refaire » ou préparée pour ce chapitre : on la reprend.
      const open = db.prepare("SELECT id FROM occurrence WHERE book_id = ? AND child_id = ? AND chapter = ? AND status IN ('planned','rejected') ORDER BY id DESC LIMIT 1")
        .get(bk.id, u.id, chapter) as { id: number } | undefined;
      if (open) return open.id;
      // Sans 📖 dans le titre : l'icône 📖 de la tâche s'affiche déjà à côté.
      const title = { fr: `${bk.title} · chapitre ${chapter}`, ar: `${bk.title} · الفصل ${chapter}` };
      let task = db.prepare('SELECT task_id FROM book_chapter_task WHERE book_id = ? AND chapter = ?').get(bk.id, chapter) as { task_id: number } | undefined;
      if (!task) {
        const r = db.prepare(`INSERT INTO task(family_id, kind, title, coins, xp, tags, recurrence, start_date, status, archived_at, optional, counts_missed, picto, created_by)
          VALUES (?, 'mission', ?, ?, ?, '["lecture","educatif"]', '{"type":"once"}', ?, 'archived', ?, 1, 0, '📖', ?)`)
          .run(u.familyId, JSON.stringify(title), bk.coins, bk.xp, today, isoNow(), u.id);
        task = { task_id: Number(r.lastInsertRowid) };
        db.prepare('INSERT INTO book_chapter_task(book_id, chapter, task_id) VALUES (?,?,?)').run(bk.id, chapter, task.task_id);
      }
      // Même chapitre déjà signalé aujourd'hui puis annulé : on rouvre cette occurrence (une seule par jour et par tâche).
      const same = db.prepare('SELECT id, status FROM occurrence WHERE task_id = ? AND child_id = ? AND scheduled_date = ?').get(task.task_id, u.id, today) as { id: number; status: string } | undefined;
      if (same) {
        db.prepare("UPDATE occurrence SET status = 'planned', coins_planned = ?, xp_planned = ?, decided_at = NULL WHERE id = ?").run(bk.coins, bk.xp, same.id);
        db.prepare("INSERT INTO occurrence_event(occurrence_id, from_status, to_status, actor_id, note) VALUES (?, ?, 'planned', ?, 'book_retry')").run(same.id, same.status, u.id);
        return same.id;
      }
      const r = db.prepare(`INSERT INTO occurrence(task_id, child_id, scheduled_date, title_snapshot, coins_planned, xp_planned, optional, book_id, chapter)
        VALUES (?,?,?,?,?,?,1,?,?)`).run(task.task_id, u.id, today, JSON.stringify(title), bk.coins, bk.xp, bk.id, chapter);
      return Number(r.lastInsertRowid);
    })();
    return { occurrenceId: occId, chapter };
  });

  // ------------------------------------------------ Couverture (photo prise au téléphone, facultative)
  app.post('/api/books/:id/cover', async (req) => {
    const u = requireParent(req);
    const bk = getBook(u, IdParam.parse(req.params).id);
    const file = await req.file({ limits: { fileSize: MAX_PHOTO_BYTES, files: 1 } });
    if (!file) throw badRequest('photo.missing');
    const buf = await file.toBuffer().catch(() => { throw badRequest('photo.too_large'); });
    if (file.file.truncated) throw badRequest('photo.too_large');
    const kind = detectImage(buf);
    if (!kind) throw badRequest('photo.invalid_format');
    const rel = path.posix.join('bookcovers', `${u.familyId}-${bk.id}-${Date.now()}-${crypto.randomBytes(4).toString('hex')}.${kind.ext}`);
    const abs = path.join(ctx.config.dataDir, 'uploads', rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, buf);
    // L'ancienne image reste sur le disque (rien n'est effacé définitivement) ; seule la référence change.
    db.prepare('UPDATE book SET cover_path = ? WHERE id = ?').run(rel, bk.id);
    audit(db, { familyId: u.familyId, actorId: u.id, action: 'book.cover', entityType: 'book', entityId: bk.id });
    return { book: dto(u, getBook(u, bk.id)) };
  });

  app.delete('/api/books/:id/cover', async (req) => {
    const u = requireParent(req);
    const bk = getBook(u, IdParam.parse(req.params).id);
    db.prepare('UPDATE book SET cover_path = NULL WHERE id = ?').run(bk.id);
    audit(db, { familyId: u.familyId, actorId: u.id, action: 'book.cover_removed', entityType: 'book', entityId: bk.id });
    return { book: dto(u, getBook(u, bk.id)) };
  });

  app.get('/api/books/:id/cover', async (req, reply) => {
    const u = requireUser(req);
    const bk = getBook(u, IdParam.parse(req.params).id);
    if (!bk.cover_path) throw notFound();
    const abs = path.join(ctx.config.dataDir, 'uploads', bk.cover_path);
    if (!fs.existsSync(abs)) throw notFound();
    reply.header('Cache-Control', 'private, max-age=86400').type(MIME_BY_EXT[path.extname(abs).slice(1)] ?? 'application/octet-stream');
    return fs.readFileSync(abs);
  });
}
