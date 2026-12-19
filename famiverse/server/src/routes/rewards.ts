import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AppContext } from '../app.js';
import type { DB } from '../db.js';
import { assertCanAccessChild, requireParent, requireUser, type SessionUser } from '../auth.js';
import { audit } from '../lib/audit.js';
import { afterLedgerChange, xpOf } from '../lib/badges.js';
import { isoNow } from '../lib/dates.js';
import { AppError, badRequest, forbidden, notFound } from '../lib/errors.js';
import { balance, record } from '../lib/ledger.js';
import { notify, notifyParents } from '../lib/notify.js';
import { rewardOfferFor } from '../lib/offers.js';
import { todayIn } from '../lib/age.js';
import { familyTimezone } from '../lib/profiles.js';

export const Text = (max: number) => z.object({ fr: z.string().trim().max(max).optional(), ar: z.string().trim().max(max).optional() }).strict()
  .refine((v) => Boolean(v.fr || v.ar), { message: 'text.empty' })
  .transform((v) => Object.fromEntries(Object.entries(v).filter(([, s]) => s)) as Record<string, string>);
const OptText = (max: number) => z.object({ fr: z.string().trim().max(max).optional(), ar: z.string().trim().max(max).optional() }).strict()
  .transform((v) => { const o = Object.fromEntries(Object.entries(v).filter(([, s]) => s)); return Object.keys(o).length ? o : null; });
const Cost = z.number().int().min(1).max(100_000);
const Note = z.object({ note: z.string().trim().max(300).nullable().default(null) }).strict();
const IdParam = z.object({ id: z.coerce.number().int().positive() });
const j = (s: string | null) => (s ? JSON.parse(s) : null);

interface RewardRow { id: number; family_id: number; category_id: number | null; title: string; description: string | null; cost_coins: number; active: number; archived_at: string | null; for_guests: number }
interface RequestRow { id: number; reward_id: number; child_id: number; title_snapshot: string; cost_snapshot: number; status: string;
  requested_at: string; decided_at: string | null; decision_note: string | null; first_name: string; decided_by_name: string | null }

/** Pièces déjà promises dans des demandes en attente. */
export const pendingCoins = (db: DB, childId: number) =>
  (db.prepare("SELECT COALESCE(SUM(cost_snapshot), 0) AS n FROM reward_request WHERE child_id = ? AND status = 'pending'").get(childId) as { n: number }).n;

/**
 * Récompenses individuelles : catalogue de la famille (modifiable par les parents), demandes des enfants,
 * acceptation ou refus. Les pièces ne sont débitées qu'à l'acceptation.
 */
