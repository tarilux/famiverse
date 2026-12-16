import { createCanvas } from '@napi-rs/canvas';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { BIRTHDAY_COINS, BIRTHDAY_XP, isBirthdayOn, nextBirthday, runBirthdays, upcomingBirthdays } from './lib/birthdays.js';
import { addDays } from './lib/dates.js';
import { sweepMissed } from './lib/penalties.js';
import { suggestPicto } from './lib/pictos.js';
import { createKit, HOST, seedFamily, type Kit } from './test/kit.js';

let kit: Kit;
let f: Awaited<ReturnType<typeof seedFamily>>;
let today = '';
let base = ''; // 1er jour du mois prochain

/* eslint-disable @typescript-eslint/no-explicit-any */
const call = (m: string, url: string, body?: unknown, cookie = f.papa) => kit.call(m, url, { cookie, ...(body !== undefined ? { body } : {}) });
const day = (n: number) => addDays(base, n);
const noon = (d: string) => new Date(Date.parse(`${d}T12:00:00Z`));
const bal = async (childId: number) => (await call('GET', `/api/children/${childId}`)).json.child.balance as { coins: number; xp: number };
const catId = (code: string) => (kit.ctx.db.prepare("SELECT id FROM category WHERE code = ? AND scope = 'mission'").get(code) as { id: number }).id;
async function mission(childId: number, date: string, body: Record<string, unknown> = {}) {
  const r = await call('POST', '/api/tasks', { startDate: date, coins: 10, xp: 15, title: { fr: `Mission ${Math.random()}` }, childIds: [childId], ...body });
  expect(r.status).toBe(201);
  const all = (await call('GET', `/api/occurrences?from=${date}&to=${date}`)).json.occurrences as any[];
  return { task: r.json.task, occ: all.find((o) => o.taskId === r.json.task.id && o.childId === childId) };
}
const setBirthday = (childId: number, age: number, date: string) =>
  call('PATCH', `/api/children/${childId}`, { birthDate: `${Number(date.slice(0, 4)) - age}${date.slice(4)}` });

beforeAll(async () => {
  kit = await createKit();
  f = await seedFamily(kit); // Lina 4 ans, Adam 11 ans (nés un 1er janvier)
  today = (await call('GET', '/api/occurrences')).json.today;
  base = addDays(`${today.slice(0, 7)}-28`, 4).slice(0, 7) + '-01';
  await call('POST', `/api/children/${f.linaId}/adjustments`, { direction: 'credit', coins: 20, xp: 0, reason: 'Départ' });
  // Nés un 1er janvier dans le kit : on déplace les anniversaires loin des jours testés (le 1er du mois prochain peut être un 1er janvier).
  const y = Number(today.slice(0, 4)) - (today.slice(5) < '06-15' ? 1 : 0);
  await call('PATCH', `/api/children/${f.linaId}`, { birthDate: `${y - 4}-06-15` });
  await call('PATCH', `/api/children/${f.adamId}`, { birthDate: `${y - 11}-06-15` });
}, 60_000);
afterAll(async () => kit.close());

describe('Missions facultatives', () => {
  it('une mission facultative oubliée ne compte jamais comme oubli ; une obligatoire oui', async () => {
    const opt = await mission(f.linaId, base, { optional: true });
    const req = await mission(f.linaId, base);
    expect(opt.task.optional).toBe(true);
    expect(opt.occ.optional).toBe(true);
    expect(req.occ.optional).toBe(false);
    expect(sweepMissed(kit.ctx.db, noon(day(3)))).toBe(1); // seulement l'obligatoire
    const st = (id: number) => (kit.ctx.db.prepare('SELECT status FROM occurrence WHERE id = ?').get(id) as { status: string }).status;
    expect(st(req.occ.id)).toBe('missed');
    expect(st(opt.occ.id)).toBe('excused');
    const pens = (await call('GET', `/api/penalties?month=${base.slice(0, 7)}`)).json.penalties as any[];
    expect(pens).toHaveLength(1);
    expect(pens[0].occurrenceId ?? pens[0].occurrence?.id ?? req.occ.id).toBe(req.occ.id);
  });

  it('une mission facultative faite rapporte ses pièces normalement ; on peut la rendre obligatoire', async () => {
    const d = day(10);
    const opt = await mission(f.adamId, d, { optional: true, coins: 7 });
    kit.ctx.db.prepare("UPDATE occurrence SET status = 'submitted' WHERE id = ?").run(opt.occ.id);
    const before = await bal(f.adamId);
    expect((await call('POST', '/api/occurrences/validate', { ids: [opt.occ.id] })).status).toBe(200);
    expect((await bal(f.adamId)).coins).toBe(before.coins + 7);
    const other = await mission(f.adamId, day(12), { optional: true });
    const p = await call('PATCH', `/api/tasks/${other.task.id}`, { optional: false });
    expect(p.json.task.optional).toBe(false);
    const occ = (await call('GET', `/api/occurrences?from=${day(12)}&to=${day(12)}`)).json.occurrences.find((o: any) => o.taskId === other.task.id);
    expect(occ.optional).toBe(false);
  });
});

