import type { DB } from '../db.js';
import { revokeAllSessions } from '../auth.js';
import { audit } from './audit.js';
import { addDays, isoNow, nowLocal } from './dates.js';
import { rescheduleTask } from './occurrences.js';
import { removePhoto } from './photos.js';
import { familyTimezone } from './profiles.js';
import type { PrintService } from './print/service.js';
import { guestTicket } from './print/tickets.js';

/** Séjour d'un enfant invité (et de son parent invité). */
export interface StayRow {
  id: number; family_id: number; child_id: number; parent_id: number | null; date_from: string; date_to: string;
  ticket: 'morning' | 'evening' | 'manual'; ticket_printed_at: string | null; purged_at: string | null; created_at: string;
  /** Ancienne colonne (avant 0037) : remplacée par guest_stay_child.model_child_id. */
  model_child_id: number | null;
}

/** Un enfant du séjour (un séjour peut en compter plusieurs, avec un seul parent invité — Papa, 20 déc. 2026). */
export interface StayChildRow { stay_id: number; child_id: number; model_child_id: number | null; ticket_printed_at: string | null; added_at: string }
export const stayChildren = (db: DB, stayId: number) =>
  db.prepare('SELECT * FROM guest_stay_child WHERE stay_id = ? ORDER BY added_at, child_id').all(stayId) as StayChildRow[];

/** Les invités restent un mois après leur départ, puis tout est effacé (décision de Papa, 19 déc. 2026). */
export const KEEP_DAYS = 30;
/** Heures de l'impression automatique du ticket de départ. */
export const TICKET_MORNING = '08:00';
export const TICKET_EVENING = '19:00';

export type StayState = 'upcoming' | 'active' | 'ended';
export const stayState = (s: Pick<StayRow, 'date_from' | 'date_to'>, today: string): StayState =>
  today < s.date_from ? 'upcoming' : today > s.date_to ? 'ended' : 'active';
export const purgeDate = (s: Pick<StayRow, 'date_to'>) => addDays(s.date_to, KEEP_DAYS + 1);

/** Le ticket doit-il sortir maintenant ? (matin du départ, ou veille au soir ; jamais avant l'arrivée ni après le départ) */
export function ticketDue(s: Pick<StayRow, 'date_from' | 'date_to' | 'ticket' | 'ticket_printed_at'>, nowL: string): boolean {
  if (s.ticket_printed_at || s.ticket === 'manual') return false;
  const today = nowL.slice(0, 10), hhmm = nowL.slice(11, 16);
  if (today < s.date_from || today > s.date_to) return false;
  if (s.ticket === 'morning') return today === s.date_to && hhmm >= TICKET_MORNING;
  // Veille au soir ; séjour d'un seul jour (ou soir manqué) : le matin du départ.
  if (today === addDays(s.date_to, -1)) return hhmm >= TICKET_EVENING;
  return today === s.date_to && hhmm >= TICKET_MORNING;
}

/** Un ticket par enfant (Papa, 20 déc. 2026). */
export function printGuestTicket(db: DB, print: PrintService, s: StayRow, childId: number, origin: 'manual' | 'auto', by: number | null): number {
  const job = print.enqueue({ familyId: s.family_id, kind: 'progress_ticket', childId, spec: guestTicket(db, childId, s), origin,
    requestedBy: by, payload: { guestStayId: s.id } });
  db.prepare('UPDATE guest_stay_child SET ticket_printed_at = ? WHERE stay_id = ? AND child_id = ?').run(isoNow(), s.id, childId);
  audit(db, { familyId: s.family_id, actorId: by, action: 'guest.ticket', entityType: 'guest_stay', entityId: s.id, data: { job, origin, childId } });
  return job;
}

