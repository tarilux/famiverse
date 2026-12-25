import fs from 'node:fs';
import path from 'node:path';
import type { DB } from '../../db.js';
import { isoNow } from '../dates.js';
import { escposFromPng } from './escpos.js';
import type { Printer } from './printer.js';
import { DEFAULT_SETTINGS, renderTicket, type PrintSettings, type TicketSpec } from './render.js';

export type JobKind = 'mission_ticket' | 'progress_ticket' | 'document' | 'certificate' | 'image';
export type JobOrigin = 'manual' | 'auto' | 'reprint';

/**
 * Centre d'impression : file d'attente (une impression à la fois, dans l'ordre), rendu des tickets,
 * envoi à l'imprimante. Les travaux attendent tant que l'imprimante n'est pas disponible.
 */
export class PrintService {
  private running: Promise<void> | null = null;
  readonly dir: string;

  constructor(private db: DB, readonly printer: Printer, readonly dataDir: string, private log?: { error: (o: unknown, m: string) => void }) {
    this.dir = path.join(dataDir, 'prints');
    fs.mkdirSync(this.dir, { recursive: true });
    // Un travail « en cours » lors d'un arrêt du serveur n'est pas relancé seul (risque de double impression).
    db.prepare("UPDATE print_job SET status = 'failed', error = 'interrupted', finished_at = ? WHERE status = 'printing'").run(isoNow());
  }

  settings(familyId: number): PrintSettings {
    const row = this.db.prepare("SELECT value FROM setting WHERE family_id = ? AND key = 'printer'").get(familyId) as { value: string } | undefined;
    return { ...DEFAULT_SETTINGS, ...(row ? (JSON.parse(row.value) as Partial<PrintSettings>) : {}) };
  }

  saveSettings(familyId: number, s: PrintSettings): void {
    this.db.prepare(`INSERT INTO setting(family_id, key, value, updated_at) VALUES (?, 'printer', ?, ?)
        ON CONFLICT(family_id, key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`).run(familyId, JSON.stringify(s), isoNow());
  }

  render(familyId: number, spec: TicketSpec): Buffer {
    return renderTicket(spec, this.settings(familyId)).png;
  }

  filePath(jobId: number): string { return path.join(this.dir, `job-${jobId}.png`); }

  /** Ajoute un travail : l'image est préparée tout de suite (c'est elle qui sera imprimée et montrée en aperçu). */
  enqueue(j: { familyId: number; kind: JobKind; childId: number | null; spec?: TicketSpec; png?: Buffer; origin: JobOrigin;
    requestedBy: number | null; payload?: Record<string, unknown>; reprintOf?: number | null }): number {
    const png = j.png ?? this.render(j.familyId, j.spec!);
    const id = Number(this.db.prepare(`INSERT INTO print_job(family_id, kind, child_id, payload, status, origin, reprint_of, requested_by)
        VALUES (?,?,?,?, 'queued', ?,?,?)`).run(j.familyId, j.kind, j.childId, JSON.stringify(j.payload ?? {}), j.origin, j.reprintOf ?? null, j.requestedBy).lastInsertRowid);
    const file = this.filePath(id);
    fs.writeFileSync(file, png);
    this.db.prepare('UPDATE print_job SET rendered_path = ? WHERE id = ?').run(path.basename(file), id);
    return id;
  }

  /** Lance le traitement de la file (sans attendre). Renvoie la promesse du traitement en cours. */
  kick(): Promise<void> {
    if (!this.running) this.running = this.drain().finally(() => { this.running = null; });
    return this.running;
  }

  private async drain(): Promise<void> {
    for (;;) {
      const state = this.printer.state();
      if (state !== 'ready' && state !== 'simulated') return;
      const job = this.db.prepare("SELECT id, family_id, rendered_path FROM print_job WHERE status = 'queued' ORDER BY id LIMIT 1").get() as
        { id: number; family_id: number; rendered_path: string | null } | undefined;
      if (!job) return;
      const taken = this.db.prepare("UPDATE print_job SET status = 'printing' WHERE id = ? AND status = 'queued'").run(job.id);
      if (!taken.changes) continue; // annulé entre-temps
      try {
        if (!job.rendered_path) throw new Error('print.no_image');
        const png = fs.readFileSync(path.join(this.dir, job.rendered_path));
        await this.printer.write(await escposFromPng(png, this.settings(job.family_id)));
        this.db.prepare("UPDATE print_job SET status = 'done', error = NULL, finished_at = ? WHERE id = ?").run(isoNow(), job.id);
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        if (msg === 'printer.absent') { // imprimante débranchée : le travail reprend sa place dans la file
          this.db.prepare("UPDATE print_job SET status = 'queued' WHERE id = ?").run(job.id);
          return;
        }
        this.log?.error({ err: e, jobId: job.id }, 'impression échouée');
        this.db.prepare("UPDATE print_job SET status = 'failed', error = ?, finished_at = ? WHERE id = ?").run(msg.slice(0, 200), isoNow(), job.id);
        if (msg === 'printer.timeout') return; // inutile d'insister : on réessaiera plus tard
      }
    }
  }
}
