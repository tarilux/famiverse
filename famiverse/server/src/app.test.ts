import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from './app.js';
import { loadConfig } from './config.js';
import { ageOn } from './lib/age.js';

let app: FastifyInstance;
let dataDir: string;
const HOST = 'famiverse.test';

function cookieFrom(res: { headers: Record<string, unknown> }): string {
  const raw = res.headers['set-cookie'];
  const list = Array.isArray(raw) ? raw : [raw];
  const c = list.find((x) => typeof x === 'string' && x.startsWith('fv_session=')) as string | undefined;
  if (!c) throw new Error('pas de cookie de session');
  return c.split(';')[0];
}

async function call(method: string, url: string, opts: { cookie?: string; body?: unknown; headers?: Record<string, string>; payload?: Buffer } = {}) {
  const res = await app.inject({
    method: method as 'GET', url,
    headers: { host: HOST, ...(opts.cookie ? { cookie: opts.cookie } : {}), ...(opts.headers ?? {}) },
    ...(opts.payload ? { payload: opts.payload } : opts.body !== undefined ? { payload: opts.body as object } : {}),
  });
  return { status: res.statusCode, json: res.body ? safeJson(res.body) : null, raw: res.body, res };
}
const safeJson = (s: string) => { try { return JSON.parse(s); } catch { return null; } };

function multipart(filename: string, content: Buffer) {
  const boundary = '----famiverse' + Date.now();
  const payload = Buffer.concat([
    Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${filename}"\r\nContent-Type: application/octet-stream\r\n\r\n`),
    content,
    Buffer.from(`\r\n--${boundary}--\r\n`),
  ]);
  return { payload, headers: { 'content-type': `multipart/form-data; boundary=${boundary}` } };
}
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64, 1)]);

function birthDateForAge(age: number): string {
  const d = new Date();
  return `${d.getUTCFullYear() - age}-01-01`;
}

let parent = '';
let linaId = 0, adamId = 0;
let lina = '', adam = '';

beforeAll(async () => {
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'famiverse-test-'));
  app = await buildApp({ ...loadConfig({}), dataDir }, { logger: false });
});
afterAll(async () => {
  await app.close();
  fs.rmSync(dataDir, { recursive: true, force: true });
});

describe('Démarrage et configuration initiale', () => {
  it('répond au contrôle de santé', async () => {
    const r = await call('GET', '/api/health');
    expect(r.status).toBe(200);
    expect(r.json.status).toBe('ok');
  });

  it('signale que la configuration initiale est nécessaire', async () => {
    expect((await call('GET', '/api/setup/status')).json.needsSetup).toBe(true);
  });

  it('refuse un code parent trop facile', async () => {
    const r = await call('POST', '/api/setup', { body: { familyName: 'Famille', parentFirstName: 'Papa', pin: '1234' } });
    expect(r.status).toBe(400);
    expect(r.json.error.code).toBe('pin.too_weak');
  });

  it('crée la famille et le parent, et ouvre la session', async () => {
    const r = await call('POST', '/api/setup', { body: { familyName: 'Famille Test', parentFirstName: 'Papa', pin: '274819' } });
    expect(r.status).toBe(201);
    parent = cookieFrom(r.res);
    expect(r.json.user.role).toBe('parent');
  });

  it('refuse une deuxième configuration initiale', async () => {
    const r = await call('POST', '/api/setup', { body: { familyName: 'Pirate', parentFirstName: 'X', pin: '583920' } });
    expect(r.status).toBe(409);
  });
});

