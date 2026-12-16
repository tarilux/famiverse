import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { addDays } from './lib/dates.js';
import { expireGoals } from './lib/goals.js';
import { createKit, seedFamily, type Kit } from './test/kit.js';

let kit: Kit;
let f: Awaited<ReturnType<typeof seedFamily>>;
let today = '';

/* eslint-disable @typescript-eslint/no-explicit-any */
const call = (m: string, url: string, body?: unknown, cookie = f.papa) => kit.call(m, url, { cookie, ...(body !== undefined ? { body } : {}) });
const coins = async (id: number) => (await call('GET', `/api/children/${id}`)).json.child.balance.coins as number;
const create = async (body: Record<string, unknown> = {}) => {
  const r = await call('POST', '/api/goals', { title: { fr: 'Sortie au parc' }, targetCoins: 50, childIds: [f.linaId, f.adamId], ...body });
  expect(r.status).toBe(201);
  return r.json.goal.id as number;
};
const give = (id: number, n: number, cookie: string) => call('POST', `/api/goals/${id}/contribute`, { coins: n }, cookie);
const events = async (cookie: string, goalId: number) => ((await call('GET', '/api/notifications?limit=100', undefined, cookie)).json.notifications as any[])
  .filter((n) => n.type === 'family_event' && n.payload.goalId === goalId).map((n) => [n.payload.event, n.payload.coins]);

beforeAll(async () => {
  kit = await createKit();
  f = await seedFamily(kit);
  today = (await call('GET', '/api/occurrences')).json.today;
  for (const id of [f.linaId, f.adamId]) await call('POST', `/api/children/${id}/adjustments`, { direction: 'credit', coins: 100, xp: 0, reason: 'Départ' });
}, 60_000);
afterAll(async () => kit.close());

