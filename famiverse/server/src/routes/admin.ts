import fs from 'node:fs';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AppContext } from '../app.js';
import { requireParent, type SessionUser } from '../auth.js';
import { audit } from '../lib/audit.js';
import { isoNow } from '../lib/dates.js';
import { AppError, notFound } from '../lib/errors.js';
import { autoConfig } from '../lib/print/auto.js';

const IdParam = z.object({ id: z.coerce.number().int().positive() });
const STARTED = Date.now();

function dirSize(dir: string): number {
  if (!fs.existsSync(dir)) return 0;
  let n = 0;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) n += dirSize(p); else if (e.isFile()) n += fs.statSync(p).size;
  }
  return n;
}

/** Appareil lisible à partir du navigateur utilisé (« iPhone · Safari »). */
function deviceOf(ua: string | null): string {
  if (!ua) return '?';
  const os = /iPhone/.test(ua) ? 'iPhone' : /iPad/.test(ua) ? 'iPad' : /Android/.test(ua) ? 'Android' : /Windows/.test(ua) ? 'Windows'
    : /Mac OS X|Macintosh/.test(ua) ? 'Mac' : /Linux/.test(ua) ? 'Linux' : '?';
  const br = /Edg\//.test(ua) ? 'Edge' : /OPR\//.test(ua) ? 'Opera' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome'
    : /Safari\//.test(ua) ? 'Safari' : '';
  return br ? `${os} · ${br}` : os;
}

/**
 * Administration (parents uniquement) : vue d'ensemble de la famille et du système, profils bloqués,
 * appareils connectés, contrôle de cohérence (base et soldes). Les réglages eux-mêmes restent dans leurs modules.
 */
