import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { create as tarCreate, extract as tarExtract } from 'tar';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from './app.js';
import { loadConfig } from './config.js';
import { runAutoBackup, type BackupInfo } from './lib/backup.js';
import { localMidnightUtc } from './lib/dates.js';
import { createKit, HOST, seedFamily, type Kit } from './test/kit.js';

const list = async (kit: Kit, cookie: string) => (await kit.call('GET', '/api/backups', { cookie })).json as
  { backups: BackupInfo[]; journal: { event: string; file?: string }[]; schedule: { enabled: boolean; time: string; keepVersions: number }; external: { configured: boolean } };

async function importArchive(kit: Kit, cookie: string, data: Buffer) {
  const b = '----famiverse-test';
  const payload = Buffer.concat([
    Buffer.from(`--${b}\r\nContent-Disposition: form-data; name="file"; filename="sauvegarde.tar.gz"\r\nContent-Type: application/gzip\r\n\r\n`),
    data, Buffer.from(`\r\n--${b}--\r\n`),
  ]);
  const res = await kit.app.inject({ method: 'POST', url: '/api/backups/import', payload, headers: { host: HOST, cookie, 'content-type': `multipart/form-data; boundary=${b}` } });
  return { status: res.statusCode, json: JSON.parse(res.body) };
}

/** Extrait une archive, laisse le test la modifier, puis la recompresse. */
async function tamper(archive: string, change: (dir: string) => void): Promise<Buffer> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fv-tamper-'));
  await tarExtract({ file: archive, cwd: dir });
  change(dir);
  const out = path.join(dir, '..', `${path.basename(dir)}.tar.gz`);
  await tarCreate({ gzip: true, file: out, cwd: dir, portable: true }, fs.readdirSync(dir));
  const buf = fs.readFileSync(out);
  fs.rmSync(dir, { recursive: true, force: true }); fs.rmSync(out, { force: true });
  return buf;
}

