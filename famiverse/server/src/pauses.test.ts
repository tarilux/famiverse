import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { addDays } from './lib/dates.js';
import { isPaused } from './lib/occurrences.js';
import { sweepMissed } from './lib/penalties.js';
import { createKit, seedFamily, type Kit } from './test/kit.js';

let kit: Kit;
let f: Awaited<ReturnType<typeof seedFamily>>;
let today = '';

/* eslint-disable @typescript-eslint/no-explicit-any */
const call = (m: string, url: string, body?: unknown, cookie = f.papa) => kit.call(m, url, { cookie, ...(body !== undefined ? { body } : {}) });
const day = (n: number) => addDays(today, n);
const occs = async (childId: number, from: string, to = from) =>
  (await call('GET', `/api/occurrences?from=${from}&to=${to}&childId=${childId}`)).json.occurrences as any[];
const open = async (childId: number, from: string, to = from) => (await occs(childId, from, to)).filter((o) => ['planned', 'rejected'].includes(o.status));
const task = async (body: Record<string, unknown>) => {
  const r = await call('POST', '/api/tasks', { startDate: today, coins: 5, xp: 5, title: { fr: 'Tâche' }, ...body });
  expect(r.status).toBe(201);
  return r.json.task.id as number;
};
const pause = (childIds: number[], from: string, to: string, cookie = f.papa) => call('POST', '/api/pauses', { childIds, from, to, reason: 'Vacances' }, cookie);
const coins = async (id: number) => (await call('GET', `/api/children/${id}`)).json.child.balance.coins as number;

beforeAll(async () => {
  kit = await createKit();
  f = await seedFamily(kit);
  today = (await call('GET', '/api/occurrences')).json.today;
  await task({ kind: 'habit', recurrence: { type: 'daily' }, childIds: [f.linaId, f.adamId] });
}, 60_000);
afterAll(async () => kit.close());

