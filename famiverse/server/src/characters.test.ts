import fs from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { characterFiles, openSeasons, runCharacters, syncItems } from './lib/character/index.js';
import { engine } from './lib/character/engine.js';
import { todayIn } from './lib/age.js';
import { missionTicket } from './lib/print/tickets.js';
import { DEFAULT_SETTINGS, renderTicket } from './lib/print/render.js';
import { createKit, HOST, seedFamily, type Kit } from './test/kit.js';

let kit: Kit, f: Awaited<ReturnType<typeof seedFamily>>;
beforeAll(async () => { kit = await createKit(); f = await seedFamily(kit); });
afterAll(() => kit.close());

const put = (cookie: string, c: Record<string, unknown>) => kit.call('PUT', '/api/me/character', { cookie, body: { character: c } });
const get = async (cookie: string) => (await kit.call('GET', '/api/me/character', { cookie })).json;
const give = (id: number, b: { coins?: number; xp?: number }, direction = 'credit') => kit.call('POST', `/api/children/${id}/adjustments`, { cookie: f.papa, body: { direction, reason: 'essai', ...b } });

describe('moteur de dessin', () => {
  it('les deux copies du moteur (serveur et écran) sont identiques', () => {
    const web = path.resolve('../web/src/character/engine.ts');
    if (!fs.existsSync(web)) return;
    expect(fs.readFileSync(web, 'utf8')).toBe(fs.readFileSync('src/lib/character/engine.ts', 'utf8'));
  });
  it('dessine toutes les pièces, toutes les vues, sans valeur cassée ; les pièces à gagner existent au catalogue', () => {
    for (const [k, list] of Object.entries(engine.catalog)) for (const o of list) for (const view of ['face', 'gauche', 'dos'] as const) for (const mode of [undefined, 'ticket'] as const) {
      const svg = engine.render({ ...engine.DEFAULT, [k]: o[0] }, { view, mode, bg: true });
      expect(/NaN|undefined|Infinity/.test(svg), `${k}:${o[0]}`).toBe(false);
    }
    for (const key of Object.keys(engine.locks)) { const [k, v] = key.split(':'); expect(engine.catalog[k].some((o) => o[0] === v), key).toBe(true); }
  });
  it('le départ et les personnages au hasard sont toujours gratuits', () => {
    for (const b of engine.BASES) expect(engine.lockedIn({ ...engine.DEFAULT, ...b.c })).toEqual([]);
    for (let i = 0; i < 300; i++) expect(engine.lockedIn(engine.random())).toEqual([]);
  });
  it('une valeur inconnue ou dangereuse est remplacée, jamais recopiée dans l’image', () => {
    expect(engine.clean({ skin: '"><script>', hair: 'x', bg: '__proto__', extra: 1 })).toEqual(engine.clean({}));
    expect(engine.render({ skin: '"/><script>alert(1)</script>' })).not.toContain('script');
  });
});

