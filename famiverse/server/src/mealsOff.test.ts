import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createKit, seedFamily, type Kit } from './test/kit.js';
import { loadConfig } from './config.js';
import { dayBoard } from './lib/board.js';

let kit: Kit;
let f: Awaited<ReturnType<typeof seedFamily>>;
beforeAll(async () => { kit = await createKit({ mealsEnabled: false }); f = await seedFamily(kit); }, 60_000);
afterAll(async () => kit.close());

describe('Repas et courses retirés (Papa, 25 déc. 2026)', () => {
  it('arrêtés par défaut ; MEALS_ENABLED=1 les rallume', () => {
    expect(loadConfig({}).mealsEnabled).toBe(false);
    expect(loadConfig({ MEALS_ENABLED: '1' }).mealsEnabled).toBe(true);
  });
  it('plus aucune adresse /api/meals, et rien sur le tableau de la tablette', async () => {
    for (const u of ['recipes', 'menu', 'shopping']) expect((await kit.call('GET', `/api/meals/${u}`, { cookie: f.papa })).status).toBe(404);
    const famId = (kit.ctx.db.prepare('SELECT id FROM family').get() as { id: number }).id;
    expect(dayBoard(kit.ctx.db, famId, '2026-12-25', [f.linaId], false).meals).toEqual({ lunch: null, dinner: null });
  });
});
