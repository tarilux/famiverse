import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AppContext } from '../app.js';
import { requireParent, requireUser, type SessionUser } from '../auth.js';
import { todayIn } from '../lib/age.js';
import { audit } from '../lib/audit.js';
import { addDays } from '../lib/dates.js';
import { AppError, badRequest, notFound } from '../lib/errors.js';
import { LOOKBACK_DAYS } from '../lib/occurrences.js';
import { applyPause, resumeAfterPause } from '../lib/pauses.js';
import { familyTimezone } from '../lib/profiles.js';

const MAX_DAYS = 366;
export const DateStr = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((s) => {
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
});
const Body = z.object({
  childIds: z.array(z.number().int().positive()).min(1).max(20),
  from: DateStr,
  to: DateStr,
  reason: z.string().trim().max(120).optional(),
  kind: z.enum(['vacation', 'illness', 'travel', 'other']).default('other'),
  /** Pause partielle : missions et habitudes qui continuent pendant la pause (vide = pause totale). */
  keepTaskIds: z.array(z.number().int().positive()).max(300).default([]),
}).strict();

interface PauseRow { id: number; date_from: string; date_to: string; reason: string | null; kind: string }

/** Périodes de pause : aucun travail demandé aux enfants choisis, du premier au dernier jour compris (sauf les tâches gardées d'une pause partielle). */
export async function pauseRoutes(app: FastifyInstance, { db }: AppContext): Promise<void> {
  const childrenOf = (id: number) => db.prepare('SELECT u.id, u.first_name AS name FROM pause_child c JOIN user u ON u.id = c.child_id WHERE c.pause_id = ? ORDER BY u.first_name')
    .all(id) as { id: number; name: string }[];
  const keptOf = (id: number) => (db.prepare('SELECT t.id, t.title FROM pause_keep k JOIN task t ON t.id = k.task_id WHERE k.pause_id = ? ORDER BY t.id')
    .all(id) as { id: number; title: string }[]).map((t) => ({ id: t.id, title: JSON.parse(t.title) as Record<string, string> }));
  const dto = (p: PauseRow, u: SessionUser) => {
    const keep = keptOf(p.id);
    return {
      id: p.id, from: p.date_from, to: p.date_to, reason: p.reason, kind: p.kind, children: childrenOf(p.id).filter((c) => u.role === 'parent' || c.id === u.id),
      partial: keep.length > 0, keep: u.role === 'parent' ? keep : [],
    };
  };

  /** Pauses en cours, à venir et récentes (31 jours). Un enfant ne voit que les siennes. */
  app.get('/api/pauses', async (req) => {
    const u = requireUser(req);
    const today = todayIn(familyTimezone(db, u.familyId));
    const rows = db.prepare(`SELECT * FROM pause p WHERE p.family_id = ? AND p.date_to >= ?
      ${u.role === 'child' ? 'AND EXISTS (SELECT 1 FROM pause_child c WHERE c.pause_id = p.id AND c.child_id = ?)' : ''} ORDER BY p.date_from, p.id`)
      .all(...(u.role === 'child' ? [u.familyId, addDays(today, -LOOKBACK_DAYS), u.id] : [u.familyId, addDays(today, -LOOKBACK_DAYS)])) as PauseRow[];
    return { today, pauses: rows.map((p) => dto(p, u)) };
  });

  app.post('/api/pauses', async (req, reply) => {
    const u = requireParent(req);
    const b = Body.parse(req.body);
    const today = todayIn(familyTimezone(db, u.familyId));
    if (b.to < b.from) throw badRequest('pause.end_before_start');
    if (b.from < addDays(today, -LOOKBACK_DAYS)) throw badRequest('pause.too_old');
    if (b.to > addDays(b.from, MAX_DAYS)) throw badRequest('pause.too_long');
    const kids = [...new Set(b.childIds)];
    for (const c of kids) {
      if (!db.prepare("SELECT 1 FROM user WHERE id = ? AND family_id = ? AND role = 'child' AND status = 'active'").get(c, u.familyId)) throw badRequest('pause.invalid_child');
    }
    const keep = [...new Set(b.keepTaskIds)];
    for (const t of keep) {
      if (!db.prepare("SELECT 1 FROM task WHERE id = ? AND family_id = ? AND status <> 'archived'").get(t, u.familyId)) throw badRequest('pause.invalid_task');
    }
    const id = db.transaction(() => {
      const pid = Number(db.prepare('INSERT INTO pause(family_id, date_from, date_to, reason, kind, created_by) VALUES (?,?,?,?,?,?)')
        .run(u.familyId, b.from, b.to, b.reason || null, b.kind, u.id).lastInsertRowid);
      for (const t of keep) db.prepare('INSERT INTO pause_keep(pause_id, task_id) VALUES (?,?)').run(pid, t);
      for (const c of kids) {
        db.prepare('INSERT INTO pause_child(pause_id, child_id) VALUES (?,?)').run(pid, c);
        applyPause(db, u.familyId, c, b.from, b.to, u.id, keep);
        audit(db, { familyId: u.familyId, actorId: u.id, action: 'pause.create', entityType: 'user', entityId: c, data: { from: b.from, to: b.to, kept: keep.length } });
      }
      return pid;
    })();
    reply.code(201);
    return { pause: dto(db.prepare('SELECT * FROM pause WHERE id = ?').get(id) as PauseRow, u) };
  });

  /** Arrêter une pause : en cours, les missions reprennent dès aujourd'hui (les jours déjà passés restent en pause) ; à venir, elle est supprimée. */
  app.post('/api/pauses/:id/end', async (req) => {
    const u = requireParent(req);
    const { id } = z.object({ id: z.coerce.number().int().positive() }).parse(req.params);
    const p = db.prepare('SELECT * FROM pause WHERE id = ? AND family_id = ?').get(id, u.familyId) as PauseRow | undefined;
    if (!p) throw notFound();
    const today = todayIn(familyTimezone(db, u.familyId));
    if (p.date_to < today) throw new AppError(409, 'pause.finished');
    db.transaction(() => {
      const kids = childrenOf(p.id).map((c) => c.id);
      if (p.date_from < today) db.prepare('UPDATE pause SET date_to = ? WHERE id = ?').run(addDays(today, -1), p.id);
      else db.prepare('DELETE FROM pause WHERE id = ?').run(p.id);
      resumeAfterPause(db, u.familyId, kids, u.id);
      for (const c of kids) audit(db, { familyId: u.familyId, actorId: u.id, action: 'pause.end', entityType: 'user', entityId: c, data: { from: p.date_from, to: p.date_to } });
    })();
    return { ok: true };
  });
}
