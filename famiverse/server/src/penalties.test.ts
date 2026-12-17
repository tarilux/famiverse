import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadConfig } from './config.js';
import { migrate, openDatabase } from './db.js';
import { addDays } from './lib/dates.js';
import { deadlineLocal, halfDone, stepFor, sweepMissed } from './lib/penalties.js';
import { createKit, seedFamily, type Kit } from './test/kit.js';

let kit: Kit;
let f: Awaited<ReturnType<typeof seedFamily>>;
let today = '';
let base = ''; // 1er jour du mois prochain : tous les jours testés restent dans un même mois

/* eslint-disable @typescript-eslint/no-explicit-any */
const bal = async (childId: number) => (await kit.call('GET', `/api/children/${childId}`, { cookie: f.papa })).json.child.balance as { coins: number; xp: number };
/** Jour n du scénario, et « maintenant » simulé ce jour-là à midi (fuseau de la famille ≈ UTC pour les tests). */
const day = (n: number) => addDays(base, n);
const daysLater = (n: number) => new Date(Date.parse(`${day(n)}T12:00:00Z`));
async function mission(childIds: number[], body: Record<string, unknown> = {}) {
  const r = await kit.call('POST', '/api/tasks', { cookie: f.papa, body: { startDate: base, coins: 10, xp: 15, title: { fr: `Mission ${Math.random()}` }, childIds, ...body } });
  expect(r.status).toBe(201);
  const all = (await kit.call('GET', `/api/occurrences?from=${body.startDate ?? base}&to=${body.startDate ?? base}`, { cookie: f.papa })).json.occurrences as any[];
  return all.find((o) => o.taskId === r.json.task.id && o.childId === childIds[0]);
}
const penalties = async (cookie: string) => (await kit.call('GET', `/api/penalties?month=${base.slice(0, 7)}`, { cookie })).json;
const notifs = async (cookie: string) => ((await kit.call('GET', '/api/notifications', { cookie })).json.notifications as any[]).filter((n) => n.type === 'mission_missed');

beforeAll(async () => {
  kit = await createKit();
  f = await seedFamily(kit);
  today = (await kit.call('GET', '/api/occurrences', { cookie: f.papa })).json.today;
  base = addDays(`${today.slice(0, 7)}-28`, 4).slice(0, 7) + '-01';
  // Lina (4 ans) reçoit 20 pièces pour pouvoir payer une pénalité.
  await kit.call('POST', `/api/children/${f.linaId}/adjustments`, { cookie: f.papa, body: { direction: 'credit', coins: 20, xp: 0, reason: 'Départ' } });
  // V1.2 : le jour d'anniversaire, les missions deviennent facultatives. Les enfants du kit sont nés un 1er janvier,
  // et le « 1er du mois prochain » peut être un 1er janvier : on déplace leurs anniversaires (même âge aujourd'hui).
  for (const [id, age] of [[f.linaId, 4], [f.adamId, 11]] as const) {
    const y = Number(today.slice(0, 4)) - age - (today.slice(5) < '06-15' ? 1 : 0);
    await kit.call('PATCH', `/api/children/${id}`, { cookie: f.papa, body: { birthDate: `${y}-06-15` } });
  }
});
afterAll(async () => kit.close());

describe('Règles de base', () => {
  it('étapes : rappel, avertissement, pénalité en pièces, puis intervention parentale', () => {
    expect([1, 2, 3, 4, 7].map(stepFor)).toEqual(['reminder', 'warning', 'coins', 'parent', 'parent']);
  });
  it("délai de grâce : il part toujours de minuit, à la fin du jour de la mission", () => {
    expect(deadlineLocal({ scheduled_date: '2027-01-10', due_at: '2027-01-10T18:30' })).toBe('2027-01-11T00:00'); // toujours minuit (décision du 10 déc.)
    expect(deadlineLocal({ scheduled_date: '2027-01-10', due_at: null })).toBe('2027-01-11T00:00');
  });
});

