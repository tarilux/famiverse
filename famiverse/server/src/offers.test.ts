import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { addDays } from './lib/dates.js';
import { createKit, seedFamily, type Kit } from './test/kit.js';

let kit: Kit;
let f: Awaited<ReturnType<typeof seedFamily>>;
let today = '';

/* eslint-disable @typescript-eslint/no-explicit-any */
const call = (m: string, url: string, body?: unknown, cookie = f.papa) => kit.call(m, url, { cookie, ...(body !== undefined ? { body } : {}) });
const bal = async (id: number) => (await call('GET', `/api/children/${id}`)).json.child.balance as { coins: number; xp: number };
const occs = async () => (await call('GET', `/api/occurrences?from=${today}&to=${addDays(today, 3)}`)).json.occurrences as any[];
async function mission(childIds: number[], body: Record<string, unknown> = {}) {
  const r = await call('POST', '/api/tasks', { startDate: today, coins: 10, xp: 15, title: { fr: `Mission ${Math.random()}` }, childIds, ...body });
  expect(r.status).toBe(201);
  const taskId = r.json.task.id as number;
  const all = await occs();
  return { taskId, occ: (childId: number, date = today) => all.find((o) => o.taskId === taskId && o.childId === childId && o.date === date) };
}
const coinsOffer = async (body: Record<string, unknown> = {}) => {
  const r = await call('POST', '/api/offers', { kind: 'coins', title: { fr: 'Pièces doublées' }, dateFrom: today, dateTo: today, childIds: [f.linaId], multiplier: 2, taskScope: 'all', ...body });
  expect(r.status).toBe(201);
  return r.json.offer.id as number;
};
const stop = (id: number) => call('POST', `/api/offers/${id}/stop`);
const occById = async (id: number) => (await occs()).find((o) => o.id === id);
const validate = async (id: number) => expect((await call('POST', '/api/occurrences/validate', { ids: [id] })).status).toBe(200);

beforeAll(async () => {
  kit = await createKit();
  f = await seedFamily(kit);
  today = (await call('GET', '/api/occurrences')).json.today;
  for (const id of [f.linaId, f.adamId]) await call('POST', `/api/children/${id}/adjustments`, { direction: 'credit', coins: 100, xp: 0, reason: 'Départ' });
}, 60_000);
afterAll(async () => kit.close());

