import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AppContext } from '../app.js';
import {
  clearSessionCookie, createSession, ipBlocked, lockMinutes, MAX_FAILS_BEFORE_LOCK, requireUser,
  revokeSession, setSessionCookie,
} from '../auth.js';
import { audit } from '../lib/audit.js';
import { AppError } from '../lib/errors.js';
import { verifyPin } from '../lib/pin.js';
import { childAccess, screenOf } from '../lib/tabletAccess.js';
import { getUser, photoUrl, profileDto, type UserRow } from '../lib/profiles.js';

const LoginBody = z.object({
  userId: z.number().int().positive(),
  pin: z.string().max(12),
});

const nowIso = () => new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');

export async function authRoutes(app: FastifyInstance, ctx: AppContext) {
  const { db, config } = ctx;

  /** Profils affichés sur l'écran de connexion (actifs uniquement, sans données sensibles). */
  app.get('/api/auth/profiles', async () => {
    const rows = db.prepare(
      "SELECT id, role, admin_level, first_name, first_name_ar, avatar_key, photo_path, photo_crop, locale FROM user WHERE status = 'active' ORDER BY role DESC, (admin_level = 'super_admin') DESC, first_name",
    ).all() as Pick<UserRow, 'id' | 'role' | 'admin_level' | 'first_name' | 'first_name_ar' | 'avatar_key' | 'photo_path' | 'photo_crop' | 'locale'>[];
    return {
      profiles: rows.map((r) => ({
        id: r.id, role: r.role, adminLevel: r.admin_level, firstName: r.first_name, firstNameAr: r.first_name_ar, avatarKey: r.avatar_key,
        photoUrl: photoUrl(r), photoCrop: r.photo_crop ? JSON.parse(r.photo_crop) : null, locale: r.locale,
      })),
    };
  });

  app.post('/api/auth/login', async (req, reply) => {
    const body = LoginBody.parse(req.body);
    const recordAttempt = (userId: number | null, success: boolean) =>
      db.prepare('INSERT INTO login_attempt(user_id, ip, success) VALUES (?,?,?)').run(userId, req.ip, success ? 1 : 0);

    if (ipBlocked(db, req.ip)) throw new AppError(429, 'auth.too_many_attempts');

    const user = getUser(db, body.userId);
    if (!user || user.status !== 'active') {
      recordAttempt(null, false);
      throw new AppError(401, 'auth.invalid');
    }
    const lock = db.prepare('SELECT pin_locked_until FROM user WHERE id = ?').get(user.id) as { pin_locked_until: string | null };
    if (lock.pin_locked_until && lock.pin_locked_until > nowIso()) {
      const retryAfterSec = Math.ceil((Date.parse(lock.pin_locked_until) - Date.now()) / 1000);
      throw new AppError(423, 'auth.locked', { retryAfterSec });
    }
    const pinHash = (db.prepare('SELECT pin_hash FROM user WHERE id = ?').get(user.id) as { pin_hash: string }).pin_hash;
    const ok = /^\d{4,6}$/.test(body.pin) && (await verifyPin(body.pin, pinHash));

    if (!ok) {
      const { pin_failed_count: fails } = db.prepare(
        'UPDATE user SET pin_failed_count = pin_failed_count + 1 WHERE id = ? RETURNING pin_failed_count',
      ).get(user.id) as { pin_failed_count: number };
      const mins = lockMinutes(fails);
      if (mins > 0) {
        const until = new Date(Date.now() + mins * 60_000).toISOString().replace(/\.\d{3}Z$/, 'Z');
        db.prepare('UPDATE user SET pin_locked_until = ? WHERE id = ?').run(until, user.id);
        audit(db, { familyId: user.family_id, actorId: null, action: 'auth.locked', entityType: 'user', entityId: user.id, data: { fails, minutes: mins } });
      }
      recordAttempt(user.id, false);
      throw new AppError(401, 'auth.invalid', { remainingBeforeLock: Math.max(0, MAX_FAILS_BEFORE_LOCK - fails) });
    }

    db.prepare('UPDATE user SET pin_failed_count = 0, pin_locked_until = NULL WHERE id = ?').run(user.id);
    recordAttempt(user.id, true);
    // Connexion depuis la tablette (elle envoie le code de l'écran) : les enfants ont des heures d'accès.
    const screen = screenOf(db, req.headers.authorization);
    if (user.role === 'child' && screen !== undefined) {
      if (screen?.familyId !== user.family_id) throw new AppError(403, 'tv.code_invalid');
      const access = childAccess(db, user.family_id, user.id);
      if (!access.allowed) throw new AppError(403, 'tablet.closed', { ...access.next });
    }
    audit(db, { familyId: user.family_id, actorId: user.id, action: 'auth.login', entityType: 'user', entityId: user.id });
    const token = createSession(db, user.id, config.sessionDays, req, screen?.familyId === user.family_id ? screen.id : null);
    setSessionCookie(reply, token, config.sessionDays, config.cookieSecure);
    return { user: profileDto(db, getUser(db, user.id)!) };
  });

  app.post('/api/auth/logout', async (req, reply) => {
    if (req.user) revokeSession(db, req.user.sessionId);
    clearSessionCookie(reply);
    return { ok: true };
  });

  app.get('/api/auth/me', async (req) => {
    const u = requireUser(req);
    const fam = db.prepare('SELECT id, name, default_locale, timezone FROM family WHERE id = ?').get(u.familyId) as
      { id: number; name: string; default_locale: string; timezone: string };
    return {
      user: profileDto(db, getUser(db, u.id)!),
      family: { id: fam.id, name: fam.name, defaultLocale: fam.default_locale, timezone: fam.timezone },
    };
  });
}