describe('Oublis du mois de Lina', () => {
  const occs: any[] = [];
  it("avant la fin des 48 h, rien n'est compté", async () => {
    for (let i = 0; i < 4; i++) occs.push(await mission([f.linaId])); // 4 missions le même jour
    expect(sweepMissed(kit.ctx.db, daysLater(2))).toBe(0); // fin du jour + 48 h = après-demain minuit
    expect((await penalties(f.papa)).penalties).toHaveLength(0);
  });

  it('4 missions oubliées le même jour = un seul oubli : un rappel, un seul message, aucune pièce retirée', async () => {
    const before = await bal(f.linaId);
    expect(sweepMissed(kit.ctx.db, daysLater(3))).toBe(4);
    expect(sweepMissed(kit.ctx.db, daysLater(3))).toBe(0); // une seule fois
    const p = (await penalties(f.papa)).penalties as any[];
    expect(p).toHaveLength(1);
    expect(p[0]).toMatchObject({ step: 'reminder', rank: 1, others: 3, coinsTaken: 0, date: base });
    expect(await bal(f.linaId)).toEqual(before);
    const n = await notifs(f.lina);
    expect(n).toHaveLength(1);
    expect(n[0].payload.others).toBe(3);
    expect(await notifs(f.papa)).toHaveLength(0);
    // Les missions sont « manquées » : Lina ne peut plus dire qu'elle les a faites.
    // (la date est ramenée à aujourd'hui le temps de l'essai : une mission future est refusée pour une autre raison)
    const setDate = kit.ctx.db.prepare('UPDATE occurrence SET scheduled_date = ? WHERE id = ?');
    for (const o of occs) {
      setDate.run(today, o.id);
      expect((await kit.call('POST', `/api/occurrences/${o.id}/submit`, { cookie: f.lina })).status).toBe(409);
      setDate.run(base, o.id);
    }
  });

  it('une autre mission du même jour, oubliée plus tard, ne compte pas une deuxième fois', async () => {
    await mission([f.linaId]);
    expect(sweepMissed(kit.ctx.db, daysLater(3))).toBe(1);
    expect((await penalties(f.papa)).penalties).toHaveLength(1);
    expect(await notifs(f.lina)).toHaveLength(1);
  });

  it('4 autres jours avec oubli → avertissement, −2 pièces (3–5 ans), puis deux décisions, même rattrapés en une fois', async () => {
    const before = await bal(f.linaId);
    for (const d of [1, 2, 2, 3, 4]) await mission([f.linaId], { startDate: day(d) }); // deux missions le jour 2
    expect(sweepMissed(kit.ctx.db, daysLater(8))).toBe(5);
    const p = ((await penalties(f.papa)).penalties as any[]).reverse();
    expect(p.map((x) => x.step)).toEqual(['reminder', 'warning', 'coins', 'parent', 'parent']);
    expect(p.map((x) => x.date)).toEqual([0, 1, 2, 3, 4].map(day));
    expect(p[2]).toMatchObject({ coinsTaken: 2, coinsPlanned: 2, others: 1 });
    expect(await bal(f.linaId)).toEqual({ coins: before.coins - 2, xp: before.xp }); // jamais d'XP retiré
    expect((await penalties(f.papa)).pending).toHaveLength(2);
  });

  it("Lina est prévenue à chaque oubli ; les parents à partir du 2e", async () => {
    expect(await notifs(f.lina)).toHaveLength(5);
    expect(await notifs(f.papa)).toHaveLength(4);
  });

  it("Lina ne voit que ses oublis ; Adam n'en a aucun", async () => {
    expect((await penalties(f.lina)).penalties).toHaveLength(5);
    expect((await penalties(f.lina)).pending).toHaveLength(0);
    expect((await penalties(f.adam)).penalties).toHaveLength(0);
    expect((await kit.call('POST', `/api/penalties/1/decide`, { cookie: f.lina, body: { coins: 1 } })).status).toBe(403);
  });

  it('intervention parentale : le parent choisit le montant, jamais plus que le solde ; 0 = ne rien retirer', async () => {
    const pending = (await penalties(f.papa)).pending as any[];
    const coins = (await bal(f.linaId)).coins;
    expect((await kit.call('POST', `/api/penalties/${pending[0].id}/decide`, { cookie: f.papa, body: { coins: coins + 1 } })).json.error.code).toBe('balance.insufficient');
    const d = await kit.call('POST', `/api/penalties/${pending[0].id}/decide`, { cookie: f.papa, body: { coins: 3 } });
    expect(d.json.penalty).toMatchObject({ status: 'done', coinsTaken: 3 });
    expect((await bal(f.linaId)).coins).toBe(coins - 3);
    expect((await kit.call('POST', `/api/penalties/${pending[0].id}/decide`, { cookie: f.papa, body: { coins: 3 } })).json.error.code).toBe('penalty.already_decided');
    expect((await kit.call('POST', `/api/penalties/${pending[1].id}/decide`, { cookie: f.papa, body: { coins: 0 } })).json.penalty.coinsTaken).toBe(0);
    expect((await bal(f.linaId)).coins).toBe(coins - 3);
  });

  it('un parent excuse un oubli : toute la journée est excusée et les pièces retirées sont rendues une seule fois', async () => {
    const coinsStep = ((await penalties(f.papa)).penalties as any[]).find((x) => x.step === 'coins');
    const before = (await bal(f.linaId)).coins;
    expect((await kit.call('POST', `/api/occurrences/${coinsStep.occurrenceId}/excuse`, { cookie: f.papa, body: {} })).status).toBe(200);
    expect((await bal(f.linaId)).coins).toBe(before + 2);
    const sameDay = (await kit.call('GET', `/api/occurrences?from=${day(2)}&to=${day(2)}&childId=${f.linaId}`, { cookie: f.papa })).json.occurrences as any[];
    expect(sameDay.map((o) => o.status)).toEqual(['excused', 'excused']);
    expect((await kit.call('POST', `/api/occurrences/${sameDay[1].id}/excuse`, { cookie: f.papa, body: {} })).status).toBe(409);
    expect((await bal(f.linaId)).coins).toBe(before + 2);
    // Une mission de cette journée excusée, oubliée plus tard, ne recrée pas d'oubli.
    await mission([f.linaId], { startDate: day(2) });
    sweepMissed(kit.ctx.db, daysLater(8));
    expect((await penalties(f.papa)).penalties).toHaveLength(5);
    expect(((await penalties(f.papa)).penalties as any[]).find((x) => x.id === coinsStep.id).status).toBe('cancelled');
    expect((await kit.call('GET', '/api/admin/check', { cookie: f.papa })).json.ok).toBe(true);
  });
});

