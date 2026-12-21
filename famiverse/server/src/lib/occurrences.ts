import type { DB } from '../db.js';
import { pauseCoversSql } from './pauseSql.js';
import { todayIn } from './age.js';
import { addDays, eachDay, isoWeekday, localDateOf } from './dates.js';
import { applyOptional } from './birthdays.js';
import { applyOffers } from './offers.js';
import { familyTimezone } from './profiles.js';

export type Recurrence = { type: 'once' } | { type: 'daily' } | { type: 'weekly'; days: number[] };

export interface TaskRow {
  id: number;
  family_id: number;
  kind: 'mission' | 'habit';
  title: string;
  coins: number;
  xp: number;
  recurrence: string;
  start_date: string;
  end_date: string | null;
  due_time: string | null;
  status: 'active' | 'suspended' | 'archived';
  suspended_until: string | null;
  created_at: string;
}

/**
 * Pièces d'une mission reçue par délégation (règles du cahier des charges, section 18) :
 * le double des pièces ; une mission sans pièce rapporte autant de pièces que d'XP. Plafond ×2, XP jamais doublés.
 */
export function delegatedCoins(coins: number, xp: number): number {
  return coins > 0 ? coins * 2 : xp;
}

/** Fenêtre de génération : pas plus de 31 jours en arrière ni de 62 jours en avance (planning mensuel). */
export const LOOKBACK_DAYS = 31;
export const HORIZON_DAYS = 62;

export function taskMatchesDate(t: Pick<TaskRow, 'recurrence' | 'start_date' | 'end_date'>, date: string): boolean {
  if (date < t.start_date) return false;
  if (t.end_date && date > t.end_date) return false;
  const r = JSON.parse(t.recurrence) as Recurrence;
  if (r.type === 'once') return date === t.start_date;
  if (r.type === 'daily') return true;
  return r.days.includes(isoWeekday(date));
}

export function isSuspendedOn(t: TaskRow, date: string): boolean {
  if (t.status !== 'suspended') return false;
  return !t.suspended_until || date <= t.suspended_until;
}

/** Cette tâche de l'enfant est-elle en pause ce jour-là ? (une pause partielle peut garder la tâche) */
export function isPaused(db: DB, childId: number, date: string, taskId: number): boolean {
  return (db.prepare(`SELECT ${pauseCoversSql('?', '?', '?')} AS x`).get(childId, date, taskId) as { x: number }).x === 1;
}

/**
 * Crée les occurrences manquantes (une par enfant attribué et par jour prévu) entre deux dates.
 * Idempotent : une occurrence existante n'est jamais modifiée ni dupliquée.
 * Les missions « une fois » sont toujours créées, même à une date passée.
 */
