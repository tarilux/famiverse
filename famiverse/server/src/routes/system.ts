import { copyBaseRewards } from '../lib/rewards.js';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AppContext } from '../app.js';
import { createSession, requireParent, setSessionCookie } from '../auth.js';
import { audit } from '../lib/audit.js';
import { badRequest, conflict } from '../lib/errors.js';
import { hashPin, isWeakPin, PIN_REGEX } from '../lib/pin.js';
import { getUser, profileDto } from '../lib/profiles.js';

const SetupBody = z.object({
  familyName: z.string().trim().min(1).max(60),
  parentFirstName: z.string().trim().min(1).max(40),
  pin: z.string().regex(PIN_REGEX),
  locale: z.enum(['fr', 'ar']).default('fr'),
});

export async function systemRoutes(app: FastifyInstance, ctx: AppContext) {
  const { db, config } = ctx;

  app.get('/api/health', { logLevel: 'warn' }, async () => {
    const ok = (db.prepare('SELECT 1 AS ok').get() as { ok: number }).ok === 1;
    return { status: ok ? 'ok' : 'error', version: ctx.version };
  });

  // Certificat de la maison (public : il ne contient aucune clé) à installer une fois sur chaque appareil.
  app.get('/famiverse-maison.crt', async (_req, reply) => {
    if (!ctx.tls) return reply.code(404).send({ error: { code: 'https.off' } });
    reply.header('Content-Type', 'application/x-x509-ca-cert');
    reply.header('Content-Disposition', 'attachment; filename="famiverse-maison.crt"');
    reply.header('Cache-Control', 'no-cache');
    return reply.send(ctx.tls.caDer);
  });

  /** État du HTTPS pour la page Administration (parents). */
  app.get('/api/system/https', async (req) => {
    requireParent(req);
    const t = ctx.tls;
    return t
      ? { enabled: true, port: config.httpsPort, hosts: t.hosts, caName: t.caName, caFingerprint: t.caFingerprint, notAfter: t.notAfter }
      : { enabled: false, port: null, hosts: [], caName: null, caFingerprint: null, notAfter: null };
  });

  app.get('/api/setup/status', async () => {
    const n = (db.prepare("SELECT count(*) AS n FROM user WHERE role = 'parent'").get() as { n: number }).n;
    return { needsSetup: n === 0 };
  });

  /** Premier démarrage uniquement : crée la famille et le premier parent. */
  app.post('/api/setup', async (req, reply) => {
    const body = SetupBody.parse(req.body);
    if (isWeakPin(body.pin)) throw badRequest('pin.too_weak');
    const pinHash = await hashPin(body.pin);
    const userId = db.transaction(() => {
      const n = (db.prepare('SELECT count(*) AS n FROM user').get() as { n: number }).n;
      if (n > 0) throw conflict('setup.already_done');
      const fam = db.prepare('INSERT INTO family(name, default_locale) VALUES (?, ?)').run(body.familyName, body.locale);
      const familyId = Number(fam.lastInsertRowid);
      const u = db.prepare("INSERT INTO user(family_id, role, admin_level, first_name, locale, pin_hash, pin_changed_at) VALUES (?, 'parent', 'super_admin', ?, ?, ?, strftime('%Y-%m-%dT%H:%M:%SZ','now'))")
        .run(familyId, body.parentFirstName, body.locale, pinHash);
      const id = Number(u.lastInsertRowid);
      copyBaseRewards(db, familyId);
      audit(db, { familyId, actorId: id, action: 'setup.complete', entityType: 'family', entityId: familyId });
      return id;
    })();
    const token = createSession(db, userId, config.sessionDays, req);
    setSessionCookie(reply, token, config.sessionDays, config.cookieSecure);
    reply.code(201);
    return { user: profileDto(db, getUser(db, userId)!) };
  });
}