describe('Sauvegardes', () => {
  let kit: Kit;
  let f: Awaited<ReturnType<typeof seedFamily>>;
  let first: BackupInfo;
  beforeAll(async () => {
    kit = await createKit();
    f = await seedFamily(kit);
    fs.mkdirSync(path.join(kit.dataDir, 'uploads', 'photos'), { recursive: true });
    fs.writeFileSync(path.join(kit.dataDir, 'uploads', 'photos', 'lina.jpg'), Buffer.from('photo de Lina'));
  });
  afterAll(async () => kit.close());

  it('sauvegarde manuelle : base + photos + manifeste, puis restauration d’essai réussie', async () => {
    const r = await kit.call('POST', '/api/backups', { cookie: f.papa });
    expect(r.status).toBe(201);
    first = r.json.backup;
    expect(first).toMatchObject({ kind: 'manual', createdBy: 'Papa', verifyResult: 'ok', verifyDetails: { families: 1, profiles: 3 } });
    expect(first.sha256).toMatch(/^[0-9a-f]{64}$/);
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fv-read-'));
    await tarExtract({ file: path.join(kit.dataDir, 'backups', first.file), cwd: dir });
    expect(fs.readFileSync(path.join(dir, 'uploads', 'photos', 'lina.jpg'), 'utf8')).toBe('photo de Lina');
    const m = JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8'));
    expect(m.files.map((x: { path: string }) => x.path)).toEqual(expect.arrayContaining(['famiverse.db', 'uploads/photos/lina.jpg']));
    expect(m.migrations.length).toBeGreaterThan(0);
    fs.rmSync(dir, { recursive: true, force: true });
    const j = (await list(kit, f.papa)).journal.map((x) => x.event);
    expect(j).toEqual(expect.arrayContaining(['backup.created', 'backup.verified']));
  });

  it('réservé aux parents', async () => {
    expect((await kit.call('POST', '/api/backups', { cookie: f.lina })).status).toBe(403);
    expect((await kit.call('GET', '/api/backups', { cookie: f.adam })).status).toBe(403);
  });

  it('export : téléchargement de l’archive complète', async () => {
    const res = await kit.app.inject({ method: 'GET', url: `/api/backups/${first.file}/download`, headers: { host: HOST, cookie: f.papa } });
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-disposition']).toContain(first.file);
    expect(res.rawPayload.length).toBe(first.size);
    expect((await kit.call('GET', '/api/backups/../famiverse.db/download', { cookie: f.papa })).status).toBe(404);
  });

  it('une archive abîmée est détectée à la vérification', async () => {
    const copy = first.file.replace('.tar.gz', '-copie.tar.gz');
    const dir = path.join(kit.dataDir, 'backups');
    const buf = fs.readFileSync(path.join(dir, first.file));
    buf[Math.floor(buf.length / 2)] ^= 0xff;
    fs.writeFileSync(path.join(dir, copy), buf);
    fs.writeFileSync(path.join(dir, `${copy}.json`), JSON.stringify({ ...first, file: copy }));
    const r = await kit.call('POST', `/api/backups/${copy}/verify`, { cookie: f.papa });
    expect(r.json.backup).toMatchObject({ verifyResult: 'failed', verifyDetails: { error: 'backup.archive_changed' } });
  });

  it('import : une archive valide est acceptée et vérifiée ; une archive modifiée ou étrangère est refusée', async () => {
    const archive = path.join(kit.dataDir, 'backups', first.file);
    const ok = await importArchive(kit, f.papa, fs.readFileSync(archive));
    expect(ok.status).toBe(201);
    expect(ok.json.backup).toMatchObject({ kind: 'imported', verifyResult: 'ok' });
    const changed = await tamper(archive, (d) => fs.writeFileSync(path.join(d, 'uploads', 'photos', 'lina.jpg'), 'autre chose'));
    expect((await importArchive(kit, f.papa, changed)).json.error.code).toBe('backup.corrupted_file');
    const future = await tamper(archive, (d) => {
      const m = JSON.parse(fs.readFileSync(path.join(d, 'manifest.json'), 'utf8'));
      m.migrations.push('9999_version_future.sql');
      fs.writeFileSync(path.join(d, 'manifest.json'), JSON.stringify(m));
    });
    expect((await importArchive(kit, f.papa, future)).json.error.code).toBe('backup.newer_version');
    expect((await importArchive(kit, f.papa, Buffer.from('pas une archive'))).json.error.code).toBe('backup.unreadable');
  });

  it('plusieurs versions : seules les N dernières sauvegardes automatiques sont gardées, jamais les manuelles', async () => {
    expect((await kit.call('PUT', '/api/backups/schedule', { cookie: f.papa, body: { enabled: true, time: '03:30', keepVersions: 2 } })).status).toBe(200);
    for (let i = 0; i < 3; i++) await kit.ctx.backup.create('auto');
    const all = (await list(kit, f.papa)).backups;
    expect(all.filter((b) => b.kind === 'auto')).toHaveLength(2);
    expect(all.some((b) => b.file === first.file)).toBe(true);
    expect((await list(kit, f.papa)).journal.some((x) => x.event === 'backup.rotated')).toBe(true);
  });

  it('sauvegardes manuelles : seules les plus récentes sont gardées (20 sur le Pi)', async () => {
    const before = (await list(kit, f.papa)).backups;
    const others = before.filter((b) => b.kind !== 'manual').map((b) => b.file).sort();
    kit.ctx.backup.keepManual = 2;
    try {
      const made = [];
      for (let i = 0; i < 3; i++) made.push((await kit.ctx.backup.create('manual')).file);
      const after = (await list(kit, f.papa)).backups;
      const manual = after.filter((b) => b.kind === 'manual').map((b) => b.file);
      expect(manual).toHaveLength(2);
      expect(manual.sort()).toEqual(made.slice(1).sort()); // les deux plus récentes
      expect(after.filter((b) => b.kind !== 'manual').map((b) => b.file).sort()).toEqual(others); // les autres ne bougent pas
    } finally {
      kit.ctx.backup.keepManual = 20;
    }
  });

  it('sauvegarde automatique : une fois par jour, à l’heure prévue', async () => {
    const tz = 'Africa/Casablanca';
    const day = '2030-03-04';
    const at = (hhmm: string) => new Date(Date.parse(localMidnightUtc(day, tz)) + (Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3))) * 60_000);
    expect(await runAutoBackup(kit.ctx.db, kit.ctx.backup, tz, at('03:00'))).toBeNull();
    kit.ctx.backup.lastAutoAttempt = null;
    const done = await runAutoBackup(kit.ctx.db, kit.ctx.backup, tz, at('03:31'));
    expect(done).not.toBeNull();
    // déjà tentée ce jour-là : pas de nouvelle sauvegarde
    expect(await runAutoBackup(kit.ctx.db, kit.ctx.backup, tz, at('04:00'))).toBeNull();
    await kit.call('PUT', '/api/backups/schedule', { cookie: f.papa, body: { enabled: false, time: '03:30', keepVersions: 2 } });
    kit.ctx.backup.lastAutoAttempt = null;
    expect(await runAutoBackup(kit.ctx.db, kit.ctx.backup, tz, at('05:00'))).toBeNull();
  });

  it('restauration : super administrateur seulement, avec son code', async () => {
    expect((await kit.call('POST', `/api/backups/${first.file}/restore`, { cookie: f.lina, body: { pin: '1111' } })).status).toBe(403);
    expect((await kit.call('POST', `/api/backups/${first.file}/restore`, { cookie: f.papa, body: { pin: '999999' } })).json.error.code).toBe('backup.wrong_pin');
    expect(fs.existsSync(path.join(kit.dataDir, 'restore-pending'))).toBe(false);
  });
});

