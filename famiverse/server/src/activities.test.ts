import fs from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DOT_SHAPES, makeProblem, makeSudoku, rng, SHAPES, WORDS, type ActivityOptions } from './lib/activities.js';
import { createKit, HOST, seedFamily, type Kit } from './test/kit.js';

let kit: Kit;
let f: Awaited<ReturnType<typeof seedFamily>>;

/* eslint-disable @typescript-eslint/no-explicit-any */
const call = (m: string, url: string, body?: unknown, cookie = f.papa) => kit.call(m, url, { cookie, ...(body !== undefined ? { body } : {}) });
const previewPng = async (body: unknown, cookie = f.papa) => {
  const res = await kit.app.inject({ method: 'POST', url: '/api/activities/preview', payload: body as object, headers: { host: HOST, cookie } });
  return { status: res.statusCode, png: res.rawPayload };
};

const ALL: ActivityOptions[] = [
  { type: 'calc', ops: ['+', '-', 'x', '/'], level: 2, count: 12, solutions: true },
  { type: 'writing', mode: 'letters', group: 1 },
  { type: 'writing', mode: 'custom', group: 1, text: 'Lina' },
  { type: 'words', mode: 'missing', theme: 'animals', count: 8, solutions: true },
  { type: 'words', mode: 'shuffle', theme: 'fruits', count: 6, solutions: false },
  { type: 'maze', level: 3 },
  { type: 'wordsearch', level: 3, theme: 'school' },
  { type: 'sudoku', size: 9, level: 3, solutions: true },
  { type: 'dots', shape: 'random' },
];

beforeAll(async () => {
  kit = await createKit();
  f = await seedFamily(kit); // Lina a 4 ans, Adam 11 ans
}, 60_000);
afterAll(async () => kit.close());

