/** Outils de dates calendaires (AAAA-MM-JJ), indépendants du fuseau du serveur. */

export function addDays(date: string, n: number): string {
  const d = new Date(`${date}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** Jour de la semaine ISO : 1 = lundi … 7 = dimanche. */
export function isoWeekday(date: string): number {
  const d = new Date(`${date}T12:00:00Z`).getUTCDay();
  return d === 0 ? 7 : d;
}

export function eachDay(from: string, to: string): string[] {
  const out: string[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) out.push(d);
  return out;
}

/** Date et heure locales de la famille : 'AAAA-MM-JJTHH:MM'. */
export function nowLocal(timezone: string, now = new Date()): string {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', {
      timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
    }).formatToParts(now).map((x) => [x.type, x.value]),
  );
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`;
}

/** Convertit un instant UTC (ISO) en date locale de la famille. */
export function localDateOf(isoUtc: string, timezone: string): string {
  return nowLocal(timezone, new Date(isoUtc)).slice(0, 10);
}

export const isoNow = () => new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');

/** Instant UTC (ISO) du début (minuit) d'un jour local de la famille. */
export function localMidnightUtc(date: string, timezone: string): string {
  const guess = Date.parse(`${date}T00:00:00Z`);
  const offset = Date.parse(`${nowLocal(timezone, new Date(guess))}:00Z`) - guess;
  return new Date(guess - offset).toISOString().replace(/\.\d{3}Z$/, 'Z');
}
