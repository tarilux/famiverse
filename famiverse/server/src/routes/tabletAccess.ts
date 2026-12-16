import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AppContext } from '../app.js';
import { requireParent, requireUser } from '../auth.js';
import { audit } from '../lib/audit.js';
import { nowLocal } from '../lib/dates.js';
import { notFound } from '../lib/errors.js';
import { familyTimezone } from '../lib/profiles.js';
import { childAccess, dayHours, screenOf, setExtra } from '../lib/tabletAccess.js';

/** Heures de connexion des enfants sur la tablette (décisions de Papa du 15 déc. 2026). */
export async function tabletAccessRoutes(app: FastifyInstance, { db }: AppContext): Promise<void> {
  const kids = (familyId: number) => db.prepare("SELECT id, first_name AS firstName FROM user WHERE family_id = ? AND role = 'child' AND status = 'active' ORDER BY birth_date")
    .all(familyId) as { id: number; firstName: string }[];

  /** Pour la page de connexion de la tablette (code de l'écran) et pour les parents (📺 Télé). */
  app.get('/api/tablet/access', async (req) => {
    const familyId = screenOf(db, req.headers.authorization)?.familyId ?? requireParent(req).familyId;
    const today = nowLocal(familyTimezone(db, familyId)).slice(0, 10);
    return {
      today: dayHours(db, familyId, today),
      children: kids(familyId).map((k) => {
        const { allowed, until, extra, next } = childAccess(db, familyId, k.id);
        return { childId: k.id, firstName: k.firstName, allowed, until, extra, next };
      }),
    };
  });

  /** Enfant connecté sur la tablette : temps restant. Ailleurs (téléphone) ou pour un parent : pas de limite. */
  app.get('/api/tablet/session', async (req) => {
    const u = requireUser(req);
    if (u.role !== 'child' || u.deviceId === null) return { limited: false, secondsLeft: null, until: null };
    const a = childAccess(db, u.familyId, u.id);
    return { limited: true, secondsLeft: a.secondsLeft, until: a.until };
  });

  app.post('/api/tablet/extra', async (req) => {
    const u = requireParent(req);
    const b = z.object({ childIds: z.array(z.number().int().positive()).min(1).max(20), mode: z.enum(['m30', 'h1', 'day', 'off']) }).strict().parse(req.body);
    const ids = new Set(kids(u.familyId).map((k) => k.id));
    if (b.childIds.some((id) => !ids.has(id))) throw notFound('child.not_found');
    db.transaction(() => {
      setExtra(db, u.familyId, [...new Set(b.childIds)], b.mode);
      audit(db, { familyId: u.familyId, actorId: u.id, action: 'tablet.extra', data: b });
    })();
    return { ok: true };
  });
}
