import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createKit, seedFamily, type Kit } from './test/kit.js';

let kit: Kit;
let f: Awaited<ReturnType<typeof seedFamily>>;
let today = '';

/* eslint-disable @typescript-eslint/no-explicit-any */
const occsOf = async (cookie: string) => (await kit.call('GET', '/api/occurrences', { cookie })).json.occurrences as any[];
const bal = async (childId: number) => (await kit.call('GET', `/api/children/${childId}`, { cookie: f.papa })).json.child.balance as { coins: number; xp: number };
/** Crée une mission du jour pour les enfants donnés et renvoie l'occurrence de chacun. */
async function mission(childIds: number[], body: Record<string, unknown> = {}) {
  const r = await kit.call('POST', '/api/tasks', { cookie: f.papa, body: { startDate: today, coins: 10, xp: 15, title: { fr: `Mission ${Math.random()}` }, childIds, ...body } });
  expect(r.status).toBe(201);
  const taskId = r.json.task.id as number;
  const all = (await kit.call('GET', '/api/occurrences', { cookie: f.papa })).json.occurrences as any[];
  return { taskId, occ: (childId: number) => all.find((o) => o.taskId === taskId && o.childId === childId) };
}
const delegate = (cookie: string, occId: number, toChildId: number) => kit.call('POST', `/api/occurrences/${occId}/delegate`, { cookie, body: { toChildId } });

beforeAll(async () => {
  kit = await createKit();
  f = await seedFamily(kit);
  today = (await kit.call('GET', '/api/occurrences', { cookie: f.papa })).json.today;
});
afterAll(async () => kit.close());