describe('Périodes de pause', () => {
  let id = 0;
  it('seul un parent crée une pause ; dates et enfants vérifiés', async () => {
    expect((await pause([f.linaId], today, day(2), f.lina)).status).toBe(403);
    expect((await pause([f.linaId], day(2), today)).json.error.code).toBe('pause.end_before_start');
    expect((await pause([f.linaId], day(-40), today)).json.error.code).toBe('pause.too_old');
    expect((await pause([f.linaId], today, day(400))).json.error.code).toBe('pause.too_long');
    expect((await pause([99999], today, today)).json.error.code).toBe('pause.invalid_child');
  });

  it('plus rien à faire du premier au dernier jour compris, pour cet enfant seulement ; reprise le lendemain', async () => {
    expect(await open(f.linaId, today, day(5))).toHaveLength(6);
    const r = await pause([f.linaId], today, day(3));
    expect(r.status).toBe(201);
    id = r.json.pause.id;
    expect((await open(f.linaId, today, day(5))).map((o) => o.date)).toEqual([day(4), day(5)]);
    expect(await open(f.adamId, today, day(5))).toHaveLength(6);
  });

  it('une tâche créée, modifiée ou reprise pendant la pause ne fait rien réapparaître', async () => {
    const t = await task({ recurrence: { type: 'daily' }, childIds: [f.linaId] });
    await call('PATCH', `/api/tasks/${t}`, { coins: 7 });
    await call('POST', `/api/tasks/${t}/status`, { status: 'suspended', until: null });
    await call('POST', `/api/tasks/${t}/status`, { status: 'active', until: null });
    expect(await open(f.linaId, today, day(3))).toHaveLength(0);
    await call('POST', `/api/tasks/${t}/status`, { status: 'archived', until: null });
  });

  it("l'enfant voit sa pause, son frère ne la voit pas ; on ne peut pas lui confier de mission", async () => {
    expect((await call('GET', '/api/pauses', undefined, f.lina)).json.pauses).toMatchObject([{ from: today, to: day(3), reason: 'Vacances' }]);
    expect((await call('GET', '/api/pauses', undefined, f.adam)).json.pauses).toHaveLength(0);
    const t = await task({ childIds: [f.adamId] });
    const o = (await occs(f.adamId, today)).find((x) => x.taskId === t);
    expect((await call('POST', `/api/occurrences/${o.id}/delegate`, { toChildId: f.linaId }, f.adam)).json.error.code).toBe('delegation.recipient_paused');
  });

  it('arrêter la pause : les missions reviennent dès aujourd’hui, une seule fois chacune', async () => {
    expect((await call('POST', `/api/pauses/${id}/end`, undefined, f.lina)).status).toBe(403);
    expect((await call('POST', `/api/pauses/${id}/end`)).status).toBe(200);
    expect((await open(f.linaId, today, day(3))).map((o) => o.date)).toEqual([0, 1, 2, 3].map(day));
    expect((await call('POST', `/api/pauses/${id}/end`)).status).toBe(404);
  });

  it('deux pauses qui se chevauchent : arrêter l’une laisse l’autre', async () => {
    const a = (await pause([f.linaId], today, day(2))).json.pause.id;
    const b = (await pause([f.linaId], day(1), day(3))).json.pause.id;
    await call('POST', `/api/pauses/${a}/end`);
    expect((await open(f.linaId, today, day(3))).map((o) => o.date)).toEqual([today]);
    await call('POST', `/api/pauses/${b}/end`);
    expect(await open(f.linaId, today, day(3))).toHaveLength(4);
  });

  it('ce qui est déjà signalé est gardé', async () => {
    const o = (await open(f.linaId, today))[0];
    await call('POST', `/api/occurrences/${o.id}/submit`, undefined, f.lina);
    const p = (await pause([f.linaId], today, today)).json.pause.id;
    expect((await occs(f.linaId, today)).find((x) => x.id === o.id).status).toBe('submitted');
    await call('POST', `/api/pauses/${p}/end`);
  });

  it('aucun oubli pendant la pause, même si une mission y est restée ouverte', async () => {
    const db = kit.ctx.db;
    const t = await task({ childIds: [f.linaId] });
    const o = (await occs(f.linaId, today)).find((x) => x.taskId === t);
    const p = (await pause([f.linaId], today, day(3))).json.pause.id;
    db.prepare("UPDATE occurrence SET status = 'planned' WHERE id = ?").run(o.id); // cas forcé
    sweepMissed(db, new Date(Date.parse(`${day(4)}T12:00:00Z`)));
    expect(db.prepare('SELECT * FROM penalty WHERE child_id = ?').all(f.linaId)).toHaveLength(0);
    expect(db.prepare('SELECT * FROM penalty WHERE child_id = ?').all(f.adamId).length).toBeGreaterThan(0);
    await call('POST', `/api/pauses/${p}/end`);
  });

  it('pause sur des jours passés : oublis excusés, pièces rendues ; après l’arrêt, les jours passés restent en pause', async () => {
    const db = kit.ctx.db;
    await call('POST', `/api/children/${f.linaId}/adjustments`, { direction: 'credit', coins: 20, xp: 0, reason: 'Départ' });
    const before = await coins(f.linaId);
    db.prepare("UPDATE penalty_config SET active_since = '2020-01-01T00:00:00Z'").run();
    for (const n of [-10, -9, -8, -8]) await task({ startDate: day(n), childIds: [f.linaId] });
    sweepMissed(db, new Date(Date.parse(`${day(-5)}T12:00:00Z`)));
    const rows = db.prepare('SELECT id, date, coins_taken AS c, occurrence_id AS o FROM penalty WHERE child_id = ? ORDER BY date').all(f.linaId) as { id: number; date: string; c: number; o: number }[];
    expect(rows.map((r) => r.date)).toEqual([-10, -9, -8].map(day));
    // Si un changement de mois tombe entre ces jours, la 3e étape n'est pas atteinte : on retire alors les pièces à la main.
    if (!rows.some((r) => r.c > 0)) {
      const e = db.prepare("INSERT INTO ledger_entry(child_id, currency, direction, amount, source_type, source_id, reason) VALUES (?, 'coins', 'debit', 2, 'occurrence', ?, 'penalty')").run(f.linaId, rows[2].o);
      db.prepare('UPDATE penalty SET coins_taken = 2, ledger_entry_id = ? WHERE id = ?').run(e.lastInsertRowid, rows[2].id);
    }
    expect(await coins(f.linaId)).toBe(before - 2);
    const r = await pause([f.linaId], day(-10), today);
    expect(r.status).toBe(201);
    expect(await coins(f.linaId)).toBe(before);
    expect((await occs(f.linaId, day(-10), day(-8))).map((o) => o.status)).toEqual(['excused', 'excused', 'excused', 'excused']);
    await call('POST', `/api/pauses/${r.json.pause.id}/end`);
    expect((await call('GET', '/api/pauses')).json.pauses.find((x: any) => x.id === r.json.pause.id).to).toBe(day(-1));
    expect(await open(f.linaId, day(-10), day(-1))).toHaveLength(0);
    expect((await call('GET', '/api/admin/check')).json.ok).toBe(true);
  });
});

