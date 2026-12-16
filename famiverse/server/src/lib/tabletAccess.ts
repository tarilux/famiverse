import crypto from 'node:crypto';
import type { DB } from '../db.js';
import { addDays, isoNow, isoWeekday, localMidnightUtc, nowLocal } from './dates.js';

/**
 * Heures de connexion des enfants sur la tablette de la maison (décisions de Papa du 15 déc. 2026) :
 * - lundi à jeudi : 19 h – 21 h ;
 * - vendredi, samedi, dimanche, vacances, jours fériés et veilles de jours fériés : 18 h – 22 h ;
 * - un parent peut ouvrir l'accès plus longtemps, pour aujourd'hui seulement.
 * Ne concerne ni les parents, ni les téléphones. Le tableau du jour reste visible par tous.
 */
export const WEEK = { from: '19:00', to: '21:00' };
export const FREE = { from: '18:00', to: '22:00' };
export type DayReason = 'week' | 'weekend' | 'vacation' | 'holiday' | 'holiday_eve';

export const hashTvCode = (code: string) => crypto.createHash('sha256').update(code.replace(/[^A-Z0-9]/gi, '').toUpperCase()).digest('hex');

/** Écran relié qui envoie son code (« Authorization: TV <code> ») : undefined sans code, null si le code n'est plus valable. */
export function screenOf(db: DB, authorization: string | undefined): { id: number; familyId: number } | null | undefined {
  const m = /^TV\s+([A-Za-z0-9-]{8,40})$/.exec(authorization ?? '');
  if (!m) return undefined;
  return (db.prepare('SELECT id, family_id AS familyId FROM tv_device WHERE token_hash = ? AND revoked_at IS NULL').get(hashTvCode(m[1])) as
    { id: number; familyId: number } | undefined) ?? null;
}

export function dayHours(db: DB, familyId: number, date: string): { from: string; to: string; reason: DayReason } {
  const off = (d: string, kinds: string) => db.prepare(`SELECT 1 FROM calendar_off_period WHERE family_id = ? AND kind IN (${kinds}) AND start_date <= ? AND end_date >= ?`).get(familyId, d, d) !== undefined;
  const reason: DayReason = off(date, "'public_holiday'") ? 'holiday'
    : off(date, "'school_holiday','family_off'") ? 'vacation'
      : off(addDays(date, 1), "'public_holiday'") ? 'holiday_eve'
        : isoWeekday(date) >= 5 ? 'weekend' : 'week';
  return { ...(reason === 'week' ? WEEK : FREE), reason };
}

const timezoneOf = (db: DB, familyId: number) => (db.prepare('SELECT timezone FROM family WHERE id = ?').get(familyId) as { timezone: string }).timezone;
const extras = (db: DB, familyId: number): Record<string, string> => {
  const r = db.prepare("SELECT value FROM setting WHERE family_id = ? AND key = 'tablet_extra'").get(familyId) as { value: string } | undefined;
  return r ? JSON.parse(r.value) as Record<string, string> : {};
};

export interface Access {
  allowed: boolean;
  /** Fin de l'accès en cours : instant, heure locale et secondes restantes. */
  untilMs: number | null; until: string | null; secondsLeft: number;
  /** Ouvert plus longtemps par un parent. */
  extra: boolean;
  /** Prochaine ouverture si fermé (aujourd'hui ou demain). */
  next: { today: boolean; from: string; to: string } | null;
}

export function childAccess(db: DB, familyId: number, childId: number, now = Date.now()): Access {
  const tz = timezoneOf(db, familyId);
  const today = nowLocal(tz, new Date(now)).slice(0, 10);
  const at = (hm: string) => Date.parse(localMidnightUtc(today, tz)) + (Number(hm.slice(0, 2)) * 60 + Number(hm.slice(3))) * 60_000;
  const h = dayHours(db, familyId, today);
  const from = at(h.from), to = at(h.to);
  const bonus = Date.parse(extras(db, familyId)[childId] ?? '') || 0;
  let until: number | null = now >= from && now < to ? to : null;
  const extra = bonus > now && bonus > (until ?? 0);
  if (extra) until = bonus >= from && now < to ? Math.max(bonus, to) : bonus; // l'exception rejoint les heures normales
  if (until !== null) return { allowed: true, untilMs: until, until: nowLocal(tz, new Date(until)).slice(11), secondsLeft: Math.ceil((until - now) / 1000), extra, next: null };
  const t = dayHours(db, familyId, addDays(today, 1));
  return { allowed: false, untilMs: null, until: null, secondsLeft: 0, extra: false,
    next: now < from ? { today: true, from: h.from, to: h.to } : { today: false, from: t.from, to: t.to } };
}

/** Un parent ouvre l'accès plus longtemps (+30 min, +1 h, toute la journée) ou annule. Jamais au-delà d'aujourd'hui. */
export function setExtra(db: DB, familyId: number, childIds: number[], mode: 'm30' | 'h1' | 'day' | 'off', now = Date.now()): void {
  const tz = timezoneOf(db, familyId);
  const endOfDay = Date.parse(localMidnightUtc(addDays(nowLocal(tz, new Date(now)).slice(0, 10), 1), tz)) - 60_000; // 23:59
  const all = Object.fromEntries(Object.entries(extras(db, familyId)).filter(([, v]) => Date.parse(v) > now)); // les exceptions passées disparaissent
  for (const id of childIds) {
    if (mode === 'off') { delete all[id]; continue; }
    const start = childAccess(db, familyId, id, now).untilMs ?? now; // déjà ouvert : on prolonge
    const end = mode === 'day' ? endOfDay : Math.min(endOfDay, start + (mode === 'h1' ? 60 : 30) * 60_000);
    all[id] = new Date(end).toISOString();
  }
  db.prepare(`INSERT INTO setting(family_id, key, value, updated_at) VALUES (?, 'tablet_extra', ?, ?)
    ON CONFLICT(family_id, key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`).run(familyId, JSON.stringify(all), isoNow());
}