describe("Jour d'anniversaire d'un enfant", () => {
  it("dispensé de ses missions ce jour-là, sauf l'hygiène ; la veille rien ne change", async () => {
    const bday = day(5);
    await setBirthday(f.adamId, 11, bday);
    const hyg = await mission(f.adamId, bday, { categoryId: catId('hygiene') });
    const home = await mission(f.adamId, bday, { categoryId: catId('household') });
    const before = await mission(f.adamId, day(4), { categoryId: catId('household') });
    expect(hyg.occ.optional).toBe(false);
    expect(home.occ.optional).toBe(true);
    expect(before.occ.optional).toBe(false);
  });

  it('cadeau : +50 pièces et +100 XP une seule fois ; toute la famille est prévenue', async () => {
    const bday = day(5);
    const b0 = await bal(f.adamId);
    runBirthdays(kit.ctx.db, noon(bday));
    runBirthdays(kit.ctx.db, noon(bday));
    const b1 = await bal(f.adamId);
    expect(b1.coins - b0.coins).toBe(BIRTHDAY_COINS);
    expect(b1.xp - b0.xp).toBe(BIRTHDAY_XP);
    const n = (await call('GET', '/api/notifications', undefined, f.lina)).json.notifications as any[];
    expect(n.filter((x) => x.type === 'family_event' && x.payload.event === 'birthday_today' && x.payload.name === 'Adam')).toHaveLength(1);
    const mine = (await call('GET', '/api/notifications', undefined, f.adam)).json.notifications as any[];
    expect(mine.some((x) => x.payload?.event === 'birthday_bonus')).toBe(true);
    expect(mine.some((x) => x.payload?.event === 'birthday_today')).toBe(false);
    const led = (await call('GET', `/api/ledger?childId=${f.adamId}`)).json.entries as any[];
    expect(led.filter((e) => e.reason === 'birthday')).toHaveLength(2);
  });

  it('29 février : fêté le 28 février les années non bissextiles', () => {
    expect(isBirthdayOn(2, 29, '2027-02-28')).toBe(true);
    expect(isBirthdayOn(2, 29, '2028-02-28')).toBe(false);
    expect(isBirthdayOn(2, 29, '2028-02-29')).toBe(true);
    expect(nextBirthday(12, 31, '2026-12-30')).toEqual({ date: '2026-12-31', inDays: 1 });
  });
});

describe('Anniversaires des proches', () => {
  it('les parents gèrent la liste ; les dates impossibles sont refusées ; les enfants ne la modifient pas', async () => {
    const d3 = day(3), d9 = day(9);
    const m = await call('POST', '/api/birthdays', { name: 'Mamie', relation: 'Grand-mère', month: Number(d3.slice(5, 7)), day: Number(d3.slice(8)), year: 1956 });
    expect(m.status).toBe(201);
    await call('POST', '/api/birthdays', { name: 'Oncle Karim', month: Number(d9.slice(5, 7)), day: Number(d9.slice(8)) });
    expect((await call('POST', '/api/birthdays', { name: 'X', month: 2, day: 30 })).status).toBe(400);
    expect((await call('POST', '/api/birthdays', { name: 'X', month: 1, day: 1 }, f.adam)).status).toBe(403);
    // Rappels 7 jours avant : Mamie (dans 3 jours) et Adam (dans 5 jours), pas Karim (dans 9 jours)
    const up = upcomingBirthdays(kit.ctx.db, (kit.ctx.db.prepare('SELECT family_id FROM user WHERE id = ?').get(f.adamId) as any).family_id, base);
    expect(up.map((x) => [x.name, x.inDays])).toEqual([['Mamie', 3], ['Adam', 5]]);
    expect(up[0].age).toBe(Number(d3.slice(0, 4)) - 1956);
    // Les enfants voient les rappels mais pas la liste à gérer
    const child = (await call('GET', '/api/birthdays', undefined, f.lina)).json;
    expect(child.relatives).toEqual([]);
    expect((await call('GET', '/api/birthdays')).json.relatives.map((r: any) => r.name)).toEqual(expect.arrayContaining(['Mamie', 'Oncle Karim']));
    expect((await call('POST', `/api/birthdays/${m.json.relative.id}/archive`)).status).toBe(200);
    expect((await call('GET', '/api/birthdays')).json.relatives.map((r: any) => r.name)).not.toContain('Mamie');
  });
});

