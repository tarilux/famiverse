import crypto from 'node:crypto';
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { DB } from './db.js';
import { AppError, forbidden, unauthorized } from './lib/errors.js';
import { childAccess } from './lib/tabletAccess.js';

export const SESSION_COOKIE = 'fv_session';

export interface SessionUser {
  id: number;
  familyId: number;
  role: 'parent' | 'child';
  adminLevel: 'super_admin' | 'admin' | null;
  firstName: string;
  locale: 'fr' | 'ar';
  sessionId: number;
  /** Connexion faite depuis la tablette de la maison (écran relié), sinon null. */
  deviceId: number | null;
  /** Séjour d'un invité (enfant ou parent invité), sinon null. */
  guestStayId: number | null;
  /** Parent invité : l'enfant qu'il suit (le seul qu'il voit). Sinon null. */
  guestChildId: number | null;
}

declare module 'fastify' {
  interface FastifyRequest {
    user: SessionUser | null;
  }
}

const sha256 = (s: string) => crypto.createHash('sha256').update(s).digest('hex');
const nowIso = () => new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');

export function createSession(db: DB, userId: number, days: number, req: FastifyRequest, deviceId: number | null = null): string {
  const token = crypto.randomBytes(32).toString('base64url');
  const expires = new Date(Date.now() + days * 86400_000).toISOString().replace(/\.\d{3}Z$/, 'Z');
  db.prepare('INSERT INTO session(token_hash, user_id, expires_at, user_agent, ip, device_id) VALUES (?,?,?,?,?,?)')
    .run(sha256(token), userId, expires, String(req.headers['user-agent'] ?? '').slice(0, 200), req.ip, deviceId);
  return token;
}

export function revokeSession(db: DB, sessionId: number): void {
  db.prepare('UPDATE session SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL').run(nowIso(), sessionId);
}

export function revokeAllSessions(db: DB, userId: number): void {
  db.prepare('UPDATE session SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL').run(nowIso(), userId);
}

/** Lit le cookie de session et charge l'utilisateur (uniquement s'il est actif). */
export function loadSessionUser(db: DB, token: string | undefined): SessionUser | null {
  if (!token || token.length > 100) return null;
  const row = db.prepare(`
    SELECT s.id AS sessionId, s.last_seen_at, u.id, u.family_id AS familyId, u.role, u.admin_level AS adminLevel, u.first_name AS firstName, u.locale, s.device_id AS deviceId,
      u.guest_stay_id AS guestStayId, CASE WHEN u.role = 'parent' THEN g.child_id END AS guestChildId
    FROM session s JOIN user u ON u.id = s.user_id LEFT JOIN guest_stay g ON g.id = u.guest_stay_id
    WHERE s.token_hash = ? AND s.revoked_at IS NULL AND s.expires_at > ? AND u.status = 'active'
  `).get(sha256(token), nowIso()) as (SessionUser & { last_seen_at: string }) | undefined;
  if (!row) return null;
  // Enfant sur la tablette : l'heure de fin ferme la session, quelle que soit la page ouverte.
  if (row.role === 'child' && row.deviceId !== null && !childAccess(db, row.familyId, row.id).allowed) {
    revokeSession(db, row.sessionId);
    return null;
  }
  // Mise à jour de « vu pour la dernière fois » au plus une fois par minute.
  if (Date.now() - Date.parse(row.last_seen_at) > 60_000) {
    db.prepare('UPDATE session SET last_seen_at = ? WHERE id = ?').run(nowIso(), row.sessionId);
  }
  const { last_seen_at: _ignored, ...user } = row;
  return user;
}

export function requireUser(req: FastifyRequest): SessionUser {
  if (!req.user) throw unauthorized();
  return req.user;
}

export function requireParent(req: FastifyRequest): SessionUser {
  const u = requireUser(req);
  if (u.role !== 'parent' || u.guestChildId !== null) throw forbidden();
  return u;
}

/** Un parent, y compris un parent invité (qui ne verra que son enfant : voir getOcc). Pour valider ou refaire. */
export function requireValidator(req: FastifyRequest): SessionUser {
  const u = requireUser(req);
  if (u.role !== 'parent') throw forbidden();
  return u;
}

/**
 * Parent invité : seules ces adresses lui sont ouvertes (sa page, la validation de son enfant, ses notifications).
 * Tout le reste de FAMIVERSE (agenda, messages, documents, réglages…) lui est fermé.
 */
