import fs from 'node:fs';
import path from 'node:path';
import { loadImage, createCanvas } from '@napi-rs/canvas';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { runAutoPrint } from './lib/print/auto.js';
import { escposFromBits, pngToBits } from './lib/print/escpos.js';
import { DEFAULT_SETTINGS, renderTicket } from './lib/print/render.js';
import { addDays, isoWeekday, localMidnightUtc } from './lib/dates.js';
import { familyTimezone } from './lib/profiles.js';
import { createKit, seedFamily, type Kit } from './test/kit.js';

type Job = { id: number; status: string; origin: string; childId: number | null; kind: string; reprintOf: number | null; error: string | null };
const PNG_SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47]);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function waitStatus(kit: Kit, cookie: string, id: number, want: string): Promise<Job> {
  for (let i = 0; i < 50; i++) {
    const j = (await kit.call('GET', '/api/print/jobs', { cookie })).json.jobs.find((x: Job) => x.id === id) as Job;
    if (j.status === want) return j;
    await sleep(40);
  }
  throw new Error(`le travail ${id} n'a pas atteint l'état ${want}`);
}
const binFiles = (kit: Kit) => {
  const dir = path.join(kit.dataDir, 'printer');
  return fs.existsSync(dir) ? fs.readdirSync(dir).map((f) => fs.readFileSync(path.join(dir, f))) : [];
};

// Le rendu des tickets (polices, emojis) peut prendre plusieurs secondes quand tous les tests tournent en même temps.
vi.setConfig({ testTimeout: 30_000, hookTimeout: 30_000 });

describe('Rendu des tickets et commandes ESC/POS', () => {
  it('image de 576 points de large, uniquement en noir et blanc', async () => {
    const { png, width, height } = renderTicket({ header: true, rtl: false, blocks: [{ t: 'title', text: 'Lina' }, { t: 'check', text: 'Faire son lit', checked: true }] }, DEFAULT_SETTINGS);
    expect(width).toBe(576);
    expect(height).toBeGreaterThan(150);
    const img = await loadImage(png);
    const ctx = createCanvas(img.width, img.height).getContext('2d');
    ctx.drawImage(img, 0, 0);
    const d = ctx.getImageData(0, 0, img.width, img.height).data;
    let black = 0;
    for (let i = 0; i < d.length; i += 4) { expect(d[i] === 0 || d[i] === 255).toBe(true); if (d[i] === 0) black++; }
    expect(black).toBeGreaterThan(100); // le logo et les cases sont bien dessinés
  });

  it('la marge basse agrandit le ticket ; le sens droite-à-gauche est accepté', () => {
    const spec = { header: false, rtl: true, blocks: [{ t: 'text' as const, text: 'مرحبا' }] };
    const a = renderTicket(spec, { ...DEFAULT_SETTINGS, marginBottomMm: 0 }).height;
    const b = renderTicket(spec, { ...DEFAULT_SETTINGS, marginBottomMm: 10 }).height;
    expect(b - a).toBe(80); // 10 mm × 8 points/mm
  });

  it('ESC/POS : initialisation, image par bandes, avance papier, coupe', async () => {
    const { png } = renderTicket({ header: true, rtl: false, blocks: [{ t: 'space', h: 300 }] }, DEFAULT_SETTINGS);
    const bits = await pngToBits(png);
    expect(bits.bytesPerRow).toBe(72);
    const out = escposFromBits(bits, { feedLines: 4, autoCut: true });
    expect([...out.subarray(0, 2)]).toEqual([0x1b, 0x40]);
    expect([...out.subarray(2, 8)]).toEqual([0x1d, 0x76, 0x30, 0x00, 72, 0]);
    expect([...out.subarray(-7)]).toEqual([0x1b, 0x64, 4, 0x1d, 0x56, 0x42, 0x00]);
    const bands = Math.ceil(bits.height / 256);
    expect(out.length).toBe(2 + bands * 8 + bits.bits.length + 3 + 4);
    expect([...escposFromBits(bits, { feedLines: 0, autoCut: false }).subarray(-3)]).not.toEqual([0x56, 0x42, 0x00]);
  });
});

