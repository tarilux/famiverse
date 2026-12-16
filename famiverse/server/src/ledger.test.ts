import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createKit, seedFamily, type Kit } from './test/kit.js';

let kit: Kit;
let f: Awaited<ReturnType<typeof seedFamily>>;
const adjust = (childId: number, body: Record<string, unknown>, cookie = f.papa) =>
  kit.call('POST', `/api/children/${childId}/adjustments`, { cookie, body });
const ledger = async (q: string, cookie = f.papa) => (await kit.call('GET', `/api/ledger${q}`, { cookie })).json;

beforeAll(async () => { kit = await createKit(); f = await seedFamily(kit); });
afterAll(async () => kit.close());

describe('Ajustements parentaux', () => {
  it('ajoute des pièces et de l’XP avec un motif', async () => {
    const r = await adjust(f.linaId, { direction: 'credit', coins: 20, xp: 30, reason: 'A aidé sa grand-mère' });
    expect(r.status).toBe(201);
    expect(r.json.entryIds).toHaveLength(2);
    expect(r.json.balance).toEqual({ coins: 20, xp: 30 });
  });

  it('peut ne toucher qu’une seule monnaie', async () => {
    const r = await adjust(f.linaId, { direction: 'credit', xp: 5, reason: 'Effort' });
    expect(r.json.entryIds).toHaveLength(1);
    expect(r.json.balance).toEqual({ coins: 20, xp: 35 });
  });

  it('retire des pièces sans toucher à l’XP', async () => {
    const r = await adjust(f.linaId, { direction: 'debit', coins: 5, reason: 'Jouet cassé' });
    expect(r.json.balance).toEqual({ coins: 15, xp: 35 });
  });

  it('refuse un solde négatif, sans rien enregistrer', async () => {
    const r = await adjust(f.linaId, { direction: 'debit', coins: 16, xp: 1, reason: 'Trop' });
    expect(r.status).toBe(409);
    expect(r.json.error.code).toBe('balance.insufficient');
    expect((await ledger(`?childId=${f.linaId}`)).balance).toMatchObject({ coins: 15, xp: 35 });
  });

  it('exige un motif et un montant', async () => {
    expect((await adjust(f.linaId, { direction: 'credit', coins: 5, reason: '  ' })).status).toBe(400);
    expect((await adjust(f.linaId, { direction: 'credit', reason: 'Rien' })).json.error.code).toBe('adjustment.empty');
    expect((await adjust(f.linaId, { direction: 'credit', coins: -5, reason: 'Négatif' })).status).toBe(400);
  });

  it('un enfant ne peut pas modifier son solde', async () => {
    expect((await adjust(f.linaId, { direction: 'credit', coins: 100, reason: 'Moi' }, f.lina)).status).toBe(403);
  });

  it('enregistre l’enfant, le montant, la monnaie, le sens, la date, le parent et le motif', async () => {
    const e = (await ledger(`?childId=${f.linaId}&currency=coins`)).entries[0];
    expect(e).toMatchObject({ currency: 'coins', direction: 'debit', amount: 5, sourceType: 'adjustment', reason: 'Jouet cassé', actorName: 'Papa' });
    expect(e.createdAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
  });
});

describe('Annulation (mouvement correctif)', () => {
  it('annule un ajustement en ajoutant le mouvement inverse ; l’original reste', async () => {
    const r = await adjust(f.adamId, { direction: 'credit', coins: 40, reason: 'Erreur de saisie' });
    const [coinEntry] = r.json.entryIds as number[];
    const c = await kit.call('POST', `/api/ledger/${coinEntry}/correct`, { cookie: f.papa, body: { reason: 'Mauvais enfant' } });
    expect(c.status).toBe(201);
    expect(c.json.balance.coins).toBe(0);
    const list = (await ledger(`?childId=${f.adamId}`)).entries;
    expect(list).toHaveLength(2);
    expect(list.find((e: { id: number }) => e.id === coinEntry).correctedBy).toBe(c.json.entryId);
    expect(list[0]).toMatchObject({ sourceType: 'correction', direction: 'debit', correctsEntryId: coinEntry });
  });

  it('refuse une double annulation', async () => {
    const id = (await ledger(`?childId=${f.adamId}`)).entries[1].id;
    expect((await kit.call('POST', `/api/ledger/${id}/correct`, { cookie: f.papa, body: { reason: 'Encore' } })).json.error.code).toBe('ledger.already_corrected');
  });

  it('refuse d’annuler un gain de mission (on passe par un ajustement)', async () => {
    const t = await kit.call('POST', '/api/tasks', { cookie: f.papa, body: { title: { fr: 'Ranger' }, coins: 10, xp: 10, recurrence: { type: 'once' },
      startDate: (await kit.call('GET', '/api/occurrences', { cookie: f.papa })).json.today, childIds: [f.adamId] } });
    const occ = (await kit.call('GET', '/api/occurrences', { cookie: f.papa })).json.occurrences.find((o: { taskId: number }) => o.taskId === t.json.task.id);
    await kit.call('POST', '/api/occurrences/validate', { cookie: f.papa, body: { ids: [occ.id] } });
    const e = (await ledger(`?childId=${f.adamId}&currency=coins`)).entries[0];
    expect(e).toMatchObject({ sourceType: 'occurrence', title: { fr: 'Ranger' } });
    expect((await kit.call('POST', `/api/ledger/${e.id}/correct`, { cookie: f.papa, body: { reason: 'x' } })).json.error.code).toBe('ledger.not_correctable');
  });

  it('refuse une annulation qui rendrait le solde négatif', async () => {
    const r = await adjust(f.adamId, { direction: 'credit', xp: 50, reason: 'Bonus' });
    await adjust(f.adamId, { direction: 'debit', xp: 55, reason: 'Retrait' });
    const c = await kit.call('POST', `/api/ledger/${r.json.entryIds[0]}/correct`, { cookie: f.papa, body: { reason: 'Annule' } });
    expect(c.json.error.code).toBe('balance.insufficient');
  });
});

describe('Historique', () => {
  it('un enfant voit uniquement son propre historique', async () => {
    const mine = await ledger(`?childId=${f.adamId}`, f.lina); // le childId demandé est ignoré
    expect(mine.balance.coins).toBe(15);
    expect(mine.entries.every((e: { reason: string | null }) => e.reason !== 'Erreur de saisie')).toBe(true);
  });

  it('un parent d’une autre famille ne voit rien', async () => {
    expect((await kit.call('GET', '/api/ledger?childId=999', { cookie: f.papa })).status).toBe(404);
  });

  it('pagination', async () => {
    const p1 = await ledger(`?childId=${f.linaId}&limit=2`);
    expect(p1.entries).toHaveLength(2);
    expect(p1.more).toBe(true);
    const p2 = await ledger(`?childId=${f.linaId}&limit=2&before=${p1.entries[1].id}`);
    expect(p2.entries[0].id).toBeLessThan(p1.entries[1].id);
  });

  it('un ajout annulé ne compte pas dans les pièces gagnées depuis le début', async () => {
    // Adam : +40 annulé, puis +10 avec une mission validée
    expect((await ledger(`?childId=${f.adamId}`)).balance.coinsEarnedTotal).toBe(10);
    // Lina : +20 ; un retrait ne diminue pas ce qu'elle a gagné
    expect((await ledger(`?childId=${f.linaId}`)).balance.coinsEarnedTotal).toBe(20);
  });

  it('le solde est toujours égal à la somme du registre', async () => {
    for (const id of [f.linaId, f.adamId]) {
      const all = await ledger(`?childId=${id}&limit=200`);
      const sum = (cur: string) => all.entries.filter((e: { currency: string }) => e.currency === cur)
        .reduce((s: number, e: { direction: string; amount: number }) => s + (e.direction === 'credit' ? e.amount : -e.amount), 0);
      expect(all.balance.coins).toBe(sum('coins'));
      expect(all.balance.xp).toBe(sum('xp'));
    }
  });
});
