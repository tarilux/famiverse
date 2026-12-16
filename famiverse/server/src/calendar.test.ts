import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { importCalendar } from './lib/calendar.js';
import { DEFAULT_AUTO, offReason } from './lib/print/auto.js';
import { createKit, seedFamily, type Kit } from './test/kit.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const MOROCCO = JSON.parse(fs.readFileSync(path.join(here, '..', '..', 'deploy', 'calendrier-maroc-2026-2027.json'), 'utf8'));

let kit: Kit;
afterEach(async () => { await kit?.close(); });

describe('Import du calendrier (vacances scolaires et jours fériés)', () => {
  it('importe le fichier du Maroc 2026-2027, sans doublon si on relance', async () => {
    kit = await createKit();
    const f = await seedFamily(kit);
    const first = importCalendar(kit.ctx.db, MOROCCO);
    expect(first.added).toBe(MOROCCO.periods.length);
    expect(first.skipped).toBe(0);
    const again = importCalendar(kit.ctx.db, MOROCCO);
    expect(again).toMatchObject({ added: 0, skipped: MOROCCO.periods.length });

    // Visible par les parents dans le calendrier, avec sa source
    const cal = await kit.call('GET', '/api/calendar', { cookie: f.papa });
    expect(cal.json.periods).toHaveLength(MOROCCO.periods.length);
    const dec = cal.json.periods.find((p: { startDate: string }) => p.startDate === '2026-12-06');
    expect(dec).toMatchObject({ kind: 'school_holiday', endDate: '2026-12-13', label: { fr: 'Deuxièmes vacances mi-trimestrielles' }, source: MOROCCO.source });
    // Les enfants n'y ont pas accès
    expect((await kit.call('GET', '/api/calendar', { cookie: f.lina })).status).toBe(403);
    // Trace dans le journal
    const n = (kit.ctx.db.prepare("SELECT count(*) AS n FROM audit_log WHERE action = 'calendar.import'").get() as { n: number }).n;
    expect(n).toBe(2);
  }, 30_000);

  it('les dates importées sont prises en compte par l’impression automatique', async () => {
    kit = await createKit();
    await seedFamily(kit);
    importCalendar(kit.ctx.db, MOROCCO);
    const fam = 1;
    expect(offReason(kit.ctx.db, fam, '2026-12-07', DEFAULT_AUTO)).toBe('school_holiday');   // lundi, vacances
    expect(offReason(kit.ctx.db, fam, '2027-01-11', DEFAULT_AUTO)).toBe('public_holiday');   // lundi, férié
    expect(offReason(kit.ctx.db, fam, '2026-12-14', DEFAULT_AUTO)).toBeNull();               // lundi, reprise
    // Cases « sauter » décochées : on imprime quand même
    const noSkip = { ...DEFAULT_AUTO, skip_school_holidays: false, skip_public_holidays: false };
    expect(offReason(kit.ctx.db, fam, '2026-12-07', noSkip)).toBeNull();
    expect(offReason(kit.ctx.db, fam, '2027-01-11', noSkip)).toBeNull();
  }, 30_000);

  it('refuse un fichier faux sans rien enregistrer', async () => {
    kit = await createKit();
    await seedFamily(kit);
    const base = { source: 'test', periods: [{ kind: 'public_holiday', label: 'Ok', start: '2027-01-01', end: '2027-01-01' }] };
    const bad = [
      { ...base, periods: [...base.periods, { kind: 'public_holiday', label: 'Date impossible', start: '2027-02-30', end: '2027-02-30' }] },
      { ...base, periods: [...base.periods, { kind: 'school_holiday', label: 'À l’envers', start: '2027-03-28', end: '2027-03-21' }] },
      { ...base, periods: [...base.periods, { kind: 'birthday', label: 'Type inconnu', start: '2027-03-01', end: '2027-03-01' }] },
      { periods: base.periods },
    ];
    for (const b of bad) expect(() => importCalendar(kit.ctx.db, b)).toThrow();
    expect((kit.ctx.db.prepare('SELECT count(*) AS n FROM calendar_off_period').get() as { n: number }).n).toBe(0);
  }, 30_000);

  it('refuse l’import tant que la famille n’existe pas', async () => {
    kit = await createKit();
    expect(() => importCalendar(kit.ctx.db, MOROCCO)).toThrow(/famille/);
  });
});