describe("Centre d'impression (imprimante simulée)", () => {
  let kit: Kit;
  let f: Awaited<ReturnType<typeof seedFamily>>;
  let today = '';
  beforeAll(async () => {
    kit = await createKit();
    f = await seedFamily(kit);
    today = (await kit.call('GET', '/api/occurrences', { cookie: f.papa })).json.today;
    await kit.call('POST', '/api/tasks', { cookie: f.papa, body: { title: { fr: 'Faire son lit' }, coins: 5, xp: 10, recurrence: { type: 'once' }, startDate: today, childIds: [f.linaId] } });
  });
  afterAll(async () => kit.close());

  it("le parent imprime le ticket de missions de Lina : il passe dans la file puis part à l'imprimante", async () => {
    const r = await kit.call('POST', '/api/print/jobs', { cookie: f.papa, body: { kind: 'mission_ticket', childId: f.linaId, note: 'Bravo pour hier !' } });
    expect(r.status).toBe(201);
    expect(r.json.job).toMatchObject({ kind: 'mission_ticket', childId: f.linaId, origin: 'manual', payload: { note: 'Bravo pour hier !' } });
    await waitStatus(kit, f.papa, r.json.job.id, 'done');
    const sent = binFiles(kit);
    expect(sent).toHaveLength(1);
    expect([...sent[0].subarray(0, 2)]).toEqual([0x1b, 0x40]);
  });

  it("l'aperçu est l'image exacte envoyée à l'imprimante", async () => {
    const job = (await kit.call('GET', '/api/print/jobs', { cookie: f.papa })).json.jobs[0] as Job;
    const res = await kit.app.inject({ method: 'GET', url: `/api/print/jobs/${job.id}/image`, headers: { host: 'famiverse.test', cookie: f.papa } });
    expect(res.headers['content-type']).toBe('image/png');
    const bits = await pngToBits(res.rawPayload);
    const sent = binFiles(kit)[0];
    // Les octets de l'image dans le fichier envoyé correspondent à ceux de l'aperçu.
    const firstBand = Math.min(256, bits.height) * 72;
    expect(sent.subarray(10, 10 + firstBand).equals(Buffer.from(bits.bits.subarray(0, firstBand)))).toBe(true);
    const live = await kit.app.inject({ method: 'GET', url: `/api/print/preview?kind=progress_ticket&childId=${f.linaId}`, headers: { host: 'famiverse.test', cookie: f.papa } });
    expect(live.rawPayload.subarray(0, 4).equals(PNG_SIG)).toBe(true);
    expect(live.rawPayload.readUInt32BE(16)).toBe(576);
  });

  it("l'enfant peut imprimer son propre ticket, jamais celui d'un autre", async () => {
    const r = await kit.call('POST', '/api/print/jobs', { cookie: f.adam, body: { kind: 'progress_ticket', childId: f.linaId } });
    expect(r.status).toBe(201);
    expect(r.json.job.childId).toBe(f.adamId); // toujours son propre ticket
    const linaJob = (await kit.call('GET', '/api/print/jobs', { cookie: f.papa })).json.jobs.find((j: Job) => j.childId === f.linaId) as Job;
    expect((await kit.call('GET', `/api/print/jobs/${linaJob.id}/image`, { cookie: f.adam })).status).toBe(404);
    expect((await kit.call('GET', '/api/print/jobs', { cookie: f.adam })).json.jobs.every((j: Job) => j.childId === f.adamId)).toBe(true);
  });

  it("sans l'autorisation « imprimer », l'enfant ne peut pas", async () => {
    await kit.call('PUT', `/api/children/${f.adamId}/permissions`, { cookie: f.papa, body: { permissions: { 'print.request': false } } });
    expect((await kit.call('POST', '/api/print/jobs', { cookie: f.adam, body: { kind: 'mission_ticket' } })).json.error.code).toBe('permission.denied');
    await kit.call('PUT', `/api/children/${f.adamId}/permissions`, { cookie: f.papa, body: { permissions: { 'print.request': true } } });
  });

  it('réimpression à l’identique', async () => {
    const first = (await kit.call('GET', '/api/print/jobs', { cookie: f.papa })).json.jobs.find((j: Job) => j.childId === f.linaId) as Job;
    const r = await kit.call('POST', `/api/print/jobs/${first.id}/reprint`, { cookie: f.papa });
    expect(r.json.job).toMatchObject({ origin: 'reprint', reprintOf: first.id, childId: f.linaId });
    await waitStatus(kit, f.papa, r.json.job.id, 'done');
    const img = (id: number) => fs.readFileSync(path.join(kit.dataDir, 'prints', `job-${id}.png`));
    expect(img(r.json.job.id).equals(img(first.id))).toBe(true);
    expect((await kit.call('POST', `/api/print/jobs/${first.id}/reprint`, { cookie: f.lina })).status).toBe(403);
  });

  it('réglages : marges, densité, avance papier, coupe', async () => {
    const s = { marginSideMm: 4, marginBottomMm: 10, density: 'dark', feedLines: 5, autoCut: false };
    expect((await kit.call('PUT', '/api/print/settings', { cookie: f.papa, body: s })).status).toBe(200);
    expect((await kit.call('GET', '/api/print/status', { cookie: f.papa })).json).toMatchObject({ settings: s, printer: { state: 'simulated' } });
    expect((await kit.call('PUT', '/api/print/settings', { cookie: f.papa, body: { ...s, density: 'max' } })).status).toBe(400);
    expect((await kit.call('PUT', '/api/print/settings', { cookie: f.lina, body: s })).status).toBe(403);
    const t = await kit.call('POST', '/api/print/test', { cookie: f.papa });
    await waitStatus(kit, f.papa, t.json.job.id, 'done');
    const last = binFiles(kit).sort((a, b) => a.length - b.length); // le ticket d'essai, sans coupe
    expect(last.some((b) => b[b.length - 1] === 5 && b[b.length - 2] === 0x64)).toBe(true);
  });
});

