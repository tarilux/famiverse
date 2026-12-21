import type { DB } from '../db.js';
import { todayIn } from './age.js';
import { addDays, isoNow } from './dates.js';
import { ensureOccurrences, HORIZON_DAYS, isPaused, isSuspendedOn, type TaskRow } from './occurrences.js';
import { cancelPenalty } from './penalties.js';
import { familyTimezone } from './profiles.js';

interface Occ { id: number; child_id: number; scheduled_date: string; status: string }

/**
 * Applique une pause aux missions déjà créées. À appeler dans une transaction, une fois la pause enregistrée.
 * - à faire / à refaire : retirées (jours futurs intacts) ou annulées ;
 * - oublis déjà comptés : excusés, pièces rendues ;
 * - signalées terminées ou validées : jamais touchées, l'enfant garde ce qu'il a fait.
 */
export function applyPause(db: DB, familyId: number, childId: number, from: string, to: string, actorId: number, keep: number[] = []): void {
  const today = todayIn(familyTimezone(db, familyId));
  // Pause partielle : les tâches gardées ne sont pas touchées.
  const notKept = keep.length ? `AND task_id NOT IN (${keep.map(() => '?').join(',')})` : '';
  db.prepare(`DELETE FROM occurrence WHERE child_id = ? AND scheduled_date BETWEEN ? AND ? AND scheduled_date > ? AND status = 'planned' ${notKept}
      AND NOT EXISTS (SELECT 1 FROM occurrence_event e WHERE e.occurrence_id = occurrence.id)
      AND NOT EXISTS (SELECT 1 FROM occurrence_delegation d WHERE d.occurrence_id = occurrence.id OR d.new_occurrence_id = occurrence.id)`)
    .run(childId, from, to, today, ...keep);
  const rows = db.prepare(`SELECT id, child_id, scheduled_date, status FROM occurrence
    WHERE child_id = ? AND scheduled_date BETWEEN ? AND ? AND status IN ('planned','rejected','missed') ${notKept}`).all(childId, from, to, ...keep) as Occ[];
  const at = isoNow();
  const statusOf = db.prepare('SELECT status FROM occurrence WHERE id = ?');
  for (const o of rows) {
    const missed = o.status === 'missed';
    if (missed) {
      // Une autre mission du même jour a pu déjà excuser toute la journée.
      if ((statusOf.get(o.id) as { status: string }).status !== 'missed') continue;
      cancelPenalty(db, familyId, o.id, actorId);
    }
    const next = missed ? 'excused' : 'cancelled';
    db.prepare('UPDATE occurrence SET status = ?, decided_at = ?, decided_by = ? WHERE id = ?').run(next, at, actorId, o.id);
    db.prepare("INSERT INTO occurrence_event(occurrence_id, from_status, to_status, actor_id, note) VALUES (?, ?, ?, ?, 'pause')").run(o.id, o.status, next, actorId);
    db.prepare("UPDATE occurrence_delegation SET status = 'cancelled', decided_at = ?, decided_by = ? WHERE occurrence_id = ? AND status = 'proposed'").run(at, actorId, o.id);
  }
}

/**
 * Après la fin (ou la suppression) d'une pause : les missions d'aujourd'hui et des jours suivants reviennent.
 * Les jours passés ne reviennent jamais (ils deviendraient aussitôt des oublis).
 */
export function resumeAfterPause(db: DB, familyId: number, childIds: number[], actorId: number): void {
  const today = todayIn(familyTimezone(db, familyId));
  for (const childId of childIds) {
    const rows = db.prepare(`SELECT o.id, o.scheduled_date, o.task_id, o.delegation_id,
        (SELECT e.from_status FROM occurrence_event e WHERE e.occurrence_id = o.id ORDER BY e.id DESC LIMIT 1) AS prev
      FROM occurrence o WHERE o.child_id = ? AND o.scheduled_date >= ? AND o.status = 'cancelled'
        AND (SELECT e.note FROM occurrence_event e WHERE e.occurrence_id = o.id ORDER BY e.id DESC LIMIT 1) = 'pause'`)
      .all(childId, today) as { id: number; scheduled_date: string; task_id: number; delegation_id: number | null; prev: string }[];
    for (const o of rows) {
      if (isPaused(db, childId, o.scheduled_date, o.task_id)) continue; // couvert par une autre pause
      const t = db.prepare('SELECT * FROM task WHERE id = ?').get(o.task_id) as TaskRow;
      const assigned = o.delegation_id !== null
        || db.prepare('SELECT 1 FROM task_assignee WHERE task_id = ? AND child_id = ? AND removed_at IS NULL').get(o.task_id, childId) !== undefined;
      if (t.status === 'archived' || isSuspendedOn(t, o.scheduled_date) || !assigned) continue;
      db.prepare('UPDATE occurrence SET status = ?, decided_at = NULL, decided_by = NULL WHERE id = ?').run(o.prev, o.id);
      db.prepare("INSERT INTO occurrence_event(occurrence_id, from_status, to_status, actor_id, note) VALUES (?, 'cancelled', ?, ?, 'pause_ended')").run(o.id, o.prev, actorId);
    }
  }
  ensureOccurrences(db, familyId, today, addDays(today, HORIZON_DAYS));
}
