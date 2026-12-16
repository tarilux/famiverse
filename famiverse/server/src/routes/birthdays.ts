import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AppContext } from '../app.js';
import { requireParent, requireUser } from '../auth.js';
import { todayIn } from '../lib/age.js';
import { audit } from '../lib/audit.js';
import { isBirthdayOn, runBirthdays, upcomingBirthdays } from '../lib/birthdays.js';
import { isoNow } from '../lib/dates.js';
import { AppError, badRequest, forbidden, notFound } from '../lib/errors.js';
import { balance, record } from '../lib/ledger.js';
import { notify } from '../lib/notify.js';
import { familyTimezone } from '../lib/profiles.js';

const IdParam = z.object({ id: z.coerce.number().int().positive() });
const DAYS_IN_MONTH = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
const Relative = z.object({
  name: z.string().trim().min(1).max(60),
  relation: z.string().trim().max(60).nullable().optional(),
  month: z.number().int().min(1).max(12),
  day: z.number().int().min(1).max(31),
  year: z.number().int().min(1900).max(2100).nullable().optional(),
}).strict().refine((r) => r.day <= DAYS_IN_MONTH[r.month - 1], { message: 'birthday.invalid_date' });

interface RelRow { id: number; name: string; relation: string | null; month: number; day: number; year: number | null; archived_at: string | null }
const relDto = (r: RelRow) => ({ id: r.id, name: r.name, relation: r.relation, month: r.month, day: r.day, year: r.year, archived: r.archived_at !== null });

/**
 * Anniversaires (V1.2) : membres de la famille et proches, rappels 7 jours avant, cadeau de l'enfant fêté,
 * pièces offertes par les frères et sœurs le jour J (avec un petit mot, sans limite autre que leur tirelire).
 */
export async function birthdayRoutes(app: FastifyInstance, { db }: AppContext): Promise<void> {
  const getRel = (familyId: number, id: number) => {
    const r = db.prepare('SELECT * FROM family_birthday WHERE id = ? AND family_id = ?').get(id, familyId) as RelRow | undefined;
    if (!r) throw notFound('birthday.not_found');
    return r;
  };

  app.get('/api/birthdays', async (req) => {
    const u = requireUser(req);
    runBirthdays(db); // le cadeau du jour est donné tout de suite, sans attendre la tâche de la minute
    const today = todayIn(familyTimezone(db, u.familyId));
    const relatives = u.role === 'parent'
      ? (db.prepare('SELECT * FROM family_birthday WHERE family_id = ? AND archived_at IS NULL ORDER BY month, day, name').all(u.familyId) as RelRow[]).map(relDto)
      : [];
    return { today, upcoming: upcomingBirthdays(db, u.familyId, today), relatives };
  });

  app.post('/api/birthdays', async (req, reply) => {
    const u = requireParent(req);
    const b = Relative.parse(req.body);
    const id = Number(db.prepare('INSERT INTO family_birthday(family_id, name, relation, month, day, year, created_by) VALUES (?,?,?,?,?,?,?)')
      .run(u.familyId, b.name, b.relation || null, b.month, b.day, b.year ?? null, u.id).lastInsertRowid);
    audit(db, { familyId: u.familyId, actorId: u.id, action: 'birthday.create', entityType: 'family_birthday', entityId: id, data: { name: b.name } });
    reply.code(201);
    return { relative: relDto(getRel(u.familyId, id)) };
  });

  app.patch('/api/birthdays/:id', async (req) => {
    const u = requireParent(req);
    const r = getRel(u.familyId, IdParam.parse(req.params).id);
    if (r.archived_at) throw badRequest('birthday.archived');
    const b = Relative.parse(req.body);
    db.prepare('UPDATE family_birthday SET name = ?, relation = ?, month = ?, day = ?, year = ?, updated_at = ? WHERE id = ?')
      .run(b.name, b.relation || null, b.month, b.day, b.year ?? null, isoNow(), r.id);
    audit(db, { familyId: u.familyId, actorId: u.id, action: 'birthday.update', entityType: 'family_birthday', entityId: r.id });
    return { relative: relDto(getRel(u.familyId, r.id)) };
  });

  // Retirer de la liste : archivé, jamais supprimé.
  app.post('/api/birthdays/:id/archive', async (req) => {
    const u = requireParent(req);
    const r = getRel(u.familyId, IdParam.parse(req.params).id);
    db.prepare('UPDATE family_birthday SET archived_at = ?, updated_at = ? WHERE id = ?').run(isoNow(), isoNow(), r.id);
    audit(db, { familyId: u.familyId, actorId: u.id, action: 'birthday.archive', entityType: 'family_birthday', entityId: r.id });
    return { ok: true };
  });

  /** Un enfant offre des pièces de sa tirelire à son frère ou sa sœur, le jour de son anniversaire. */
  app.post('/api/birthdays/gift', async (req, reply) => {
    const u = requireUser(req);
    if (u.role !== 'child') throw forbidden();
    const b = z.object({ toChildId: z.number().int().positive(), coins: z.number().int().min(1).max(100_000),
      message: z.string().trim().max(200).optional() }).strict().parse(req.body);
    if (b.toChildId === u.id) throw badRequest('gift.self');
    const to = db.prepare("SELECT id, first_name, birth_date FROM user WHERE id = ? AND family_id = ? AND role = 'child' AND status = 'active'")
      .get(b.toChildId, u.familyId) as { id: number; first_name: string; birth_date: string | null } | undefined;
    if (!to) throw notFound('child.not_found');
    const today = todayIn(familyTimezone(db, u.familyId));
    if (!to.birth_date || !isBirthdayOn(Number(to.birth_date.slice(5, 7)), Number(to.birth_date.slice(8, 10)), today)) {
      throw badRequest('gift.not_birthday');
    }
    if (balance(db, u.id).coins < b.coins) throw new AppError(409, 'gift.not_enough');
    const message = b.message || null;
    const id = db.transaction(() => {
      const debit = record(db, { childId: u.id, currency: 'coins', direction: 'debit', amount: b.coins, sourceType: 'adjustment', reason: 'gift', actorId: u.id })!;
      const credit = record(db, { childId: to.id, currency: 'coins', direction: 'credit', amount: b.coins, sourceType: 'adjustment', reason: 'gift', actorId: u.id })!;
      const gid = Number(db.prepare(`INSERT INTO birthday_gift(family_id, from_child_id, to_child_id, coins, message, debit_entry_id, credit_entry_id)
        VALUES (?,?,?,?,?,?,?)`).run(u.familyId, u.id, to.id, b.coins, message, debit, credit).lastInsertRowid);
      notify(db, to.id, 'family_event', { event: 'birthday_gift', fromName: u.firstName, coins: b.coins, message });
      audit(db, { familyId: u.familyId, actorId: u.id, action: 'birthday.gift', entityType: 'birthday_gift', entityId: gid, data: { toChildId: to.id, coins: b.coins } });
      return gid;
    })();
    reply.code(201);
    return { giftId: id, balance: balance(db, u.id) };
  });
}
