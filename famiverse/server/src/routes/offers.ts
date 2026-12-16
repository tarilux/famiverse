import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AppContext } from '../app.js';
import { requireParent, requireUser, type SessionUser } from '../auth.js';
import { todayIn } from '../lib/age.js';
import { audit } from '../lib/audit.js';
import { isoNow } from '../lib/dates.js';
import { AppError, badRequest, notFound } from '../lib/errors.js';
import { notify } from '../lib/notify.js';
import { applyOffers, offerRemaining, type OfferRow } from '../lib/offers.js';
import { familyTimezone } from '../lib/profiles.js';
import { DateStr } from './pauses.js';
import { Text } from './rewards.js';

const IdParam = z.object({ id: z.coerce.number().int().positive() });
const j = (s: string | null) => (s ? JSON.parse(s) : null);

/**
 * Offres temporaires (V1.1, décisions de Papa du 9 déc. 2026) : pièces multipliées, prix réduit, quantité limitée.
 * Créées par un parent, entre deux dates, pour des enfants choisis. Une offre ne se modifie pas : on l'arrête et on en crée une autre.
 */
export async function offerRoutes(app: FastifyInstance, { db }: AppContext): Promise<void> {
  const today = (u: SessionUser) => todayIn(familyTimezone(db, u.familyId));
  const stateOf = (o: OfferRow, t: string) =>
    o.status === 'stopped' ? 'stopped' : o.date_to < t ? 'finished' : o.date_from > t ? 'upcoming' : 'active';

  const dto = (u: SessionUser, o: OfferRow) => {
    const t = today(u);
    const children = db.prepare('SELECT u.id, u.first_name AS name FROM offer_child c JOIN user u ON u.id = c.child_id WHERE c.offer_id = ? ORDER BY u.first_name').all(o.id) as { id: number; name: string }[];
    const tasks = o.task_scope === 'tasks'
      ? (db.prepare('SELECT t.id, t.title FROM offer_task x JOIN task t ON t.id = x.task_id WHERE x.offer_id = ? ORDER BY t.id').all(o.id) as { id: number; title: string }[])
        .map((x) => ({ id: x.id, title: JSON.parse(x.title) }))
      : [];
    const category = o.category_id ? db.prepare('SELECT id, name FROM category WHERE id = ?').get(o.category_id) as { id: number; name: string } : null;
    const reward = o.reward_id ? db.prepare('SELECT id, title, cost_coins, active FROM reward WHERE id = ?').get(o.reward_id) as
      { id: number; title: string; cost_coins: number; active: number } : null;
    return {
      id: o.id, kind: o.kind, title: JSON.parse(o.title), dateFrom: o.date_from, dateTo: o.date_to, state: stateOf(o, t),
      multiplier: o.multiplier_x10 ? o.multiplier_x10 / 10 : null, taskScope: o.task_scope,
      category: category ? { id: category.id, name: JSON.parse(category.name) } : null, tasks,
      reward: reward ? { id: reward.id, title: JSON.parse(reward.title), costCoins: reward.cost_coins, hidden: reward.active === 0 } : null,
      price: o.price, quantity: o.quantity, remaining: offerRemaining(db, o),
      children: u.role === 'parent' ? children : children.filter((c) => c.id === u.id),
      createdAt: o.created_at, stoppedAt: o.stopped_at,
    };
  };
  const getOffer = (u: SessionUser, id: number): OfferRow => {
    const o = db.prepare('SELECT * FROM offer WHERE id = ? AND family_id = ?').get(id, u.familyId) as OfferRow | undefined;
    if (!o) throw notFound();
    if (u.role === 'child' && !db.prepare('SELECT 1 FROM offer_child WHERE offer_id = ? AND child_id = ?').get(o.id, u.id)) throw notFound();
    return o;
  };

  /** Parent : offres en cours ou à venir, puis les 10 dernières terminées. Enfant : ses offres en cours ou à venir. */
  app.get('/api/offers', async (req) => {
    const u = requireUser(req);
    const t = today(u);
    const mine = u.role === 'child' ? 'AND EXISTS (SELECT 1 FROM offer_child c WHERE c.offer_id = o.id AND c.child_id = ?)' : '';
    const args = u.role === 'child' ? [u.familyId, t, u.id] : [u.familyId, t];
    const current = db.prepare(`SELECT * FROM offer o WHERE o.family_id = ? AND o.status = 'active' AND o.date_to >= ? ${mine} ORDER BY o.date_from, o.id`).all(...args) as OfferRow[];
    const done = u.role === 'parent'
      ? db.prepare(`SELECT * FROM offer o WHERE o.family_id = ? AND (o.status = 'stopped' OR o.date_to < ?) ORDER BY COALESCE(o.stopped_at, o.date_to) DESC, o.id DESC LIMIT 10`).all(u.familyId, t) as OfferRow[]
      : [];
    return { today: t, offers: current.map((o) => dto(u, o)), finished: done.map((o) => dto(u, o)) };
  });

  const Create = z.object({
    kind: z.enum(['coins', 'reward']),
    title: Text(120),
    dateFrom: DateStr, dateTo: DateStr,
    childIds: z.array(z.number().int().positive()).min(1).max(20),
    multiplier: z.union([z.literal(1.5), z.literal(2), z.literal(3)]).optional(),
    taskScope: z.enum(['all', 'category', 'tasks']).optional(),
    categoryId: z.number().int().positive().nullable().optional(),
    taskIds: z.array(z.number().int().positive()).max(200).optional(),
    rewardId: z.number().int().positive().optional(),
    price: z.number().int().min(1).max(100_000).nullable().optional(),
    quantity: z.number().int().min(1).max(1000).nullable().optional(),
  }).strict();

  app.post('/api/offers', async (req, reply) => {
    const u = requireParent(req);
    const b = Create.parse(req.body);
    const t = today(u);
    if (b.dateFrom < t) throw badRequest('offer.date_past');
    if (b.dateTo < b.dateFrom) throw badRequest('offer.dates');
    const kids = [...new Set(b.childIds)];
    for (const c of kids) {
      if (!db.prepare("SELECT 1 FROM user WHERE id = ? AND family_id = ? AND role = 'child' AND status = 'active'").get(c, u.familyId)) throw badRequest('offer.invalid_child');
    }
    let taskIds: number[] = [];
    const cols = { multiplier_x10: null as number | null, task_scope: null as string | null, category_id: null as number | null,
      reward_id: null as number | null, price: null as number | null, quantity: null as number | null };
    if (b.kind === 'coins') {
      if (!b.multiplier || !b.taskScope) throw badRequest('validation');
      cols.multiplier_x10 = Math.round(b.multiplier * 10);
      cols.task_scope = b.taskScope;
      if (b.taskScope === 'category') {
        if (!b.categoryId || !db.prepare("SELECT 1 FROM category WHERE id = ? AND scope = 'mission' AND (family_id IS NULL OR family_id = ?)").get(b.categoryId, u.familyId)) {
          throw badRequest('category.invalid');
        }
        cols.category_id = b.categoryId;
      }
      if (b.taskScope === 'tasks') {
        taskIds = [...new Set(b.taskIds ?? [])];
        if (!taskIds.length) throw badRequest('offer.no_task');
        for (const id of taskIds) {
          if (!db.prepare("SELECT 1 FROM task WHERE id = ? AND family_id = ? AND status <> 'archived'").get(id, u.familyId)) throw badRequest('offer.invalid_task');
        }
      }
    } else {
      if (!b.rewardId) throw badRequest('validation');
      const r = db.prepare('SELECT id, cost_coins, archived_at FROM reward WHERE id = ? AND family_id = ?').get(b.rewardId, u.familyId) as
        { id: number; cost_coins: number; archived_at: string | null } | undefined;
      if (!r || r.archived_at) throw badRequest('offer.invalid_reward');
      if (b.price == null && b.quantity == null) throw badRequest('offer.nothing');
      if (b.price != null && b.price >= r.cost_coins) throw badRequest('offer.price_not_lower');
      cols.reward_id = r.id; cols.price = b.price ?? null; cols.quantity = b.quantity ?? null;
    }
    const id = db.transaction(() => {
      const oid = Number(db.prepare(`INSERT INTO offer(family_id, kind, title, date_from, date_to, multiplier_x10, task_scope, category_id, reward_id, price, quantity, created_by)
          VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`).run(u.familyId, b.kind, JSON.stringify(b.title), b.dateFrom, b.dateTo, cols.multiplier_x10, cols.task_scope,
        cols.category_id, cols.reward_id, cols.price, cols.quantity, u.id).lastInsertRowid);
      for (const c of kids) db.prepare('INSERT INTO offer_child(offer_id, child_id) VALUES (?,?)').run(oid, c);
      for (const tid of taskIds) db.prepare('INSERT INTO offer_task(offer_id, task_id) VALUES (?,?)').run(oid, tid);
      if (b.kind === 'coins') applyOffers(db, u.familyId, b.dateFrom, b.dateTo);
      const o = db.prepare('SELECT * FROM offer WHERE id = ?').get(oid) as OfferRow;
      const rewardTitle = o.reward_id ? j((db.prepare('SELECT title FROM reward WHERE id = ?').get(o.reward_id) as { title: string }).title) : null;
      for (const c of kids) {
        notify(db, c, 'family_event', { event: 'offer_created', offerId: oid, kind: o.kind, title: b.title, from: o.date_from, to: o.date_to,
          multiplier: cols.multiplier_x10 ? cols.multiplier_x10 / 10 : null, reward: rewardTitle, price: o.price, quantity: o.quantity });
      }
      audit(db, { familyId: u.familyId, actorId: u.id, action: 'offer.create', entityType: 'offer', entityId: oid,
        data: { kind: o.kind, from: o.date_from, to: o.date_to, multiplier: cols.multiplier_x10, rewardId: o.reward_id, price: o.price, quantity: o.quantity, children: kids } });
      return oid;
    })();
    reply.code(201);
    return { offer: dto(u, getOffer(u, id)) };
  });

  /**
   * Arrêter une offre (avant ou pendant). Les missions déjà validées et les demandes déjà faites gardent leur valeur ;
   * les missions pas encore validées reviennent à leurs pièces normales.
   */
  app.post('/api/offers/:id/stop', async (req) => {
    const u = requireParent(req);
    const o = getOffer(u, IdParam.parse(req.params).id);
    if (o.status === 'stopped' || o.date_to < today(u)) throw new AppError(409, 'offer.closed');
    db.transaction(() => {
      db.prepare("UPDATE offer SET status = 'stopped', stopped_at = ?, stopped_by = ? WHERE id = ?").run(isoNow(), u.id, o.id);
      if (o.kind === 'coins') applyOffers(db, u.familyId, o.date_from, o.date_to);
      audit(db, { familyId: u.familyId, actorId: u.id, action: 'offer.stop', entityType: 'offer', entityId: o.id });
    })();
    return { offer: dto(u, getOffer(u, o.id)) };
  });
}
