import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createKit, seedFamily, type Kit } from './test/kit.js';

let kit: Kit;
let today = '';
let f: Awaited<ReturnType<typeof seedFamily>>;
type N = { id: number; type: string; payload: Record<string, unknown>; read: boolean; groupKey: string | null };
const list = async (cookie: string, q = '') => (await kit.call('GET', `/api/notifications${q}`, { cookie })).json as { unread: number; more: boolean; notifications: N[] };
const count = async (cookie: string) => (await kit.call('GET', '/api/notifications/count', { cookie })).json.unread as number;

beforeAll(async () => {
  kit = await createKit();
  f = await seedFamily(kit);
  today = (await kit.call('GET', '/api/occurrences', { cookie: f.papa })).json.today;
  // Une mission pour Lina, qu'elle signale, puis validée par Papa.
  const t = await kit.call('POST', '/api/tasks', { cookie: f.papa, body: { title: { fr: 'Ranger sa chambre' }, coins: 10, xp: 15, recurrence: { type: 'once' }, startDate: today, childIds: [f.linaId] } });
  const occ = (await kit.call('GET', '/api/occurrences', { cookie: f.lina })).json.occurrences.find((o: { taskId: number }) => o.taskId === t.json.task.id);
  await kit.call('POST', `/api/occurrences/${occ.id}/submit`, { cookie: f.lina });
  await kit.call('POST', '/api/occurrences/validate', { cookie: f.papa, body: { ids: [occ.id] } });
});
afterAll(async () => kit.close());

describe('Notifications', () => {
  it('les événements créent des notifications pour les bonnes personnes', async () => {
    const lina = (await list(f.lina)).notifications.map((n) => n.type);
    expect(lina).toEqual(expect.arrayContaining(['mission_assigned', 'mission_validated', 'badge_unlocked']));
    const papa = (await list(f.papa)).notifications.map((n) => n.type);
    // Mission déjà validée : elle sort de la notification « à valider » des parents (17 déc. 2026).
    expect(papa).not.toContain('mission_submitted');
    expect(papa).not.toContain('mission_validated');
  });

  it('chacun ne voit que les siennes', async () => {
    const adam = (await list(f.adam)).notifications;
    expect(adam.every((n) => n.type !== 'mission_validated')).toBe(true);
    expect(await count(f.adam)).toBe(0);
  });

  it('compteur de non lues, marquage lu puis non lu', async () => {
    const before = await count(f.lina);
    expect(before).toBeGreaterThan(0);
    const first = (await list(f.lina)).notifications[0];
    const r = await kit.call('POST', '/api/notifications/read', { cookie: f.lina, body: { ids: [first.id] } });
    expect(r.json).toMatchObject({ updated: 1, unread: before - 1 });
    expect((await list(f.lina)).notifications[0].read).toBe(true);
    await kit.call('POST', '/api/notifications/read', { cookie: f.lina, body: { ids: [first.id], read: false } });
    expect(await count(f.lina)).toBe(before);
  });

  it('impossible de marquer les notifications d’un autre', async () => {
    const linaN = (await list(f.lina)).notifications[0];
    const r = await kit.call('POST', '/api/notifications/read', { cookie: f.adam, body: { ids: [linaN.id] } });
    expect(r.json.updated).toBe(0);
    expect((await list(f.lina)).notifications[0].read).toBe(false);
  });

  it('tout marquer comme lu, puis filtre « non lues »', async () => {
    await kit.call('POST', '/api/notifications/read-all', { cookie: f.lina });
    expect(await count(f.lina)).toBe(0);
    expect((await list(f.lina, '?unreadOnly=1')).notifications).toHaveLength(0);
    expect((await list(f.lina)).notifications.length).toBeGreaterThan(0); // l'historique reste
  });

  it('demande de récompense : parents prévenus ; acceptation : enfant prévenu', async () => {
    await kit.call('POST', `/api/children/${f.adamId}/adjustments`, { cookie: f.papa, body: { direction: 'credit', coins: 50, reason: 'Test' } });
    const reward = (await kit.call('GET', '/api/rewards', { cookie: f.adam })).json.rewards.find((r: { costCoins: number }) => r.costCoins <= 50);
    const req = await kit.call('POST', '/api/reward-requests', { cookie: f.adam, body: { rewardId: reward.id } });
    expect((await list(f.papa)).notifications[0]).toMatchObject({ type: 'reward_requested', payload: { childName: 'Adam' } });
    await kit.call('POST', `/api/reward-requests/${req.json.request.id}/accept`, { cookie: f.papa, body: { note: 'Bravo' } });
    expect((await list(f.adam)).notifications[0]).toMatchObject({ type: 'reward_accepted', payload: { note: 'Bravo' } });
  });

  it("regroupées (17 déc. 2026) : une notification par jour et par enfant chez les parents, un récap par jour chez l'enfant", async () => {
    const mk = async (fr: string) => {
      const t = await kit.call('POST', '/api/tasks', { cookie: f.papa, body: { title: { fr }, coins: 2, xp: 3, recurrence: { type: 'once' }, startDate: today, childIds: [f.linaId] } });
      return (await kit.call('GET', '/api/occurrences', { cookie: f.lina })).json.occurrences.find((o: { taskId: number }) => o.taskId === t.json.task.id).id as number;
    };
    const ids = [await mk('A'), await mk('B'), await mk('C')];
    for (const id of ids) await kit.call('POST', `/api/occurrences/${id}/submit`, { cookie: f.lina });
    const sub = () => list(f.papa).then((r) => r.notifications.filter((n) => n.type === 'mission_submitted'));
    expect(await sub()).toHaveLength(1);
    expect((await sub())[0].payload).toMatchObject({ childName: 'Lina', items: [{ occurrenceId: ids[0] }, { occurrenceId: ids[1] }, { occurrenceId: ids[2] }] });
    await kit.call('POST', '/api/occurrences/validate', { cookie: f.papa, body: { ids: [ids[0], ids[1]] } });
    expect((await sub())[0].payload.items).toEqual([expect.objectContaining({ occurrenceId: ids[2] })]);
    await kit.call('POST', '/api/occurrences/reject', { cookie: f.papa, body: { ids: [ids[2]] } });
    expect(await sub()).toHaveLength(0);
    const val = (await list(f.lina)).notifications.filter((n) => n.type === 'mission_validated');
    expect(val).toHaveLength(1);
    expect(val[0].read).toBe(false);
    expect((val[0].payload.items as unknown[]).length).toBe(3); // la mission du début + A + B
  });

  it('pagination', async () => {
    const p1 = await list(f.lina, '?limit=1');
    expect(p1.notifications).toHaveLength(1);
    expect(p1.more).toBe(true);
    const p2 = await list(f.lina, `?limit=1&before=${p1.notifications[0].id}`);
    expect(p2.notifications[0].id).toBeLessThan(p1.notifications[0].id);
  });

  it('accès refusé sans connexion', async () => {
    expect((await kit.call('GET', '/api/notifications')).status).toBe(401);
  });
});
