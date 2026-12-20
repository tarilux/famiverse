import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AppContext } from '../app.js';
import { requireParent, requireUser } from '../auth.js';
import { todayIn } from '../lib/age.js';
import { audit } from '../lib/audit.js';
import { addDays, isoNow } from '../lib/dates.js';
import { AppError, badRequest, forbidden, notFound } from '../lib/errors.js';
import { printGuestTicket, purgeDate, purgeStay, stayChildren, stayState, syncGuestTasks, syncStay, type StayRow } from '../lib/guests.js';
import { balance } from '../lib/ledger.js';
import { hashPin, isWeakPin, PIN_REGEX } from '../lib/pin.js';
import { familyTimezone, getUser, levelFor, profileDto } from '../lib/profiles.js';
import { ensureOccurrences } from '../lib/occurrences.js';
import { AVATAR_KEYS } from './profiles.js';

const DateStr = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((s) => !Number.isNaN(Date.parse(s)));
const Name = z.string().trim().min(1).max(40);
const NameAr = z.string().trim().max(40).transform((v) => v || null).nullable().default(null);
const Ticket = z.enum(['morning', 'evening', 'manual']);
const GuestParent = z.object({ firstName: Name, locale: z.enum(['fr', 'ar']).default('fr'), pin: z.string().regex(PIN_REGEX) }).strict();
const ModelId = z.number().int().positive().nullable();
const GuestChild = z.object({
  firstName: Name, firstNameAr: NameAr, birthDate: DateStr, locale: z.enum(['fr', 'ar']).default('fr'),
  avatarKey: z.enum(AVATAR_KEYS).nullable().default(null), pin: z.string().regex(PIN_REGEX),
  /** Cet invité reçoit les mêmes missions et habitudes que cet enfant de la famille (chacun le sien — Papa, 20 déc. 2026). */
  modelChildId: ModelId.default(null),
}).strict();
/** Frères et sœurs : un séjour compte au plus 8 enfants, aux mêmes dates, avec un seul parent invité. */
const MAX_CHILDREN = 8;
const GuestCreate = z.object({
  children: z.array(GuestChild).min(1).max(MAX_CHILDREN),
  parent: GuestParent.nullable().default(null),
  dateFrom: DateStr, dateTo: DateStr, ticket: Ticket.default('morning'),
}).strict();
const GuestPatch = z.object({
  dateFrom: DateStr.optional(), dateTo: DateStr.optional(), ticket: Ticket.optional(),
  parent: GuestParent.optional(), parentPin: z.string().regex(PIN_REGEX).optional(),
}).strict();
const ChildPatch = z.object({ modelChildId: ModelId }).strict();
const TicketBody = z.object({ childId: z.number().int().positive().optional() }).strict().default({});
const IdParam = z.object({ id: z.coerce.number().int().positive() });
const ChildParam = z.object({ id: z.coerce.number().int().positive(), childId: z.coerce.number().int().positive() });
/** Un séjour dure au plus trois mois. */
const MAX_DAYS = 92;

/**
 * Enfants et parents invités (décisions de Papa, 19 déc. 2026). Les administrateurs créent le séjour ;
 * le parent invité n'a accès qu'à /api/guest/overview et à la validation de son enfant (voir auth.ts).
 */
