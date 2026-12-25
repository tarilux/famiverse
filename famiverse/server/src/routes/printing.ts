import fs from 'node:fs';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AppContext } from '../app.js';
import { assertCanAccessChild, requireChildPermission, requireParent, requireUser, type SessionUser } from '../auth.js';
import { todayIn } from '../lib/age.js';
import { audit } from '../lib/audit.js';
import { AppError, badRequest, notFound } from '../lib/errors.js';
import { autoConfig, offReason } from '../lib/print/auto.js';
import { familyTimezone } from '../lib/profiles.js';
import { missionTicket, progressTicket, testTicket } from '../lib/print/tickets.js';

const IdParam = z.object({ id: z.coerce.number().int().positive() });
const DateStr = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((s) => !Number.isNaN(Date.parse(s)));
const TicketKind = z.enum(['mission_ticket', 'progress_ticket']);

/**
 * Centre d'impression : tickets de missions et de progression, file d'attente, historique, réimpression,
 * annulation, état de l'imprimante, aperçu 80 mm, réglages, impression automatique et calendrier des jours sans impression.
 */
export async function printRoutes(app: FastifyInstance, { db, print }: AppContext): Promise<void> {
  const jobDto = (r: Record<string, unknown>) => ({
    id: r.id, kind: r.kind, childId: r.child_id, childName: r.child_name ?? null, status: r.status, origin: r.origin,
    reprintOf: r.reprint_of, requestedBy: r.requester_name ?? null, error: r.error, createdAt: r.created_at, finishedAt: r.finished_at,
    payload: JSON.parse(r.payload as string),
  });
  const JOB_SELECT = `SELECT j.*, c.first_name AS child_name, q.first_name AS requester_name FROM print_job j
      LEFT JOIN user c ON c.id = j.child_id LEFT JOIN user q ON q.id = j.requested_by`;
  const getJob = (u: SessionUser, id: number) => {
    const j = db.prepare(`${JOB_SELECT} WHERE j.id = ? AND j.family_id = ?`).get(id, u.familyId) as Record<string, unknown> | undefined;
    if (!j || (u.role === 'child' && j.child_id !== u.id)) throw notFound();
    return j;
  };
  const ticketFor = (kind: 'mission_ticket' | 'progress_ticket', childId: number, note?: string | null, noteBy?: string | null) =>
    kind === 'mission_ticket' ? missionTicket(db, childId, { note, noteBy, dataDir: print.dataDir }) : progressTicket(db, childId);

  // ------------------------------------------------------------------ État et réglages (parents)
  app.get('/api/print/status', async (req) => {
    const u = requireParent(req);
    const auto = autoConfig(db);
    const today = todayIn(familyTimezone(db, u.familyId));
    const queued = (db.prepare("SELECT COUNT(*) AS n FROM print_job WHERE family_id = ? AND status IN ('queued','printing')").get(u.familyId) as { n: number }).n;
    return {
      printer: { state: print.printer.state(), target: print.printer.target },
      settings: print.settings(u.familyId),
      auto: { ...auto, today, todayOff: offReason(db, u.familyId, today, auto.config) },
      queued,
    };
  });

  app.put('/api/print/settings', async (req) => {
    const u = requireParent(req);
    const b = z.object({
      marginSideMm: z.number().int().min(0).max(10),
      marginBottomMm: z.number().int().min(0).max(30),
      density: z.enum(['light', 'normal', 'dark']),
      feedLines: z.number().int().min(0).max(15),
      autoCut: z.boolean(),
    }).strict().parse(req.body);
    print.saveSettings(u.familyId, b);
    audit(db, { familyId: u.familyId, actorId: u.id, action: 'print.settings', data: b });
    return { settings: b };
  });

  app.put('/api/print/auto', async (req) => {
    const u = requireParent(req);
    const b = z.object({
      enabled: z.boolean(),
      time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
      weekdays: z.array(z.number().int().min(1).max(7)).max(7),
      skipSchoolHolidays: z.boolean(),
      skipPublicHolidays: z.boolean(),
    }).strict().parse(req.body);
    const config = { time: b.time, weekdays: [...new Set(b.weekdays)].sort(), skip_school_holidays: b.skipSchoolHolidays, skip_public_holidays: b.skipPublicHolidays };
    db.prepare("UPDATE scheduled_job SET enabled = ?, config = ?, updated_by = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%SZ','now') WHERE code = 'auto_print'")
      .run(b.enabled ? 1 : 0, JSON.stringify(config), u.id);
    audit(db, { familyId: u.familyId, actorId: u.id, action: 'print.auto_config', data: { enabled: b.enabled, ...config } });
    return { auto: autoConfig(db) };
  });

  // ------------------------------------------------------------------ Aperçu (image identique au papier)
  app.get('/api/print/preview', async (req, reply) => {
    const u = requireUser(req);
    const q = z.object({ kind: z.enum(['mission_ticket', 'progress_ticket', 'test']), childId: z.coerce.number().int().positive().optional(),
      note: z.string().max(300).optional() }).parse(req.query);
    let png: Buffer;
    if (q.kind === 'test') { requireParent(req); png = print.render(u.familyId, testTicket(print.settings(u.familyId))); }
    else {
      const childId = u.role === 'child' ? u.id : q.childId;
      if (!childId) throw badRequest('validation');
      assertCanAccessChild(db, u, childId);
      png = print.render(u.familyId, ticketFor(q.kind, childId, u.role === 'parent' ? q.note?.trim() || null : null, u.firstName));
    }
    reply.header('Cache-Control', 'no-store').type('image/png');
    return png;
  });

  // ------------------------------------------------------------------ Demander une impression
  app.post('/api/print/jobs', async (req, reply) => {
    const u = requireUser(req);
    requireChildPermission(db, u, 'print.request');
    const b = z.object({ kind: TicketKind, childId: z.number().int().positive().optional(), note: z.string().trim().max(300).optional() }).strict().parse(req.body);
    const childId = u.role === 'child' ? u.id : b.childId;
    if (!childId) throw badRequest('validation');
    assertCanAccessChild(db, u, childId);
    const st = db.prepare('SELECT status FROM user WHERE id = ?').get(childId) as { status: string };
    if (st.status === 'archived') throw new AppError(409, 'child.archived');
    if (u.role === 'child') {
      // Un enfant ne peut pas remplir la file : une seule demande en attente à la fois.
      const waiting = db.prepare("SELECT 1 FROM print_job WHERE child_id = ? AND requested_by = ? AND status IN ('queued','printing')").get(u.id, u.id);
      if (waiting) throw new AppError(409, 'print.already_queued');
    }
    const note = u.role === 'parent' ? b.note || null : null;
    const id = print.enqueue({ familyId: u.familyId, kind: b.kind, childId, spec: ticketFor(b.kind, childId, note, u.firstName), origin: 'manual',
      requestedBy: u.id, payload: note ? { note } : {} });
    audit(db, { familyId: u.familyId, actorId: u.id, action: 'print.request', entityType: 'print_job', entityId: id, data: { kind: b.kind, childId } });
    void print.kick();
    reply.code(201);
    return { job: jobDto(getJob(u, id)) };
  });

  app.post('/api/print/test', async (req, reply) => {
    const u = requireParent(req);
    const id = print.enqueue({ familyId: u.familyId, kind: 'document', childId: null, spec: testTicket(print.settings(u.familyId)), origin: 'manual',
      requestedBy: u.id, payload: { test: true } });
    audit(db, { familyId: u.familyId, actorId: u.id, action: 'print.test', entityType: 'print_job', entityId: id });
    void print.kick();
    reply.code(201);
    return { job: jobDto(getJob(u, id)) };
  });

  // ------------------------------------------------------------------ File et historique
  app.get('/api/print/jobs', async (req) => {
    const u = requireUser(req);
    const q = z.object({ before: z.coerce.number().int().positive().optional(), limit: z.coerce.number().int().min(1).max(100).default(30) }).parse(req.query);
    const where = ['j.family_id = ?'], args: unknown[] = [u.familyId];
    if (u.role === 'child') { where.push('j.child_id = ?'); args.push(u.id); }
    if (q.before) { where.push('j.id < ?'); args.push(q.before); }
    const rows = db.prepare(`${JOB_SELECT} WHERE ${where.join(' AND ')} ORDER BY j.id DESC LIMIT ?`).all(...args, q.limit + 1) as Record<string, unknown>[];
    return { more: rows.length > q.limit, jobs: rows.slice(0, q.limit).map(jobDto) };
  });

  app.get('/api/print/jobs/:id/image', async (req, reply) => {
    const u = requireUser(req);
    const j = getJob(u, IdParam.parse(req.params).id);
    const file = j.rendered_path ? path.join(print.dir, path.basename(j.rendered_path as string)) : null;
    if (!file || !fs.existsSync(file)) throw notFound('print.no_image');
    reply.header('Cache-Control', 'private, max-age=86400').type('image/png');
    return fs.readFileSync(file);
  });

  app.post('/api/print/jobs/:id/cancel', async (req) => {
    const u = requireUser(req);
    const j = getJob(u, IdParam.parse(req.params).id);
    if (u.role === 'child') { requireChildPermission(db, u, 'print.request'); if (j.requested_by !== u.id) throw notFound(); }
    const r = db.prepare("UPDATE print_job SET status = 'cancelled', finished_at = strftime('%Y-%m-%dT%H:%M:%SZ','now') WHERE id = ? AND status = 'queued'").run(j.id);
    if (!r.changes) throw new AppError(409, 'print.not_cancellable');
    audit(db, { familyId: u.familyId, actorId: u.id, action: 'print.cancel', entityType: 'print_job', entityId: j.id as number });
    return { job: jobDto(getJob(u, j.id as number)) };
  });

  app.post('/api/print/jobs/:id/reprint', async (req, reply) => {
    const u = requireParent(req);
    const j = getJob(u, IdParam.parse(req.params).id);
    const file = j.rendered_path ? path.join(print.dir, path.basename(j.rendered_path as string)) : null;
    if (!file || !fs.existsSync(file)) throw notFound('print.no_image');
    // Réimpression à l'identique (même image), pour garder l'historique fidèle.
    const id = print.enqueue({ familyId: u.familyId, kind: j.kind as 'mission_ticket', childId: j.child_id as number | null, png: fs.readFileSync(file),
      origin: 'reprint', reprintOf: j.id as number, requestedBy: u.id, payload: JSON.parse(j.payload as string) });
    audit(db, { familyId: u.familyId, actorId: u.id, action: 'print.reprint', entityType: 'print_job', entityId: id, data: { of: j.id } });
    void print.kick();
    reply.code(201);
    return { job: jobDto(getJob(u, id)) };
  });

  // ------------------------------------------------------------------ Calendrier : vacances scolaires, jours fériés, jours off
  // Les dates sont saisies par les parents : FAMIVERSE n'invente aucune date.
  app.get('/api/calendar', async (req) => {
    const u = requireParent(req);
    const rows = db.prepare('SELECT * FROM calendar_off_period WHERE family_id = ? ORDER BY start_date DESC').all(u.familyId) as Record<string, unknown>[];
    return { periods: rows.map((r) => ({ id: r.id, kind: r.kind, label: JSON.parse(r.label as string), startDate: r.start_date, endDate: r.end_date, source: r.source })) };
  });

  app.post('/api/calendar', async (req, reply) => {
    const u = requireParent(req);
    const b = z.object({
      kind: z.enum(['school_holiday', 'public_holiday', 'family_off']),
      label: z.string().trim().min(1).max(80),
      startDate: DateStr, endDate: DateStr,
      source: z.string().trim().max(200).optional(),
    }).strict().parse(req.body);
    if (b.endDate < b.startDate) throw badRequest('calendar.end_before_start');
    const id = Number(db.prepare('INSERT INTO calendar_off_period(family_id, kind, label, start_date, end_date, source, created_by) VALUES (?,?,?,?,?,?,?)')
      .run(u.familyId, b.kind, JSON.stringify({ fr: b.label }), b.startDate, b.endDate, b.source || null, u.id).lastInsertRowid);
    audit(db, { familyId: u.familyId, actorId: u.id, action: 'calendar.create', entityType: 'calendar_off_period', entityId: id, data: b });
    reply.code(201);
    return { id };
  });

  app.delete('/api/calendar/:id', async (req) => {
    const u = requireParent(req);
    const { id } = IdParam.parse(req.params);
    const p = db.prepare('SELECT * FROM calendar_off_period WHERE id = ? AND family_id = ?').get(id, u.familyId) as Record<string, unknown> | undefined;
    if (!p) throw notFound();
    db.prepare('DELETE FROM calendar_off_period WHERE id = ?').run(id);
    audit(db, { familyId: u.familyId, actorId: u.id, action: 'calendar.delete', entityType: 'calendar_off_period', entityId: id,
      data: { kind: p.kind, label: JSON.parse(p.label as string), startDate: p.start_date, endDate: p.end_date } });
    return { ok: true };
  });
}
