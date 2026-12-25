import fs from 'node:fs';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AppContext } from '../app.js';
import { requireChildPermission, requireParent, requireUser, type SessionUser } from '../auth.js';
import { todayIn } from '../lib/age.js';
import { audit } from '../lib/audit.js';
import { characterFiles, fetesUntil, syncItems, warmCharacters } from '../lib/character/index.js';
import { engine } from '../lib/character/engine.js';
import { addDays, isoNow } from '../lib/dates.js';
import { AppError, badRequest, forbidden, notFound } from '../lib/errors.js';
import { balance, record } from '../lib/ledger.js';
import { familyTimezone, getUser, levelFor, profileDto, type UserRow } from '../lib/profiles.js';
import { pendingCoins } from './rewards.js';

const SAVED_MAX = 8;

/** Personnages (décisions de Papa du 25 déc. 2026) : enfants et parents de la maison, jamais les invités. */
export async function characterRoutes(app: FastifyInstance, { db, config }: AppContext): Promise<void> {
  // Images manquantes (restauration, nouveau dessin) : refaites sans bloquer le démarrage.
  setImmediate(() => { warmCharacters(db, config.dataDir).catch((e) => { if (db.open) app.log.error(e, 'personnages'); }); });

  const mine = (u: SessionUser): UserRow => {
    const row = getUser(db, u.id)!;
    if (row.guest_stay_id) throw forbidden();
    return row;
  };
  const allItems = () => new Set(Object.keys(engine.locks));
  const itemsOf = (u: SessionUser) => (u.role === 'parent' ? allItems() : syncItems(db, u.id));
  const state = (u: SessionUser) => {
    const row = mine(u), kid = u.role === 'child', b = kid ? balance(db, u.id) : null;
    return {
      character: row.character ? engine.clean(JSON.parse(row.character)) : null,
      show: row.show_character === 1,
      hasPhoto: !!row.photo_path,
      saved: (JSON.parse(row.characters_saved) as unknown[]).map((c) => engine.clean(c)),
      owned: [...itemsOf(u)],
      level: b ? levelFor(db, b.xp).number : null,
      coins: b ? b.coins - pendingCoins(db, u.id) : null, // pièces promises à une récompense exclues
      fetesUntil: fetesUntil(db, u.familyId),
    };
  };

  app.get('/api/me/character', async (req) => state(requireUser(req)));

  /** Valider son personnage : il est gardé et s'affiche partout. */
  app.put('/api/me/character', async (req) => {
    const u = requireUser(req);
    requireChildPermission(db, u, 'avatar.change');
    const row = mine(u);
    const { character } = z.object({ character: z.record(z.string().max(30), z.union([z.string().max(40), z.number()])) }).strict().parse(req.body);
    const c = engine.clean(character), json = JSON.stringify(c);
    const owned = itemsOf(u), locked = engine.lockedIn(c).filter((k) => !owned.has(k));
    if (locked.length) throw new AppError(403, 'character.locked', { items: locked });
    await characterFiles(config.dataDir, json); // l'image existe avant d'être annoncée
    const saved = [c, ...(JSON.parse(row.characters_saved) as unknown[]).filter((x) => JSON.stringify(engine.clean(x)) !== json)].slice(0, SAVED_MAX);
    db.transaction(() => {
      db.prepare('UPDATE user SET character = ?, show_character = 1, characters_saved = ?, updated_at = ? WHERE id = ?').run(json, JSON.stringify(saved), isoNow(), u.id);
      audit(db, { familyId: u.familyId, actorId: u.id, action: 'profile.character', entityType: 'user', entityId: u.id });
    })();
    return { user: profileDto(db, getUser(db, u.id)!), state: state(u) };
  });

  /** Afficher son personnage, ou revenir à sa photo ou à son avatar. */
  app.post('/api/me/character/show', async (req) => {
    const u = requireUser(req);
    requireChildPermission(db, u, 'avatar.change');
    const { show } = z.object({ show: z.boolean() }).strict().parse(req.body);
    if (show && !mine(u).character) throw badRequest('character.none');
    db.prepare('UPDATE user SET show_character = ?, updated_at = ? WHERE id = ?').run(show ? 1 : 0, isoNow(), u.id);
    return { user: profileDto(db, getUser(db, u.id)!) };
  });

  app.delete('/api/me/character/saved/:index', async (req) => {
    const u = requireUser(req);
    requireChildPermission(db, u, 'avatar.change');
    const { index } = z.object({ index: z.coerce.number().int().min(0).max(SAVED_MAX) }).parse(req.params);
    const list = JSON.parse(mine(u).characters_saved) as unknown[];
    list.splice(index, 1);
    db.prepare('UPDATE user SET characters_saved = ? WHERE id = ?').run(JSON.stringify(list), u.id);
    return state(u);
  });

  /** L'enfant achète un accessoire avec ses pièces : une seule fois, il le garde. */
  app.post('/api/me/character/buy', async (req) => {
    const u = requireUser(req);
    if (u.role !== 'child') throw forbidden();
    requireChildPermission(db, u, 'avatar.change');
    mine(u);
    const { item } = z.object({ item: z.string().max(60) }).strict().parse(req.body);
    const lock = Object.hasOwn(engine.locks, item) ? engine.locks[item] : undefined;
    if (lock?.by !== 'coins') throw badRequest('character.not_for_sale');
    db.transaction(() => {
      if (db.prepare('SELECT 1 FROM character_item WHERE child_id = ? AND item = ?').get(u.id, item)) throw new AppError(409, 'character.already_owned');
      const available = balance(db, u.id).coins - pendingCoins(db, u.id);
      if (lock.n > available) throw new AppError(409, 'balance.insufficient', { available });
      const entry = record(db, { childId: u.id, currency: 'coins', direction: 'debit', amount: lock.n, sourceType: 'reward_request', reason: 'character', actorId: u.id });
      db.prepare("INSERT INTO character_item(child_id, item, source, ledger_entry_id) VALUES (?,?,'coins',?)").run(u.id, item, entry);
      audit(db, { familyId: u.familyId, actorId: u.id, action: 'reward.character_buy', entityType: 'user', entityId: u.id, data: { cost: lock.n, item } });
    })();
    return { user: profileDto(db, getUser(db, u.id)!), state: state(u) };
  });

  /** Parent : ouvrir la collection « Fêtes » jusqu'à une date (dates variables d'une année à l'autre), ou la fermer. */
  app.put('/api/family/character-fetes', async (req) => {
    const u = requireParent(req);
    mine(u);
    const { until } = z.object({ until: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((s) => !Number.isNaN(Date.parse(s))).nullable() }).strict().parse(req.body);
    const today = todayIn(familyTimezone(db, u.familyId));
    if (until && (until < today || until > addDays(today, 366))) throw badRequest('character.fetes_date');
    db.transaction(() => {
      db.prepare(`INSERT INTO setting(family_id, key, value, updated_at) VALUES (?, 'character_fetes', ?, ?)
          ON CONFLICT(family_id, key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`).run(u.familyId, JSON.stringify({ until }), isoNow());
      audit(db, { familyId: u.familyId, actorId: u.id, action: until ? 'family.fetes_open' : 'family.fetes_close', data: { until } });
    })();
    return state(u);
  });

  /** Portrait affiché partout (mêmes règles que les photos). */
  app.get('/api/users/:id/character', async (req, reply) => {
    const { id } = z.object({ id: z.coerce.number().int().positive() }).parse(req.params);
    const target = getUser(db, id);
    if (!target?.character) throw notFound();
    if (target.status !== 'active' && requireParent(req).familyId !== target.family_id) throw notFound();
    const file = await characterFiles(config.dataDir, target.character);
    reply.header('Content-Type', 'image/webp');
    reply.header('Cache-Control', 'private, max-age=31536000, immutable');
    return reply.send(fs.createReadStream(file));
  });
}