export async function adminRoutes(app: FastifyInstance, { db, config, version, print, backup }: AppContext): Promise<void> {
  // Un parent peut agir sur les enfants ; sur un autre parent, seul le super administrateur peut agir.
  const targetUser = (u: SessionUser, id: number) => {
    const t = db.prepare('SELECT id, role, admin_level, first_name FROM user WHERE id = ? AND family_id = ?').get(id, u.familyId) as
      { id: number; role: string; admin_level: string | null; first_name: string } | undefined;
    if (!t) throw notFound();
    if (t.role === 'parent' && t.id !== u.id && u.adminLevel !== 'super_admin') throw new AppError(403, 'auth.super_admin_only');
    return t;
  };

  app.get('/api/admin/overview', async (req) => {
    const u = requireParent(req);
    const now = isoNow();
    const fam = db.prepare('SELECT name, default_locale, timezone, created_at FROM family WHERE id = ?').get(u.familyId) as
      { name: string; default_locale: string; timezone: string; created_at: string };
    const count = (sql: string, ...a: unknown[]) => (db.prepare(sql).get(...a) as { n: number }).n;
    const users = db.prepare("SELECT id, role, status FROM user WHERE family_id = ?").all(u.familyId) as { id: number; role: string; status: string }[];
    let disk: { free: number; total: number } | null = null;
    try { const s = fs.statfsSync(config.dataDir); disk = { free: s.bavail * s.bsize, total: s.blocks * s.bsize }; } catch { /* non disponible */ }
    const dbFile = path.join(config.dataDir, 'famiverse.db');
    const size = (f: string) => (fs.existsSync(f) ? fs.statSync(f).size : 0);
    const lastBackup = backup.list().find((b) => b.kind !== 'imported') ?? null;
    const bk = db.prepare("SELECT enabled, config, last_run_at FROM scheduled_job WHERE code = 'backup'").get() as { enabled: number; config: string; last_run_at: string | null };
    const ap = autoConfig(db);
    return {
      family: { name: fam.name, defaultLocale: fam.default_locale, timezone: fam.timezone, createdAt: fam.created_at },
      counts: {
        childrenActive: users.filter((x) => x.role === 'child' && x.status === 'active').length,
        childrenOther: users.filter((x) => x.role === 'child' && x.status !== 'active').length,
        parents: users.filter((x) => x.role === 'parent' && x.status !== 'archived').length,
        tasks: count("SELECT COUNT(*) AS n FROM task WHERE family_id = ? AND status <> 'archived'", u.familyId),
        rewards: count('SELECT COUNT(*) AS n FROM reward WHERE family_id = ? AND active = 1 AND archived_at IS NULL', u.familyId),
        pendingValidations: count(`SELECT COUNT(*) AS n FROM occurrence o JOIN task t ON t.id = o.task_id WHERE t.family_id = ? AND o.status = 'submitted'`, u.familyId),
        pendingRewards: count(`SELECT COUNT(*) AS n FROM reward_request r JOIN user c ON c.id = r.child_id WHERE c.family_id = ? AND r.status = 'pending'`, u.familyId),
      },
      system: {
        version, uptimeSec: Math.round((Date.now() - STARTED) / 1000), node: process.version,
        storage: {
          database: size(dbFile) + size(`${dbFile}-wal`),
          files: dirSize(path.join(config.dataDir, 'uploads')),
          prints: dirSize(path.join(config.dataDir, 'prints')),
          backups: dirSize(backup.dir),
        },
        disk,
        printer: print.printer.state(),
        lastBackup: lastBackup && { file: lastBackup.file, createdAt: lastBackup.createdAt, verifyResult: lastBackup.verifyResult },
        jobs: {
          backup: { enabled: bk.enabled === 1, time: (JSON.parse(bk.config) as { time?: string }).time ?? '03:30', lastRunAt: bk.last_run_at },
          autoPrint: { enabled: ap.enabled, time: ap.config.time, lastRunAt: ap.lastRunAt },
        },
      },
      locked: (db.prepare(`SELECT id, first_name, role, pin_locked_until, pin_failed_count FROM user
          WHERE family_id = ? AND status = 'active' AND pin_locked_until IS NOT NULL AND pin_locked_until > ? ORDER BY first_name`).all(u.familyId, now) as
          { id: number; first_name: string; role: string; pin_locked_until: string; pin_failed_count: number }[])
        .map((r) => ({ id: r.id, name: r.first_name, role: r.role, until: r.pin_locked_until, fails: r.pin_failed_count })),
      sessions: (db.prepare(`SELECT s.id, s.user_id, s.created_at, s.last_seen_at, s.user_agent, u.first_name, u.role FROM session s JOIN user u ON u.id = s.user_id
          WHERE u.family_id = ? AND s.revoked_at IS NULL AND s.expires_at > ? ORDER BY s.last_seen_at DESC LIMIT 50`).all(u.familyId, now) as
          { id: number; user_id: number; created_at: string; last_seen_at: string; user_agent: string | null; first_name: string; role: string }[])
        .map((s) => ({ id: s.id, userId: s.user_id, name: s.first_name, role: s.role, device: deviceOf(s.user_agent), createdAt: s.created_at,
          lastSeenAt: s.last_seen_at, current: s.id === u.sessionId })),
    };
  });

  // Débloquer un profil bloqué après trop de codes erronés.
  app.post('/api/admin/users/:id/unlock', async (req) => {
    const u = requireParent(req);
    const t = targetUser(u, IdParam.parse(req.params).id);
    db.prepare('UPDATE user SET pin_failed_count = 0, pin_locked_until = NULL WHERE id = ?').run(t.id);
    audit(db, { familyId: u.familyId, actorId: u.id, action: 'auth.unlock', entityType: 'user', entityId: t.id });
    return { ok: true };
  });

  // Déconnecter un appareil (session).
  app.post('/api/admin/sessions/:id/revoke', async (req) => {
    const u = requireParent(req);
    const { id } = IdParam.parse(req.params);
    const s = db.prepare('SELECT s.id, s.user_id FROM session s JOIN user x ON x.id = s.user_id WHERE s.id = ? AND x.family_id = ? AND s.revoked_at IS NULL').get(id, u.familyId) as
      { id: number; user_id: number } | undefined;
    if (!s) throw notFound();
    if (s.id === u.sessionId) throw new AppError(409, 'admin.current_session');
    const t = targetUser(u, s.user_id);
    db.prepare('UPDATE session SET revoked_at = ? WHERE id = ?').run(isoNow(), s.id);
    audit(db, { familyId: u.familyId, actorId: u.id, action: 'session.revoke', entityType: 'user', entityId: t.id });
    return { ok: true };
  });

  // Contrôle de cohérence : intégrité de la base, liens entre tables, et soldes = somme du registre.
  app.get('/api/admin/check', async (req) => {
    const u = requireParent(req);
    const integrity = db.pragma('integrity_check', { simple: true }) as string;
    const foreignKeys = (db.pragma('foreign_key_check') as unknown[]).length;
    const rows = db.prepare(`SELECT c.id, c.first_name, b.xp_total, b.coins_balance, b.coins_earned_total,
        COALESCE((SELECT SUM(CASE direction WHEN 'credit' THEN amount ELSE -amount END) FROM ledger_entry l WHERE l.child_id = c.id AND l.currency = 'xp'), 0) AS xp_sum,
        COALESCE((SELECT SUM(CASE direction WHEN 'credit' THEN amount ELSE -amount END) FROM ledger_entry l WHERE l.child_id = c.id AND l.currency = 'coins'), 0) AS coins_sum
      FROM user c LEFT JOIN child_balance b ON b.child_id = c.id WHERE c.family_id = ? AND c.role = 'child' ORDER BY c.first_name`).all(u.familyId) as
      { id: number; first_name: string; xp_total: number | null; coins_balance: number | null; xp_sum: number; coins_sum: number }[];
    const balances = rows.map((r) => ({
      childId: r.id, name: r.first_name, xp: r.xp_total ?? 0, coins: r.coins_balance ?? 0, ledgerXp: r.xp_sum, ledgerCoins: r.coins_sum,
      ok: (r.xp_total ?? 0) === r.xp_sum && (r.coins_balance ?? 0) === r.coins_sum && r.coins_sum >= 0,
    }));
    const ok = integrity === 'ok' && foreignKeys === 0 && balances.every((b) => b.ok);
    audit(db, { familyId: u.familyId, actorId: u.id, action: 'admin.check', data: { ok } });
    return { ok, integrity, foreignKeys, balances, checkedAt: isoNow() };
  });
}
