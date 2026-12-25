import type { DB } from '../db.js';
import { todayIn } from './age.js';
import { audit } from './audit.js';
import { syncItems } from './character/index.js';
import { nowLocal } from './dates.js';
import { notify } from './notify.js';
import { familyTimezone, levelFor } from './profiles.js';

/** Règle de déblocage stockée en JSON dans badge.rule. */
export type BadgeRule =
  | { type: 'validated_count'; min: number; tag?: string; on_time?: boolean; no_reminder?: boolean }
  | { type: 'streak_days'; min: number }
  | { type: 'coins_earned_total'; min: number }
  | { type: 'coins_balance'; min: number }
  | { type: 'birthday' }
  | { type: 'collective_goals'; min: number };

/** Badges « spéciaux » : peuvent être obtenus une fois par an. Les autres : une seule fois. */
export const yearlyCategory = (category: string) => category === 'special';

interface ValidatedOcc { scheduled_date: string; submitted_at: string | null; due_at: string | null; tags: string }

/**
 * Plus longue suite de jours « réussis » : un jour compte quand l'enfant avait au moins une tâche
 * et que toutes ses tâches de ce jour (hors annulées / excusées) ont été validées.
 * Les jours sans tâche ne cassent pas la suite. Aujourd'hui, s'il n'est pas encore terminé, est ignoré.
 */
export function bestStreak(db: DB, childId: number, today: string): number {
  const days = db.prepare(`SELECT scheduled_date AS d, COUNT(*) AS total, SUM(status = 'validated') AS ok
      FROM occurrence WHERE child_id = ? AND scheduled_date <= ? AND status NOT IN ('cancelled','excused')
        AND NOT (optional = 1 AND status <> 'validated') -- une mission facultative non faite ne gâche pas la journée
      GROUP BY scheduled_date ORDER BY scheduled_date`).all(childId, today) as { d: string; total: number; ok: number }[];
  let best = 0, cur = 0;
  for (const x of days) {
    if (x.ok === x.total) { cur++; best = Math.max(best, cur); }
    else if (x.d !== today) cur = 0;
  }
  return best;
}

/** Fait en temps : signalé avant l'heure limite, ou le jour prévu s'il n'y a pas d'heure limite. */
function onTime(o: ValidatedOcc, tz: string): boolean {
  if (!o.submitted_at) return false;
  const local = nowLocal(tz, new Date(o.submitted_at));
  return local <= (o.due_at ?? `${o.scheduled_date}T23:59`);
}

