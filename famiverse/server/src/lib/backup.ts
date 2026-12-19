import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import { create as tarCreate, extract as tarExtract } from 'tar';
import type { DB } from '../db.js';
import { isoNow, nowLocal } from './dates.js';

/**
 * Sauvegardes de FAMIVERSE.
 *
 * Une sauvegarde = une archive .tar.gz contenant : la base (copie cohérente, faite pendant que l'application tourne),
 * les fichiers importés (photos, avatars, documents), les images des tickets, et un manifeste (version, migrations,
 * empreinte SHA-256 de chaque fichier, réglages utiles à la restauration).
 *
 * Une sauvegarde n'est déclarée fiable qu'après une RESTAURATION D'ESSAI : l'archive est entièrement extraite dans
 * un dossier temporaire, chaque fichier est comparé à son empreinte, la base est ouverte et son intégrité contrôlée.
 *
 * Le journal et les informations de chaque sauvegarde sont gardés à côté des archives (fichiers .json), et non dans
 * la base : ainsi, ils survivent à une restauration d'une ancienne version.
 */
export type BackupKind = 'auto' | 'manual' | 'pre_restore' | 'imported';

export interface BackupInfo {
  file: string;
  kind: BackupKind;
  createdAt: string;
  createdBy: string | null;
  size: number;
  sha256: string;
  appVersion: string;
  verifiedAt: string | null;
  verifyResult: 'ok' | 'failed' | null;
  verifyDetails: Record<string, unknown> | null;
  external: { copiedAt: string; path: string } | { error: string; at: string } | null;
}

interface Manifest {
  app: 'FAMIVERSE';
  format: 1;
  appVersion: string;
  createdAt: string;
  kind: BackupKind;
  migrations: string[];
  settings: Record<string, unknown>;
  files: { path: string; size: number; sha256: string }[];
}

export const BACKUP_DIRS = ['uploads', 'prints'] as const; // dossiers de /data inclus dans la sauvegarde
const DB_FILE = 'famiverse.db';
const KEEP_PRE_RESTORE = 3;
/** Décision de Papa (19 déc. 2026) : les 20 dernières sauvegardes manuelles (une à chaque mise à jour) sont gardées. */
export const KEEP_MANUAL = 20;
export const EXTERNAL_KEEP = 60;

const sha256File = (file: string) => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');

function walk(root: string, rel = ''): string[] {
  const dir = path.join(root, rel);
  if (!fs.existsSync(dir)) return [];
  const out: string[] = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const r = rel ? `${rel}/${e.name}` : e.name;
    if (e.isDirectory()) out.push(...walk(root, r));
    else if (e.isFile()) out.push(r);
  }
  return out.sort();
}

export class BackupError extends Error {}

export interface BackupOptions {
  dataDir: string;
  migrationsDir: string;
  appVersion: string;
  externalDir?: string | null;   // destination externe (disque USB, partage réseau monté) — facultative
  settings?: Record<string, unknown>;
  log?: { error: (o: unknown, m: string) => void; info: (o: unknown, m: string) => void };
}

export class BackupService {
  readonly dir: string;
  private busy: string | null = null;
  /** Dernier jour où la sauvegarde automatique a été tentée (évite de réessayer chaque minute après un échec). */
  lastAutoAttempt: string | null = null;
  /** Erreur de la dernière sauvegarde automatique, effacée à la suivante réussie (sert aux alertes). */
  lastAutoError: string | null = null;

  constructor(private db: DB, private o: BackupOptions) {
    this.dir = path.join(o.dataDir, 'backups');
    fs.mkdirSync(this.dir, { recursive: true });
    // Restes d'une opération interrompue
    for (const f of fs.readdirSync(this.dir)) if (f.startsWith('.tmp-')) fs.rmSync(path.join(this.dir, f), { recursive: true, force: true });
  }

  get running(): string | null { return this.busy; }

  // ------------------------------------------------------------------ Journal (fichier, hors base)
  journal(event: string, details: Record<string, unknown> = {}): void {
    fs.appendFileSync(path.join(this.dir, 'journal.jsonl'), `${JSON.stringify({ at: isoNow(), event, ...details })}\n`);
  }

  readJournal(limit = 100): Record<string, unknown>[] {
    const f = path.join(this.dir, 'journal.jsonl');
    if (!fs.existsSync(f)) return [];
    return fs.readFileSync(f, 'utf8').trim().split('\n').filter(Boolean).slice(-limit).reverse().map((l) => JSON.parse(l) as Record<string, unknown>);
  }