describe('personnage', () => {
  it('se crée, remplace le visage partout, puis laisse revenir à l’ancien avatar', async () => {
    await kit.call('PATCH', '/api/me', { cookie: f.adam, body: { avatarKey: 'fox' } });
    expect((await get(f.adam)).character).toBeNull();
    const r = await put(f.adam, { ...engine.DEFAULT, hair: 'pics' });
    expect(r.status).toBe(200);
    expect(r.json.user.photoUrl).toMatch(new RegExp(`^/api/users/${f.adamId}/character\\?v=`));
    expect(r.json.user.avatarKey).toBe('fox'); // jamais effacé
    const login = (await kit.call('GET', '/api/auth/profiles')).json.profiles.find((p: { id: number }) => p.id === f.adamId);
    expect(login.photoUrl).toBe(r.json.user.photoUrl);
    const sib = (await kit.call('GET', '/api/delegations', { cookie: f.lina })).json.siblings[0];
    expect(sib.photoUrl).toBe(r.json.user.photoUrl);
    const img = await kit.app.inject({ method: 'GET', url: r.json.user.photoUrl, headers: { host: HOST } });
    expect(img.statusCode).toBe(200);
    expect(img.headers['content-type']).toBe('image/webp');
    expect(img.rawPayload.subarray(8, 12).toString()).toBe('WEBP');
    const off = await kit.call('POST', '/api/me/character/show', { cookie: f.adam, body: { show: false } });
    expect(off.json.user.photoUrl).toBeNull();
    expect((await get(f.adam)).character.hair).toBe('pics'); // gardé
    const on = await kit.call('POST', '/api/me/character/show', { cookie: f.adam, body: { show: true } });
    expect(on.json.user.photoUrl).toBe(r.json.user.photoUrl);
  });

  it('garde les derniers personnages, sans doublon, et permet d’en retirer un', async () => {
    for (const hair of ['long', 'afro', 'long']) await put(f.adam, { ...engine.DEFAULT, hair });
    expect((await get(f.adam)).saved.map((c: { hair: string }) => c.hair)).toEqual(['long', 'afro', 'pics']);
    const r = await kit.call('DELETE', '/api/me/character/saved/1', { cookie: f.adam });
    expect(r.json.saved.map((c: { hair: string }) => c.hair)).toEqual(['long', 'pics']);
  });

  it('refuse une pièce pas encore gagnée, l’ouvre avec le niveau, et ne la reprend jamais', async () => {
    const no = await put(f.lina, { ...engine.DEFAULT, hat: 'casque' });
    expect(no.status).toBe(403);
    expect(no.json.error.code).toBe('character.locked');
    await give(f.linaId, { xp: 120 });
    expect((await put(f.lina, { ...engine.DEFAULT, hat: 'casque' })).status).toBe(200);
    await give(f.linaId, { xp: 120 }, 'debit');
    const s = await get(f.lina);
    expect(s.level).toBe(1);
    expect(s.owned).toContain('hat:casque');
  });

  it('achète un accessoire une seule fois, avec ses propres pièces disponibles', async () => {
    const buy = (item: string) => kit.call('POST', '/api/me/character/buy', { cookie: f.lina, body: { item } });
    const poor = await buy('hat:chat');
    expect(poor.status).toBe(409);
    expect(poor.json.error.code).toBe('balance.insufficient');
    await give(f.linaId, { coins: 45 });
    const ok = await buy('hat:chat');
    expect(ok.json.state.coins).toBe(35);
    expect(ok.json.state.owned).toContain('hat:chat');
    expect((await buy('hat:chat')).json.error.code).toBe('character.already_owned');
    expect((await buy('hat:couronne')).status).toBe(400);
    expect((await buy('constructor')).status).toBe(400);
    expect((await buy('hand:baguette')).json.state.coins).toBe(5);
    const last = (await kit.call('GET', '/api/ledger?currency=coins', { cookie: f.lina })).json.entries[0];
    expect(last).toMatchObject({ direction: 'debit', amount: 30, reason: 'character' });
  });

  it('un badge ouvre sa pièce', () => {
    const { db } = kit.ctx;
    expect(syncItems(db, f.linaId).has('neck:medaille')).toBe(false);
    db.prepare("INSERT INTO child_badge(child_id, badge_id) SELECT ?, id FROM badge WHERE code = 'missions_100'").run(f.linaId);
    expect(syncItems(db, f.linaId).has('neck:medaille')).toBe(true);
  });

  it('collections : anniversaire le jour même ; Fêtes ouvertes par un parent, pièces gardées après', async () => {
    const { db } = kit.ctx, today = todayIn('Africa/Casablanca');
    expect(openSeasons(db, { family_id: 1, birth_date: `2015${today.slice(4)}` })).toContain('anniversaire');
    expect(openSeasons(db, { family_id: 1, birth_date: null })).not.toContain('anniversaire');
    expect(syncItems(db, f.adamId).has('hand:lanterne')).toBe(false);
    expect((await kit.call('PUT', '/api/family/character-fetes', { cookie: f.adam, body: { until: today } })).status).toBe(403);
    expect((await kit.call('PUT', '/api/family/character-fetes', { cookie: f.papa, body: { until: '2020-01-01' } })).status).toBe(400);
    expect((await kit.call('PUT', '/api/family/character-fetes', { cookie: f.papa, body: { until: today } })).json.fetesUntil).toBe(today);
    runCharacters(db);
    await kit.call('PUT', '/api/family/character-fetes', { cookie: f.papa, body: { until: null } });
    expect((await get(f.adam)).fetesUntil).toBeNull();
    expect((await get(f.adam)).owned).toContain('hand:lanterne');
  });

  it('un parent a toutes les pièces ; un enfant sans autorisation ne change rien', async () => {
    expect((await put(f.papa, { ...engine.DEFAULT, top: 'etoilee', bag: 'ailes' })).status).toBe(200);
    expect((await kit.call('POST', '/api/me/character/buy', { cookie: f.papa, body: { item: 'hat:chat' } })).status).toBe(403);
    await kit.call('PUT', `/api/children/${f.adamId}/permissions`, { cookie: f.papa, body: { permissions: { 'avatar.change': false } } });
    expect((await put(f.adam, engine.DEFAULT)).status).toBe(403);
    expect((await kit.call('POST', '/api/me/character/buy', { cookie: f.adam, body: { item: 'hat:chat' } })).status).toBe(403);
    expect((await kit.call('GET', '/api/me/character')).status).toBe(401);
  });

  it('le ticket de missions montre le personnage affiché, et sort quand même sans son image', async () => {
    const { db } = kit.ctx, opts = { dataDir: kit.dataDir }, height = () => renderTicket(missionTicket(db, f.linaId, opts), DEFAULT_SETTINGS).height;
    const json = (db.prepare('SELECT character FROM user WHERE id = ?').get(f.linaId) as { character: string }).character;
    await characterFiles(kit.dataDir, json);
    const withIt = height();
    await kit.call('POST', '/api/me/character/show', { cookie: f.lina, body: { show: false } });
    expect(withIt - height()).toBe(212);
    await kit.call('POST', '/api/me/character/show', { cookie: f.lina, body: { show: true } });
    fs.rmSync(path.join(kit.dataDir, 'character-cache'), { recursive: true });
    expect(withIt - height()).toBe(212);
  });
});
