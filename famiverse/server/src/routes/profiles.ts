import fs from 'node:fs';
import { applyOptional } from '../lib/birthdays.js';
import path from 'node:path';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { AppContext } from '../app.js';
import {
  assertCanAccessChild, CHILD_PERMISSIONS, requireChildPermission, requireParent, requireUser,
  revokeAllSessions, type SessionUser,
} from '../auth.js';
import { audit } from '../lib/audit.js';
import { AppError, badRequest, notFound } from '../lib/errors.js';
import { MIME_BY_EXT, receivePhoto, removePhoto } from '../lib/photos.js';
import { hashPin, isWeakPin, PIN_REGEX, verifyPin } from '../lib/pin.js';
import { getUser, profileDto, type UserRow } from '../lib/profiles.js';

export const AVATAR_KEYS = [
  'wizard', 'fairy', 'unicorn', 'dragon', 'owl', 'fox', 'cat', 'lion', 'panda', 'rocket',
  'astronaut', 'robot', 'star', 'crown', 'butterfly', 'dolphin',
] as const;

const DateStr = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((s) => !Number.isNaN(Date.parse(s)), 'date');
const Crop = z.object({ x: z.number().min(0).max(100), y: z.number().min(0).max(100), zoom: z.number().min(1).max(4) });
const DisplayPrefs = z.object({
  theme: z.enum(['auto', 'light', 'dark']).optional(),
  reducedMotion: z.boolean().optional(),
  textSize: z.enum(['normal', 'large']).optional(),
}).strict();
const AgeBand = z.enum(['little_explorer', 'young_adventurer', 'confirmed_explorer', 'great_strategist', 'young_adult']);

const MePatch = z.object({
  locale: z.enum(['fr', 'ar']).optional(),
  avatarKey: z.enum(AVATAR_KEYS).nullable().optional(),
  photoCrop: Crop.nullable().optional(),
  displayPrefs: DisplayPrefs.optional(),
}).strict();

const PinChange = z.object({ currentPin: z.string().max(12), newPin: z.string().regex(PIN_REGEX) });

const ChildCreate = z.object({
  firstName: z.string().trim().min(1).max(40),
  firstNameAr: z.string().trim().max(40).transform((v) => v || null).nullable().default(null),
  birthDate: DateStr,
  pin: z.string().regex(PIN_REGEX),
  locale: z.enum(['fr', 'ar']).default('fr'),
  avatarKey: z.enum(AVATAR_KEYS).nullable().default(null),
  ageBandOverride: AgeBand.nullable().default(null),
}).strict();

const NameAr = z.string().trim().max(40).transform((v) => v || null).nullable();

const ChildPatch = z.object({
  firstName: z.string().trim().min(1).max(40).optional(),
  firstNameAr: NameAr.optional(),
  birthDate: DateStr.optional(),
  locale: z.enum(['fr', 'ar']).optional(),
  avatarKey: z.enum(AVATAR_KEYS).nullable().optional(),
  photoCrop: Crop.nullable().optional(),
  ageBandOverride: AgeBand.nullable().optional(),
  displayPrefs: DisplayPrefs.optional(),
}).strict();

const StatusBody = z.object({ status: z.enum(['active', 'disabled', 'archived']) });
const PermsBody = z.object({ permissions: z.partialRecord(z.enum(CHILD_PERMISSIONS), z.boolean()) });
const IdParam = z.object({ id: z.coerce.number().int().positive() });

const nowIso = () => new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');

