import type { DB } from '../db.js';
import { ageOn, bandForAge, todayIn } from './age.js';
import { audit } from './audit.js';
import { isoNow, nowLocal } from './dates.js';
import { balance, record } from './ledger.js';
import { notify, notifyParents } from './notify.js';
import { familyTimezone, getUser } from './profiles.js';

/** Délai de grâce après l'heure limite (décision de Papa : 48 heures). */
export const GRACE_HOURS = 48;

export type PenaltyStep = 'reminder' | 'warning' | 'coins' | 'parent';

/** Étape selon le rang de l'oubli dans le mois : rappel, avertissement, petite pénalité, intervention parentale. */
export function stepFor(rank: number): PenaltyStep {
  return rank === 1 ? 'reminder' : rank === 2 ? 'warning' : rank === 3 ? 'coins' : 'parent';
}

/**
 * Point de départ du délai de grâce : toujours minuit à la fin du jour de la mission, même si elle a une heure limite
 * (décision de Papa du 10 déc. 2026). L'heure limite reste affichée à l'enfant mais ne raccourcit pas le délai.
 */
export function deadlineLocal(o: { scheduled_date: string; due_at?: string | null }): string {
  return addMinutesLocal(`${o.scheduled_date}T00:00`, 24 * 60);
}

/** Ajoute des minutes à une date-heure locale 'AAAA-MM-JJTHH:MM' (calcul sur l'horloge locale). */
export function addMinutesLocal(local: string, minutes: number): string {
  return new Date(Date.parse(`${local}:00Z`) + minutes * 60_000).toISOString().slice(0, 16);
}

/** Petite pénalité (3e oubli) selon la tranche d'âge de l'enfant. */
export function penaltyCoinsFor(db: DB, childId: number): number {
  const u = getUser(db, childId);
  if (!u || !u.birth_date) return 0;
  const band = u.age_band_override ?? bandForAge(db, ageOn(u.birth_date, todayIn(familyTimezone(db, u.family_id))));
  const r = db.prepare('SELECT coins FROM penalty_amount WHERE age_band = ?').get(band) as { coins: number } | undefined;
  return r?.coins ?? 0;
}

interface Candidate {
  id: number; child_id: number; scheduled_date: string; due_at: string | null; status: string; title_snapshot: string; first_name: string;
}

/**
 * Repère les oublis : occurrences encore « à faire » (ou « à refaire ») 48 h après leur heure limite.
 * Ne compte jamais : missions dispensées, annulées, en attente de validation, validées ; tâches en pause ou archivées ;
 * jours de pause ; habitudes avec un objectif par semaine (tous les jours ne sont pas obligatoires) ; missions dont l'heure limite
 * précède la mise en service des pénalités. Idempotent. Renvoie le nombre de missions manquées.
 */