export function ensureOccurrences(db: DB, familyId: number, from: string, to: string, onlyTaskId?: number): number {
  const tz = familyTimezone(db, familyId);
  const today = todayIn(tz);
  const floor = addDays(today, -LOOKBACK_DAYS);
  const ceil = addDays(today, HORIZON_DAYS);
  const tasks = db.prepare(
    `SELECT * FROM task WHERE family_id = ? AND status <> 'archived' ${onlyTaskId ? 'AND id = ?' : ''}`,
  ).all(...(onlyTaskId ? [familyId, onlyTaskId] : [familyId])) as TaskRow[];
  if (!tasks.length) return 0;

  const assignees = db.prepare(
    `SELECT a.child_id FROM task_assignee a JOIN user u ON u.id = a.child_id
     WHERE a.task_id = ? AND a.removed_at IS NULL AND u.status = 'active'`,
  );
  const exceptions = db.prepare('SELECT child_id, date, kind, postponed_to FROM task_exception WHERE task_id = ?');
  // Périodes de pause qui touchent la fenêtre demandée (aucune mission ces jours-là).
  const pauses = (db.prepare(`SELECT p.id, c.child_id, p.date_from, p.date_to FROM pause p JOIN pause_child c ON c.pause_id = p.id WHERE p.family_id = ?`)
    .all(familyId) as { id: number; child_id: number; date_from: string; date_to: string }[])
    .map((p) => ({ ...p, keep: new Set((db.prepare('SELECT task_id FROM pause_keep WHERE pause_id = ?').all(p.id) as { task_id: number }[]).map((k) => k.task_id)) }));
  const insert = db.prepare(
    `INSERT OR IGNORE INTO occurrence(task_id, child_id, scheduled_date, due_at, title_snapshot, coins_planned, xp_planned)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  );

  let created = 0;
  db.transaction(() => {
    for (const t of tasks) {
      const r = JSON.parse(t.recurrence) as Recurrence;
      const kids = (assignees.all(t.id) as { child_id: number }[]).map((x) => x.child_id);
      if (!kids.length) continue;
      const exc = exceptions.all(t.id) as { child_id: number | null; date: string; kind: string; postponed_to: string | null }[];

      let dates: string[];
      if (r.type === 'once') {
        dates = from <= t.start_date && t.start_date <= to ? [t.start_date] : [];
      } else {
        // Une tâche récurrente commence au plus tôt le jour de sa création (pas de rattrapage avant).
        const createdLocal = localDateOf(t.created_at, tz);
        const start = [from, floor, t.start_date, createdLocal].sort().at(-1)!;
        const end = [to, ceil, t.end_date ?? to].sort()[0];
        dates = start <= end ? eachDay(start, end).filter((d) => taskMatchesDate(t, d)) : [];
      }

      for (const child of kids) {
        const mine = exc.filter((e) => e.child_id === null || e.child_id === child);
        const finalDates = new Set<string>();
        for (const d of dates) {
          if (isSuspendedOn(t, d)) continue;
          const e = mine.find((x) => x.date === d);
          if (!e) finalDates.add(d);
          else if (e.kind === 'postpone' && e.postponed_to) finalDates.add(e.postponed_to);
        }
        // Reports arrivant dans la fenêtre depuis une date hors fenêtre
        for (const e of mine) {
          if (e.kind === 'postpone' && e.postponed_to && e.postponed_to >= from && e.postponed_to <= to && taskMatchesDate(t, e.date)) {
            finalDates.add(e.postponed_to);
          }
        }
        for (const d of finalDates) {
          if (pauses.some((p) => p.child_id === child && p.date_from <= d && d <= p.date_to && !p.keep.has(t.id))) continue;
          const due = t.due_time ? `${d}T${t.due_time}` : null;
          created += insert.run(t.id, child, d, due, t.title, t.coins, t.xp).changes;
        }
      }
    }
    // Offres « pièces multipliées » : les nouvelles missions de la période reçoivent leur bonus.
    if (created) applyOffers(db, familyId, from, to);
    // Missions facultatives (mission facultative, jour d'anniversaire de l'enfant).
    applyOptional(db, familyId, from);
  })();
  return created;
}

/**
 * Après une modification d'une tâche (récurrence, enfants, suspension, archivage) :
 * les occurrences futures encore intactes sont retirées puis recréées selon les nouvelles règles.
 * Celles d'aujourd'hui sont annulées si la tâche n'est plus prévue. Rien d'entamé n'est touché.
 */
export function rescheduleTask(db: DB, familyId: number, taskId: number): void {
  const tz = familyTimezone(db, familyId);
  const today = todayIn(tz);
  const t = db.prepare('SELECT * FROM task WHERE id = ?').get(taskId) as TaskRow;
  db.transaction(() => {
    db.prepare(
      `DELETE FROM occurrence WHERE task_id = ? AND status = 'planned' AND scheduled_date > ?
         AND NOT EXISTS (SELECT 1 FROM occurrence_event e WHERE e.occurrence_id = occurrence.id)`,
    ).run(taskId, today);
    // Aujourd'hui : on annule si l'enfant n'est plus concerné, si la tâche n'est plus prévue ce jour-là
    // (pause, archivage, changement de jours) ou si une exception (jour sauté, repos, report) le concerne.
    const todays = db.prepare(`SELECT id, child_id, delegation_id FROM occurrence WHERE task_id = ? AND scheduled_date = ? AND status = 'planned'`)
      .all(taskId, today) as { id: number; child_id: number; delegation_id: number | null }[];
    const assigned = new Set((db.prepare('SELECT child_id FROM task_assignee WHERE task_id = ? AND removed_at IS NULL').all(taskId) as { child_id: number }[]).map((x) => x.child_id));
    const todayExc = db.prepare('SELECT child_id FROM task_exception WHERE task_id = ? AND date = ?').all(taskId, today) as { child_id: number | null }[];
    const stillToday = t.status !== 'archived' && !isSuspendedOn(t, today) && taskMatchesDate(t, today);
    for (const o of todays) {
      const excepted = todayExc.some((e) => e.child_id === null || e.child_id === o.child_id);
      const postponedHere = (db.prepare("SELECT 1 FROM task_exception WHERE task_id = ? AND kind = 'postpone' AND postponed_to = ? AND (child_id IS NULL OR child_id = ?)").get(taskId, today, o.child_id)) !== undefined;
      // Une mission reçue par délégation appartient à un enfant qui n'est pas forcément attribué à la tâche : on la garde.
      const notAssigned = !assigned.has(o.child_id) && o.delegation_id === null;
      if ((!stillToday && !postponedHere) || excepted || notAssigned) {
        db.prepare(`UPDATE occurrence SET status = 'cancelled', decided_at = ? WHERE id = ?`).run(new Date().toISOString().replace(/\.\d{3}Z$/, 'Z'), o.id);
        db.prepare(`INSERT INTO occurrence_event(occurrence_id, from_status, to_status, note) VALUES (?, 'planned', 'cancelled', 'task_changed')`).run(o.id);
      }
    }
    // Reprise le jour même : les occurrences d'aujourd'hui annulées automatiquement redeviennent « à faire ».
    if (stillToday || db.prepare("SELECT 1 FROM task_exception WHERE task_id = ? AND kind = 'postpone' AND postponed_to = ?").get(taskId, today)) {
      const auto = db.prepare(`SELECT o.id, o.child_id FROM occurrence o WHERE o.task_id = ? AND o.scheduled_date = ? AND o.status = 'cancelled'
        AND (SELECT e.note FROM occurrence_event e WHERE e.occurrence_id = o.id ORDER BY e.id DESC LIMIT 1) = 'task_changed'`).all(taskId, today) as { id: number; child_id: number }[];
      for (const o of auto) {
        if (!assigned.has(o.child_id) || todayExc.some((e) => e.child_id === null || e.child_id === o.child_id) || isPaused(db, o.child_id, today, taskId)) continue;
        db.prepare(`UPDATE occurrence SET status = 'planned', decided_at = NULL WHERE id = ?`).run(o.id);
        db.prepare(`INSERT INTO occurrence_event(occurrence_id, from_status, to_status, note) VALUES (?, 'cancelled', 'planned', 'task_resumed')`).run(o.id);
      }
    }
    // Les valeurs (titre, pièces, XP) des occurrences non validées à partir d'aujourd'hui suivent la tâche
    // (mission reçue par délégation : pièces doublées, ou autant de pièces que d'XP si la mission n'a pas de pièces).
    db.prepare(
      `UPDATE occurrence SET title_snapshot = ?, xp_planned = ?,
         coins_planned = CASE WHEN delegation_id IS NULL THEN ? ELSE ? END,
         due_at = CASE WHEN ? IS NULL THEN NULL ELSE scheduled_date || 'T' || ? END
       WHERE task_id = ? AND scheduled_date >= ? AND status IN ('planned','submitted','rejected')`,
    ).run(t.title, t.xp, t.coins, delegatedCoins(t.coins, t.xp), t.due_time, t.due_time, taskId, today);
  })();
  if (t.status !== 'archived') ensureOccurrences(db, familyId, today, addDays(today, HORIZON_DAYS), taskId);
  // Les pièces viennent d'être remises aux valeurs de la tâche : on réapplique les offres en cours.
  applyOffers(db, familyId, today);
  applyOptional(db, familyId, today);
}