describe('Imprimante absente : file d’attente et annulation', () => {
  let kit: Kit;
  let f: Awaited<ReturnType<typeof seedFamily>>;
  beforeAll(async () => {
    kit = await createKit({ printerDevice: '/nonexistent/usb/lp0' });
    f = await seedFamily(kit);
  });
  afterAll(async () => kit.close());

  it('les travaux attendent ; un enfant ne peut en avoir qu’un en attente', async () => {
    expect((await kit.call('GET', '/api/print/status', { cookie: f.papa })).json.printer.state).toBe('absent');
    const r = await kit.call('POST', '/api/print/jobs', { cookie: f.lina, body: { kind: 'mission_ticket' } });
    expect(r.status).toBe(201);
    await kit.ctx.print.kick();
    expect((await kit.call('GET', '/api/print/jobs', { cookie: f.lina })).json.jobs[0].status).toBe('queued');
    expect((await kit.call('POST', '/api/print/jobs', { cookie: f.lina, body: { kind: 'progress_ticket' } })).json.error.code).toBe('print.already_queued');
    expect((await kit.call('GET', '/api/print/status', { cookie: f.papa })).json.queued).toBe(1);
  });

  it('annulation d’un travail en attente, puis plus possible', async () => {
    const job = (await kit.call('GET', '/api/print/jobs', { cookie: f.papa })).json.jobs[0] as Job;
    expect((await kit.call('POST', `/api/print/jobs/${job.id}/cancel`, { cookie: f.adam })).status).toBe(404);
    expect((await kit.call('POST', `/api/print/jobs/${job.id}/cancel`, { cookie: f.papa })).json.job.status).toBe('cancelled');
    expect((await kit.call('POST', `/api/print/jobs/${job.id}/cancel`, { cookie: f.papa })).json.error.code).toBe('print.not_cancellable');
  });
});

