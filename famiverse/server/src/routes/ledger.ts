import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AppContext } from '../app.js';
import { assertCanAccessChild, requireParent, requireUser } from '../auth.js';
import { audit } from '../lib/audit.js';
import { AppError, badRequest, notFound } from '../lib/errors.js';
import { afterLedgerChange, xpOf } from '../lib/badges.js';
import { balance, record } from '../lib/ledger.js';
import { notify } from '../lib/notify.js';

/**
 * XP et pièces : ajustements manuels des parents, annulation d'un ajustement (mouvement correctif)
 * et historique des mouvements. Le registre n'est jamais modifié ni effacé.
 */
export async function ledgerRoutes(app: FastifyInstance, { db }: AppContext): Promise<void> {
  const Amount = z.number().int().min(0).max(100_000);
  const Adjustment = z.object({
    direction: z.enum(['credit', 'debit']),
    coins: Amount.default(0),
    xp: Amount.default(0),
    reason: z.string().trim().min(1).max(300),
  }).strict();

  const activeChild = (familyId: number, childId: number) => {
    const c = db.prepare("SELECT status FROM user WHERE id = ? AND family_id = ? AND role = 'child'").get(childId, familyId) as { status: string } | undefined;
    if (!c) throw new AppError(404, 'child.not_found');
    if (c.status === 'archived') throw badRequest('child.archived');
  };

  app.post('/api/children/:id/adjustments', async (req, reply) => {
    const u = requireParent(req);
    const childId = z.coerce.number().int().positive().parse((req.params as { id: string }).id);
    activeChild(u.familyId, childId);
    const b = Adjustment.parse(req.body);
    if (b.coins === 0 && b.xp === 0) throw badRequest('adjustment.empty');
    if (b.direction === 'debit') {
      const bal = balance(db, childId);
      if (b.coins > bal.coins || b.xp > bal.xp) throw new AppError(409, 'balance.insufficient', { coins: bal.coins, xp: bal.xp });
    }
    const ids = db.transaction(() => {
      const xpBefore = xpOf(db, childId);
      const out: number[] = [];
      for (const [currency, amount] of [['coins', b.coins], ['xp', b.xp]] as const) {
        const id = record(db, { childId, currency, direction: b.direction, amount, sourceType: 'adjustment', reason: b.reason, actorId: u.id });
        if (id) out.push(id);
      }
      audit(db, { familyId: u.familyId, actorId: u.id, action: `ledger.adjust.${b.direction}`, entityType: 'user', entityId: childId,
        data: { coins: b.coins, xp: b.xp, reason: b.reason, entries: out } });
      notify(db, childId, 'system', { event: 'adjustment', direction: b.direction, coins: b.coins, xp: b.xp, reason: b.reason });
      afterLedgerChange(db, childId, xpBefore);
      return out;
    })();
    reply.code(201);
    return { entryIds: ids, balance: balance(db, childId) };
  });

  // Annuler un ajustement : on ajoute le mouvement inverse, l'original reste visible.
  app.post('/api/ledger/:entryId/correct', async (req, reply) => {
    const u = requireParent(req);
    const entryId = z.coerce.number().int().positive().parse((req.params as { entryId: string }).entryId);
    const { reason } = z.object({ reason: z.string().trim().min(1).max(300) }).strict().parse(req.body);
    const e = db.prepare(`SELECT l.* FROM ledger_entry l JOIN user c ON c.id = l.child_id WHERE l.id = ? AND c.family_id = ?`)
      .get(entryId, u.familyId) as { id: number; child_id: number; currency: 'xp' | 'coins'; direction: 'credit' | 'debit'; amount: number; source_type: string } | undefined;
    if (!e) throw notFound();
    activeChild(u.familyId, e.child_id);
    if (e.source_type !== 'adjustment') throw badRequest('ledger.not_correctable');
    // Un cadeau d'anniversaire entre frères et sœurs n'est pas un ajustement de parent : on ne l'annule pas.
    if (db.prepare('SELECT 1 FROM birthday_gift WHERE debit_entry_id = ? OR credit_entry_id = ?').get(e.id, e.id)) throw badRequest('ledger.not_correctable');
    if (db.prepare('SELECT 1 FROM ledger_entry WHERE corrects_entry_id = ?').get(e.id)) throw new AppError(409, 'ledger.already_corrected');
    const direction = e.direction === 'credit' ? 'debit' : 'credit';
    if (direction === 'debit') {
      const bal = balance(db, e.child_id);
      if (e.amount > (e.currency === 'coins' ? bal.coins : bal.xp)) throw new AppError(409, 'balance.insufficient', { coins: bal.coins, xp: bal.xp });
    }
    const id = db.transaction(() => {
      const xpBefore = xpOf(db, e.child_id);
      const newId = record(db, { childId: e.child_id, currency: e.currency, direction, amount: e.amount, sourceType: 'correction', correctsEntryId: e.id, reason, actorId: u.id });
      audit(db, { familyId: u.familyId, actorId: u.id, action: 'ledger.correct', entityType: 'ledger_entry', entityId: e.id, data: { newEntryId: newId, reason } });
      afterLedgerChange(db, e.child_id, xpBefore);
      return newId;
    })();
    reply.code(201);
    return { entryId: id, balance: balance(db, e.child_id) };
  });

  // Historique des mouvements d'un enfant (un enfant ne voit que le sien).
  app.get('/api/ledger', async (req) => {
    const u = requireUser(req);
    const q = z.object({
      childId: z.coerce.number().int().positive().optional(),
      currency: z.enum(['xp', 'coins']).optional(),
      before: z.coerce.number().int().positive().optional(), // pagination : id du dernier mouvement affiché
      limit: z.coerce.number().int().min(1).max(200).default(50),
    }).parse(req.query);
    const childId = u.role === 'child' ? u.id : q.childId;
    if (!childId) throw badRequest('validation');
    assertCanAccessChild(db, u, childId);
    const rows = db.prepare(`
      SELECT l.id, l.currency, l.direction, l.amount, l.source_type, l.source_id, l.corrects_entry_id, l.reason, l.created_at,
             a.first_name AS actor_name, COALESCE(o.title_snapshot, rq.title_snapshot, g.title) AS title_snapshot, o.scheduled_date,
             (SELECT c.id FROM ledger_entry c WHERE c.corrects_entry_id = l.id) AS corrected_by,
             (SELECT json_object('fromName', uf.first_name, 'toName', ut.first_name, 'message', bg.message)
                FROM birthday_gift bg JOIN user uf ON uf.id = bg.from_child_id JOIN user ut ON ut.id = bg.to_child_id
               WHERE bg.debit_entry_id = l.id OR bg.credit_entry_id = l.id) AS gift_json
      FROM ledger_entry l
      LEFT JOIN user a ON a.id = l.actor_id
      LEFT JOIN occurrence o ON (l.source_type = 'occurrence' OR l.reason = 'validation_undo') AND o.id = l.source_id
      LEFT JOIN reward_request rq ON l.source_type = 'reward_request' AND rq.id = l.source_id
      LEFT JOIN reward_goal_contribution gc ON gc.ledger_entry_id = l.id OR gc.refund_entry_id = l.id
      LEFT JOIN reward_goal g ON g.id = gc.goal_id
      WHERE l.child_id = ? ${q.currency ? 'AND l.currency = ?' : ''} ${q.before ? 'AND l.id < ?' : ''}
      ORDER BY l.id DESC LIMIT ?`)
      .all(...[childId, ...(q.currency ? [q.currency] : []), ...(q.before ? [q.before] : []), q.limit + 1]) as Record<string, unknown>[];
    const more = rows.length > q.limit;
    const totals = db.prepare('SELECT xp_total, coins_balance, coins_earned_total FROM child_balance WHERE child_id = ?').get(childId) as
      { xp_total: number; coins_balance: number; coins_earned_total: number };
    return {
      balance: { xp: totals.xp_total, coins: totals.coins_balance, coinsEarnedTotal: totals.coins_earned_total },
      more,
      entries: rows.slice(0, q.limit).map((r) => ({
        id: r.id, currency: r.currency, direction: r.direction, amount: r.amount, sourceType: r.source_type,
        sourceId: r.source_id, correctsEntryId: r.corrects_entry_id, reason: r.reason, createdAt: r.created_at,
        actorName: r.actor_name ?? null,
        title: r.title_snapshot ? JSON.parse(r.title_snapshot as string) : null, date: r.scheduled_date ?? null,
        correctedBy: r.corrected_by ?? null,
        // Pièces offertes pour un anniversaire (null sinon).
        gift: r.gift_json ? JSON.parse(r.gift_json as string) : null,
      })),
    };
  });
}
