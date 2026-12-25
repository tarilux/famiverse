// Outils partagés par les tests automatiques (non inclus dans l'application).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../app.js';
import { loadConfig, type Config } from '../config.js';
import type { AppContext } from '../app.js';

export const HOST = 'famiverse.test';

export interface Kit {
  app: FastifyInstance;
  ctx: AppContext;
  dataDir: string;
  call: (method: string, url: string, opts?: { cookie?: string; body?: unknown; headers?: Record<string, string> }) =>
    Promise<{ status: number; json: any; raw: string }>; // eslint-disable-line @typescript-eslint/no-explicit-any
  login: (userId: number, pin: string) => Promise<string>;
  close: () => Promise<void>;
}

export async function createKit(over: Partial<Config> = {}): Promise<Kit> {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'famiverse-test-'));
  const app = await buildApp({ ...loadConfig({}), dataDir, printerDevice: `file:${path.join(dataDir, 'printer')}`, backgroundJobs: false, tvEnabled: true, mealsEnabled: true, ...over }, { logger: false });
  const call: Kit['call'] = async (method, url, opts = {}) => {
    const res = await app.inject({
      method: method as 'GET', url,
      headers: { host: HOST, ...(opts.cookie ? { cookie: opts.cookie } : {}), ...(opts.headers ?? {}) },
      ...(opts.body !== undefined ? { payload: opts.body as object } : {}),
    });
    let json = null;
    try { json = JSON.parse(res.body); } catch { /* pas du JSON */ }
    return { status: res.statusCode, json, raw: res.body };
  };
  const cookieOf = (raw: unknown) => {
    const list = Array.isArray(raw) ? raw : [raw];
    const c = list.find((x) => typeof x === 'string' && x.startsWith('fv_session=')) as string;
    return c.split(';')[0];
  };
  const login = async (userId: number, pin: string) => {
    const res = await app.inject({ method: 'POST', url: '/api/auth/login', headers: { host: HOST }, payload: { userId, pin } });
    if (res.statusCode !== 200) throw new Error(`connexion impossible (${res.statusCode}) ${res.body}`);
    return cookieOf(res.headers['set-cookie']);
  };
  return {
    app, ctx: (app as unknown as { famiverse: AppContext }).famiverse, dataDir, call, login,
    close: async () => { await app.close(); fs.rmSync(dataDir, { recursive: true, force: true }); },
  };
}

/** Famille de test : Papa (super admin), deux enfants. */
export async function seedFamily(kit: Kit) {
  const s = await kit.app.inject({ method: 'POST', url: '/api/setup', headers: { host: HOST }, payload: { familyName: 'Test', parentFirstName: 'Papa', pin: '274819' } });
  const papaId = JSON.parse(s.body).user.id as number;
  const papa = await kit.login(papaId, '274819');
  const year = new Date().getUTCFullYear();
  const a = await kit.call('POST', '/api/children', { cookie: papa, body: { firstName: 'Lina', birthDate: `${year - 4}-01-01`, pin: '1111' } });
  const b = await kit.call('POST', '/api/children', { cookie: papa, body: { firstName: 'Adam', birthDate: `${year - 11}-01-01`, pin: '2222' } });
  const linaId = a.json.child.id as number, adamId = b.json.child.id as number;
  return { papaId, papa, linaId, adamId, lina: await kit.login(linaId, '1111'), adam: await kit.login(adamId, '2222') };
}
