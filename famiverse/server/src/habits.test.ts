import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadConfig } from './config.js';
import { migrate, openDatabase } from './db.js';
import { addDays, isoWeekday } from './lib/dates.js';
import { createKit, seedFamily, type Kit } from './test/kit.js';

let kit: Kit;
let f: Awaited<ReturnType<typeof seedFamily>>;
let today = '';

type Occ = { id: number; taskId: number; childId: number; date: string; status: string; kind: string; dayMoment: string | null; weeklyTarget: number | null };
const occs = async (cookie: string, q = '') => (await kit.call('GET', `/api/occurrences${q}`, { cookie })).json.occurrences as Occ[];
const ofTask = async (taskId: number, from: string, to = from, childId?: number) =>
  (await occs(f.papa, `?from=${from}&to=${to}${childId ? `&childId=${childId}` : ''}`)).filter((o) => o.taskId === taskId && o.status !== 'cancelled');
const habit = async (body: Record<string, unknown> = {}) => (await kit.call('POST', '/api/tasks', {
  cookie: f.papa,
  body: { kind: 'habit', title: { fr: 'Se brosser les dents' }, coins: 2, xp: 5, recurrence: { type: 'daily' }, startDate: today, childIds: [f.linaId, f.adamId], ...body },
})).json.task.id as number;
const exc = (taskId: number, body: Record<string, unknown>, cookie = f.papa) => kit.call('POST', `/api/tasks/${taskId}/exceptions`, { cookie, body });

beforeAll(async () => {
  kit = await createKit();
  f = await seedFamily(kit);
  today = (await kit.call('GET', '/api/occurrences', { cookie: f.papa })).json.today;
});
afterAll(async () => kit.close());

describe('Habitudes', () => {
  it('une habitude doit être récurrente', async () => {
    const r = await kit.call('POST', '/api/tasks', { cookie: f.papa, body: { kind: 'habit', title: { fr: 'x' }, coins: 0, xp: 0, startDate: today, childIds: [f.linaId] } });
    expect(r.json.error.code).toBe('habit.must_recur');
  });

  it('habitude quotidienne du soir avec objectif hebdomadaire', async () => {
    const id = await habit({ dayMoment: 'evening', weeklyTarget: 5 });
    const list = await ofTask(id, today, addDays(today, 6));
    expect(list).toHaveLength(14);
    expect(list[0]).toMatchObject({ kind: 'habit', dayMoment: 'evening', weeklyTarget: 5 });
  });

  it('les 4 moments de Papa : matin, après l’école, soir, avant de se coucher ; midi et après-midi refusés', async () => {
    const id = await habit({ dayMoment: 'bedtime' });
    expect((await ofTask(id, today))[0].dayMoment).toBe('bedtime');
    for (const m of ['after_school', 'morning', null]) {
      expect((await kit.call('PATCH', `/api/tasks/${id}`, { cookie: f.papa, body: { dayMoment: m } })).status).toBe(200);
      expect((await kit.call('GET', `/api/tasks/${id}`, { cookie: f.papa })).json.task.dayMoment).toBe(m);
    }
    for (const m of ['noon', 'afternoon']) expect((await kit.call('POST', '/api/tasks', { cookie: f.papa,
      body: { kind: 'habit', title: { fr: 'x' }, coins: 0, xp: 0, recurrence: { type: 'daily' }, startDate: today, childIds: [f.linaId], dayMoment: m } })).status).toBe(400);
  });

  it("l'enfant signale son habitude et le parent la valide (gains crédités)", async () => {
    const id = await habit({ title: { fr: 'Lire 15 minutes' }, coins: 3, xp: 4, childIds: [f.adamId] });
    const o = (await ofTask(id, today))[0];
    expect((await kit.call('POST', `/api/occurrences/${o.id}/submit`, { cookie: f.adam })).status).toBe(200);
    const r = await kit.call('POST', '/api/occurrences/validate', { cookie: f.papa, body: { ids: [o.id] } });
    expect(r.json.byChild[0]).toMatchObject({ coins: 3, xp: 4 });
  });
});