describe('Pause partielle (examens)', () => {
  it('les missions gardées continuent, les autres sont en pause ; tout revient à l’arrêt', async () => {
    const keep = await task({ kind: 'habit', recurrence: { type: 'daily' }, childIds: [f.adamId], title: { fr: 'Se brosser les dents' } });
    const drop = await task({ recurrence: { type: 'daily' }, childIds: [f.adamId], title: { fr: 'Vider le lave-vaisselle' } });
    const body = { childIds: [f.adamId], from: day(1), to: day(3), reason: 'Examens' };
    expect((await call('POST', '/api/pauses', { ...body, keepTaskIds: [99999] })).json.error.code).toBe('pause.invalid_task');
    const r = await call('POST', '/api/pauses', { ...body, keepTaskIds: [keep] });
    expect(r.status).toBe(201);
    expect(r.json.pause).toMatchObject({ partial: true, keep: [{ id: keep, title: { fr: 'Se brosser les dents' } }] });
    const tasksOn = async (d: string) => (await open(f.adamId, d)).map((o) => o.taskId as number);
    for (const d of [day(1), day(2), day(3)]) {
      expect(await tasksOn(d)).toContain(keep);
      expect(await tasksOn(d)).not.toContain(drop);
    }
    expect(await tasksOn(day(4))).toEqual(expect.arrayContaining([keep, drop]));
    // Modifier la tâche en pause ne la fait pas revenir.
    await call('PATCH', `/api/tasks/${drop}`, { coins: 8 });
    expect(await tasksOn(day(2))).not.toContain(drop);
    expect(isPaused(kit.ctx.db, f.adamId, day(2), drop)).toBe(true);
    expect(isPaused(kit.ctx.db, f.adamId, day(2), keep)).toBe(false);
    expect(isPaused(kit.ctx.db, f.linaId, day(2), drop)).toBe(false);
    // L'enfant voit une pause « allégée », sans la liste ; l'agenda la marque aussi.
    expect((await call('GET', '/api/pauses', undefined, f.adam)).json.pauses.find((x: any) => x.id === r.json.pause.id)).toMatchObject({ partial: true, keep: [] });
    expect((await call('GET', '/api/pauses')).json.pauses.find((x: any) => x.id === r.json.pause.id).partial).toBe(true);
    await call('POST', `/api/pauses/${r.json.pause.id}/end`);
    for (const d of [day(1), day(2), day(3)]) expect(await tasksOn(d)).toEqual(expect.arrayContaining([keep, drop]));
    expect(kit.ctx.db.prepare('SELECT COUNT(*) n FROM pause_keep').get()).toEqual({ n: 0 });
    for (const t of [keep, drop]) await call('POST', `/api/tasks/${t}/status`, { status: 'archived', until: null });
  });
});

describe('Validation oubliée par le parent', () => {
  it('une mission signalée reste à valider les jours suivants, sans oubli, et se valide encore', async () => {
    const db = kit.ctx.db;
    const t = await task({ childIds: [f.adamId], title: { fr: 'Signalée il y a 10 jours' } });
    const o = (await occs(f.adamId, today)).find((x) => x.taskId === t);
    expect((await call('POST', `/api/occurrences/${o.id}/submit`, undefined, f.adam)).status).toBe(200);
    db.prepare('UPDATE occurrence SET scheduled_date = ?, submitted_at = ? WHERE id = ?').run(day(-10), `${day(-10)}T18:00:00Z`, o.id);
    sweepMissed(db);
    expect((await call('GET', '/api/occurrences/pending')).json.occurrences.find((x: any) => x.id === o.id)).toMatchObject({ status: 'submitted', date: day(-10) });
    expect((await call('POST', '/api/occurrences/validate', { ids: [o.id] })).json.validated).toBe(1);
  });
});

describe('Actions groupées', () => {
  const some = async (n: number) => {
    const ids: number[] = [];
    for (let i = 0; i < n; i++) {
      const t = await task({ childIds: [f.adamId] });
      ids.push((await occs(f.adamId, today)).find((o) => o.taskId === t).id);
    }
    return ids;
  };
  const status = async (ids: number[]) => (await occs(f.adamId, today)).filter((o) => ids.includes(o.id)).map((o) => o.status).sort();

  it('refuser plusieurs missions : toutes « à refaire », notifications regroupées ; déjà refusées laissées telles quelles', async () => {
    const ids = await some(3);
    expect((await call('POST', '/api/occurrences/reject', { ids }, f.adam)).status).toBe(403);
    expect((await call('POST', '/api/occurrences/reject', { ids: ids.slice(0, 2), note: 'À refaire' })).json.rejected).toBe(2);
    expect((await call('POST', '/api/occurrences/reject', { ids })).json.rejected).toBe(1);
    expect(await status(ids)).toEqual(['rejected', 'rejected', 'rejected']);
    const n = ((await call('GET', '/api/notifications', undefined, f.adam)).json.notifications as any[]).filter((x) => x.type === 'mission_rejected' && x.payload.note);
    expect(n).toHaveLength(2);
    expect(n[0].groupKey).toBeTruthy();
    expect(n[0].groupKey).toBe(n[1].groupKey);
  });

  it('excuser plusieurs missions : tout ou rien', async () => {
    const ids = await some(3);
    expect((await call('POST', '/api/occurrences/excuse', { ids }, f.adam)).status).toBe(403);
    await call('POST', '/api/occurrences/validate', { ids: [ids[2]] });
    expect((await call('POST', '/api/occurrences/excuse', { ids })).status).toBe(409);
    expect(await status(ids)).toEqual(['planned', 'planned', 'validated']);
    expect((await call('POST', '/api/occurrences/excuse', { ids: ids.slice(0, 2) })).json.excused).toBe(2);
    expect(await status(ids)).toEqual(['excused', 'excused', 'validated']);
  });
});
