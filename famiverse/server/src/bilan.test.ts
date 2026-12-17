import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { addDays } from './lib/dates.js';
import { mondayOf, runWeeklySummary } from './lib/weekly.js';
import { createKit, seedFamily, type Kit } from './test/kit.js';

let kit: Kit;
let f: Awaited<ReturnType<typeof seedFamily>>;
let today = '', monday = '';
const task = async (fr: string, body: Record<string, unknown> = {}) => (await kit.call('POST', '/api/tasks', { cookie: f.papa,
  body: { title: { fr }, coins: 2, xp: 3, recurrence: { type: 'daily' }, startDate: monday, childIds: [f.linaId], ...body } })).json.task.id as number;
const occs = async (taskId: number) => ((await kit.call('GET', `/api/occurrences?from=${monday}&to=${today}&childId=${f.linaId}`, { cookie: f.papa })).json.occurrences as { id: number; taskId: number }[])
  .filter((o) => o.taskId === taskId);

beforeAll(async () => {
  kit = await createKit();
  f = await seedFamily(kit);
  today = (await kit.call('GET', '/api/occurrences', { cookie: f.papa })).json.today;
  monday = mondayOf(today);
});
afterAll(async () => kit.close());

describe('Bilan de la semaine (17 déc. 2026)', () => {
  it('charge, part faite, gains et tâches faites moins d’une fois sur deux', async () => {
    const lire = await task('Lire', { kind: 'habit' });
    const ranger = await task('Ranger');
    await task('Bonus', { optional: true }); // une facultative ne compte pas
    const l = await occs(lire), r = await occs(ranger);
    const days = l.length;
    expect(days).toBeGreaterThanOrEqual(1);
    await kit.call('POST', '/api/occurrences/validate', { cookie: f.papa, body: { ids: l.map((o) => o.id) } });
    const b = (await kit.call('GET', `/api/bilan?from=${today}`, { cookie: f.papa })).json;
    expect(b.from).toBe(monday);
    expect(b.to).toBe(addDays(monday, 6));
    const lina = b.children.find((c: { childId: number }) => c.childId === f.linaId);
    // Les occurrences passées ne sont pas toutes créées : la charge se calcule sur les jours écoulés de la semaine.
    const elapsed = Math.round((Date.parse(today) - Date.parse(monday)) / 86_400_000) + 1;
    const total = l.length + r.length;
    expect(lina).toMatchObject({ days: elapsed, total, done: l.length, perDay: Math.round((total / elapsed) * 10) / 10, coins: 2 * days, xp: 3 * days, missedDays: 0 });
    expect(lina.pct).toBe(50);
    expect(lina.toReview).toEqual(r.length >= 2 ? [{ title: { fr: 'Ranger' }, done: 0, total: r.length }] : []);
    const adam = b.children.find((c: { childId: number }) => c.childId === f.adamId);
    expect(adam).toMatchObject({ total: 0, pct: null });
  });

  it('réservé aux parents', async () => {
    expect((await kit.call('GET', '/api/bilan', { cookie: f.lina })).status).toBe(403);
  });

  it('notification aux parents le dimanche à partir de 19 h, une seule fois par semaine', () => {
    const sunday = addDays(monday, 6);
    const sent = () => kit.ctx.db.prepare("SELECT recipient_id AS r, payload FROM notification WHERE group_key = ?").all(`weekly:${monday}`) as { r: number; payload: string }[];
    runWeeklySummary(kit.ctx.db, new Date(`${addDays(monday, 5)}T20:00:00Z`)); // samedi soir
    runWeeklySummary(kit.ctx.db, new Date(`${sunday}T18:30:00Z`));
    expect(sent()).toHaveLength(0);
    runWeeklySummary(kit.ctx.db, new Date(`${sunday}T19:05:00Z`));
    runWeeklySummary(kit.ctx.db, new Date(`${sunday}T21:00:00Z`));
    expect(sent()).toHaveLength(1);
    expect(sent()[0].r).toBe(f.papaId);
    expect(JSON.parse(sent()[0].payload)).toMatchObject({ event: 'weekly_summary', from: monday });
  });
});