describe('Impression automatique', () => {
  let kit: Kit;
  let f: Awaited<ReturnType<typeof seedFamily>>;
  let tz = '';
  let monday = '';
  const at = (date: string, hhmm: string) => new Date(Date.parse(localMidnightUtc(date, tz)) + (Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3))) * 60_000);
  const run = (date: string, hhmm: string) => runAutoPrint(kit.ctx.db, kit.ctx.print, at(date, hhmm));
  const auto = (over: Record<string, unknown> = {}) => kit.call('PUT', '/api/print/auto', { cookie: f.papa,
    body: { enabled: true, time: '16:15', weekdays: [1, 2, 3, 4, 5], skipSchoolHolidays: true, skipPublicHolidays: true, ...over } });

  beforeAll(async () => {
    kit = await createKit();
    f = await seedFamily(kit);
    tz = familyTimezone(kit.ctx.db, (kit.ctx.db.prepare('SELECT family_id FROM user WHERE id = ?').get(f.papaId) as { family_id: number }).family_id);
    const today = (await kit.call('GET', '/api/occurrences', { cookie: f.papa })).json.today as string;
    monday = addDays(today, ((8 - isoWeekday(today)) % 7) || 7); // lundi prochain
    // Lina a des missions lundi, mardi et samedi ; Adam n'en a aucune.
    for (const d of [monday, addDays(monday, 1), addDays(monday, 5)]) {
      await kit.call('POST', '/api/tasks', { cookie: f.papa, body: { title: { fr: `Mission du ${d}` }, coins: 1, xp: 1, recurrence: { type: 'once' }, startDate: d, childIds: [f.linaId] } });
    }
  });
  afterAll(async () => kit.close());

  it('désactivée : rien ne part', async () => {
    await auto({ enabled: false });
    expect(run(monday, '16:20')).toEqual([]);
  });

  it('à 16 h 15 en semaine : un ticket par enfant ayant des missions, aucun pour un enfant sans mission, une seule fois', async () => {
    await auto();
    expect(run(monday, '16:10')).toEqual([]); // trop tôt
    const r = run(monday, '16:16');
    expect(r).toHaveLength(1);
    expect(r[0]).toMatchObject({ date: monday, outcome: 'success' });
    expect(r[0].jobs).toHaveLength(1);
    const jobs = (await kit.call('GET', '/api/print/jobs', { cookie: f.papa })).json.jobs as Job[];
    expect(jobs.filter((j) => j.origin === 'auto').map((j) => j.childId)).toEqual([f.linaId]);
    expect(run(monday, '16:30')).toEqual([]); // déjà fait aujourd'hui
  });

  it('pas le week-end ; pas les jours fériés ni les vacances scolaires saisis par les parents', async () => {
    expect(run(addDays(monday, 5), '16:20')[0]).toMatchObject({ outcome: 'skipped' });
    const tuesday = addDays(monday, 1);
    expect((await kit.call('POST', '/api/calendar', { cookie: f.papa, body: { kind: 'public_holiday', label: 'Jour férié (test)', startDate: tuesday, endDate: tuesday } })).status).toBe(201);
    expect(run(tuesday, '16:20')[0]).toMatchObject({ outcome: 'skipped', jobs: [] });
    const status = (await kit.call('GET', '/api/print/status', { cookie: f.papa })).json;
    expect(status.auto).toMatchObject({ enabled: true, config: { time: '16:15' } });
  });

  it("le parent peut changer l'heure et les jours", async () => {
    const wed = addDays(monday, 2);
    await kit.call('POST', '/api/tasks', { cookie: f.papa, body: { title: { fr: 'Mercredi' }, coins: 1, xp: 1, recurrence: { type: 'once' }, startDate: wed, childIds: [f.adamId] } });
    await auto({ time: '17:00', weekdays: [3] });
    expect(run(wed, '16:20')).toEqual([]);
    expect(run(wed, '17:05')[0].jobs).toHaveLength(1);
    expect((await auto({ time: '25:00' })).status).toBe(400);
  });

  it('calendrier : dates obligatoires et cohérentes, réservé aux parents', async () => {
    expect((await kit.call('POST', '/api/calendar', { cookie: f.papa, body: { kind: 'school_holiday', label: 'x', startDate: monday, endDate: addDays(monday, -1) } })).json.error.code).toBe('calendar.end_before_start');
    expect((await kit.call('GET', '/api/calendar', { cookie: f.lina })).status).toBe(403);
    const list = (await kit.call('GET', '/api/calendar', { cookie: f.papa })).json.periods;
    expect(list).toHaveLength(1);
    expect((await kit.call('DELETE', `/api/calendar/${list[0].id}`, { cookie: f.papa })).status).toBe(200);
  });
});
