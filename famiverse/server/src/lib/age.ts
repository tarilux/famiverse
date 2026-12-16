import type { DB } from '../db.js';

/** Date du jour (AAAA-MM-JJ) dans le fuseau de la famille. */
export function todayIn(timezone: string, now = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}

/** Âge en années révolues ; l'anniversaire du 29 février compte le 1er mars les années non bissextiles. */
export function ageOn(birthDate: string, today: string): number {
  const [by, bm, bd] = birthDate.split('-').map(Number);
  const [ty, tm, td] = today.split('-').map(Number);
  let age = ty - by;
  if (tm < bm || (tm === bm && td < bd)) age -= 1;
  return Math.max(0, age);
}

export interface AgeBand { code: string; min_age: number; max_age: number }

const bandsCache = new WeakMap<DB, AgeBand[]>();
export function ageBands(db: DB): AgeBand[] {
  let bands = bandsCache.get(db);
  if (!bands) {
    bands = db.prepare('SELECT code, min_age, max_age FROM age_band ORDER BY sort').all() as AgeBand[];
    bandsCache.set(db, bands);
  }
  return bands;
}

/** Tranche calculée automatiquement ; en dehors de 3–17 ans, on prend la tranche la plus proche. */
export function bandForAge(db: DB, age: number): string {
  const bands = ageBands(db);
  const found = bands.find((b) => age >= b.min_age && age <= b.max_age);
  if (found) return found.code;
  return age < bands[0].min_age ? bands[0].code : bands[bands.length - 1].code;
}
