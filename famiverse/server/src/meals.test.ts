import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { addDays } from './lib/dates.js';
import { aggregate, normName, weekStart } from './lib/meals.js';
import { createKit, seedFamily, type Kit } from './test/kit.js';

let kit: Kit;
let f: Awaited<ReturnType<typeof seedFamily>>;
let today = '';

/* eslint-disable @typescript-eslint/no-explicit-any */
const call = (m: string, url: string, body?: unknown, cookie = f.papa) => kit.call(m, url, { cookie, ...(body !== undefined ? { body } : {}) });
const recipe = (over: Record<string, unknown> = {}) => ({
  title: 'Tajine de poulet', category: 'main', servings: 4, prepMinutes: 90,
  ingredients: [{ qty: 1, unit: 'kg', name: 'Poulet' }, { qty: 500, unit: 'g', name: 'Tomates' }, { qty: null, unit: null, name: 'Sel' }],
  steps: ['Couper le poulet', 'Laisser mijoter 1 h'], ...over,
});

beforeAll(async () => {
  kit = await createKit();
  f = await seedFamily(kit); // Lina 4 ans, Adam 11 ans
  today = (await call('GET', '/api/meals/menu')).json.today;
}, 60_000);
afterAll(async () => kit.close());

describe('Repas : regroupement des ingrédients', () => {
  it('même nom : quantités additionnées (même unité, ou g ↔ kg et ml ↔ l) ; sans quantité : une seule fois', () => {
    expect(normName('  Tomates  Cerises ')).toBe(normName('tomates cerises'));
    expect(normName('Épices')).toBe('epices');
    const r = aggregate([
      { qty: 500, unit: 'g', name: 'Tomates', from: 'A' }, { qty: 250, unit: 'G', name: 'tomates', from: 'B' },
      { qty: 1, unit: 'kg', name: 'Tomates', from: 'C' }, { qty: null, unit: null, name: 'Sel', from: 'A' }, { qty: null, unit: null, name: 'sel', from: 'B' },
    ]);
    expect(r).toEqual([
      { qty: 1.75, unit: 'kg', name: 'Tomates', from: ['A', 'B', 'C'] },   // 500 g + 250 g + 1 kg
      { qty: null, unit: null, name: 'Sel', from: ['A', 'B'] },
    ]);
    expect(aggregate([{ qty: 50, unit: 'cl', name: 'Lait' }, { qty: 250, unit: 'ml', name: 'lait' }])).toMatchObject([{ qty: 750, unit: 'ml' }]);
    expect(aggregate([{ qty: 1, unit: 'l', name: 'Lait' }, { qty: 200, unit: 'g', name: 'lait' }]).length).toBe(2);       // volume ≠ poids
    expect(aggregate([{ qty: 1, unit: 'boîte', name: 'Thon' }, { qty: 2, unit: 'Boîte', name: 'thon' }])).toMatchObject([{ qty: 3 }]);
    expect(aggregate([{ qty: 1, unit: 'boîte', name: 'Thon' }, { qty: 200, unit: 'g', name: 'thon' }]).length).toBe(2);
    expect(weekStart('2026-12-13')).toBe('2026-12-07'); // dimanche → lundi
  });
});

