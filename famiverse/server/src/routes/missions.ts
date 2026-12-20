import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AppContext } from '../app.js';
import { syncFamilyGuests } from '../lib/guests.js';
import { requireParent, requireValidator, requireUser, type SessionUser } from '../auth.js';
import type { DB } from '../db.js';
import { todayIn } from '../lib/age.js';
import { audit } from '../lib/audit.js';
import { addDays, isoNow } from '../lib/dates.js';
import { AppError, badRequest, forbidden, notFound } from '../lib/errors.js';
import { afterLedgerChange, xpOf } from '../lib/badges.js';
import { balance, record } from '../lib/ledger.js';
import { notify, notifyMerge, notifyParents, unmergeSubmitted } from '../lib/notify.js';
import { delegatedCoins, ensureOccurrences, HORIZON_DAYS, rescheduleTask, taskMatchesDate, type TaskRow } from '../lib/occurrences.js';
import { familyTimezone } from '../lib/profiles.js';
import { cancelPenalty } from '../lib/penalties.js';
import { suggestPicto } from '../lib/pictos.js';
import { detectImage, MAX_PHOTO_BYTES, MIME_BY_EXT } from '../lib/photos.js';

// ---------------------------------------------------------------- Schémas de validation
const Text = (max: number) => z.object({
  fr: z.string().trim().max(max).optional(),
  ar: z.string().trim().max(max).optional(),
}).strict().refine((v) => Boolean(v.fr || v.ar), { message: 'text.empty' })
  .transform((v) => Object.fromEntries(Object.entries(v).filter(([, s]) => s)) as Record<string, string>);
const OptText = (max: number) => z.object({ fr: z.string().trim().max(max).optional(), ar: z.string().trim().max(max).optional() }).strict()
  .transform((v) => { const o = Object.fromEntries(Object.entries(v).filter(([, s]) => s)); return Object.keys(o).length ? o : null; });
