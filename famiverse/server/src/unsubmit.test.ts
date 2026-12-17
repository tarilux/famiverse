import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createKit, seedFamily, type Kit } from './test/kit.js';

let kit: Kit;
let f: Awaited<ReturnType<typeof seedFamily>>;
let today = '';
/* eslint-disable @typescript-eslint/no-explicit-any */
const call = (m: string, url: string, body?: unknown, cookie: string = f.papa) => kit.call(m, url, { cookie, ...(body !== undefined ? { body } : {}) });
const bal = async () => (await call('GET', `/api/children/${f.adamId}`)).json.child.balance as { coins: number; xp: number };
const occ = (title: string) => (kit.ctx.db.prepare("SELECT id, status FROM occurrence WHERE child_id = ? AND json_extract(title_snapshot,'$.fr') = ? AND scheduled_date = ?").get(f.adamId, title, today) as { id: number; status: string });

async function task(title: string, extra: Record<string, unknown> = {}) {
  expect((await call('POST', '/api/tasks', { title: { fr: title }, coins: 4, xp: 6, recurrence: { type: 'once' }, startDate: today, childIds: [f.adamId], ...extra })).status).toBe(201);
  return occ(title).id;
}

beforeAll(async () => {
  kit = await createKit();
  f = await seedFamily(kit);
  today = (await call('GET', '/api/occurrences')).json.today;
}, 60_000);
afterAll(async () => kit.close());

describe("L'enfant annule son « J'ai fini »", () => {
  it('tant qu’aucun parent n’a validé : retour « à faire », retirée de la notification des parents', async () => {
    const id = await task('Lit');
    expect((await call('POST', `/api/occurrences/${id}/submit`, {}, f.adam)).json.occurrence.childUndo).toBe(true);
    const notif = async () => JSON.stringify((await call('GET', '/api/notifications')).json).includes(`"occurrenceId":${id}`);
    expect(await notif()).toBe(true);
    expect((await call('POST', `/api/occurrences/${id}/unsubmit`, {}, f.lina)).status).toBe(404);
    expect((await call('POST', `/api/occurrences/${id}/unsubmit`)).status).toBe(403);
    const r = await call('POST', `/api/occurrences/${id}/unsubmit`, {}, f.adam);
    expect(r.status).toBe(200);
    expect(r.json.occurrence).toMatchObject({ status: 'planned', childUndo: false });
    expect(await notif()).toBe(false);
    // Validée par un parent : plus possible.
    await call('POST', `/api/occurrences/${id}/submit`, {}, f.adam);
    await call('POST', '/api/occurrences/validate', { ids: [id] });
    expect((await call('POST', `/api/occurrences/${id}/unsubmit`, {}, f.adam)).status).toBe(409);
  });

  it('refusée puis refaite : l’annulation la remet « à refaire »', async () => {
    const id = await task('Devoirs');
    await call('POST', `/api/occurrences/${id}/submit`, {}, f.adam);
    await call('POST', `/api/occurrences/${id}/reject`, { note: 'Pas fini' });
    await call('POST', `/api/occurrences/${id}/submit`, {}, f.adam);
    expect((await call('POST', `/api/occurrences/${id}/unsubmit`, {}, f.adam)).json.occurrence.status).toBe('rejected');
  });

  it('habitude validée automatiquement : annulable 10 minutes, pièces et XP retirés', async () => {
    const id = await task('Dents', { kind: 'habit', autoValidate: true, recurrence: { type: 'daily' } });
    const before = await bal();
    expect((await call('POST', `/api/occurrences/${id}/submit`, {}, f.adam)).json.occurrence).toMatchObject({ status: 'validated', childUndo: true });
    expect(await bal()).toEqual({ coins: before.coins + 4, xp: before.xp + 6 });
    expect((await call('POST', `/api/occurrences/${id}/unsubmit`, {}, f.adam)).json.occurrence.status).toBe('planned');
    expect(await bal()).toEqual(before);
    // Après 10 minutes : plus possible pour l'enfant.
    await call('POST', `/api/occurrences/${id}/submit`, {}, f.adam);
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(Date.now() + 11 * 60_000);
    try { expect((await call('POST', `/api/occurrences/${id}/unsubmit`, {}, f.adam)).status).toBe(409); } finally { vi.useRealTimers(); }
  });
});
