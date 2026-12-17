import Database from 'better-sqlite3';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { addDays, isoWeekday } from './lib/dates.js';
import { createKit, seedFamily, type Kit } from './test/kit.js';

let kit: Kit;
let f: Awaited<ReturnType<typeof seedFamily>>;
let today = '';

const occs = async (cookie: string, q = '') => (await kit.call('GET', `/api/occurrences${q}`, { cookie })).json.occurrences as any[]; // eslint-disable-line @typescript-eslint/no-explicit-any
const bal = async (childId: number) => (await kit.call('GET', `/api/children/${childId}`, { cookie: f.papa })).json.child.balance;
const newTask = (body: Record<string, unknown>) => kit.call('POST', '/api/tasks', { cookie: f.papa, body: { startDate: today, coins: 10, xp: 15, title: { fr: 'Faire son lit' }, ...body } });

beforeAll(async () => {
  kit = await createKit();
  f = await seedFamily(kit);
  today = (await kit.call('GET', '/api/occurrences', { cookie: f.papa })).json.today;
});
afterAll(async () => kit.close());

describe('Bibliothèque', () => {
  it('propose les 21 missions de départ au parent, en français et en arabe', async () => {
    const r = await kit.call('GET', '/api/mission-templates', { cookie: f.papa });
    expect(r.json.templates).toHaveLength(21);
    expect(r.json.templates[0].title.ar).toBeTruthy();
  });
  it("n'est pas accessible aux enfants", async () => {
    expect((await kit.call('GET', '/api/mission-templates', { cookie: f.lina })).status).toBe(403);
  });
  it('refuse de modifier un modèle de la bibliothèque de base, accepte un modèle familial', async () => {
    const lib = (await kit.call('GET', '/api/mission-templates', { cookie: f.papa })).json.templates[0];
    expect((await kit.call('PATCH', `/api/mission-templates/${lib.id}`, { cookie: f.papa, body: { coins: 999 } })).status).toBe(403);
    const mine = await kit.call('POST', '/api/mission-templates', { cookie: f.papa, body: { title: { fr: 'Ranger le garage' }, coins: 30, xp: 40 } });
    expect(mine.status).toBe(201);
    expect((await kit.call('PATCH', `/api/mission-templates/${mine.json.template.id}`, { cookie: f.papa, body: { coins: 35 } })).json.template.coins).toBe(35);
  });
  it('modifier un seul champ d\'un modèle garde tous les autres (pas de valeurs par défaut)', async () => {
    const mine = await kit.call('POST', '/api/mission-templates', { cookie: f.papa, body: {
      kind: 'habit', title: { fr: 'Lire 10 minutes', ar: 'القراءة' }, description: { fr: 'Un livre au choix' },
      coins: 5, xp: 10, suggestedMinAge: 6, suggestedMaxAge: 12, tags: ['lecture'],
    } });
    expect(mine.status).toBe(201);
    const after = (await kit.call('PATCH', `/api/mission-templates/${mine.json.template.id}`, { cookie: f.papa, body: { coins: 7 } })).json.template;
    expect(after).toMatchObject({
      kind: 'habit', title: { fr: 'Lire 10 minutes', ar: 'القراءة' }, description: { fr: 'Un livre au choix' },
      coins: 7, xp: 10, suggestedMinAge: 6, suggestedMaxAge: 12, tags: ['lecture'],
    });
    expect((await kit.call('PATCH', `/api/mission-templates/${mine.json.template.id}`, { cookie: f.papa, body: { pirate: 1 } })).status).toBe(400);
  });
});

