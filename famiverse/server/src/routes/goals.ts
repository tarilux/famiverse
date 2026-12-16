import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AppContext } from '../app.js';
import { requireParent, requireUser, type SessionUser } from '../auth.js';
import { todayIn } from '../lib/age.js';
import { audit } from '../lib/audit.js';
import { isoNow } from '../lib/dates.js';
import { AppError, badRequest, forbidden, notFound } from '../lib/errors.js';
import { closeAndRefund, collected, expireGoals, goalChildren, markReached, notifyGoal, type GoalRow } from '../lib/goals.js';
import { balance, record } from '../lib/ledger.js';
import { familyTimezone } from '../lib/profiles.js';
import { DateStr } from './pauses.js';
import { pendingCoins, Text } from './rewards.js';

const IdParam = z.object({ id: z.coerce.number().int().positive() });
const Coins = z.number().int().min(1).max(100_000);

/**
 * Récompenses collectives : cagnotte commune (décisions de Papa du 8 déc. 2026).
 * Versements libres des enfants, définitifs ; pièces rendues seulement si l'objectif est annulé ou si sa date limite passe.
 * Un enfant voit le total et sa propre part, jamais le détail des autres ; les parents voient tout.
 */
export async function goalRoutes(app: FastifyInstance, { db }: AppContext): Promise<void> {
  const today = (u: SessionUser) => todayIn(familyTimezone(db, u.familyId));
  const getGoal = (u: SessionUser, id: number): GoalRow => {
    expireGoals(db);
    const g = db.prepare('SELECT * FROM reward_goal WHERE id = ? AND family_id = ?').get(id, u.familyId) as GoalRow | undefined;
    if (!g) throw notFound();
    if (u.role === 'child' && !goalChildren(db, g.id).some((c) => c.id === u.id)) throw notFound();
    return g;
  };
  const dto = (u: SessionUser, g: GoalRow) => ({
    id: g.id, title: JSON.parse(g.title), targetCoins: g.target_coins, collected: collected(db, g.id), deadline: g.deadline, status: g.status,
    createdAt: g.created_at, closedAt: g.closed_at,
    children: goalChildren(db, g.id).map((c) => ({ id: c.id, name: c.name, ...(u.role === 'parent' ? { coins: collected(db, g.id, c.id) } : {}) })),
    ...(u.role === 'child' ? { mine: collected(db, g.id, u.id) } : {}),
  });

  /** Objectifs en cours ou atteints, puis les 10 derniers terminés. */
  app.get('/api/goals', async (req) => {
    const u = requireUser(req);
    expireGoals(db);
    const mine = u.role === 'child' ? 'AND EXISTS (SELECT 1 FROM reward_goal_child c WHERE c.goal_id = g.id AND c.child_id = ?)' : '';
    const args = u.role === 'child' ? [u.familyId, u.id] : [u.familyId];
    const active = db.prepare(`SELECT * FROM reward_goal g WHERE g.family_id = ? ${mine} AND g.status IN ('open','reached') ORDER BY g.status = 'reached' DESC, g.id`).all(...args) as GoalRow[];
    const done = db.prepare(`SELECT * FROM reward_goal g WHERE g.family_id = ? ${mine} AND g.status NOT IN ('open','reached') ORDER BY g.closed_at DESC, g.id DESC LIMIT 10`).all(...args) as GoalRow[];
    return {
      today: today(u), goals: active.map((g) => dto(u, g)), finished: done.map((g) => dto(u, g)),
      ...(u.role === 'child' ? { available: balance(db, u.id).coins - pendingCoins(db, u.id) } : {}),
    };
  });

  app.post('/api/goals', async (req, reply) => {
    const u = requireParent(req);
    const b = z.object({
      title: Text(120), targetCoins: Coins, deadline: DateStr.nullable().default(null), childIds: z.array(z.number().int().positive()).min(1).max(20),
    }).strict().parse(req.body);
    if (b.deadline && b.deadline < today(u)) throw badRequest('goal.deadline_past');
    const kids = [...new Set(b.childIds)];
    for (const c of kids) {
      if (!db.prepare("SELECT 1 FROM user WHERE id = ? AND family_id = ? AND role = 'child' AND status = 'active'").get(c, u.familyId)) throw badRequest('goal.invalid_child');
    }
    if (kids.length < 2) throw badRequest('goal.two_children');
    const id = db.transaction(() => {
      const gid = Number(db.prepare('INSERT INTO reward_goal(family_id, title, target_coins, deadline, created_by) VALUES (?,?,?,?,?)')
        .run(u.familyId, JSON.stringify(b.title), b.targetCoins, b.deadline, u.id).lastInsertRowid);
      for (const c of kids) db.prepare('INSERT INTO reward_goal_child(goal_id, child_id) VALUES (?,?)').run(gid, c);
      notifyGoal(db, db.prepare('SELECT * FROM reward_goal WHERE id = ?').get(gid) as GoalRow, 'goal_created');
      audit(db, { familyId: u.familyId, actorId: u.id, action: 'reward.goal_create', entityType: 'reward_goal', entityId: gid, data: { cost: b.targetCoins } });
      return gid;
    })();
    reply.code(201);
    return { goal: dto(u, getGoal(u, id)) };
  });

  /** Modifier le nom, le montant (jamais moins que ce qui est déjà versé) ou la date limite d'un objectif en cours. */
  app.patch('/api/goals/:id', async (req) => {
    const u = requireParent(req);
    const g = getGoal(u, IdParam.parse(req.params).id);
    const b = z.object({ title: Text(120).optional(), targetCoins: Coins.optional(), deadline: DateStr.nullable().optional() }).strict().parse(req.body);
    if (g.status !== 'open') throw new AppError(409, 'goal.not_open');
    if (b.deadline && b.deadline < today(u)) throw badRequest('goal.deadline_past');
    const target = b.targetCoins ?? g.target_coins;
    const sum = collected(db, g.id);
    if (target < sum) throw new AppError(409, 'goal.target_below_collected', { collected: sum });
    db.transaction(() => {
      db.prepare('UPDATE reward_goal SET title = ?, target_coins = ?, deadline = ? WHERE id = ?')
        .run(b.title ? JSON.stringify(b.title) : g.title, target, b.deadline === undefined ? g.deadline : b.deadline, g.id);
      audit(db, { familyId: u.familyId, actorId: u.id, action: 'reward.goal_update', entityType: 'reward_goal', entityId: g.id, data: { fields: Object.keys(b) } });
      if (sum === target) markReached(db, getGoal(u, g.id));
    })();
    return { goal: dto(u, getGoal(u, g.id)) };
  });

  /** L'enfant verse des pièces : jamais plus que ce qu'il a de disponible, ni que ce qui manque. */
  app.post('/api/goals/:id/contribute', async (req) => {
    const u = requireUser(req);
    if (u.role !== 'child') throw forbidden();
    const g = getGoal(u, IdParam.parse(req.params).id);
    const { coins } = z.object({ coins: Coins }).strict().parse(req.body);
    if (g.status !== 'open') throw new AppError(409, 'goal.not_open');
    const missing = g.target_coins - collected(db, g.id);
    if (coins > missing) throw new AppError(409, 'goal.too_much', { missing });
    const available = balance(db, u.id).coins - pendingCoins(db, u.id); // pièces promises dans des demandes en attente exclues
    if (coins > available) throw new AppError(409, 'balance.insufficient', { available });
    db.transaction(() => {
      // Dépense de type « récompense » ; le lien avec l'objectif est dans reward_goal_contribution.
      const entry = record(db, { childId: u.id, currency: 'coins', direction: 'debit', amount: coins, sourceType: 'reward_request', reason: 'goal', actorId: u.id });
      const cid = Number(db.prepare('INSERT INTO reward_goal_contribution(goal_id, child_id, coins, ledger_entry_id) VALUES (?,?,?,?)').run(g.id, u.id, coins, entry).lastInsertRowid);
      audit(db, { familyId: u.familyId, actorId: u.id, action: 'reward.goal_contribute', entityType: 'reward_goal_contribution', entityId: cid, data: { cost: coins } });
      if (coins === missing) markReached(db, g);
    })();
    return { goal: dto(u, getGoal(u, g.id)) };
  });

  /** Objectif atteint : le parent confirme que la récompense a été donnée. Les pièces versées sont dépensées. */
  app.post('/api/goals/:id/give', async (req) => {
    const u = requireParent(req);
    const g = getGoal(u, IdParam.parse(req.params).id);
    if (g.status !== 'reached') throw new AppError(409, 'goal.not_reached');
    db.transaction(() => {
      db.prepare("UPDATE reward_goal SET status = 'given', closed_at = ?, closed_by = ? WHERE id = ?").run(isoNow(), u.id, g.id);
      notifyGoal(db, g, 'goal_given');
      audit(db, { familyId: u.familyId, actorId: u.id, action: 'reward.goal_give', entityType: 'reward_goal', entityId: g.id });
    })();
    return { goal: dto(u, getGoal(u, g.id)) };
  });

  /** Annuler (en cours ou atteint, tant que la récompense n'est pas donnée) : chacun récupère ses pièces. */
  app.post('/api/goals/:id/cancel', async (req) => {
    const u = requireParent(req);
    const g = getGoal(u, IdParam.parse(req.params).id);
    if (g.status !== 'open' && g.status !== 'reached') throw new AppError(409, 'goal.closed');
    db.transaction(() => closeAndRefund(db, g, u.id))();
    return { goal: dto(u, getGoal(u, g.id)) };
  });
}
