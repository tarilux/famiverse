import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runAlerts, type AlertOptions } from './lib/alerts.js';
import type { BackupInfo } from './lib/backup.js';
import { createKit, seedFamily, type Kit } from './test/kit.js';

const GB = 1024 ** 3;
let kit: Kit;
let f: Awaited<ReturnType<typeof seedFamily>>;
let mamanId = 0;
let ext = '';
const alertsOf = (userId: number) => (kit.ctx.db.prepare("SELECT payload, group_key AS g FROM notification WHERE recipient_id = ? AND group_key LIKE 'alert:%' ORDER BY id")
  .all(userId) as { payload: string; g: string }[]).map((r) => ({ g: r.g, ...JSON.parse(r.payload) }));
const opts = (o: Partial<AlertOptions> = {}): AlertOptions => ({ dataDir: kit.dataDir, externalDir: ext, timezone: 'Africa/Casablanca', freeBytes: () => 100 * GB, ...o });
const day = (d: string, h = '10:00') => new Date(`2026-12-${d}T${h}:00Z`);
const save = (info: BackupInfo) => (kit.ctx.backup as unknown as { saveInfo(i: BackupInfo): void }).saveInfo(info);

beforeAll(async () => {
  ext = fs.mkdtempSync(path.join(os.tmpdir(), 'fv-ext-'));
  kit = await createKit({ backupExternalDir: ext });
  f = await seedFamily(kit);
  mamanId = Number(kit.ctx.db.prepare("INSERT INTO user(family_id, role, first_name, pin_hash, admin_level) SELECT family_id, 'parent', 'Maman', 'x', 'admin' FROM user WHERE id = ?").run(f.papaId).lastInsertRowid);
});
afterAll(async () => { await kit.close(); fs.rmSync(ext, { recursive: true, force: true }); });

describe('Alertes de sécurité (Papa seulement, une par jour, puis « réglé »)', () => {
  it('tout va bien : aucune alerte', async () => {
    await kit.ctx.backup.create('auto');
    runAlerts(kit.ctx.db, kit.ctx.backup, opts({ now: day('17') }));
    expect(alertsOf(f.papaId)).toEqual([]);
  });

  it('sauvegarde au contrôle raté : alerte à Papa seulement, pas deux fois le même jour, rappel le lendemain, puis « réglé »', async () => {
    const last = kit.ctx.backup.list().find((b) => b.kind === 'auto')!;
    save({ ...last, verifyResult: 'failed' });
    runAlerts(kit.ctx.db, kit.ctx.backup, opts({ now: day('17') }));
    runAlerts(kit.ctx.db, kit.ctx.backup, opts({ now: day('17', '20:00') }));
    expect(alertsOf(f.papaId)).toEqual([{ g: 'alert:backup_failed', event: 'alert', code: 'backup_failed', day: '2026-12-17', file: last.file }]);
    expect(alertsOf(mamanId)).toEqual([]);
    expect(alertsOf(f.linaId)).toEqual([]);
    runAlerts(kit.ctx.db, kit.ctx.backup, opts({ now: day('18') }));
    expect(alertsOf(f.papaId)).toHaveLength(2);
    save({ ...last, verifyResult: 'ok' });
    runAlerts(kit.ctx.db, kit.ctx.backup, opts({ now: day('18', '11:00') }));
    runAlerts(kit.ctx.db, kit.ctx.backup, opts({ now: day('19') }));
    expect(alertsOf(f.papaId).map((a) => a.event)).toEqual(['alert', 'alert', 'alert_resolved']);
  });

  it('sauvegarde automatique qui échoue complètement', () => {
    kit.ctx.backup.lastAutoError = 'ENOSPC';
    runAlerts(kit.ctx.db, kit.ctx.backup, opts({ now: day('20') }));
    expect(alertsOf(f.papaId).at(-1)).toMatchObject({ code: 'backup_failed', error: 'ENOSPC' });
    kit.ctx.backup.lastAutoError = null;
    runAlerts(kit.ctx.db, kit.ctx.backup, opts({ now: day('20', '11:00') }));
    expect(alertsOf(f.papaId).at(-1)).toMatchObject({ event: 'alert_resolved', code: 'backup_failed' });
  });

  it('copie USB ratée, puis disque presque plein (moins de 5 Go sur la carte SD, moins de 20 Go sur le disque USB)', () => {
    const last = kit.ctx.backup.list().find((b) => b.kind === 'auto')!;
    save({ ...last, external: { error: 'external.not_writable', at: '2026-12-21T03:30:00Z' } });
    runAlerts(kit.ctx.db, kit.ctx.backup, opts({ now: day('21') }));
    expect(alertsOf(f.papaId).at(-1)).toMatchObject({ code: 'external_failed', error: 'external.not_writable' });
    save({ ...last, external: { copiedAt: '2026-12-21T03:31:00Z', path: ext } });
    const free = (dir: string) => (dir === ext ? 19 * GB : 30 * GB);
    runAlerts(kit.ctx.db, kit.ctx.backup, opts({ now: day('22'), freeBytes: free }));
    const codes = alertsOf(f.papaId).slice(-2);
    expect(codes).toEqual(expect.arrayContaining([
      expect.objectContaining({ event: 'alert_resolved', code: 'external_failed' }),
      expect.objectContaining({ event: 'alert', code: 'disk_low', disks: [{ disk: 'usb', freeGb: 19 }] }),
    ]));
    runAlerts(kit.ctx.db, kit.ctx.backup, opts({ now: day('22', '12:00'), freeBytes: () => 4 * GB }));
    expect(alertsOf(f.papaId).filter((a) => a.code === 'disk_low')).toHaveLength(1); // même jour : pas de deuxième alerte
    runAlerts(kit.ctx.db, kit.ctx.backup, opts({ now: day('23'), freeBytes: () => 4 * GB }));
    expect(alertsOf(f.papaId).at(-1)).toMatchObject({ code: 'disk_low', disks: [{ disk: 'sd', freeGb: 4 }, { disk: 'usb', freeGb: 4 }] });
  });
});

describe('Disque USB : 60 copies automatiques gardées', () => {
  it('les plus anciennes copies automatiques partent, les manuelles restent', async () => {
    for (let i = 0; i < 65; i++) fs.writeFileSync(path.join(ext, `famiverse-201901${String(i % 28 + 1).padStart(2, '0')}-${String(1000 + i)}-auto.tar.gz`), 'x');
    fs.writeFileSync(path.join(ext, 'famiverse-20190101-0900-manual.tar.gz'), 'x');
    const b = await kit.ctx.backup.create('auto');
    expect(b.external).toMatchObject({ path: ext });
    const left = fs.readdirSync(ext);
    expect(left.filter((n) => /-auto(-\d+)?\.tar\.gz$/.test(n))).toHaveLength(60);
    expect(left).toContain(b.file);
    expect(left).toContain('famiverse-20190101-0900-manual.tar.gz');
  });
});