describe('Ce qui ne compte jamais', () => {
  it("missions faites, en attente, dispensées ; tâches en pause ; habitudes avec objectif par semaine ; missions d'avant la mise en service", async () => {
    const done = await mission([f.adamId]);
    await kit.call('POST', '/api/occurrences/validate', { cookie: f.papa, body: { ids: [done.id] } });
    const waiting = await mission([f.adamId], { startDate: today });
    expect((await kit.call('POST', `/api/occurrences/${waiting.id}/submit`, { cookie: f.adam })).status).toBe(200);
    const excused = await mission([f.adamId]);
    await kit.call('POST', `/api/occurrences/${excused.id}/excuse`, { cookie: f.papa, body: {} });
    const paused = await mission([f.adamId]);
    await kit.call('POST', `/api/tasks/${paused.taskId}/status`, { cookie: f.papa, body: { status: 'suspended', until: null } });
    await mission([f.adamId], { kind: 'habit', recurrence: { type: 'daily' }, weeklyTarget: 4 });
    // Mission d'il y a 5 jours (heure limite avant la mise en service) : son occurrence existe bien, mais ne compte pas.
    const old = await kit.call('POST', '/api/tasks', { cookie: f.papa, body: { startDate: addDays(today, -5), coins: 1, xp: 1, title: { fr: 'Ancienne' }, childIds: [f.adamId] } });
    const oldOcc = ((await kit.call('GET', `/api/occurrences?from=${addDays(today, -5)}&to=${today}`, { cookie: f.papa })).json.occurrences as any[]).find((o) => o.taskId === old.json.task.id);
    expect(oldOcc.status).toBe('planned');
    sweepMissed(kit.ctx.db, daysLater(3));
    expect(kit.ctx.db.prepare('SELECT * FROM penalty WHERE child_id = ?').all(f.adamId)).toHaveLength(0); // tous mois confondus
  });

  it("une habitude quotidienne sans objectif par semaine compte, et la pénalité ne rend jamais le solde négatif", async () => {
    // Adam n'a aucune pièce : 3 oublis → la 3e étape retire 0 pièce.
    const b = await bal(f.adamId);
    await kit.call('POST', `/api/children/${f.adamId}/adjustments`, { cookie: f.papa, body: { direction: 'debit', coins: b.coins, xp: 0, reason: 'Remise à zéro' } }).catch(() => null);
    await mission([f.adamId], { kind: 'habit', recurrence: { type: 'daily' }, coins: 1, xp: 1 });
    // Le premier jour, Adam a fait la moitié de ses tâches (mission validée) : pas d'oubli ce jour-là (règle du 17 déc. 2026).
    sweepMissed(kit.ctx.db, daysLater(6));
    const adam = ((await penalties(f.papa)).penalties as any[]).filter((p) => p.childId === f.adamId).reverse();
    expect(adam.map((p) => p.step)).toEqual(['reminder', 'warning', 'coins']);
    expect(adam[2]).toMatchObject({ coinsPlanned: 6, coinsTaken: 0 }); // 11 ans → 6 pièces prévues, solde à 0
    expect((await bal(f.adamId)).coins).toBe(0);
  });
});