describe('Mission ponctuelle : du début à la fin', () => {
  let occId = 0;
  let taskId = 0;

  it("l'âge n'empêche jamais l'attribution (mission « 10 ans et plus » à une enfant de 4 ans)", async () => {
    const tpl = (await kit.call('GET', '/api/mission-templates', { cookie: f.papa })).json.templates.find((t: { suggestedMinAge: number }) => t.suggestedMinAge === 10);
    const r = await newTask({ templateId: tpl.id, title: tpl.title, coins: tpl.coins, xp: tpl.xp, childIds: [f.linaId] });
    expect(r.status).toBe(201);
    taskId = r.json.task.id;
    const mine = await occs(f.lina);
    expect(mine).toHaveLength(1);
    expect(mine[0].status).toBe('planned');
    occId = mine[0].id;
  });

  it("un enfant ne voit pas les missions d'un autre, même en le demandant", async () => {
    expect(await occs(f.adam, `?childId=${f.linaId}`)).toHaveLength(0);
    expect((await kit.call('GET', `/api/occurrences/${occId}/history`, { cookie: f.adam })).status).toBe(404);
  });

  it("un enfant ne peut pas signaler la mission d'un autre", async () => {
    expect((await kit.call('POST', `/api/occurrences/${occId}/submit`, { cookie: f.adam })).status).toBe(404);
  });

  it("l'enfant signale sa mission terminée, une seule fois", async () => {
    const r = await kit.call('POST', `/api/occurrences/${occId}/submit`, { cookie: f.lina });
    expect(r.json.occurrence.status).toBe('submitted');
    expect((await kit.call('POST', `/api/occurrences/${occId}/submit`, { cookie: f.lina })).status).toBe(409);
    expect((await kit.call('GET', '/api/occurrences/pending', { cookie: f.papa })).json.occurrences.map((o: { id: number }) => o.id)).toContain(occId);
  });

  it("un enfant ne peut pas se valider lui-même ni toucher aux missions", async () => {
    expect((await kit.call('POST', '/api/occurrences/validate', { cookie: f.lina, body: { ids: [occId] } })).status).toBe(403);
    expect((await kit.call('POST', '/api/tasks', { cookie: f.lina, body: { startDate: today, coins: 999, xp: 0, title: { fr: 'x' }, childIds: [f.linaId] } })).status).toBe(403);
    expect((await kit.call('PATCH', `/api/tasks/${taskId}`, { cookie: f.lina, body: { coins: 999 } })).status).toBe(403);
    expect(await bal(f.linaId)).toEqual({ xp: 0, coins: 0 });
  });

  it('le parent valide : pièces et XP sont crédités', async () => {
    const before = (await occs(f.lina))[0];
    const r = await kit.call('POST', '/api/occurrences/validate', { cookie: f.papa, body: { ids: [occId] } });
    expect(r.status).toBe(200);
    expect(r.json.byChild[0]).toMatchObject({ childId: f.linaId, coins: before.coinsPlanned, xp: before.xpPlanned, count: 1 });
    expect(await bal(f.linaId)).toEqual({ coins: before.coinsPlanned, xp: before.xpPlanned });
  });

  it('une mission validée ne peut pas être validée deux fois', async () => {
    expect((await kit.call('POST', '/api/occurrences/validate', { cookie: f.papa, body: { ids: [occId] } })).status).toBe(409);
  });

  it('modifier la mission ensuite ne change pas les gains déjà obtenus', async () => {
    const b = await bal(f.linaId);
    await kit.call('PATCH', `/api/tasks/${taskId}`, { cookie: f.papa, body: { coins: 500, xp: 500 } });
    const o = (await occs(f.lina))[0];
    expect(o.coinsAwarded).toBe(b.coins);
    expect(await bal(f.linaId)).toEqual(b);
  });

  it("l'historique de la mission est conservé", async () => {
    const h = await kit.call('GET', `/api/occurrences/${occId}/history`, { cookie: f.lina });
    expect(h.json.events.map((e: { to_status: string }) => e.to_status)).toEqual(['submitted', 'validated']);
  });
});

describe('Missions récurrentes', () => {
  let dailyId = 0;

  it('une mission quotidienne pour deux enfants apparaît chaque jour pour chacun', async () => {
    const r = await newTask({ title: { fr: 'Se brosser les dents', ar: 'تنظيف أسنانه' }, coins: 5, xp: 10, recurrence: { type: 'daily' }, childIds: [f.linaId, f.adamId] });
    dailyId = r.json.task.id;
    const all = await occs(f.papa, `?from=${today}&to=${addDays(today, 6)}`);
    const mine = all.filter((o) => o.taskId === dailyId);
    expect(mine).toHaveLength(14); // 7 jours × 2 enfants
  });

  it("l'enfant ne peut pas signaler à l'avance une mission de demain", async () => {
    const tomorrow = (await occs(f.adam, `?from=${addDays(today, 1)}`)).find((o) => o.taskId === dailyId);
    const r = await kit.call('POST', `/api/occurrences/${tomorrow.id}/submit`, { cookie: f.adam });
    expect(r.json.error.code).toBe('occurrence.future');
  });

  it('une mission hebdomadaire ne tombe que les jours choisis', async () => {
    const r = await newTask({ title: { fr: 'Piscine' }, recurrence: { type: 'weekly', days: [3, 6] }, childIds: [f.adamId] });
    const list = (await occs(f.papa, `?from=${today}&to=${addDays(today, 13)}`)).filter((o) => o.taskId === r.json.task.id);
    expect(list).toHaveLength(4);
    for (const o of list) expect([3, 6]).toContain(isoWeekday(o.date));
  });

  it("retirer un enfant d'une mission supprime ses occurrences futures non commencées", async () => {
    await kit.call('PATCH', `/api/tasks/${dailyId}`, { cookie: f.papa, body: { childIds: [f.adamId] } });
    const lina = (await occs(f.papa, `?from=${addDays(today, 1)}&to=${addDays(today, 6)}&childId=${f.linaId}`)).filter((o) => o.taskId === dailyId);
    expect(lina).toHaveLength(0);
    const linaToday = (await occs(f.lina)).find((o) => o.taskId === dailyId);
    expect(linaToday.status).toBe('cancelled');
  });

  it("archiver une mission l'arrête sans effacer l'historique", async () => {
    const adamToday = (await occs(f.adam)).find((o) => o.taskId === dailyId);
    await kit.call('POST', `/api/occurrences/${adamToday.id}/submit`, { cookie: f.adam });
    await kit.call('POST', `/api/tasks/${dailyId}/status`, { cookie: f.papa, body: { status: 'archived' } });
    const after = (await occs(f.adam)).find((o) => o.taskId === dailyId);
    expect(after.status).toBe('submitted'); // déjà commencée : conservée telle quelle
    expect((await occs(f.adam, `?from=${addDays(today, 1)}&to=${addDays(today, 6)}`)).filter((o) => o.taskId === dailyId)).toHaveLength(0);
    // on peut encore valider ce qui a été fait
    expect((await kit.call('POST', '/api/occurrences/validate', { cookie: f.papa, body: { ids: [after.id] } })).status).toBe(200);
  });
});