describe('Offres temporaires : pièces multipliées', () => {
  it('création par un parent seulement ; pas de date passée ; les enfants concernés sont prévenus', async () => {
    const body = { kind: 'coins', title: { fr: 'X' }, dateFrom: today, dateTo: today, childIds: [f.linaId], multiplier: 2, taskScope: 'all' };
    expect((await call('POST', '/api/offers', body, f.lina)).status).toBe(403);
    expect((await call('POST', '/api/offers', { ...body, dateFrom: addDays(today, -1) })).json.error.code).toBe('offer.date_past');
    expect((await call('POST', '/api/offers', { ...body, dateTo: addDays(today, -1) })).json.error.code).toBe('offer.dates');
    expect((await call('POST', '/api/offers', { ...body, multiplier: 4 })).status).toBe(400);
    expect((await call('POST', '/api/offers', { ...body, taskScope: 'tasks', taskIds: [] })).json.error.code).toBe('offer.no_task');
    const id = await coinsOffer();
    const n = ((await call('GET', '/api/notifications?limit=50', undefined, f.lina)).json.notifications as any[]).filter((x) => x.payload.event === 'offer_created');
    expect(n[0].payload).toMatchObject({ offerId: id, multiplier: 2 });
    expect(((await call('GET', '/api/notifications?limit=50', undefined, f.adam)).json.notifications as any[]).some((x) => x.payload.event === 'offer_created')).toBe(false);
    expect((await call('GET', '/api/offers', undefined, f.lina)).json.offers.map((o: any) => [o.id, o.state])).toEqual([[id, 'active']]);
    expect((await call('GET', '/api/offers', undefined, f.adam)).json.offers).toEqual([]);
    await stop(id);
  });

  it('×2 pour Lina seulement : la mission rapporte 20 pièces au lieu de 10, les XP ne changent pas', async () => {
    const id = await coinsOffer();
    const m = await mission([f.linaId, f.adamId]);
    expect(m.occ(f.linaId)).toMatchObject({ coinsPlanned: 20, xpPlanned: 15, offer: { id, multiplier: 2 } });
    expect(m.occ(f.adamId)).toMatchObject({ coinsPlanned: 10, offer: null });
    const before = await bal(f.linaId);
    await validate(m.occ(f.linaId).id);
    expect(await bal(f.linaId)).toEqual({ coins: before.coins + 20, xp: before.xp + 15 });
    // Arrêter l'offre : ce qui est validé reste ; une mission pas encore validée revient à 10.
    const m2 = await mission([f.linaId]);
    expect(m2.occ(f.linaId).coinsPlanned).toBe(20);
    expect((await stop(id)).json.offer.state).toBe('stopped');
    expect(await occById(m2.occ(f.linaId).id)).toMatchObject({ coinsPlanned: 10, offer: null });
    expect((await occById(m.occ(f.linaId).id)).coinsAwarded).toBe(20);
    expect((await stop(id)).json.error.code).toBe('offer.closed');
  });

  it('catégorie ou tâches choisies ; ×1,5 arrondi au-dessus', async () => {
    const cats = (await call('GET', '/api/categories')).json.categories as any[];
    const tidy = cats.find((c) => c.code === 'tidying').id, school = cats.find((c) => c.code === 'school').id;
    const a = await coinsOffer({ multiplier: 3, taskScope: 'category', categoryId: tidy });
    const m1 = await mission([f.linaId], { coins: 5, categoryId: tidy });
    const m2 = await mission([f.linaId], { coins: 5, categoryId: school });
    expect(m1.occ(f.linaId).coinsPlanned).toBe(15);
    expect(m2.occ(f.linaId).coinsPlanned).toBe(5);
    const b = await coinsOffer({ multiplier: 1.5, taskScope: 'tasks', taskIds: [m2.taskId] });
    expect((await occById(m2.occ(f.linaId).id)).coinsPlanned).toBe(8);
    // Changer la catégorie de la tâche : le bonus suit.
    await call('PATCH', `/api/tasks/${m1.taskId}`, { categoryId: school });
    expect((await occById(m1.occ(f.linaId).id)).coinsPlanned).toBe(5);
    await stop(a); await stop(b);
  });

  it('pas de cumul avec la délégation : on garde le plus grand bonus', async () => {
    const a = await coinsOffer({ childIds: [f.linaId, f.adamId] });
    const m = await mission([f.linaId]);
    expect(m.occ(f.linaId).coinsPlanned).toBe(20);
    const d = await call('POST', `/api/occurrences/${m.occ(f.linaId).id}/delegate`, { toChildId: f.adamId }, f.lina);
    expect(d.json.delegation.coins).toBe(20);
    const acc = await call('POST', `/api/delegations/${d.json.delegation.id}/accept`, undefined, f.adam);
    expect(acc.json.occurrence.coinsPlanned).toBe(20);
    // Une offre ×3 pour Adam l'emporte sur le ×2 de la délégation (toujours sans cumul).
    const b = await coinsOffer({ childIds: [f.adamId], multiplier: 3 });
    expect((await occById(acc.json.occurrence.id)).coinsPlanned).toBe(30);
    await stop(b);
    expect((await occById(acc.json.occurrence.id))).toMatchObject({ coinsPlanned: 20, offer: null });
    await stop(a);
  });

  it('offre à venir : les missions créées plus tard reçoivent aussi le bonus', async () => {
    const tomorrow = addDays(today, 1);
    const a = await coinsOffer({ dateFrom: tomorrow, dateTo: tomorrow });
    expect((await call('GET', '/api/offers')).json.offers.find((o: any) => o.id === a).state).toBe('upcoming');
    const m = await mission([f.linaId], { recurrence: { type: 'daily' } });
    expect(m.occ(f.linaId, today).coinsPlanned).toBe(10);
    expect(m.occ(f.linaId, tomorrow)).toMatchObject({ coinsPlanned: 20, offer: { id: a } });
    await stop(a);
    expect((await occs()).find((o) => o.taskId === m.taskId && o.date === tomorrow).coinsPlanned).toBe(10);
  });
});

