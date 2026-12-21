import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AppContext } from '../app.js';
import { requireUser, type SessionUser } from '../auth.js';
import { todayIn } from '../lib/age.js';
import {
  AGENDA_MIN_AGE, birthdaysBetween, canAddAgenda, countdowns, MAX_RANGE_DAYS, occurrencesBetween, occursOn, skipsOf, type EventRow,
} from '../lib/agenda.js';
import { audit } from '../lib/audit.js';
import { addDays, isoNow } from '../lib/dates.js';
import { AppError, badRequest, forbidden, notFound } from '../lib/errors.js';
import { familyTimezone } from '../lib/profiles.js';

const DateStr = z.string().regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine((s) => !Number.isNaN(Date.parse(`${s}T00:00:00Z`)) && new Date(`${s}T00:00:00Z`).toISOString().startsWith(s));
const TimeStr = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
const IdParam = z.object({ id: z.coerce.number().int().positive() });
const opt = (s: string | null | undefined) => (s && s.trim() ? s.trim() : null);

const EventBody = z.object({
  title: z.string().trim().min(1).max(80),
  category: z.enum(['health', 'school', 'sport', 'outing', 'other']),
  place: z.string().max(80).nullable().optional(),
  note: z.string().max(300).nullable().optional(),
  date: DateStr,
  startTime: TimeStr.nullable().optional(),
  endTime: TimeStr.nullable().optional(),
  repeat: z.enum(['none', 'weekly', 'monthly']),
  weekdays: z.array(z.number().int().min(1).max(7)).min(1).max(7).optional(),
  until: DateStr.nullable().optional(),
  endDate: DateStr.nullable().optional(),   // « une fois » sur plusieurs jours (décision du 11 déc. 2026)
  remindEve: z.boolean(),
  remindHour: z.boolean(),
  countdown: z.boolean(),
  parentsOnly: z.boolean(),
  personIds: z.array(z.number().int().positive()).min(1).max(20),
}).strict()
  .refine((b) => !b.endTime || (b.startTime && b.endTime > b.startTime), { message: 'agenda.end_before_start', path: ['endTime'] })
  .refine((b) => !b.remindHour || b.startTime, { message: 'agenda.hour_needs_time', path: ['remindHour'] })
  .refine((b) => (b.repeat === 'weekly') === (b.weekdays !== undefined && b.weekdays.length > 0), { message: 'agenda.weekdays', path: ['weekdays'] })
  .refine((b) => !b.until || (b.repeat !== 'none' && b.until >= b.date), { message: 'agenda.until', path: ['until'] })
  .refine((b) => !b.endDate || (b.repeat === 'none' && b.endDate > b.date && b.endDate <= addDays(b.date, 90) && !b.endTime), { message: 'agenda.end_date', path: ['endDate'] });
type EventBody = z.infer<typeof EventBody>;

/**
 * Agenda partagé (décisions de Papa du 10 déc. 2026) : rendez-vous des parents et des enfants de 9 ans et plus ;
 * modifiés par leur auteur ou un parent ; « Parents seulement » invisible pour les enfants ; anniversaires, vacances,
 * pauses et fins d'offres montrés en lecture seule ; comptes à rebours.
 */
