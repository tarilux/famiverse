import fs from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkNewVersions, listVersions, updatesDir } from './lib/appUpdates.js';
import { createKit, seedFamily, type Kit } from './test/kit.js';

let kit: Kit;
let f: Awaited<ReturnType<typeof seedFamily>>;
/* eslint-disable @typescript-eslint/no-explicit-any */
const call = (m: string, url: string, body?: unknown, cookie: string | undefined = f.papa) => kit.call(m, url, { ...(cookie ? { cookie } : {}), ...(body !== undefined ? { body } : {}) });

function drop(kind: 'tv' | 'tablet' | 'mobile', code: number, name: string) {
  const dir = updatesDir(kit.dataDir, kind);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `famiverse-${kind}-${name}.apk`), Buffer.from(`APK ${name}`));
  fs.writeFileSync(path.join(dir, `famiverse-${kind}-${name}.json`), JSON.stringify({ versionCode: code, versionName: name, notes: `Nouveautés ${name}` }));
}

beforeAll(async () => { kit = await createKit(); f = await seedFamily(kit); }, 60_000);
afterAll(async () => kit.close());

describe('Mises à jour des applis télé et tablette', () => {
  it('dossier updates : version proposée à l’écran, téléchargement, notification des parents une fois, 2 versions gardées', async () => {
    const code = (await call('POST', '/api/tv/devices', { name: 'Salon' })).json.code as string;
    const box = (url: string, app = 'tv/2/1.1.0') => kit.call('GET', url, { headers: { authorization: `TV ${code}`, 'x-famiverse-app': app } });

    // Rien dans le dossier : rien à proposer.
    expect((await box('/api/tv/feed')).json.appUpdate).toBeNull();
    expect((await box('/api/updates/tv')).json.latest).toBeNull();
    expect((await box('/api/updates/tv/apk')).status).toBe(404);

    drop('tv', 2, '1.1.0');
    expect(checkNewVersions(kit.ctx.db, kit.dataDir)).toBe(1);
    expect((await box('/api/tv/feed')).json.appUpdate).toBeNull(); // déjà à jour

    drop('tv', 3, '1.2.0');
    expect(checkNewVersions(kit.ctx.db, kit.dataDir)).toBe(1);
    expect(checkNewVersions(kit.ctx.db, kit.dataDir)).toBe(0); // une seule notification par version
    const notifs = (await call('GET', '/api/notifications')).json;
    expect(JSON.stringify(notifs)).toContain('app_update');
    expect(JSON.stringify((await call('GET', '/api/notifications', undefined, f.lina)).json)).not.toContain('app_update');

    expect((await box('/api/tv/feed')).json.appUpdate).toEqual({ versionCode: 3, versionName: '1.2.0' });
    const latest = (await box('/api/updates/tv')).json.latest;
    expect(latest).toMatchObject({ versionCode: 3, versionName: '1.2.0', notes: 'Nouveautés 1.2.0', url: '/api/updates/tv/apk', size: 9 });
    const apk = await kit.app.inject({ method: 'GET', url: '/api/updates/tv/apk', headers: { authorization: `TV ${code}` } });
    expect(apk.statusCode).toBe(200);
    expect(apk.body).toBe('APK 1.2.0');
    expect(apk.headers['content-type']).toBe('application/vnd.android.package-archive');

    // Sans code de box : refusé. Type inconnu : refusé.
    expect((await kit.call('GET', '/api/updates/tv/apk')).status).toBe(401);
    expect((await box('/api/updates/phone')).status).toBe(400);

    // La page 📺 Télé montre la version de chaque écran et la dernière version.
    const s = (await call('GET', '/api/tv/settings')).json;
    expect(s.latest.tv).toMatchObject({ versionName: '1.2.0' });
    expect(s.latest.tablet).toBeNull();
    expect(s.devices[0].app).toEqual({ kind: 'tv', versionCode: 2, versionName: '1.1.0' });

    // Troisième version : la plus ancienne est effacée.
    drop('tv', 4, '1.3.0');
    checkNewVersions(kit.ctx.db, kit.dataDir);
    expect(listVersions(kit.dataDir, 'tv').map((v) => v.versionName)).toEqual(['1.3.0', '1.2.0']);
    expect(fs.existsSync(path.join(updatesDir(kit.dataDir, 'tv'), 'famiverse-tv-1.1.0.apk'))).toBe(false);
  });

  it('appli mobile : pour toute personne connectée (parent ou enfant), refusée sans connexion', async () => {
    expect((await call('GET', '/api/updates/mobile')).json.latest).toBeNull();
    drop('mobile', 1, '1.0.0');
    expect((await kit.call('GET', '/api/updates/mobile')).status).toBe(401);
    expect((await kit.call('GET', '/api/updates/mobile/apk')).status).toBe(401);
    for (const who of [f.papa, f.lina]) {
      expect((await call('GET', '/api/updates/mobile', undefined, who)).json.latest).toMatchObject({ versionCode: 1, versionName: '1.0.0', url: '/api/updates/mobile/apk' });
      const apk = await kit.app.inject({ method: 'GET', url: '/api/updates/mobile/apk', headers: { cookie: who } });
      expect(apk.statusCode).toBe(200);
      expect(apk.body).toBe('APK 1.0.0');
    }
    // Un code de box ne suffit pas pour l'appli mobile ; une session ne suffit pas pour l'appli télé.
    const code = (await call('POST', '/api/tv/devices', { name: 'Chambre' })).json.code as string;
    expect((await kit.call('GET', '/api/updates/mobile', { headers: { authorization: `TV ${code}` } })).status).toBe(401);
    expect((await call('GET', '/api/updates/tv')).status).toBe(401);
    expect(checkNewVersions(kit.ctx.db, kit.dataDir)).toBe(1);
  });
});