describe('Récompenses collectives', () => {
  let id = 0;
  it('création par un parent seulement ; au moins 2 enfants ; date limite jamais passée', async () => {
    const body = { title: { fr: 'X' }, targetCoins: 10, childIds: [f.linaId, f.adamId] };
    expect((await call('POST', '/api/goals', body, f.lina)).status).toBe(403);
    expect((await call('POST', '/api/goals', { ...body, childIds: [f.linaId, f.linaId] })).json.error.code).toBe('goal.two_children');
    expect((await call('POST', '/api/goals', { ...body, childIds: [f.linaId, 99999] })).json.error.code).toBe('goal.invalid_child');
    expect((await call('POST', '/api/goals', { ...body, deadline: addDays(today, -1) })).json.error.code).toBe('goal.deadline_past');
    id = await create();
    expect(await events(f.lina, id)).toEqual([['goal_created', 50]]);
  });

  it("versement libre : pièces retirées du solde ; l'enfant voit le total et sa part, pas celle des autres ; le parent voit tout", async () => {
    const l = await coins(f.linaId);
    expect((await give(id, 20, f.lina)).json.goal).toMatchObject({ collected: 20, mine: 20, status: 'open' });
    await give(id, 10, f.adam);
    expect(await coins(f.linaId)).toBe(l - 20);
    const child = (await call('GET', '/api/goals', undefined, f.lina)).json.goals[0];
    expect(child).toMatchObject({ collected: 30, mine: 20 });
    expect(child.children.every((c: any) => c.coins === undefined)).toBe(true);
    const parent = (await call('GET', '/api/goals')).json.goals[0];
    expect(Object.fromEntries(parent.children.map((c: any) => [c.id, c.coins]))).toEqual({ [f.linaId]: 20, [f.adamId]: 10 });
    expect((await give(id, 5, f.papa)).status).toBe(403);
    // Le journal de Lina ne montre pas le versement d'Adam.
    const feed = (await call('GET', '/api/activity?limit=100', undefined, f.lina)).json.events as any[];
    expect(feed.filter((e) => e.action === 'reward.goal_contribute').map((e) => e.data.cost)).toEqual([20]);
    const line = (await call('GET', `/api/ledger?childId=${f.linaId}`)).json.entries[0];
    expect(line).toMatchObject({ direction: 'debit', amount: 20, reason: 'goal', title: { fr: 'Sortie au parc' } });
  });

  it('jamais plus que ce qui manque, ni que les pièces disponibles (demandes en attente exclues)', async () => {
    expect((await give(id, 21, f.lina)).json.error).toMatchObject({ code: 'goal.too_much', details: { missing: 20 } });
    for (const bad of [0, -5, 1.5]) expect((await give(id, bad, f.lina)).status).toBe(400);
    const r = (await call('POST', '/api/rewards', { title: { fr: 'Jeu' }, costCoins: 75 })).json.reward;
    const q = (await call('POST', '/api/reward-requests', { rewardId: r.id }, f.lina)).json.request;
    expect((await give(id, 10, f.lina)).json.error).toMatchObject({ code: 'balance.insufficient', details: { available: 5 } });
    await call('POST', `/api/reward-requests/${q.id}/cancel`, undefined, f.lina);
  });

  it('modification : pas en dessous de ce qui est versé', async () => {
    expect((await call('PATCH', `/api/goals/${id}`, { targetCoins: 29 })).json.error.code).toBe('goal.target_below_collected');
    expect((await call('PATCH', `/api/goals/${id}`, { targetCoins: 40, title: { fr: 'Parc' } })).json.goal).toMatchObject({ targetCoins: 40, title: { fr: 'Parc' }, status: 'open' });
  });

  it('atteint : tout le monde est prévenu ; un parent confirme ; les pièces restent dépensées', async () => {
    expect((await call('POST', `/api/goals/${id}/give`)).json.error.code).toBe('goal.not_reached');
    expect((await give(id, 10, f.adam)).json.goal.status).toBe('reached');
    expect((await give(id, 1, f.lina)).json.error.code).toBe('goal.not_open');
    for (const c of [f.lina, f.adam, f.papa]) expect((await events(c, id))[0]).toEqual(['goal_reached', 40]);
    const before = [await coins(f.linaId), await coins(f.adamId)];
    expect((await call('POST', `/api/goals/${id}/give`, undefined, f.lina)).status).toBe(403);
    expect((await call('POST', `/api/goals/${id}/give`)).json.goal.status).toBe('given');
    expect((await call('POST', `/api/goals/${id}/give`)).status).toBe(409);
    expect((await call('POST', `/api/goals/${id}/cancel`)).json.error.code).toBe('goal.closed');
    expect([await coins(f.linaId), await coins(f.adamId)]).toEqual(before);
    expect((await call('GET', '/api/goals')).json).toMatchObject({ goals: [], finished: [{ id, status: 'given' }] });
  });

  it('baisser le montant à ce qui est déjà versé : objectif atteint', async () => {
    const g = await create();
    await give(g, 5, f.lina);
    expect((await call('PATCH', `/api/goals/${g}`, { targetCoins: 5 })).json.goal.status).toBe('reached');
    await call('POST', `/api/goals/${g}/cancel`); // atteint mais pas donné : encore annulable
  });

  it('annulé : chacun récupère exactement ses pièces, une seule fois, sans gonfler les pièces gagnées', async () => {
    const before = [await coins(f.linaId), await coins(f.adamId)];
    const earned = async () => (await call('GET', `/api/ledger?childId=${f.linaId}`)).json.balance.coinsEarnedTotal;
    const e = await earned();
    const g = await create();
    await give(g, 7, f.lina); await give(g, 3, f.lina); await give(g, 4, f.adam);
    expect((await call('POST', `/api/goals/${g}/cancel`, undefined, f.lina)).status).toBe(403);
    expect((await call('POST', `/api/goals/${g}/cancel`)).json.goal.status).toBe('cancelled');
    expect((await call('POST', `/api/goals/${g}/cancel`)).status).toBe(409);
    expect([await coins(f.linaId), await coins(f.adamId)]).toEqual(before);
    expect(await earned()).toBe(e);
    expect((await events(f.lina, g))[0]).toEqual(['goal_cancelled', 10]);
    expect((await events(f.adam, g))[0]).toEqual(['goal_cancelled', 4]);
  });

  it('date limite : le dernier jour compte encore ; le lendemain, pièces rendues ; un objectif atteint ne périme pas', async () => {
    const before = await coins(f.linaId);
    const open = await create({ deadline: today });
    const reached = await create({ deadline: today, targetCoins: 2 });
    await give(open, 6, f.lina);
    await give(reached, 2, f.lina);
    expect(expireGoals(kit.ctx.db)).toBe(0);
    const tomorrow = new Date(Date.parse(`${addDays(today, 1)}T12:00:00Z`));
    expect(expireGoals(kit.ctx.db, tomorrow)).toBe(1);
    expect(expireGoals(kit.ctx.db, tomorrow)).toBe(0);
    expect(await coins(f.linaId)).toBe(before - 2);
    expect((await events(f.lina, open))[0]).toEqual(['goal_expired', 6]);
    expect((await events(f.papa, open))[0]).toEqual(['goal_expired', 6]);
    expect((await call('GET', '/api/goals')).json.goals.map((g: any) => [g.id, g.status])).toEqual([[reached, 'reached']]);
  });

  it('un enfant non concerné ne voit pas l’objectif ; registre et soldes cohérents', async () => {
    const r = await call('POST', '/api/children', { firstName: 'Sami', birthDate: '2016-05-05', pin: '7391' });
    expect(r.status).toBe(201);
    const sami = await kit.login(r.json.child.id, '7391');
    const g = await create();
    expect((await call('GET', '/api/goals', undefined, sami)).json).toMatchObject({ goals: [], finished: [] });
    expect((await give(g, 1, sami)).status).toBe(404);
    expect((await call('GET', '/api/admin/check')).json.ok).toBe(true);
  });

  it("badge « Esprit d'équipe » : 10 objectifs réussis auxquels l'enfant a versé des pièces", async () => {
    const has = async (childId: number) => ((await call('GET', `/api/badges?childId=${childId}`)).json.badges as any[])
      .find((b) => b.code === 'collective_10')!.awards.length > 0;
    expect(await has(f.adamId)).toBe(false);
    for (let i = 0; i < 10; i++) {
      const g = await create({ targetCoins: 1 });
      expect((await give(g, 1, f.adam)).json.goal.status).toBe('reached');   // Adam seul verse
    }
    expect(await has(f.adamId)).toBe(true);
    expect(await has(f.linaId)).toBe(false);                                  // Lina n'a rien versé à ces objectifs
  });
});