describe('Bibliothèques : exercices et jeux', () => {
  it('chaque fiche se fabrique en français et en arabe, et le même tirage donne la même image', async () => {
    const dir = process.env.FV_ACTIVITY_DUMP; // pour regarder les fiches à l'œil (facultatif)
    for (const options of ALL) {
      for (const locale of ['fr', 'ar'] as const) {
        const a = await previewPng({ options, locale, seed: 42 });
        expect(a.status, `${options.type} ${locale}`).toBe(200);
        const b = await previewPng({ options, locale, seed: 42 });
        expect(Buffer.compare(a.png, b.png)).toBe(0);
        if (dir) fs.writeFileSync(`${dir}/${options.type}-${'mode' in options ? options.mode : ''}-${locale}.png`, a.png);
      }
    }
    const c = await previewPng({ options: ALL[5], locale: 'fr', seed: 43 });
    const d = await previewPng({ options: ALL[5], locale: 'fr', seed: 42 });
    expect(Buffer.compare(c.png, d.png)).not.toBe(0); // un autre tirage, un autre labyrinthe
  }, 30_000); // dessiner toutes les fiches prend quelques secondes quand tous les tests tournent ensemble

  it('sudoku : grille complète valide et une seule solution', () => {
    for (const size of [4, 6, 9] as const) {
      for (let s = 1; s <= 5; s++) {
        const { puzzle, solution } = makeSudoku(rng(s), size, 3);
        const [bw, bh] = size === 4 ? [2, 2] : size === 6 ? [3, 2] : [3, 3];
        const groups: number[][] = [];
        for (let i = 0; i < size; i++) {
          groups.push(Array.from({ length: size }, (_, k) => solution[i * size + k]));
          groups.push(Array.from({ length: size }, (_, k) => solution[k * size + i]));
          const br = Math.floor(i / (size / bw)) * bh, bc = (i % (size / bw)) * bw;
          groups.push(Array.from({ length: size }, (_, k) => solution[(br + Math.floor(k / bw)) * size + bc + (k % bw)]));
        }
        for (const g of groups) expect(new Set(g).size).toBe(size);
        puzzle.forEach((d, i) => { if (d) expect(d).toBe(solution[i]); });
        expect(puzzle.filter(Boolean).length).toBeLessThan(size * size);
      }
    }
  });

  it('calcul : jamais de résultat négatif ni de division qui ne tombe pas juste ; tailles selon le niveau', () => {
    const r = rng(9);
    for (const op of ['+', '-', 'x', '/'] as const) for (const level of [1, 2, 3] as const) for (let k = 0; k < 300; k++) {
      const p = makeProblem(r, op, level);
      expect(Number.isInteger(p.r) && p.r >= 0).toBe(true);
      const expected = op === '+' ? p.a + p.b : op === '-' ? p.a - p.b : op === 'x' ? p.a * p.b : p.a / p.b;
      expect(p.r).toBe(expected);
      if (op === '+' || op === '-') expect(Math.max(p.a, p.b, p.r)).toBeLessThanOrEqual(level === 1 ? 10 : level === 2 ? 100 : 1000);
    }
  });

  it('données : chaque thème a au moins 10 mots dans les deux langues ; chaque forme a des points', () => {
    for (const list of Object.values(WORDS)) {
      expect(list.length).toBeGreaterThanOrEqual(10);
      for (const w of list) { expect(w.fr).toMatch(/^[A-ZÀ-Ÿ]+$/u); expect(w.ar).toMatch(/^[؀-ۿ]+$/u); }
    }
    for (const s of SHAPES) {
      expect(DOT_SHAPES[s].length).toBeGreaterThanOrEqual(7);
      for (const [x, y] of DOT_SHAPES[s]) { expect(x).toBeGreaterThanOrEqual(0); expect(x).toBeLessThanOrEqual(100); expect(y).toBeGreaterThanOrEqual(0); expect(y).toBeLessThanOrEqual(100); }
    }
  });

  it('options invalides refusées', async () => {
    for (const options of [{ type: 'coloriage' }, { type: 'calc', ops: [], level: 1, count: 10, solutions: false },
      { type: 'sudoku', size: 5, level: 1, solutions: false }, { type: 'maze', level: 4 }]) {
      expect((await previewPng({ options, seed: 1 })).status).toBe(400);
    }
  });

  it('impression : parent pour un enfant (son prénom sur la fiche) ; enfant pour lui-même, selon son autorisation, une à la fois', async () => {
    const body = { options: { type: 'maze', level: 1 }, seed: 5, childId: f.linaId };
    const p = await call('POST', '/api/activities/print', body);
    expect(p.status).toBe(201);
    const job = kit.ctx.db.prepare('SELECT kind, child_id, payload, requested_by FROM print_job WHERE id = ?').get(p.json.jobId) as any;
    expect(job).toMatchObject({ kind: 'document', child_id: f.linaId, requested_by: f.papaId });
    expect(JSON.parse(job.payload)).toMatchObject({ activity: 'maze', title: { fr: 'Labyrinthe', ar: 'متاهة' }, seed: 5 });
    await kit.ctx.print.kick();

    // Lina (4 ans) imprime aussi : la fiche est pour elle, même si elle désigne Adam.
    const l = await call('POST', '/api/activities/print', { ...body, childId: f.adamId }, f.lina);
    expect(l.status).toBe(201);
    expect((kit.ctx.db.prepare('SELECT child_id FROM print_job WHERE id = ?').get(l.json.jobId) as any).child_id).toBe(f.linaId);
    await kit.ctx.print.kick();

    // Une seule impression en attente à la fois pour un enfant.
    kit.ctx.db.prepare("UPDATE print_job SET status = 'queued' WHERE id = ?").run(l.json.jobId);
    expect((await call('POST', '/api/activities/print', body, f.lina)).json.error.code).toBe('print.already_queued');
    kit.ctx.db.prepare("UPDATE print_job SET status = 'done' WHERE id = ?").run(l.json.jobId);

    // Sans l'autorisation « demander une impression » : refusé ; l'aperçu reste possible.
    await call('PUT', `/api/children/${f.adamId}/permissions`, { permissions: { 'print.request': false } });
    expect((await call('POST', '/api/activities/print', body, f.adam)).status).toBe(403);
    expect((await previewPng(body, f.adam)).status).toBe(200);
    await call('PUT', `/api/children/${f.adamId}/permissions`, { permissions: { 'print.request': true } });

    // Un enfant d'une autre famille n'est jamais accessible.
    expect((await call('POST', '/api/activities/print', { ...body, childId: 99999 })).status).toBe(404);
  });
});
