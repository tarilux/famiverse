import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { addDays } from './lib/dates.js';
import { createKit, seedFamily, type Kit } from './test/kit.js';

let kit: Kit;
let f: Awaited<ReturnType<typeof seedFamily>>;
let today = '';

type Badge = { id: number; code: string; manualAllowed: boolean; automatic: boolean; awards: { id: number; awardedBy: string | null; reason: string | null; contextYear: number | null }[] };
const badges = async (cookie: string, childId?: number) =>
  (await kit.call('GET', `/api/badges${childId ? `?childId=${childId}` : ''}`, { cookie })).json.badges as Badge[];
const has = async (childId: number, code: string) => ((await badges(f.papa, childId)).find((b) => b.code === code)?.awards.length ?? 0) > 0;

/** Crée une mission « une fois » à une date donnée et renvoie l'id de son occurrence. */
async function mission(childId: number, date: string, extra: Record<string, unknown> = {}) {
  const t = await kit.call('POST', '/api/tasks', { cookie: f.papa, body: {
    title: { fr: 'Tâche' }, coins: 5, xp: 10, recurrence: { type: 'once' }, startDate: date, childIds: [childId], ...extra } });
  const list = (await kit.call('GET', `/api/occurrences?from=${date}&to=${date}&childId=${childId}`, { cookie: f.papa })).json.occurrences;
  return list.find((o: { taskId: number }) => o.taskId === t.json.task.id).id as number;
}
const validate = (ids: number[]) => kit.call('POST', '/api/occurrences/validate', { cookie: f.papa, body: { ids } });

beforeAll(async () => {
  kit = await createKit();
  f = await seedFamily(kit);
  today = (await kit.call('GET', '/api/occurrences', { cookie: f.papa })).json.today;
});
afterAll(async () => kit.close());

describe('Niveaux', () => {
  it('liste les 10 niveaux du cahier des charges', async () => {
    const l = (await kit.call('GET', '/api/levels', { cookie: f.lina })).json.levels;
    expect(l.map((x: { xpThreshold: number }) => x.xpThreshold)).toEqual([0, 100, 250, 450, 700, 1000, 1400, 1900, 2500, 3200]);
    expect(l[9].name.fr).toBe('Étoile FAMIVERSE');
  });

  it("passe au niveau 2 à 100 XP, et l'XP n'est pas remis à zéro", async () => {
    await kit.call('POST', `/api/children/${f.adamId}/adjustments`, { cookie: f.papa, body: { direction: 'credit', xp: 120, reason: 'Test' } });
    const me = (await kit.call('GET', '/api/auth/me', { cookie: f.adam })).json.user;
    expect(me.level.number).toBe(2);
    expect(me.balance.xp).toBe(120);
  });
});