describe('Validation groupée, refus, excuse', () => {
  it('validation groupée : tout ou rien', async () => {
    const a = (await newTask({ title: { fr: 'A' }, coins: 7, xp: 3, childIds: [f.adamId] })).json.task.id;
    const done = (await occs(f.papa, `?status=validated&childId=${f.adamId}`))[0];
    const fresh = (await occs(f.adam)).find((o) => o.taskId === a);
    const before = await bal(f.adamId);
    const r = await kit.call('POST', '/api/occurrences/validate', { cookie: f.papa, body: { ids: [fresh.id, done.id] } });
    expect(r.status).toBe(409);
    expect((await occs(f.adam)).find((o) => o.taskId === a).status).toBe('planned');
    expect(await bal(f.adamId)).toEqual(before);
    const ok = await kit.call('POST', '/api/occurrences/validate', { cookie: f.papa, body: { ids: [fresh.id] } });
    expect(ok.json.byChild[0]).toMatchObject({ coins: 7, xp: 3 });
  });

  it("refus puis nouvelle tentative de l'enfant puis validation", async () => {
    const t = (await newTask({ title: { fr: 'Ranger sa chambre' }, childIds: [f.linaId] })).json.task.id;
    const o = (await occs(f.lina)).find((x) => x.taskId === t);
    await kit.call('POST', `/api/occurrences/${o.id}/submit`, { cookie: f.lina });
    const rej = await kit.call('POST', `/api/occurrences/${o.id}/reject`, { cookie: f.papa, body: { note: 'Il reste des jouets sous le lit' } });
    expect(rej.json.occurrence).toMatchObject({ status: 'rejected', decisionNote: 'Il reste des jouets sous le lit' });
    expect((await kit.call('POST', `/api/occurrences/${o.id}/submit`, { cookie: f.lina })).json.occurrence.status).toBe('submitted');
    expect((await kit.call('POST', '/api/occurrences/validate', { cookie: f.papa, body: { ids: [o.id] } })).status).toBe(200);
  });

  it("une mission excusée ne peut plus rapporter de pièces", async () => {
    const t = (await newTask({ title: { fr: 'Arroser' }, childIds: [f.linaId] })).json.task.id;
    const o = (await occs(f.lina)).find((x) => x.taskId === t);
    await kit.call('POST', `/api/occurrences/${o.id}/excuse`, { cookie: f.papa, body: { note: 'Malade' } });
    expect((await kit.call('POST', '/api/occurrences/validate', { cookie: f.papa, body: { ids: [o.id] } })).status).toBe(409);
  });

  it('une mission sans récompense se valide sans mouvement de pièces ni XP', async () => {
    const t = (await newTask({ title: { fr: 'Dire merci' }, coins: 0, xp: 0, childIds: [f.linaId] })).json.task.id;
    const o = (await occs(f.lina)).find((x) => x.taskId === t);
    const before = await bal(f.linaId);
    expect((await kit.call('POST', '/api/occurrences/validate', { cookie: f.papa, body: { ids: [o.id] } })).status).toBe(200);
    expect(await bal(f.linaId)).toEqual(before);
  });

  it("refuse d'attribuer une mission à un enfant inexistant", async () => {
    expect((await newTask({ childIds: [9999] })).json.error.code).toBe('task.invalid_children');
  });
});

describe('Cohérence', () => {
  it('les soldes correspondent exactement à la somme des missions validées', () => {
    const db = new Database(path.join(kit.dataDir, 'famiverse.db'), { readonly: true });
    const rows = db.prepare(`SELECT b.child_id, b.coins_balance, b.xp_total,
        (SELECT COALESCE(sum(coins_awarded),0) FROM occurrence WHERE child_id = b.child_id AND status = 'validated') AS c,
        (SELECT COALESCE(sum(xp_awarded),0) FROM occurrence WHERE child_id = b.child_id AND status = 'validated') AS x
      FROM child_balance b`).all() as { coins_balance: number; xp_total: number; c: number; x: number }[];
    const notifs = db.prepare('SELECT type, count(*) AS n FROM notification GROUP BY type').all() as { type: string; n: number }[];
    db.close();
    for (const r of rows) { expect(r.coins_balance).toBe(r.c); expect(r.xp_total).toBe(r.x); }
    const types = notifs.map((n) => n.type);
    // « à valider » disparaît une fois la mission décidée (17 déc. 2026) : il ne reste que les autres types.
    for (const t of ['mission_assigned', 'mission_validated', 'mission_rejected']) expect(types).toContain(t);
  });
});