describe("Cadeaux des frères et sœurs (le jour J)", () => {
  it("Lina offre des pièces à Adam avec un petit mot ; tout est noté et ne s'annule pas", async () => {
    await setBirthday(f.adamId, 11, today);
    const a0 = await bal(f.adamId), l0 = await bal(f.linaId);
    // Le cadeau d'anniversaire d'Adam arrive dès qu'on ouvre l'accueil
    await call('GET', '/api/birthdays', undefined, f.adam);
    expect((await bal(f.adamId)).coins).toBe(a0.coins + BIRTHDAY_COINS);
    const g = await call('POST', '/api/birthdays/gift', { toChildId: f.adamId, coins: 5, message: 'Joyeux anniversaire !' }, f.lina);
    expect(g.status).toBe(201);
    expect((await bal(f.linaId)).coins).toBe(l0.coins - 5);
    expect((await bal(f.adamId)).coins).toBe(a0.coins + BIRTHDAY_COINS + 5);
    const led = (await call('GET', `/api/ledger?childId=${f.adamId}`)).json.entries as any[];
    const entry = led.find((e) => e.gift);
    expect(entry.gift).toEqual({ fromName: 'Lina', toName: 'Adam', message: 'Joyeux anniversaire !' });
    expect((await call('POST', `/api/ledger/${entry.id}/correct`, { reason: 'non' })).status).toBe(400);
    const n = (await call('GET', '/api/notifications', undefined, f.adam)).json.notifications as any[];
    expect(n.some((x) => x.payload?.event === 'birthday_gift' && x.payload.coins === 5)).toBe(true);
    // Refus : plus que sa tirelire, à soi-même, à un enfant dont ce n'est pas l'anniversaire, par un parent
    expect((await call('POST', '/api/birthdays/gift', { toChildId: f.adamId, coins: 100_000 }, f.lina)).status).toBe(409);
    expect((await call('POST', '/api/birthdays/gift', { toChildId: f.linaId, coins: 1 }, f.lina)).status).toBe(400);
    expect((await call('POST', '/api/birthdays/gift', { toChildId: f.linaId, coins: 1 }, f.adam)).json.error.code).toBe('gift.not_birthday');
    expect((await call('POST', '/api/birthdays/gift', { toChildId: f.adamId, coins: 1 })).status).toBe(403);
  });
});

describe('Pictogrammes et photos des missions', () => {
  it('pictogramme proposé selon le titre, ou choisi par le parent', async () => {
    expect(suggestPicto({ fr: 'Se brosser les dents' }, 'hygiene')).toBe('🪥');
    expect(suggestPicto({ ar: 'ترتيب ألعابه' }, null)).toBe('🧸');
    expect(suggestPicto({ fr: 'Quelque chose' }, 'school')).toBe('📚');
    const a = await mission(f.linaId, day(15), { title: { fr: 'Ranger ses chaussures' } });
    expect(a.occ.picto).toBe('👟');
    expect(a.task.pictoSuggested).toBe('👟');
    const b = await mission(f.linaId, day(15), { picto: '🐶' });
    expect(b.occ.picto).toBe('🐶');
    expect((await call('POST', '/api/tasks', { startDate: day(15), coins: 1, xp: 1, title: { fr: 'x' }, childIds: [f.linaId], picto: '<b>' })).status).toBe(400);
  });

  it('photo envoyée par un parent, visible par l’enfant ; un enfant ne peut pas en envoyer', async () => {
    const { task } = await mission(f.linaId, day(16));
    const c = createCanvas(80, 60); const ctx = c.getContext('2d'); ctx.fillStyle = '#c00'; ctx.fillRect(0, 0, 80, 60);
    const up = async (cookie: string) => {
      const boundary = '----fv' + Date.now();
      const payload = Buffer.concat([Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="p.png"\r\nContent-Type: image/png\r\n\r\n`),
        c.toBuffer('image/png'), Buffer.from(`\r\n--${boundary}--\r\n`)]);
      const res = await kit.app.inject({ method: 'POST', url: `/api/tasks/${task.id}/photo`, payload, headers: { host: HOST, cookie, 'content-type': `multipart/form-data; boundary=${boundary}` } });
      return { status: res.statusCode, json: JSON.parse(res.body) };
    };
    expect((await up(f.lina)).status).toBe(403);
    const r = await up(f.papa);
    expect(r.status).toBe(200);
    expect(r.json.task.photoUrl).toMatch(new RegExp(`^/api/tasks/${task.id}/photo`));
    const img = await kit.app.inject({ method: 'GET', url: r.json.task.photoUrl, headers: { host: HOST, cookie: f.lina } });
    expect(img.statusCode).toBe(200);
    const occ = (await call('GET', `/api/occurrences?from=${day(16)}&to=${day(16)}`, undefined, f.lina)).json.occurrences.find((o: any) => o.taskId === task.id);
    expect(occ.photoUrl).toBe(r.json.task.photoUrl);
    expect((await call('DELETE', `/api/tasks/${task.id}/photo`)).json.task.photoUrl).toBeNull();
  });
});