describe("Règle de la moitié (décision de Papa, 17 déc. 2026)", () => {
  it("la moitié des tâches faites : les autres sont manquées mais pas d'oubli ; moins de la moitié : un oubli", async () => {
    const half = []; for (let i = 0; i < 4; i++) half.push(await mission([f.linaId], { startDate: day(10) }));
    const less = []; for (let i = 0; i < 3; i++) less.push(await mission([f.linaId], { startDate: day(11) }));
    await mission([f.linaId], { startDate: day(10), optional: true }); // une facultative ne compte pas
    expect((await kit.call('POST', '/api/occurrences/validate', { cookie: f.papa, body: { ids: [half[0].id, half[1].id, less[0].id] } })).status).toBe(200);
    expect(halfDone(kit.ctx.db, f.linaId, day(10))).toBe(true);
    expect(halfDone(kit.ctx.db, f.linaId, day(11))).toBe(false);
    sweepMissed(kit.ctx.db, daysLater(14));
    const status = (id: number) => (kit.ctx.db.prepare('SELECT status FROM occurrence WHERE id = ?').get(id) as { status: string }).status;
    expect([half[2], half[3], less[1], less[2]].map((o) => status(o.id))).toEqual(['missed', 'missed', 'missed', 'missed']);
    const dates = (kit.ctx.db.prepare('SELECT date FROM penalty WHERE child_id = ?').all(f.linaId) as { date: string }[]).map((r) => r.date);
    expect(dates).not.toContain(day(10));
    expect(dates).toContain(day(11));
  });
});

describe("« L'oubli compte » (décision de Papa, 17 déc. 2026)", () => {
  it("décoché : jamais d'oubli ni de pénalité, « Pas faite » après le délai, et hors de la règle de la moitié", async () => {
    const counted = await mission([f.linaId], { startDate: day(20) });
    const free = []; for (let i = 0; i < 3; i++) free.push(await mission([f.linaId], { startDate: day(20), countsMissed: false }));
    expect(free[0].countsMissed).toBe(false);
    expect(counted.countsMissed).toBe(true);
    expect((await kit.call('POST', '/api/occurrences/validate', { cookie: f.papa, body: { ids: [counted.id] } })).status).toBe(200);
    // Seule la tâche comptée entre dans la règle : 1 sur 1 faite.
    expect(halfDone(kit.ctx.db, f.linaId, day(20))).toBe(true);
    const before = (kit.ctx.db.prepare('SELECT COUNT(*) AS n FROM penalty WHERE child_id = ?').get(f.linaId) as { n: number }).n;
    sweepMissed(kit.ctx.db, daysLater(23));
    expect((kit.ctx.db.prepare('SELECT COUNT(*) AS n FROM penalty WHERE child_id = ?').get(f.linaId) as { n: number }).n).toBe(before);
    const occ = ((await kit.call('GET', `/api/occurrences?from=${day(20)}&to=${day(20)}`, { cookie: f.lina })).json.occurrences as any[])
      .filter((o) => free.some((x) => x.id === o.id));
    expect(occ.map((o) => [o.status, o.notDone])).toEqual([['excused', true], ['excused', true], ['excused', true]]);
    // Le réglage se change ensuite sur la tâche.
    const r = await kit.call('PATCH', `/api/tasks/${free[0].taskId}`, { cookie: f.papa, body: { countsMissed: true } });
    expect(r.status).toBe(200);
    expect(r.json.task.countsMissed).toBe(true);
  });
});