/** Ouvre ou ferme les comptes invités selon les dates du séjour (fermés : invisibles partout, connexion impossible). */
export function syncStay(db: DB, s: StayRow, today: string): void {
  if (s.purged_at) return;
  const want = stayState(s, today) === 'active' ? 'active' : 'disabled';
  const users = db.prepare("SELECT id, status FROM user WHERE guest_stay_id = ? AND status <> 'archived'").all(s.id) as { id: number; status: string }[];
  for (const u of users) {
    if (u.status === want) continue;
    db.prepare('UPDATE user SET status = ?, updated_at = ? WHERE id = ?').run(want, isoNow(), u.id);
    if (want === 'disabled') revokeAllSessions(db, u.id);
  }
}

/**
 * Effacement d'un séjour : prénoms, photos, notifications et réglages disparaissent ; les comptes sont archivés.
 * Le registre des pièces et le journal ne s'effacent jamais (règle de sécurité de FAMIVERSE) : il n'y reste que des
 * montants, rattachés à un compte devenu anonyme (« Invité »).
 */
export function purgeStay(db: DB, dataDir: string, s: StayRow, actorId: number | null): void {
  db.transaction(() => {
    const users = db.prepare('SELECT id, role, photo_path, birth_date FROM user WHERE guest_stay_id = ?').all(s.id) as
      { id: number; role: string; photo_path: string | null; birth_date: string | null }[];
    for (const u of users) {
      removePhoto(dataDir, u.photo_path);
      revokeAllSessions(db, u.id);
      db.prepare(`UPDATE user SET first_name = 'Invité', first_name_ar = NULL, photo_path = NULL, photo_crop = NULL, avatar_key = NULL, character = NULL, show_character = 0, characters_saved = '[]',
          birth_date = CASE WHEN birth_date IS NULL THEN NULL ELSE substr(birth_date, 1, 4) || '-01-01' END, display_prefs = '{}',
          status = 'archived', archived_at = COALESCE(archived_at, ?), updated_at = ? WHERE id = ?`).run(isoNow(), isoNow(), u.id);
      db.prepare('DELETE FROM notification WHERE recipient_id = ?').run(u.id);
      db.prepare("DELETE FROM notification WHERE json_extract(payload, '$.childId') = ?").run(u.id);
      db.prepare('DELETE FROM user_permission WHERE user_id = ?').run(u.id);
    }
    // Missions et habitudes données seulement aux enfants de ce séjour : archivées.
    db.prepare(`UPDATE task SET status = 'archived', archived_at = COALESCE(archived_at, ?), updated_at = ? WHERE status <> 'archived'
        AND id IN (SELECT task_id FROM task_assignee WHERE child_id IN (SELECT child_id FROM guest_stay_child WHERE stay_id = ?))
        AND NOT EXISTS (SELECT 1 FROM task_assignee a WHERE a.task_id = task.id AND a.removed_at IS NULL
          AND a.child_id NOT IN (SELECT child_id FROM guest_stay_child WHERE stay_id = ?))`)
      .run(isoNow(), isoNow(), s.id, s.id);
    // L'enfant effacé quitte aussi les missions partagées : sinon il y reste caché et bloque leur modification.
    db.prepare(`UPDATE task_assignee SET removed_at = ? WHERE removed_at IS NULL
        AND child_id IN (SELECT id FROM user WHERE guest_stay_id = ?)`).run(isoNow(), s.id);
    db.prepare('UPDATE guest_stay SET purged_at = ? WHERE id = ?').run(isoNow(), s.id);
    audit(db, { familyId: s.family_id, actorId, action: 'guest.purge', entityType: 'guest_stay', entityId: s.id });
  })();
}

/**
 * L'invité reçoit les mêmes missions et habitudes que l'enfant modèle (décision de Papa, 19 déc. 2026), y compris
 * celles ajoutées pendant le séjour. Une mission que l'enfant modèle n'a plus est retirée à l'invité.
 * Les missions données directement à l'invité par un administrateur ne sont jamais touchées.
 */
