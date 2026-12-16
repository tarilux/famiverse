import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AppContext } from '../app.js';
import { requireParent, requireSuperAdmin } from '../auth.js';
import { audit } from '../lib/audit.js';
import { BackupError } from '../lib/backup.js';
import { AppError, badRequest, notFound } from '../lib/errors.js';
import { verifyPin } from '../lib/pin.js';
import { familyTimezone } from '../lib/profiles.js';

const FileParam = z.object({ file: z.string().regex(/^famiverse-[\w-]+\.tar\.gz$/) });
const MAX_IMPORT_BYTES = 2 * 1024 * 1024 * 1024;

/** Traduit une erreur de sauvegarde en réponse claire pour l'interface. */
function asAppError(e: unknown): never {
  if (e instanceof BackupError) {
    const [code, detail] = e.message.split(':');
    throw new AppError(code === 'backup.busy' ? 409 : 422, code, detail ? { detail } : undefined);
  }
  throw e;
}

/**
 * Sauvegardes : liste et journal, sauvegarde manuelle, vérification (restauration d'essai), export (téléchargement),
 * import d'une archive, programmation, restauration (super administrateur, avec son code).
 */
export async function backupRoutes(app: FastifyInstance, { db, config, backup }: AppContext): Promise<void> {
  const tz = (familyId: number) => familyTimezone(db, familyId);

  const schedule = () => {
    const r = db.prepare("SELECT enabled, config, last_run_at FROM scheduled_job WHERE code = 'backup'").get() as { enabled: number; config: string; last_run_at: string | null };
    const c = JSON.parse(r.config) as { time?: string; keep_versions?: number };
    return { enabled: r.enabled === 1, time: c.time ?? '03:30', keepVersions: backup.keepVersions(), lastRunAt: r.last_run_at };
  };

  app.get('/api/backups', async (req) => {
    requireParent(req);
    return { backups: backup.list(), journal: backup.readJournal(60), schedule: schedule(), external: backup.externalState(), running: backup.running };
  });

  app.post('/api/backups', async (req, reply) => {
    const u = requireParent(req);
    try {
      const info = await backup.create('manual', u.firstName, tz(u.familyId));
      audit(db, { familyId: u.familyId, actorId: u.id, action: 'backup.create', data: { file: info.file, verified: info.verifyResult } });
      reply.code(201);
      return { backup: info };
    } catch (e) { return asAppError(e); }
  });

  app.post('/api/backups/:file/verify', async (req) => {
    const u = requireParent(req);
    const { file } = FileParam.parse(req.params);
    try {
      const info = await backup.verify(file);
      audit(db, { familyId: u.familyId, actorId: u.id, action: 'backup.verify', data: { file, result: info.verifyResult } });
      return { backup: info };
    } catch (e) { return asAppError(e); }
  });

  // Export : télécharger l'archive (pour la garder ailleurs).
  app.get('/api/backups/:file/download', async (req, reply) => {
    const u = requireParent(req);
    const { file } = FileParam.parse(req.params);
    if (!backup.get(file)) throw notFound('backup.not_found');
    audit(db, { familyId: u.familyId, actorId: u.id, action: 'backup.download', data: { file } });
    reply.header('Content-Disposition', `attachment; filename="${file}"`).header('Cache-Control', 'no-store').type('application/gzip');
    return reply.send(fs.createReadStream(backup.archivePath(file)));
  });

  // Import d'une archive (par exemple pour retrouver ses données sur un nouvel appareil).
  app.post('/api/backups/import', async (req, reply) => {
    const u = requireSuperAdmin(req);
    const part = await req.file({ limits: { fileSize: MAX_IMPORT_BYTES, files: 1 } });
    if (!part) throw badRequest('backup.file_required');
    const tmp = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'famiverse-import-')), 'upload.tar.gz');
    try {
      await pipeline(part.file, fs.createWriteStream(tmp));
      if (part.file.truncated) throw new AppError(413, 'backup.too_large');
      const info = await backup.importArchive(tmp, u.firstName);
      audit(db, { familyId: u.familyId, actorId: u.id, action: 'backup.import', data: { file: info.file } });
      reply.code(201);
      return { backup: info };
    } catch (e) { return asAppError(e); } finally {
      fs.rmSync(path.dirname(tmp), { recursive: true, force: true });
    }
  });

  app.put('/api/backups/schedule', async (req) => {
    const u = requireSuperAdmin(req);
    const b = z.object({
      enabled: z.boolean(),
      time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
      keepVersions: z.number().int().min(1).max(60),
    }).strict().parse(req.body);
    db.prepare("UPDATE scheduled_job SET enabled = ?, config = ?, updated_by = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%SZ','now') WHERE code = 'backup'")
      .run(b.enabled ? 1 : 0, JSON.stringify({ time: b.time, keep_versions: b.keepVersions }), u.id);
    audit(db, { familyId: u.familyId, actorId: u.id, action: 'backup.schedule', data: b });
    return { schedule: schedule() };
  });

  // Restauration : réservée au super administrateur, qui redonne son code (protection contre une erreur de manipulation).
  app.post('/api/backups/:file/restore', async (req) => {
    const u = requireSuperAdmin(req);
    const { file } = FileParam.parse(req.params);
    const { pin } = z.object({ pin: z.string().regex(/^\d{4,6}$/) }).strict().parse(req.body);
    const row = db.prepare('SELECT pin_hash FROM user WHERE id = ?').get(u.id) as { pin_hash: string };
    if (!(await verifyPin(pin, row.pin_hash))) throw new AppError(403, 'backup.wrong_pin');
    let res: { safetyBackup: string };
    try { res = await backup.prepareRestore(file, u.firstName, tz(u.familyId)); } catch (e) { return asAppError(e); }
    audit(db, { familyId: u.familyId, actorId: u.id, action: 'backup.restore', data: { file, safetyBackup: res.safetyBackup } });
    // Le remplacement se fait au redémarrage (Docker relance FAMIVERSE automatiquement).
    if (config.backgroundJobs) setTimeout(() => { app.log.info({ file }, 'redémarrage pour restauration'); process.exit(0); }, 800);
    return { ok: true, safetyBackup: res.safetyBackup, restarting: config.backgroundJobs };
  });
}