export async function agendaRoutes(app: FastifyInstance, { db }: AppContext): Promise<void> {
  const today = (u: SessionUser) => todayIn(familyTimezone(db, u.familyId));
  const names = (familyId: number) => new Map((db.prepare('SELECT id, first_name FROM user WHERE family_id = ?').all(familyId) as { id: number; first_name: string }[])
    .map((r) => [r.id, r.first_name]));
  const persons = (eventId: number) => (db.prepare('SELECT user_id FROM agenda_event_person WHERE event_id = ? ORDER BY user_id').all(eventId) as { user_id: number }[]).map((r) => r.user_id);
  const canEdit = (u: SessionUser, ev: EventRow) => u.role === 'parent' || ev.created_by === u.id;

  const getEvent = (u: SessionUser, id: number): EventRow => {
    const ev = db.prepare('SELECT * FROM agenda_event WHERE id = ? AND family_id = ? AND deleted_at IS NULL').get(id, u.familyId) as EventRow | undefined;
    // Un enfant ne voit pas qu'un rendez-vous « Parents seulement » existe.
    if (!ev || (ev.parents_only && u.role !== 'parent')) throw notFound('agenda.not_found');
    return ev;
  };
  const dto = (u: SessionUser, ev: EventRow, who: Map<number, string>) => ({
    id: ev.id, title: ev.title, category: ev.category, place: ev.place, note: ev.note, date: ev.start_date,
    startTime: ev.start_time, endTime: ev.end_time, repeat: ev.repeat, weekdays: ev.weekdays ? JSON.parse(ev.weekdays) as number[] : null,
    until: ev.until_date, endDate: ev.end_date ?? null, remindEve: ev.remind_eve === 1, remindHour: ev.remind_hour === 1, countdown: ev.countdown === 1,
    parentsOnly: ev.parents_only === 1, persons: persons(ev.id).map((id) => ({ id, name: who.get(id) ?? '' })),
    createdBy: { id: ev.created_by, name: who.get(ev.created_by) ?? '' }, canEdit: canEdit(u, ev),
  });

  const checkBody = (u: SessionUser, b: EventBody) => {
    if (b.parentsOnly && u.role !== 'parent') throw forbidden();
    const ids = [...new Set(b.personIds)];
    const ok = db.prepare(`SELECT COUNT(*) n FROM user WHERE family_id = ? AND status = 'active' AND id IN (${ids.map(() => '?').join(',')})`)
      .get(u.familyId, ...ids) as { n: number };
    if (ok.n !== ids.length) throw badRequest('agenda.bad_person');
    return ids;
  };
  const values = (b: EventBody) => [b.title, b.category, opt(b.place), opt(b.note), b.date, b.startTime ?? null, b.endTime ?? null, b.repeat,
    b.repeat === 'weekly' ? JSON.stringify([...new Set(b.weekdays)].sort()) : null, b.repeat === 'none' ? null : (b.until ?? null),
    b.repeat === 'none' ? (b.endDate ?? null) : null,
    b.remindEve ? 1 : 0, b.remindHour ? 1 : 0, b.countdown ? 1 : 0, b.parentsOnly ? 1 : 0];
  const setPersons = (eventId: number, ids: number[]) => {
    db.prepare('DELETE FROM agenda_event_person WHERE event_id = ?').run(eventId);
    const ins = db.prepare('INSERT INTO agenda_event_person(event_id, user_id) VALUES (?,?)');
    for (const id of ids) ins.run(eventId, id);
  };

  /** Une page de l'agenda (au plus 2 mois) : rendez-vous + ce qui existe déjà dans FAMIVERSE. */
  app.get('/api/agenda', async (req) => {
    const u = requireUser(req);
    const t = today(u);
    const q = z.object({ from: DateStr.optional(), to: DateStr.optional() }).parse(req.query);
    const from = q.from ?? t, to = q.to ?? addDays(from, 30);
    if (to < from || to > addDays(from, MAX_RANGE_DAYS)) throw badRequest('agenda.bad_range');
    const who = names(u.familyId);
    const rows = db.prepare(`SELECT * FROM agenda_event WHERE family_id = ? AND deleted_at IS NULL AND start_date <= ?
        AND (until_date IS NULL OR until_date >= ?) ${u.role === 'parent' ? '' : 'AND parents_only = 0'}`).all(u.familyId, to, from) as EventRow[];
    const items: { date: string; event: ReturnType<typeof dto> }[] = [];
    for (const ev of rows) {
      const dates = occurrencesBetween(ev, from, to, skipsOf(db, ev.id));
      if (!dates.length) continue;
      const d = dto(u, ev, who);
      for (const date of dates) items.push({ date, event: d });
    }
    items.sort((a, b) => a.date.localeCompare(b.date) || (a.event.startTime ?? '').localeCompare(b.event.startTime ?? '') || a.event.id - b.event.id);

    const periods = (db.prepare(`SELECT kind, label, start_date, end_date FROM calendar_off_period WHERE family_id = ? AND start_date <= ? AND end_date >= ?
        ORDER BY start_date`).all(u.familyId, to, from) as { kind: string; label: string; start_date: string; end_date: string }[])
      .map((p) => ({ kind: p.kind, label: JSON.parse(p.label) as Record<string, string>, from: p.start_date, to: p.end_date }));
    // Pauses : les parents voient tout ; un enfant voit seulement les siennes (comme dans Planning), sans le motif.
    const pauses = (db.prepare(`SELECT p.* FROM pause p WHERE p.family_id = ? AND p.date_from <= ? AND p.date_to >= ?
        ${u.role === 'child' ? 'AND EXISTS (SELECT 1 FROM pause_child c WHERE c.pause_id = p.id AND c.child_id = ?)' : ''} ORDER BY p.date_from`)
      .all(...(u.role === 'child' ? [u.familyId, to, from, u.id] : [u.familyId, to, from])) as { id: number; date_from: string; date_to: string; kind: string; reason: string | null }[])
      .map((p) => ({ id: p.id, kind: p.kind, from: p.date_from, to: p.date_to, reason: u.role === 'parent' ? p.reason : null,
        partial: db.prepare('SELECT 1 FROM pause_keep WHERE pause_id = ? LIMIT 1').get(p.id) !== undefined,
        children: (db.prepare('SELECT child_id FROM pause_child WHERE pause_id = ?').all(p.id) as { child_id: number }[]).map((c) => who.get(c.child_id) ?? '') }));
    // Fin des offres : un enfant voit seulement les offres qui le concernent (comme dans la boutique).
    const offers = (db.prepare(`SELECT o.id, o.title, o.date_to FROM offer o WHERE o.family_id = ? AND o.status = 'active' AND o.date_to BETWEEN ? AND ?
        ${u.role === 'child' ? 'AND EXISTS (SELECT 1 FROM offer_child c WHERE c.offer_id = o.id AND c.child_id = ?)' : ''} ORDER BY o.date_to`)
      .all(...(u.role === 'child' ? [u.familyId, from, to, u.id] : [u.familyId, from, to])) as { id: number; title: string; date_to: string }[])
      .map((o) => ({ id: o.id, title: JSON.parse(o.title) as Record<string, string>, date: o.date_to }));

    const members = (db.prepare("SELECT id, first_name, role FROM user WHERE family_id = ? AND status = 'active' AND NOT (role = 'parent' AND guest_stay_id IS NOT NULL) ORDER BY role DESC, id").all(u.familyId) as
      { id: number; first_name: string; role: string }[]).map((m) => ({ id: m.id, name: m.first_name, role: m.role }));
    return {
      today: t, from, to, canAdd: canAddAgenda(db, u), minAge: AGENDA_MIN_AGE, members,
      items, birthdays: birthdaysBetween(db, u.familyId, from, to), periods, pauses, offers,
    };
  });

  /** Accueil : rendez-vous du jour et comptes à rebours. */
  app.get('/api/agenda/today', async (req) => {
    const u = requireUser(req);
    const t = today(u);
    const who = names(u.familyId);
    const rows = db.prepare(`SELECT * FROM agenda_event WHERE family_id = ? AND deleted_at IS NULL AND start_date <= ?
        AND (until_date IS NULL OR until_date >= ?) ${u.role === 'parent' ? '' : 'AND parents_only = 0'}`).all(u.familyId, t, t) as EventRow[];
    const events = rows.filter((ev) => occursOn(ev, t) && !skipsOf(db, ev.id).has(t)).map((ev) => dto(u, ev, who))
      .sort((a, b) => (a.startTime ?? '').localeCompare(b.startTime ?? '') || a.id - b.id);
    return { today: t, events, countdowns: countdowns(db, u.familyId, t, u.role === 'parent', u.locale) };
  });

  app.get('/api/agenda/events/:id', async (req) => {
    const u = requireUser(req);
    const ev = getEvent(u, IdParam.parse(req.params).id);
    return { event: dto(u, ev, names(u.familyId)) };
  });

  app.post('/api/agenda/events', async (req, reply) => {
    const u = requireUser(req);
    if (!canAddAgenda(db, u)) throw new AppError(403, 'agenda.too_young', { minAge: AGENDA_MIN_AGE });
    const b = EventBody.parse(req.body);
    const ids = checkBody(u, b);
    const id = db.transaction(() => {
      const nid = Number(db.prepare(`INSERT INTO agenda_event(title, category, place, note, start_date, start_time, end_time, repeat, weekdays, until_date,
          end_date, remind_eve, remind_hour, countdown, parents_only, family_id, created_by) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
        .run(...values(b), u.familyId, u.id).lastInsertRowid);
      setPersons(nid, ids);
      audit(db, { familyId: u.familyId, actorId: u.id, action: 'agenda.create', entityType: 'agenda_event', entityId: nid, data: { title: b.title, date: b.date } });
      return nid;
    })();
    reply.code(201);
    return { event: dto(u, getEvent(u, id), names(u.familyId)) };
  });

  app.patch('/api/agenda/events/:id', async (req) => {
    const u = requireUser(req);
    const ev = getEvent(u, IdParam.parse(req.params).id);
    if (!canEdit(u, ev)) throw forbidden();
    const b = EventBody.parse(req.body);
    const ids = checkBody(u, b);
    db.transaction(() => {
      db.prepare(`UPDATE agenda_event SET title = ?, category = ?, place = ?, note = ?, start_date = ?, start_time = ?, end_time = ?, repeat = ?,
          weekdays = ?, until_date = ?, end_date = ?, remind_eve = ?, remind_hour = ?, countdown = ?, parents_only = ?, updated_at = ? WHERE id = ?`)
        .run(...values(b), isoNow(), ev.id);
      setPersons(ev.id, ids);
      audit(db, { familyId: u.familyId, actorId: u.id, action: 'agenda.update', entityType: 'agenda_event', entityId: ev.id, data: { title: b.title } });
    })();
    return { event: dto(u, getEvent(u, ev.id), names(u.familyId)) };
  });

  /** Retirer le rendez-vous (toutes ses dates) : gardé pour l'historique, plus jamais montré. */
  app.post('/api/agenda/events/:id/delete', async (req) => {
    const u = requireUser(req);
    const ev = getEvent(u, IdParam.parse(req.params).id);
    if (!canEdit(u, ev)) throw forbidden();
    db.prepare('UPDATE agenda_event SET deleted_at = ?, deleted_by = ? WHERE id = ?').run(isoNow(), u.id, ev.id);
    audit(db, { familyId: u.familyId, actorId: u.id, action: 'agenda.delete', entityType: 'agenda_event', entityId: ev.id, data: { title: ev.title } });
    return { ok: true };
  });

  /** Retirer une seule date d'un rendez-vous répété. */
  app.post('/api/agenda/events/:id/skip', async (req) => {
    const u = requireUser(req);
    const ev = getEvent(u, IdParam.parse(req.params).id);
    if (!canEdit(u, ev)) throw forbidden();
    const { date } = z.object({ date: DateStr }).strict().parse(req.body);
    if (ev.repeat === 'none') throw badRequest('agenda.not_repeating');
    if (!occursOn(ev, date)) throw badRequest('agenda.not_a_date');
    db.prepare('INSERT OR IGNORE INTO agenda_event_skip(event_id, date, created_by) VALUES (?,?,?)').run(ev.id, date, u.id);
    audit(db, { familyId: u.familyId, actorId: u.id, action: 'agenda.skip', entityType: 'agenda_event', entityId: ev.id, data: { date } });
    return { ok: true };
  });
}