describe('Repas et courses (API)', () => {
  let tajine = 0;
  it('recettes : parents et enfants de 9 ans et plus ; on modifie la sienne, un parent modifie tout', async () => {
    const r = await call('POST', '/api/meals/recipes', recipe());
    expect(r.status).toBe(201);
    tajine = r.json.recipe.id;
    expect((await call('POST', '/api/meals/recipes', recipe(), f.lina)).json.error.code).toBe('meal.too_young');
    const adam = await call('POST', '/api/meals/recipes', recipe({ title: 'Jus d’orange', category: 'drink', servings: null, prepMinutes: 5,
      ingredients: [{ qty: 4, unit: null, name: 'Oranges' }], steps: ['Presser'] }), f.adam);
    expect(adam.status).toBe(201);
    expect((await call('PATCH', `/api/meals/recipes/${tajine}`, recipe({ title: 'x' }), f.adam)).status).toBe(403);
    expect((await call('PATCH', `/api/meals/recipes/${adam.json.recipe.id}`, recipe({ title: 'Jus d’orange frais', category: 'drink' }))).status).toBe(200);
    const list = (await call('GET', '/api/meals/recipes', undefined, f.lina)).json;
    expect(list.canAdd).toBe(false);
    expect(list.recipes.map((x: any) => x.title)).toEqual(['Jus d’orange frais', 'Tajine de poulet']);
    expect((await call('GET', `/api/meals/recipes/${tajine}`, undefined, f.lina)).json.recipe.ingredients.length).toBe(3);
    for (const bad of [recipe({ title: '' }), recipe({ category: 'soup' }), recipe({ servings: 0 }), recipe({ ingredients: [{ qty: -1, unit: null, name: 'x' }] }),
      recipe({ ingredients: [{ qty: 1, unit: null, name: '' }] }), { ...recipe(), photo: 'x' }]) {
      expect((await call('POST', '/api/meals/recipes', bad)).status, JSON.stringify(bad)).toBe(400);
    }
    expect((await call('POST', `/api/meals/recipes/${adam.json.recipe.id}/archive`, {}, f.adam)).json.ok).toBe(true);
    expect((await call('GET', '/api/meals/recipes')).json.recipes.length).toBe(1);
  });

  it('menu : parents seulement ; recette ou texte libre ; ingrédients de la semaine regroupés', async () => {
    const w = weekStart(addDays(today, 7));
    expect((await call('PUT', '/api/meals/menu', { date: w, slot: 'lunch', text: 'Restes' }, f.adam)).status).toBe(403);
    expect((await call('PUT', '/api/meals/menu', { date: w, slot: 'lunch', recipeId: tajine })).status).toBe(200);
    expect((await call('PUT', '/api/meals/menu', { date: addDays(w, 2), slot: 'dinner', recipeId: tajine })).status).toBe(200);
    expect((await call('PUT', '/api/meals/menu', { date: addDays(w, 1), slot: 'dinner', text: 'Pizza dehors' })).status).toBe(200);
    expect((await call('PUT', '/api/meals/menu', { date: w, slot: 'dinner', recipeId: tajine, text: 'x' })).status).toBe(400);
    expect((await call('PUT', '/api/meals/menu', { date: w, slot: 'dinner', recipeId: 999999 })).status).toBe(404);
    const menu = (await call('GET', `/api/meals/menu?week=${addDays(w, 3)}`, undefined, f.lina)).json;
    expect(menu.week).toBe(w);
    expect(menu.canEdit).toBe(false);
    expect(menu.days[0].lunch).toMatchObject({ recipeId: tajine, title: 'Tajine de poulet', free: false });
    expect(menu.days[1].dinner).toMatchObject({ recipeId: null, title: 'Pizza dehors', free: true });
    // Vider un repas
    await call('PUT', '/api/meals/menu', { date: addDays(w, 1), slot: 'dinner', text: null });
    expect((await call('GET', `/api/meals/menu?week=${w}`)).json.days[1].dinner).toBeNull();

    const prop = (await call('GET', `/api/meals/menu/shopping?week=${w}`)).json.items as any[];
    expect(prop.find((i) => i.name === 'Poulet')).toMatchObject({ qty: 2, unit: 'kg', from: ['Tajine de poulet'] });
    expect(prop.find((i) => i.name === 'Sel').qty).toBeNull();
    expect((await call('GET', `/api/meals/menu/shopping?week=${w}`, undefined, f.adam)).status).toBe(403);
  });

  it('courses : parents seulement ; articles identiques fusionnés ; cochés puis retirés', async () => {
    expect((await call('POST', '/api/meals/shopping', { items: [{ qty: null, unit: null, name: 'Bonbons' }] }, f.adam)).status).toBe(403);
    let r = await call('POST', '/api/meals/shopping', { source: 'menu', items: [{ qty: 2, unit: 'kg', name: 'Poulet' }, { qty: null, unit: null, name: 'Sel' }] });
    r = await call('POST', '/api/meals/shopping', { items: [{ qty: 500, unit: 'g', name: 'poulet' }, { qty: 1, unit: 'kg', name: 'POULET' }, { qty: null, unit: null, name: 'sel' }, { qty: 6, unit: null, name: 'Œufs' }] });
    const items = r.json.items as any[];
    // 2 kg + 500 g + 1 kg : poids additionnés (g ↔ kg, décision du 11 déc. 2026).
    expect(items.map((i) => [i.name, i.qty, i.unit])).toEqual([['Poulet', 3.5, 'kg'], ['Sel', null, null], ['Œufs', 6, null]]);
    const kid = (await call('GET', '/api/meals/shopping', undefined, f.lina)).json;
    expect(kid.canEdit).toBe(false);
    expect(kid.items.length).toBe(3);
    expect((await call('POST', `/api/meals/shopping/${items[0].id}/check`, { checked: true }, f.adam)).status).toBe(403);

    r = await call('POST', `/api/meals/shopping/${items[0].id}/check`, { checked: true });
    expect(r.json.items.at(-1)).toMatchObject({ name: 'Poulet', checked: true }); // les cochés passent en bas
    // Un article coché n'est plus fusionné : on en rachète.
    r = await call('POST', '/api/meals/shopping', { items: [{ qty: 1, unit: 'kg', name: 'Poulet' }] });
    expect(r.json.items.filter((i: any) => i.name === 'Poulet').length).toBe(2);
    r = await call('POST', `/api/meals/shopping/${items[2].id}/remove`, {});
    expect(r.json.items.some((i: any) => i.name === 'Œufs')).toBe(false);
    r = await call('POST', '/api/meals/shopping/clear-checked', {});
    expect(r.json.items.some((i: any) => i.checked)).toBe(false);
  });

  it('impression : liste, menu et recette sur le ticket', async () => {
    const jobs: number[] = [];
    for (const [url, body] of [['/api/meals/shopping/print', {}], ['/api/meals/menu/print', { week: today, locale: 'ar' }], [`/api/meals/recipes/${tajine}/print`, {}]] as const) {
      const r = await call('POST', url, body);
      expect(r.status, url).toBe(201);
      jobs.push(r.json.jobId);
    }
    expect((await call('POST', '/api/meals/shopping/print', {}, f.adam)).status).toBe(403);
    await kit.ctx.print.kick();
    const done = kit.ctx.db.prepare(`SELECT status FROM print_job WHERE id IN (${jobs.join(',')})`).all() as { status: string }[];
    expect(done.every((j) => j.status !== 'failed')).toBe(true);
  }, 30_000); // dessiner trois tickets peut prendre quelques secondes
});