describe('Profils enfants (parent)', () => {
  it('crée deux enfants', async () => {
    const a = await call('POST', '/api/children', { cookie: parent, body: { firstName: 'Lina', birthDate: birthDateForAge(7), pin: '1111' } });
    const b = await call('POST', '/api/children', { cookie: parent, body: { firstName: 'Adam', birthDate: birthDateForAge(12), pin: '2222', locale: 'ar' } });
    expect(a.status).toBe(201);
    expect(b.status).toBe(201);
    linaId = a.json.child.id; adamId = b.json.child.id;
    expect(a.json.child.ageBand).toBe('young_adventurer');
    expect(b.json.child.ageBand).toBe('great_strategist');
    expect(a.json.child.balance).toEqual({ xp: 0, coins: 0 });
    expect(a.json.child.level.number).toBe(1);
  });

  it('refuse un code non numérique ou trop court', async () => {
    const r = await call('POST', '/api/children', { cookie: parent, body: { firstName: 'X', birthDate: '2018-01-01', pin: '12a' } });
    expect(r.status).toBe(400);
  });

  it('permet de changer le profil de maturité sans toucher la date de naissance', async () => {
    const r = await call('PATCH', `/api/children/${linaId}`, { cookie: parent, body: { ageBandOverride: 'confirmed_explorer' } });
    expect(r.json.child.ageBand).toBe('confirmed_explorer');
    expect(r.json.child.ageBandAuto).toBe('young_adventurer');
    await call('PATCH', `/api/children/${linaId}`, { cookie: parent, body: { ageBandOverride: null } });
  });

  it("n'expose jamais les codes ni leurs empreintes", async () => {
    for (const url of ['/api/auth/profiles', '/api/children', `/api/children/${linaId}`, '/api/auth/me']) {
      const r = await call('GET', url, { cookie: parent });
      expect(r.raw).not.toMatch(/pin_hash|\$scrypt|pinHash/);
    }
  });
});

describe('Connexion par code', () => {
  it('liste les profils actifs sur l’écran de connexion', async () => {
    const r = await call('GET', '/api/auth/profiles');
    expect(r.json.profiles.map((p: { firstName: string }) => p.firstName).sort()).toEqual(['Adam', 'Lina', 'Papa']);
  });

  it('refuse un mauvais code et indique les essais restants', async () => {
    const r = await call('POST', '/api/auth/login', { body: { userId: linaId, pin: '9999' } });
    expect(r.status).toBe(401);
    expect(r.json.error.details.remainingBeforeLock).toBe(4);
  });

  it('accepte le bon code et remet le compteur à zéro', async () => {
    const r = await call('POST', '/api/auth/login', { body: { userId: linaId, pin: '1111' } });
    expect(r.status).toBe(200);
    lina = cookieFrom(r.res);
    const r2 = await call('POST', '/api/auth/login', { body: { userId: adamId, pin: '2222' } });
    adam = cookieFrom(r2.res);
  });

  it('bloque le profil après 5 erreurs, même avec le bon code ensuite', async () => {
    for (let i = 0; i < 5; i++) await call('POST', '/api/auth/login', { body: { userId: adamId, pin: '0000' } });
    const r = await call('POST', '/api/auth/login', { body: { userId: adamId, pin: '2222' } });
    expect(r.status).toBe(423);
    expect(r.json.error.details.retryAfterSec).toBeGreaterThan(0);
  });

  it('le parent débloque en réinitialisant le code', async () => {
    expect((await call('POST', `/api/children/${adamId}/reset-pin`, { cookie: parent, body: { pin: '3333' } })).status).toBe(200);
    // La réinitialisation déconnecte les sessions existantes de l'enfant
    expect((await call('GET', '/api/auth/me', { cookie: adam })).status).toBe(401);
    const r = await call('POST', '/api/auth/login', { body: { userId: adamId, pin: '3333' } });
    expect(r.status).toBe(200);
    adam = cookieFrom(r.res);
  });

  it('refuse les requêtes sans session', async () => {
    expect((await call('GET', '/api/auth/me')).status).toBe(401);
    expect((await call('GET', '/api/children')).status).toBe(401);
    expect((await call('GET', '/api/auth/me', { cookie: 'fv_session=faux' })).status).toBe(401);
  });

  it('la déconnexion invalide la session', async () => {
    const r = await call('POST', '/api/auth/login', { body: { userId: linaId, pin: '1111' } });
    const c = cookieFrom(r.res);
    await call('POST', '/api/auth/logout', { cookie: c });
    expect((await call('GET', '/api/auth/me', { cookie: c })).status).toBe(401);
  });
});

