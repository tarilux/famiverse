import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AppContext } from '../app.js';
import { requireParent, requireUser } from '../auth.js';
import { todayIn } from '../lib/age.js';
import { audit } from '../lib/audit.js';
import { addDays, isoNow } from '../lib/dates.js';
import { AppError, badRequest, forbidden, notFound } from '../lib/errors.js';
import { printGuestTicket, purgeDate, purgeStay, stayState, syncGuestTasks, syncStay, type StayRow } from '../lib/guests.js';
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
const GuestCreate = z.object({
  child: z.object({
    firstName: Name, firstNameAr: NameAr, birthDate: DateStr, locale: z.enum(['fr', 'ar']).default('fr'),
    avatarKey: z.enum(AVATAR_KEYS).nullable().default(null), pin: z.string().regex(PIN_REGEX),
  }).strict(),
  parent: GuestParent.nullable().default(null),
  dateFrom: DateStr, dateTo: DateStr, ticket: Ticket.default('morning'),
  /** L'invité reçoit les mêmes missions et habitudes que cet enfant de la famille. */
  modelChildId: z.number().int().positive().nullable().default(null),
}).strict();
const GuestPatch = z.object({
  dateFrom: DateStr.optional(), dateTo: DateStr.optional(), ticket: Ticket.optional(),
  parent: GuestParent.optional(), parentPin: z.string().regex(PIN_REGEX).optional(),
  modelChildId: z.number().int().positive().nullable().optional(),
}).strict();
const IdParam = z.object({ id: z.coerce.number().int().positive() });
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
    const c = getUser(db, s.child_id)!;
    const p = s.parent_id ? getUser(db, s.parent_id)! : null;
    return {
      id: s.id, dateFrom: s.date_from, dateTo: s.date_to, ticket: s.ticket, ticketPrintedAt: s.ticket_printed_at, modelChildId: s.model_child_id,
      state: stayState(s, today(s.family_id)), purgeOn: purgeDate(s),
      child: profileDto(db, c), parent: p ? { id: p.id, firstName: p.first_name, locale: p.locale } : null,
    };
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
    checkModel(u.familyId, b.modelChildId);
    const childHash = await hashPin(b.child.pin);
    const status = stayState({ date_from: b.dateFrom, date_to: b.dateTo }, today(u.familyId)) === 'active' ? 'active' : 'disabled';
    // Le code du parent invité est vérifié avant toute écriture.
    if (b.parent && isWeakPin(b.parent.pin)) throw badRequest('pin.too_weak');
    const parentHash = b.parent ? await hashPin(b.parent.pin) : null;
    const id = db.transaction(() => {
      const childId = Number(db.prepare(`INSERT INTO user(family_id, role, first_name, first_name_ar, birth_date, locale, avatar_key, pin_hash, pin_changed_at, status)
          VALUES (?, 'child', ?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(u.familyId, b.child.firstName, b.child.firstNameAr, b.child.birthDate, b.child.locale, b.child.avatarKey, childHash, isoNow(), status).lastInsertRowid);
      const stayId = Number(db.prepare('INSERT INTO guest_stay(family_id, child_id, date_from, date_to, ticket, created_by, model_child_id) VALUES (?,?,?,?,?,?,?)')
        .run(u.familyId, childId, b.dateFrom, b.dateTo, b.ticket, u.id, b.modelChildId).lastInsertRowid);
      db.prepare('UPDATE user SET guest_stay_id = ? WHERE id = ?').run(stayId, childId);
      if (b.parent && parentHash) {
        const pid = Number(db.prepare(`INSERT INTO user(family_id, role, admin_level, first_name, locale, pin_hash, pin_changed_at, status, guest_stay_id)
            VALUES (?, 'parent', 'admin', ?, ?, ?, ?, ?, ?)`).run(u.familyId, b.parent.firstName, b.parent.locale, parentHash, isoNow(), status, stayId).lastInsertRowid);
        db.prepare('UPDATE guest_stay SET parent_id = ? WHERE id = ?').run(pid, stayId);
      }
      audit(db, { familyId: u.familyId, actorId: u.id, action: 'guest.create', entityType: 'guest_stay', entityId: stayId,
        data: { childId, from: b.dateFrom, to: b.dateTo, withParent: Boolean(b.parent) } });
      return stayId;
    })();
    syncGuestTasks(db, getStay(u.familyId, id), today(u.familyId));
    reply.code(201);
    return { stay: stayDto(getStay(u.familyId, id)) };
  });

  app.patch('/api/guests/:id', async (req) => {
    const u = requireParent(req);
    const s = getStay(u.familyId, IdParam.parse(req.params).id);
    const b = GuestPatch.parse(req.body);
    const from = b.dateFrom ?? s.date_from, to = b.dateTo ?? s.date_to;
    if (b.dateFrom || b.dateTo) checkDates(from, to, u.familyId);
    checkModel(u.familyId, b.modelChildId);
    if (b.parent && s.parent_id) throw new AppError(409, 'guest.parent_exists');
    if (b.parentPin && !s.parent_id) throw notFound();
    if (b.parentPin && isWeakPin(b.parentPin)) throw badRequest('pin.too_weak');
    const pinHash = b.parentPin ? await hashPin(b.parentPin) : null;
    const status = stayState({ date_from: from, date_to: to }, today(u.familyId)) === 'active' ? 'active' : 'disabled';
    const newParent = b.parent ? await insertParentPrepared(b.parent) : null;
    db.transaction(() => {
      db.prepare('UPDATE guest_stay SET date_from = ?, date_to = ?, ticket = ?, model_child_id = ? WHERE id = ?')
        .run(from, to, b.ticket ?? s.ticket, b.modelChildId !== undefined ? b.modelChildId : s.model_child_id, s.id);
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

  /** Imprimer le ticket « Bravo » tout de suite (ou le réimprimer). */
  app.post('/api/guests/:id/ticket', async (req) => {
    const u = requireParent(req);
    const s = getStay(u.familyId, IdParam.parse(req.params).id);
    if (stayState(s, today(u.familyId)) === 'upcoming') throw new AppError(409, 'guest.not_started');
    const job = printGuestTicket(db, ctx.print, s, 'manual', u.id);
    void ctx.print.kick();
    return { jobId: job };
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
    if (u.guestChildId === null) throw forbidden();
    const s = db.prepare('SELECT * FROM guest_stay WHERE id = ?').get(u.guestStayId) as StayRow;
    const c = getUser(db, s.child_id)!;
    const t = today(u.familyId);
    ensureOccurrences(db, u.familyId, t, t);
    const occ = (where: string, ...p: unknown[]) => (db.prepare(`SELECT o.id, o.scheduled_date, o.status, o.title_snapshot, o.coins_planned, o.xp_planned, o.submitted_at
        FROM occurrence o JOIN task t ON t.id = o.task_id WHERE o.child_id = ? AND ${where} ORDER BY o.scheduled_date, o.id`).all(c.id, ...p) as
        { id: number; scheduled_date: string; status: string; title_snapshot: string; coins_planned: number; xp_planned: number; submitted_at: string | null }[])
      .map((o) => ({ id: o.id, date: o.scheduled_date, status: o.status, title: JSON.parse(o.title_snapshot) as Record<string, string>,
        coins: o.coins_planned, xp: o.xp_planned, submittedAt: o.submitted_at }));
    const bal = balance(db, c.id);
    const lv = levelFor(db, bal.xp);
    return {
      child: profileDto(db, c), stay: { dateFrom: s.date_from, dateTo: s.date_to },
      balance: bal, level: { number: lv.number, name: lv.name, xpThreshold: lv.xpThreshold, nextThreshold: lv.nextThreshold },
      pending: occ("o.status = 'submitted'"),
      today: occ("o.scheduled_date = ? AND o.status NOT IN ('cancelled','excused')", t),
    };
  });
}
