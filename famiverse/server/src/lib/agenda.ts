import type { DB } from '../db.js';
import { ageOn, todayIn } from './age.js';
import { isBirthdayOn, nextBirthday } from './birthdays.js';
import { addDays, eachDay, isoWeekday, nowLocal } from './dates.js';
import { notify } from './notify.js';
import { familyTimezone } from './profiles.js';

/** Agenda partagé (décisions de Papa du 10 déc. 2026). */
export const AGENDA_MIN_AGE = 9;          // les enfants de 9 ans et plus ajoutent des rendez-vous
export const EVE_REMINDER_TIME = '20:00'; // rappel « la veille au soir »
export const MAX_RANGE_DAYS = 62;         // une page de l'agenda : au plus 2 mois
export const COUNTDOWN_HORIZON = 366;     // comptes à rebours : au plus un an

export interface EventRow {
  id: number; family_id: number; title: string; category: string; place: string | null; note: string | null;
  start_date: string; start_time: string | null; end_time: string | null; repeat: 'none' | 'weekly' | 'monthly';
  weekdays: string | null; until_date: string | null; end_date?: string | null; remind_eve: number; remind_hour: number; countdown: number;
  parents_only: number; created_by: number; created_at: string; updated_at: string | null; deleted_at: string | null;
}

const lastDayOfMonth = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();

/** Le rendez-vous a-t-il lieu ce jour-là ? (sans tenir compte des dates retirées) */
export function occursOn(ev: Pick<EventRow, 'start_date' | 'repeat' | 'weekdays' | 'until_date' | 'end_date'>, date: string): boolean {
  if (date < ev.start_date || (ev.until_date && date > ev.until_date)) return false;
  if (ev.repeat === 'none') return date <= (ev.end_date ?? ev.start_date); // un rendez-vous sur plusieurs jours : chaque jour de la période
  if (ev.repeat === 'weekly') return (JSON.parse(ev.weekdays ?? '[]') as number[]).includes(isoWeekday(date));
  // Chaque mois, le même jour ; un 31 tombe le dernier jour des mois plus courts.
  const want = Number(ev.start_date.slice(8, 10));
  const y = Number(date.slice(0, 4)), m = Number(date.slice(5, 7)), d = Number(date.slice(8, 10));
  return d === Math.min(want, lastDayOfMonth(y, m));
}

/** Dates du rendez-vous entre from et to (inclus), sans les dates retirées. */
export function occurrencesBetween(ev: EventRow, from: string, to: string, skips: Set<string>): string[] {
  const start = from > ev.start_date ? from : ev.start_date;
  const end = ev.until_date && ev.until_date < to ? ev.until_date : to;
  if (start > end) return [];
  if (ev.repeat === 'none') {
    const last = (ev.end_date ?? ev.start_date) < end ? (ev.end_date ?? ev.start_date) : end;
    return start > last ? [] : eachDay(start, last).filter((d) => !skips.has(d));
  }
  return eachDay(start, end).filter((d) => !skips.has(d) && occursOn(ev, d));
}

export function skipsOf(db: DB, eventId: number): Set<string> {
  return new Set((db.prepare('SELECT date FROM agenda_event_skip WHERE event_id = ?').all(eventId) as { date: string }[]).map((r) => r.date));
}

/** Prochaine date du rendez-vous à partir d'aujourd'hui (inclus), ou null. */
export function nextOccurrence(ev: EventRow, today: string, skips: Set<string>, horizon = COUNTDOWN_HORIZON): string | null {
  // Plusieurs jours : on compte jusqu'au premier jour ; une fois commencé, plus de compte à rebours.
  if (ev.repeat === 'none') return ev.start_date >= today && ev.start_date <= addDays(today, horizon) && !skips.has(ev.start_date) ? ev.start_date : null;
  return occurrencesBetween(ev, today, addDays(today, horizon), skips)[0] ?? null;
}

export interface Countdown { key: string; kind: 'event' | 'school_holiday' | 'birthday'; title: string; date: string; inDays: number; eventId?: number }

const daysBetween = (a: string, b: string) => Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / 86_400_000);

/**
 * Comptes à rebours : rendez-vous cochés « Compte à rebours », prochaines vacances scolaires,
 * prochain anniversaire de chaque enfant. Les rendez-vous « Parents seulement » ne vont pas aux enfants.
 */
export function countdowns(db: DB, familyId: number, today: string, isParent: boolean, locale: 'fr' | 'ar'): Countdown[] {
  const out: Countdown[] = [];
  const events = db.prepare(`SELECT * FROM agenda_event WHERE family_id = ? AND deleted_at IS NULL AND countdown = 1
      ${isParent ? '' : 'AND parents_only = 0'}`).all(familyId) as EventRow[];
  for (const ev of events) {
    const d = nextOccurrence(ev, today, skipsOf(db, ev.id));
    if (d) out.push({ key: `event:${ev.id}`, kind: 'event', title: ev.title, date: d, inDays: daysBetween(today, d), eventId: ev.id });
  }
  const hol = db.prepare("SELECT label, start_date FROM calendar_off_period WHERE family_id = ? AND kind = 'school_holiday' AND start_date > ? ORDER BY start_date LIMIT 1")
    .get(familyId, today) as { label: string; start_date: string } | undefined;
  if (hol && daysBetween(today, hol.start_date) <= COUNTDOWN_HORIZON) {
    const label = JSON.parse(hol.label) as Record<string, string>;
    out.push({ key: 'school_holiday', kind: 'school_holiday', title: label[locale] ?? label.fr ?? '', date: hol.start_date, inDays: daysBetween(today, hol.start_date) });
  }
  const kids = db.prepare("SELECT id, first_name, birth_date FROM user WHERE family_id = ? AND role = 'child' AND status = 'active' AND birth_date IS NOT NULL")
    .all(familyId) as { id: number; first_name: string; birth_date: string }[];
  for (const k of kids) {
    const n = nextBirthday(Number(k.birth_date.slice(5, 7)), Number(k.birth_date.slice(8, 10)), today);
    out.push({ key: `birthday:${k.id}`, kind: 'birthday', title: k.first_name, date: n.date, inDays: n.inDays });
  }
  return out.sort((a, b) => a.inDays - b.inDays || a.title.localeCompare(b.title));
}

