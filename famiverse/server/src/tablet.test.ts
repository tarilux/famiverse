import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FRESH_MS, KEEP_MS, parseWeather, WeatherService, weatherUrl } from './lib/weather.js';
import { createKit, seedFamily, type Kit } from './test/kit.js';

let kit: Kit;
let f: Awaited<ReturnType<typeof seedFamily>>;
let today = '';
/* eslint-disable @typescript-eslint/no-explicit-any */
const call = (m: string, url: string, body?: unknown, cookie: string = f.papa) => kit.call(m, url, { cookie, ...(body !== undefined ? { body } : {}) });

beforeAll(async () => {
  kit = await createKit();
  f = await seedFamily(kit);
  today = (await call('GET', '/api/occurrences')).json.today;
}, 60_000);
afterAll(async () => kit.close());

describe('Tablette : tableau du jour', () => {
  it('réservé à un écran relié (ou à l’aperçu d’un parent)', async () => {
    expect((await kit.call('GET', '/api/tablet/board')).status).toBe(401);
    expect((await call('GET', '/api/tablet/board', undefined, f.lina)).status).toBe(401);
    expect((await call('GET', '/api/tablet/board')).status).toBe(200);
  });

  it('distance de réveil de la caméra : 70 cm par défaut, réglable par un parent, valeurs prévues seulement', async () => {
    expect((await call('GET', '/api/tablet/board')).json.wakeCm).toBe(70);
    expect((await call('PUT', '/api/tv/settings', { wakeCm: 60 })).status).toBe(400);
    expect((await call('PUT', '/api/tv/settings', { wakeCm: 50 }, f.lina)).status).toBe(403);
    expect((await call('PUT', '/api/tv/settings', { wakeCm: 50 })).status).toBe(200);
    expect((await call('GET', '/api/tablet/board')).json.wakeCm).toBe(50);
    expect((await call('PUT', '/api/tv/settings', { wakeCm: 70 })).status).toBe(200);
  });

  it('missions avec coches, repas, rendez-vous et comptes à rebours ; jamais les oublis ni « Parents seulement »', async () => {
    const code = (await call('POST', '/api/tv/devices', { name: 'Tablette' })).json.code as string;
    const board = async () => (await kit.call('GET', '/api/tablet/board', { headers: { authorization: `TV ${code}`, 'x-famiverse-app': 'tablet/1/1.0.0' } })).json;

    for (const t of ['Lit', 'Dents', 'Table', 'Oubli', 'Cartable']) {
      expect((await call('POST', '/api/tasks', { title: { fr: t }, coins: 1, xp: 1, recurrence: { type: 'once' }, startDate: today, childIds: [f.adamId] })).status).toBe(201);
    }
    const db = kit.ctx.db;
    const idOf = (t: string) => (db.prepare("SELECT id FROM occurrence WHERE child_id = ? AND json_extract(title_snapshot,'$.fr') = ?").get(f.adamId, t) as { id: number }).id;
    expect((await call('POST', '/api/occurrences/validate', { ids: [idOf('Lit')] })).status).toBe(200);
    expect((await call('POST', `/api/occurrences/${idOf('Dents')}/submit`, {}, f.adam)).status).toBe(200);
    db.prepare("UPDATE occurrence SET status = 'missed' WHERE id = ?").run(idOf('Oubli'));
    db.prepare("UPDATE occurrence SET status = 'rejected' WHERE id = ?").run(idOf('Cartable'));

    await call('PUT', '/api/meals/menu', { date: today, slot: 'dinner', text: 'Soupe' });
    const ev = { category: 'other', date: today, startTime: '17:00', repeat: 'none', personIds: [f.adamId], endTime: null, remindEve: false, remindHour: false, countdown: false, parentsOnly: false };
    for (const x of [{ title: 'Dentiste' }, { title: 'Surprise', parentsOnly: true, personIds: [f.papaId] }]) {
      expect((await call('POST', '/api/agenda/events', { ...ev, ...x })).status).toBe(201);
    }

    const b = await board();
    const adam = b.missions.find((m: any) => m.childId === f.adamId).missions;
    expect(Object.fromEntries(adam.map((m: any) => [m.title.fr, m.state]))).toEqual({ Lit: 'done', Dents: 'waiting', Table: 'todo', Cartable: 'todo' });
    expect(b.missions.find((m: any) => m.childId === f.linaId).missions).toEqual([]);
    expect(b.meals).toEqual({ lunch: null, dinner: 'Soupe' });
    expect(b.events).toMatchObject([{ title: 'Dentiste', time: '17:00', persons: ['Adam'] }]);
    expect(b.countdowns.some((c: any) => c.kind === 'birthday' && c.title.fr === 'Lina')).toBe(true);
    expect(b.weather).toBeNull(); // pas d'appel à Internet pendant les tests
    const raw = JSON.stringify(b);
    for (const bad of ['Oubli', 'Surprise', 'missed', 'rejected', 'coins', 'penalt']) expect(raw).not.toContain(bad);

    // La page 📺 Télé voit la version de l'appli de la tablette.
    expect((await call('GET', '/api/tv/settings')).json.devices[0].app).toEqual({ kind: 'tablet', versionCode: 1, versionName: '1.0.0' });
  });
});

describe('Tablette : météo', () => {
  const day = '2026-12-15', t0 = 1_800_000_000_000;
  const body = { current: { temperature_2m: 17.6, weather_code: 61, is_day: 1 }, daily: { time: [day], temperature_2m_max: [19.4], temperature_2m_min: [11.2], precipitation_probability_max: [70] } };
  it('demande seulement la ville, relit des nombres, garde la dernière 3 h puis la retire', async () => {
    expect(weatherUrl()).toContain('latitude=33.57&longitude=-7.59');
    expect(() => parseWeather({ current: {}, daily: { time: [day] } }, t0)).toThrow();
    let n = 0, ok = true;
    const get = (async () => { n++; if (!ok) throw new Error('hors ligne'); return new Response(JSON.stringify(body)); }) as typeof fetch;
    const { mkdtempSync } = await import('node:fs');
    const dir = mkdtempSync('/tmp/fv-w-');
    const w = new WeatherService(dir, true, get);
    expect(w.current(day, t0)).toBeNull();
    await w.refresh(t0);
    expect(w.current(day, t0 + 1000)).toMatchObject({ temp: 18, min: 11, max: 19, rain: 70, code: 61, city: { fr: 'Casablanca' } });
    expect(n).toBe(2);
    ok = false;
    expect(w.current(day, t0 + FRESH_MS + 1000)).not.toBeNull(); // redemandée en arrière-plan, l'ancienne reste
    await new Promise((r) => setTimeout(r, 20));
    expect(n).toBe(3);
    expect(w.current(day, t0 + KEEP_MS + 1)).toBeNull();
    expect(w.current('2026-12-16', t0 + 2000)).toBeNull();
    expect(new WeatherService(dir, false).current(day, t0 + 1000)).toMatchObject({ temp: 18 }); // relue après un redémarrage
  });
});
