import { z } from 'zod';
import type { DB } from '../db.js';
import { audit } from './audit.js';

const DateStr = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((s) => !Number.isNaN(Date.parse(`${s}T00:00:00Z`)) && new Date(`${s}T00:00:00Z`).toISOString().startsWith(s));

/** Fichier de dates (vacances scolaires, jours fériés) fourni par les parents : FAMIVERSE n'invente aucune date. */
export const CalendarFile = z.object({
  source: z.string().trim().min(1).max(200),
  periods: z.array(z.object({
    kind: z.enum(['school_holiday', 'public_holiday', 'family_off']),
    label: z.string().trim().min(1).max(80),
    start: DateStr,
    end: DateStr,
  }).strict().refine((p) => p.end >= p.start, { message: 'end_before_start' })).min(1).max(200),
}).strict();
export type CalendarFile = z.infer<typeof CalendarFile>;

/**
 * Ajoute les périodes à la famille (la seule, ou celle indiquée). Une période déjà présente
 * (même type, mêmes dates, même nom) est ignorée : on peut relancer l'import sans créer de doublon.
 */
export function importCalendar(db: DB, input: unknown, familyId?: number): { added: number; skipped: number; familyId: number } {
  const file = CalendarFile.parse(input);
  const fam = familyId ?? (db.prepare('SELECT id FROM family ORDER BY id LIMIT 1').get() as { id: number } | undefined)?.id;
  if (!fam) throw new Error('Aucune famille : terminez d’abord la première configuration.');
  return db.transaction(() => {
    const existing = db.prepare("SELECT 1 FROM calendar_off_period WHERE family_id = ? AND kind = ? AND start_date = ? AND end_date = ? AND json_extract(label, '$.fr') = ?");
    const insert = db.prepare('INSERT INTO calendar_off_period(family_id, kind, label, start_date, end_date, source, created_by) VALUES (?,?,?,?,?,?,NULL)');
    let added = 0;
    for (const p of file.periods) {
      if (existing.get(fam, p.kind, p.start, p.end, p.label)) continue;
      insert.run(fam, p.kind, JSON.stringify({ fr: p.label }), p.start, p.end, file.source);
      added++;
    }
    const skipped = file.periods.length - added;
    audit(db, { familyId: fam, actorId: null, action: 'calendar.import', data: { source: file.source, added, skipped } });
    return { added, skipped, familyId: fam };
  })();
}