  // ------------------------------------------------------------------ Liste
  private infoPath(file: string) { return path.join(this.dir, `${file}.json`); }
  private saveInfo(i: BackupInfo) { fs.writeFileSync(this.infoPath(i.file), JSON.stringify(i, null, 2)); }

  get(file: string): BackupInfo | null {
    if (!/^famiverse-[\w-]+\.tar\.gz$/.test(file) || !fs.existsSync(path.join(this.dir, file)) || !fs.existsSync(this.infoPath(file))) return null;
    return JSON.parse(fs.readFileSync(this.infoPath(file), 'utf8')) as BackupInfo;
  }

  list(): BackupInfo[] {
    return fs.readdirSync(this.dir).filter((f) => f.endsWith('.tar.gz')).map((f) => this.get(f)).filter((x): x is BackupInfo => !!x)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.file.localeCompare(a.file));
  }

  archivePath(file: string): string { return path.join(this.dir, file); }

  private async exclusive<T>(what: string, fn: () => Promise<T>): Promise<T> {
    if (this.busy) throw new BackupError(`backup.busy`);
    this.busy = what;
    try { return await fn(); } finally { this.busy = null; }
  }

  // ------------------------------------------------------------------ Créer
  create(kind: BackupKind, by: string | null = null, timezone = 'Africa/Casablanca'): Promise<BackupInfo> {
    return this.exclusive('create', () => this.createUnlocked(kind, by, timezone));
  }

  private async createUnlocked(kind: BackupKind, by: string | null, timezone: string): Promise<BackupInfo> {
    const stamp = nowLocal(timezone).replace(/[-:]/g, '').replace('T', '-');
    let file = `famiverse-${stamp}-${kind.replace('_', '-')}.tar.gz`;
    for (let n = 2; fs.existsSync(path.join(this.dir, file)); n++) file = `famiverse-${stamp}-${kind.replace('_', '-')}-${n}.tar.gz`;
    const tmp = fs.mkdtempSync(path.join(this.dir, '.tmp-'));
    try {
      // 1. Copie cohérente de la base (API de sauvegarde SQLite, sans arrêter l'application)
      await this.db.backup(path.join(tmp, DB_FILE));
      // 2. Fichiers
      for (const d of BACKUP_DIRS) {
        const src = path.join(this.o.dataDir, d);
        if (fs.existsSync(src)) fs.cpSync(src, path.join(tmp, d), { recursive: true });
      }
      const files = walk(tmp).map((p) => ({ path: p, size: fs.statSync(path.join(tmp, p)).size, sha256: sha256File(path.join(tmp, p)) }));
      const manifest: Manifest = {
        app: 'FAMIVERSE', format: 1, appVersion: this.o.appVersion, createdAt: isoNow(), kind,
        migrations: (this.db.prepare('SELECT version FROM schema_migration ORDER BY version').all() as { version: string }[]).map((r) => r.version),
        settings: this.o.settings ?? {}, files,
      };
      fs.writeFileSync(path.join(tmp, 'manifest.json'), JSON.stringify(manifest, null, 2));
      // 3. Archive
      const entries = ['manifest.json', DB_FILE, ...BACKUP_DIRS.filter((d) => fs.existsSync(path.join(tmp, d)))];
      await tarCreate({ gzip: true, file: path.join(this.dir, file), cwd: tmp, portable: true }, entries);
    } catch (e) {
      fs.rmSync(path.join(this.dir, file), { force: true });
      this.journal('backup.failed', { kind, by, error: e instanceof Error ? e.message : String(e) });
      throw e;
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
    const st = fs.statSync(path.join(this.dir, file));
    const info: BackupInfo = {
      file, kind, createdAt: new Date().toISOString(), createdBy: by, size: st.size, sha256: sha256File(path.join(this.dir, file)), appVersion: this.o.appVersion,
      verifiedAt: null, verifyResult: null, verifyDetails: null, external: null,
    };
    this.saveInfo(info);
    this.journal('backup.created', { file, kind, by, size: st.size });
    // 4. Restauration d'essai : sans elle, la sauvegarde n'est pas déclarée fiable.
    const checked = await this.verifyUnlocked(file);
    // 5. Copie vers la destination externe (si configurée), 6. rotation des anciennes versions
    if (checked.verifyResult === 'ok') this.copyExternal(checked);
    this.rotate();
    return this.get(file)!;
  }

  // ------------------------------------------------------------------ Vérifier (restauration d'essai)
  verify(file: string): Promise<BackupInfo> { return this.exclusive('verify', () => this.verifyUnlocked(file)); }

  private async verifyUnlocked(file: string): Promise<BackupInfo> {
    const info = this.get(file);
    if (!info) throw new BackupError('backup.not_found');
    const tmp = fs.mkdtempSync(path.join(this.dir, '.tmp-'));
    let details: Record<string, unknown> = {};
    try {
      details = await this.checkArchive(path.join(this.dir, file), tmp, info.sha256);
      info.verifyResult = 'ok';
    } catch (e) {
      info.verifyResult = 'failed';
      details = { error: e instanceof Error ? e.message : String(e) };
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
    info.verifiedAt = isoNow();
    info.verifyDetails = details;
    this.saveInfo(info);
    this.journal(info.verifyResult === 'ok' ? 'backup.verified' : 'backup.verify_failed', { file, ...details });
    return info;
  }

  /** Extrait l'archive dans `into` et contrôle tout. Lève une erreur au premier problème. Renvoie un résumé. */
  private async checkArchive(archive: string, into: string, expectedSha?: string): Promise<Record<string, unknown>> {
    if (expectedSha && sha256File(archive) !== expectedSha) throw new BackupError('backup.archive_changed');
    try {
      await tarExtract({ file: archive, cwd: into, strict: true, preservePaths: false });
    } catch {
      throw new BackupError('backup.unreadable');
    }
    const mfile = path.join(into, 'manifest.json');
    if (!fs.existsSync(mfile)) throw new BackupError('backup.no_manifest');
    const m = JSON.parse(fs.readFileSync(mfile, 'utf8')) as Manifest;
    if (m.app !== 'FAMIVERSE' || m.format !== 1) throw new BackupError('backup.not_famiverse');
    // Chaque fichier doit être là, intact ; aucun fichier en trop.
    const listed = new Set(m.files.map((f) => f.path));
    for (const f of m.files) {
      const p = path.join(into, f.path);
      if (!fs.existsSync(p)) throw new BackupError(`backup.missing_file:${f.path}`);
      if (sha256File(p) !== f.sha256) throw new BackupError(`backup.corrupted_file:${f.path}`);
    }
    for (const f of walk(into)) if (f !== 'manifest.json' && !listed.has(f)) throw new BackupError(`backup.unexpected_file:${f}`);
    // Une sauvegarde faite par une version plus récente de FAMIVERSE ne peut pas être restaurée ici.
    const known = new Set(fs.readdirSync(this.o.migrationsDir).filter((f) => /^\d{4}_.+\.sql$/.test(f)));
    const unknown = m.migrations.filter((v) => !known.has(v));
    if (unknown.length) throw new BackupError('backup.newer_version');
    // La base s'ouvre et son intégrité est bonne.
    const dbFile = path.join(into, DB_FILE);
    if (!fs.existsSync(dbFile)) throw new BackupError('backup.no_database');
    const test = new Database(dbFile, { readonly: true, fileMustExist: true });
    try {
      const integrity = test.pragma('integrity_check', { simple: true });
      if (integrity !== 'ok') throw new BackupError('backup.database_damaged');
      const fk = test.pragma('foreign_key_check') as unknown[];
      if (fk.length) throw new BackupError('backup.database_inconsistent');
      const count = (t: string) => (test.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get() as { n: number }).n;
      return {
        families: count('family'), profiles: count('user'), tasks: count('task'), ledgerEntries: count('ledger_entry'),
        files: m.files.length, migrations: m.migrations.length, createdAt: m.createdAt, appVersion: m.appVersion,
      };
    } finally {
      test.close();
    }
  }

  // ------------------------------------------------------------------ Importer une archive (ex. venant d'un autre appareil)
  async importArchive(tmpFile: string, by: string | null): Promise<BackupInfo> {
    return this.exclusive('import', async () => {
      const check = fs.mkdtempSync(path.join(this.dir, '.tmp-'));
      try {
        await this.checkArchive(tmpFile, check);
      } finally {
        fs.rmSync(check, { recursive: true, force: true });
      }
      const stamp = isoNow().replace(/[-:]/g, '').replace('T', '-').slice(0, 15);
      let file = `famiverse-${stamp}-imported.tar.gz`;
      for (let n = 2; fs.existsSync(path.join(this.dir, file)); n++) file = `famiverse-${stamp}-imported-${n}.tar.gz`;
      fs.copyFileSync(tmpFile, path.join(this.dir, file));
      const info: BackupInfo = {
        file, kind: 'imported', createdAt: new Date().toISOString(), createdBy: by, size: fs.statSync(path.join(this.dir, file)).size,
        sha256: sha256File(path.join(this.dir, file)), appVersion: '?', verifiedAt: null, verifyResult: null, verifyDetails: null, external: null,
      };
      this.saveInfo(info);
      this.journal('backup.imported', { file, by });
      return this.verifyUnlocked(file);
    });
  }

  // ------------------------------------------------------------------ Destination externe
  externalState(): { configured: boolean; path: string | null; writable: boolean } {
    const p = this.o.externalDir ?? null;
    if (!p) return { configured: false, path: null, writable: false };
    try { fs.accessSync(p, fs.constants.W_OK); return { configured: true, path: p, writable: true }; } catch { return { configured: true, path: p, writable: false }; }
  }

  private copyExternal(info: BackupInfo): void {
    const ext = this.externalState();
    if (!ext.configured) return;
    try {
      if (!ext.writable) throw new Error('external.not_writable');
      fs.copyFileSync(path.join(this.dir, info.file), path.join(ext.path!, info.file));
      if (sha256File(path.join(ext.path!, info.file)) !== info.sha256) throw new Error('external.copy_mismatch');
      info.external = { copiedAt: isoNow(), path: ext.path! };
      this.journal('backup.copied_external', { file: info.file, path: ext.path });
      this.rotateExternal(ext.path!);
    } catch (e) {
      info.external = { error: e instanceof Error ? e.message : String(e), at: isoNow() };
      this.journal('backup.external_failed', { file: info.file, error: info.external.error });
    }
    this.saveInfo(info);
  }

  /** Disque USB : garde les 60 dernières copies automatiques (décision de Papa, 17 déc. 2026). Les autres copies ne sont jamais effacées. */
  private rotateExternal(dir: string): void {
    const autos = fs.readdirSync(dir).filter((f) => /^famiverse-\d{8}-\d{4}-auto(-\d+)?\.tar\.gz$/.test(f)).sort().reverse();
    for (const f of autos.slice(EXTERNAL_KEEP)) {
      try { fs.rmSync(path.join(dir, f), { force: true }); this.journal('backup.external_rotated', { file: f }); } catch { /* on réessaiera la prochaine fois */ }
    }
  }

  // ------------------------------------------------------------------ Plusieurs versions : rotation
  keepVersions(): number {
    const r = this.db.prepare("SELECT config FROM scheduled_job WHERE code = 'backup'").get() as { config: string } | undefined;
    const n = r ? Number((JSON.parse(r.config) as { keep_versions?: number }).keep_versions) : 14;
    return Number.isFinite(n) && n >= 1 ? n : 14;
  }

  /** Nombre de sauvegardes manuelles gardées (modifiable par les tests). */
  keepManual = KEEP_MANUAL;

  /** Garde les N dernières sauvegardes automatiques, les 20 dernières manuelles et les 3 dernières « avant restauration ». Les importées ne sont jamais effacées. */
  rotate(): void {
    const all = this.list();
    const drop = [
      ...all.filter((b) => b.kind === 'auto').slice(this.keepVersions()),
      ...all.filter((b) => b.kind === 'pre_restore').slice(KEEP_PRE_RESTORE),
      ...all.filter((b) => b.kind === 'manual').slice(this.keepManual),
    ];
    for (const b of drop) {
      fs.rmSync(path.join(this.dir, b.file), { force: true });
      fs.rmSync(this.infoPath(b.file), { force: true });
      this.journal('backup.rotated', { file: b.file, kind: b.kind });
    }
  }

  // ------------------------------------------------------------------ Restaurer
  /**
   * Prépare une restauration : contrôle complet de l'archive, sauvegarde de sécurité des données actuelles,
   * puis extraction dans data/restore-pending. Le remplacement réel est fait au redémarrage (applyPendingRestore),
   * quand plus rien n'utilise la base.
   */
  prepareRestore(file: string, by: string | null, timezone?: string): Promise<{ safetyBackup: string }> {
    return this.exclusive('restore', async () => {
      const info = this.get(file);
      if (!info) throw new BackupError('backup.not_found');
      const pending = path.join(this.o.dataDir, 'restore-pending');
      fs.rmSync(pending, { recursive: true, force: true });
      const staging = fs.mkdtempSync(path.join(this.dir, '.tmp-'));
      try {
        await this.checkArchive(path.join(this.dir, file), staging, info.sha256);
      } catch (e) {
        fs.rmSync(staging, { recursive: true, force: true });
        this.journal('restore.refused', { file, by, error: e instanceof Error ? e.message : String(e) });
        throw e;
      }
      // Protection contre l'écrasement : les données actuelles sont d'abord sauvegardées (et vérifiées).
      let safety: BackupInfo;
      try {
        safety = await this.createUnlocked('pre_restore', by, timezone ?? 'Africa/Casablanca');
      } catch (e) {
        fs.rmSync(staging, { recursive: true, force: true });
        throw e;
      }
      if (safety.verifyResult !== 'ok') {
        fs.rmSync(staging, { recursive: true, force: true });
        this.journal('restore.refused', { file, by, error: 'backup.safety_failed' });
        throw new BackupError('backup.safety_failed');
      }
      fs.renameSync(staging, pending);
      fs.writeFileSync(path.join(pending, 'RESTORE.json'), JSON.stringify({ file, by, safetyBackup: safety.file, preparedAt: isoNow() }));
      this.journal('restore.prepared', { file, by, safetyBackup: safety.file });
      return { safetyBackup: safety.file };
    });
  }
}

/**
 * Au démarrage, AVANT d'ouvrir la base : si une restauration a été préparée, remplace la base et les dossiers.
 * Les données remplacées sont gardées dans data/restore-previous (en plus de la sauvegarde de sécurité).
 */
export function applyPendingRestore(dataDir: string): { restored: string } | null {
  const pending = path.join(dataDir, 'restore-pending');
  const marker = path.join(pending, 'RESTORE.json');
  if (!fs.existsSync(marker)) { fs.rmSync(pending, { recursive: true, force: true }); return null; }
  const meta = JSON.parse(fs.readFileSync(marker, 'utf8')) as { file: string; by: string | null; safetyBackup: string };
  const previous = path.join(dataDir, 'restore-previous');
  fs.rmSync(previous, { recursive: true, force: true });
  fs.mkdirSync(previous);
  for (const name of [DB_FILE, `${DB_FILE}-wal`, `${DB_FILE}-shm`, ...BACKUP_DIRS]) {
    const cur = path.join(dataDir, name);
    if (fs.existsSync(cur)) fs.renameSync(cur, path.join(previous, name));
  }
  for (const name of [DB_FILE, ...BACKUP_DIRS]) {
    const src = path.join(pending, name);
    if (fs.existsSync(src)) fs.renameSync(src, path.join(dataDir, name));
  }
  fs.rmSync(pending, { recursive: true, force: true });
  const dir = path.join(dataDir, 'backups');
  fs.mkdirSync(dir, { recursive: true });
  fs.appendFileSync(path.join(dir, 'journal.jsonl'), `${JSON.stringify({ at: isoNow(), event: 'restore.done', file: meta.file, by: meta.by, safetyBackup: meta.safetyBackup })}\n`);
  return { restored: meta.file };
}

/** Sauvegarde automatique (appelée chaque minute) : une fois par jour, à l'heure prévue. */
export async function runAutoBackup(db: DB, svc: BackupService, timezone: string, now = new Date()): Promise<BackupInfo | null> {
  const r = db.prepare("SELECT enabled, config FROM scheduled_job WHERE code = 'backup'").get() as { enabled: number; config: string } | undefined;
  if (!r || r.enabled !== 1 || svc.running) return null;
  const cfg = JSON.parse(r.config) as { time?: string };
  const local = nowLocal(timezone, now);
  if (local.slice(11, 16) < (cfg.time ?? '03:30')) return null;
  const today = local.slice(0, 10);
  const doneToday = svc.list().some((b) => b.kind === 'auto' && nowLocal(timezone, new Date(b.createdAt)).slice(0, 10) === today);
  if (doneToday || svc.lastAutoAttempt === today) return null;
  svc.lastAutoAttempt = today;
  try {
    const info = await svc.create('auto', null, timezone);
    svc.lastAutoError = null;
    return info;
  } catch (e) {
    svc.lastAutoError = e instanceof Error ? e.message : String(e);
    throw e;
  } finally {
    db.prepare("UPDATE scheduled_job SET last_run_at = ? WHERE code = 'backup'").run(isoNow());
  }
}
