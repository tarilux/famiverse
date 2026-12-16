import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AppContext } from '../app.js';
import { requireChildPermission, requireParent, requireUser, type SessionUser } from '../auth.js';
import { todayIn } from '../lib/age.js';
import { AGENDA_MIN_AGE, canAddAgenda } from '../lib/agenda.js';
import { audit } from '../lib/audit.js';
import { addDays, isoNow } from '../lib/dates.js';
import { AppError, badRequest, forbidden, notFound } from '../lib/errors.js';
import {
  addQty, aggregate, menuTicket, mergeKey, recipeTicket, shoppingTicket, weekStart, type Ingredient, type Loc, type RecipeCategory, type Slot,
} from '../lib/meals.js';
import { familyTimezone } from '../lib/profiles.js';

const DateStr = z.string().regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine((s) => !Number.isNaN(Date.parse(`${s}T00:00:00Z`)) && new Date(`${s}T00:00:00Z`).toISOString().startsWith(s));
const IdParam = z.object({ id: z.coerce.number().int().positive() });
const Qty = z.number().positive().max(100_000).nullable();
const Unit = z.string().trim().max(12).nullable().optional().transform((u) => (u ? u : null));
const IngredientIn = z.object({ qty: Qty, unit: Unit, name: z.string().trim().min(1).max(60) }).strict();
const RecipeBody = z.object({
  title: z.string().trim().min(1).max(80),
  category: z.enum(['starter', 'main', 'dessert', 'drink', 'pastry', 'other']),
  servings: z.number().int().min(1).max(50).nullable(),
  prepMinutes: z.number().int().min(1).max(1440).nullable(),
  ingredients: z.array(IngredientIn).max(60),
  steps: z.array(z.string().trim().min(1).max(500)).max(40),
}).strict();
const Locale = z.enum(['fr', 'ar']);

interface RecipeRow {
  id: number; family_id: number; title: string; category: RecipeCategory; servings: number | null; prep_minutes: number | null;
  ingredients: string; steps: string; created_by: number; created_at: string; updated_at: string | null; archived_at: string | null;
}
interface ItemRow { id: number; name: string; qty: number | null; unit: string | null; source: string; added_at: string; checked_at: string | null }

/**
 * Repas et courses (décisions de Papa du 11 déc. 2026) : carnet de recettes (parents et enfants de 9 ans et plus),
 * menu de la semaine midi et soir (parents), liste de courses (parents ; les enfants la voient), impression sur le ticket.
 */