describe('Exceptions : jour sauté, repos, report', () => {
  let id = 0;
  beforeAll(async () => { id = await habit({ title: { fr: 'Ranger son bureau' } }); });

  it('sauter demain pour un seul enfant', async () => {
    const tomorrow = addDays(today, 1);
    expect((await exc(id, { date: tomorrow, kind: 'skip', childId: f.linaId, reason: 'Sortie scolaire' })).status).toBe(201);
    expect(await ofTask(id, tomorrow, tomorrow, f.linaId)).toHaveLength(0);
    expect(await ofTask(id, tomorrow, tomorrow, f.adamId)).toHaveLength(1);
  });

  it('jour de repos pour tous les enfants', async () => {
    const d = addDays(today, 2);
    await exc(id, { date: d, kind: 'rest' });
    expect(await ofTask(id, d)).toHaveLength(0);
  });

  it('refuse une exception dans le passé ou en double', async () => {
    expect((await exc(id, { date: addDays(today, -1), kind: 'skip' })).json.error.code).toBe('exception.past');
    expect((await exc(id, { date: addDays(today, 2), kind: 'skip' })).status).toBe(409);
  });

  it('une exception pour aujourd’hui annule la tâche du jour', async () => {
    await exc(id, { date: today, kind: 'rest', childId: f.adamId });
    expect(await ofTask(id, today, today, f.adamId)).toHaveLength(0);
    expect(await ofTask(id, today, today, f.linaId)).toHaveLength(1);
  });

  it("retirer une exception future fait réapparaître la tâche", async () => {
    const list = (await kit.call('GET', `/api/tasks/${id}/exceptions`, { cookie: f.papa })).json.exceptions as { id: number; date: string }[];
    const rest = list.find((e) => e.date === addDays(today, 2))!;
    expect((await kit.call('DELETE', `/api/tasks/${id}/exceptions/${rest.id}`, { cookie: f.papa })).status).toBe(200);
    expect(await ofTask(id, addDays(today, 2))).toHaveLength(2);
  });

  it('un enfant ne peut pas créer d’exception', async () => {
    expect((await exc(id, { date: addDays(today, 3), kind: 'skip' }, f.lina)).status).toBe(403);
  });

  it("impossible de déplacer une tâche déjà signalée", async () => {
    const id2 = await habit({ title: { fr: 'Plier son pyjama' }, childIds: [f.linaId] });
    const o = (await ofTask(id2, today))[0];
    await kit.call('POST', `/api/occurrences/${o.id}/submit`, { cookie: f.lina });
    expect((await exc(id2, { date: today, kind: 'skip' })).json.error.code).toBe('exception.already_started');
  });
});

describe('Report', () => {
  it("reporte une séance hebdomadaire au lendemain", async () => {
    const wd = isoWeekday(addDays(today, 7));
    const id = await habit({ title: { fr: 'Piano' }, recurrence: { type: 'weekly', days: [wd] }, childIds: [f.adamId] });
    const from = addDays(today, 7), to = addDays(today, 8);
    expect((await ofTask(id, from, to)).map((o) => o.date)).toEqual([from]);
    expect((await exc(id, { date: from, kind: 'postpone', postponedTo: to })).status).toBe(201);
    expect((await ofTask(id, from, to)).map((o) => o.date)).toEqual([to]);
  });

  it("refuse un report vers un jour où la tâche est déjà prévue", async () => {
    const id = await habit({ title: { fr: 'Prière' }, childIds: [f.adamId] });
    const r = await exc(id, { date: addDays(today, 1), kind: 'postpone', postponedTo: addDays(today, 2) });
    expect(r.json.error.code).toBe('exception.target_already_planned');
  });

  it('refuse un report sans date ou vers une date antérieure', async () => {
    const id = await habit({ title: { fr: 'Natation' }, recurrence: { type: 'weekly', days: [isoWeekday(addDays(today, 3))] }, childIds: [f.adamId] });
    expect((await exc(id, { date: addDays(today, 3), kind: 'postpone' })).json.error.code).toBe('exception.postpone_date_required');
    expect((await exc(id, { date: addDays(today, 3), kind: 'postpone', postponedTo: addDays(today, 2) })).json.error.code).toBe('exception.postpone_must_be_later');
  });
});

describe('Pause (suspension)', () => {
  it("met en pause jusqu'à une date puis reprend automatiquement", async () => {
    const id = await habit({ title: { fr: 'Arroser les plantes' }, childIds: [f.linaId] });
    const until = addDays(today, 3);
    await kit.call('POST', `/api/tasks/${id}/status`, { cookie: f.papa, body: { status: 'suspended', until } });
    expect(await ofTask(id, today, until)).toHaveLength(0);
    expect(await ofTask(id, addDays(today, 4))).toHaveLength(1);
  });

  it('la reprise manuelle remet la tâche dès aujourd’hui pour les jours futurs', async () => {
    const id = await habit({ title: { fr: 'Nourrir le chat' }, childIds: [f.linaId] });
    await kit.call('POST', `/api/tasks/${id}/status`, { cookie: f.papa, body: { status: 'suspended' } });
    expect(await ofTask(id, addDays(today, 1), addDays(today, 5))).toHaveLength(0);
    await kit.call('POST', `/api/tasks/${id}/status`, { cookie: f.papa, body: { status: 'active' } });
    expect(await ofTask(id, addDays(today, 1), addDays(today, 5))).toHaveLength(5);
    expect(await ofTask(id, today)).toHaveLength(1); // celle d'aujourd'hui revient aussi
  });
});

describe('Planning', () => {
  it('vue mensuelle : 6 semaines affichables, tâches générées jusqu’à 2 mois', async () => {
    const id = await habit({ title: { fr: 'Faire son lit' }, childIds: [f.linaId] });
    const r = await kit.call('GET', `/api/occurrences?from=${today}&to=${addDays(today, 41)}`, { cookie: f.papa });
    expect(r.status).toBe(200);
    expect(r.json.occurrences.filter((o: Occ) => o.taskId === id)).toHaveLength(42);
  });

  it('refuse une période trop longue', async () => {
    expect((await kit.call('GET', `/api/occurrences?from=${today}&to=${addDays(today, 63)}`, { cookie: f.papa })).status).toBe(400);
  });

  it("le planning d'un enfant ne contient que ses propres tâches", async () => {
    const week = await occs(f.lina, `?from=${today}&to=${addDays(today, 6)}`);
    expect(week.length).toBeGreaterThan(0);
    expect(week.every((o) => o.childId === f.linaId)).toBe(true);
  });
});

