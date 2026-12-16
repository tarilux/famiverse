import type { DB } from '../db.js';
import { todayIn } from './age.js';
import { addDays } from './dates.js';
import { delegatedCoins, HORIZON_DAYS, LOOKBACK_DAYS } from './occurrences.js';
import { familyTimezone } from './profiles.js';

/**
 * Offres temporaires (V1.1, décisions de Papa du 9 déc. 2026).
 * Pièces multipliées : le parent choisit ×1,5, ×2 ou ×3 ; seules les pièces changent, jamais les XP.
 * Pas de cumul : une mission déléguée (déjà ×2) ou couverte par plusieurs offres garde le plus grand bonus.
 * Un résultat non entier est arrondi au-dessus (💡 en faveur de l'enfant).
 */
export interface OfferRow {
  id: number; family_id: number; kind: 'coins' | 'reward'; title: string; date_from: string; date_to: string;
  multiplier_x10: number | null; task_scope: 'all' | 'category' | 'tasks' | null; category_id: number | null;
  reward_id: number | null; price: number | null; quantity: number | null; status: 'active' | 'stopped';
  created_by: number; created_at: string; stopped_at: string | null; stopped_by: number | null;
}

export const boosted = (coins: number, x10: number) => Math.ceil((coins * x10) / 10);

/** Pièces d'une mission avec les offres : le plus grand des bonus (délégation, offres), sans cumul. */
export function bestCoins(coins: number, xp: number, delegated: boolean, offers: { id: number; x10: number }[]): { coins: number; offerId: number | null } {
  const normal = delegated ? delegatedCoins(coins, xp) : coins;
  let best = { coins: normal, offerId: null as number | null };
  for (const o of offers) {
    const c = boosted(coins, o.x10);
    if (c > best.coins) best = { coins: c, offerId: o.id };
  }
  return best;
}

interface Cand { id: number; child_id: number; task_id: number; scheduled_date: string; coins_planned: number; offer_id: number | null;
  delegation_id: number | null; t_coins: number; t_xp: number; category_id: number | null }

/**
 * Recalcule les pièces prévues des missions pas encore validées (à faire, signalées ou refusées) touchées par une offre,
 * ou qui avaient un bonus d'offre (offre arrêtée, tâche changée…). Les missions validées gardent ce qu'elles ont rapporté.
 * Sans offre, une mission n'est jamais touchée ici.
 */
export function applyOffers(db: DB, familyId: number, from?: string, to?: string): number {
  const today = todayIn(familyTimezone(db, familyId));
  from ??= addDays(today, -LOOKBACK_DAYS);
  to ??= addDays(today, HORIZON_DAYS);
  const offers = db.prepare(`SELECT * FROM offer WHERE family_id = ? AND kind = 'coins' AND status = 'active' AND date_to >= ? AND date_from <= ?`)
    .all(familyId, from, to) as OfferRow[];
  const hasOld = db.prepare(`SELECT 1 FROM occurrence o JOIN task t ON t.id = o.task_id WHERE t.family_id = ? AND o.offer_id IS NOT NULL
      AND o.status IN ('planned','submitted','rejected') AND o.scheduled_date BETWEEN ? AND ? LIMIT 1`).get(familyId, from, to);
  if (!offers.length && !hasOld) return 0;

  const kids = new Map<number, Set<number>>(), tasks = new Map<number, Set<number>>();
  for (const o of offers) {
    kids.set(o.id, new Set((db.prepare('SELECT child_id FROM offer_child WHERE offer_id = ?').all(o.id) as { child_id: number }[]).map((x) => x.child_id)));
    if (o.task_scope === 'tasks') tasks.set(o.id, new Set((db.prepare('SELECT task_id FROM offer_task WHERE offer_id = ?').all(o.id) as { task_id: number }[]).map((x) => x.task_id)));
  }
  // Candidates : dans la période d'une offre, ou portant encore un bonus d'offre.
  const ranges = offers.map((o) => `(o.scheduled_date BETWEEN '${o.date_from}' AND '${o.date_to}')`);
  const cands = db.prepare(`SELECT o.id, o.child_id, o.task_id, o.scheduled_date, o.coins_planned, o.offer_id, o.delegation_id,
        t.coins AS t_coins, t.xp AS t_xp, t.category_id
      FROM occurrence o JOIN task t ON t.id = o.task_id
      WHERE t.family_id = ? AND o.status IN ('planned','submitted','rejected') AND o.scheduled_date BETWEEN ? AND ?
        AND (o.offer_id IS NOT NULL ${ranges.length ? `OR ${ranges.join(' OR ')}` : ''})`).all(familyId, from, to) as Cand[];

  const upd = db.prepare('UPDATE occurrence SET coins_planned = ?, offer_id = ? WHERE id = ?');
  let changed = 0;
  for (const c of cands) {
    const match = offers.filter((o) => o.date_from <= c.scheduled_date && c.scheduled_date <= o.date_to && kids.get(o.id)!.has(c.child_id)
      && (o.task_scope === 'all' || (o.task_scope === 'category' && o.category_id === c.category_id) || (o.task_scope === 'tasks' && tasks.get(o.id)!.has(c.task_id))));
    const best = bestCoins(c.t_coins, c.t_xp, c.delegation_id !== null, match.map((o) => ({ id: o.id, x10: o.multiplier_x10! })));
    // Mission sans offre qui n'en avait pas : on ne touche à rien (ses pièces suivent les règles habituelles).
    if (best.offerId === null && c.offer_id === null) continue;
    if (best.coins !== c.coins_planned || best.offerId !== c.offer_id) {
      upd.run(best.coins, best.offerId, c.id);
      changed++;
    }
  }
  return changed;
}

/**
 * Offre « boutique » en cours pour cette récompense (et cet enfant), la plus avantageuse qui a encore du stock.
 * 💡 Une quantité limite la récompense elle-même pendant l'offre : stock épuisé → remaining = 0 (récompense « épuisée »
 * jusqu'à la fin de l'offre), et non retour au prix normal.
 */
export function rewardOfferFor(db: DB, familyId: number, rewardId: number, childId: number | null, today: string):
  { offer: OfferRow; remaining: number | null } | null {
  const rows = db.prepare(`SELECT * FROM offer WHERE family_id = ? AND kind = 'reward' AND status = 'active' AND reward_id = ?
      AND date_from <= ? AND date_to >= ? ${childId ? 'AND EXISTS (SELECT 1 FROM offer_child c WHERE c.offer_id = offer.id AND c.child_id = ?)' : ''}
      ORDER BY COALESCE(price, 1e9), id`).all(...(childId ? [familyId, rewardId, today, today, childId] : [familyId, rewardId, today, today])) as OfferRow[];
  let soldOut: { offer: OfferRow; remaining: number | null } | null = null;
  for (const o of rows) {
    const remaining = offerRemaining(db, o);
    if (remaining === null || remaining > 0) return { offer: o, remaining };
    soldOut ??= { offer: o, remaining: 0 };
  }
  return soldOut;
}

/** Exemplaires restants (demandes en attente ou acceptées comptées ; une demande refusée ou retirée rend l'exemplaire). */
export function offerRemaining(db: DB, o: OfferRow): number | null {
  if (o.quantity === null) return null;
  const used = (db.prepare("SELECT COUNT(*) AS n FROM reward_request WHERE offer_id = ? AND status IN ('pending','accepted')").get(o.id) as { n: number }).n;
  return Math.max(0, o.quantity - used);
}
