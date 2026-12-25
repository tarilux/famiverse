import type { DB } from '../db.js';
import { countdowns, occursOn, skipsOf, type EventRow } from './agenda.js';
import { suggestPicto } from './pictos.js';

/**
 * Tableau du jour de la tablette (décisions de Papa des 9, 10 et 15 déc. 2026), vu par toute la famille sans connexion :
 * missions du jour par enfant avec des coches, repas, rendez-vous, comptes à rebours.
 * Jamais les oublis, les pénalités, l'humeur, ni les rendez-vous « Parents seulement ».
 */
const MOMENTS = ['morning', 'after_school', 'evening', 'bedtime'];
const COUNTDOWN_MAX = 3;

export interface BoardMission { title: Record<string, string>; picto: string | null; kind: 'mission' | 'habit'; state: 'todo' | 'waiting' | 'done'; optional: boolean; time: string | null;
  /** Moment de la journée (null = « Dans la journée ») : la tablette montre le moment en cours (décision de Papa, 17 déc. 2026). */
  moment: string | null }

export function dayBoard(db: DB, familyId: number, today: string, childIds: number[], withMeals: boolean) {
  const q = db.prepare(`SELECT o.title_snapshot, o.status, o.optional, t.kind, t.picto, t.moment AS day_moment, t.due_time, c.code AS category
    FROM occurrence o JOIN task t ON t.id = o.task_id LEFT JOIN category c ON c.id = t.category_id
    WHERE o.book_id IS NULL AND o.child_id = ? AND o.scheduled_date = ? AND o.status IN ('planned','submitted','validated','rejected') ORDER BY o.id`);
  const missions = childIds.map((id) => ({
    childId: id,
    missions: (q.all(id, today) as { title_snapshot: string; status: string; optional: number; kind: 'mission' | 'habit'; picto: string | null; category: string | null; day_moment: string | null; due_time: string | null }[])
      .sort((a, b) => rank(a) - rank(b) || (a.due_time ?? '99').localeCompare(b.due_time ?? '99'))
      .map((o): BoardMission => ({
        title: JSON.parse(o.title_snapshot) as Record<string, string>, picto: o.picto ?? suggestPicto(JSON.parse(o.title_snapshot), o.category), kind: o.kind, optional: o.optional === 1, time: o.due_time, moment: o.day_moment,
        // Une mission refusée est simplement « à faire » : le refus se voit seulement dans le profil de l'enfant.
        state: o.status === 'validated' ? 'done' : o.status === 'submitted' ? 'waiting' : 'todo',
      })),
  }));

  const meal = (slot: 'lunch' | 'dinner') => {
    const m = db.prepare(`SELECT m.text, r.title FROM meal_plan m LEFT JOIN recipe r ON r.id = m.recipe_id WHERE m.family_id = ? AND m.date = ? AND m.slot = ?`)
      .get(familyId, today, slot) as { text: string | null; title: string | null } | undefined;
    return m ? m.title ?? m.text : null;
  };

  const who = db.prepare(`SELECT u.first_name FROM agenda_event_person p JOIN user u ON u.id = p.user_id WHERE p.event_id = ? AND u.status = 'active' ORDER BY u.id`);
  const events = (db.prepare(`SELECT * FROM agenda_event WHERE family_id = ? AND deleted_at IS NULL AND parents_only = 0 AND start_date <= ?
      AND (until_date IS NULL OR until_date >= ?)`).all(familyId, today, today) as EventRow[])
    .filter((ev) => occursOn(ev, today) && !skipsOf(db, ev.id).has(today))
    .sort((a, b) => (a.start_time ?? '').localeCompare(b.start_time ?? '') || a.id - b.id)
    .map((ev) => ({ id: ev.id, title: ev.title, category: ev.category, place: ev.place,
      // Rendez-vous sur plusieurs jours : l'heure ne vaut que pour le premier jour.
      time: ev.end_date && today !== ev.start_date ? null : ev.start_time, endTime: ev.end_time,
      persons: (who.all(ev.id) as { first_name: string }[]).map((p) => p.first_name) }));

  const count = (l: 'fr' | 'ar') => countdowns(db, familyId, today, false, l).filter((c) => c.inDays > 0);
  const ar = new Map(count('ar').map((c) => [c.key, c.title]));
  return {
    missions, // Toujours un objet : une tablette restée sur l'ancienne page planterait avec null.
    meals: withMeals ? { lunch: meal('lunch'), dinner: meal('dinner') } : { lunch: null, dinner: null }, events,
    countdowns: count('fr').slice(0, COUNTDOWN_MAX).map((c) => ({ key: c.key, kind: c.kind, title: { fr: c.title, ar: ar.get(c.key) ?? c.title }, inDays: c.inDays })),
  };
}
const rank = (o: { day_moment: string | null }) => { const i = MOMENTS.indexOf(o.day_moment ?? ''); return i < 0 ? MOMENTS.length : i; };