export function syncGuestTasks(db: DB, s: StayRow, today: string): number {
  if (s.purged_at || stayState(s, today) === 'ended') return 0;
  let changes = 0;
  for (const c of stayChildren(db, s.id)) changes += syncChildTasks(db, s, c);
  return changes;
}

function syncChildTasks(db: DB, s: StayRow, c: StayChildRow): number {
  const has = db.prepare('SELECT removed_at FROM task_assignee WHERE task_id = ? AND child_id = ?');
  const wanted = c.model_child_id === null ? [] : (db.prepare(`SELECT a.task_id FROM task_assignee a JOIN task t ON t.id = a.task_id
      WHERE a.child_id = ? AND a.removed_at IS NULL AND t.status <> 'archived'`).all(c.model_child_id) as { task_id: number }[]).map((x) => x.task_id);
  const mirrored = new Set((db.prepare('SELECT task_id FROM guest_task WHERE child_id = ?').all(c.child_id) as { task_id: number }[]).map((x) => x.task_id));
  let changes = 0;
  const touched: number[] = [];
  db.transaction(() => {
    for (const taskId of wanted) {
      if (mirrored.has(taskId)) continue;
      const cur = has.get(taskId, c.child_id) as { removed_at: string | null } | undefined;
      if (cur && cur.removed_at === null) continue; // déjà donnée par un administrateur : on n'y touche pas
      db.prepare(`INSERT INTO task_assignee(task_id, child_id) VALUES (?, ?)
          ON CONFLICT(task_id, child_id) DO UPDATE SET removed_at = NULL, assigned_at = excluded.assigned_at`).run(taskId, c.child_id);
      db.prepare('INSERT OR IGNORE INTO guest_task(stay_id, child_id, task_id) VALUES (?, ?, ?)').run(s.id, c.child_id, taskId);
      touched.push(taskId); changes += 1;
    }
    for (const taskId of mirrored) {
      if (wanted.includes(taskId)) continue;
      db.prepare('UPDATE task_assignee SET removed_at = ? WHERE task_id = ? AND child_id = ? AND removed_at IS NULL').run(isoNow(), taskId, c.child_id);
      db.prepare('DELETE FROM guest_task WHERE child_id = ? AND task_id = ?').run(c.child_id, taskId);
      touched.push(taskId); changes += 1;
    }
  })();
  for (const taskId of touched) rescheduleTask(db, s.family_id, taskId);
  return changes;
}

/** Après une création ou une modification de mission : les invités de la famille suivent tout de suite. */
export function syncFamilyGuests(db: DB, familyId: number): void {
  const stays = db.prepare(`SELECT * FROM guest_stay WHERE family_id = ? AND purged_at IS NULL
      AND EXISTS (SELECT 1 FROM guest_stay_child c WHERE c.stay_id = guest_stay.id AND c.model_child_id IS NOT NULL)`).all(familyId) as StayRow[];
  if (!stays.length) return;
  const today = nowLocal(familyTimezone(db, familyId)).slice(0, 10);
  for (const s of stays) syncGuestTasks(db, s, today);
}

/** Chaque minute : ouverture et fermeture des comptes, ticket de départ, effacement un mois après. */
export function runGuests(db: DB, print: PrintService | null, dataDir: string, now = new Date()): void {
  const stays = db.prepare('SELECT * FROM guest_stay WHERE purged_at IS NULL').all() as StayRow[];
  for (const s of stays) {
    const nowL = nowLocal(familyTimezone(db, s.family_id), now);
    const today = nowL.slice(0, 10);
    if (today >= purgeDate(s)) { purgeStay(db, dataDir, s, null); continue; }
    syncStay(db, s, today);
    syncGuestTasks(db, s, today);
    if (!print) continue;
    for (const c of stayChildren(db, s.id)) {
      if (ticketDue({ ...s, ticket_printed_at: c.ticket_printed_at }, nowL)) printGuestTicket(db, print, s, c.child_id, 'auto', null);
    }
  }
}
