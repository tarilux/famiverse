import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createKit, seedFamily, type Kit } from './test/kit.js';

let kit: Kit;
let f: Awaited<ReturnType<typeof seedFamily>>;
let mamanId = 0;
let maman = '';

beforeAll(async () => { kit = await createKit(); f = await seedFamily(kit); });
afterAll(async () => kit.close());

describe('Rôles parents : Papa super administrateur, Maman administratrice', () => {
  it('le parent créé au démarrage est super administrateur', async () => {
    expect((await kit.call('GET', '/api/auth/me', { cookie: f.papa })).json.user.adminLevel).toBe('super_admin');
  });

  it('Papa ajoute Maman comme administratrice (code trop facile refusé)', async () => {
    expect((await kit.call('POST', '/api/parents', { cookie: f.papa, body: { firstName: 'Maman', pin: '0000' } })).json.error.code).toBe('pin.too_weak');
    const r = await kit.call('POST', '/api/parents', { cookie: f.papa, body: { firstName: 'Maman', pin: '615283', locale: 'ar' } });
    expect(r.status).toBe(201);
    expect(r.json.parent.adminLevel).toBe('admin');
    mamanId = r.json.parent.id;
    maman = await kit.login(mamanId, '615283');
  });

  it("Maman gère la famille au quotidien : enfants, missions, validation", async () => {
    const c = await kit.call('POST', '/api/children', { cookie: maman, body: { firstName: 'Sara', birthDate: '2017-04-04', pin: '3333' } });
    expect(c.status).toBe(201);
    const today = (await kit.call('GET', '/api/occurrences', { cookie: maman })).json.today;
    const t = await kit.call('POST', '/api/tasks', { cookie: maman, body: { title: { ar: 'قراءة' }, coins: 5, xp: 5, startDate: today, childIds: [c.json.child.id] } });
    expect(t.status).toBe(201);
    const o = (await kit.call('GET', '/api/occurrences', { cookie: maman })).json.occurrences[0];
    expect((await kit.call('POST', '/api/occurrences/validate', { cookie: maman, body: { ids: [o.id] } })).status).toBe(200);
  });

  it("Maman ne peut pas gérer les comptes parents", async () => {
    expect((await kit.call('POST', '/api/parents', { cookie: maman, body: { firstName: 'X', pin: '615284' } })).json.error.code).toBe('auth.super_admin_only');
    expect((await kit.call('POST', `/api/parents/${f.papaId}/reset-pin`, { cookie: maman, body: { pin: '615284' } })).status).toBe(403);
    expect((await kit.call('POST', `/api/parents/${f.papaId}/status`, { cookie: maman, body: { status: 'disabled' } })).status).toBe(403);
  });

  it('Papa ne peut pas se gérer lui-même par cette voie (il passe par « Mon profil »)', async () => {
    expect((await kit.call('POST', `/api/parents/${f.papaId}/status`, { cookie: f.papa, body: { status: 'disabled' } })).json.error.code).toBe('parent.use_own_profile');
  });

  it('Papa réinitialise le code de Maman : ses appareils sont déconnectés', async () => {
    expect((await kit.call('POST', `/api/parents/${mamanId}/reset-pin`, { cookie: f.papa, body: { pin: '719264' } })).status).toBe(200);
    expect((await kit.call('GET', '/api/auth/me', { cookie: maman })).status).toBe(401);
    maman = await kit.login(mamanId, '719264');
  });

  it('les enfants ne voient pas la gestion des parents', async () => {
    expect((await kit.call('GET', '/api/parents', { cookie: f.lina })).status).toBe(403);
  });

  it("l'écran de connexion montre Papa en premier, puis Maman", async () => {
    const p = (await kit.call('GET', '/api/auth/profiles')).json.profiles.filter((x: { role: string }) => x.role === 'parent');
    expect(p.map((x: { firstName: string; adminLevel: string }) => [x.firstName, x.adminLevel])).toEqual([['Papa', 'super_admin'], ['Maman', 'admin']]);
  });

  it('Papa peut désactiver puis réactiver Maman', async () => {
    await kit.call('POST', `/api/parents/${mamanId}/status`, { cookie: f.papa, body: { status: 'disabled' } });
    expect((await kit.call('GET', '/api/auth/me', { cookie: maman })).status).toBe(401);
    await kit.call('POST', `/api/parents/${mamanId}/status`, { cookie: f.papa, body: { status: 'active' } });
    expect(await kit.login(mamanId, '719264')).toBeTruthy();
  });
});
