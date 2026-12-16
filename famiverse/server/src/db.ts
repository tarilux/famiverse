import Database from 'better-sqlite3';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export type DB = Database.Database;

export function openDatabase(file: string): DB {
  if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new Database(file);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  db.pragma('busy_timeout = 5000');
  db.pragma('synchronous = NORMAL');
  return db;
}

export interface MigrationResult {
  applied: string[];
  current: string[];
}

/**
 * Applique les migrations SQL numérotées (0001_xxx.sql…) qui ne l'ont pas encore été.
 * Chaque migration est appliquée dans une transaction ; une migration déjà appliquée
 * dont le contenu a changé provoque une erreur (protection contre les modifications silencieuses).
 */
export function migrate(db: DB, dir: string): MigrationResult {
  db.exec(`CREATE TABLE IF NOT EXISTS schema_migration (
    version    TEXT PRIMARY KEY,
    checksum   TEXT NOT NULL,
    applied_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now'))
  )`);
  const files = fs.readdirSync(dir).filter((f) => /^\d{4}_.+\.sql$/.test(f)).sort();
  const done = new Map(
    (db.prepare('SELECT version, checksum FROM schema_migration').all() as { version: string; checksum: string }[])
      .map((r) => [r.version, r.checksum]),
  );
  const applied: string[] = [];
  for (const f of files) {
    const sql = fs.readFileSync(path.join(dir, f), 'utf8');
    const sum = crypto.createHash('sha256').update(sql).digest('hex');
    const prev = done.get(f);
    if (prev) {
      if (prev !== sum) throw new Error(`Migration ${f} modifiée après application`);
      continue;
    }
    db.transaction(() => {
      db.exec(sql);
      db.prepare('INSERT INTO schema_migration(version, checksum) VALUES (?, ?)').run(f, sum);
    })();
    applied.push(f);
  }
  return { applied, current: files };
}