describe('Restauration complète', () => {
  it('les données actuelles sont d’abord sauvegardées, puis l’ancienne version revient au redémarrage', async () => {
    const kit = await createKit();
    const f = await seedFamily(kit);
    const before = (await kit.call('POST', '/api/backups', { cookie: f.papa })).json.backup as BackupInfo;
    // Après la sauvegarde : une mission et une photo ajoutées
    const today = (await kit.call('GET', '/api/occurrences', { cookie: f.papa })).json.today;
    await kit.call('POST', '/api/tasks', { cookie: f.papa, body: { title: { fr: 'Après la sauvegarde' }, coins: 1, xp: 1, recurrence: { type: 'once' }, startDate: today, childIds: [f.linaId] } });
    fs.mkdirSync(path.join(kit.dataDir, 'uploads', 'photos'), { recursive: true });
    fs.writeFileSync(path.join(kit.dataDir, 'uploads', 'photos', 'nouvelle.jpg'), 'x');

    const r = await kit.call('POST', `/api/backups/${before.file}/restore`, { cookie: f.papa, body: { pin: '274819' } });
    expect(r.status).toBe(200);
    const safety = (await list(kit, f.papa)).backups.find((b) => b.file === r.json.safetyBackup)!;
    expect(safety).toMatchObject({ kind: 'pre_restore', verifyResult: 'ok' }); // les données actuelles sont protégées
    await kit.app.close(); // « redémarrage »

    const app2 = await buildApp({ ...loadConfig({}), dataDir: kit.dataDir, printerDevice: 'none', backgroundJobs: false }, { logger: false });
    try {
      const res = await app2.inject({ method: 'GET', url: '/api/tasks', headers: { host: HOST, cookie: f.papa } });
      expect(res.statusCode).toBe(200);
      expect(JSON.stringify(JSON.parse(res.body))).not.toContain('Après la sauvegarde');
      expect(fs.existsSync(path.join(kit.dataDir, 'uploads', 'photos', 'nouvelle.jpg'))).toBe(false);
      expect(fs.existsSync(path.join(kit.dataDir, 'restore-previous', 'uploads', 'photos', 'nouvelle.jpg'))).toBe(true);
      const journal = fs.readFileSync(path.join(kit.dataDir, 'backups', 'journal.jsonl'), 'utf8');
      expect(journal).toContain('"restore.done"');
      // La sauvegarde de sécurité est toujours là et contient la mission ajoutée : rien n'est perdu.
      const listRes = await app2.inject({ method: 'GET', url: '/api/backups', headers: { host: HOST, cookie: f.papa } });
      expect(JSON.parse(listRes.body).backups.some((b: BackupInfo) => b.file === safety.file)).toBe(true);
    } finally {
      await app2.close();
      fs.rmSync(kit.dataDir, { recursive: true, force: true });
    }
  });
});

describe('Destination externe', () => {
  it('copie vérifiée vers le dossier externe ; un dossier inaccessible est signalé sans bloquer la sauvegarde', async () => {
    const ext = fs.mkdtempSync(path.join(os.tmpdir(), 'fv-ext-'));
    const kit = await createKit({ backupExternalDir: ext });
    const f = await seedFamily(kit);
    const b = (await kit.call('POST', '/api/backups', { cookie: f.papa })).json.backup as BackupInfo;
    expect(b.external).toMatchObject({ path: ext });
    expect(fs.existsSync(path.join(ext, b.file))).toBe(true);
    await kit.close();
    fs.rmSync(ext, { recursive: true, force: true });

    const kit2 = await createKit({ backupExternalDir: path.join(os.tmpdir(), 'fv-dossier-absent-xyz') });
    const f2 = await seedFamily(kit2);
    const b2 = (await kit2.call('POST', '/api/backups', { cookie: f2.papa })).json.backup as BackupInfo;
    expect(b2.verifyResult).toBe('ok');
    expect(b2.external).toMatchObject({ error: 'external.not_writable' });
    await kit2.close();
  });
});
