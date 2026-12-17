import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createKit, seedFamily, type Kit } from './test/kit.js';

let kit: Kit;
let f: Awaited<ReturnType<typeof seedFamily>>;
let today = '';
/* eslint-disable @typescript-eslint/no-explicit-any */
const call = (m: string, url: string, body?: unknown, cookie: string = f.papa) => kit.call(m, url, { cookie, ...(body !== undefined ? { body } : {}) });
const bal = async (id: number) => (await call('GET', `/api/children/${id}`)).json.child.balance as { coins: number; xp: number };

async function mission(title: string, coins = 5, xp = 7): Promise<number> {
  expect((await call('POST', '/api/tasks', { title: { fr: title }, coins, xp, recurrence: { type: 'once' }, startDate: today, childIds: [f.adamId] })).status).toBe(201);
  return (kit.ctx.db.prepare("SELECT id FROM occurrence WHERE child_id = ? AND json_extract(title_snapshot,'$.fr') = ?").get(f.adamId, title) as { id: number }).id;
}

beforeAll(async () => {
  kit = await createKit();
  f = await seedFamily(kit);
  today = (await call('GET', '/api/occurrences')).json.today;
}, 60_000);
afterAll(async () => kit.close());

describe('Annuler une validation', () => {
  it('la mission revient « en attente », pièces et XP retirés, puis peut être validée à nouveau', async () => {
    const before = await bal(f.adamId);
    const id = await mission('Ranger');
    expect((await call('POST', '/api/occurrences/validate', { ids: [id] })).status).toBe(200);
    expect(await bal(f.adamId)).toEqual({ coins: before.coins + 5, xp: before.xp + 7 });
    expect((await call('GET', '/api/occurrences/validated')).json.occurrences.map((o: any) => o.id)).toContain(id);

    expect((await call('POST', '/api/occurrences/unvalidate', { ids: [id] }, f.adam)).status).toBe(403);
    const r = await call('POST', '/api/occurrences/unvalidate', { ids: [id] });
    expect(r.status).toBe(200);
    expect(r.json.byChild).toMatchObject([{ childId: f.adamId, coins: 5, xp: 7, count: 1 }]);
    expect(await bal(f.adamId)).toEqual(before);
    expect((await call('GET', '/api/occurrences/pending')).json.occurrences.find((o: any) => o.id === id)).toMatchObject({ status: 'submitted' });
    expect((await call('POST', '/api/occurrences/unvalidate', { ids: [id] })).status).toBe(409);

    const hist = (await call('GET', `/api/ledger?childId=${f.adamId}`)).json.entries as any[];
    expect(hist.filter((e) => e.reason === 'validation_undo').every((e) => e.title?.fr === 'Ranger')).toBe(true);

    expect((await call('POST', '/api/occurrences/validate', { ids: [id] })).status).toBe(200);
    expect(await bal(f.adamId)).toEqual({ coins: before.coins + 5, xp: before.xp + 7 });
  });

  it('pièces déjà dépensées : on retire ce qui reste, le solde ne passe pas sous 0', async () => {
    const id = await mission('Vaisselle', 10, 3);
    expect((await call('POST', '/api/occurrences/validate', { ids: [id] })).status).toBe(200);
    const b = await bal(f.adamId);
    expect((await call('POST', `/api/children/${f.adamId}/adjustments`, { direction: 'debit', coins: b.coins - 4, xp: 0, reason: 'Dépensé' })).status).toBe(201);
    const r = await call('POST', '/api/occurrences/unvalidate', { ids: [id] });
    expect(r.status).toBe(200);
    expect(r.json.byChild[0]).toMatchObject({ coins: 4, xp: 3 });
    expect((await bal(f.adamId)).coins).toBe(0);
  });

  it('plus de 7 jours après : impossible', async () => {
    const id = await mission('Vieux');
    expect((await call('POST', '/api/occurrences/validate', { ids: [id] })).status).toBe(200);
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(Date.now() + 8 * 86_400_000);
    try {
      const r = await call('POST', '/api/occurrences/unvalidate', { ids: [id] });
      expect(r.status).toBe(409);
      expect(r.json.error.code).toBe('occurrence.undo_too_late');
      expect((await call('GET', '/api/occurrences/validated')).json.occurrences.map((o: any) => o.id)).not.toContain(id);
    } finally { vi.useRealTimers(); }
  });
});
