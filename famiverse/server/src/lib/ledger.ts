import type { DB } from '../db.js';

export type Currency = 'xp' | 'coins';
export type SourceType = 'occurrence' | 'adjustment' | 'reward_request' | 'correction' | 'badge';

export interface Movement {
  childId: number;
  currency: Currency;
  direction: 'credit' | 'debit';
  amount: number;
  sourceType: SourceType;
  sourceId?: number | null;
  correctsEntryId?: number | null;
  reason?: string | null;
  actorId: number | null;
}

/**
 * Enregistre un mouvement de pièces ou d'XP. Le solde est mis à jour par la base elle-même,
 * qui refuse tout solde négatif (l'erreur annule la transaction en cours).
 */
export function record(db: DB, m: Movement): number | null {
  if (m.amount <= 0) return null;
  const r = db.prepare(
    `INSERT INTO ledger_entry(child_id, currency, direction, amount, source_type, source_id, corrects_entry_id, reason, actor_id)
     VALUES (?,?,?,?,?,?,?,?,?)`,
  ).run(m.childId, m.currency, m.direction, m.amount, m.sourceType, m.sourceId ?? null, m.correctsEntryId ?? null, m.reason ?? null, m.actorId);
  return Number(r.lastInsertRowid);
}

export function balance(db: DB, childId: number): { xp: number; coins: number } {
  const b = db.prepare('SELECT xp_total, coins_balance FROM child_balance WHERE child_id = ?').get(childId) as
    { xp_total: number; coins_balance: number };
  return { xp: b.xp_total, coins: b.coins_balance };
}
