import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { childAccess, dayHours, setExtra } from './lib/tabletAccess.js';
import { createKit, seedFamily, type Kit } from './test/kit.js';

let kit: Kit;
let f: Awaited<ReturnType<typeof seedFamily>>;
let fam = 0;
let code = '';
const iso = (s: string) => Date.parse(`${s}:00Z`);

beforeAll(async () => {
  kit = await createKit();
  f = await seedFamily(kit);
  const db = kit.ctx.db;
  fam = (db.prepare('SELECT id FROM family').get() as { id: number }).id;
  db.prepare("UPDATE family SET timezone = 'UTC'").run();
  const off = db.prepare("INSERT INTO calendar_off_period(family_id, kind, label, start_date, end_date) VALUES (?, ?, '{}', ?, ?)");
  off.run(fam, 'public_holiday', '2027-01-14', '2027-01-14'); // un jeudi
  off.run(fam, 'school_holiday', '2027-01-24', '2027-01-31');
  code = (await kit.call('POST', '/api/tv/devices', { cookie: f.papa, body: { name: 'Tablette' } })).json.code;
}, 60_000);
afterEach(() => { vi.useRealTimers(); kit.ctx.db.prepare("DELETE FROM setting WHERE key = 'tablet_extra'").run(); });
afterAll(async () => kit.close());

const login = (userId: number, pin: string, tablet = true) => kit.app.inject({ method: 'POST', url: '/api/auth/login',
  headers: { host: 'famiverse.test', ...(tablet ? { authorization: `TV ${code}` } : {}) }, payload: { userId, pin } });
const cookieOf = (r: Awaited<ReturnType<typeof login>>) => String([r.headers['set-cookie']].flat()[0]).split(';')[0];

describe('Tablette : heures des enfants', () => {
  it('semaine, week-end, vacances, jours fériés et veilles', () => {
    const h = (d: string) => { const x = dayHours(kit.ctx.db, fam, d); return `${x.from}-${x.to} ${x.reason}`; };
    expect(h('2026-12-14')).toBe('19:00-21:00 week');      // lundi
    expect(h('2026-12-17')).toBe('19:00-21:00 week');      // jeudi
    expect(h('2026-12-18')).toBe('18:00-22:00 weekend');   // vendredi
    expect(h('2026-12-20')).toBe('18:00-22:00 weekend');   // dimanche
    expect(h('2027-01-13')).toBe('18:00-22:00 holiday_eve');
    expect(h('2027-01-14')).toBe('18:00-22:00 holiday');
    expect(h('2027-01-25')).toBe('18:00-22:00 vacation');  // lundi de vacances
    expect(h('2027-02-01')).toBe('19:00-21:00 week');
  });

  it('bornes exactes et prochaine ouverture', () => {
    const a = (s: string) => childAccess(kit.ctx.db, fam, f.adamId, iso(s));
    expect(a('2026-12-15T18:59')).toMatchObject({ allowed: false, next: { today: true, from: '19:00', to: '21:00' } });
    expect(a('2026-12-15T19:00')).toMatchObject({ allowed: true, until: '21:00', secondsLeft: 7200 });
    expect(a('2026-12-15T20:59').allowed).toBe(true);
    expect(a('2026-12-15T21:00')).toMatchObject({ allowed: false, next: { today: false, from: '19:00' } });
    expect(a('2026-12-17T21:30').next).toEqual({ today: false, from: '18:00', to: '22:00' }); // jeudi soir : demain vendredi
  });

  it('un parent ouvre plus longtemps, pour aujourd’hui seulement et pour cet enfant', () => {
    const db = kit.ctx.db;
    const a = (s: string, id = f.adamId) => childAccess(db, fam, id, iso(s));
    setExtra(db, fam, [f.adamId], 'm30', iso('2026-12-15T15:00'));
    expect(a('2026-12-15T15:10')).toMatchObject({ allowed: true, until: '15:30', extra: true });
    expect(a('2026-12-15T15:30').allowed).toBe(false);
    expect(a('2026-12-15T15:10', f.linaId).allowed).toBe(false);
    setExtra(db, fam, [f.adamId], 'h1', iso('2026-12-15T18:30')); // rejoint les heures normales
    expect(a('2026-12-15T18:40').until).toBe('21:00');
    setExtra(db, fam, [f.adamId], 'h1', iso('2026-12-15T20:30')); // prolonge la fin
    expect(a('2026-12-15T21:30')).toMatchObject({ allowed: true, until: '22:00' });
    setExtra(db, fam, [f.adamId], 'day', iso('2026-12-15T21:30'));
    expect(a('2026-12-15T23:00').until).toBe('23:59');
    expect(a('2026-12-16T00:10').allowed).toBe(false);
    setExtra(db, fam, [f.adamId], 'off', iso('2026-12-15T21:30'));
    expect(a('2026-12-15T21:31').allowed).toBe(false);
  });

  it('connexion refusée hors des heures sur la tablette seulement ; la session se ferme à l’heure de fin', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(iso('2026-12-15T18:00'));
    const no = await login(f.adamId, '2222');
    expect(no.statusCode).toBe(403);
    expect(JSON.parse(no.body).error).toMatchObject({ code: 'tablet.closed', details: { today: true, from: '19:00', to: '21:00' } });
    expect((await login(f.adamId, '2222', false)).statusCode).toBe(200); // téléphone : pas de limite
    const papa = await login(f.papaId, '274819');
    expect(papa.statusCode).toBe(200);                                   // parent : pas de limite
    expect((await kit.call('GET', '/api/tablet/session', { cookie: cookieOf(papa) })).json.limited).toBe(false);

    vi.setSystemTime(iso('2026-12-15T20:57'));
    const yes = await login(f.adamId, '2222');
    expect(yes.statusCode).toBe(200);
    const adam = cookieOf(yes);
    expect((await kit.call('GET', '/api/tablet/session', { cookie: adam })).json).toEqual({ limited: true, secondsLeft: 180, until: '21:00' });
    vi.setSystemTime(iso('2026-12-15T21:00'));
    expect((await kit.call('GET', '/api/auth/me', { cookie: adam })).status).toBe(401);
    expect((await kit.call('GET', '/api/auth/me', { cookie: cookieOf(papa) })).status).toBe(200);
    vi.setSystemTime(iso('2026-12-16T19:30'));
    expect((await kit.call('GET', '/api/auth/me', { cookie: adam })).status).toBe(401); // il faut se reconnecter
  });

  it('seuls les parents changent les exceptions', async () => {
    const body = { childIds: [f.adamId], mode: 'h1' };
    expect((await kit.call('POST', '/api/tablet/extra', { cookie: f.adam, body })).status).toBe(403);
    expect((await kit.call('POST', '/api/tablet/extra', { body, headers: { authorization: `TV ${code}` } })).status).toBe(401);
    expect((await kit.call('POST', '/api/tablet/extra', { cookie: f.papa, body: { ...body, childIds: [f.papaId] } })).status).toBe(404);
    expect((await kit.call('POST', '/api/tablet/extra', { cookie: f.papa, body })).status).toBe(200);
    expect((await kit.call('GET', '/api/tablet/access', { cookie: f.adam })).status).toBe(403);
    const r = await kit.call('GET', '/api/tablet/access', { headers: { authorization: `TV ${code}` } });
    expect(r.json.children.find((c: { childId: number }) => c.childId === f.adamId)).toMatchObject({ allowed: true });
  });
});