export function sweepMissed(db: DB, now = new Date()): number {
  const cfg = db.prepare('SELECT active_since FROM penalty_config WHERE id = 1').get() as { active_since: string } | undefined;
  if (!cfg) return 0;
  const families = db.prepare('SELECT id FROM family').all() as { id: number }[];
  let count = 0;
  for (const f of families) {
    const tz = familyTimezone(db, f.id);
    const nowL = nowLocal(tz, now);
    const sinceL = nowLocal(tz, new Date(cfg.active_since));
    // Les occurrences d'avant la mise en service (deux jours de marge pour l'heure limite) ne sont même pas examinées.
    const rows = db.prepare(`SELECT o.id, o.child_id, o.scheduled_date, o.due_at, o.status, o.title_snapshot, u.first_name
      FROM occurrence o JOIN task t ON t.id = o.task_id JOIN user u ON u.id = o.child_id
      WHERE t.family_id = ? AND o.status IN ('planned','rejected') AND t.status = 'active' AND u.status = 'active' AND u.guest_stay_id IS NULL
        AND NOT (t.kind = 'habit' AND t.weekly_target IS NOT NULL) AND o.optional = 0 AND t.counts_missed = 1
        AND NOT EXISTS (SELECT 1 FROM pause p JOIN pause_child pc ON pc.pause_id = p.id
          WHERE pc.child_id = o.child_id AND o.scheduled_date BETWEEN p.date_from AND p.date_to)
        AND o.scheduled_date >= date(?, '-2 days') AND o.scheduled_date <= ?
      ORDER BY o.scheduled_date, COALESCE(o.due_at, o.scheduled_date || 'T24:00'), o.id`)
      .all(f.id, sinceL.slice(0, 10), nowL.slice(0, 10)) as Candidate[];
    // Un seul oubli par enfant et par jour : les missions oubliées d'une même journée sont traitées ensemble.
    const days = new Map<string, Candidate[]>();
    for (const o of rows) {
      const dl = deadlineLocal(o);
      if (dl < sinceL) continue;                                   // avant la mise en service
      if (addMinutesLocal(dl, GRACE_HOURS * 60) > nowL) continue;  // délai de grâce pas encore écoulé
      const key = `${o.scheduled_date}|${o.child_id}`;
      days.set(key, [...(days.get(key) ?? []), o]);
    }
    // Missions facultatives non faites (décision de Papa du 9 déc. 2026) : jamais d'oubli ni de pénalité,
    // elles sont simplement classées « dispensées » une fois le délai de grâce passé.
    const optional = db.prepare(`SELECT o.id, o.scheduled_date, o.due_at, o.status FROM occurrence o JOIN task t ON t.id = o.task_id
      WHERE t.family_id = ? AND o.optional = 1 AND o.status IN ('planned','rejected') AND o.scheduled_date <= ?`).all(f.id, nowL.slice(0, 10)) as
      { id: number; scheduled_date: string; due_at: string | null; status: string }[];
    for (const o of optional) {
      if (addMinutesLocal(deadlineLocal(o), GRACE_HOURS * 60) > nowL) continue;
      db.prepare("UPDATE occurrence SET status = 'excused', decided_at = ? WHERE id = ?").run(isoNow(), o.id);
      db.prepare("INSERT INTO occurrence_event(occurrence_id, from_status, to_status, actor_id, note) VALUES (?, ?, 'excused', NULL, 'optional_not_done')").run(o.id, o.status);
    }
    // « L'oubli ne compte pas » (décision de Papa du 17 déc. 2026) : pas faite à la fin du délai de grâce → « Pas faite », sans oubli.
    const notCounted = db.prepare(`SELECT o.id, o.scheduled_date, o.due_at, o.status FROM occurrence o JOIN task t ON t.id = o.task_id
      WHERE t.family_id = ? AND t.counts_missed = 0 AND o.optional = 0 AND o.status IN ('planned','rejected') AND o.scheduled_date <= ?`).all(f.id, nowL.slice(0, 10)) as
      { id: number; scheduled_date: string; due_at: string | null; status: string }[];
    for (const o of notCounted) {
      if (addMinutesLocal(deadlineLocal(o), GRACE_HOURS * 60) > nowL) continue;
      db.prepare("UPDATE occurrence SET status = 'excused', decided_at = ? WHERE id = ?").run(isoNow(), o.id);
      db.prepare("INSERT INTO occurrence_event(occurrence_id, from_status, to_status, actor_id, note) VALUES (?, ?, 'excused', NULL, 'not_counted')").run(o.id, o.status);
    }
    for (const list of days.values()) {
      db.transaction(() => {
        for (const o of list) markMissed(db, f.id, o);
        // Décision de Papa (17 déc. 2026) : un oubli seulement si l'enfant a fait moins de la moitié de ses tâches obligatoires du jour.
        if (!halfDone(db, list[0].child_id, list[0].scheduled_date)) applyDayPenalty(db, f.id, list[0], list.length);
      })();
      count += list.length;
    }
  }
  return count;
}

/**
 * Au moins la moitié des tâches obligatoires du jour faites (signalées ou validées) ?
 * Obligatoires : tâches actives (pas en pause), dont l'oubli compte, ni facultatives, ni habitudes à objectif par semaine, ni annulées (confiées), ni dispensées.
 */
export function halfDone(db: DB, childId: number, date: string): boolean {
  const r = db.prepare(`SELECT COUNT(*) AS total, COALESCE(SUM(o.status IN ('submitted','validated')), 0) AS done
    FROM occurrence o JOIN task t ON t.id = o.task_id
    WHERE o.child_id = ? AND o.scheduled_date = ? AND o.optional = 0 AND t.counts_missed = 1 AND t.status = 'active' AND NOT (t.kind = 'habit' AND t.weekly_target IS NOT NULL)
      AND o.status NOT IN ('cancelled','excused')`).get(childId, date) as { total: number; done: number };
  return r.total > 0 && r.done * 2 >= r.total;
}

function markMissed(db: DB, familyId: number, o: Candidate): void {
  const at = isoNow();
  db.prepare("UPDATE occurrence SET status = 'missed', decided_at = ? WHERE id = ?").run(at, o.id);
  db.prepare("INSERT INTO occurrence_event(occurrence_id, from_status, to_status, actor_id, note) VALUES (?, ?, 'missed', NULL, 'grace_expired')").run(o.id, o.status);
  // Une proposition de délégation sans réponse n'a plus de sens.
  db.prepare("UPDATE occurrence_delegation SET status = 'cancelled', decided_at = ? WHERE occurrence_id = ? AND status = 'proposed'").run(at, o.id);
  audit(db, { familyId, actorId: null, action: 'occurrence.missed', entityType: 'occurrence', entityId: o.id });
}

