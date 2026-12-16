import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AppContext } from '../app.js';
import { requireParent, requireUser } from '../auth.js';
import { todayIn } from '../lib/age.js';
import { audit } from '../lib/audit.js';
import { addDays, isoNow } from '../lib/dates.js';
import { AppError, badRequest, notFound } from '../lib/errors.js';
import { notify } from '../lib/notify.js';
import { familyTimezone } from '../lib/profiles.js';

const DateStr = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((s) => !Number.isNaN(Date.parse(s)));
const IdParam = z.object({ id: z.coerce.number().int().positive() });

/**
 * Messages des parents vers un enfant ou tous les enfants.
 * expires_at = dernier jour (date locale) où le message est montré à l'enfant ; les parents gardent tout l'historique.
 */
export async function messageRoutes(app: FastifyInstance, { db }: AppContext): Promise<void> {
  const today = (familyId: number) => todayIn(familyTimezone(db, familyId));

  app.post('/api/messages', async (req, reply) => {
    const u = requireParent(req);
    const b = z.object({
      content: z.string().trim().min(1).max(1000),
      toAll: z.boolean().default(false),
      childId: z.number().int().positive().nullable().default(null),
      expiresOn: DateStr.nullable().default(null),
    }).strict().parse(req.body);
    if (b.toAll === (b.childId !== null)) throw badRequest('message.recipient_required');
    if (b.expiresOn && b.expiresOn < today(u.familyId)) throw badRequest('message.expiry_past');
    const kids = b.toAll
      ? (db.prepare("SELECT id FROM user WHERE family_id = ? AND role = 'child' AND status = 'active'").all(u.familyId) as { id: number }[]).map((x) => x.id)
      : (db.prepare("SELECT id FROM user WHERE id = ? AND family_id = ? AND role = 'child' AND status <> 'archived'").all(b.childId, u.familyId) as { id: number }[]).map((x) => x.id);
    if (!kids.length) throw badRequest(b.toAll ? 'message.no_children' : 'task.invalid_children');
    const id = db.transaction(() => {
      const r = db.prepare('INSERT INTO message(family_id, author_id, content, to_all_children, expires_at) VALUES (?,?,?,?,?)')
        .run(u.familyId, u.id, b.content, b.toAll ? 1 : 0, b.expiresOn);
      const msgId = Number(r.lastInsertRowid);
      const ins = db.prepare('INSERT INTO message_recipient(message_id, recipient_id) VALUES (?,?)');
      for (const k of kids) {
        ins.run(msgId, k);
        notify(db, k, 'message_new', { messageId: msgId, from: u.firstName, preview: b.content.slice(0, 80) });
      }
      audit(db, { familyId: u.familyId, actorId: u.id, action: 'message.send', entityType: 'message', entityId: msgId, data: { toAll: b.toAll, recipients: kids } });
      return msgId;
    })();
    reply.code(201);
    return { id };
  });

  app.get('/api/messages', async (req) => {
    const u = requireUser(req);
    const t = today(u.familyId);
    if (u.role === 'child') {
      const q = z.object({ includeExpired: z.enum(['0', '1']).default('0') }).parse(req.query);
      const rows = db.prepare(`SELECT m.id, m.content, m.to_all_children, m.expires_at, m.created_at, a.first_name AS author, r.read_at
          FROM message_recipient r JOIN message m ON m.id = r.message_id JOIN user a ON a.id = m.author_id
          WHERE r.recipient_id = ? ${q.includeExpired === '1' ? '' : 'AND (m.expires_at IS NULL OR m.expires_at >= ?)'}
          ORDER BY m.id DESC LIMIT 100`).all(...(q.includeExpired === '1' ? [u.id] : [u.id, t])) as Record<string, unknown>[];
      return {
        unread: rows.filter((r) => r.read_at === null).length,
        messages: rows.map((r) => ({
          id: r.id, content: r.content, toAll: r.to_all_children === 1, expiresOn: r.expires_at, createdAt: r.created_at,
          author: r.author, read: r.read_at !== null, readAt: r.read_at, expired: r.expires_at !== null && (r.expires_at as string) < t,
        })),
      };
    }
    // Parents : tous les messages de la famille, avec l'état de lecture par enfant.
    const rows = db.prepare(`SELECT m.id, m.content, m.to_all_children, m.expires_at, m.created_at, a.first_name AS author
        FROM message m JOIN user a ON a.id = m.author_id WHERE m.family_id = ? ORDER BY m.id DESC LIMIT 100`).all(u.familyId) as Record<string, unknown>[];
    const recips = db.prepare(`SELECT r.recipient_id, c.first_name, r.read_at FROM message_recipient r JOIN user c ON c.id = r.recipient_id
        WHERE r.message_id = ? ORDER BY c.first_name`);
    return {
      messages: rows.map((r) => ({
        id: r.id, content: r.content, toAll: r.to_all_children === 1, expiresOn: r.expires_at, createdAt: r.created_at, author: r.author,
        expired: r.expires_at !== null && (r.expires_at as string) < t,
        recipients: (recips.all(r.id) as { recipient_id: number; first_name: string; read_at: string | null }[])
          .map((x) => ({ childId: x.recipient_id, name: x.first_name, readAt: x.read_at })),
      })),
    };
  });

  // L'enfant indique qu'il a lu le message.
  app.post('/api/messages/:id/read', async (req) => {
    const u = requireUser(req);
    const { id } = IdParam.parse(req.params);
    const r = db.prepare('UPDATE message_recipient SET read_at = COALESCE(read_at, ?) WHERE message_id = ? AND recipient_id = ?').run(isoNow(), id, u.id);
    if (!r.changes) throw notFound();
    // La notification correspondante est aussi marquée comme lue.
    db.prepare(`UPDATE notification SET read_at = COALESCE(read_at, ?) WHERE recipient_id = ? AND type = 'message_new'
        AND json_extract(payload, '$.messageId') = ?`).run(isoNow(), u.id, id);
    return { ok: true };
  });

  // Retirer un message : il n'est plus montré aux enfants (il reste dans l'historique des parents).
  app.post('/api/messages/:id/withdraw', async (req) => {
    const u = requireParent(req);
    const { id } = IdParam.parse(req.params);
    const m = db.prepare('SELECT id, expires_at FROM message WHERE id = ? AND family_id = ?').get(id, u.familyId) as { id: number; expires_at: string | null } | undefined;
    if (!m) throw notFound();
    const yesterday = addDays(today(u.familyId), -1);
    if (m.expires_at !== null && m.expires_at <= yesterday) throw new AppError(409, 'message.already_withdrawn');
    db.prepare('UPDATE message SET expires_at = ? WHERE id = ?').run(yesterday, m.id);
    audit(db, { familyId: u.familyId, actorId: u.id, action: 'message.withdraw', entityType: 'message', entityId: m.id });
    return { ok: true };
  });
}
