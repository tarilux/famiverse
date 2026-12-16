import type { DB } from '../db.js';

/** Copie le catalogue initial de récompenses dans une nouvelle famille (prix et noms modifiables ensuite). */
export function copyBaseRewards(db: DB, familyId: number): void {
  db.prepare(`INSERT INTO reward(family_id, category_id, title, description, cost_coins, active)
    SELECT ?, category_id, title, description, cost_coins, active FROM reward WHERE family_id IS NULL AND archived_at IS NULL ORDER BY id`).run(familyId);
}