export async function profileRoutes(app: FastifyInstance, ctx: AppContext) {
  const { db, config } = ctx;

  /** Applique les champs modifiables d'un profil. */
  function applyPatch(u: SessionUser, target: UserRow, p: z.infer<typeof ChildPatch>) {
    const sets: string[] = [];
    const vals: unknown[] = [];
    const set = (col: string, v: unknown) => { sets.push(`${col} = ?`); vals.push(v); };
    if (p.firstName !== undefined) set('first_name', p.firstName);
    if (p.firstNameAr !== undefined) set('first_name_ar', p.firstNameAr);
    if (p.birthDate !== undefined) set('birth_date', p.birthDate);
    if (p.locale !== undefined) set('locale', p.locale);
    if (p.avatarKey !== undefined) set('avatar_key', p.avatarKey);
    if (p.photoCrop !== undefined) set('photo_crop', p.photoCrop ? JSON.stringify(p.photoCrop) : null);
    if (p.ageBandOverride !== undefined) set('age_band_override', p.ageBandOverride);
    if (p.displayPrefs !== undefined) {
      set('display_prefs', JSON.stringify({ ...JSON.parse(target.display_prefs), ...p.displayPrefs }));
    }
    if (!sets.length) return;
    set('updated_at', nowIso());
    db.prepare(`UPDATE user SET ${sets.join(', ')} WHERE id = ?`).run(...vals, target.id);
    // Date de naissance changée : le jour d'anniversaire (missions facultatives) suit.
    if (p.birthDate !== undefined) applyOptional(db, target.family_id);
    audit(db, {
      familyId: target.family_id, actorId: u.id, action: 'profile.update', entityType: 'user', entityId: target.id,
      data: { fields: Object.keys(p) },
    });
  }

  function childOf(req: FastifyRequest, u: SessionUser): UserRow {
    const { id } = IdParam.parse(req.params);
    assertCanAccessChild(db, u, id);
    return getUser(db, id)!;
  }

  // ------------------------------------------------------------------ Mon profil
  app.patch('/api/me', async (req) => {
    const u = requireUser(req);
    const body = MePatch.parse(req.body);
    if (body.avatarKey !== undefined) requireChildPermission(db, u, 'avatar.change');
    if (body.photoCrop !== undefined) requireChildPermission(db, u, 'photo.upload');
    applyPatch(u, getUser(db, u.id)!, body);
    // Choisir un avatar simple, c'est vouloir le voir : le personnage reste gardé, mais ne s'affiche plus.
    if (body.avatarKey) db.prepare('UPDATE user SET show_character = 0 WHERE id = ?').run(u.id);
    return { user: profileDto(db, getUser(db, u.id)!) };
  });

  app.post('/api/me/pin', async (req) => {
    const u = requireUser(req);
    requireChildPermission(db, u, 'pin.change');
    const body = PinChange.parse(req.body);
    const row = db.prepare('SELECT pin_hash FROM user WHERE id = ?').get(u.id) as { pin_hash: string };
    if (!(await verifyPin(body.currentPin, row.pin_hash))) throw new AppError(400, 'pin.current_invalid');
    if (u.role === 'parent' && isWeakPin(body.newPin)) throw badRequest('pin.too_weak');
    const h = await hashPin(body.newPin);
    db.transaction(() => {
      db.prepare('UPDATE user SET pin_hash = ?, pin_changed_at = ?, updated_at = ? WHERE id = ?').run(h, nowIso(), nowIso(), u.id);
      // Les autres appareils connectés à ce profil sont déconnectés ; la session actuelle reste.
      db.prepare('UPDATE session SET revoked_at = ? WHERE user_id = ? AND id <> ? AND revoked_at IS NULL').run(nowIso(), u.id, u.sessionId);
      audit(db, { familyId: u.familyId, actorId: u.id, action: 'pin.change', entityType: 'user', entityId: u.id });
    })();
    return { ok: true };
  });

  app.post('/api/me/photo', async (req) => {
    const u = requireUser(req);
    requireChildPermission(db, u, 'photo.upload');
    return savePhoto(u, getUser(db, u.id)!, req);
  });

  app.delete('/api/me/photo', async (req) => {
    const u = requireUser(req);
    requireChildPermission(db, u, 'photo.upload');
    return deletePhoto(u, getUser(db, u.id)!);
  });

  async function savePhoto(u: SessionUser, target: UserRow, req: FastifyRequest) {
    const rel = await receivePhoto(req, config.dataDir, target.id);
    db.prepare('UPDATE user SET photo_path = ?, photo_crop = ?, show_character = 0, updated_at = ? WHERE id = ?')
      .run(rel, JSON.stringify({ x: 50, y: 50, zoom: 1 }), nowIso(), target.id);
    removePhoto(config.dataDir, target.photo_path);
    audit(db, { familyId: target.family_id, actorId: u.id, action: 'photo.replace', entityType: 'user', entityId: target.id });
    return { user: profileDto(db, getUser(db, target.id)!) };
  }

  function deletePhoto(u: SessionUser, target: UserRow) {
    db.prepare('UPDATE user SET photo_path = NULL, photo_crop = NULL, updated_at = ? WHERE id = ?').run(nowIso(), target.id);
    removePhoto(config.dataDir, target.photo_path);
    audit(db, { familyId: target.family_id, actorId: u.id, action: 'photo.remove', entityType: 'user', entityId: target.id });
    return { user: profileDto(db, getUser(db, target.id)!) };
  }

  // ------------------------------------------------------------------ Photos
  app.get('/api/users/:id/photo', async (req, reply) => {
    const { id } = IdParam.parse(req.params);
    const target = getUser(db, id);
    if (!target?.photo_path) throw notFound();
    // Les photos des profils actifs sont visibles sur l'écran de connexion ; les autres, par un parent seulement.
    if (target.status !== 'active') {
      const u = requireParent(req);
      if (u.familyId !== target.family_id) throw notFound();
    }
    const abs = path.join(config.dataDir, 'uploads', target.photo_path);
    if (!fs.existsSync(abs)) throw notFound();
    const ext = path.extname(abs).slice(1);
    reply.header('Content-Type', MIME_BY_EXT[ext] ?? 'application/octet-stream');
    reply.header('Cache-Control', 'private, max-age=31536000, immutable');
    return reply.send(fs.createReadStream(abs));
  });

  // ------------------------------------------------------------------ Famille (parent)
  app.patch('/api/family', async (req) => {
    const u = requireParent(req);
    const body = z.object({
      name: z.string().trim().min(1).max(60).optional(),
      defaultLocale: z.enum(['fr', 'ar']).optional(),
    }).strict().parse(req.body);
    if (body.name !== undefined) db.prepare('UPDATE family SET name = ? WHERE id = ?').run(body.name, u.familyId);
    if (body.defaultLocale !== undefined) db.prepare('UPDATE family SET default_locale = ? WHERE id = ?').run(body.defaultLocale, u.familyId);
    audit(db, { familyId: u.familyId, actorId: u.id, action: 'family.update', data: { fields: Object.keys(body) } });
    return { ok: true };
  });

  // ------------------------------------------------------------------ Enfants
  app.get('/api/children', async (req) => {
    const u = requireParent(req);
    const { includeArchived } = z.object({ includeArchived: z.enum(['0', '1']).default('0') }).parse(req.query);
    const rows = db.prepare(
      `SELECT * FROM user WHERE family_id = ? AND role = 'child' ${includeArchived === '1' ? '' : "AND status <> 'archived'"} ORDER BY birth_date`,
    ).all(u.familyId) as UserRow[];
    return { children: rows.map((r) => profileDto(db, r)) };
  });

  app.post('/api/children', async (req, reply) => {
    const u = requireParent(req);
    const body = ChildCreate.parse(req.body);
    const h = await hashPin(body.pin);
    const id = db.transaction(() => {
      const r = db.prepare(`INSERT INTO user(family_id, role, first_name, first_name_ar, birth_date, locale, avatar_key, age_band_override, pin_hash, pin_changed_at)
        VALUES (?, 'child', ?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(u.familyId, body.firstName, body.firstNameAr, body.birthDate, body.locale, body.avatarKey, body.ageBandOverride, h, nowIso());
      const childId = Number(r.lastInsertRowid);
      audit(db, { familyId: u.familyId, actorId: u.id, action: 'child.create', entityType: 'user', entityId: childId });
      return childId;
    })();
    reply.code(201);
    return { child: profileDto(db, getUser(db, id)!) };
  });

  app.get('/api/children/:id', async (req) => {
    const u = requireUser(req);
    return { child: profileDto(db, childOf(req, u)) };
  });

  app.patch('/api/children/:id', async (req) => {
    const u = requireParent(req);
    const target = childOf(req, u);
    applyPatch(u, target, ChildPatch.parse(req.body));
    return { child: profileDto(db, getUser(db, target.id)!) };
  });

  app.post('/api/children/:id/reset-pin', async (req) => {
    const u = requireParent(req);
    const target = childOf(req, u);
    const { pin } = z.object({ pin: z.string().regex(PIN_REGEX) }).parse(req.body);
    const h = await hashPin(pin);
    db.transaction(() => {
      db.prepare('UPDATE user SET pin_hash = ?, pin_changed_at = ?, pin_failed_count = 0, pin_locked_until = NULL, updated_at = ? WHERE id = ?')
        .run(h, nowIso(), nowIso(), target.id);
      revokeAllSessions(db, target.id);
      audit(db, { familyId: u.familyId, actorId: u.id, action: 'pin.reset', entityType: 'user', entityId: target.id });
    })();
    return { ok: true };
  });

  app.post('/api/children/:id/status', async (req) => {
    const u = requireParent(req);
    const target = childOf(req, u);
    const { status } = StatusBody.parse(req.body);
    if (status === target.status) return { child: profileDto(db, target) };
    db.transaction(() => {
      db.prepare('UPDATE user SET status = ?, archived_at = ?, updated_at = ? WHERE id = ?')
        .run(status, status === 'archived' ? nowIso() : null, nowIso(), target.id);
      if (status !== 'active') revokeAllSessions(db, target.id);
      audit(db, { familyId: u.familyId, actorId: u.id, action: `child.${status}`, entityType: 'user', entityId: target.id, data: { from: target.status } });
    })();
    return { child: profileDto(db, getUser(db, target.id)!) };
  });

  app.put('/api/children/:id/permissions', async (req) => {
    const u = requireParent(req);
    const target = childOf(req, u);
    const { permissions } = PermsBody.parse(req.body);
    db.transaction(() => {
      const up = db.prepare(`INSERT INTO user_permission(user_id, permission, granted, updated_by) VALUES (?,?,?,?)
        ON CONFLICT(user_id, permission) DO UPDATE SET granted = excluded.granted, updated_by = excluded.updated_by, updated_at = strftime('%Y-%m-%dT%H:%M:%SZ','now')`);
      for (const [k, v] of Object.entries(permissions)) up.run(target.id, k, v ? 1 : 0, u.id);
      audit(db, { familyId: u.familyId, actorId: u.id, action: 'child.permissions', entityType: 'user', entityId: target.id, data: permissions });
    })();
    return { child: profileDto(db, getUser(db, target.id)!) };
  });

  app.post('/api/children/:id/photo', async (req) => {
    const u = requireParent(req);
    return savePhoto(u, childOf(req, u), req);
  });

  app.delete('/api/children/:id/photo', async (req) => {
    const u = requireParent(req);
    return deletePhoto(u, childOf(req, u));
  });
}