const GUEST_PARENT_ROUTES: [string, RegExp][] = [
  ['GET', /^\/api\/auth\/(me|profiles)$/], ['POST', /^\/api\/auth\/(login|logout)$/], ['GET', /^\/api\/setup\/status$/],
  ['GET', /^\/api\/tablet\/(session|access)$/],
  ['GET', /^\/api\/me$/], ['PATCH', /^\/api\/me$/], ['POST', /^\/api\/me\/pin$/],
  ['GET', /^\/api\/guest\/overview$/], ['GET', /^\/api\/users\/\d+\/photo$/],
  ['POST', /^\/api\/occurrences\/(validate|reject|\d+\/reject)$/], ['GET', /^\/api\/occurrences\/\d+\/history$/],
  ['GET', /^\/api\/notifications(\/phone|\/count)?$/], ['POST', /^\/api\/notifications\/(read|read-all)$/],
];
export function guestParentAllowed(method: string, url: string): boolean {
  const path = url.split('?')[0];
  return GUEST_PARENT_ROUTES.some(([m, re]) => (m === method || (m === 'GET' && method === 'HEAD')) && re.test(path));
}

/** Réservé au super administrateur (gestion des comptes parents). */
export function requireSuperAdmin(req: FastifyRequest): SessionUser {
  const u = requireParent(req);
  if (u.adminLevel !== 'super_admin') throw new AppError(403, 'auth.super_admin_only');
  return u;
}

/**
 * Vérifie qu'un utilisateur peut consulter les données d'un enfant :
 * un parent de la même famille, ou l'enfant lui-même. Jamais un autre enfant.
 */
export function assertCanAccessChild(db: DB, u: SessionUser, childId: number): void {
  const child = db.prepare("SELECT family_id FROM user WHERE id = ? AND role = 'child'").get(childId) as
    { family_id: number } | undefined;
  // Même réponse (404) que l'enfant existe ailleurs ou non : rien n'est révélé.
  if (!child || child.family_id !== u.familyId) throw new AppError(404, 'child.not_found');
  if (u.role === 'child' && u.id !== childId) throw new AppError(404, 'child.not_found');
}

/** Permission d'un enfant (accordée par défaut si le parent n'a rien réglé). */
export const CHILD_PERMISSIONS = ['pin.change', 'avatar.change', 'photo.upload', 'print.request'] as const;
export type ChildPermission = (typeof CHILD_PERMISSIONS)[number];

export function childPermissions(db: DB, childId: number): Record<ChildPermission, boolean> {
  const rows = db.prepare('SELECT permission, granted FROM user_permission WHERE user_id = ?').all(childId) as
    { permission: string; granted: number }[];
  const out = Object.fromEntries(CHILD_PERMISSIONS.map((p) => [p, true])) as Record<ChildPermission, boolean>;
  for (const r of rows) if ((CHILD_PERMISSIONS as readonly string[]).includes(r.permission)) {
    out[r.permission as ChildPermission] = r.granted === 1;
  }
  return out;
}

export function requireChildPermission(db: DB, u: SessionUser, perm: ChildPermission): void {
  if (u.role === 'parent') return;
  if (!childPermissions(db, u.id)[perm]) throw new AppError(403, 'permission.denied', { permission: perm });
}

export function setSessionCookie(reply: FastifyReply, token: string, days: number, secure: boolean): void {
  reply.setCookie(SESSION_COOKIE, token, {
    path: '/', httpOnly: true, sameSite: 'strict', secure, maxAge: days * 86400,
  });
}

export function clearSessionCookie(reply: FastifyReply): void {
  reply.clearCookie(SESSION_COOKIE, { path: '/' });
}

// ---------------------------------------------------------------------------
// Limitation des tentatives de code
// ---------------------------------------------------------------------------
export const MAX_FAILS_BEFORE_LOCK = 5;
const IP_WINDOW_MIN = 15;
const IP_MAX_FAILS = 20;

/** Durée du blocage après N échecs consécutifs : 1 min à 5 échecs, puis doublement, max 60 min. */
export function lockMinutes(fails: number): number {
  if (fails < MAX_FAILS_BEFORE_LOCK) return 0;
  return Math.min(60, 2 ** (fails - MAX_FAILS_BEFORE_LOCK));
}

export function ipBlocked(db: DB, ip: string): boolean {
  const since = new Date(Date.now() - IP_WINDOW_MIN * 60_000).toISOString().replace(/\.\d{3}Z$/, 'Z');
  const n = (db.prepare('SELECT count(*) AS n FROM login_attempt WHERE ip = ? AND success = 0 AND at > ?')
    .get(ip, since) as { n: number }).n;
  return n >= IP_MAX_FAILS;
}
