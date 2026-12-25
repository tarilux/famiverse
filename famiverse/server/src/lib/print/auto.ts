import type { DB } from '../../db.js';
import { audit } from '../audit.js';
import { isoNow, isoWeekday, nowLocal } from '../dates.js';
import { ensureOccurrences } from '../occurrences.js';
import { familyTimezone } from '../profiles.js';
import type { PrintService } from './service.js';
import { dayOccurrences, missionTicket } from './tickets.js';

export interface AutoPrintConfig {
  time: string;                 // 'HH:MM'
  weekdays: number[];           // 1 = lundi … 7 = dimanche
  skip_school_holidays: boolean;
  skip_public_holidays: boolean;
}
export const DEFAULT_AUTO: AutoPrintConfig = { time: '16:15', weekdays: [1, 2, 3, 4, 5], skip_school_holidays: true, skip_public_holidays: true };

/** Passé ce délai après l'heure prévue (serveur arrêté, par exemple), le ticket du jour n'est plus imprimé. */
export const CATCH_UP_MINUTES = 120;

export function autoConfig(db: DB): { enabled: boolean; config: AutoPrintConfig; lastRunAt: string | null } {
  const r = db.prepare("SELECT enabled, config, last_run_at FROM scheduled_job WHERE code = 'auto_print'").get() as
    { enabled: number; config: string; last_run_at: string | null };
  return { enabled: r.enabled === 1, config: { ...DEFAULT_AUTO, ...(JSON.parse(r.config) as Partial<AutoPrintConfig>) }, lastRunAt: r.last_run_at };
}

const minutes = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));

/** Raison pour laquelle ce jour n'a pas d'impression automatique (null = jour d'impression). */
export function offReason(db: DB, familyId: number, date: string, cfg: AutoPrintConfig): string | null {
  if (!cfg.weekdays.includes(isoWeekday(date))) return 'weekday';
  const periods = db.prepare('SELECT kind FROM calendar_off_period WHERE family_id = ? AND start_date <= ? AND end_date >= ?').all(familyId, date, date) as { kind: string }[];
  if (cfg.skip_public_holidays && periods.some((p) => p.kind === 'public_holiday')) return 'public_holiday';
  if (cfg.skip_school_holidays && periods.some((p) => p.kind === 'school_holiday')) return 'school_holiday';
  if (periods.some((p) => p.kind === 'family_off')) return 'family_off';
  return null;
}

/**
 * Impression automatique (appelée chaque minute) : à l'heure prévue, un ticket par enfant ayant des missions ce jour-là,
 * aucun ticket pour un enfant sans mission, rien les jours exclus. Une seule fois par jour et par famille.
 */
export function runAutoPrint(db: DB, service: PrintService, now = new Date()): { familyId: number; date: string; outcome: string; jobs: number[] }[] {
  const { enabled, config } = autoConfig(db);
  if (!enabled) return [];
  const results: { familyId: number; date: string; outcome: string; jobs: number[] }[] = [];
  for (const { id: familyId } of db.prepare('SELECT id FROM family').all() as { id: number }[]) {
    const local = nowLocal(familyTimezone(db, familyId), now);
    const date = local.slice(0, 10), t = minutes(local.slice(11, 16)), start = minutes(config.time);
    if (t < start || t > start + CATCH_UP_MINUTES) continue;
    const done = db.prepare(`SELECT 1 FROM job_run WHERE job_code = 'auto_print' AND json_extract(details, '$.familyId') = ?
        AND json_extract(details, '$.date') = ?`).get(familyId, date);
    if (done) continue;

    const reason = offReason(db, familyId, date, config);
    const jobs: number[] = [];
    const children: number[] = [];
    if (!reason) {
      ensureOccurrences(db, familyId, date, date);
      const kids = db.prepare("SELECT id FROM user WHERE family_id = ? AND role = 'child' AND status = 'active' ORDER BY id").all(familyId) as { id: number }[];
      for (const k of kids) {
        if (!dayOccurrences(db, k.id, date).length) continue; // pas de mission : pas de ticket
        jobs.push(service.enqueue({ familyId, kind: 'mission_ticket', childId: k.id, spec: missionTicket(db, k.id, { date, dataDir: service.dataDir }), origin: 'auto', requestedBy: null, payload: { date } }));
        children.push(k.id);
      }
    }
    const outcome = reason ? 'skipped' : jobs.length ? 'success' : 'skipped';
    db.prepare("INSERT INTO job_run(job_code, finished_at, outcome, details) VALUES ('auto_print', ?, ?, ?)")
      .run(isoNow(), outcome, JSON.stringify({ familyId, date, reason: reason ?? (jobs.length ? null : 'no_missions'), jobs, children }));
    db.prepare("UPDATE scheduled_job SET last_run_at = ? WHERE code = 'auto_print'").run(isoNow());
    if (jobs.length) audit(db, { familyId, actorId: null, action: 'print.auto', entityType: 'family', entityId: familyId, data: { date, jobs, children } });
    results.push({ familyId, date, outcome, jobs });
  }
  return results;
}