describe('Offres temporaires : boutique', () => {
  it('prix réduit pour les enfants concernés ; la demande se fait au prix de l\'offre', async () => {
    const r = (await call('POST', '/api/rewards', { title: { fr: 'Glace' }, costCoins: 30 })).json.reward;
    const body = { kind: 'reward', title: { fr: 'Promo glace' }, dateFrom: today, dateTo: today, childIds: [f.linaId], rewardId: r.id };
    expect((await call('POST', '/api/offers', { ...body, price: 30 })).json.error.code).toBe('offer.price_not_lower');
    expect((await call('POST', '/api/offers', body)).json.error.code).toBe('offer.nothing');
    const o = (await call('POST', '/api/offers', { ...body, price: 20 })).json.offer;
    const shop = async (cookie: string) => ((await call('GET', '/api/rewards', undefined, cookie)).json.rewards as any[]).find((x) => x.id === r.id);
    expect((await shop(f.lina)).offer).toMatchObject({ id: o.id, price: 20, remaining: null });
    expect((await shop(f.adam)).offer).toBeNull();
    const ql = (await call('POST', '/api/reward-requests', { rewardId: r.id }, f.lina)).json.request;
    const qa = (await call('POST', '/api/reward-requests', { rewardId: r.id }, f.adam)).json.request;
    expect([ql.costCoins, qa.costCoins]).toEqual([20, 30]);
    // Arrêter l'offre ne change pas une demande déjà faite.
    await stop(o.id);
    const before = (await bal(f.linaId)).coins;
    await call('POST', `/api/reward-requests/${ql.id}/accept`);
    expect((await bal(f.linaId)).coins).toBe(before - 20);
    await call('POST', `/api/reward-requests/${qa.id}/refuse`);
  });

  it('quantité limitée : épuisée quand tout est demandé ; un exemplaire revient si la demande est retirée ou refusée', async () => {
    const r = (await call('POST', '/api/rewards', { title: { fr: 'Sortie au parc' }, costCoins: 10 })).json.reward;
    const o = (await call('POST', '/api/offers', { kind: 'reward', title: { fr: 'Une seule sortie' }, dateFrom: today, dateTo: today, childIds: [f.linaId, f.adamId], rewardId: r.id, quantity: 1 })).json.offer;
    expect(o).toMatchObject({ quantity: 1, remaining: 1 });
    const q = (await call('POST', '/api/reward-requests', { rewardId: r.id }, f.lina)).json.request;
    expect((await call('POST', '/api/reward-requests', { rewardId: r.id }, f.adam)).json.error.code).toBe('offer.sold_out');
    const adamView = ((await call('GET', '/api/rewards', undefined, f.adam)).json.rewards as any[]).find((x) => x.id === r.id);
    expect(adamView.offer.remaining).toBe(0);
    await call('POST', `/api/reward-requests/${q.id}/cancel`, undefined, f.lina);
    const qa = await call('POST', '/api/reward-requests', { rewardId: r.id }, f.adam);
    expect(qa.status).toBe(201);
    await call('POST', `/api/reward-requests/${qa.json.request.id}/refuse`);
    await stop(o.id);
  });

  it('récompense masquée : visible et demandable seulement pendant une offre qui concerne l\'enfant', async () => {
    const r = (await call('POST', '/api/rewards', { title: { fr: 'Cinéma' }, costCoins: 40 })).json.reward;
    await call('PATCH', `/api/rewards/${r.id}`, { active: false });
    const seen = async (cookie: string) => ((await call('GET', '/api/rewards', undefined, cookie)).json.rewards as any[]).some((x) => x.id === r.id);
    expect(await seen(f.lina)).toBe(false);
    const o = (await call('POST', '/api/offers', { kind: 'reward', title: { fr: 'Cinéma du mois' }, dateFrom: today, dateTo: today, childIds: [f.linaId], rewardId: r.id, quantity: 2 })).json.offer;
    expect(o.reward.hidden).toBe(true);
    expect([await seen(f.lina), await seen(f.adam)]).toEqual([true, false]);
    expect((await call('POST', '/api/reward-requests', { rewardId: r.id }, f.adam)).json.error.code).toBe('reward.unavailable');
    const q = await call('POST', '/api/reward-requests', { rewardId: r.id }, f.lina);
    expect(q.json.request.costCoins).toBe(40);
    await call('POST', `/api/reward-requests/${q.json.request.id}/cancel`, undefined, f.lina);
    await stop(o.id);
    expect(await seen(f.lina)).toBe(false);
    expect((await call('GET', '/api/offers')).json.finished.some((x: any) => x.id === o.id)).toBe(true);
  });
});
