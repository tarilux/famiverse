import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createKit, seedFamily, type Kit } from './test/kit.js';

let kit: Kit;
let f: Awaited<ReturnType<typeof seedFamily>>;
type Reward = { id: number; title: { fr: string }; costCoins: number; active: boolean };
const rewards = async (cookie: string) => (await kit.call('GET', '/api/rewards', { cookie })).json;
const give = (childId: number, coins: number) =>
  kit.call('POST', `/api/children/${childId}/adjustments`, { cookie: f.papa, body: { direction: 'credit', coins, reason: 'Test' } });
const ask = (rewardId: number, cookie = f.lina) => kit.call('POST', '/api/reward-requests', { cookie, body: { rewardId } });
const coins = async (childId: number) => (await kit.call('GET', `/api/ledger?childId=${childId}`, { cookie: f.papa })).json.balance.coins as number;
const byTitle = async (t: string) => ((await rewards(f.papa)).rewards as Reward[]).find((r) => r.title.fr === t)!;

beforeAll(async () => { kit = await createKit(); f = await seedFamily(kit); });
afterAll(async () => kit.close());

describe('Catalogue', () => {
  it('la famille reçoit les 20 récompenses du cahier des charges', async () => {
    const list = ((await rewards(f.papa)).rewards as Reward[]).filter((r) => r.active);
    expect(list).toHaveLength(20);
    expect(list.find((r) => r.title.fr === '30 minutes d’écran' || r.title.fr === "30 minutes d'écran")!.costCoins).toBe(30);
    expect(list.find((r) => r.title.fr === 'Zoo ou aquarium')!.costCoins).toBe(200);
  });

  it('boutique de Papa (fichier du 9 déc. 2026) : 41 récompenses masquées au départ, que le parent peut afficher', async () => {
    type Full = Reward & { categoryId: number | null; description: { fr: string; ar: string } | null; title: { fr: string; ar: string } };
    const all = (await rewards(f.papa)).rewards as Full[];
    const hidden = all.filter((r) => !r.active);
    expect(hidden).toHaveLength(41);
    expect(((await rewards(f.lina)).rewards as Reward[])).toHaveLength(20); // l'enfant ne voit rien de nouveau
    const dessert = hidden.find((r) => r.title.fr === 'Choisir le dessert du soir')!;
    expect(dessert.costCoins).toBe(40);
    expect(dessert.title.ar).toBe('اختيار تحلية المساء');
    expect(dessert.description!.fr).toBe('Choisir parmi les desserts disponibles');
    const kit3 = hidden.find((r) => r.title.fr === 'Kit scientifique pour enfant')!;
    expect(kit3.description!.fr).toContain('6–17 ans');
    expect(hidden.find((r) => r.title.fr === 'Cadeau spécial au choix')!.costCoins).toBe(1800);
    const cats = (await kit.call('GET', '/api/categories?scope=reward', { cookie: f.papa })).json.categories as { id: number; code: string }[];
    const catOf = (t: string) => cats.find((c) => c.id === hidden.find((r) => r.title.fr === t)!.categoryId)?.code;
    expect([catOf('Petite figurine'), catOf('Livre au choix'), catOf('Sortie exceptionnelle'), catOf('Sortie au parc')]).toEqual(['toys', 'creativity', 'big_gifts', 'outings']);
    await kit.call('PATCH', `/api/rewards/${dessert.id}`, { cookie: f.papa, body: { active: true } });
    expect(((await rewards(f.lina)).rewards as Reward[]).some((r) => r.id === dessert.id)).toBe(true);
    await kit.call('PATCH', `/api/rewards/${dessert.id}`, { cookie: f.papa, body: { active: false } });
  });

  it('le parent crée, modifie et masque une récompense', async () => {
    const r = await kit.call('POST', '/api/rewards', { cookie: f.papa, body: { title: { fr: 'Soirée jeux de société' }, costCoins: 40 } });
    expect(r.status).toBe(201);
    const id = r.json.reward.id;
    expect((await kit.call('PATCH', `/api/rewards/${id}`, { cookie: f.papa, body: { costCoins: 45 } })).json.reward.costCoins).toBe(45);
    await kit.call('PATCH', `/api/rewards/${id}`, { cookie: f.papa, body: { active: false } });
    expect(((await rewards(f.lina)).rewards as Reward[]).some((x) => x.id === id)).toBe(false);
    expect(((await rewards(f.papa)).rewards as Reward[]).find((x) => x.id === id)!.active).toBe(false);
  });

  it('un enfant ne peut pas modifier les récompenses', async () => {
    const z = await byTitle('Zoo ou aquarium');
    expect((await kit.call('PATCH', `/api/rewards/${z.id}`, { cookie: f.lina, body: { costCoins: 1 } })).status).toBe(403);
    expect((await kit.call('POST', '/api/rewards', { cookie: f.lina, body: { title: { fr: 'x' }, costCoins: 1 } })).status).toBe(403);
  });

  it('prix obligatoirement positif', async () => {
    expect((await kit.call('POST', '/api/rewards', { cookie: f.papa, body: { title: { fr: 'Gratuit' }, costCoins: 0 } })).status).toBe(400);
  });
});

