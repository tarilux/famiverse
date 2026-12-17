import type { DB } from '../db.js';
import { addDays, isoWeekday, localMidnightUtc, nowLocal } from './dates.js';
import { notifyParents } from './notify.js';
import { familyTimezone } from './profiles.js';

/**
 * Bilan de la semaine (décisions de Papa, 17 déc. 2026) : charge de chaque enfant (tâches par jour, part faite,
 * tâches faites moins d'une fois sur deux) et résumé (pièces, XP, badges, oublis), du lundi au dimanche.
 * Le dimanche à 19 h, les parents reçoivent une notification qui ouvre cette page.
 */
export interface ChildWeek {
  childId: number; firstName: string; days: number; total: number; done: number; pct: number | null; perDay: number;
  coins: number; xp: number; missedDays: number; badges: { name: Record<string, string>; illustration: string | null }[];
  toReview: { title: Record<string, string>; done: number; total: number }[];
}

export const mondayOf = (date: string) => addDays(date, 1 - isoWeekday(date));

export function weekSummary(db: DB, familyId: number, monday: string, today: string): { from: string; to: string; until: string; children: ChildWeek[] } {
  const to = addDays(monday, 6);
  const until = to < today ? to : today;               // semaine en cours : jusqu'à aujourd'hui
  const tz = familyTimezone(db, familyId);
  const kids = db.prepare("SELECT id, first_name FROM user WHERE family_id = ? AND role = 'child' AND status = 'active' ORDER BY birth_date").all(familyId) as { id: number; first_name: string }[];
  // Tâches obligatoires : ni facultatives, ni habitudes à objectif par semaine, ni annulées (confiées), ni dispensées.
  const REQ = `FROM occurrence o JOIN task t ON t.id = o.task_id WHERE o.child_id = ? AND o.scheduled_date BETWEEN ? AND ?
    AND o.optional = 0 AND t.counts_missed = 1 AND NOT (t.kind = 'habit' AND t.weekly_target IS NOT NULL) AND o.status NOT IN ('cancelled','excused')`;
  const days = until < monday ? 0 : Math.round((Date.parse(until) - Date.parse(monday)) / 86_400_000) + 1;
  const children = kids.map((k): ChildWeek => {
    const c = db.prepare(`SELECT COUNT(*) AS total, COALESCE(SUM(o.status IN ('submitted','validated')), 0) AS done ${REQ}`).get(k.id, monday, until) as { total: number; done: number };
    const gains = db.prepare(`SELECT COALESCE(SUM(coins_awarded), 0) AS coins, COALESCE(SUM(xp_awarded), 0) AS xp FROM occurrence
      WHERE child_id = ? AND status = 'validated' AND scheduled_date BETWEEN ? AND ?`).get(k.id, monday, to) as { coins: number; xp: number };
    const missed = db.prepare("SELECT COUNT(*) AS n FROM penalty WHERE child_id = ? AND date BETWEEN ? AND ? AND status <> 'cancelled'").get(k.id, monday, to) as { n: number };
    const badges = (db.prepare(`SELECT b.name, b.illustration FROM child_badge cb JOIN badge b ON b.id = cb.badge_id
      WHERE cb.child_id = ? AND cb.awarded_at >= ? AND cb.awarded_at < ? ORDER BY cb.id`).all(k.id, localMidnightUtc(monday, tz), localMidnightUtc(addDays(to, 1), tz)) as { name: string; illustration: string | null }[])
      .map((b) => ({ name: JSON.parse(b.name) as Record<string, string>, illustration: b.illustration }));
    const toReview = (db.prepare(`SELECT o.task_id, MAX(o.title_snapshot) AS title, COUNT(*) AS total, COALESCE(SUM(o.status IN ('submitted','validated')), 0) AS done
      ${REQ} GROUP BY o.task_id HAVING total >= 2 AND done * 2 < total ORDER BY CAST(done AS REAL) / total, total DESC LIMIT 5`).all(k.id, monday, until) as { title: string; total: number; done: number }[])
      .map((r) => ({ title: JSON.parse(r.title) as Record<string, string>, done: r.done, total: r.total }));
    return {
      childId: k.id, firstName: k.first_name, days, total: c.total, done: c.done, pct: c.total ? Math.round((c.done / c.total) * 100) : null,
      perDay: days ? Math.round((c.total / days) * 10) / 10 : 0, coins: gains.coins, xp: gains.xp, missedDays: missed.n, badges, toReview,
    };
  });
  return { from: monday, to, until, children };
}

/** Le dimanche à partir de 19 h (heure de la famille), une seule fois par semaine : notification « bilan » aux parents. */
export function runWeeklySummary(db: DB, now = new Date()): void {
  for (const f of db.prepare('SELECT id FROM family').all() as { id: number }[]) {
    const local = nowLocal(familyTimezone(db, f.id), now);
    const today = local.slice(0, 10);
    if (isoWeekday(today) !== 7 || local.slice(11, 16) < '19:00') continue;
    const monday = mondayOf(today);
    const key = `weekly:${monday}`;
    if (db.prepare(`SELECT 1 FROM notification n JOIN user u ON u.id = n.recipient_id WHERE u.family_id = ? AND n.group_key = ?`).get(f.id, key)) continue;
    const s = weekSummary(db, f.id, monday, today);
    notifyParents(db, f.id, 'family_event', { event: 'weekly_summary', from: monday, children: s.children.map((c) => ({ name: c.firstName, pct: c.pct })) }, key);
  }
}