export async function guestRoutes(app: FastifyInstance, ctx: AppContext): Promise<void> {
  const { db } = ctx;
  const today = (familyId: number) => todayIn(familyTimezone(db, familyId));
  const getStay = (familyId: number, id: number) => {
    const s = db.prepare('SELECT * FROM guest_stay WHERE id = ? AND family_id = ? AND purged_at IS NULL').get(id, familyId) as StayRow | undefined;
    if (!s) throw notFound();
    return s;
  };
  const checkDates = (from: string, to: string, familyId: number) => {
    if (to < from) throw badRequest('guest.dates');
    if (addDays(from, MAX_DAYS) < to) throw badRequest('guest.too_long');
    if (to < today(familyId)) throw badRequest('guest.past');
  };
  const stayDto = (s: StayRow) => {
    const p = s.parent_id ? getUser(db, s.parent_id)! : null;
    return {
      id: s.id, dateFrom: s.date_from, dateTo: s.date_to, ticket: s.ticket,
      state: stayState(s, today(s.family_id)), purgeOn: purgeDate(s),
      children: stayChildren(db, s.id).map((c) => ({ ...profileDto(db, getUser(db, c.child_id)!), modelChildId: c.model_child_id, ticketPrintedAt: c.ticket_printed_at })),
      parent: p ? { id: p.id, firstName: p.first_name, locale: p.locale } : null,
    };
  };
  /** Crée le compte d'un enfant invité et le rattache au séjour (dans une transaction). */
  const insertChild = (familyId: number, stayId: number | null, c: z.infer<typeof GuestChild>, hash: string, status: string) => {
    const childId = Number(db.prepare(`INSERT INTO user(family_id, role, first_name, first_name_ar, birth_date, locale, avatar_key, pin_hash, pin_changed_at, status, guest_stay_id)
        VALUES (?, 'child', ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(familyId, c.firstName, c.firstNameAr, c.birthDate, c.locale, c.avatarKey, hash, isoNow(), status, stayId).lastInsertRowid);
    return childId;
  };
  /** L'enfant modèle : un enfant actif de la famille (jamais un autre invité). */
  const checkModel = (familyId: number, id: number | null | undefined) => {
    if (id == null) return;
    const ok = db.prepare("SELECT 1 FROM user WHERE id = ? AND family_id = ? AND role = 'child' AND status = 'active' AND guest_stay_id IS NULL").get(id, familyId);
    if (!ok) throw badRequest('guest.model_invalid');
  };

  app.get('/api/guests', async (req) => {
    const u = requireParent(req);
    const rows = db.prepare('SELECT * FROM guest_stay WHERE family_id = ? AND purged_at IS NULL ORDER BY date_from DESC, id DESC').all(u.familyId) as StayRow[];
    return { today: today(u.familyId), stays: rows.map(stayDto) };
  });

  app.post('/api/guests', async (req, reply) => {
    const u = requireParent(req);
    const b = GuestCreate.parse(req.body);
    checkDates(b.dateFrom, b.dateTo, u.familyId);
    for (const c of b.children) checkModel(u.familyId, c.modelChildId);
    const hashes = await Promise.all(b.children.map((c) => hashPin(c.pin)));
    const status = stayState({ date_from: b.dateFrom, date_to: b.dateTo }, today(u.familyId)) === 'active' ? 'active' : 'disabled';
    // Le code du parent invité est vérifié avant toute écriture.
    if (b.parent && isWeakPin(b.parent.pin)) throw badRequest('pin.too_weak');
    const parentHash = b.parent ? await hashPin(b.parent.pin) : null;
    const id = db.transaction(() => {
      const ids = b.children.map((c, i) => insertChild(u.familyId, null, c, hashes[i], status));
      const stayId = Number(db.prepare('INSERT INTO guest_stay(family_id, child_id, date_from, date_to, ticket, created_by) VALUES (?,?,?,?,?,?)')
        .run(u.familyId, ids[0], b.dateFrom, b.dateTo, b.ticket, u.id).lastInsertRowid);
      ids.forEach((childId, i) => {
        db.prepare('UPDATE user SET guest_stay_id = ? WHERE id = ?').run(stayId, childId);
        db.prepare('INSERT INTO guest_stay_child(stay_id, child_id, model_child_id) VALUES (?,?,?)').run(stayId, childId, b.children[i].modelChildId);
      });
      if (b.parent && parentHash) {
        const pid = Number(db.prepare(`INSERT INTO user(family_id, role, admin_level, first_name, locale, pin_hash, pin_changed_at, status, guest_stay_id)
            VALUES (?, 'parent', 'admin', ?, ?, ?, ?, ?, ?)`).run(u.familyId, b.parent.firstName, b.parent.locale, parentHash, isoNow(), status, stayId).lastInsertRowid);
        db.prepare('UPDATE guest_stay SET parent_id = ? WHERE id = ?').run(pid, stayId);
      }
      audit(db, { familyId: u.familyId, actorId: u.id, action: 'guest.create', entityType: 'guest_stay', entityId: stayId,
        data: { childIds: ids, from: b.dateFrom, to: b.dateTo, withParent: Boolean(b.parent) } });
      return stayId;
    })();
    syncGuestTasks(db, getStay(u.familyId, id), today(u.familyId));
    reply.code(201);
    return { stay: stayDto(getStay(u.familyId, id)) };
  });

  /** Ajouter un frère ou une sœur à un séjour déjà créé (mêmes dates, même parent invité). */
  app.post('/api/guests/:id/children', async (req, reply) => {
    const u = requireParent(req);
    const s = getStay(u.familyId, IdParam.parse(req.params).id);
    const c = GuestChild.parse(req.body);
    if (stayState(s, today(u.familyId)) === 'ended') throw badRequest('guest.past');
    if (stayChildren(db, s.id).length >= MAX_CHILDREN) throw badRequest('guest.too_many');
    checkModel(u.familyId, c.modelChildId);
    const hash = await hashPin(c.pin);
    const status = stayState(s, today(u.familyId)) === 'active' ? 'active' : 'disabled';
    const childId = db.transaction(() => {
      const id = insertChild(u.familyId, s.id, c, hash, status);
      db.prepare('INSERT INTO guest_stay_child(stay_id, child_id, model_child_id) VALUES (?,?,?)').run(s.id, id, c.modelChildId);
      audit(db, { familyId: u.familyId, actorId: u.id, action: 'guest.add_child', entityType: 'guest_stay', entityId: s.id, data: { childId: id } });
      return id;
    })();
    syncGuestTasks(db, getStay(u.familyId, s.id), today(u.familyId));
    reply.code(201);
    return { stay: stayDto(getStay(u.familyId, s.id)), childId };
  });

  /** L'enfant modèle d'un invité (chacun le sien). */
  app.patch('/api/guests/:id/children/:childId', async (req) => {
    const u = requireParent(req);
    const p = ChildParam.parse(req.params);
    const s = getStay(u.familyId, p.id);
    const b = ChildPatch.parse(req.body);
    if (!stayChildren(db, s.id).some((c) => c.child_id === p.childId)) throw notFound();
    checkModel(u.familyId, b.modelChildId);
    db.prepare('UPDATE guest_stay_child SET model_child_id = ? WHERE stay_id = ? AND child_id = ?').run(b.modelChildId, s.id, p.childId);
    audit(db, { familyId: u.familyId, actorId: u.id, action: 'guest.update', entityType: 'guest_stay', entityId: s.id, data: { childId: p.childId, modelChildId: b.modelChildId } });
    syncGuestTasks(db, getStay(u.familyId, s.id), today(u.familyId));
    return { stay: stayDto(getStay(u.familyId, s.id)) };
  });

  app.patch('/api/guests/:id', async (req) => {
    const u = requireParent(req);
    const s = getStay(u.familyId, IdParam.parse(req.params).id);
    const b = GuestPatch.parse(req.body);
    const from = b.dateFrom ?? s.date_from, to = b.dateTo ?? s.date_to;
    if (b.dateFrom || b.dateTo) checkDates(from, to, u.familyId);
    if (b.parent && s.parent_id) throw new AppError(409, 'guest.parent_exists');
    if (b.parentPin && !s.parent_id) throw notFound();
    if (b.parentPin && isWeakPin(b.parentPin)) throw badRequest('pin.too_weak');
    const pinHash = b.parentPin ? await hashPin(b.parentPin) : null;
    const status = stayState({ date_from: from, date_to: to }, today(u.familyId)) === 'active' ? 'active' : 'disabled';
    const newParent = b.parent ? await insertParentPrepared(b.parent) : null;
    db.transaction(() => {
      db.prepare('UPDATE guest_stay SET date_from = ?, date_to = ?, ticket = ? WHERE id = ?').run(from, to, b.ticket ?? s.ticket, s.id);
      if (newParent) {
        const pid = Number(db.prepare(`INSERT INTO user(family_id, role, admin_level, first_name, locale, pin_hash, pin_changed_at, status, guest_stay_id)
            VALUES (?, 'parent', 'admin', ?, ?, ?, ?, ?, ?)`).run(u.familyId, newParent.firstName, newParent.locale, newParent.hash, isoNow(), status, s.id).lastInsertRowid);
        db.prepare('UPDATE guest_stay SET parent_id = ? WHERE id = ?').run(pid, s.id);
      }
      if (pinHash && s.parent_id) {
        db.prepare('UPDATE user SET pin_hash = ?, pin_changed_at = ?, pin_failed_count = 0, pin_locked_until = NULL WHERE id = ?').run(pinHash, isoNow(), s.parent_id);
        db.prepare('UPDATE session SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL').run(isoNow(), s.parent_id);
      }
      syncStay(db, getStay(u.familyId, s.id), today(u.familyId));
      audit(db, { familyId: u.familyId, actorId: u.id, action: 'guest.update', entityType: 'guest_stay', entityId: s.id, data: { fields: Object.keys(b) } });
    })();
    syncGuestTasks(db, getStay(u.familyId, s.id), today(u.familyId));
    return { stay: stayDto(getStay(u.familyId, s.id)) };
  });
  const insertParentPrepared = async (p: z.infer<typeof GuestParent>) => {
    if (isWeakPin(p.pin)) throw badRequest('pin.too_weak');
    return { firstName: p.firstName, locale: p.locale, hash: await hashPin(p.pin) };
  };

  /** Imprimer les tickets « Bravo » tout de suite (un par enfant, ou celui d'un seul enfant), ou les réimprimer. */
  app.post('/api/guests/:id/ticket', async (req) => {
    const u = requireParent(req);
    const s = getStay(u.familyId, IdParam.parse(req.params).id);
    const b = TicketBody.parse(req.body ?? {});
    if (stayState(s, today(u.familyId)) === 'upcoming') throw new AppError(409, 'guest.not_started');
    const kids = stayChildren(db, s.id).filter((c) => b.childId === undefined || c.child_id === b.childId);
    if (!kids.length) throw notFound();
    const jobs = kids.map((c) => printGuestTicket(db, ctx.print, s, c.child_id, 'manual', u.id));
    void ctx.print.kick();
    return { jobId: jobs[0], jobIds: jobs };
  });

  /** Effacer le séjour tout de suite (sans attendre le mois). */
  app.delete('/api/guests/:id', async (req) => {
    const u = requireParent(req);
    const s = getStay(u.familyId, IdParam.parse(req.params).id);
    purgeStay(db, ctx.config.dataDir, s, u.id);
    return { ok: true };
  });

  // ------------------------------------------------ Page du parent invité
  app.get('/api/guest/overview', async (req) => {
    const u = requireUser(req);
    if (!u.guestParent) throw forbidden();
    const s = db.prepare('SELECT * FROM guest_stay WHERE id = ?').get(u.guestStayId) as StayRow;
    const t = today(u.familyId);
    ensureOccurrences(db, u.familyId, t, t);
    const children = stayChildren(db, s.id).map((sc) => {
      const c = getUser(db, sc.child_id)!;
      const occ = (where: string, ...p: unknown[]) => (db.prepare(`SELECT o.id, o.scheduled_date, o.status, o.title_snapshot, o.coins_planned, o.xp_planned, o.submitted_at
          FROM occurrence o JOIN task t ON t.id = o.task_id WHERE o.child_id = ? AND ${where} ORDER BY o.scheduled_date, o.id`).all(c.id, ...p) as
          { id: number; scheduled_date: string; status: string; title_snapshot: string; coins_planned: number; xp_planned: number; submitted_at: string | null }[])
        .map((o) => ({ id: o.id, date: o.scheduled_date, status: o.status, title: JSON.parse(o.title_snapshot) as Record<string, string>,
          coins: o.coins_planned, xp: o.xp_planned, submittedAt: o.submitted_at }));
      const bal = balance(db, c.id);
      const lv = levelFor(db, bal.xp);
      return {
        child: profileDto(db, c), balance: bal,
        level: { number: lv.number, name: lv.name, xpThreshold: lv.xpThreshold, nextThreshold: lv.nextThreshold },
        pending: occ("o.status = 'submitted'"),
        today: occ("o.scheduled_date = ? AND o.status NOT IN ('cancelled','excused')", t),
      };
    });
    return { stay: { dateFrom: s.date_from, dateTo: s.date_to }, children };
  });
}
