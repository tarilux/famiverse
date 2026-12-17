import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AppContext } from '../app.js';
import { assertCanAccessChild, requireParent, requireUser } from '../auth.js';
import { todayIn } from '../lib/age.js';
import { audit } from '../lib/audit.js';
import { evaluateBadges, yearlyCategory, badgeProgress } from '../lib/badges.js';
import { AppError, badRequest, notFound } from '../lib/errors.js';
import { notify } from '../lib/notify.js';
import { familyTimezone } from '../lib/profiles.js';

/** Niveaux (lecture) et badges : collection, déblocage automatique, attribution manuelle par un parent. */
export async function badgeRoutes(app: FastifyInstance, { db }: AppContext): Promise<void> {
  app.get('/api/levels', async (req) => {
    requireUser(req);
    const rows = db.prepare('SELECT number, name, xp_threshold FROM level ORDER BY xp_threshold').all() as { number: number; name: string; xp_threshold: number }[];
    return { levels: rows.map((l) => ({ number: l.number, name: JSON.parse(l.name), xpThreshold: l.xp_threshold })) };
  });

  // Collection complète avec, pour l'enfant, les badges obtenus (date, par qui, motif).
  app.get('/api/badges', async (req) => {
    const u = requireUser(req);
    const q = z.object({ childId: z.coerce.number().int().positive().optional() }).parse(req.query);
    const childId = u.role === 'child' ? u.id : q.childId;
    if (!childId) throw badRequest('validation');
    assertCanAccessChild(db, u, childId);
    // Rattrapage (ex. anniversaire du jour) : sans effet si rien de nouveau.
    db.transaction(() => evaluateBadges(db, childId))();
    const badges = db.prepare(`SELECT id, code, category, name, description, illustration, rule, manual_allowed FROM badge
        WHERE active = 1 AND (family_id IS NULL OR family_id = ?) ORDER BY sort, id`).all(u.familyId) as Record<string, unknown>[];
    const awards = db.prepare(`SELECT cb.id, cb.badge_id, cb.awarded_at, cb.context_year, cb.reason, a.first_name AS by_name
        FROM child_badge cb LEFT JOIN user a ON a.id = cb.awarded_by WHERE cb.child_id = ? ORDER BY cb.awarded_at`).all(childId) as Record<string, unknown>[];
    const progress = badgeProgress(db, childId, badges as { id: number; rule: string | null }[]);
    return {
      badges: badges.map((b) => ({
        id: b.id, code: b.code, category: b.category, name: JSON.parse(b.name as string), description: JSON.parse(b.description as string),
        illustration: b.illustration ?? null, automatic: b.rule !== null, manualAllowed: b.manual_allowed === 1,
        progress: progress.get(b.id as number) ?? null,
        awards: awards.filter((a) => a.badge_id === b.id).map((a) => ({
          id: a.id, awardedAt: a.awarded_at, contextYear: a.context_year ?? null, reason: a.reason ?? null, awardedBy: a.by_name ?? null,
        })),
      })),
    };
  });

  // Attribution manuelle (badges spéciaux et badges marqués « attribuables par un parent »).
  app.post('/api/children/:id/badges', async (req, reply) => {
    const u = requireParent(req);
    const childId = z.coerce.number().int().positive().parse((req.params as { id: string }).id);
    assertCanAccessChild(db, u, childId);
    const st = (db.prepare('SELECT status FROM user WHERE id = ?').get(childId) as { status: string }).status;
    if (st === 'archived') throw badRequest('child.archived');
    const b = z.object({ badgeId: z.number().int().positive(), reason: z.string().trim().max(300).nullable().default(null) }).strict().parse(req.body);
    const badge = db.prepare('SELECT id, code, category, name, manual_allowed FROM badge WHERE id = ? AND active = 1 AND (family_id IS NULL OR family_id = ?)')
      .get(b.badgeId, u.familyId) as { id: number; code: string; category: string; name: string; manual_allowed: number } | undefined;
    if (!badge) throw notFound();
    if (!badge.manual_allowed) throw badRequest('badge.not_manual');
    const year = yearlyCategory(badge.category) ? Number(todayIn(familyTimezone(db, u.familyId)).slice(0, 4)) : null;
    const id = db.transaction(() => {
      const r = db.prepare('INSERT OR IGNORE INTO child_badge(child_id, badge_id, awarded_by, context_year, reason) VALUES (?,?,?,?,?)')
        .run(childId, badge.id, u.id, year, b.reason);
      if (!r.changes) throw new AppError(409, 'badge.already_awarded');
      notify(db, childId, 'badge_unlocked', { badgeId: badge.id, code: badge.code, name: JSON.parse(badge.name), by: u.firstName, reason: b.reason });
      audit(db, { familyId: u.familyId, actorId: u.id, action: 'badge.award', entityType: 'user', entityId: childId, data: { badgeId: badge.id, reason: b.reason } });
      return Number(r.lastInsertRowid);
    })();
    reply.code(201);
    return { awardId: id };
  });

  // Retirer un badge attribué à la main (erreur de manipulation). Les badges automatiques ne se retirent pas.
  app.delete('/api/children/:id/badges/:awardId', async (req) => {
    const u = requireParent(req);
    const p = z.object({ id: z.coerce.number().int().positive(), awardId: z.coerce.number().int().positive() }).parse(req.params);
    assertCanAccessChild(db, u, p.id);
    const a = db.prepare('SELECT id, badge_id, awarded_by FROM child_badge WHERE id = ? AND child_id = ?').get(p.awardId, p.id) as
      { id: number; badge_id: number; awarded_by: number | null } | undefined;
    if (!a) throw notFound();
    if (a.awarded_by === null) throw badRequest('badge.automatic');
    db.transaction(() => {
      db.prepare('DELETE FROM child_badge WHERE id = ?').run(a.id);
      audit(db, { familyId: u.familyId, actorId: u.id, action: 'badge.revoke', entityType: 'user', entityId: p.id, data: { badgeId: a.badge_id } });
    })();
    return { ok: true };
  });
}