describe('Cloisonnement des enfants (sécurité)', () => {
  it("un enfant voit son propre profil", async () => {
    const r = await call('GET', `/api/children/${linaId}`, { cookie: lina });
    expect(r.status).toBe(200);
    expect(r.json.child.firstName).toBe('Lina');
  });

  it("un enfant ne peut pas consulter le profil d'un autre enfant", async () => {
    expect((await call('GET', `/api/children/${adamId}`, { cookie: lina })).status).toBe(404);
  });

  it("un enfant n'accède pas à la liste ni à l'administration des profils", async () => {
    expect((await call('GET', '/api/children', { cookie: lina })).status).toBe(403);
    expect((await call('POST', '/api/children', { cookie: lina, body: { firstName: 'X', birthDate: '2018-01-01', pin: '1234' } })).status).toBe(403);
    expect((await call('PATCH', `/api/children/${linaId}`, { cookie: lina, body: { firstName: 'Reine' } })).status).toBe(403);
    expect((await call('POST', `/api/children/${adamId}/reset-pin`, { cookie: lina, body: { pin: '1234' } })).status).toBe(403);
    expect((await call('PUT', `/api/children/${linaId}/permissions`, { cookie: lina, body: { permissions: { 'pin.change': true } } })).status).toBe(403);
    expect((await call('PATCH', '/api/family', { cookie: lina, body: { name: 'X' } })).status).toBe(403);
  });

  it('thème : chacun choisit le sien (automatique par défaut), gardé sur son profil', async () => {
    expect((await call('GET', '/api/auth/me', { cookie: lina })).json.user.displayPrefs.theme).toBeUndefined(); // = automatique
    const r = await call('PATCH', '/api/me', { cookie: lina, body: { displayPrefs: { theme: 'light' } } });
    expect(r.status).toBe(200);
    expect(r.json.user.displayPrefs.theme).toBe('light');
    expect((await call('GET', '/api/auth/me', { cookie: lina })).json.user.displayPrefs.theme).toBe('light');
    expect((await call('PATCH', '/api/me', { cookie: lina, body: { displayPrefs: { theme: 'rose' } } })).status).toBe(400);
    expect((await call('PATCH', '/api/me', { cookie: lina, body: { displayPrefs: { theme: 'auto' } } })).json.user.displayPrefs.theme).toBe('auto');
  });

  it('un enfant ne peut pas modifier ses champs réservés via son profil', async () => {
    const r = await call('PATCH', '/api/me', { cookie: lina, body: { firstName: 'Reine' } });
    expect(r.status).toBe(400);
    const r2 = await call('PATCH', '/api/me', { cookie: lina, body: { ageBandOverride: 'young_adult' } });
    expect(r2.status).toBe(400);
  });

  it("refuse une requête envoyée depuis un autre site", async () => {
    const r = await call('PATCH', '/api/me', { cookie: lina, body: { locale: 'ar' }, headers: { origin: 'http://pirate.example' } });
    expect(r.status).toBe(403);
  });
});

