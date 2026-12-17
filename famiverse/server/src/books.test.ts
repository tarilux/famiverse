import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sweepMissed } from './lib/penalties.js';
import { createKit, seedFamily, type Kit } from './test/kit.js';

/* eslint-disable @typescript-eslint/no-explicit-any */
let kit: Kit;
let f: Awaited<ReturnType<typeof seedFamily>>;
let bookId = 0;
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64, 1)]);
function multipart(content: Buffer) {
  const boundary = '----famiverse' + Date.now();
  const body = Buffer.concat([
    Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="c.png"\r\nContent-Type: application/octet-stream\r\n\r\n`),
    content, Buffer.from(`\r\n--${boundary}--\r\n`),
  ]);
  return { body, headers: { 'content-type': `multipart/form-data; boundary=${boundary}` } };
}
const coins = async (id: number) => (await kit.call('GET', `/api/children/${id}`, { cookie: f.papa })).json.child.balance.coins as number;
async function readNext(cookie: string) {
  const n = await kit.call('POST', `/api/books/${bookId}/next`, { cookie });
  expect(n.status).toBe(200);
  const s = await kit.call('POST', `/api/occurrences/${n.json.occurrenceId}/submit`, { cookie });
  expect(s.status).toBe(200);
  return { occ: n.json.occurrenceId as number, chapter: n.json.chapter as number };
}

beforeAll(async () => { kit = await createKit(); f = await seedFamily(kit); });
afterAll(async () => kit.close());

describe('Espace Lecture (décisions de Papa, 17 déc. 2026)', () => {
  it('seuls les parents ajoutent un livre ; 2 pièces + 10 XP proposés par chapitre', async () => {
    expect((await kit.call('POST', '/api/books', { cookie: f.lina, body: { title: 'X', chapters: 3, childIds: [f.linaId] } })).status).toBe(403);
    const r = await kit.call('POST', '/api/books', { cookie: f.papa, body: { title: 'Le Petit Prince', chapters: 3, childIds: [f.linaId] } });
    expect(r.status).toBe(201);
    expect(r.json.book).toMatchObject({ title: 'Le Petit Prince', chapters: 3, coins: 2, xp: 10, coverUrl: null });
    bookId = r.json.book.id;
    // Adam ne voit pas le livre de Lina.
    expect((await kit.call('GET', '/api/books', { cookie: f.adam })).json.books).toHaveLength(0);
    expect((await kit.call('GET', `/api/books/${bookId}`, { cookie: f.adam })).status).toBe(404);
  });

  it('chapitres dans l\'ordre, validés par un parent, pièces et XP crédités, récapitulatif', async () => {
    const before = await coins(f.linaId);
    const c1 = await readNext(f.lina);
    expect(c1.chapter).toBe(1);
    const c2 = await readNext(f.lina); // deux chapitres le même jour : chacun le sien
    expect(c2.chapter).toBe(2);
    let book = (await kit.call('GET', `/api/books/${bookId}`, { cookie: f.lina })).json.book;
    expect(book.progress[0]).toMatchObject({ read: 0, waiting: 2, next: 3, coins: 0 });
    // Arrive dans « À valider » comme une mission.
    const pending = (await kit.call('GET', '/api/occurrences?status=submitted', { cookie: f.papa })).json.occurrences as any[];
    expect(pending.find((o) => o.id === c1.occ)).toMatchObject({ bookId, chapter: 1, coinsPlanned: 2, xpPlanned: 10 });
    expect((await kit.call('POST', '/api/occurrences/validate', { cookie: f.papa, body: { ids: [c1.occ] } })).status).toBe(200);
    expect((await kit.call('POST', `/api/occurrences/${c2.occ}/reject`, { cookie: f.papa, body: { note: 'Relis-le' } })).status).toBe(200);
    expect(await coins(f.linaId)).toBe(before + 2);
    book = (await kit.call('GET', `/api/books/${bookId}`, { cookie: f.lina })).json.book;
    expect(book.progress[0]).toMatchObject({ read: 1, waiting: 0, next: 2, nextRedo: true, coins: 2, xp: 10 });
    expect(book.progress[0].states).toEqual(['read', 'redo', null]);
    // Le chapitre à refaire est repris (même occurrence), puis le dernier.
    const again = await readNext(f.lina);
    expect(again).toEqual({ occ: c2.occ, chapter: 2 });
    const c3 = await readNext(f.lina);
    expect(c3.chapter).toBe(3);
    expect((await kit.call('POST', `/api/books/${bookId}/next`, { cookie: f.lina })).status).toBe(409);
    await kit.call('POST', '/api/occurrences/validate', { cookie: f.papa, body: { ids: [c2.occ, c3.occ] } });
    const all = (await kit.call('GET', '/api/books', { cookie: f.lina })).json;
    expect(all.summary).toEqual({ chapters: 3, coins: 6, xp: 30, booksFinished: 1 });
    expect(all.books[0].progress[0].finishedAt).toBeTruthy();
    expect((await kit.call('POST', `/api/books/${bookId}/next`, { cookie: f.lina })).status).toBe(409);
  });

  it('un chapitre de lecture ne compte jamais comme oubli, ni dans les missions du jour du tableau', async () => {
    const r = await kit.call('POST', '/api/books', { cookie: f.papa, body: { title: 'Dragons', chapters: 5, coins: 3, xp: 5, childIds: [f.adamId] } });
    const n = await kit.call('POST', `/api/books/${r.json.book.id}/next`, { cookie: f.adam }); // préparé mais pas signalé
    expect(n.status).toBe(200);
    sweepMissed(kit.ctx.db, new Date(Date.now() + 5 * 86_400_000));
    expect(kit.ctx.db.prepare('SELECT * FROM penalty WHERE child_id = ?').all(f.adamId)).toHaveLength(0);
    // Le parent ne voit pas les tâches support dans sa liste de missions.
    const tasks = (await kit.call('GET', '/api/tasks', { cookie: f.papa })).json.tasks as any[];
    expect(tasks.some((t) => String(t.title.fr).includes('chapitre'))).toBe(false);
  });

  it('couverture : photo envoyée par un parent, visible par l\'enfant ; le nombre de chapitres ne descend pas sous ce qui est lu', async () => {
    const up = multipart(PNG);
    const res = await kit.app.inject({ method: 'POST', url: `/api/books/${bookId}/cover`, headers: { host: 'famiverse.test', cookie: f.papa, ...up.headers }, payload: up.body });
    expect(res.statusCode).toBe(200);
    const url = JSON.parse(res.body).book.coverUrl as string;
    expect((await kit.call('GET', url, { cookie: f.lina })).status).toBe(200);
    expect((await kit.call('PATCH', `/api/books/${bookId}`, { cookie: f.papa, body: { chapters: 2 } })).status).toBe(400);
    expect((await kit.call('PATCH', `/api/books/${bookId}`, { cookie: f.papa, body: { chapters: 8, coins: 4 } })).json.book).toMatchObject({ chapters: 8, coins: 4 });
    expect((await kit.call('POST', `/api/books/${bookId}/archive`, { cookie: f.papa, body: {} })).json.book.archived).toBe(true);
    expect((await kit.call('GET', '/api/books', { cookie: f.lina })).json.books).toHaveLength(0);
  });
});