export async function rewardRoutes(app: FastifyInstance, { db }: AppContext): Promise<void> {
  const today = (u: SessionUser) => todayIn(familyTimezone(db, u.familyId));
  // Offre en cours sur la récompense (pour l'enfant : seulement si elle le concerne). Prix et stock de l'offre.
  const rewardDto = (r: RewardRow, u?: SessionUser) => {
    const f = u && !r.archived_at ? rewardOfferFor(db, u.familyId, r.id, u.role === 'child' ? u.id : null, today(u)) : null;
    return {
      id: r.id, categoryId: r.category_id, title: j(r.title), description: j(r.description), costCoins: r.cost_coins,
      active: r.active === 1, archived: r.archived_at !== null, forGuests: r.for_guests === 1,
      offer: f ? { id: f.offer.id, title: j(f.offer.title), price: f.offer.price, quantity: f.offer.quantity, remaining: f.remaining, dateTo: f.offer.date_to } : null,
    };
  };
  const reqDto = (r: RequestRow) => ({
    id: r.id, rewardId: r.reward_id, childId: r.child_id, childName: r.first_name, title: j(r.title_snapshot), costCoins: r.cost_snapshot,
    status: r.status, requestedAt: r.requested_at, decidedAt: r.decided_at, decisionNote: r.decision_note, decidedBy: r.decided_by_name,
  });
  const REQ_SELECT = `SELECT q.*, c.first_name, d.first_name AS decided_by_name FROM reward_request q
    JOIN user c ON c.id = q.child_id LEFT JOIN user d ON d.id = q.decided_by`;

  const getReward = (u: SessionUser, id: number) => {
    const r = db.prepare('SELECT * FROM reward WHERE id = ? AND family_id = ?').get(id, u.familyId) as RewardRow | undefined;
    if (!r) throw notFound();
    return r;
  };
  const getRequest = (u: SessionUser, id: number) => {
    const r = db.prepare(`${REQ_SELECT} WHERE q.id = ? AND c.family_id = ?`).get(id, u.familyId) as RequestRow | undefined;
    if (!r || (u.role === 'child' && r.child_id !== u.id)) throw notFound();
    return r;
  };
  const checkCategory = (u: SessionUser, id: number | null) => {
    if (id === null) return;
    const c = db.prepare("SELECT 1 FROM category WHERE id = ? AND scope = 'reward' AND (family_id IS NULL OR family_id = ?)").get(id, u.familyId);
    if (!c) throw badRequest('category.invalid');
  };

  // ------------------------------------------------ Catalogue
  app.get('/api/rewards', async (req) => {
    const u = requireUser(req);
    const q = z.object({ includeArchived: z.enum(['0', '1']).default('0') }).parse(req.query);
    const parentAll = u.role === 'parent' && q.includeArchived === '1';
    // Une récompense masquée apparaît pour l'enfant pendant une offre qui le concerne (offre « exclusive »).
    const childOffer = `OR (archived_at IS NULL AND EXISTS (SELECT 1 FROM offer f JOIN offer_child fc ON fc.offer_id = f.id
        WHERE f.reward_id = reward.id AND f.kind = 'reward' AND f.status = 'active' AND f.date_from <= ? AND f.date_to >= ? AND fc.child_id = ?))`;
    const rows = (u.role === 'child'
      // Enfant invité : seulement la boutique des invités ; enfant de la famille : seulement celle de la famille.
      ? db.prepare(`SELECT * FROM reward WHERE family_id = ? AND for_guests = ? AND ((active = 1 AND archived_at IS NULL) ${childOffer}) ORDER BY cost_coins, id`)
        .all(u.familyId, u.guestStayId !== null ? 1 : 0, today(u), today(u), u.id)
      : db.prepare(`SELECT * FROM reward WHERE family_id = ? ${parentAll ? '' : 'AND archived_at IS NULL'} ORDER BY cost_coins, id`).all(u.familyId)) as RewardRow[];
    const out: Record<string, unknown> = { rewards: rows.map((r) => rewardDto(r, u)) };
    if (u.role === 'child') {
      const bal = balance(db, u.id).coins;
      out.wallet = { balance: bal, pending: pendingCoins(db, u.id), available: bal - pendingCoins(db, u.id) };
    }
    return out;
  });

  const RewardCreate = z.object({
    title: Text(120), description: OptText(500).nullable().default(null), categoryId: z.number().int().positive().nullable().default(null), costCoins: Cost,
    forGuests: z.boolean().default(false),
  }).strict();
  app.post('/api/rewards', async (req, reply) => {
    const u = requireParent(req);
    const b = RewardCreate.parse(req.body);
    checkCategory(u, b.categoryId);
    const r = db.prepare('INSERT INTO reward(family_id, category_id, title, description, cost_coins, created_by, for_guests) VALUES (?,?,?,?,?,?,?)')
      .run(u.familyId, b.categoryId, JSON.stringify(b.title), b.description ? JSON.stringify(b.description) : null, b.costCoins, u.id, b.forGuests ? 1 : 0);
    const id = Number(r.lastInsertRowid);
    audit(db, { familyId: u.familyId, actorId: u.id, action: 'reward.create', entityType: 'reward', entityId: id, data: { cost: b.costCoins } });
    reply.code(201);
    return { reward: rewardDto(getReward(u, id), u) };
  });

  // Modifier une récompense ne change pas les demandes déjà faites (titre et prix y sont figés).
  app.patch('/api/rewards/:id', async (req) => {
    const u = requireParent(req);
    const r = getReward(u, IdParam.parse(req.params).id);
    if (r.archived_at) throw badRequest('reward.archived');
    const b = z.object({
      title: Text(120).optional(), description: OptText(500).nullable().optional(), categoryId: z.number().int().positive().nullable().optional(),
      costCoins: Cost.optional(), active: z.boolean().optional(), forGuests: z.boolean().optional(),
    }).strict().parse(req.body);
    if (b.categoryId !== undefined) checkCategory(u, b.categoryId);
    const sets: string[] = [], vals: unknown[] = [];
    if (b.title) { sets.push('title = ?'); vals.push(JSON.stringify(b.title)); }
    if (b.description !== undefined) { sets.push('description = ?'); vals.push(b.description ? JSON.stringify(b.description) : null); }
    if (b.categoryId !== undefined) { sets.push('category_id = ?'); vals.push(b.categoryId); }
    if (b.costCoins !== undefined) { sets.push('cost_coins = ?'); vals.push(b.costCoins); }
    if (b.active !== undefined) { sets.push('active = ?'); vals.push(b.active ? 1 : 0); }
    if (b.forGuests !== undefined) { sets.push('for_guests = ?'); vals.push(b.forGuests ? 1 : 0); }
    if (sets.length) {
      db.prepare(`UPDATE reward SET ${sets.join(', ')}, updated_at = strftime('%Y-%m-%dT%H:%M:%SZ','now') WHERE id = ?`).run(...vals, r.id);
      audit(db, { familyId: u.familyId, actorId: u.id, action: 'reward.update', entityType: 'reward', entityId: r.id, data: { fields: Object.keys(b) } });
    }
    return { reward: rewardDto(getReward(u, r.id), u) };
  });

  // Archiver : la récompense disparaît de la boutique ; l'historique des demandes reste.
  app.post('/api/rewards/:id/archive', async (req) => {
    const u = requireParent(req);
    const r = getReward(u, IdParam.parse(req.params).id);
    if (db.prepare("SELECT 1 FROM reward_request WHERE reward_id = ? AND status = 'pending'").get(r.id)) throw new AppError(409, 'reward.has_pending');
    db.prepare("UPDATE reward SET archived_at = strftime('%Y-%m-%dT%H:%M:%SZ','now'), active = 0 WHERE id = ? AND archived_at IS NULL").run(r.id);
    audit(db, { familyId: u.familyId, actorId: u.id, action: 'reward.archive', entityType: 'reward', entityId: r.id });
    return { reward: rewardDto(getReward(u, r.id), u) };
  });

  // ------------------------------------------------ Demandes
  app.get('/api/reward-requests', async (req) => {
    const u = requireUser(req);
    const q = z.object({
      status: z.enum(['pending', 'accepted', 'refused', 'cancelled']).optional(),
      childId: z.coerce.number().int().positive().optional(),
      limit: z.coerce.number().int().min(1).max(200).default(100),
    }).parse(req.query);
    const childId = u.role === 'child' ? u.id : q.childId;
    if (childId) assertCanAccessChild(db, u, childId);
    const where = ['c.family_id = ?'], vals: unknown[] = [u.familyId];
    if (childId) { where.push('q.child_id = ?'); vals.push(childId); }
    if (q.status) { where.push('q.status = ?'); vals.push(q.status); }
    const rows = db.prepare(`${REQ_SELECT} WHERE ${where.join(' AND ')} ORDER BY q.status = 'pending' DESC, q.id DESC LIMIT ?`).all(...vals, q.limit) as RequestRow[];
    return { requests: rows.map(reqDto) };
  });

  app.post('/api/reward-requests', async (req, reply) => {
    const u = requireUser(req);
    if (u.role !== 'child') throw forbidden();
    const { rewardId } = z.object({ rewardId: z.number().int().positive() }).strict().parse(req.body);
    const r = getReward(u, rewardId);
    if (r.archived_at || r.for_guests !== (u.guestStayId !== null ? 1 : 0)) throw badRequest('reward.unavailable');
    // Offre en cours : prix réduit et/ou stock limité. Une récompense masquée n'est disponible que par une offre.
    const f = rewardOfferFor(db, u.familyId, r.id, u.id, today(u));
    if (!r.active && !f) throw badRequest('reward.unavailable');
    if (f && f.remaining === 0) throw new AppError(409, 'offer.sold_out');
    const cost = f?.offer.price ?? r.cost_coins;
    if (db.prepare("SELECT 1 FROM reward_request WHERE reward_id = ? AND child_id = ? AND status = 'pending'").get(r.id, u.id)) {
      throw new AppError(409, 'reward.already_pending');
    }
    // Les pièces déjà promises dans d'autres demandes en attente ne sont plus disponibles.
    const available = balance(db, u.id).coins - pendingCoins(db, u.id);
    if (cost > available) throw new AppError(409, 'balance.insufficient', { available, cost });
    const id = db.transaction(() => {
      const ins = db.prepare('INSERT INTO reward_request(reward_id, child_id, title_snapshot, cost_snapshot, offer_id) VALUES (?,?,?,?,?)')
        .run(r.id, u.id, r.title, cost, f?.offer.id ?? null);
      const reqId = Number(ins.lastInsertRowid);
      notifyParents(db, u.familyId, 'reward_requested', { requestId: reqId, childId: u.id, childName: u.firstName, title: j(r.title), cost });
      audit(db, { familyId: u.familyId, actorId: u.id, action: 'reward.request', entityType: 'reward_request', entityId: reqId, data: { rewardId: r.id, cost, ...(f ? { offerId: f.offer.id } : {}) } });
      return reqId;
    })();
    reply.code(201);
    return { request: reqDto(getRequest(u, id)) };
  });

  // L'enfant peut retirer sa demande tant qu'elle est en attente.
  app.post('/api/reward-requests/:id/cancel', async (req) => {
    const u = requireUser(req);
    if (u.role !== 'child') throw forbidden();
    const r = getRequest(u, IdParam.parse(req.params).id);
    if (r.status !== 'pending') throw new AppError(409, 'reward_request.not_pending');
    db.transaction(() => {
      db.prepare("UPDATE reward_request SET status = 'cancelled', decided_at = ? WHERE id = ?").run(isoNow(), r.id);
      audit(db, { familyId: u.familyId, actorId: u.id, action: 'reward.cancel', entityType: 'reward_request', entityId: r.id });
    })();
    return { request: reqDto(getRequest(u, r.id)) };
  });

  // Acceptation : le débit a lieu ici, au prix figé au moment de la demande.
  app.post('/api/reward-requests/:id/accept', async (req) => {
    const u = requireParent(req);
    const r = getRequest(u, IdParam.parse(req.params).id);
    const { note } = Note.parse(req.body ?? {});
    if (r.status !== 'pending') throw new AppError(409, 'reward_request.not_pending');
    const bal = balance(db, r.child_id).coins;
    if (r.cost_snapshot > bal) throw new AppError(409, 'balance.insufficient', { balance: bal, cost: r.cost_snapshot });
    db.transaction(() => {
      const xpBefore = xpOf(db, r.child_id);
      const entry = record(db, { childId: r.child_id, currency: 'coins', direction: 'debit', amount: r.cost_snapshot, sourceType: 'reward_request', sourceId: r.id, actorId: u.id });
      db.prepare("UPDATE reward_request SET status = 'accepted', decided_at = ?, decided_by = ?, decision_note = ?, ledger_entry_id = ? WHERE id = ?")
        .run(isoNow(), u.id, note, entry, r.id);
      notify(db, r.child_id, 'reward_accepted', { requestId: r.id, title: j(r.title_snapshot), cost: r.cost_snapshot, note });
      audit(db, { familyId: u.familyId, actorId: u.id, action: 'reward.accept', entityType: 'reward_request', entityId: r.id, data: { cost: r.cost_snapshot, entry } });
      afterLedgerChange(db, r.child_id, xpBefore);
    })();
    return { request: reqDto(getRequest(u, r.id)), balance: balance(db, r.child_id) };
  });

  app.post('/api/reward-requests/:id/refuse', async (req) => {
    const u = requireParent(req);
    const r = getRequest(u, IdParam.parse(req.params).id);
    const { note } = Note.parse(req.body ?? {});
    if (r.status !== 'pending') throw new AppError(409, 'reward_request.not_pending');
    db.transaction(() => {
      db.prepare("UPDATE reward_request SET status = 'refused', decided_at = ?, decided_by = ?, decision_note = ? WHERE id = ?")
        .run(isoNow(), u.id, note, r.id);
      notify(db, r.child_id, 'reward_refused', { requestId: r.id, title: j(r.title_snapshot), note });
      audit(db, { familyId: u.familyId, actorId: u.id, action: 'reward.refuse', entityType: 'reward_request', entityId: r.id });
    })();
    return { request: reqDto(getRequest(u, r.id)) };
  });
}