describe("Ce que l'enfant peut faire lui-même", () => {
  it('choisit un avatar et sa langue', async () => {
    const r = await call('PATCH', '/api/me', { cookie: lina, body: { avatarKey: 'unicorn', locale: 'ar' } });
    expect(r.status).toBe(200);
    expect(r.json.user.avatarKey).toBe('unicorn');
    expect(r.json.user.locale).toBe('ar');
  });

  it('change son code en donnant l’ancien', async () => {
    expect((await call('POST', '/api/me/pin', { cookie: lina, body: { currentPin: '0000', newPin: '4321' } })).json.error.code).toBe('pin.current_invalid');
    expect((await call('POST', '/api/me/pin', { cookie: lina, body: { currentPin: '1111', newPin: '4321' } })).status).toBe(200);
    expect((await call('POST', '/api/auth/login', { body: { userId: linaId, pin: '4321' } })).status).toBe(200);
  });

  it("respecte les permissions fixées par le parent", async () => {
    await call('PUT', `/api/children/${linaId}/permissions`, { cookie: parent, body: { permissions: { 'avatar.change': false } } });
    const r = await call('PATCH', '/api/me', { cookie: lina, body: { avatarKey: 'dragon' } });
    expect(r.status).toBe(403);
    expect(r.json.error.code).toBe('permission.denied');
    await call('PUT', `/api/children/${linaId}/permissions`, { cookie: parent, body: { permissions: { 'avatar.change': true } } });
  });

  it('importe, recadre et remplace sa photo', async () => {
    const up = multipart('moi.png', PNG);
    const r = await call('POST', '/api/me/photo', { cookie: lina, payload: up.payload, headers: up.headers });
    expect(r.status).toBe(200);
    const url1: string = r.json.user.photoUrl;
    const img = await call('GET', url1);
    expect(img.status).toBe(200);
    expect(img.res.headers['content-type']).toBe('image/png');

    const crop = await call('PATCH', '/api/me', { cookie: lina, body: { photoCrop: { x: 30, y: 60, zoom: 1.5 } } });
    expect(crop.json.user.photoCrop).toEqual({ x: 30, y: 60, zoom: 1.5 });

    const up2 = multipart('moi2.png', PNG);
    const r2 = await call('POST', '/api/me/photo', { cookie: lina, payload: up2.payload, headers: up2.headers });
    expect(r2.json.user.photoUrl).not.toBe(url1);
    expect(fs.readdirSync(path.join(dataDir, 'uploads', 'photos')).length).toBe(1); // l'ancienne a été remplacée
  });

  it('refuse un fichier qui n’est pas une image', async () => {
    const up = multipart('virus.png', Buffer.from('<script>alert(1)</script>'));
    const r = await call('POST', '/api/me/photo', { cookie: lina, payload: up.payload, headers: up.headers });
    expect(r.status).toBe(400);
    expect(r.json.error.code).toBe('photo.invalid_format');
  });
});

describe('Désactivation et archivage', () => {
  it("archive un enfant : il ne peut plus se connecter, mais rien n'est effacé", async () => {
    const r = await call('POST', `/api/children/${adamId}/status`, { cookie: parent, body: { status: 'archived' } });
    expect(r.json.child.status).toBe('archived');
    expect(r.json.child.archivedAt).toBeTruthy();
    expect((await call('GET', '/api/auth/me', { cookie: adam })).status).toBe(401);
    expect((await call('POST', '/api/auth/login', { body: { userId: adamId, pin: '3333' } })).status).toBe(401);
    const list = await call('GET', '/api/children', { cookie: parent });
    expect(list.json.children.map((c: { id: number }) => c.id)).not.toContain(adamId);
    const all = await call('GET', '/api/children?includeArchived=1', { cookie: parent });
    expect(all.json.children.map((c: { id: number }) => c.id)).toContain(adamId);
  });

  it('réactive un enfant archivé', async () => {
    await call('POST', `/api/children/${adamId}/status`, { cookie: parent, body: { status: 'active' } });
    expect((await call('POST', '/api/auth/login', { body: { userId: adamId, pin: '3333' } })).status).toBe(200);
  });
});

describe('Robustesse', () => {
  it('redémarre sur les mêmes données sans réappliquer les migrations', async () => {
    const app2 = await buildApp({ ...loadConfig({}), dataDir }, { logger: false });
    const r = await app2.inject({ method: 'GET', url: '/api/setup/status' });
    expect(JSON.parse(r.body).needsSetup).toBe(false);
    await app2.close();
  });

  it("le journal d'activité a enregistré les opérations importantes", async () => {
    const Database = (await import('better-sqlite3')).default;
    const db = new Database(path.join(dataDir, 'famiverse.db'), { readonly: true });
    const actions = (db.prepare('SELECT DISTINCT action FROM audit_log').all() as { action: string }[]).map((r) => r.action);
    db.close();
    for (const a of ['setup.complete', 'child.create', 'auth.login', 'auth.locked', 'pin.reset', 'pin.change', 'child.archived', 'photo.replace']) {
      expect(actions).toContain(a);
    }
  });

  it("calcule l'âge correctement, anniversaire compris", () => {
    expect(ageOn('2018-12-03', '2026-12-02')).toBe(7);
    expect(ageOn('2018-12-03', '2026-12-03')).toBe(8);
    expect(ageOn('2016-02-29', '2027-02-28')).toBe(10);
    expect(ageOn('2016-02-29', '2027-03-01')).toBe(11);
  });
});