describe('Badges automatiques', () => {
  it('première mission et première pièce', async () => {
    expect(await has(f.linaId, 'first_mission')).toBe(false);
    await validate([await mission(f.linaId, today)]);
    expect(await has(f.linaId, 'first_mission')).toBe(true);
    expect(await has(f.linaId, 'first_coin')).toBe(true);
  });

  it('un badge n’est obtenu qu’une fois', async () => {
    await validate([await mission(f.linaId, today)]);
    expect((await badges(f.papa, f.linaId)).find((b) => b.code === 'first_mission')!.awards).toHaveLength(1);
  });

  it('une mission sans pièce ne donne pas « première pièce »', async () => {
    const r = await kit.call('POST', '/api/children', { cookie: f.papa, body: { firstName: 'Sami', birthDate: '2015-05-05', pin: '3333' } });
    const id = r.json.child.id;
    await validate([await mission(id, today, { coins: 0, xp: 20 })]);
    expect(await has(id, 'first_mission')).toBe(true);
    expect(await has(id, 'first_coin')).toBe(false);
  });

  it('3 jours de régularité (jours où tout a été validé)', async () => {
    const ids = [];
    for (const d of [-3, -2, -1]) ids.push(await mission(f.adamId, addDays(today, d)));
    expect(await has(f.adamId, 'streak_3')).toBe(false);
    await validate(ids.slice(0, 2));
    expect(await has(f.adamId, 'streak_3')).toBe(false);
    await validate([ids[2]]);
    expect(await has(f.adamId, 'streak_3')).toBe(true);
  });

  it('un jour avec une tâche non faite casse la suite', async () => {
    const r = await kit.call('POST', '/api/children', { cookie: f.papa, body: { firstName: 'Nour', birthDate: '2016-03-03', pin: '4444' } });
    const id = r.json.child.id;
    await mission(id, addDays(today, -6)); // non faite
    const ok = [await mission(id, addDays(today, -8)), await mission(id, addDays(today, -7)), await mission(id, addDays(today, -5)), await mission(id, addDays(today, -4))];
    await validate(ok);
    expect(await has(id, 'streak_3')).toBe(false);
  });

  it('10 missions accomplies', async () => {
    const ids = [];
    for (let i = 0; i < 10; i++) ids.push(await mission(f.linaId, today));
    await validate(ids);
    expect(await has(f.linaId, 'missions_10')).toBe(true);
  });

  it('20 missions de rangement : les étiquettes du modèle de la bibliothèque sont reprises', async () => {
    const tpl = (await kit.call('GET', '/api/mission-templates?kind=mission', { cookie: f.papa })).json.templates
      .find((t: { tags: string[] }) => t.tags.includes('rangement'));
    const ids = [];
    for (let i = 0; i < 20; i++) ids.push(await mission(f.adamId, today, { templateId: tpl.id }));
    await validate(ids.slice(0, 19));
    expect(await has(f.adamId, 'tidying_20')).toBe(false);
    await validate([ids[19]]);
    expect(await has(f.adamId, 'tidying_20')).toBe(true);
  });

  it('missions à l’heure : seules celles signalées avant l’heure limite comptent', async () => {
    const late = [];
    for (let i = 0; i < 20; i++) late.push(await mission(f.linaId, addDays(today, -1), { dueTime: '08:00' }));
    for (const id of late) await kit.call('POST', `/api/occurrences/${id}/submit`, { cookie: f.lina });
    await validate(late);
    expect(await has(f.linaId, 'on_time_20')).toBe(false);
  });

  it('« sans rappel » n’est jamais attribué automatiquement (pas de rappels en V1)', async () => {
    expect(await has(f.linaId, 'no_reminder_10')).toBe(false);
  });

  it('épargne : 100 pièces économisées', async () => {
    await kit.call('POST', `/api/children/${f.adamId}/adjustments`, { cookie: f.papa, body: { direction: 'credit', coins: 100, reason: 'Test' } });
    expect(await has(f.adamId, 'saved_100')).toBe(true);
  });

  it('anniversaire : attribué le jour J, une fois par an', async () => {
    const r = await kit.call('POST', '/api/children', { cookie: f.papa, body: { firstName: 'Ines', birthDate: `2017-${today.slice(5)}`, pin: '5555' } });
    const id = r.json.child.id;
    const b = (await badges(f.papa, id)).find((x) => x.code === 'birthday')!;
    expect(b.awards).toHaveLength(1);
    expect(b.awards[0].contextYear).toBe(Number(today.slice(0, 4)));
    expect((await badges(f.papa, id)).find((x) => x.code === 'birthday')!.awards).toHaveLength(1);
  });
});

