import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { hashTvCode } from './lib/tabletAccess.js';
import { createKit, seedFamily, type Kit } from './test/kit.js';

/** FAMIVERSE TV arrêtée par Papa le 20 déc. 2026 (« jusqu'à nouvel ordre ») : seule la tablette reste. */
let kit: Kit;
let f: Awaited<ReturnType<typeof seedFamily>>;
const call = (m: string, url: string, body?: unknown) => kit.call(m, url, { cookie: f.papa, ...(body !== undefined ? { body } : {}) });

beforeAll(async () => {
  kit = await createKit({ tvEnabled: false });
  f = await seedFamily(kit);
}, 60_000);
afterAll(async () => kit.close());

describe('Télé arrêtée : seule la tablette reste', () => {
  it('une télé ne peut plus se relier ni rien afficher ; la tablette, si', async () => {
    expect((await kit.call('POST', '/api/tv/pair/start', { body: { kind: 'tv' } })).status).toBe(410);
    expect((await kit.call('POST', '/api/tv/pair/start', { body: {} })).status).toBe(410);
    expect((await call('POST', '/api/tv/devices', { name: 'Salon' })).status).toBe(410);
    expect((await call('GET', '/api/tv/feed')).status).toBe(410);

    // La tablette se relie toujours par QR code et reçoit son tableau.
    const start = (await kit.call('POST', '/api/tv/pair/start', { body: { kind: 'tablet' } })).json;
    expect((await call('POST', `/api/tv/pair/${start.code}/approve`, { name: 'Tablette' })).status).toBe(200);
    const token = (await kit.call('GET', '/api/tv/pair/status', { headers: { authorization: `Pair ${start.secret}` } })).json.token as string;
    const board = await kit.call('GET', '/api/tablet/board', { headers: { authorization: `TV ${token}`, 'x-famiverse-app': 'tablet/4/1.3.0' } });
    expect(board.status).toBe(200);
    expect((await kit.call('GET', '/api/updates/tablet', { headers: { authorization: `TV ${token}` } })).status).toBe(200);
    expect((await kit.call('GET', '/api/updates/tv', { headers: { authorization: `TV ${token}` } })).status).toBe(410);

    // Une ancienne télé encore reliée est refusée.
    kit.ctx.db.prepare("INSERT INTO tv_device(family_id, name, token_hash, created_by, app_kind) VALUES (1, 'Télé', ?, ?, 'tv')").run(hashTvCode('OLDTVCODE1'), f.papaId);
    expect((await kit.call('GET', '/api/tv/feed', { headers: { authorization: 'TV OLDTVCODE1' } })).status).toBe(410);
    expect((await kit.call('GET', '/api/tablet/board', { headers: { authorization: 'TV OLDTVCODE1' } })).status).toBe(410);

    // La page des parents ne propose plus rien pour la télé.
    const s = (await call('GET', '/api/tv/settings')).json;
    expect(s.tvEnabled).toBe(false);
    expect(Object.keys(s.latest)).not.toContain('tv');
  });
});
