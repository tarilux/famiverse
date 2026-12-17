import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createKit, seedFamily, type Kit } from './test/kit.js';

let kit: Kit;
let f: Awaited<ReturnType<typeof seedFamily>>;
/* eslint-disable @typescript-eslint/no-explicit-any */
const call = (m: string, url: string, body?: unknown, cookie: string = f.papa) => kit.call(m, url, { cookie, ...(body !== undefined ? { body } : {}) });

beforeAll(async () => {
  kit = await createKit();
  f = await seedFamily(kit);
}, 60_000);
afterAll(async () => kit.close());

describe('Prénom en arabe', () => {
  it('réglé par un parent, visible dans la liste des profils, effaçable ; pas par un enfant', async () => {
    expect((await call('PATCH', `/api/children/${f.linaId}`, { firstNameAr: ' لينا ' })).json.child.firstNameAr).toBe('لينا');
    const p = (await kit.call('GET', '/api/auth/profiles')).json.profiles.find((x: any) => x.id === f.linaId);
    expect(p).toMatchObject({ firstName: 'Lina', firstNameAr: 'لينا' });
    expect((await call('PATCH', `/api/children/${f.linaId}`, { firstNameAr: 'x'.repeat(41) })).status).toBe(400);
    expect((await call('PATCH', '/api/me', { firstNameAr: 'آدم' }, f.adam)).status).toBe(400);
    expect((await call('PATCH', `/api/children/${f.adamId}`, { firstNameAr: '' })).json.child.firstNameAr).toBeNull();
  });

  it('télé : les deux versions du prénom ; en mode « arabe seulement », firstName porte la version arabe', async () => {
    const feed = async () => (await call('GET', '/api/tv/feed')).json;
    let lina = (await feed()).children.find((c: any) => c.id === f.linaId);
    expect(lina).toMatchObject({ firstName: 'Lina', firstNameAr: 'لينا' });
    expect((await feed()).children.find((c: any) => c.id === f.adamId)).toMatchObject({ firstName: 'Adam', firstNameAr: 'Adam' });
    expect((await call('PUT', '/api/tv/settings', { language: 'ar' })).status).toBe(200);
    lina = (await feed()).children.find((c: any) => c.id === f.linaId);
    expect(lina).toMatchObject({ firstName: 'لينا', firstNameAr: 'لينا' });
    const bday = (await feed()).birthdays.find((b: any) => b.userId === f.linaId);
    if (bday) expect(bday).toMatchObject({ name: 'لينا', nameAr: 'لينا' });
  });
});