describe('Validation automatique (au choix, habitude par habitude)', () => {
  const bal = async (cookie: string) => (await kit.call('GET', '/api/auth/me', { cookie })).json.user.balance as { coins: number; xp: number };

  it('réservée aux habitudes', async () => {
    const r = await kit.call('POST', '/api/tasks', { cookie: f.papa, body: { title: { fr: 'Mission' }, coins: 1, xp: 1, startDate: today, childIds: [f.linaId], autoValidate: true } });
    expect(r.json.error.code).toBe('task.auto_validate_habit_only');
  });

  it('activée : l’habitude est créditée dès que l’enfant la signale, sans parent ; un parent n’a rien à valider', async () => {
    const id = await habit({ title: { fr: 'Ranger son cartable' }, coins: 4, xp: 6, childIds: [f.linaId], autoValidate: true });
    expect((await kit.call('GET', `/api/tasks/${id}`, { cookie: f.papa })).json.task.autoValidate).toBe(true);
    const before = await bal(f.lina);
    const o = (await ofTask(id, today))[0];
    const r = await kit.call('POST', `/api/occurrences/${o.id}/submit`, { cookie: f.lina });
    expect(r.json.occurrence.status).toBe('validated');
    expect(await bal(f.lina)).toEqual({ coins: before.coins + 4, xp: before.xp + 6 });
    expect((await kit.call('GET', '/api/occurrences/pending', { cookie: f.papa })).json.occurrences.some((x: { id: number }) => x.id === o.id)).toBe(false);
    const h = (await kit.call('GET', `/api/occurrences/${o.id}/history`, { cookie: f.lina })).json.events;
    expect(h.map((e: { to_status: string }) => e.to_status)).toEqual(['submitted', 'validated']);
    expect((await kit.call('GET', '/api/admin/check', { cookie: f.papa })).json.ok).toBe(true);
    // Pas deux fois
    expect((await kit.call('POST', `/api/occurrences/${o.id}/submit`, { cookie: f.lina })).status).toBe(409);
  });

  it('désactivée ensuite par le parent : retour à la validation par un parent', async () => {
    const id = await habit({ title: { fr: 'Arroser les plantes' }, coins: 1, xp: 1, childIds: [f.adamId], autoValidate: true });
    expect((await kit.call('PATCH', `/api/tasks/${id}`, { cookie: f.papa, body: { autoValidate: false } })).json.task.autoValidate).toBe(false);
    const o = (await ofTask(id, today))[0];
    expect((await kit.call('POST', `/api/occurrences/${o.id}/submit`, { cookie: f.adam })).json.occurrence.status).toBe('submitted');
  });

  it('un enfant ne peut pas activer la validation automatique', async () => {
    const id = await habit({ title: { fr: 'Faire son lit' }, childIds: [f.adamId] });
    expect((await kit.call('PATCH', `/api/tasks/${id}`, { cookie: f.adam, body: { autoValidate: true } })).status).toBe(403);
  });
});

describe('Migration 0028 : les 4 moments', () => {
  it('midi et après-midi deviennent « après l’école », matin et soir restent, l’ancienne colonne est vidée', () => {
    const src = loadConfig({}).migrationsDir;
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'famiverse-mig-'));
    const copy = (keep: (n: string) => boolean) => fs.readdirSync(src).filter(keep).forEach((n) => fs.copyFileSync(path.join(src, n), path.join(dir, n)));
    copy((n) => n < '0028');
    const db = openDatabase(':memory:');
    migrate(db, dir);
    const id = (sql: string, ...a: unknown[]) => Number(db.prepare(sql).run(...a).lastInsertRowid);
    const fam = id("INSERT INTO family(name) VALUES ('T')");
    const kid = id("INSERT INTO user(family_id, role, first_name, birth_date, pin_hash) VALUES (?, 'child', 'Z', '2015-01-01', 'x')", fam);
    const old = ['morning', 'noon', 'afternoon', 'evening', null];
    old.forEach((m) => id("INSERT INTO task(family_id, kind, title, start_date, day_moment, created_by) VALUES (?, 'mission', '{\"fr\":\"M\"}', '2026-12-01', ?, ?)", fam, m, kid));
    copy((n) => n >= '0028' && n < '0029');
    expect(migrate(db, dir).applied).toEqual(['0028_moments.sql']);
    expect(db.prepare('SELECT day_moment AS d, moment AS m FROM task ORDER BY id').all()).toEqual([
      { d: null, m: 'morning' }, { d: null, m: 'after_school' }, { d: null, m: 'after_school' }, { d: null, m: 'evening' }, { d: null, m: null }]);
    expect(() => db.prepare("UPDATE task SET moment = 'noon'").run()).toThrow(/CHECK/);
    db.close();
  });
});
