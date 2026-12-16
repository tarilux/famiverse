import type { DB } from '../db.js';
import { todayIn } from './age.js';
import { audit } from './audit.js';
import { evaluateBadges } from './badges.js';
import { isoNow } from './dates.js';
import { record } from './ledger.js';
import { notify, notifyParents } from './notify.js';
import { familyTimezone } from './profiles.js';

export interface GoalRow {
  id: number; family_id: number; title: string; target_coins: number; deadline: string | null;
  status: 'open' | 'reached' | 'given' | 'cancelled' | 'expired';
  created_at: string; reached_at: string | null; closed_at: string | null;
}

export type GoalEvent = 'goal_created' | 'goal_reached' | 'goal_given' | 'goal_cancelled' | 'goal_expired';

export const goalChildren = (db: DB, goalId: number) =>
  db.prepare('SELECT u.id, u.first_name AS name FROM reward_goal_child g JOIN user u ON u.id = g.child_id WHERE g.goal_id = ? ORDER BY u.first_name').all(goalId) as { id: number; name: string }[];

/** Pièces versées (celles rendues comprises : elles restent visibles dans l'historique de l'objectif). */
export const collected = (db: DB, goalId: number, childId?: number) =>
  (db.prepare(`SELECT COALESCE(SUM(coins), 0) AS n FROM reward_goal_contribution WHERE goal_id = ? ${childId ? 'AND child_id = ?' : ''}`)
    .get(...(childId ? [goalId, childId] : [goalId])) as { n: number }).n;

/** Prévient les enfants de l'objectif. « refund » : ce que chacun récupère. */
export function notifyGoal(db: DB, g: GoalRow, event: GoalEvent, refunds?: Map<number, number>): void {
  for (const c of goalChildren(db, g.id)) {
    notify(db, c.id, 'family_event', { event, goalId: g.id, title: JSON.parse(g.title), coins: refunds ? refunds.get(c.id) ?? 0 : g.target_coins });
  }
}

/** La cagnotte est pleine : enfants et parents prévenus, un parent confirmera le jour où la récompense est donnée. */
export function markReached(db: DB, g: GoalRow): void {
  db.prepare("UPDATE reward_goal SET status = 'reached', reached_at = ? WHERE id = ?").run(isoNow(), g.id);
  notifyGoal(db, g, 'goal_reached');
  notifyParents(db, g.family_id, 'family_event', { event: 'goal_reached', goalId: g.id, title: JSON.parse(g.title), coins: g.target_coins });
  audit(db, { familyId: g.family_id, actorId: null, action: 'reward.goal_reached', entityType: 'reward_goal', entityId: g.id, data: { cost: g.target_coins } });
  for (const c of goalChildren(db, g.id)) evaluateBadges(db, c.id); // badge « Esprit d'équipe »
}

/** Ferme l'objectif sans récompense (annulé, ou date dépassée si actorId = null) et rend à chacun ce qu'il a versé. */
export function closeAndRefund(db: DB, g: GoalRow, actorId: number | null): void {
  const refunds = new Map<number, number>();
  const rows = db.prepare('SELECT id, child_id, coins, ledger_entry_id FROM reward_goal_contribution WHERE goal_id = ? AND refund_entry_id IS NULL').all(g.id) as
    { id: number; child_id: number; coins: number; ledger_entry_id: number }[];
  for (const c of rows) {
    const entry = record(db, { childId: c.child_id, currency: 'coins', direction: 'credit', amount: c.coins, sourceType: 'correction', correctsEntryId: c.ledger_entry_id, reason: 'goal_refund', actorId });
    db.prepare('UPDATE reward_goal_contribution SET refund_entry_id = ? WHERE id = ?').run(entry, c.id);
    refunds.set(c.child_id, (refunds.get(c.child_id) ?? 0) + c.coins);
  }
  const status = actorId === null ? 'expired' : 'cancelled';
  db.prepare('UPDATE reward_goal SET status = ?, closed_at = ?, closed_by = ? WHERE id = ?').run(status, isoNow(), actorId, g.id);
  notifyGoal(db, g, `goal_${status}`, refunds);
  if (actorId === null) {
    const total = [...refunds.values()].reduce((a, b) => a + b, 0);
    notifyParents(db, g.family_id, 'family_event', { event: 'goal_expired', goalId: g.id, title: JSON.parse(g.title), coins: total });
  }
  audit(db, { familyId: g.family_id, actorId, action: `reward.goal_${status}`, entityType: 'reward_goal', entityId: g.id });
}

/** Objectifs dont la date limite est passée sans être atteints. Vérifié chaque minute et à chaque lecture. Idempotent. */
export function expireGoals(db: DB, now = new Date()): number {
  const open = db.prepare("SELECT * FROM reward_goal WHERE status = 'open' AND deadline IS NOT NULL").all() as GoalRow[];
  let n = 0;
  for (const g of open) {
    if (g.deadline! >= todayIn(familyTimezone(db, g.family_id), now)) continue;
    db.transaction(() => closeAndRefund(db, g, null))();
    n += 1;
  }
  return n;
}