export interface BirthdayMark { date: string; name: string; relation: string | null; age: number | null; isChild: boolean }

/** Anniversaires (famille et proches) qui tombent entre from et to. */
export function birthdaysBetween(db: DB, familyId: number, from: string, to: string): BirthdayMark[] {
  const people: { name: string; relation: string | null; month: number; day: number; year: number | null; isChild: boolean }[] = [];
  for (const u of db.prepare("SELECT first_name, birth_date, role FROM user WHERE family_id = ? AND status = 'active' AND birth_date IS NOT NULL")
    .all(familyId) as { first_name: string; birth_date: string; role: string }[]) {
    people.push({ name: u.first_name, relation: null, month: Number(u.birth_date.slice(5, 7)), day: Number(u.birth_date.slice(8, 10)),
      year: Number(u.birth_date.slice(0, 4)), isChild: u.role === 'child' });
  }
  for (const r of db.prepare('SELECT name, relation, month, day, year FROM family_birthday WHERE family_id = ? AND archived_at IS NULL')
    .all(familyId) as { name: string; relation: string | null; month: number; day: number; year: number | null }[]) {
    people.push({ ...r, isChild: false });
  }
  const out: BirthdayMark[] = [];
  for (const d of eachDay(from, to)) {
    for (const p of people) {
      if (isBirthdayOn(p.month, p.day, d)) out.push({ date: d, name: p.name, relation: p.relation, age: p.year ? Number(d.slice(0, 4)) - p.year : null, isChild: p.isChild });
    }
  }
  return out;
}

/** Destinataires d'un rappel : les personnes concernées encore actives ; jamais un enfant pour un rendez-vous « Parents seulement ». */
function recipients(db: DB, ev: EventRow): number[] {
  return (db.prepare(`SELECT u.id FROM agenda_event_person p JOIN user u ON u.id = p.user_id
      WHERE p.event_id = ? AND u.status = 'active' ${ev.parents_only ? "AND u.role = 'parent'" : ''}`).all(ev.id) as { id: number }[]).map((r) => r.id);
}

const minutes = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));

/**
 * Rappels (appelé chaque minute) : la veille à partir de 20 h (jusqu'à minuit), et 1 h avant le début
 * (jusqu'au début). Une seule fois par rendez-vous, par date et par type. Un rappel manqué n'est pas rattrapé après coup.
 */
export function runAgendaReminders(db: DB, now = new Date()): number {
  let sent = 0;
  const families = db.prepare('SELECT id FROM family').all() as { id: number }[];
  const done = db.prepare('SELECT 1 FROM agenda_reminder_sent WHERE event_id = ? AND date = ? AND kind = ?');
  const mark = db.prepare('INSERT INTO agenda_reminder_sent(event_id, date, kind) VALUES (?,?,?)');
  for (const f of families) {
    const local = nowLocal(familyTimezone(db, f.id), now);
    const today = local.slice(0, 10), nowMin = minutes(local.slice(11, 16)), tomorrow = addDays(today, 1);
    const events = db.prepare(`SELECT * FROM agenda_event WHERE family_id = ? AND deleted_at IS NULL AND (remind_eve = 1 OR remind_hour = 1)
        AND start_date <= ? AND (until_date IS NULL OR until_date >= ?)`).all(f.id, tomorrow, today) as EventRow[];
    for (const ev of events) {
      const skips = skipsOf(db, ev.id);
      const due: { date: string; kind: 'eve' | 'hour' }[] = [];
      // Un rendez-vous sur plusieurs jours : rappels seulement avant le premier jour.
      const first = (d: string) => ev.repeat !== 'none' || d === ev.start_date;
      if (ev.remind_eve && nowMin >= minutes(EVE_REMINDER_TIME) && first(tomorrow) && occursOn(ev, tomorrow) && !skips.has(tomorrow)) due.push({ date: tomorrow, kind: 'eve' });
      if (ev.remind_hour && ev.start_time && first(today) && occursOn(ev, today) && !skips.has(today)) {
        const start = minutes(ev.start_time);
        if (nowMin >= start - 60 && nowMin < start) due.push({ date: today, kind: 'hour' });
      }
      for (const r of due) {
        if (done.get(ev.id, r.date, r.kind)) continue;
        db.transaction(() => {
          mark.run(ev.id, r.date, r.kind);
          for (const uid of recipients(db, ev)) {
            notify(db, uid, 'family_event', { event: 'agenda_reminder', when: r.kind, eventId: ev.id, title: ev.title,
              date: r.date, time: ev.start_time, place: ev.place }, `agenda:${ev.id}:${r.date}:${r.kind}`);
            sent++;
          }
        })();
      }
    }
  }
  return sent;
}

/** Peut ajouter des rendez-vous : un parent, ou un enfant de 9 ans et plus. */
export function canAddAgenda(db: DB, user: { id: number; role: 'parent' | 'child'; familyId: number }): boolean {
  if (user.role === 'parent') return true;
  const c = db.prepare('SELECT birth_date FROM user WHERE id = ?').get(user.id) as { birth_date: string | null } | undefined;
  if (!c?.birth_date) return false;
  return ageOn(c.birth_date, todayIn(familyTimezone(db, user.familyId))) >= AGENDA_MIN_AGE;
}