const DateStr = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((s) => !Number.isNaN(Date.parse(s)));
const Time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
const Recurrence = z.discriminatedUnion('type', [
  z.object({ type: z.literal('once') }),
  z.object({ type: z.literal('daily') }),
  z.object({ type: z.literal('weekly'), days: z.array(z.number().int().min(1).max(7)).min(1).max(7) }),
]).transform((r) => (r.type === 'weekly' ? { type: 'weekly' as const, days: [...new Set(r.days)].sort() } : r));
const Amount = z.number().int().min(0).max(10_000);
const Tags = z.array(z.string().trim().min(1).max(30)).max(10);
const Kind = z.enum(['mission', 'habit']);
// Décision de Papa (17 déc. 2026) : 4 moments ; colonne task.moment (migration 0028).
const Moment = z.enum(['morning', 'after_school', 'evening', 'bedtime']);
const Picto = z.string().trim().min(1).max(16).refine((v) => !/[<>&"'\/]/.test(v) && [...v].length <= 8, { message: 'task.invalid_picto' });

const TaskCreate = z.object({
  kind: Kind.default('mission'),
  templateId: z.number().int().positive().nullable().default(null),
  title: Text(120),
  description: OptText(1000).nullable().default(null),
  categoryId: z.number().int().positive().nullable().default(null),
  coins: Amount,
  xp: Amount,
  tags: Tags.default([]),
  recurrence: Recurrence.default({ type: 'once' }),
  startDate: DateStr,
  endDate: DateStr.nullable().default(null),
  dueTime: Time.nullable().default(null),
  dayMoment: Moment.nullable().default(null),
  weeklyTarget: z.number().int().min(1).max(7).nullable().default(null),
  autoValidate: z.boolean().default(false),
  // V1.2 : mission facultative (pas de pénalité) et pictogramme choisi (null = proposé automatiquement).
  optional: z.boolean().default(false),
  // « L'oubli compte » (décision de Papa du 17 déc. 2026) : coché par défaut.
  countsMissed: z.boolean().default(true),
  picto: Picto.nullable().default(null),
  childIds: z.array(z.number().int().positive()).min(1).max(20),
}).strict();

const TaskPatch = z.object({
  title: Text(120).optional(),
  description: OptText(1000).nullable().optional(),
  categoryId: z.number().int().positive().nullable().optional(),
  coins: Amount.optional(),
  xp: Amount.optional(),
  tags: Tags.optional(),
  recurrence: Recurrence.optional(),
  startDate: DateStr.optional(),
  endDate: DateStr.nullable().optional(),
  dueTime: Time.nullable().optional(),
  dayMoment: Moment.nullable().optional(),
  weeklyTarget: z.number().int().min(1).max(7).nullable().optional(),
  autoValidate: z.boolean().optional(),
  optional: z.boolean().optional(),
  countsMissed: z.boolean().optional(),
  picto: Picto.nullable().optional(),
  childIds: z.array(z.number().int().positive()).min(1).max(20).optional(),
}).strict();

const TemplateBody = z.object({
  kind: Kind.default('mission'),
  categoryId: z.number().int().positive().nullable().default(null),
  title: Text(120),
  description: OptText(1000).nullable().default(null),
  coins: Amount,
  xp: Amount,
  suggestedMinAge: z.number().int().min(0).max(25).nullable().default(null),
  suggestedMaxAge: z.number().int().min(0).max(25).nullable().default(null),
  tags: Tags.default([]),
}).strict();

// Modification d'un modèle : seulement les champs envoyés, SANS valeurs par défaut
// (avec zod 4, « .partial() » appliquerait les valeurs par défaut et effacerait les autres champs).
const TemplatePatch = z.object({
  kind: Kind.optional(),
  categoryId: z.number().int().positive().nullable().optional(),
  title: Text(120).optional(),
  description: OptText(1000).nullable().optional(),
  coins: Amount.optional(),
  xp: Amount.optional(),
  suggestedMinAge: z.number().int().min(0).max(25).nullable().optional(),
  suggestedMaxAge: z.number().int().min(0).max(25).nullable().optional(),
  tags: Tags.optional(),
}).strict();

const IdParam = z.object({ id: z.coerce.number().int().positive() });
const Ids = z.object({ ids: z.array(z.number().int().positive()).min(1).max(1000), note: z.string().trim().max(500).optional() }).strict();
const Note = z.object({ note: z.string().trim().max(500).optional() }).strict();

// ---------------------------------------------------------------- Représentations
const j = (s: string | null) => (s ? JSON.parse(s) : null);

export interface OccRow {
  id: number; task_id: number; child_id: number; scheduled_date: string; due_at: string | null; title_snapshot: string;
  coins_planned: number; xp_planned: number; coins_awarded: number | null; xp_awarded: number | null; status: string;
  submitted_at: string | null; decided_at: string | null; decision_note: string | null; decided_by?: number | null;
  kind: string; category_id: number | null; family_id: number; first_name: string; day_moment: string | null; weekly_target: number | null;
  auto_validate: number; delegation_id: number | null; delegation_json: string | null;
  task_coins: number; offer_id: number | null; offer_json: string | null;
  optional: number; picto: string | null; photo_path: string | null; category_code: string | null;
  counts_missed: number; not_counted: number; book_id: number | null; chapter: number | null;
}

// Délégation en cours ou acceptée liée à l'occurrence (comme mission d'origine ou comme mission reçue).
export const OCC_SELECT = `SELECT o.*, t.kind, t.category_id, t.family_id, t.moment AS day_moment, t.weekly_target, t.auto_validate, u.first_name,
  t.coins AS task_coins, t.picto, t.photo_path, t.counts_missed,
  EXISTS (SELECT 1 FROM occurrence_event e WHERE e.occurrence_id = o.id AND e.note = 'not_counted' AND o.status = 'excused') AS not_counted, (SELECT c.code FROM category c WHERE c.id = t.category_id) AS category_code,
  (SELECT json_object('id', f.id, 'title', json(f.title), 'multiplier', f.multiplier_x10 / 10.0) FROM offer f WHERE f.id = o.offer_id) AS offer_json,
  (SELECT json_object('id', d.id, 'status', d.status, 'fromChildId', d.from_child_id, 'fromName', uf.first_name,
                      'toChildId', d.to_child_id, 'toName', ut.first_name)
     FROM occurrence_delegation d JOIN user uf ON uf.id = d.from_child_id JOIN user ut ON ut.id = d.to_child_id
    WHERE (d.occurrence_id = o.id OR d.new_occurrence_id = o.id) AND d.status IN ('proposed','accepted')
    ORDER BY d.id DESC LIMIT 1) AS delegation_json
  FROM occurrence o JOIN task t ON t.id = o.task_id JOIN user u ON u.id = o.child_id`;

/** Délai pour annuler une habitude validée automatiquement après « J'ai fini » (décision de Papa, 17 déc. 2026). */
export const CHILD_UNDO_AUTO_MS = 10 * 60_000;

/** « J'ai fini » annulable par l'enfant : tant qu'aucun parent n'a validé, ou 10 min pour une habitude validée automatiquement. */
export function childCanUndo(o: OccRow, now = Date.now()): boolean {
  if (o.status === 'submitted') return true;
  return o.status === 'validated' && o.kind === 'habit' && o.auto_validate === 1 && (o.decided_by ?? null) === null
    && !!o.decided_at && Date.parse(o.decided_at) >= now - CHILD_UNDO_AUTO_MS;
}

export function occDto(o: OccRow) {
  return {
    id: o.id, taskId: o.task_id, kind: o.kind, childId: o.child_id, childName: o.first_name, date: o.scheduled_date,
    dueAt: o.due_at, dayMoment: o.day_moment, weeklyTarget: o.weekly_target, title: j(o.title_snapshot), categoryId: o.category_id,
    coinsPlanned: o.coins_planned, xpPlanned: o.xp_planned, coinsAwarded: o.coins_awarded, xpAwarded: o.xp_awarded,
    status: o.status, submittedAt: o.submitted_at, decidedAt: o.decided_at, decisionNote: o.decision_note,
    delegated: o.delegation_id !== null, delegation: j(o.delegation_json),
    // Offre « pièces multipliées » appliquée à cette mission (null sinon).
    offer: j(o.offer_json),
    // Ce que gagnerait un frère ou une sœur qui la reçoit (pièces de la tâche ×2, sans le bonus d'une offre).
    delegateCoins: delegatedCoins(o.task_coins, o.xp_planned),
    // V1.2 : facultative ce jour-là (mission facultative ou jour d'anniversaire), pictogramme et photo.
    optional: o.optional === 1,
    picto: o.picto ?? suggestPicto(j(o.title_snapshot), o.category_code),
    photoUrl: taskPhotoUrl(o.task_id, o.photo_path),
    // « L'oubli compte » pour cette tâche, et « Pas faite » (pas faite, sans oubli, car l'oubli ne compte pas).
    countsMissed: o.counts_missed === 1, notDone: o.not_counted === 1,
    // L'enfant peut annuler son « J'ai fini » (décisions de Papa, 17 déc. 2026).
    childUndo: childCanUndo(o),
    // Espace Lecture : chapitre d'un livre (affiché dans « Ma lecture », pas dans la liste des missions du jour).
    bookId: o.book_id ?? null, chapter: o.chapter ?? null,
  };
}

export const taskPhotoUrl = (taskId: number, p: string | null) => (p ? `/api/tasks/${taskId}/photo?v=${encodeURIComponent(p.split('/').pop()!)}` : null);

function taskDto(db: DB, t: TaskRow & Record<string, unknown>) {
  // Un compte archivé n'apparaît pas dans le formulaire : on ne le renvoie pas non plus (il bloquerait l'enregistrement).
  const kids = db.prepare(`SELECT a.child_id FROM task_assignee a JOIN user u ON u.id = a.child_id
      WHERE a.task_id = ? AND a.removed_at IS NULL AND u.status <> 'archived'`).all(t.id) as { child_id: number }[];
  return {
    id: t.id, kind: t.kind, templateId: t.template_id ?? null, title: j(t.title), description: j(t.description as string | null),
    categoryId: t.category_id ?? null, coins: t.coins, xp: t.xp, tags: j(t.tags as string), recurrence: j(t.recurrence),
    startDate: t.start_date, endDate: t.end_date, dueTime: t.due_time, dayMoment: (t.moment as string | null) ?? null,
    weeklyTarget: t.weekly_target ?? null, autoValidate: t.auto_validate === 1, status: t.status, suspendedUntil: t.suspended_until,
    optional: t.optional === 1, countsMissed: t.counts_missed !== 0, picto: (t.picto as string | null) ?? null,
    pictoSuggested: suggestPicto(j(t.title), t.category_id ? ((db.prepare('SELECT code FROM category WHERE id = ?').get(t.category_id) as { code: string | null } | undefined)?.code ?? null) : null),
    photoUrl: taskPhotoUrl(t.id, (t.photo_path as string | null) ?? null),
    childIds: kids.map((k) => k.child_id), createdAt: t.created_at,
  };
}

function templateDto(r: Record<string, unknown>) {
  return {
    id: r.id, kind: r.kind, isLibrary: r.family_id === null, categoryId: r.category_id, title: j(r.title as string),
    description: j(r.description as string | null), coins: r.coins, xp: r.xp, suggestedMinAge: r.suggested_min_age,
    suggestedMaxAge: r.suggested_max_age, tags: j(r.tags as string),
  };
}

// ---------------------------------------------------------------- Routes
export async function missionRoutes(app: FastifyInstance, ctx: AppContext) {
  const { db } = ctx;

  function checkChildren(u: SessionUser, ids: number[]) {
    const uniq = [...new Set(ids)];
    const n = (db.prepare(`SELECT count(*) AS n FROM user WHERE role = 'child' AND family_id = ? AND status <> 'archived' AND id IN (${uniq.map(() => '?').join(',')})`)
      .get(u.familyId, ...uniq) as { n: number }).n;
    if (n !== uniq.length) throw badRequest('task.invalid_children');
    return uniq;
  }

  function checkCategory(u: SessionUser, id: number | null | undefined) {
    if (id == null) return;
    const c = db.prepare("SELECT family_id FROM category WHERE id = ? AND scope = 'mission' AND archived_at IS NULL").get(id) as { family_id: number | null } | undefined;
    if (!c || (c.family_id !== null && c.family_id !== u.familyId)) throw badRequest('category.invalid');
  }

  function getTask(u: SessionUser, id: number): TaskRow & Record<string, unknown> {
    const t = db.prepare('SELECT * FROM task WHERE id = ?').get(id) as (TaskRow & Record<string, unknown>) | undefined;
    if (!t || t.family_id !== u.familyId) throw notFound('task.not_found');
    return t;
  }

  /** Le parent invité ne voit que les enfants de son séjour. */
  const guestChildOf = (u: SessionUser, childId: number) =>
    Boolean(db.prepare("SELECT 1 FROM user WHERE id = ? AND role = 'child' AND guest_stay_id = ?").get(childId, u.guestStayId));

  /** Occurrence accessible : celle d'un enfant de la famille (parent) ou la sienne (enfant). Sinon 404. */
  function getOcc(u: SessionUser, id: number): OccRow {
    const o = db.prepare(`${OCC_SELECT} WHERE o.id = ?`).get(id) as OccRow | undefined;
    if (!o || o.family_id !== u.familyId || (u.role === 'child' && o.child_id !== u.id)
      || (u.guestParent && !guestChildOf(u, o.child_id))) throw notFound('occurrence.not_found');
    return o;
  }

  function setStatus(o: OccRow, to: string, actor: number | null, note?: string, extra: Record<string, unknown> = {}) {
    const cols = Object.keys(extra);
    db.prepare(`UPDATE occurrence SET status = ?, decision_note = COALESCE(?, decision_note) ${cols.map((c) => `, ${c} = ?`).join('')} WHERE id = ?`)
      .run(to, note ?? null, ...Object.values(extra), o.id);
    db.prepare('INSERT INTO occurrence_event(occurrence_id, from_status, to_status, actor_id, note) VALUES (?,?,?,?,?)')
      .run(o.id, o.status, to, actor, note ?? null);
    // Une proposition de délégation encore sans réponse n'a plus de sens si la mission est faite, validée, dispensée ou annulée.
    if (!['planned', 'rejected'].includes(to)) {
      db.prepare("UPDATE occurrence_delegation SET status = 'cancelled', decided_at = ?, decided_by = ? WHERE occurrence_id = ? AND status = 'proposed'")
        .run(isoNow(), actor, o.id);
    }
  }

  // -------------------------------------------- Catégories
  app.get('/api/categories', async (req) => {
    const u = requireUser(req);
    const { scope } = z.object({ scope: z.enum(['mission', 'reward', 'badge', 'document']).default('mission') }).parse(req.query);
    const rows = db.prepare('SELECT id, family_id, code, name, icon, sort FROM category WHERE scope = ? AND archived_at IS NULL AND (family_id IS NULL OR family_id = ?) ORDER BY sort, id')
      .all(scope, u.familyId) as Record<string, unknown>[];
    return { categories: rows.map((r) => ({ id: r.id, code: r.code, name: j(r.name as string), icon: r.icon, isLibrary: r.family_id === null })) };
  });

  app.post('/api/categories', async (req, reply) => {
    const u = requireParent(req);
    const b = z.object({ scope: z.enum(['mission', 'reward']).default('mission'), name: Text(60), icon: z.string().max(20).nullable().default(null) }).strict().parse(req.body);
    const r = db.prepare('INSERT INTO category(family_id, scope, name, icon, sort) VALUES (?,?,?,?,100)').run(u.familyId, b.scope, JSON.stringify(b.name), b.icon);
    audit(db, { familyId: u.familyId, actorId: u.id, action: 'category.create', entityType: 'category', entityId: Number(r.lastInsertRowid) });
    reply.code(201);
    return { id: Number(r.lastInsertRowid) };
  });

  // -------------------------------------------- Bibliothèque de modèles
  app.get('/api/mission-templates', async (req) => {
    const u = requireParent(req);
    const { kind } = z.object({ kind: Kind.optional() }).parse(req.query);
    const rows = db.prepare(`SELECT * FROM mission_template WHERE archived_at IS NULL AND (family_id IS NULL OR family_id = ?) ${kind ? 'AND kind = ?' : ''}
      ORDER BY COALESCE(suggested_min_age, 99), id`).all(...(kind ? [u.familyId, kind] : [u.familyId])) as Record<string, unknown>[];
    return { templates: rows.map(templateDto) };
  });

  app.post('/api/mission-templates', async (req, reply) => {
    const u = requireParent(req);
    const b = TemplateBody.parse(req.body);
    checkCategory(u, b.categoryId);
    const r = db.prepare(`INSERT INTO mission_template(family_id, kind, category_id, title, description, coins, xp, suggested_min_age, suggested_max_age, tags, created_by)
      VALUES (?,?,?,?,?,?,?,?,?,?,?)`).run(u.familyId, b.kind, b.categoryId, JSON.stringify(b.title), b.description ? JSON.stringify(b.description) : null,
      b.coins, b.xp, b.suggestedMinAge, b.suggestedMaxAge, JSON.stringify(b.tags), u.id);
    const id = Number(r.lastInsertRowid);
    audit(db, { familyId: u.familyId, actorId: u.id, action: 'template.create', entityType: 'mission_template', entityId: id });
    reply.code(201);
    return { template: templateDto(db.prepare('SELECT * FROM mission_template WHERE id = ?').get(id) as Record<string, unknown>) };
  });

  app.patch('/api/mission-templates/:id', async (req) => {
    const u = requireParent(req);
    const { id } = IdParam.parse(req.params);
    const t = db.prepare('SELECT family_id FROM mission_template WHERE id = ?').get(id) as { family_id: number | null } | undefined;
    if (!t) throw notFound();
    if (t.family_id === null) throw new AppError(403, 'template.library_readonly');
    if (t.family_id !== u.familyId) throw notFound();
    const b = TemplatePatch.parse(req.body);
    checkCategory(u, b.categoryId);
    const map: Record<string, string> = { kind: 'kind', categoryId: 'category_id', title: 'title', description: 'description', coins: 'coins', xp: 'xp', suggestedMinAge: 'suggested_min_age', suggestedMaxAge: 'suggested_max_age', tags: 'tags' };
    const entries = Object.entries(b).filter(([, v]) => v !== undefined);
    if (entries.length) {
      db.prepare(`UPDATE mission_template SET ${entries.map(([k]) => `${map[k]} = ?`).join(', ')}, updated_at = ? WHERE id = ?`)
        .run(...entries.map(([, v]) => (typeof v === 'object' && v !== null ? JSON.stringify(v) : v)), isoNow(), id);
    }
    audit(db, { familyId: u.familyId, actorId: u.id, action: 'template.update', entityType: 'mission_template', entityId: id });
    return { template: templateDto(db.prepare('SELECT * FROM mission_template WHERE id = ?').get(id) as Record<string, unknown>) };
  });

  app.post('/api/mission-templates/:id/archive', async (req) => {
    const u = requireParent(req);
    const { id } = IdParam.parse(req.params);
    const t = db.prepare('SELECT family_id FROM mission_template WHERE id = ?').get(id) as { family_id: number | null } | undefined;
    if (!t || t.family_id !== u.familyId) throw t?.family_id === null ? new AppError(403, 'template.library_readonly') : notFound();
    db.prepare('UPDATE mission_template SET archived_at = ? WHERE id = ?').run(isoNow(), id);
    audit(db, { familyId: u.familyId, actorId: u.id, action: 'template.archive', entityType: 'mission_template', entityId: id });
    return { ok: true };
  });

  // -------------------------------------------- Tâches (missions et habitudes)
  app.get('/api/tasks', async (req) => {
    const u = requireParent(req);
    const q = z.object({ kind: Kind.optional(), includeArchived: z.enum(['0', '1']).default('0') }).parse(req.query);
    const rows = db.prepare(`SELECT * FROM task WHERE family_id = ? ${q.kind ? 'AND kind = ?' : ''} ${q.includeArchived === '1' ? '' : "AND status <> 'archived'"} ORDER BY created_at DESC`)
      .all(...(q.kind ? [u.familyId, q.kind] : [u.familyId])) as (TaskRow & Record<string, unknown>)[];
    return { tasks: rows.map((t) => taskDto(db, t)) };
  });

  app.get('/api/tasks/:id', async (req) => {
    const u = requireParent(req);
    return { task: taskDto(db, getTask(u, IdParam.parse(req.params).id)) };
  });

  app.post('/api/tasks', async (req, reply) => {
    const u = requireParent(req);
    const b = TaskCreate.parse(req.body);
    if (b.endDate && b.endDate < b.startDate) throw badRequest('task.end_before_start');
    // Une habitude est par nature récurrente.
    if (b.kind === 'habit' && b.recurrence.type === 'once') throw badRequest('habit.must_recur');
    if (b.kind !== 'habit' && b.autoValidate) throw badRequest('task.auto_validate_habit_only');
    checkCategory(u, b.categoryId);
    if (b.templateId) {
      const tp = db.prepare('SELECT family_id, tags FROM mission_template WHERE id = ?').get(b.templateId) as { family_id: number | null; tags: string } | undefined;
      if (!tp || (tp.family_id !== null && tp.family_id !== u.familyId)) throw badRequest('template.invalid');
      // Les étiquettes du modèle (rangement, éducatif, entraide…) servent aux badges : on les reprend si rien n'est précisé.
      if (!b.tags.length) b.tags = JSON.parse(tp.tags) as string[];
    }
    // Important : l'âge n'empêche jamais d'attribuer une mission. Seule l'appartenance à la famille est vérifiée.
    const kids = checkChildren(u, b.childIds);
    const id = db.transaction(() => {
      const r = db.prepare(`INSERT INTO task(family_id, kind, template_id, category_id, title, description, coins, xp, tags, recurrence,
          start_date, end_date, due_time, moment, weekly_target, auto_validate, optional, counts_missed, picto, created_by)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
        u.familyId, b.kind, b.templateId, b.categoryId, JSON.stringify(b.title), b.description ? JSON.stringify(b.description) : null,
        b.coins, b.xp, JSON.stringify(b.tags), JSON.stringify(b.recurrence), b.startDate, b.endDate, b.dueTime, b.dayMoment, b.weeklyTarget, b.autoValidate ? 1 : 0,
        b.optional ? 1 : 0, b.countsMissed ? 1 : 0, b.picto, u.id);
      const taskId = Number(r.lastInsertRowid);
      const ins = db.prepare('INSERT INTO task_assignee(task_id, child_id) VALUES (?, ?)');
      for (const c of kids) {
        ins.run(taskId, c);
        notify(db, c, 'mission_assigned', { taskId, kind: b.kind, title: b.title }, `assigned:${taskId}`);
      }
      audit(db, { familyId: u.familyId, actorId: u.id, action: `${b.kind}.create`, entityType: 'task', entityId: taskId, data: { childIds: kids, coins: b.coins, xp: b.xp } });
      return taskId;
    })();
    const today = todayIn(familyTimezone(db, u.familyId));
    syncFamilyGuests(db, u.familyId); // les invités suivent leur enfant modèle
    ensureOccurrences(db, u.familyId, b.recurrence.type === 'once' ? b.startDate : today, addDays(today, HORIZON_DAYS), id);
    reply.code(201);
    return { task: taskDto(db, getTask(u, id)) };
  });

  app.patch('/api/tasks/:id', async (req) => {
    const u = requireParent(req);
    const t = getTask(u, IdParam.parse(req.params).id);
    if (t.status === 'archived') throw badRequest('task.archived');
    const b = TaskPatch.parse(req.body);
    checkCategory(u, b.categoryId);
    const start = b.startDate ?? t.start_date;
    const end = b.endDate !== undefined ? b.endDate : t.end_date;
    if (end && end < start) throw badRequest('task.end_before_start');
    if (t.kind === 'habit' && b.recurrence?.type === 'once') throw badRequest('habit.must_recur');
    if (t.kind !== 'habit' && b.autoValidate) throw badRequest('task.auto_validate_habit_only');
    const kids = b.childIds ? checkChildren(u, b.childIds) : null;
    const map: Record<string, string> = { title: 'title', description: 'description', categoryId: 'category_id', coins: 'coins', xp: 'xp', tags: 'tags',
      recurrence: 'recurrence', startDate: 'start_date', endDate: 'end_date', dueTime: 'due_time', dayMoment: 'moment', weeklyTarget: 'weekly_target',
      autoValidate: 'auto_validate', optional: 'optional', countsMissed: 'counts_missed', picto: 'picto' };
    const entries = Object.entries(b).filter(([k, v]) => k !== 'childIds' && v !== undefined);
    db.transaction(() => {
      if (entries.length) {
        db.prepare(`UPDATE task SET ${entries.map(([k]) => `${map[k]} = ?`).join(', ')}, updated_at = ? WHERE id = ?`)
          .run(...entries.map(([, v]) => (typeof v === 'boolean' ? (v ? 1 : 0) : typeof v === 'object' && v !== null ? JSON.stringify(v) : v)), isoNow(), t.id);
      }
      if (kids) {
        const current = new Set((db.prepare('SELECT child_id FROM task_assignee WHERE task_id = ? AND removed_at IS NULL').all(t.id) as { child_id: number }[]).map((r) => r.child_id));
        for (const c of current) if (!kids.includes(c)) db.prepare('UPDATE task_assignee SET removed_at = ? WHERE task_id = ? AND child_id = ?').run(isoNow(), t.id, c);
        for (const c of kids) if (!current.has(c)) {
          db.prepare(`INSERT INTO task_assignee(task_id, child_id) VALUES (?, ?)
            ON CONFLICT(task_id, child_id) DO UPDATE SET removed_at = NULL, assigned_at = excluded.assigned_at`).run(t.id, c);
          notify(db, c, 'mission_assigned', { taskId: t.id, kind: t.kind, title: b.title ?? j(t.title) }, `assigned:${t.id}`);
        }
      }
      audit(db, { familyId: u.familyId, actorId: u.id, action: `${t.kind}.update`, entityType: 'task', entityId: t.id, data: { fields: Object.keys(b) } });
    })();
    rescheduleTask(db, u.familyId, t.id);
    syncFamilyGuests(db, u.familyId); // les invités suivent leur enfant modèle
    return { task: taskDto(db, getTask(u, t.id)) };
  });

  // ------------------------------------------------ Photo d'une mission (V1.2, surtout pour les moins de 9 ans)
  app.post('/api/tasks/:id/photo', async (req) => {
    const u = requireParent(req);
    const t = getTask(u, IdParam.parse(req.params).id);
    const file = await req.file({ limits: { fileSize: MAX_PHOTO_BYTES, files: 1 } });
    if (!file) throw badRequest('photo.missing');
    const buf = await file.toBuffer().catch(() => { throw badRequest('photo.too_large'); });
    if (file.file.truncated) throw badRequest('photo.too_large');
    const kind = detectImage(buf);
    if (!kind) throw badRequest('photo.invalid_format');
    const rel = path.posix.join('taskphotos', `${u.familyId}-${t.id}-${Date.now()}-${crypto.randomBytes(4).toString('hex')}.${kind.ext}`);
    const abs = path.join(ctx.config.dataDir, 'uploads', rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, buf);
    // L'ancienne photo est gardée sur le disque (rien n'est effacé définitivement) ; seule la référence change.
    db.prepare('UPDATE task SET photo_path = ?, updated_at = ? WHERE id = ?').run(rel, isoNow(), t.id);
    audit(db, { familyId: u.familyId, actorId: u.id, action: `${t.kind}.photo`, entityType: 'task', entityId: t.id });
    return { task: taskDto(db, getTask(u, t.id)) };
  });

  app.delete('/api/tasks/:id/photo', async (req) => {
    const u = requireParent(req);
    const t = getTask(u, IdParam.parse(req.params).id);
    db.prepare('UPDATE task SET photo_path = NULL, updated_at = ? WHERE id = ?').run(isoNow(), t.id);
    audit(db, { familyId: u.familyId, actorId: u.id, action: `${t.kind}.photo_removed`, entityType: 'task', entityId: t.id });
    return { task: taskDto(db, getTask(u, t.id)) };
  });

  app.get('/api/tasks/:id/photo', async (req, reply) => {
    const u = requireUser(req);
    const r = db.prepare('SELECT photo_path FROM task WHERE id = ? AND family_id = ?').get(IdParam.parse(req.params).id, u.familyId) as { photo_path: string | null } | undefined;
    if (!r?.photo_path) throw notFound();
    const abs = path.join(ctx.config.dataDir, 'uploads', r.photo_path);
    if (!fs.existsSync(abs)) throw notFound();
    reply.header('Cache-Control', 'private, max-age=86400').type(MIME_BY_EXT[path.extname(abs).slice(1)] ?? 'application/octet-stream');
    return fs.readFileSync(abs);
  });

  app.post('/api/tasks/:id/status', async (req) => {
    const u = requireParent(req);
    const t = getTask(u, IdParam.parse(req.params).id);
    const b = z.object({ status: z.enum(['active', 'suspended', 'archived']), until: DateStr.nullable().default(null) }).strict().parse(req.body);
    if (t.status === 'archived') throw badRequest('task.archived');
    db.prepare('UPDATE task SET status = ?, suspended_until = ?, archived_at = ?, updated_at = ? WHERE id = ?')
      .run(b.status, b.status === 'suspended' ? b.until : null, b.status === 'archived' ? isoNow() : null, isoNow(), t.id);
    audit(db, { familyId: u.familyId, actorId: u.id, action: `${t.kind}.${b.status}`, entityType: 'task', entityId: t.id, data: { until: b.until } });
    rescheduleTask(db, u.familyId, t.id);
    syncFamilyGuests(db, u.familyId); // les invités suivent leur enfant modèle
    return { task: taskDto(db, getTask(u, t.id)) };
  });

  // -------------------------------------------- Exceptions : jour sauté, jour de repos, report
  const ExceptionBody = z.object({
    date: DateStr,
    kind: z.enum(['skip', 'rest', 'postpone']),
    postponedTo: DateStr.nullable().default(null),
    childId: z.number().int().positive().nullable().default(null),
    reason: z.string().trim().max(300).nullable().default(null),
  }).strict();

  app.get('/api/tasks/:id/exceptions', async (req) => {
    const u = requireParent(req);
    const t = getTask(u, IdParam.parse(req.params).id);
    const rows = db.prepare(`SELECT e.id, e.child_id AS childId, e.date, e.kind, e.postponed_to AS postponedTo, e.reason, e.created_at AS createdAt
      FROM task_exception e WHERE e.task_id = ? ORDER BY e.date`).all(t.id);
    return { exceptions: rows };
  });

  app.post('/api/tasks/:id/exceptions', async (req, reply) => {
    const u = requireParent(req);
    const t = getTask(u, IdParam.parse(req.params).id);
    if (t.status === 'archived') throw badRequest('task.archived');
    const b = ExceptionBody.parse(req.body);
    const today = todayIn(familyTimezone(db, u.familyId));
    // On ne réécrit pas le passé : les exceptions concernent aujourd'hui ou plus tard.
    if (b.date < today) throw badRequest('exception.past');
    if (b.kind === 'postpone') {
      if (!b.postponedTo) throw badRequest('exception.postpone_date_required');
      if (b.postponedTo <= b.date) throw badRequest('exception.postpone_must_be_later');
      // Le jour d'arrivée ne doit pas déjà contenir cette même tâche (sinon les deux se confondraient).
      const freed = db.prepare("SELECT 1 FROM task_exception WHERE task_id = ? AND date = ? AND kind IN ('skip','rest','postpone')").get(t.id, b.postponedTo);
      if (taskMatchesDate(t, b.postponedTo) && !freed) throw new AppError(409, 'exception.target_already_planned');
    } else if (b.postponedTo) throw badRequest('validation');
    if (b.childId !== null) {
      const ok = db.prepare('SELECT 1 FROM task_assignee WHERE task_id = ? AND child_id = ? AND removed_at IS NULL').get(t.id, b.childId);
      if (!ok) throw badRequest('task.invalid_children');
    }
    const dup = db.prepare('SELECT 1 FROM task_exception WHERE task_id = ? AND date = ? AND (child_id IS ? OR child_id IS NULL OR ? IS NULL)').get(t.id, b.date, b.childId, b.childId);
    if (dup) throw new AppError(409, 'exception.exists');
    // Une occurrence déjà commencée (signalée, validée…) ne peut plus être déplacée.
    const started = db.prepare(`SELECT 1 FROM occurrence WHERE task_id = ? AND scheduled_date = ? AND status NOT IN ('planned','cancelled') ${b.childId ? 'AND child_id = ?' : ''}`)
      .get(...(b.childId ? [t.id, b.date, b.childId] : [t.id, b.date]));
    if (started) throw new AppError(409, 'exception.already_started');
    const r = db.prepare('INSERT INTO task_exception(task_id, child_id, date, kind, postponed_to, reason, created_by) VALUES (?,?,?,?,?,?,?)')
      .run(t.id, b.childId, b.date, b.kind, b.postponedTo, b.reason, u.id);
    audit(db, { familyId: u.familyId, actorId: u.id, action: `exception.${b.kind}`, entityType: 'task', entityId: t.id, data: { date: b.date, postponedTo: b.postponedTo, childId: b.childId } });
    rescheduleTask(db, u.familyId, t.id);
    reply.code(201);
    return { id: Number(r.lastInsertRowid) };
  });

  app.delete('/api/tasks/:id/exceptions/:exId', async (req) => {
    const u = requireParent(req);
    const { id, exId } = z.object({ id: z.coerce.number().int().positive(), exId: z.coerce.number().int().positive() }).parse(req.params);
    const t = getTask(u, id);
    const e = db.prepare('SELECT date, postponed_to FROM task_exception WHERE id = ? AND task_id = ?').get(exId, t.id) as { date: string; postponed_to: string | null } | undefined;
    if (!e) throw notFound();
    const today = todayIn(familyTimezone(db, u.familyId));
    if (e.date <= today) throw badRequest('exception.past');
    // Si le jour de report a déjà été entamé, on ne peut plus annuler le report.
    if (e.postponed_to) {
      const started = db.prepare("SELECT 1 FROM occurrence WHERE task_id = ? AND scheduled_date = ? AND status NOT IN ('planned','cancelled')").get(t.id, e.postponed_to);
      if (started) throw new AppError(409, 'exception.already_started');
      db.prepare("DELETE FROM occurrence WHERE task_id = ? AND scheduled_date = ? AND status = 'planned' AND NOT EXISTS (SELECT 1 FROM occurrence_event ev WHERE ev.occurrence_id = occurrence.id)")
        .run(t.id, e.postponed_to);
    }
    db.prepare('DELETE FROM task_exception WHERE id = ?').run(exId);
    audit(db, { familyId: u.familyId, actorId: u.id, action: 'exception.remove', entityType: 'task', entityId: t.id, data: { date: e.date } });
    rescheduleTask(db, u.familyId, t.id);
    return { ok: true };
  });

  // -------------------------------------------- Occurrences (planning du jour, validation)
  app.get('/api/occurrences', async (req) => {
    const u = requireUser(req);
    const today = todayIn(familyTimezone(db, u.familyId));
    const q = z.object({
      from: DateStr.optional(), to: DateStr.optional(),
      childId: z.coerce.number().int().positive().optional(),
      status: z.enum(['planned', 'submitted', 'validated', 'rejected', 'excused', 'cancelled', 'missed']).optional(),
      kind: Kind.optional(),
    }).parse(req.query);
    const from = q.from ?? today;
    const to = q.to ?? from;
    if (to < from || addDays(from, 62) < to) throw badRequest('range.invalid');
    // Un enfant ne voit que ses propres occurrences, quel que soit le filtre demandé.
    const childId = u.role === 'child' ? u.id : q.childId;
    ensureOccurrences(db, u.familyId, from, to);
    const where = ['t.family_id = ?', 'o.scheduled_date BETWEEN ? AND ?'];
    const params: unknown[] = [u.familyId, from, to];
    if (childId) { where.push('o.child_id = ?'); params.push(childId); }
    if (q.status) { where.push('o.status = ?'); params.push(q.status); }
    if (q.kind) { where.push('t.kind = ?'); params.push(q.kind); }
    const rows = db.prepare(`${OCC_SELECT} WHERE ${where.join(' AND ')} ORDER BY o.scheduled_date, COALESCE(o.due_at, '99'), o.id`).all(...params) as OccRow[];
    return { today, occurrences: rows.map(occDto) };
  });

  /** Missions signalées terminées et en attente de validation (toutes dates). */
  app.get('/api/occurrences/pending', async (req) => {
    const u = requireParent(req);
    const rows = db.prepare(`${OCC_SELECT} WHERE t.family_id = ? AND o.status = 'submitted' ORDER BY o.submitted_at`).all(u.familyId) as OccRow[];
    return { occurrences: rows.map(occDto) };
  });

  app.get('/api/occurrences/:id/history', async (req) => {
    const u = requireUser(req);
    const o = getOcc(u, IdParam.parse(req.params).id);
    const ev = db.prepare(`SELECT e.from_status, e.to_status, e.note, e.at, u.first_name AS actor FROM occurrence_event e
      LEFT JOIN user u ON u.id = e.actor_id WHERE e.occurrence_id = ? ORDER BY e.id`).all(o.id);
    return { occurrence: occDto(o), events: ev };
  });

  /** L'enfant signale qu'il a terminé. Il ne peut jamais valider lui-même. */
  app.post('/api/occurrences/:id/submit', async (req) => {
    const u = requireUser(req);
    if (u.role !== 'child') throw forbidden();
    const o = getOcc(u, IdParam.parse(req.params).id);
    const today = todayIn(familyTimezone(db, u.familyId));
    if (o.scheduled_date > today) throw badRequest('occurrence.future');
    if (!['planned', 'rejected'].includes(o.status)) throw new AppError(409, 'occurrence.not_submittable');
    // Proposée à un frère ou une sœur : il faut d'abord annuler la proposition (ou attendre la réponse).
    if (db.prepare("SELECT 1 FROM occurrence_delegation WHERE occurrence_id = ? AND status = 'proposed'").get(o.id)) {
      throw new AppError(409, 'delegation.pending');
    }
    db.transaction(() => {
      setStatus(o, 'submitted', u.id, undefined, { submitted_at: isoNow() });
      audit(db, { familyId: u.familyId, actorId: u.id, action: 'occurrence.submit', entityType: 'occurrence', entityId: o.id });
      if (o.kind === 'habit' && o.auto_validate === 1) {
        // Habitude en validation automatique (choisie par le parent) : créditée tout de suite, sans action d'un parent.
        const xp = xpOf(db, o.child_id);
        validateOne(getOcc(u, o.id), null, u.familyId);
        afterLedgerChange(db, o.child_id, xp);
      } else {
        // Une notification par jour et par enfant, qui se met à jour (« Lina : 5 missions à valider »).
        // Parents de la maison, et le parent invité seulement pour son propre enfant.
        const parents = db.prepare("SELECT id FROM user WHERE family_id = ? AND role = 'parent' AND status = 'active' AND (guest_stay_id IS NULL OR guest_stay_id IS ?)")
          .all(u.familyId, u.guestStayId) as { id: number }[];
        for (const p of parents) notifyMerge(db, p.id, 'mission_submitted', `submitted:${today}:${u.id}`, { childId: u.id, childName: o.first_name },
          { occurrenceId: o.id, title: j(o.title_snapshot) });
      }
    })();
    return { occurrence: occDto(getOcc(u, o.id)) };
  });

  /** Valide une occurrence et crédite ses pièces et XP (valeurs figées). actorId = null : validation automatique. */
  function validateOne(o: OccRow, actorId: number | null, familyId: number, note?: string) {
    setStatus(o, 'validated', actorId, note, { coins_awarded: o.coins_planned, xp_awarded: o.xp_planned, decided_at: isoNow(), decided_by: actorId });
    record(db, { childId: o.child_id, currency: 'coins', direction: 'credit', amount: o.coins_planned, sourceType: 'occurrence', sourceId: o.id, actorId });
    record(db, { childId: o.child_id, currency: 'xp', direction: 'credit', amount: o.xp_planned, sourceType: 'occurrence', sourceId: o.id, actorId });
    // Un récap par jour pour l'enfant (« Aujourd'hui : 8 missions validées »), qui se met à jour.
    notifyMerge(db, o.child_id, 'mission_validated', `validated:${todayIn(familyTimezone(db, familyId))}`, {},
      { occurrenceId: o.id, title: j(o.title_snapshot), coins: o.coins_planned, xp: o.xp_planned });
    unmergeSubmitted(db, o.id);
    audit(db, { familyId, actorId, action: 'occurrence.validate', entityType: 'occurrence', entityId: o.id,
      data: { childId: o.child_id, coins: o.coins_planned, xp: o.xp_planned, ...(actorId === null ? { auto: true } : {}) } });
  }

  /**
   * Validation par le parent (une ou plusieurs occurrences). Tout ou rien : si une seule échoue, aucune n'est validée.
   * Les pièces et XP sont figés à cet instant (valeurs prévues de l'occurrence) et crédités dans le registre.
   */
  app.post('/api/occurrences/validate', async (req) => {
    const u = requireValidator(req);
    const { ids, note } = Ids.parse(req.body);
    const uniq = [...new Set(ids)];
    const result = db.transaction(() => {
      const totals = new Map<number, { childId: number; childName: string; coins: number; xp: number; count: number }>();
      const xpBefore = new Map<number, number>();
      for (const id of uniq) {
        const o = getOcc(u, id);
        if (!xpBefore.has(o.child_id)) xpBefore.set(o.child_id, xpOf(db, o.child_id));
        if (!['planned', 'submitted', 'rejected'].includes(o.status)) throw new AppError(409, 'occurrence.not_validatable', { id });
        validateOne(o, u.id, u.familyId, note);
        const tot = totals.get(o.child_id) ?? { childId: o.child_id, childName: o.first_name, coins: 0, xp: 0, count: 0 };
        tot.coins += o.coins_planned; tot.xp += o.xp_planned; tot.count += 1;
        totals.set(o.child_id, tot);
      }
      // Niveaux et badges : vérifiés dans la même transaction (tout ou rien).
      for (const [childId, xp] of xpBefore) afterLedgerChange(db, childId, xp);
      return [...totals.values()];
    })();
    return { validated: uniq.length, byChild: result };
  });

  /** Délai pendant lequel un parent peut annuler une validation faite par erreur (décision de Papa, 17 déc. 2026). */
  const UNDO_DAYS = 7;
  const undoLimit = () => new Date(Date.now() - UNDO_DAYS * 86_400_000).toISOString().replace(/\.\d{3}Z$/, 'Z');

  /** Validations des 7 derniers jours, les plus récentes d'abord (pour pouvoir les annuler). */
  app.get('/api/occurrences/validated', async (req) => {
    const u = requireParent(req);
    const rows = db.prepare(`${OCC_SELECT} WHERE t.family_id = ? AND o.status = 'validated' AND o.decided_at >= ? ORDER BY o.decided_at DESC, o.id DESC LIMIT 100`)
      .all(u.familyId, undoLimit()) as OccRow[];
    return { occurrences: rows.map(occDto), days: UNDO_DAYS };
  });

  /**
   * Annule une validation : la mission revient « en attente de validation ». Les pièces et l'XP gagnés sont retirés par
   * un mouvement correctif ; si l'enfant a déjà dépensé une partie, on retire ce qui reste (le solde ne descend pas sous 0).
   * Les badges déjà gagnés restent. Tout ou rien.
   */
  function unvalidateOne(o: OccRow, u: SessionUser) {
    if (o.status !== 'validated') throw new AppError(409, 'occurrence.not_validated', { id: o.id });
    if (!o.decided_at || o.decided_at < undoLimit()) throw new AppError(409, 'occurrence.undo_too_late', { id: o.id, days: UNDO_DAYS });
    const taken = takeBack(o, u.id);
    setStatus(o, 'submitted', u.id, undefined, { coins_awarded: null, xp_awarded: null, decided_at: null, decided_by: null,
      submitted_at: o.submitted_at ?? isoNow() });
    audit(db, { familyId: u.familyId, actorId: u.id, action: 'occurrence.unvalidate', entityType: 'occurrence', entityId: o.id,
      data: { childId: o.child_id, coins: taken.coins, xp: taken.xp, planned: { coins: o.coins_awarded, xp: o.xp_awarded } } });
    return taken;
  }

  /** Retire les pièces et l'XP crédités pour une occurrence (ce qui reste si une partie est déjà dépensée). */
  function takeBack(o: OccRow, actorId: number) {
    const credits = db.prepare(`SELECT l.id, l.currency, l.amount FROM ledger_entry l WHERE l.source_type = 'occurrence' AND l.source_id = ?
      AND l.direction = 'credit' AND NOT EXISTS (SELECT 1 FROM ledger_entry c WHERE c.corrects_entry_id = l.id)`).all(o.id) as
      { id: number; currency: 'coins' | 'xp'; amount: number }[];
    const taken = { coins: 0, xp: 0 };
    for (const c of credits) {
      const bal = balance(db, o.child_id);
      const amount = Math.min(c.amount, c.currency === 'coins' ? bal.coins : bal.xp);
      record(db, { childId: o.child_id, currency: c.currency, direction: 'debit', amount, sourceType: 'correction', sourceId: o.id,
        correctsEntryId: c.id, reason: 'validation_undo', actorId });
      taken[c.currency] += amount;
    }
    return taken;
  }

  /**
   * L'enfant annule son « J'ai fini » appuyé par erreur : la mission redevient « à faire » (ou « à refaire »)
   * et disparaît de la notification des parents. Habitude validée automatiquement : pièces et XP retirés (10 min).
   */
  app.post('/api/occurrences/:id/unsubmit', async (req) => {
    const u = requireUser(req);
    if (u.role !== 'child') throw forbidden();
    const o = getOcc(u, IdParam.parse(req.params).id);
    if (!childCanUndo(o)) throw new AppError(409, 'occurrence.not_unsubmittable');
    db.transaction(() => {
      let cur = o;
      if (o.status === 'validated') {
        takeBack(o, u.id);
        setStatus(o, 'submitted', u.id, undefined, { coins_awarded: null, xp_awarded: null, decided_at: null, decided_by: null });
        cur = getOcc(u, o.id);
      }
      // Statut d'avant « J'ai fini » : « à refaire » si un parent l'avait refusée, sinon « à faire ».
      const prev = db.prepare("SELECT from_status FROM occurrence_event WHERE occurrence_id = ? AND to_status = 'submitted' AND from_status IN ('planned','rejected') ORDER BY id DESC LIMIT 1")
        .get(o.id) as { from_status: string } | undefined;
      setStatus(cur, prev?.from_status ?? 'planned', u.id, undefined, { submitted_at: null });
      unmergeSubmitted(db, o.id);
      audit(db, { familyId: u.familyId, actorId: u.id, action: 'occurrence.unsubmit', entityType: 'occurrence', entityId: o.id });
    })();
    return { occurrence: occDto(getOcc(u, o.id)) };
  });

  app.post('/api/occurrences/unvalidate', async (req) => {
    const u = requireParent(req);
    const { ids } = Ids.parse(req.body);
    const uniq = [...new Set(ids)];
    const byChild = db.transaction(() => {
      const totals = new Map<number, { childId: number; childName: string; coins: number; xp: number; count: number }>();
      for (const id of uniq) {
        const o = getOcc(u, id);
        const taken = unvalidateOne(o, u);
        const tot = totals.get(o.child_id) ?? { childId: o.child_id, childName: o.first_name, coins: 0, xp: 0, count: 0 };
        tot.coins += taken.coins; tot.xp += taken.xp; tot.count += 1;
        totals.set(o.child_id, tot);
      }
      return [...totals.values()];
    })();
    return { unvalidated: uniq.length, byChild };
  });

  /** Refuse une occurrence (« à refaire »). groupKey : refus groupé, une seule ligne dans les notifications de l'enfant. */
  function rejectOne(o: OccRow, u: SessionUser, note?: string, groupKey?: string) {
    if (!['planned', 'submitted'].includes(o.status)) throw new AppError(409, 'occurrence.not_rejectable', { id: o.id });
    setStatus(o, 'rejected', u.id, note, { decided_at: isoNow(), decided_by: u.id });
    unmergeSubmitted(db, o.id);
    notify(db, o.child_id, 'mission_rejected', { occurrenceId: o.id, title: j(o.title_snapshot), note: note ?? null }, groupKey);
    audit(db, { familyId: u.familyId, actorId: u.id, action: 'occurrence.reject', entityType: 'occurrence', entityId: o.id });
  }

  /** Dispense (excuse) ou annule une occurrence. Une mission manquée (oubli) peut encore être excusée : la pénalité est alors annulée. */
  function closeOne(o: OccRow, action: 'excuse' | 'cancel', u: SessionUser, note?: string) {
    const allowed = action === 'excuse' ? ['planned', 'submitted', 'rejected', 'missed'] : ['planned', 'submitted', 'rejected'];
    if (!allowed.includes(o.status)) throw new AppError(409, 'occurrence.final', { id: o.id });
    if (o.status === 'missed') cancelPenalty(db, u.familyId, o.id, u.id);
    setStatus(o, action === 'excuse' ? 'excused' : 'cancelled', u.id, note, { decided_at: isoNow(), decided_by: u.id });
    unmergeSubmitted(db, o.id);
    audit(db, { familyId: u.familyId, actorId: u.id, action: `occurrence.${action}`, entityType: 'occurrence', entityId: o.id });
  }

  /** Refus groupé. Tout ou rien ; une mission déjà « à refaire » est laissée telle quelle. */
  app.post('/api/occurrences/reject', async (req) => {
    const u = requireValidator(req);
    const { ids, note } = Ids.parse(req.body);
    const group = `rejected:${isoNow()}`;
    const rejected = db.transaction(() => {
      let n = 0;
      for (const id of new Set(ids)) {
        const o = getOcc(u, id);
        if (o.status === 'rejected') continue;
        rejectOne(o, u, note, group);
        n += 1;
      }
      return n;
    })();
    return { rejected };
  });

  /** Dispense groupée. Tout ou rien. */
  app.post('/api/occurrences/excuse', async (req) => {
    const u = requireParent(req);
    const { ids, note } = Ids.parse(req.body);
    const uniq = [...new Set(ids)];
    db.transaction(() => {
      for (const id of uniq) {
        const o = getOcc(u, id);
        if (o.status !== 'excused') closeOne(o, 'excuse', u, note); // sinon : déjà excusée avec sa journée
      }
    })();
    return { excused: uniq.length };
  });

  app.post('/api/occurrences/:id/reject', async (req) => {
    const u = requireValidator(req);
    const o = getOcc(u, IdParam.parse(req.params).id);
    const { note } = Note.parse(req.body ?? {});
    db.transaction(() => rejectOne(o, u, note))();
    return { occurrence: occDto(getOcc(u, o.id)) };
  });

  for (const action of ['excuse', 'cancel'] as const) {
    app.post(`/api/occurrences/:id/${action}`, async (req) => {
      const u = requireParent(req);
      const o = getOcc(u, IdParam.parse(req.params).id);
      const { note } = Note.parse(req.body ?? {});
      db.transaction(() => closeOne(o, action, u, note))();
      return { occurrence: occDto(getOcc(u, o.id)) };
    });
  }
}