export async function mealRoutes(app: FastifyInstance, { db, print }: AppContext): Promise<void> {
  const today = (u: SessionUser) => todayIn(familyTimezone(db, u.familyId));
  const name = (id: number) => (db.prepare('SELECT first_name FROM user WHERE id = ?').get(id) as { first_name: string } | undefined)?.first_name ?? '';
  const canEdit = (u: SessionUser, r: RecipeRow) => u.role === 'parent' || r.created_by === u.id;
  const getRecipe = (u: SessionUser, id: number, withArchived = false) => {
    const r = db.prepare('SELECT * FROM recipe WHERE id = ? AND family_id = ?').get(id, u.familyId) as RecipeRow | undefined;
    if (!r || (r.archived_at && !withArchived)) throw notFound('meal.recipe_not_found');
    return r;
  };
  const recipeDto = (u: SessionUser, r: RecipeRow, full: boolean) => ({
    id: r.id, title: r.title, category: r.category, servings: r.servings, prepMinutes: r.prep_minutes,
    ...(full ? { ingredients: JSON.parse(r.ingredients) as Ingredient[], steps: JSON.parse(r.steps) as string[] } : {}),
    createdBy: { id: r.created_by, name: name(r.created_by) }, canEdit: canEdit(u, r), archived: r.archived_at !== null,
  });
  const loc = (u: SessionUser, l?: Loc): Loc => l ?? u.locale;
  const enqueue = (u: SessionUser, spec: ReturnType<typeof shoppingTicket>, payload: Record<string, unknown>, action: string) => {
    const id = print.enqueue({ familyId: u.familyId, kind: 'document', childId: null, spec, origin: 'manual', requestedBy: u.id, payload });
    audit(db, { familyId: u.familyId, actorId: u.id, action, entityType: 'print_job', entityId: id });
    void print.kick();
    return id;
  };

  // ------------------------------------------------------------------ Recettes
  app.get('/api/meals/recipes', async (req) => {
    const u = requireUser(req);
    const rows = db.prepare('SELECT * FROM recipe WHERE family_id = ? AND archived_at IS NULL ORDER BY title COLLATE NOCASE').all(u.familyId) as RecipeRow[];
    return { recipes: rows.map((r) => recipeDto(u, r, false)), canAdd: canAddAgenda(db, u), minAge: AGENDA_MIN_AGE };
  });

  app.get('/api/meals/recipes/:id', async (req) => {
    const u = requireUser(req);
    return { recipe: recipeDto(u, getRecipe(u, IdParam.parse(req.params).id, true), true) };
  });

  app.post('/api/meals/recipes', async (req, reply) => {
    const u = requireUser(req);
    if (!canAddAgenda(db, u)) throw new AppError(403, 'meal.too_young', { minAge: AGENDA_MIN_AGE });
    const b = RecipeBody.parse(req.body);
    const id = Number(db.prepare(`INSERT INTO recipe(family_id, title, category, servings, prep_minutes, ingredients, steps, created_by)
        VALUES (?,?,?,?,?,?,?,?)`).run(u.familyId, b.title, b.category, b.servings, b.prepMinutes, JSON.stringify(b.ingredients), JSON.stringify(b.steps), u.id).lastInsertRowid);
    audit(db, { familyId: u.familyId, actorId: u.id, action: 'meal.recipe_create', entityType: 'recipe', entityId: id, data: { title: b.title } });
    reply.code(201);
    return { recipe: recipeDto(u, getRecipe(u, id), true) };
  });

  app.patch('/api/meals/recipes/:id', async (req) => {
    const u = requireUser(req);
    const r = getRecipe(u, IdParam.parse(req.params).id);
    if (!canEdit(u, r)) throw forbidden();
    const b = RecipeBody.parse(req.body);
    db.prepare('UPDATE recipe SET title = ?, category = ?, servings = ?, prep_minutes = ?, ingredients = ?, steps = ?, updated_at = ? WHERE id = ?')
      .run(b.title, b.category, b.servings, b.prepMinutes, JSON.stringify(b.ingredients), JSON.stringify(b.steps), isoNow(), r.id);
    audit(db, { familyId: u.familyId, actorId: u.id, action: 'meal.recipe_update', entityType: 'recipe', entityId: r.id, data: { title: b.title } });
    return { recipe: recipeDto(u, getRecipe(u, r.id), true) };
  });

  /** Retirer du carnet : gardée pour l'historique ; les menus déjà faits l'affichent encore. */
  app.post('/api/meals/recipes/:id/archive', async (req) => {
    const u = requireUser(req);
    const r = getRecipe(u, IdParam.parse(req.params).id);
    if (!canEdit(u, r)) throw forbidden();
    db.prepare('UPDATE recipe SET archived_at = ? WHERE id = ?').run(isoNow(), r.id);
    audit(db, { familyId: u.familyId, actorId: u.id, action: 'meal.recipe_archive', entityType: 'recipe', entityId: r.id, data: { title: r.title } });
    return { ok: true };
  });

  /** Imprimer une recette : un parent, ou un enfant autorisé à imprimer (une demande à la fois), comme les documents. */
  app.post('/api/meals/recipes/:id/print', async (req, reply) => {
    const u = requireUser(req);
    requireChildPermission(db, u, 'print.request');
    if (u.role === 'child' && db.prepare("SELECT 1 FROM print_job WHERE requested_by = ? AND status IN ('queued','printing')").get(u.id)) {
      throw new AppError(409, 'print.already_queued');
    }
    const r = getRecipe(u, IdParam.parse(req.params).id);
    const { locale } = z.object({ locale: Locale.optional() }).strict().parse(req.body ?? {});
    const spec = recipeTicket({ ...r, ingredients: JSON.parse(r.ingredients), steps: JSON.parse(r.steps) }, loc(u, locale));
    reply.code(201);
    return { jobId: enqueue(u, spec, { title: { fr: r.title }, recipeId: r.id }, 'print.recipe') };
  });

  // ------------------------------------------------------------------ Menu de la semaine
  const weekDays = (u: SessionUser, week: string) => {
    const rows = db.prepare(`SELECT m.date, m.slot, m.recipe_id, m.text, r.title AS recipe_title FROM meal_plan m LEFT JOIN recipe r ON r.id = m.recipe_id
        WHERE m.family_id = ? AND m.date BETWEEN ? AND ?`).all(u.familyId, week, addDays(week, 6)) as
      { date: string; slot: Slot; recipe_id: number | null; text: string | null; recipe_title: string | null }[];
    return Array.from({ length: 7 }, (_, i) => addDays(week, i)).map((date) => {
      const cell = (slot: Slot) => {
        const m = rows.find((x) => x.date === date && x.slot === slot);
        return m ? { recipeId: m.recipe_id, title: m.recipe_title ?? m.text ?? '', free: m.recipe_id === null } : null;
      };
      return { date, lunch: cell('lunch'), dinner: cell('dinner') };
    });
  };

  app.get('/api/meals/menu', async (req) => {
    const u = requireUser(req);
    const q = z.object({ week: DateStr.optional() }).parse(req.query);
    const t = today(u);
    const week = weekStart(q.week ?? t);
    return { today: t, week, days: weekDays(u, week), canEdit: u.role === 'parent' };
  });

  /** Remplir (ou vider) un repas : une recette du carnet ou un texte libre. Parents seulement. */
  app.put('/api/meals/menu', async (req) => {
    const u = requireParent(req);
    const b = z.object({
      date: DateStr, slot: z.enum(['lunch', 'dinner']),
      recipeId: z.number().int().positive().nullable().optional(), text: z.string().trim().max(80).nullable().optional(),
    }).strict().parse(req.body);
    if (b.recipeId && b.text) throw badRequest('meal.recipe_or_text');
    if (b.recipeId) getRecipe(u, b.recipeId);
    if (!b.recipeId && !b.text) {
      db.prepare('DELETE FROM meal_plan WHERE family_id = ? AND date = ? AND slot = ?').run(u.familyId, b.date, b.slot);
    } else {
      db.prepare(`INSERT INTO meal_plan(family_id, date, slot, recipe_id, text, updated_by, updated_at) VALUES (?,?,?,?,?,?,?)
          ON CONFLICT(family_id, date, slot) DO UPDATE SET recipe_id = excluded.recipe_id, text = excluded.text, updated_by = excluded.updated_by, updated_at = excluded.updated_at`)
        .run(u.familyId, b.date, b.slot, b.recipeId ?? null, b.recipeId ? null : b.text, u.id, isoNow());
    }
    audit(db, { familyId: u.familyId, actorId: u.id, action: 'meal.menu_set', entityType: 'meal_plan', data: { date: b.date, slot: b.slot } });
    return { days: weekDays(u, weekStart(b.date)) };
  });

  /** Ingrédients des recettes du menu de la semaine, regroupés : proposés au parent avant de les ajouter aux courses. */
  app.get('/api/meals/menu/shopping', async (req) => {
    const u = requireParent(req);
    const { week } = z.object({ week: DateStr }).parse(req.query);
    const w = weekStart(week);
    const rows = db.prepare(`SELECT r.title, r.ingredients FROM meal_plan m JOIN recipe r ON r.id = m.recipe_id
        WHERE m.family_id = ? AND m.date BETWEEN ? AND ? ORDER BY m.date, m.slot`).all(u.familyId, w, addDays(w, 6)) as { title: string; ingredients: string }[];
    const all = rows.flatMap((r) => (JSON.parse(r.ingredients) as Ingredient[]).map((i) => ({ ...i, from: r.title })));
    return { week: w, items: aggregate(all) };
  });

  app.post('/api/meals/menu/print', async (req, reply) => {
    const u = requireParent(req);
    const b = z.object({ week: DateStr, locale: Locale.optional() }).strict().parse(req.body);
    const w = weekStart(b.week);
    const days = weekDays(u, w).map((d) => ({ date: d.date, lunch: d.lunch?.title ?? null, dinner: d.dinner?.title ?? null }));
    reply.code(201);
    return { jobId: enqueue(u, menuTicket(w, days, loc(u, b.locale)), { title: { fr: 'Menu de la semaine', ar: 'قائمة طعام الأسبوع' }, week: w }, 'print.menu') };
  });

  // ------------------------------------------------------------------ Liste de courses
  const items = (familyId: number) => (db.prepare(`SELECT id, name, qty, unit, source, added_at, checked_at FROM shopping_item
      WHERE family_id = ? AND cleared_at IS NULL ORDER BY checked_at IS NOT NULL, added_at, id`).all(familyId) as ItemRow[])
    .map((i) => ({ id: i.id, name: i.name, qty: i.qty, unit: i.unit, source: i.source, checked: i.checked_at !== null }));
  const getItem = (u: SessionUser, id: number) => {
    const i = db.prepare('SELECT * FROM shopping_item WHERE id = ? AND family_id = ? AND cleared_at IS NULL').get(id, u.familyId) as ItemRow | undefined;
    if (!i) throw notFound('meal.item_not_found');
    return i;
  };

  app.get('/api/meals/shopping', async (req) => {
    const u = requireUser(req);
    return { items: items(u.familyId), canEdit: u.role === 'parent' };
  });

  /** Ajouter des articles : un article identique (même nom, même unité) pas encore coché voit sa quantité augmenter. */
  app.post('/api/meals/shopping', async (req) => {
    const u = requireParent(req);
    const b = z.object({ items: z.array(IngredientIn).min(1).max(100), source: z.enum(['manual', 'menu']).default('manual') }).strict().parse(req.body);
    db.transaction(() => {
      const open = db.prepare('SELECT id, name, qty, unit FROM shopping_item WHERE family_id = ? AND cleared_at IS NULL AND checked_at IS NULL')
        .all(u.familyId) as { id: number; name: string; qty: number | null; unit: string | null }[];
      const byKey = new Map(open.map((o) => [mergeKey(o), o]));
      for (const it of aggregate(b.items)) {
        const same = byKey.get(mergeKey(it));
        if (same) {
          if (it.qty !== null) {
            const sum = same.qty === null ? { qty: it.qty, unit: it.unit } : addQty({ qty: same.qty, unit: same.unit }, { qty: it.qty, unit: it.unit });
            db.prepare('UPDATE shopping_item SET qty = ?, unit = ? WHERE id = ?').run(sum.qty, sum.unit, same.id);
            Object.assign(same, sum);
          }
          continue;
        }
        const id = Number(db.prepare('INSERT INTO shopping_item(family_id, name, qty, unit, source, added_by) VALUES (?,?,?,?,?,?)')
          .run(u.familyId, it.name, it.qty, it.unit, b.source, u.id).lastInsertRowid);
        byKey.set(mergeKey(it), { id, name: it.name, qty: it.qty, unit: it.unit });
      }
      audit(db, { familyId: u.familyId, actorId: u.id, action: 'meal.shopping_add', entityType: 'shopping_item', data: { count: b.items.length, source: b.source } });
    })();
    return { items: items(u.familyId) };
  });

  app.post('/api/meals/shopping/:id/check', async (req) => {
    const u = requireParent(req);
    const i = getItem(u, IdParam.parse(req.params).id);
    const { checked } = z.object({ checked: z.boolean() }).strict().parse(req.body);
    db.prepare('UPDATE shopping_item SET checked_at = ?, checked_by = ? WHERE id = ?').run(checked ? isoNow() : null, checked ? u.id : null, i.id);
    return { items: items(u.familyId) };
  });

  app.post('/api/meals/shopping/:id/remove', async (req) => {
    const u = requireParent(req);
    const i = getItem(u, IdParam.parse(req.params).id);
    db.prepare('UPDATE shopping_item SET cleared_at = ? WHERE id = ?').run(isoNow(), i.id);
    return { items: items(u.familyId) };
  });

  /** Fin des courses : les articles cochés quittent la liste (gardés dans la base). */
  app.post('/api/meals/shopping/clear-checked', async (req) => {
    const u = requireParent(req);
    const n = db.prepare('UPDATE shopping_item SET cleared_at = ? WHERE family_id = ? AND cleared_at IS NULL AND checked_at IS NOT NULL').run(isoNow(), u.familyId).changes;
    audit(db, { familyId: u.familyId, actorId: u.id, action: 'meal.shopping_clear', entityType: 'shopping_item', data: { count: n } });
    return { items: items(u.familyId) };
  });

  app.post('/api/meals/shopping/print', async (req, reply) => {
    const u = requireParent(req);
    const { locale } = z.object({ locale: Locale.optional() }).strict().parse(req.body ?? {});
    const open = items(u.familyId).filter((i) => !i.checked);
    reply.code(201);
    return { jobId: enqueue(u, shoppingTicket(open, loc(u, locale), today(u)), { title: { fr: 'Liste de courses', ar: 'قائمة المشتريات' } }, 'print.shopping') };
  });
}