function birthdayToday(birthDate: string, today: string): boolean {
  const md = birthDate.slice(5);
  if (md === '02-29') {
    const y = Number(today.slice(0, 4));
    const leap = (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
    return today.slice(5) === (leap ? '02-29' : '02-28');
  }
  return today.slice(5) === md;
}

/**
 * Vérifie les badges automatiques d'un enfant et attribue ceux qui sont nouvellement mérités.
 * Idempotent : un badge déjà obtenu n'est jamais attribué deux fois.
 */
export function evaluateBadges(db: DB, childId: number): number[] {
  const child = db.prepare("SELECT family_id, birth_date, status FROM user WHERE id = ? AND role = 'child'").get(childId) as
    { family_id: number; birth_date: string; status: string } | undefined;
  if (!child || child.status === 'archived') return [];
  const tz = familyTimezone(db, child.family_id);
  const today = todayIn(tz);
  const year = Number(today.slice(0, 4));
  const badges = db.prepare(`SELECT b.id, b.code, b.category, b.name, b.rule FROM badge b
      WHERE b.active = 1 AND b.rule IS NOT NULL AND (b.family_id IS NULL OR b.family_id = ?)
        AND NOT EXISTS (SELECT 1 FROM child_badge cb WHERE cb.child_id = ? AND cb.badge_id = b.id
                        AND (b.category <> 'special' OR cb.context_year = ?))
      ORDER BY b.sort`).all(child.family_id, childId, year) as { id: number; code: string; category: string; name: string; rule: string }[];
  if (!badges.length) return [];

  let occs: ValidatedOcc[] | null = null;
  const validated = () => (occs ??= db.prepare(`SELECT o.scheduled_date, o.submitted_at, o.due_at, t.tags FROM occurrence o
      JOIN task t ON t.id = o.task_id WHERE o.child_id = ? AND o.status = 'validated'`).all(childId) as ValidatedOcc[]);
  let streak: number | null = null;
  const bal = db.prepare('SELECT coins_balance, coins_earned_total FROM child_balance WHERE child_id = ?').get(childId) as
    { coins_balance: number; coins_earned_total: number };

  const earned = (r: BadgeRule): boolean => {
    switch (r.type) {
      case 'validated_count': {
        // « Sans rappel » : FAMIVERSE n'a pas (encore) de rappels, la condition ne peut pas être mesurée.
        if (r.no_reminder) return false;
        let list = validated();
        if (r.tag) list = list.filter((o) => (JSON.parse(o.tags) as string[]).includes(r.tag!));
        if (r.on_time) list = list.filter((o) => onTime(o, tz));
        return list.length >= r.min;
      }
      case 'streak_days': return (streak ??= bestStreak(db, childId, today)) >= r.min;
      case 'coins_earned_total': return bal.coins_earned_total >= r.min;
      case 'coins_balance': return bal.coins_balance >= r.min;
      case 'birthday': return birthdayToday(child.birth_date, today);
      // Objectifs collectifs réussis auxquels l'enfant a versé des pièces (décision de Papa du 10 déc. 2026).
      case 'collective_goals': return (db.prepare(`SELECT COUNT(DISTINCT g.id) AS n FROM reward_goal g
          JOIN reward_goal_contribution c ON c.goal_id = g.id AND c.child_id = ?
          WHERE g.status IN ('reached','given')`).get(childId) as { n: number }).n >= r.min;
      default: return false;
    }
  };

  const awarded: number[] = [];
  const ins = db.prepare('INSERT OR IGNORE INTO child_badge(child_id, badge_id, context_year) VALUES (?,?,?)');
  for (const b of badges) {
    if (!earned(JSON.parse(b.rule) as BadgeRule)) continue;
    if (ins.run(childId, b.id, yearlyCategory(b.category) ? year : null).changes) {
      awarded.push(b.id);
      notify(db, childId, 'badge_unlocked', { badgeId: b.id, code: b.code, name: JSON.parse(b.name) });
      audit(db, { familyId: child.family_id, actorId: null, action: 'badge.unlock', entityType: 'user', entityId: childId, data: { badgeId: b.id } });
    }
  }
  return awarded;
}

/**
 * Où en est l'enfant pour chaque badge automatique chiffré (Peaufiner, décision de Papa du 17 déc. 2026 :
 * « badges les plus proches » en haut de la page Badges). Mêmes mesures que evaluateBadges.
 */
export function badgeProgress(db: DB, childId: number, rules: { id: number; rule: string | null }[]): Map<number, { current: number; target: number }> {
  const out = new Map<number, { current: number; target: number }>();
  const child = db.prepare('SELECT family_id FROM user WHERE id = ?').get(childId) as { family_id: number } | undefined;
  if (!child) return out;
  const tz = familyTimezone(db, child.family_id);
  const today = todayIn(tz);
  let occs: ValidatedOcc[] | null = null;
  const validated = () => (occs ??= db.prepare(`SELECT o.scheduled_date, o.submitted_at, o.due_at, t.tags FROM occurrence o
      JOIN task t ON t.id = o.task_id WHERE o.child_id = ? AND o.status = 'validated'`).all(childId) as ValidatedOcc[]);
  let streak: number | null = null;
  const bal = (db.prepare('SELECT coins_balance, coins_earned_total FROM child_balance WHERE child_id = ?').get(childId) ??
    { coins_balance: 0, coins_earned_total: 0 }) as { coins_balance: number; coins_earned_total: number };
  for (const b of rules) {
    if (!b.rule) continue;
    const r = JSON.parse(b.rule) as BadgeRule;
    let current: number | null = null;
    switch (r.type) {
      case 'validated_count': {
        if (r.no_reminder) break;
        let list = validated();
        if (r.tag) list = list.filter((o) => (JSON.parse(o.tags) as string[]).includes(r.tag!));
        if (r.on_time) list = list.filter((o) => onTime(o, tz));
        current = list.length; break;
      }
      case 'streak_days': current = (streak ??= bestStreak(db, childId, today)); break;
      case 'coins_earned_total': current = bal.coins_earned_total; break;
      case 'coins_balance': current = Math.max(0, bal.coins_balance); break;
      case 'collective_goals': current = (db.prepare(`SELECT COUNT(DISTINCT g.id) AS n FROM reward_goal g
          JOIN reward_goal_contribution c ON c.goal_id = g.id AND c.child_id = ? WHERE g.status IN ('reached','given')`).get(childId) as { n: number }).n; break;
      default: break;
    }
    if (current !== null && 'min' in r) out.set(b.id, { current: Math.min(current, r.min), target: r.min });
  }
  return out;
}

/** Après un mouvement d'XP ou de pièces : prévient l'enfant s'il change de niveau, puis vérifie les badges. */
export function afterLedgerChange(db: DB, childId: number, xpBefore: number): void {
  const xp = (db.prepare('SELECT xp_total FROM child_balance WHERE child_id = ?').get(childId) as { xp_total: number }).xp_total;
  const before = levelFor(db, xpBefore), after = levelFor(db, xp);
  if (after.number > before.number) {
    notify(db, childId, 'level_up', { from: before.number, to: after.number, name: after.name });
    const fam = (db.prepare('SELECT family_id FROM user WHERE id = ?').get(childId) as { family_id: number }).family_id;
    audit(db, { familyId: fam, actorId: null, action: 'level.up', entityType: 'user', entityId: childId, data: { from: before.number, to: after.number } });
  }
  evaluateBadges(db, childId);
  syncItems(db, childId); // pièces du personnage gagnées avec ce niveau ou ce badge
}

export const xpOf = (db: DB, childId: number) =>
  (db.prepare('SELECT xp_total FROM child_balance WHERE child_id = ?').get(childId) as { xp_total: number }).xp_total;

