import type { DB } from '../db.js';
import { todayIn } from './age.js';
import { audit } from './audit.js';
import { afterLedgerChange, xpOf } from './badges.js';
import { addDays } from './dates.js';
import { record } from './ledger.js';
import { notify } from './notify.js';
import { familyTimezone } from './profiles.js';

/** Cadeau d'anniversaire de l'enfant (décision de Papa du 9 déc. 2026). */
export const BIRTHDAY_COINS = 50;
export const BIRTHDAY_XP = 100;
/** Les rappels apparaissent 7 jours avant (décision de Papa). */
export const REMINDER_DAYS = 7;

const isLeap = (y: number) => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;

/** Anniversaire ce jour-là ? Né un 29 février : fêté le 28 février les années non bissextiles (comme le badge). */
export function isBirthdayOn(month: number, day: number, date: string): boolean {
  const y = Number(date.slice(0, 4)), m = Number(date.slice(5, 7)), d = Number(date.slice(8, 10));
  if (month === 2 && day === 29 && !isLeap(y)) return m === 2 && d === 28;
  return m === month && d === day;
}
const md = (birthDate: string) => ({ month: Number(birthDate.slice(5, 7)), day: Number(birthDate.slice(8, 10)) });

/** Prochain anniversaire (aujourd'hui compris) et nombre de jours d'ici là. */
export function nextBirthday(month: number, day: number, today: string): { date: string; inDays: number } {
  for (let i = 0; i <= 366; i++) {
    const d = addDays(today, i);
    if (isBirthdayOn(month, day, d)) return { date: d, inDays: i };
  }
  return { date: today, inDays: 0 };
}

/**
 * Missions facultatives pour un jour donné : mission facultative, ou jour d'anniversaire de l'enfant
 * (toutes sauf la catégorie « Hygiène et autonomie », qui reste obligatoire). Recalculé sur les missions encore ouvertes.
 */
export function applyOptional(db: DB, familyId: number, from?: string): void {
  const start = from ?? addDays(todayIn(familyTimezone(db, familyId)), -3);
  const rows = db.prepare(`SELECT o.id, o.optional, o.scheduled_date, t.optional AS task_optional, c.code AS category, u.birth_date
      FROM occurrence o JOIN task t ON t.id = o.task_id JOIN user u ON u.id = o.child_id LEFT JOIN category c ON c.id = t.category_id
      WHERE t.family_id = ? AND o.scheduled_date >= ? AND o.status IN ('planned','submitted','rejected')`)
    .all(familyId, start) as { id: number; optional: number; scheduled_date: string; task_optional: number; category: string | null; birth_date: string | null }[];
  const upd = db.prepare('UPDATE occurrence SET optional = ? WHERE id = ?');
  for (const r of rows) {
    const birthday = r.birth_date ? isBirthdayOn(md(r.birth_date).month, md(r.birth_date).day, r.scheduled_date) : false;
    const v = r.task_optional === 1 || (birthday && r.category !== 'hygiene') ? 1 : 0;
    if (v !== r.optional) upd.run(v, r.id);
  }
}

export interface UpcomingBirthday {
  key: string; name: string; relation: string | null; date: string; inDays: number; age: number | null;
  userId: number | null; isChild: boolean;
}

/** Anniversaires des 7 prochains jours : membres de la famille (avec une date de naissance) et proches. */
export function upcomingBirthdays(db: DB, familyId: number, today: string, days = REMINDER_DAYS): UpcomingBirthday[] {
  const out: UpcomingBirthday[] = [];
  const users = db.prepare("SELECT id, first_name, birth_date, role FROM user WHERE family_id = ? AND status = 'active' AND birth_date IS NOT NULL")
    .all(familyId) as { id: number; first_name: string; birth_date: string; role: string }[];
  for (const u of users) {
    const { month, day } = md(u.birth_date);
    const n = nextBirthday(month, day, today);
    if (n.inDays <= days) out.push({ key: `user:${u.id}`, name: u.first_name, relation: null, date: n.date, inDays: n.inDays,
      age: Number(n.date.slice(0, 4)) - Number(u.birth_date.slice(0, 4)), userId: u.id, isChild: u.role === 'child' });
  }
  const rels = db.prepare('SELECT id, name, relation, month, day, year FROM family_birthday WHERE family_id = ? AND archived_at IS NULL')
    .all(familyId) as { id: number; name: string; relation: string | null; month: number; day: number; year: number | null }[];
  for (const r of rels) {
    const n = nextBirthday(r.month, r.day, today);
    if (n.inDays <= days) out.push({ key: `rel:${r.id}`, name: r.name, relation: r.relation, date: n.date, inDays: n.inDays,
      age: r.year ? Number(n.date.slice(0, 4)) - r.year : null, userId: null, isChild: false });
  }
  return out.sort((a, b) => a.inDays - b.inDays || a.name.localeCompare(b.name));
}

/**
 * Chaque minute (et à la lecture de l'accueil) : cadeau d'anniversaire des enfants (+50 pièces, +100 XP, une fois par an)
 * et notification « c'est aujourd'hui » à toute la famille (une fois par personne et par an). Idempotent.
 */
export function runBirthdays(db: DB, now = new Date()): void {
  const families = db.prepare('SELECT id FROM family').all() as { id: number }[];
  for (const f of families) {
    const today = todayIn(familyTimezone(db, f.id), now);
    const year = Number(today.slice(0, 4));
    const members = (db.prepare("SELECT id FROM user WHERE family_id = ? AND status = 'active' AND NOT (role = 'parent' AND guest_stay_id IS NOT NULL)").all(f.id) as { id: number }[]).map((x) => x.id);
    for (const b of upcomingBirthdays(db, f.id, today, 0)) {
      db.transaction(() => {
        if (b.isChild && b.userId && !db.prepare('SELECT 1 FROM birthday_bonus WHERE child_id = ? AND year = ?').get(b.userId, year)) {
          const xpBefore = xpOf(db, b.userId);
          const coinsId = record(db, { childId: b.userId, currency: 'coins', direction: 'credit', amount: BIRTHDAY_COINS, sourceType: 'badge', reason: 'birthday', actorId: null });
          const xpId = record(db, { childId: b.userId, currency: 'xp', direction: 'credit', amount: BIRTHDAY_XP, sourceType: 'badge', reason: 'birthday', actorId: null });
          db.prepare('INSERT INTO birthday_bonus(child_id, year, coins_entry_id, xp_entry_id) VALUES (?,?,?,?)').run(b.userId, year, coinsId, xpId);
          notify(db, b.userId, 'system', { event: 'birthday_bonus', coins: BIRTHDAY_COINS, xp: BIRTHDAY_XP, age: b.age });
          audit(db, { familyId: f.id, actorId: null, action: 'birthday.bonus', entityType: 'user', entityId: b.userId, data: { coins: BIRTHDAY_COINS, xp: BIRTHDAY_XP } });
          afterLedgerChange(db, b.userId, xpBefore);
        }
        if (!db.prepare('SELECT 1 FROM birthday_notice WHERE family_id = ? AND key = ? AND year = ?').get(f.id, b.key, year)) {
          db.prepare('INSERT INTO birthday_notice(family_id, key, year) VALUES (?,?,?)').run(f.id, b.key, year);
          for (const id of members) {
            if (id === b.userId) continue; // la personne fêtée a son propre message
            notify(db, id, 'family_event', { event: 'birthday_today', name: b.name, relation: b.relation, age: b.age, childId: b.isChild ? b.userId : null });
          }
        }
      })();
    }
    applyOptional(db, f.id);
  }
}
