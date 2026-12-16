import { createCanvas } from '@napi-rs/canvas';
import fs from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { addDays } from './lib/dates.js';
import { exifDate } from './routes/tv.js';
import { createKit, HOST, seedFamily, type Kit } from './test/kit.js';

let kit: Kit;
let f: Awaited<ReturnType<typeof seedFamily>>;
let today = '';

/* eslint-disable @typescript-eslint/no-explicit-any */
const call = (m: string, url: string, body?: unknown, cookie: string | undefined = f.papa) => kit.call(m, url, { ...(cookie ? { cookie } : {}), ...(body !== undefined ? { body } : {}) });
const tv = (url: string, code: string) => kit.call('GET', url, { headers: { authorization: `TV ${code}` } });

async function upload(cookie: string, buf: Buffer, name = 'p.png', type = 'image/png') {
  const boundary = '----fv' + Date.now();
  const payload = Buffer.concat([Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${name}"\r\nContent-Type: ${type}\r\n\r\n`),
    buf, Buffer.from(`\r\n--${boundary}--\r\n`)]);
  const res = await kit.app.inject({ method: 'POST', url: '/api/tv/photos', payload, headers: { host: HOST, cookie, 'content-type': `multipart/form-data; boundary=${boundary}` } });
  return { status: res.statusCode, json: JSON.parse(res.body) };
}
const png = () => { const c = createCanvas(40, 30); const x = c.getContext('2d'); x.fillStyle = '#0a0'; x.fillRect(0, 0, 40, 30); return c.toBuffer('image/png'); };

beforeAll(async () => {
  kit = await createKit();
  f = await seedFamily(kit);
  today = (await call('GET', '/api/occurrences')).json.today;
}, 60_000);
afterAll(async () => kit.close());

