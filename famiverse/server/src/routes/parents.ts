import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AppContext } from '../app.js';
import { requireParent, requireSuperAdmin, revokeAllSessions, type SessionUser } from '../auth.js';
import { audit } from '../lib/audit.js';
import { isoNow } from '../lib/dates.js';
import { AppError, badRequest, notFound } from '../lib/errors.js';
import { hashPin, isWeakPin, PIN_REGEX } from '../lib/pin.js';
import { getUser, profileDto, type UserRow } from '../lib/profiles.js';

const IdParam = z.object({ id: z.coerce.number().int().positive() });

/**
 * Comptes parents.
 * - Tout parent peut voir la liste des parents.
 * - Seul le super administrateur (Papa) crée, modifie, désactive un parent administrateur
 *   ou réinitialise son code. Il ne peut pas se rétrograder lui-même s'il est le dernier.
 */
export async function parentRoutes(app: FastifyInstance, ctx: AppContext) {
  const { db } = ctx;

  function adminOf(u: SessionUser, id: number): UserRow {
    const t = getUser(db, id);
    if (!t || t.family_id !== u.familyId || t.role !== 'parent') throw notFound('parent.not_found');
    if (t.id === u.id) throw badRequest('parent.use_own_profile');
    if (t.admin_level === 'super_admin') throw new AppError(403, 'parent.cannot_manage_super_admin');
    return t;
  }

  app.get('/api/parents', async (req) => {
    const u = requireParent(req);
    const rows = db.prepare("SELECT * FROM user WHERE family_id = ? AND role = 'parent' AND guest_stay_id IS NULL ORDER BY (admin_level = 'super_admin') DESC, id")
      .all(u.familyId) as UserRow[];
    return { parents: rows.map((r) => profileDto(db, r)) };
  });

  app.post('/api/parents', async (req, reply) => {
    const u = requireSuperAdmin(req);
    const b = z.object({
      firstName: z.string().trim().min(1).max(40),
      pin: z.string().regex(PIN_REGEX),
      locale: z.enum(['fr', 'ar']).default('fr'),
    }).strict().parse(req.body);
    if (isWeakPin(b.pin)) throw badRequest('pin.too_weak');
    const h = await hashPin(b.pin);
    const id = db.transaction(() => {
      const r = db.prepare(`INSERT INTO user(family_id, role, admin_level, first_name, locale, pin_hash, pin_changed_at)
        VALUES (?, 'parent', 'admin', ?, ?, ?, ?)`).run(u.familyId, b.firstName, b.locale, h, isoNow());
      const pid = Number(r.lastInsertRowid);
      audit(db, { familyId: u.familyId, actorId: u.id, action: 'parent.create', entityType: 'user', entityId: pid, data: { adminLevel: 'admin' } });
      return pid;
    })();
    reply.code(201);
    return { parent: profileDto(db, getUser(db, id)!) };
  });

  app.patch('/api/parents/:id', async (req) => {
    const u = requireSuperAdmin(req);
    const t = adminOf(u, IdParam.parse(req.params).id);
    const b = z.object({ firstName: z.string().trim().min(1).max(40).optional(), firstNameAr: z.string().trim().max(40).transform((v) => v || null).nullable().optional(), locale: z.enum(['fr', 'ar']).optional() }).strict().parse(req.body);
    if (b.firstName !== undefined) db.prepare('UPDATE user SET first_name = ?, updated_at = ? WHERE id = ?').run(b.firstName, isoNow(), t.id);
    if (b.firstNameAr !== undefined) db.prepare('UPDATE user SET first_name_ar = ?, updated_at = ? WHERE id = ?').run(b.firstNameAr, isoNow(), t.id);
    if (b.locale !== undefined) db.prepare('UPDATE user SET locale = ?, updated_at = ? WHERE id = ?').run(b.locale, isoNow(), t.id);
    audit(db, { familyId: u.familyId, actorId: u.id, action: 'parent.update', entityType: 'user', entityId: t.id, data: { fields: Object.keys(b) } });
    return { parent: profileDto(db, getUser(db, t.id)!) };
  });

  app.post('/api/parents/:id/reset-pin', async (req) => {
    const u = requireSuperAdmin(req);
    const t = adminOf(u, IdParam.parse(req.params).id);
    const { pin } = z.object({ pin: z.string().regex(PIN_REGEX) }).strict().parse(req.body);
    if (isWeakPin(pin)) throw badRequest('pin.too_weak');
    const h = await hashPin(pin);
    db.transaction(() => {
      db.prepare('UPDATE user SET pin_hash = ?, pin_changed_at = ?, pin_failed_count = 0, pin_locked_until = NULL, updated_at = ? WHERE id = ?')
        .run(h, isoNow(), isoNow(), t.id);
      revokeAllSessions(db, t.id);
      audit(db, { familyId: u.familyId, actorId: u.id, action: 'pin.reset', entityType: 'user', entityId: t.id });
    })();
    return { ok: true };
  });

  app.post('/api/parents/:id/status', async (req) => {
    const u = requireSuperAdmin(req);
    const t = adminOf(u, IdParam.parse(req.params).id);
    const { status } = z.object({ status: z.enum(['active', 'disabled', 'archived']) }).strict().parse(req.body);
    db.transaction(() => {
      db.prepare('UPDATE user SET status = ?, archived_at = ?, updated_at = ? WHERE id = ?')
        .run(status, status === 'archived' ? isoNow() : null, isoNow(), t.id);
      if (status !== 'active') revokeAllSessions(db, t.id);
      audit(db, { familyId: u.familyId, actorId: u.id, action: `parent.${status}`, entityType: 'user', entityId: t.id });
    })();
    return { parent: profileDto(db, getUser(db, t.id)!) };
  });
}
