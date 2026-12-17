import fs from 'node:fs';
import type { DB } from '../db.js';
import type { BackupService } from './backup.js';
import { nowLocal } from './dates.js';
import { notify } from './notify.js';

/**
 * Alertes de sécurité (décisions de Papa, 17 déc. 2026) :
 * - destinataire : le super administrateur seulement ;
 * - cas : sauvegarde automatique ratée (ou contrôle pas bon), copie sur le disque USB ratée,
 *   disque presque plein (moins de 20 Go libres sur le disque USB, moins de 5 Go sur la carte SD du Pi) ;
 * - tant que le problème reste : une alerte par jour ; quand il est réglé : un message « tout est rentré dans l'ordre ».
 */
export type AlertCode = 'backup_failed' | 'external_failed' | 'disk_low';
const GB = 1024 ** 3;
export const SD_MIN_FREE = 5 * GB;
export const USB_MIN_FREE = 20 * GB;

export interface AlertOptions {
  dataDir: string;
  externalDir: string | null;
  timezone: string;
  now?: Date;
  /** Octets libres d'un dossier, ou null si inconnu (remplaçable dans les tests). */
  freeBytes?: (dir: string) => number | null;
}

export function freeBytesOf(dir: string): number | null {
  try { const s = fs.statfsSync(dir); return s.bavail * s.bsize; } catch { return null; }
}

/** Ce qui ne va pas en ce moment (vide si tout va bien). */
export function currentProblems(svc: BackupService, o: AlertOptions): Map<AlertCode, Record<string, unknown>> {
  const out = new Map<AlertCode, Record<string, unknown>>();
  const autos = svc.list().filter((b) => b.kind === 'auto');
  const last = autos[0];
  if (svc.lastAutoError) out.set('backup_failed', { error: svc.lastAutoError });
  else if (last?.verifyResult === 'failed') out.set('backup_failed', { file: last.file });
  if (o.externalDir && last?.external && 'error' in last.external) out.set('external_failed', { error: last.external.error });
  const free = o.freeBytes ?? freeBytesOf;
  const disks: { disk: 'sd' | 'usb'; dir: string | null; min: number }[] = [
    { disk: 'sd', dir: o.dataDir, min: SD_MIN_FREE }, { disk: 'usb', dir: o.externalDir, min: USB_MIN_FREE }];
  const low = disks.flatMap((d) => {
    if (!d.dir) return [];
    const b = free(d.dir);
    return b !== null && b < d.min ? [{ disk: d.disk, freeGb: Math.round((b / GB) * 10) / 10 }] : [];
  });
  if (low.length) out.set('disk_low', { disks: low });
  return out;
}

/** À lancer régulièrement : envoie les alertes et les messages « réglé » au super administrateur. */
export function runAlerts(db: DB, svc: BackupService, o: AlertOptions): void {
  const admin = db.prepare("SELECT id FROM user WHERE admin_level = 'super_admin' AND status = 'active' ORDER BY id LIMIT 1").get() as { id: number } | undefined;
  if (!admin) return;
  const now = o.now ?? new Date();
  const today = nowLocal(o.timezone, now).slice(0, 10);
  const problems = currentProblems(svc, o);
  const lastOf = db.prepare(`SELECT group_key, payload FROM notification WHERE recipient_id = ? AND group_key IN (?, ?) ORDER BY id DESC LIMIT 1`);
  for (const code of ['backup_failed', 'external_failed', 'disk_low'] as AlertCode[]) {
    const last = lastOf.get(admin.id, `alert:${code}`, `alert:${code}:ok`) as { group_key: string; payload: string } | undefined;
    const open = last?.group_key === `alert:${code}`;
    const details = problems.get(code);
    if (details) {
      if (!open || (JSON.parse(last.payload) as { day?: string }).day !== today) {
        notify(db, admin.id, 'system', { event: 'alert', code, day: today, ...details }, `alert:${code}`);
      }
    } else if (open) {
      notify(db, admin.id, 'system', { event: 'alert_resolved', code }, `alert:${code}:ok`);
    }
  }
}