describe('Demandes', () => {
  it('pas assez de pièces : la demande est refusée', async () => {
    const r = await ask((await byTitle('Choisir un film')).id);
    expect(r.json.error.code).toBe('balance.insufficient');
  });

  it("demande puis acceptation : le débit n'a lieu qu'à l'acceptation", async () => {
    await give(f.linaId, 100);
    const film = await byTitle('Choisir un film');
    const r = await ask(film.id);
    expect(r.status).toBe(201);
    expect(r.json.request.status).toBe('pending');
    expect(await coins(f.linaId)).toBe(100);
    const a = await kit.call('POST', `/api/reward-requests/${r.json.request.id}/accept`, { cookie: f.papa, body: { note: 'Samedi soir' } });
    expect(a.json.request).toMatchObject({ status: 'accepted', decisionNote: 'Samedi soir', decidedBy: 'Papa' });
    expect(await coins(f.linaId)).toBe(75);
    const h = (await kit.call('GET', `/api/ledger?childId=${f.linaId}&currency=coins`, { cookie: f.papa })).json.entries[0];
    expect(h).toMatchObject({ sourceType: 'reward_request', direction: 'debit', amount: 25, title: { fr: 'Choisir un film' } });
  });

  it('les pièces des demandes en attente sont réservées', async () => {
    const zoo = await byTitle('Popcorn au cinéma'); // 80 > 75 disponibles
    expect((await ask(zoo.id)).json.error.code).toBe('balance.insufficient');
    const glace = await byTitle('Glace ou crêpe'); // 60
    expect((await ask(glace.id)).status).toBe(201);
    const w = (await rewards(f.lina)).wallet;
    expect(w).toEqual({ balance: 75, pending: 60, available: 15 });
    expect((await ask((await byTitle('Choisir un repas')).id)).json.error.code).toBe('balance.insufficient'); // 40 > 15
  });

  it('pas deux demandes en attente pour la même récompense', async () => {
    expect((await ask((await byTitle('Glace ou crêpe')).id)).json.error.code).toBe('reward.already_pending');
  });

  it('refus : aucun débit, message pour l’enfant', async () => {
    const pending = (await kit.call('GET', '/api/reward-requests?status=pending', { cookie: f.lina })).json.requests[0];
    const r = await kit.call('POST', `/api/reward-requests/${pending.id}/refuse`, { cookie: f.papa, body: { note: 'Pas cette semaine' } });
    expect(r.json.request).toMatchObject({ status: 'refused', decisionNote: 'Pas cette semaine' });
    expect(await coins(f.linaId)).toBe(75);
  });

  it('une décision est définitive', async () => {
    const done = (await kit.call('GET', '/api/reward-requests?status=refused', { cookie: f.papa })).json.requests[0];
    expect((await kit.call('POST', `/api/reward-requests/${done.id}/accept`, { cookie: f.papa, body: {} })).json.error.code).toBe('reward_request.not_pending');
  });

  it("l'enfant peut retirer sa demande en attente", async () => {
    const r = await ask((await byTitle('Choisir la musique dans la voiture')).id);
    const c = await kit.call('POST', `/api/reward-requests/${r.json.request.id}/cancel`, { cookie: f.lina });
    expect(c.json.request.status).toBe('cancelled');
    expect(await coins(f.linaId)).toBe(75);
  });

  it('le prix est figé au moment de la demande', async () => {
    const m = await byTitle('Choisir la musique dans la voiture'); // 15
    const r = await ask(m.id);
    await kit.call('PATCH', `/api/rewards/${m.id}`, { cookie: f.papa, body: { costCoins: 50 } });
    await kit.call('POST', `/api/reward-requests/${r.json.request.id}/accept`, { cookie: f.papa, body: {} });
    expect(await coins(f.linaId)).toBe(60);
  });

  it("acceptation refusée si le solde a baissé entre-temps (jamais de solde négatif)", async () => {
    await give(f.adamId, 30);
    const r = await ask((await byTitle('30 minutes d’écran'))?.id ?? (await byTitle("30 minutes d'écran")).id, f.adam);
    await kit.call('POST', `/api/children/${f.adamId}/adjustments`, { cookie: f.papa, body: { direction: 'debit', coins: 10, reason: 'Test' } });
    const a = await kit.call('POST', `/api/reward-requests/${r.json.request.id}/accept`, { cookie: f.papa, body: {} });
    expect(a.json.error.code).toBe('balance.insufficient');
    expect(await coins(f.adamId)).toBe(20);
  });

  it('cloisonnement : un enfant ne voit ni ne retire les demandes d’un autre', async () => {
    const adamReq = (await kit.call('GET', '/api/reward-requests', { cookie: f.adam })).json.requests[0];
    expect((await kit.call('GET', '/api/reward-requests', { cookie: f.lina })).json.requests.every((q: { childId: number }) => q.childId === f.linaId)).toBe(true);
    expect((await kit.call('POST', `/api/reward-requests/${adamReq.id}/cancel`, { cookie: f.lina })).status).toBe(404);
  });

  it('un enfant ne peut pas accepter sa propre demande', async () => {
    const adamReq = (await kit.call('GET', '/api/reward-requests?status=pending', { cookie: f.adam })).json.requests[0];
    expect((await kit.call('POST', `/api/reward-requests/${adamReq.id}/accept`, { cookie: f.adam, body: {} })).status).toBe(403);
  });

  it('archiver une récompense avec une demande en attente est refusé', async () => {
    const adamReq = (await kit.call('GET', '/api/reward-requests?status=pending', { cookie: f.adam })).json.requests[0];
    expect((await kit.call('POST', `/api/rewards/${adamReq.rewardId}/archive`, { cookie: f.papa })).json.error.code).toBe('reward.has_pending');
  });
});
