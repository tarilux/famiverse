import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { addDays } from './lib/dates.js';
import { createKit, seedFamily, type Kit } from './test/kit.js';

let kit: Kit;
let f: Awaited<ReturnType<typeof seedFamily>>;
let today = '';
type Ev = {
  id: number; action: string; category: string; actor: { name: string; role: string } | null;
  children: { id: number; name: string }[]; title: unknown; text: string | null; data: Record<string, unknown>;
};
const feed = async (cookie: string, q = '') => {
  const r = await kit.call('GET', `/api/activity${q}`, { cookie });
  return { status: r.status, ...(r.json as { more: boolean; events: Ev[] }) };
};

beforeAll(async () => {
  kit = await createKit();
  f = await seedFamily(kit);
  today = (await kit.call('GET', '/api/occurrences', { cookie: f.papa })).json.today;
  // Lina : une mission signalée puis validée. Adam : un ajustement de pièces. Tous : un message.
  const t = await kit.call('POST', '/api/tasks', { cookie: f.papa, body: { title: { fr: 'Arroser les plantes' }, coins: 5, xp: 10, recurrence: { type: 'once' }, startDate: today, childIds: [f.linaId] } });
  const occ = (await kit.call('GET', '/api/occurrences', { cookie: f.lina })).json.occurrences.find((o: { taskId: number }) => o.taskId === t.json.task.id);
  await kit.call('POST', `/api/occurrences/${occ.id}/submit`, { cookie: f.lina });
  await kit.call('POST', '/api/occurrences/validate', { cookie: f.papa, body: { ids: [occ.id] } });
  await kit.call('POST', `/api/children/${f.adamId}/adjustments`, { cookie: f.papa, body: { direction: 'credit', coins: 7, xp: 100000, reason: 'Aide au déménagement' } });
  await kit.call('POST', '/api/messages', { cookie: f.papa, body: { content: 'Ce soir : crêpes', toAll: true } });
});
afterAll(async () => kit.close());

describe('Historique / journal d’activité', () => {
  it('le parent voit les événements importants, avec auteur, enfant et titre', async () => {
    const { events } = await feed(f.papa);
    const actions = events.map((e) => e.action);
    expect(actions).toEqual(expect.arrayContaining(['mission.create', 'occurrence.submit', 'occurrence.validate', 'ledger.adjust.credit', 'message.send', 'child.create']));
    const v = events.find((e) => e.action === 'occurrence.validate')!;
    expect(v).toMatchObject({ category: 'missions', actor: { name: 'Papa', role: 'parent' }, children: [{ id: f.linaId, name: 'Lina' }], title: { fr: 'Arroser les plantes' } });
    const s = events.find((e) => e.action === 'occurrence.submit')!;
    expect(s.actor).toMatchObject({ name: 'Lina', role: 'child' });
    expect(events.find((e) => e.action === 'message.send')!.text).toBe('Ce soir : crêpes');
    expect(actions).not.toContain('auth.login'); // connexions masquées
  });

  it('les automatismes (badge débloqué, niveau) apparaissent sans auteur', async () => {
    const { events } = await feed(f.papa);
    const badge = events.find((e) => e.action === 'badge.unlock' && e.children[0]?.id === f.linaId)!;
    expect(badge.actor).toBeNull();
    expect(badge.title).toBeTruthy();
    const lvl = events.find((e) => e.action === 'level.up')!;
    expect(lvl).toMatchObject({ actor: null, children: [{ id: f.adamId }] });
  });

  it('filtre par enfant', async () => {
    const lina = (await feed(f.papa, `?childId=${f.linaId}`)).events;
    expect(lina.some((e) => e.action === 'occurrence.validate')).toBe(true);
    expect(lina.some((e) => e.action === 'ledger.adjust.credit')).toBe(false);
    expect(lina.some((e) => e.action === 'message.send')).toBe(true); // message à tous
    const adam = (await feed(f.papa, `?childId=${f.adamId}`)).events;
    expect(adam.some((e) => e.action === 'ledger.adjust.credit')).toBe(true);
    expect(adam.some((e) => e.action === 'occurrence.validate')).toBe(false);
  });

  it('filtre par type', async () => {
    const coins = (await feed(f.papa, '?category=coins')).events;
    expect(coins.length).toBeGreaterThan(0);
    expect(coins.every((e) => e.action.startsWith('ledger.'))).toBe(true);
    const badges = (await feed(f.papa, '?category=badges')).events;
    expect(badges.every((e) => e.category === 'badges')).toBe(true);
  });

  it('filtre par période (dates locales)', async () => {
    expect((await feed(f.papa, `?from=${today}&to=${today}`)).events.length).toBeGreaterThan(0);
    expect((await feed(f.papa, `?from=${addDays(today, 1)}`)).events).toHaveLength(0);
    expect((await feed(f.papa, `?to=${addDays(today, -1)}`)).events).toHaveLength(0);
  });

  it('pagination', async () => {
    const p1 = await feed(f.papa, '?limit=2');
    expect(p1.events).toHaveLength(2);
    expect(p1.more).toBe(true);
    const p2 = await feed(f.papa, `?limit=2&before=${p1.events[1].id}`);
    expect(p2.events[0].id).toBeLessThan(p1.events[1].id);
  });

  it("l'enfant ne voit que son historique personnel, sans les détails des autres", async () => {
    const lina = (await feed(f.lina)).events;
    expect(lina.map((e) => e.action)).toEqual(expect.arrayContaining(['mission.create', 'occurrence.submit', 'occurrence.validate', 'badge.unlock', 'message.send']));
    expect(lina.some((e) => e.action === 'ledger.adjust.credit')).toBe(false); // celui d'Adam
    expect(lina.some((e) => e.action === 'child.create')).toBe(false); // administration : réservée aux parents
    const msg = lina.find((e) => e.action === 'message.send')!;
    expect(msg.children).toEqual([{ id: f.linaId, name: 'Lina' }]);
    expect(msg.data).toEqual({});
    expect(msg.text).toBeNull();
    // Demander l'historique d'un autre enfant ne sert à rien : l'enfant reçoit toujours le sien.
    const viaParam = await feed(f.lina, `?childId=${f.adamId}`);
    expect(viaParam.events.every((e) => e.children.every((c) => c.id === f.linaId))).toBe(true);
    expect(viaParam.events.some((e) => e.action === 'ledger.adjust.credit')).toBe(false);
  });

  it('enfant inconnu ou sans connexion : refusé', async () => {
    expect((await feed(f.papa, '?childId=9999')).status).toBe(404);
    expect((await kit.call('GET', '/api/activity')).status).toBe(401);
  });
});