describe('FAMIVERSE TV', () => {
  let code = '';
  let deviceId = 0;

  it('un parent relie une box : le code n’est donné qu’une fois ; un enfant ne peut pas', async () => {
    expect((await call('POST', '/api/tv/devices', { name: 'Salon' }, f.lina)).status).toBe(403);
    const r = await call('POST', '/api/tv/devices', { name: 'Salon' });
    expect(r.status).toBe(201);
    code = r.json.code;
    deviceId = r.json.device.id;
    expect(code).toMatch(/^[A-Z2-9]{10}$/);
    const s = (await call('GET', '/api/tv/settings')).json;
    expect(s.devices).toHaveLength(1);
    expect(JSON.stringify(s)).not.toContain(code);
    expect(s.settings).toMatchObject({ message: null, darkFrom: '18:00', darkTo: '07:00' });
    const row = kit.ctx.db.prepare('SELECT token_hash FROM tv_device WHERE id = ?').get(deviceId) as { token_hash: string };
    expect(row.token_hash).not.toContain(code);
  });

  it("couplage par QR code : l'écran demande, un parent confirme, l'écran reçoit son code une seule fois", async () => {
    const start = await kit.call('POST', '/api/tv/pair/start', { body: { kind: 'tablet' }, headers: { host: '192.168.1.222:8090' } });
    expect(start.status).toBe(200);
    const { code, secret, url, qr } = start.json;
    expect(code).toMatch(/^[A-Z2-9]{6}$/);
    expect(url).toBe(`http://192.168.1.222:8090/relier?c=${code}`);
    expect(qr.rows.length).toBe(qr.size);
    expect(qr.rows[0]).toMatch(/^1111111/); // repère d'angle du QR code
    const status = () => kit.call('GET', '/api/tv/pair/status', { headers: { authorization: `Pair ${secret}` } });
    expect((await status()).json.status).toBe('pending');
    expect((await kit.call('GET', '/api/tv/pair/status', { headers: { authorization: 'Pair xxxxxxxxxxxxxxxxxxxxxxxxxxxx' } })).status).toBe(401);
    // Un enfant ou quelqu'un sans compte ne peut pas confirmer.
    expect((await kit.call('POST', `/api/tv/pair/${code}/approve`, { body: { name: 'Pirate' } })).status).toBe(401);
    expect((await call('POST', `/api/tv/pair/${code}/approve`, { name: 'Pirate' }, f.lina)).status).toBe(403);
    expect((await call('GET', `/api/tv/pair/${code.toLowerCase()}`)).json).toMatchObject({ code, kind: 'tablet' });
    expect((await call('POST', `/api/tv/pair/${code}/approve`, { name: 'Tablette de la cuisine' })).json.device.name).toBe('Tablette de la cuisine');
    expect((await call('POST', `/api/tv/pair/${code}/approve`, { name: 'Encore' })).status).toBe(404); // déjà utilisé
    const ok = (await status()).json;
    expect(ok).toMatchObject({ status: 'approved', name: 'Tablette de la cuisine' });
    expect((await tv('/api/tv/feed', ok.token)).status).toBe(200);
    expect((await status()).json).toEqual({ status: 'delivered' });                     // une seule fois
    // Demande périmée : plus rien.
    const old = (await kit.call('POST', '/api/tv/pair/start', { body: {} })).json;
    kit.ctx.db.prepare("UPDATE tv_pair_request SET expires_at = '2000-01-01T00:00:00Z' WHERE code = ?").run(old.code);
    expect((await call('GET', `/api/tv/pair/${old.code}`)).status).toBe(404);
    expect((await kit.call('GET', '/api/tv/pair/status', { headers: { authorization: `Pair ${old.secret}` } })).json.status).toBe('expired');
  });

  it('sans code ou avec un mauvais code : rien', async () => {
    expect((await kit.call('GET', '/api/tv/feed')).status).toBe(401);
    expect((await tv('/api/tv/feed', 'ABCDEFGHJK')).status).toBe(401);
    // Une session d'enfant ne suffit pas non plus.
    expect((await call('GET', '/api/tv/feed', undefined, f.lina)).status).toBe(401);
    // Aperçu pour un parent connecté (sans code).
    const p = await call('GET', '/api/tv/feed');
    expect(p.status).toBe(200);
    expect(p.json.children.map((c: any) => c.firstName)).toEqual(['Adam', 'Lina']);
  });

  it('la box lit les profils, badges récents, offres, compte à rebours, message et heures du coucher', async () => {
    const db = kit.ctx.db;
    const badge = db.prepare("SELECT id FROM badge WHERE code = 'first_mission' AND family_id IS NULL").get() as { id: number };
    db.prepare('INSERT INTO child_badge(child_id, badge_id) VALUES (?, ?)').run(f.adamId, badge.id);
    await call('POST', `/api/children/${f.linaId}/adjustments`, { direction: 'credit', coins: 25, xp: 40, reason: 'Départ' });
    const famId = (db.prepare('SELECT family_id FROM user WHERE id = ?').get(f.papaId) as { family_id: number }).family_id;
    db.prepare("INSERT INTO calendar_off_period(family_id, kind, label, start_date, end_date) VALUES (?, 'school_holiday', ?, ?, ?)")
      .run(famId, JSON.stringify({ fr: 'Vacances', ar: 'عطلة' }), addDays(today, 12), addDays(today, 20));
    db.prepare("INSERT INTO calendar_off_period(family_id, kind, label, start_date, end_date) VALUES (?, 'school_holiday', ?, ?, ?)")
      .run(famId, JSON.stringify({ fr: 'Trop loin', ar: 'x' }), addDays(today, 90), addDays(today, 95));
    const o = await call('POST', '/api/offers', { kind: 'coins', title: { fr: 'Semaine ×2' }, dateFrom: today, dateTo: addDays(today, 3), childIds: [f.linaId], multiplier: 2, taskScope: 'all' });
    expect(o.status).toBe(201);
    expect((await call('PUT', '/api/tv/settings', { message: 'Bravo pour votre semaine !', darkFrom: '19:00' })).status).toBe(200);
    expect((await call('PUT', '/api/tv/bedtimes', { bedtimes: [{ childId: f.linaId, bedtime: '20:30' }] })).status).toBe(200);
    expect((await call('PUT', '/api/tv/bedtimes', { bedtimes: [{ childId: f.linaId, bedtime: '25:00' }] })).status).toBe(400);
    expect((await call('PUT', '/api/tv/bedtimes', { bedtimes: [{ childId: f.papaId, bedtime: '21:00' }] })).status).toBe(404);

    const r = await tv('/api/tv/feed', code);
    expect(r.status).toBe(200);
    const feed = r.json;
    expect(feed.device.name).toBe('Salon');
    expect(feed.today).toBe(today);
    expect(feed.dark).toEqual({ from: '19:00', to: '07:00' });
    expect(feed.message.text).toBe('Bravo pour votre semaine !');
    const lina = feed.children.find((c: any) => c.id === f.linaId);
    const adam = feed.children.find((c: any) => c.id === f.adamId);
    expect(lina).toMatchObject({ firstName: 'Lina', coins: 25, xp: 40, bedtime: '20:30', age: 4 });
    expect(lina.level.number).toBeGreaterThanOrEqual(1);
    expect(adam.badges.map((b: any) => b.code)).toContain('first_mission');
    expect(feed.newBadges[0]).toMatchObject({ childId: f.adamId, firstName: 'Adam', code: 'first_mission' });
    expect(feed.offers).toEqual([expect.objectContaining({ title: { fr: 'Semaine ×2' }, multiplier: 2, children: 'Lina' })]);
    expect(feed.countdowns).toEqual([expect.objectContaining({ label: { fr: 'Vacances', ar: 'عطلة' }, inDays: 12 })]);
    // Jamais de données privées : pas de code, pas de hash, pas de permissions ni de date de naissance complète.
    const txt = JSON.stringify(feed);
    for (const k of ['pin', 'hash', 'token', 'permissions', 'birthDate', 'birth_date']) expect(txt).not.toContain(k);
    // La box ne peut rien modifier, même avec son code.
    const w = await kit.call('PUT', '/api/tv/settings', { headers: { authorization: `TV ${code}` }, body: { message: 'pirate' } });
    expect(w.status).toBe(401);
    // Dernière visite notée.
    expect((await call('GET', '/api/tv/settings')).json.devices[0].lastSeenAt).toBeTruthy();
  });

  it('photos de la télé : dossier à part, légende, date, visibles par la box, retirées par un parent', async () => {
    expect((await upload(f.lina, png())).status).toBe(403);
    expect((await upload(f.papa, Buffer.from('pas une image'), 'x.txt', 'text/plain')).status).toBe(400);
    const up = await upload(f.papa, png());
    expect(up.status).toBe(201);
    const p = up.json.photo;
    const row = kit.ctx.db.prepare('SELECT path FROM tv_photo WHERE id = ?').get(p.id) as { path: string };
    expect(row.path).toMatch(/^tv\//);
    const abs = path.join(kit.dataDir, 'uploads', row.path);
    expect(fs.existsSync(abs)).toBe(true);
    const e = await call('PATCH', `/api/tv/photos/${p.id}`, { caption: 'Plage d’Agadir', takenOn: '2026-07-14' });
    expect(e.json.photo).toMatchObject({ caption: 'Plage d’Agadir', takenOn: '2026-07-14' });
    const feed = (await tv('/api/tv/feed', code)).json;
    expect(feed.photos).toEqual([expect.objectContaining({ id: p.id, caption: 'Plage d’Agadir', takenOn: '2026-07-14', url: `/api/tv/photos/${p.id}` })]);
    const img = await kit.app.inject({ method: 'GET', url: p.url, headers: { host: HOST, authorization: `TV ${code}` } });
    expect(img.statusCode).toBe(200);
    expect(img.headers['content-type']).toBe('image/png');
    expect((await kit.app.inject({ method: 'GET', url: p.url, headers: { host: HOST } })).statusCode).toBe(401);
    expect((await call('DELETE', `/api/tv/photos/${p.id}`)).status).toBe(200);
    expect(fs.existsSync(abs)).toBe(false);
    expect((await tv('/api/tv/feed', code)).json.photos).toEqual([]);
  });

  it('date de prise de vue lue dans la photo (EXIF)', () => {
    expect(exifDate(Buffer.from('xxExif\0\0...2025:08:03 17:42:10...'))).toBe('2025-08-03');
    expect(exifDate(Buffer.from('aucune date'))).toBeNull();
  });

  it('une box retirée ne voit plus rien', async () => {
    expect((await call('POST', `/api/tv/devices/${deviceId}/revoke`)).status).toBe(200);
    expect((await tv('/api/tv/feed', code)).status).toBe(401);
    expect((await call('POST', `/api/tv/devices/${deviceId}/revoke`)).status).toBe(404);
  });
});

describe('FAMIVERSE TV — cahier des charges (décisions du 10 déc. 2026)', () => {
  let code = '';
  const feed = async () => (await tv('/api/tv/feed', code)).json;
  const child = async (id: number) => (await feed()).children.find((c: any) => c.id === id);

  beforeAll(async () => {
    code = (await call('POST', '/api/tv/devices', { name: 'Chambre' })).json.code;
  });

  it('réglages : valeurs par défaut, validation, enfant inconnu refusé', async () => {
    const s = (await call('GET', '/api/tv/settings')).json.settings;
    expect(s).toMatchObject({ language: 'alternate', slideSeconds: 30, photos: true, offers: true, encouragements: true, hideCoins: false,
      clock: 'top-right', hiddenChildren: [], quietFrom: '21:30', quietTo: '07:00' });
    expect((await call('PUT', '/api/tv/settings', { slideSeconds: 5 })).status).toBe(400);
    expect((await call('PUT', '/api/tv/settings', { clock: 'middle' })).status).toBe(400);
    expect((await call('PUT', '/api/tv/settings', { hiddenChildren: [f.papaId] })).status).toBe(404);
    expect((await call('PUT', '/api/tv/settings', { language: 'ar', slideSeconds: 45, clock: 'bottom-left', quietFrom: '22:00' }, f.lina)).status).toBe(403);
    const r = await call('PUT', '/api/tv/settings', { language: 'ar', slideSeconds: 45, clock: 'bottom-left', quietFrom: '22:00' });
    expect(r.json.settings).toMatchObject({ language: 'ar', slideSeconds: 45, clock: 'bottom-left', quietFrom: '22:00', message: 'Bravo pour votre semaine !' });
    expect((await feed()).display).toEqual({ language: 'ar', slideSeconds: 45, clock: 'bottom-left', encouragements: true, hideCoins: false });
    expect((await feed()).quiet).toEqual({ from: '22:00', to: '07:00' });
  });

  it('encouragement à 20 XP ou moins du niveau suivant, puis nouveau niveau', async () => {
    // Adam : 0 XP → 85 XP (niveau 2 à 100) : encore 15 XP
    await call('POST', `/api/children/${f.adamId}/adjustments`, { direction: 'credit', coins: 0, xp: 85, reason: 'Test' });
    let a = await child(f.adamId);
    expect(a).toMatchObject({ xpToNext: 15, encourage: true, levelUp: false });
    await call('PUT', '/api/tv/settings', { encouragements: false });
    expect((await child(f.adamId)).encourage).toBe(false);
    await call('PUT', '/api/tv/settings', { encouragements: true });
    await call('POST', `/api/children/${f.adamId}/adjustments`, { direction: 'credit', coins: 0, xp: 20, reason: 'Test' });
    a = await child(f.adamId);
    expect(a.level.number).toBe(2);
    expect(a.levelUp).toBe(true);
    expect(a.encourage).toBe(false);
  });

  it('dernières réussites : missions validées des 7 derniers jours', async () => {
    const t = await call('POST', '/api/tasks', { startDate: today, coins: 5, xp: 5, title: { fr: 'Ranger la chambre' }, childIds: [f.linaId] });
    const occ = ((await call('GET', `/api/occurrences?from=${today}&to=${today}`)).json.occurrences as any[]).find((o) => o.taskId === t.json.task.id);
    expect((await call('POST', '/api/occurrences/validate', { ids: [occ.id] })).status).toBe(200);
    expect((await child(f.linaId)).successes[0].title).toEqual({ fr: 'Ranger la chambre' });
  });

  it('« Bonnes vacances ! » seulement pour une pause de type vacances', async () => {
    expect((await call('POST', '/api/pauses', { childIds: [f.linaId], from: today, to: today, kind: 'illness' })).status).toBe(201);
    expect((await child(f.linaId)).onVacation).toBe(false);
    const p = await call('POST', '/api/pauses', { childIds: [f.adamId], from: today, to: addDays(today, 2), kind: 'vacation' });
    expect(p.json.pause.kind).toBe('vacation');
    expect((await child(f.adamId)).onVacation).toBe(true);
    expect((await call('POST', '/api/pauses', { childIds: [f.adamId], from: today, to: today, kind: 'sieste' })).status).toBe(400);
  });

  it('objectif commun atteint et offre de boutique détaillée', async () => {
    const g = (await call('POST', '/api/goals', { title: { fr: 'Sortie au parc' }, targetCoins: 10, childIds: [f.linaId, f.adamId] })).json.goal;
    expect((await call('POST', `/api/goals/${g.id}/contribute`, { coins: 10 }, f.lina)).status).toBe(200);
    expect((await feed()).goalsReached[0]).toMatchObject({ title: { fr: 'Sortie au parc' }, children: ['Adam', 'Lina'] });
    const r = (await call('POST', '/api/rewards', { title: { fr: 'Glace' }, costCoins: 30 })).json.reward;
    expect((await call('POST', '/api/offers', { kind: 'reward', title: { fr: 'Promo glace' }, dateFrom: today, dateTo: addDays(today, 2), childIds: [f.linaId], rewardId: r.id, price: 20, quantity: 3 })).status).toBe(201);
    const o = (await feed()).offers.find((x: any) => x.kind === 'reward');
    expect(o).toMatchObject({ daysLeft: 2, children: 'Lina', reward: { title: { fr: 'Glace' }, price: 30, offerPrice: 20, remaining: 3 } });
  });

  it('masquer un enfant, masquer les pièces, couper photos et offres', async () => {
    await call('PUT', '/api/tv/settings', { hiddenChildren: [f.linaId], hideCoins: true, photos: false, offers: false });
    const fd = await feed();
    expect(fd.children.map((c: any) => c.firstName)).toEqual(['Adam']);
    expect(fd.children[0].coins).toBeNull();
    expect(fd.offers).toEqual([]);
    expect(fd.photos).toEqual([]);
    expect(fd.goalsReached[0].children).toEqual(['Adam']);
    expect(JSON.stringify(fd)).not.toContain('Lina');
    await call('PUT', '/api/tv/settings', { hiddenChildren: [], hideCoins: false, photos: true, offers: true });
    expect((await feed()).children).toHaveLength(2);
  });
});