describe('Délégation entre enfants', () => {
  it('parcours complet : Lina confie sa mission à Adam, Adam la fait et reçoit le double de pièces ; Lina ne perd rien', async () => {
    const m = await mission([f.linaId]);
    const occ = m.occ(f.linaId);
    const before = { lina: await bal(f.linaId), adam: await bal(f.adamId) };

    // La liste des frères et sœurs proposés à Lina
    const mine = (await kit.call('GET', '/api/delegations', { cookie: f.lina })).json;
    expect(mine.siblings.map((s: any) => s.id)).toEqual([f.adamId]);

    const p = await delegate(f.lina, occ.id, f.adamId);
    expect(p.status).toBe(201);
    expect(p.json.delegation).toMatchObject({ status: 'proposed', fromName: 'Lina', toName: 'Adam', coins: 20, xp: 15 });

    // Pendant l'attente : Lina ne peut pas dire « j'ai fini » ; sa mission montre la proposition.
    expect((await kit.call('POST', `/api/occurrences/${occ.id}/submit`, { cookie: f.lina })).json.error.code).toBe('delegation.pending');
    expect((await occsOf(f.lina)).find((o) => o.id === occ.id).delegation).toMatchObject({ status: 'proposed', toName: 'Adam' });

    // Adam et les parents sont prévenus
    const notifTypes = async (cookie: string) => ((await kit.call('GET', '/api/notifications', { cookie })).json.notifications as any[]).map((n) => n.type);
    expect(await notifTypes(f.adam)).toContain('delegation_proposed');
    expect(await notifTypes(f.papa)).toContain('delegation_proposed');

    const incoming = (await kit.call('GET', '/api/delegations', { cookie: f.adam })).json.incoming;
    expect(incoming).toHaveLength(1);
    const acc = await kit.call('POST', `/api/delegations/${incoming[0].id}/accept`, { cookie: f.adam });
    expect(acc.status).toBe(200);
    expect(acc.json.occurrence).toMatchObject({ childId: f.adamId, coinsPlanned: 20, xpPlanned: 15, delegated: true, status: 'planned' });
    expect(acc.json.occurrence.delegation).toMatchObject({ status: 'accepted', fromName: 'Lina' });
    expect(await notifTypes(f.lina)).toContain('delegation_accepted');

    // La mission de Lina est annulée (sans conséquence) ; elle ne peut plus être validée.
    expect((await occsOf(f.lina)).find((o) => o.id === occ.id).status).toBe('cancelled');
    expect((await kit.call('POST', '/api/occurrences/validate', { cookie: f.papa, body: { ids: [occ.id] } })).status).toBe(409);

    // Adam la fait, Papa valide : +20 pièces, +15 XP (XP jamais doublés).
    const newId = acc.json.occurrence.id;
    expect((await kit.call('POST', `/api/occurrences/${newId}/submit`, { cookie: f.adam })).status).toBe(200);
    const v = await kit.call('POST', '/api/occurrences/validate', { cookie: f.papa, body: { ids: [newId] } });
    expect(v.json.byChild).toEqual([expect.objectContaining({ childId: f.adamId, coins: 20, xp: 15 })]);
    expect(await bal(f.adamId)).toEqual({ coins: before.adam.coins + 20, xp: before.adam.xp + 15 });
    expect(await bal(f.linaId)).toEqual(before.lina);

    // Les soldes restent cohérents.
    expect((await kit.call('GET', '/api/admin/check', { cookie: f.papa })).json.ok).toBe(true);
  });

  it('mission sans pièce : celui qui reçoit gagne autant de pièces que d\'XP (20 XP → 20 XP et 20 pièces)', async () => {
    const m = await mission([f.linaId], { coins: 0, xp: 20 });
    const p = await delegate(f.lina, m.occ(f.linaId).id, f.adamId);
    const acc = await kit.call('POST', `/api/delegations/${p.json.delegation.id}/accept`, { cookie: f.adam });
    expect(acc.json.occurrence).toMatchObject({ coinsPlanned: 20, xpPlanned: 20 });
    const before = await bal(f.adamId);
    await kit.call('POST', '/api/occurrences/validate', { cookie: f.papa, body: { ids: [acc.json.occurrence.id] } });
    expect(await bal(f.adamId)).toEqual({ coins: before.coins + 20, xp: before.xp + 20 });
  });

  it('refus : la mission reste à Lina, qui peut la faire normalement', async () => {
    const m = await mission([f.linaId]);
    const occ = m.occ(f.linaId);
    const p = await delegate(f.lina, occ.id, f.adamId);
    expect((await kit.call('POST', `/api/delegations/${p.json.delegation.id}/refuse`, { cookie: f.adam })).json.delegation.status).toBe('refused');
    expect((await kit.call('POST', `/api/occurrences/${occ.id}/submit`, { cookie: f.lina })).status).toBe(200);
    expect((await kit.call('POST', `/api/delegations/${p.json.delegation.id}/accept`, { cookie: f.adam })).status).toBe(409);
  });

  it('Lina peut retirer sa proposition tant qu\'Adam n\'a pas répondu', async () => {
    const m = await mission([f.linaId]);
    const p = await delegate(f.lina, m.occ(f.linaId).id, f.adamId);
    expect((await kit.call('POST', `/api/delegations/${p.json.delegation.id}/withdraw`, { cookie: f.lina })).json.delegation.status).toBe('withdrawn');
    expect((await kit.call('GET', '/api/delegations', { cookie: f.adam })).json.incoming).toHaveLength(0);
  });

  it('un parent peut annuler après acceptation : la mission revient à Lina ; on peut ensuite la confier de nouveau', async () => {
    const m = await mission([f.linaId]);
    const occ = m.occ(f.linaId);
    const p = await delegate(f.lina, occ.id, f.adamId);
    const acc = await kit.call('POST', `/api/delegations/${p.json.delegation.id}/accept`, { cookie: f.adam });
    const list = (await kit.call('GET', '/api/delegations', { cookie: f.papa })).json.delegations as any[];
    expect(list.map((d) => d.id)).toContain(p.json.delegation.id);
    expect((await kit.call('POST', `/api/delegations/${p.json.delegation.id}/cancel`, { cookie: f.lina })).status).toBe(403);
    expect((await kit.call('POST', `/api/delegations/${p.json.delegation.id}/cancel`, { cookie: f.papa })).json.delegation.status).toBe('cancelled');
    expect((await occsOf(f.lina)).find((o) => o.id === occ.id).status).toBe('planned');
    expect((await occsOf(f.adam)).find((o) => o.id === acc.json.occurrence.id).status).toBe('cancelled');
    // Nouvelle proposition au même frère : la mission annulée est reprise.
    const p2 = await delegate(f.lina, occ.id, f.adamId);
    expect(p2.status).toBe(201);
    const acc2 = await kit.call('POST', `/api/delegations/${p2.json.delegation.id}/accept`, { cookie: f.adam });
    expect(acc2.json.occurrence).toMatchObject({ id: acc.json.occurrence.id, status: 'planned', coinsPlanned: 20 });
  });

  it('un parent peut refuser une proposition ; une mission validée ne peut plus être annulée', async () => {
    const m = await mission([f.linaId]);
    const p = await delegate(f.lina, m.occ(f.linaId).id, f.adamId);
    expect((await kit.call('POST', `/api/delegations/${p.json.delegation.id}/cancel`, { cookie: f.papa })).json.delegation.status).toBe('cancelled');
    const m2 = await mission([f.linaId]);
    const p2 = await delegate(f.lina, m2.occ(f.linaId).id, f.adamId);
    const acc = await kit.call('POST', `/api/delegations/${p2.json.delegation.id}/accept`, { cookie: f.adam });
    await kit.call('POST', '/api/occurrences/validate', { cookie: f.papa, body: { ids: [acc.json.occurrence.id] } });
    expect((await kit.call('POST', `/api/delegations/${p2.json.delegation.id}/cancel`, { cookie: f.papa })).json.error.code).toBe('delegation.finished');
  });

  it('une proposition sans réponse est fermée si un parent valide ou dispense la mission d\'origine', async () => {
    const m = await mission([f.linaId]);
    const occ = m.occ(f.linaId);
    const p = await delegate(f.lina, occ.id, f.adamId);
    await kit.call('POST', `/api/occurrences/${occ.id}/excuse`, { cookie: f.papa, body: {} });
    expect((await kit.call('POST', `/api/delegations/${p.json.delegation.id}/accept`, { cookie: f.adam })).status).toBe(409);
    expect((await kit.call('GET', '/api/delegations', { cookie: f.adam })).json.incoming).toHaveLength(0);
  });

  it('règles : pas à soi-même, pas deux fois, pas une mission reçue (plafond ×2), pas si le frère a déjà la même mission, pas une mission finie', async () => {
    const m = await mission([f.linaId]);
    const occ = m.occ(f.linaId);
    expect((await delegate(f.lina, occ.id, f.linaId)).json.error.code).toBe('delegation.self');
    expect((await delegate(f.lina, occ.id, f.papaId)).json.error.code).toBe('delegation.invalid_child');
    expect((await delegate(f.papa, occ.id, f.adamId)).status).toBe(403);
    expect((await delegate(f.adam, occ.id, f.linaId)).status).toBe(404);
    const p = await delegate(f.lina, occ.id, f.adamId);
    expect((await delegate(f.lina, occ.id, f.adamId)).json.error.code).toBe('delegation.exists');
    // Seul Adam peut répondre
    expect((await kit.call('POST', `/api/delegations/${p.json.delegation.id}/accept`, { cookie: f.lina })).status).toBe(403);
    const acc = await kit.call('POST', `/api/delegations/${p.json.delegation.id}/accept`, { cookie: f.adam });
    expect((await delegate(f.adam, acc.json.occurrence.id, f.linaId)).json.error.code).toBe('delegation.already_delegated');

    const shared = await mission([f.linaId, f.adamId]);
    expect((await delegate(f.lina, shared.occ(f.linaId).id, f.adamId)).json.error.code).toBe('delegation.recipient_has_task');

    const done = await mission([f.linaId]);
    await kit.call('POST', `/api/occurrences/${done.occ(f.linaId).id}/submit`, { cookie: f.lina });
    expect((await delegate(f.lina, done.occ(f.linaId).id, f.adamId)).json.error.code).toBe('delegation.not_delegable');
  });

  it('les habitudes aussi peuvent être confiées', async () => {
    const m = await mission([f.linaId], { kind: 'habit', recurrence: { type: 'daily' }, coins: 3, xp: 5 });
    const p = await delegate(f.lina, m.occ(f.linaId).id, f.adamId);
    expect(p.status).toBe(201);
    const acc = await kit.call('POST', `/api/delegations/${p.json.delegation.id}/accept`, { cookie: f.adam });
    expect(acc.json.occurrence).toMatchObject({ kind: 'habit', coinsPlanned: 6, xpPlanned: 5 });
  });

  it('si le parent modifie la mission, celle reçue garde le double des nouvelles pièces et n\'est pas retirée à Adam', async () => {
    const m = await mission([f.linaId]);
    const p = await delegate(f.lina, m.occ(f.linaId).id, f.adamId);
    const acc = await kit.call('POST', `/api/delegations/${p.json.delegation.id}/accept`, { cookie: f.adam });
    expect((await kit.call('PATCH', `/api/tasks/${m.taskId}`, { cookie: f.papa, body: { coins: 7, xp: 9 } })).status).toBe(200);
    const mine = (await occsOf(f.adam)).find((o) => o.id === acc.json.occurrence.id);
    expect(mine).toMatchObject({ status: 'planned', coinsPlanned: 14, xpPlanned: 9 });
  });

  it('un enfant ne voit pas les délégations des autres', async () => {
    const m = await mission([f.linaId]);
    const p = await delegate(f.lina, m.occ(f.linaId).id, f.adamId);
    // Un troisième enfant
    const year = new Date().getUTCFullYear();
    const c = await kit.call('POST', '/api/children', { cookie: f.papa, body: { firstName: 'Sami', birthDate: `${year - 8}-01-01`, pin: '3333' } });
    const sami = await kit.login(c.json.child.id, '3333');
    expect((await kit.call('POST', `/api/delegations/${p.json.delegation.id}/refuse`, { cookie: sami })).status).toBe(404);
    const g = (await kit.call('GET', '/api/delegations', { cookie: sami })).json;
    expect(g.incoming).toHaveLength(0);
    expect(g.outgoing).toHaveLength(0);
    expect(g.siblings.map((s: any) => s.firstName).sort()).toEqual(['Adam', 'Lina']);
  });
});