describe('Migration 0012 : recompte des oublis déjà enregistrés', () => {
  it('un seul oubli par jour, rangs refaits, pièces rendues, historique conservé', () => {
    const src = loadConfig({}).migrationsDir;
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'famiverse-mig-'));
    const copy = (keep: (n: string) => boolean) => fs.readdirSync(src).filter(keep).forEach((n) => fs.copyFileSync(path.join(src, n), path.join(dir, n)));
    copy((n) => n < '0012');
    const db = openDatabase(':memory:');
    migrate(db, dir);
    const id = (sql: string, ...a: unknown[]) => Number(db.prepare(sql).run(...a).lastInsertRowid);
    const fam = id("INSERT INTO family(name) VALUES ('T')");
    const kid = id("INSERT INTO user(family_id, role, first_name, birth_date, pin_hash) VALUES (?, 'child', 'Z', '2015-01-01', 'x')", fam);
    id("INSERT INTO ledger_entry(child_id, currency, direction, amount, source_type, reason, actor_id) VALUES (?, 'coins', 'credit', 50, 'adjustment', 'Départ', ?)", kid, kid);
    // [jour, pièces retirées, statut] : 4 oublis le 5 (dont un payé), 1 excusé + 1 payé le 6, 1 excusé seul le 7, 1 en attente le 8.
    const rows: [string, number, string][] = [['05', 0, 'done'], ['05', 0, 'done'], ['05', 10, 'done'], ['05', 0, 'pending_parent'],
      ['06', 0, 'cancelled'], ['06', 3, 'done'], ['07', 0, 'cancelled'], ['08', 0, 'pending_parent']];
    rows.forEach(([d, coins, status], i) => {
      const date = `2026-12-${d}`;
      const task = id("INSERT INTO task(family_id, kind, title, start_date, created_by) VALUES (?, 'mission', '{\"fr\":\"M\"}', ?, ?)", fam, date, kid);
      const occ = id("INSERT INTO occurrence(task_id, child_id, scheduled_date, status, title_snapshot, coins_planned, xp_planned) VALUES (?, ?, ?, 'missed', '{\"fr\":\"M\"}', 1, 1)", task, kid, date);
      const entry = coins ? id("INSERT INTO ledger_entry(child_id, currency, direction, amount, source_type, source_id, reason) VALUES (?, 'coins', 'debit', ?, 'occurrence', ?, 'penalty')", kid, coins, occ) : null;
      id("INSERT INTO penalty(occurrence_id, child_id, month, rank, step, coins_planned, coins_taken, ledger_entry_id, status) VALUES (?, ?, '2026-12', ?, ?, ?, ?, ?, ?)",
        occ, kid, i + 1, stepFor(i + 1), coins, coins, entry, status);
    });
    const coins = () => (db.prepare('SELECT coins_balance AS coins FROM child_balance WHERE child_id = ?').get(kid) as { coins: number }).coins;
    expect(coins()).toBe(37);
    copy((n) => n >= '0012' && n < '0013');
    expect(migrate(db, dir).applied).toEqual(['0012_penalty_one_per_day.sql']);
    expect(coins()).toBe(50);
    const after = db.prepare('SELECT date, rank, step, coins_taken AS c, status FROM penalty ORDER BY date').all() as any[];
    expect(after.filter((x) => x.status !== 'cancelled')).toEqual([
      { date: '2026-12-05', rank: 1, step: 'reminder', c: 0, status: 'done' },
      { date: '2026-12-06', rank: 2, step: 'warning', c: 0, status: 'done' },
      { date: '2026-12-08', rank: 3, step: 'coins', c: 0, status: 'done' },
    ]);
    expect(after.filter((x) => x.status === 'cancelled').map((x) => x.date)).toEqual(['2026-12-07']);
    expect((db.prepare("SELECT COUNT(*) AS n FROM ledger_entry WHERE reason = 'penalty'").get() as any).n).toBe(2);
    expect((db.prepare("SELECT SUM(amount) AS n FROM ledger_entry WHERE reason = 'penalty_recount'").get() as any).n).toBe(13);
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
});
