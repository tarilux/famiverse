import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { DB } from '../db.js';
import { isoNow } from './dates.js';
import { notifyParents } from './notify.js';

/**
 * Mises à jour des applis télé et tablette (décisions de Papa du 11 déc. 2026).
 * Dossier du Pi : <données>/updates/tv/, <données>/updates/tablet/ et <données>/updates/mobile/. Chaque version = l'appli (.apk) + sa fiche (.json,
 * même nom) : { "versionCode": 2, "versionName": "1.1.0", "notes": "…" }. Le script de déploiement y dépose la dernière
 * version construite sur le PC. On garde la dernière et la précédente (pour revenir en arrière). Pas dans les sauvegardes :
 * ces fichiers se refont depuis le PC.
 */
/** « mobile » : appli Android des téléphones de la famille (18 déc. 2026, passe toujours par Tailscale). */
export const APP_KINDS = ['tv', 'tablet', 'mobile'] as const;
export type AppKind = (typeof APP_KINDS)[number];
export const KEEP_VERSIONS = 2;

export interface AppVersion { kind: AppKind; versionCode: number; versionName: string; notes: string; apk: string; size: number; sha256: string }

export const updatesDir = (dataDir: string, kind: AppKind) => path.join(dataDir, 'updates', kind);

const hashCache = new Map<string, { mtime: number; sha256: string }>();
function sha256Of(file: string): string {
  const st = fs.statSync(file);
  const c = hashCache.get(file);
  if (c && c.mtime === st.mtimeMs) return c.sha256;
  const sha256 = crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
  hashCache.set(file, { mtime: st.mtimeMs, sha256 });
  return sha256;
}

/** Versions présentes (fiche + appli), de la plus récente à la plus ancienne. Une fiche sans appli, ou illisible, est ignorée. */
export function listVersions(dataDir: string, kind: AppKind): AppVersion[] {
  const dir = updatesDir(dataDir, kind);
  if (!fs.existsSync(dir)) return [];
  const out: AppVersion[] = [];
  for (const f of fs.readdirSync(dir)) {
    if (!f.endsWith('.json') || f.startsWith('.')) continue; // .tmp-… : dépôt en cours
    try {
      const meta = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')) as { versionCode?: unknown; versionName?: unknown; notes?: unknown };
      const apk = path.join(dir, f.replace(/\.json$/, '.apk'));
      if (typeof meta.versionCode !== 'number' || !Number.isInteger(meta.versionCode) || typeof meta.versionName !== 'string' || !fs.existsSync(apk)) continue;
      out.push({ kind, versionCode: meta.versionCode, versionName: meta.versionName.slice(0, 20), notes: typeof meta.notes === 'string' ? meta.notes.slice(0, 500) : '',
        apk, size: fs.statSync(apk).size, sha256: sha256Of(apk) });
    } catch { /* fiche illisible : ignorée */ }
  }
  return out.sort((a, b) => b.versionCode - a.versionCode);
}

export const latestVersion = (dataDir: string, kind: AppKind): AppVersion | null => listVersions(dataDir, kind)[0] ?? null;

/** Garde la dernière et la précédente ; efface les plus anciennes (fiche + appli). */
export function pruneVersions(dataDir: string, kind: AppKind, keep = KEEP_VERSIONS): number {
  const old = listVersions(dataDir, kind).slice(keep);
  for (const v of old) { fs.rmSync(v.apk, { force: true }); fs.rmSync(v.apk.replace(/\.apk$/, '.json'), { force: true }); }
  return old.length;
}

/**
 * Nouvelle version déposée sur le Pi : les parents de chaque famille reçoivent une notification, une seule fois par version.
 * Appelé au démarrage et chaque minute (lecture d'un petit dossier).
 */
export function checkNewVersions(db: DB, dataDir: string): number {
  let sent = 0;
  const families = db.prepare('SELECT id FROM family').all() as { id: number }[];
  for (const kind of APP_KINDS) {
    pruneVersions(dataDir, kind);
    const v = latestVersion(dataDir, kind);
    if (!v) continue;
    for (const f of families) {
      const key = `app_update.${kind}`;
      const r = db.prepare('SELECT value FROM setting WHERE family_id = ? AND key = ?').get(f.id, key) as { value: string } | undefined;
      const known = r ? (JSON.parse(r.value) as { versionCode: number }).versionCode : null;
      if (known !== null && known >= v.versionCode) continue;
      db.prepare(`INSERT INTO setting(family_id, key, value, updated_at) VALUES (?, ?, ?, ?)
        ON CONFLICT(family_id, key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`)
        .run(f.id, key, JSON.stringify({ versionCode: v.versionCode, versionName: v.versionName }), isoNow());
      notifyParents(db, f.id, 'family_event', { event: 'app_update', kind, version: v.versionName }, `app_update:${kind}:${v.versionCode}`);
      sent++;
    }
  }
  return sent;
}