describe('Progression vers les badges (Peaufiner, 17 déc. 2026)', () => {
  it('donne « où en est l’enfant » pour les badges chiffrés, plafonné à l’objectif', async () => {
    type B = { code: string; progress: { current: number; target: number } | null };
    const get = async (cookie: string) => (await kit.call('GET', '/api/badges', { cookie })).json.badges as B[];
    const r = await get(f.lina);
    // Lina a déjà au moins 10 missions validées : plafonné à 10.
    expect(r.find((b) => b.code === 'missions_10')!.progress).toEqual({ current: 10, target: 10 });
    const s = await kit.call('POST', '/api/children', { cookie: f.papa, body: { firstName: 'Rayan', birthDate: '2016-01-01', pin: '6666' } });
    const id = s.json.child?.id ?? s.json.user?.id ?? s.json.id;
    const before = (await badges(f.papa, id) as unknown as B[]).find((b) => b.code === 'missions_10')!.progress;
    expect(before).toEqual({ current: 0, target: 10 });
    await validate([await mission(id, today), await mission(id, today)]);
    const after = await badges(f.papa, id) as unknown as B[];
    expect(after.find((b) => b.code === 'missions_10')!.progress).toEqual({ current: 2, target: 10 });
    expect(after.find((b) => b.code === 'birthday')?.progress ?? null).toBeNull();
  });
});

describe('Badges attribués par un parent', () => {
  it('badge royal avec un motif', async () => {
    const royal = (await badges(f.papa, f.linaId)).find((b) => b.code === 'royal')!;
    const r = await kit.call('POST', `/api/children/${f.linaId}/badges`, { cookie: f.papa, body: { badgeId: royal.id, reason: 'Très gentille avec sa sœur' } });
    expect(r.status).toBe(201);
    const after = (await badges(f.lina)).find((b) => b.code === 'royal')!;
    expect(after.awards[0]).toMatchObject({ awardedBy: 'Papa', reason: 'Très gentille avec sa sœur' });
  });

  it('pas deux fois la même année', async () => {
    const royal = (await badges(f.papa, f.linaId)).find((b) => b.code === 'royal')!;
    const r = await kit.call('POST', `/api/children/${f.linaId}/badges`, { cookie: f.papa, body: { badgeId: royal.id } });
    expect(r.json.error.code).toBe('badge.already_awarded');
  });

  it('un badge uniquement automatique ne peut pas être donné à la main', async () => {
    const b = (await badges(f.papa, f.adamId)).find((x) => x.code === 'missions_100')!;
    expect((await kit.call('POST', `/api/children/${f.adamId}/badges`, { cookie: f.papa, body: { badgeId: b.id } })).json.error.code).toBe('badge.not_manual');
  });

  it('« Sans rappel » (pas de rappels en V1) se donne à la main par un parent', async () => {
    const b = (await badges(f.papa, f.adamId)).find((x) => x.code === 'no_reminder_10')!;
    expect(b).toMatchObject({ automatic: false, manualAllowed: true });
    const r = await kit.call('POST', `/api/children/${f.adamId}/badges`, { cookie: f.papa, body: { badgeId: b.id, reason: 'Fait tout seul' } });
    expect(r.status).toBe(201);
  });

  it('un enfant ne peut pas s’attribuer un badge', async () => {
    const royal = (await badges(f.adam)).find((b) => b.code === 'royal')!;
    expect((await kit.call('POST', `/api/children/${f.adamId}/badges`, { cookie: f.adam, body: { badgeId: royal.id } })).status).toBe(403);
  });

  it('retirer un badge donné par erreur ; un badge automatique ne se retire pas', async () => {
    const all = await badges(f.papa, f.linaId);
    const royal = all.find((b) => b.code === 'royal')!.awards[0];
    expect((await kit.call('DELETE', `/api/children/${f.linaId}/badges/${royal.id}`, { cookie: f.papa })).status).toBe(200);
    const auto = all.find((b) => b.code === 'first_mission')!.awards[0];
    expect((await kit.call('DELETE', `/api/children/${f.linaId}/badges/${auto.id}`, { cookie: f.papa })).json.error.code).toBe('badge.automatic');
  });

  it('un enfant ne voit que ses propres badges', async () => {
    const mine = await badges(f.lina, f.adamId); // le childId demandé est ignoré
    expect(mine.find((b) => b.code === 'tidying_20')!.awards).toHaveLength(0);
    expect((await kit.call('GET', `/api/badges?childId=999`, { cookie: f.papa })).status).toBe(404);
  });
});