/**
 * Un oubli pour la journée de cet enfant (décision de Papa du 8 déc. 2026). Si la journée a déjà été comptée
 * ou excusée (mission du même jour avec une autre heure limite), rien de plus.
 */
function applyDayPenalty(db: DB, familyId: number, o: Candidate, missed: number): void {
  if (db.prepare('SELECT 1 FROM penalty WHERE child_id = ? AND date = ?').get(o.child_id, o.scheduled_date)) return;
  const month = o.scheduled_date.slice(0, 7);
  const rank = (db.prepare("SELECT COUNT(*) AS n FROM penalty WHERE child_id = ? AND month = ? AND status <> 'cancelled'").get(o.child_id, month) as { n: number }).n + 1;
  const step = stepFor(rank);
  let planned = 0, taken = 0, entryId: number | null = null;
  if (step === 'coins') {
    planned = penaltyCoinsFor(db, o.child_id);
    taken = Math.min(planned, balance(db, o.child_id).coins);         // le solde ne devient jamais négatif
    entryId = record(db, { childId: o.child_id, currency: 'coins', direction: 'debit', amount: taken, sourceType: 'occurrence', sourceId: o.id, reason: 'penalty', actorId: null });
  }
  const r = db.prepare(`INSERT INTO penalty(occurrence_id, child_id, date, month, rank, step, coins_planned, coins_taken, ledger_entry_id, status)
    VALUES (?,?,?,?,?,?,?,?,?,?)`).run(o.id, o.child_id, o.scheduled_date, month, rank, step, planned, taken, entryId, step === 'parent' ? 'pending_parent' : 'done');
  const penaltyId = Number(r.lastInsertRowid);
  const payload = { penaltyId, occurrenceId: o.id, title: JSON.parse(o.title_snapshot), step, rank, coins: taken, others: missed - 1, childId: o.child_id, childName: o.first_name };
  notify(db, o.child_id, 'mission_missed', payload);
  // Les parents sont prévenus à partir de l'avertissement (2e oubli du mois).
  if (step !== 'reminder') notifyParents(db, familyId, 'mission_missed', payload);
}

/**
 * Un parent excuse un oubli : toute la journée de l'enfant est excusée (un oubli = une journée), l'oubli ne compte plus
 * et les pièces retirées sont rendues (mouvement de correction, l'original reste visible). Les oublis suivants gardent leur rang.
 */
export function cancelPenalty(db: DB, familyId: number, occurrenceId: number, actorId: number): void {
  const o = db.prepare('SELECT child_id, scheduled_date FROM occurrence WHERE id = ?').get(occurrenceId) as { child_id: number; scheduled_date: string };
  const at = isoNow();
  // Les autres missions oubliées du même jour (celle-ci est traitée par l'appelant).
  const others = db.prepare("SELECT id FROM occurrence WHERE child_id = ? AND scheduled_date = ? AND status = 'missed' AND id <> ?")
    .all(o.child_id, o.scheduled_date, occurrenceId) as { id: number }[];
  for (const x of others) {
    db.prepare("UPDATE occurrence SET status = 'excused', decided_at = ?, decided_by = ? WHERE id = ?").run(at, actorId, x.id);
    db.prepare("INSERT INTO occurrence_event(occurrence_id, from_status, to_status, actor_id, note) VALUES (?, 'missed', 'excused', ?, 'day_excused')").run(x.id, actorId);
  }
  const p = db.prepare("SELECT id, coins_taken, ledger_entry_id FROM penalty WHERE child_id = ? AND date = ? AND status <> 'cancelled'").get(o.child_id, o.scheduled_date) as
    { id: number; coins_taken: number; ledger_entry_id: number | null } | undefined;
  if (!p) return;
  if (p.ledger_entry_id && p.coins_taken > 0) {
    record(db, { childId: o.child_id, currency: 'coins', direction: 'credit', amount: p.coins_taken, sourceType: 'correction', correctsEntryId: p.ledger_entry_id, reason: 'penalty_cancelled', actorId });
  }
  db.prepare("UPDATE penalty SET status = 'cancelled', decided_by = ?, decided_at = ? WHERE id = ?").run(actorId, at, p.id);
  audit(db, { familyId, actorId, action: 'penalty.cancel', entityType: 'occurrence', entityId: occurrenceId, data: p.coins_taken ? { coins: p.coins_taken } : undefined });
}
