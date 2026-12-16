import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AppContext } from '../app.js';
import { requireUser } from '../auth.js';
import { isoNow } from '../lib/dates.js';

/**
 * Notifications internes : chacun ne voit que les siennes. Liste paginée, compteur de non lues,
 * marquage lu / non lu (une ou plusieurs à la fois, pour les groupes), tout marquer comme lu.
 */
export async function notificationRoutes(app: FastifyInstance, { db }: AppContext): Promise<void> {
  const unread = (userId: number) =>
    (db.prepare('SELECT COUNT(*) AS n FROM notification WHERE recipient_id = ? AND read_at IS NULL').get(userId) as { n: number }).n;

  app.get('/api/notifications', async (req) => {
    const u = requireUser(req);
    const q = z.object({
      unreadOnly: z.enum(['0', '1']).default('0'),
      before: z.coerce.number().int().positive().optional(),
      limit: z.coerce.number().int().min(1).max(200).default(50),
    }).parse(req.query);
    const rows = db.prepare(`SELECT id, type, payload, group_key, read_at, created_at FROM notification
        WHERE recipient_id = ? ${q.unreadOnly === '1' ? 'AND read_at IS NULL' : ''} ${q.before ? 'AND id < ?' : ''}
        ORDER BY id DESC LIMIT ?`)
      .all(...[u.id, ...(q.before ? [q.before] : []), q.limit + 1]) as
      { id: number; type: string; payload: string; group_key: string | null; read_at: string | null; created_at: string }[];
    return {
      unread: unread(u.id),
      more: rows.length > q.limit,
      notifications: rows.slice(0, q.limit).map((r) => ({
        id: r.id, type: r.type, payload: JSON.parse(r.payload), groupKey: r.group_key, read: r.read_at !== null, createdAt: r.created_at,
      })),
    };
  });

  // Compteur léger, interrogé régulièrement par la cloche.
  app.get('/api/notifications/count', async (req) => {
    const u = requireUser(req);
    return { unread: unread(u.id) };
  });

  app.post('/api/notifications/read', async (req) => {
    const u = requireUser(req);
    const b = z.object({ ids: z.array(z.number().int().positive()).min(1).max(500), read: z.boolean().default(true) }).strict().parse(req.body);
    const marks = b.ids.map(() => '?').join(',');
    // La condition recipient_id garantit qu'on ne touche jamais aux notifications d'un autre.
    const r = db.prepare(`UPDATE notification SET read_at = ${b.read ? '?' : 'NULL'} WHERE recipient_id = ? AND id IN (${marks})`)
      .run(...(b.read ? [isoNow()] : []), u.id, ...b.ids);
    return { updated: r.changes, unread: unread(u.id) };
  });

  app.post('/api/notifications/read-all', async (req) => {
    const u = requireUser(req);
    const r = db.prepare('UPDATE notification SET read_at = ? WHERE recipient_id = ? AND read_at IS NULL').run(isoNow(), u.id);
    return { updated: r.changes, unread: 0 };
  });
}
