import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { todayIn } from './lib/age.js';
import { addDays } from './lib/dates.js';
import { runGuests, ticketDue, type StayRow } from './lib/guests.js';
import { familyTimezone } from './lib/profiles.js';
import { createKit, seedFamily, type Kit } from './test/kit.js';

let kit: Kit;
let f: Awaited<ReturnType<typeof seedFamily>>;
let today: string;
/* eslint-disable @typescript-eslint/no-explicit-any */
const call = (m: string, url: string, cookie: string, body?: unknown) => kit.call(m, url, { cookie, ...(body !== undefined ? { body } : {}) });
/** Un séjour d'un seul enfant (raccourci : `child` et `modelChildId` deviennent `children: [...]`). */
const newGuest = (body: Record<string, any> = {}) => {
  const { child, modelChildId, ...rest } = body;
  return call('POST', '/api/guests', f.papa, {
    children: [{ ...(child ?? { firstName: 'Sami', birthDate: '2017-05-04', pin: '4321' }), modelChildId: modelChildId ?? null }],
    parent: { firstName: 'Nadia', pin: '583920' }, dateFrom: today, dateTo: addDays(today, 2), ticket: 'morning', ...rest,
  });
};
/** Midi (heure de la famille) le jour donné, en UTC approximatif : suffisant pour Casablanca (UTC+0/+1). */
const noonOf = (d: string) => new Date(`${d}T11:00:00Z`);

beforeAll(async () => {
  kit = await createKit(); f = await seedFamily(kit);
  today = todayIn(familyTimezone(kit.ctx.db, 1));
}, 60_000);
afterAll(async () => kit.close());

describe('Enfants et parents invités', () => {
  let stayId: number, samiId: number, nadiaId: number, sami: string, nadia: string;

  it('un administrateur crée le séjour ; l’enfant et le parent invités peuvent se connecter', async () => {
    expect((await newGuest()).status).toBe(201);
    const list = (await call('GET', '/api/guests', f.papa)).json;
    expect(list.stays).toHaveLength(1);
    const s = list.stays[0];
    stayId = s.id; samiId = s.children[0].id; nadiaId = s.parent.id;
    expect(s).toMatchObject({ state: 'active', ticket: 'morning', purgeOn: addDays(today, 33) });
    expect(s.children[0].guest).toMatchObject({ stayId, dateTo: addDays(today, 2), childIds: [samiId] });
    sami = await kit.login(samiId, '4321');
    nadia = await kit.login(nadiaId, '583920');
    // Personne d'autre que les administrateurs ne gère les invités.
    expect((await call('GET', '/api/guests', f.lina)).status).toBe(403);
    expect((await call('GET', '/api/guests', nadia)).status).toBe(403);
    // Le parent invité n'apparaît pas dans la liste des parents de la maison.
    expect((await call('GET', '/api/parents', f.papa)).json.parents.some((p: any) => p.id === nadiaId)).toBe(false);
    // Tablette et télé : les enfants de la maison d'abord (du plus grand au plus petit), puis les invités,
    // même si l'invité (9 ans) est né entre Adam (11 ans) et Lina (4 ans) (décision de Papa, 20 déc. 2026).
    const board = (await call('GET', '/api/tablet/board', f.papa)).json;
    expect(board.children.map((c: any) => c.firstName)).toEqual(['Adam', 'Lina', 'Sami']);
    expect((await call('GET', '/api/tv/feed', f.papa)).json.children.map((c: any) => c.id)).toEqual(board.children.map((c: any) => c.id));
  });

  it('le parent invité ne voit que la page de son enfant', async () => {
    const o = (await call('GET', '/api/guest/overview', nadia)).json;
    expect(o.children.map((c: any) => c.child.firstName)).toEqual(['Sami']);
    expect(o.children[0].balance).toEqual({ xp: 0, coins: 0 });
    for (const url of ['/api/agenda', '/api/children', '/api/messages', `/api/children/${f.linaId}`, '/api/rewards', '/api/occurrences/pending']) {
      expect((await call('GET', url, nadia)).status, url).toBe(403);
    }
    // Les cadeaux en pièces : seulement les administrateurs.
    expect((await call('POST', `/api/children/${samiId}/adjustments`, nadia, { currency: 'coins', direction: 'credit', amount: 5, reason: 'x' })).status).toBe(403);
    // Sur un appareil où le parent invité est connecté, quelqu'un d'autre peut se connecter.
    expect((await kit.call('POST', '/api/auth/login', { cookie: nadia, body: { userId: f.linaId, pin: '1111' } })).status).toBe(200);
    expect((await call('GET', '/api/setup/status', nadia)).status).toBe(200);
    // Un enfant de la famille ne voit pas cette page.
    expect((await call('GET', '/api/guest/overview', f.lina)).status).toBe(403);
  });

  it('missions : données par l’administrateur, validées par le parent invité ou par la maison', async () => {
    const t = await call('POST', '/api/tasks', f.papa, { startDate: today, coins: 10, xp: 15, title: { fr: 'Mettre la table' }, childIds: [samiId, f.linaId] });
    expect(t.status).toBe(201);
    const occ = (await call('GET', `/api/occurrences?childId=${samiId}`, f.papa)).json.occurrences;
    const linaOcc = (await call('GET', `/api/occurrences?childId=${f.linaId}`, f.papa)).json.occurrences;
    expect((await call('POST', `/api/occurrences/${occ[0].id}/submit`, sami)).status).toBe(200);
    // Le parent invité est prévenu, et voit la mission à valider.
    const notes = (await call('GET', '/api/notifications', nadia)).json.notifications;
    expect(notes.some((n: any) => n.type === 'mission_submitted')).toBe(true);
    expect((await call('GET', '/api/guest/overview', nadia)).json.children[0].pending.map((x: any) => x.id)).toEqual([occ[0].id]);
    // Il ne peut pas valider une mission de Lina.
    expect((await call('POST', '/api/occurrences/validate', nadia, { ids: [linaOcc[0].id] })).status).toBe(404);
    expect((await call('POST', '/api/occurrences/validate', nadia, { ids: [occ[0].id] })).status).toBe(200);
    expect((await call('GET', '/api/guest/overview', nadia)).json.children[0].balance).toEqual({ xp: 15, coins: 10 });
    // Quand Lina termine, Nadia n'est pas prévenue.
    await call('POST', '/api/notifications/read-all', nadia);
    await call('POST', `/api/occurrences/${linaOcc[0].id}/submit`, f.lina);
    expect((await call('GET', '/api/notifications/count', nadia)).json.unread ?? 0).toBe(0);
  });

  it('boutique des invités, séparée de celle de la famille', async () => {
    const choc = (await call('POST', '/api/rewards', f.papa, { title: { fr: 'Chocolat' }, costCoins: 5, forGuests: true })).json.reward;
    const film = (await call('POST', '/api/rewards', f.papa, { title: { fr: 'Film' }, costCoins: 5 })).json.reward;
    expect(choc.forGuests).toBe(true);
    expect((await call('GET', '/api/rewards', sami)).json.rewards.map((r: any) => r.id)).toEqual([choc.id]);
    expect((await call('GET', '/api/rewards', f.lina)).json.rewards.map((r: any) => r.id)).not.toContain(choc.id);
    expect((await call('POST', '/api/reward-requests', sami, { rewardId: film.id })).status).toBe(400);
    expect((await call('POST', '/api/reward-requests', f.lina, { rewardId: choc.id })).status).toBe(400);
    expect((await call('POST', '/api/reward-requests', sami, { rewardId: choc.id })).status).toBe(201);
  });

  it('ticket de départ : le matin du départ, la veille au soir, ou à la main', () => {
    const s = { date_from: '2027-01-10', date_to: '2027-01-12', ticket: 'morning', ticket_printed_at: null } as StayRow;
    expect(ticketDue(s, '2027-01-12T07:59')).toBe(false);
    expect(ticketDue(s, '2027-01-12T08:00')).toBe(true);
    expect(ticketDue(s, '2027-01-11T20:00')).toBe(false);
    const eve = { ...s, ticket: 'evening' } as StayRow;
    expect(ticketDue(eve, '2027-01-11T18:59')).toBe(false);
    expect(ticketDue(eve, '2027-01-11T19:00')).toBe(true);
    expect(ticketDue(eve, '2027-01-12T09:00')).toBe(true); // soir manqué : le matin
    expect(ticketDue(eve, '2027-01-13T09:00')).toBe(false); // jamais après le départ
    expect(ticketDue({ ...s, ticket: 'manual' } as StayRow, '2027-01-12T09:00')).toBe(false);
    expect(ticketDue({ ...s, ticket_printed_at: 'x' } as StayRow, '2027-01-12T09:00')).toBe(false);
  });

  it('fin du séjour : comptes fermés, ticket imprimé, puis effacement un mois après', async () => {
    const db = kit.ctx.db;
    const jobs = () => (db.prepare("SELECT COUNT(*) n FROM print_job WHERE json_extract(payload, '$.guestStayId') = ?").get(stayId) as { n: number }).n;
    runGuests(db, kit.ctx.print, kit.dataDir, noonOf(addDays(today, 2)));
    expect(jobs()).toBe(1);
    runGuests(db, kit.ctx.print, kit.dataDir, noonOf(addDays(today, 2)));
    expect(jobs()).toBe(1); // une seule fois
    runGuests(db, kit.ctx.print, kit.dataDir, noonOf(addDays(today, 3)));
    expect((db.prepare('SELECT status FROM user WHERE id = ?').get(samiId) as { status: string }).status).toBe('disabled');
    expect((await call('GET', '/api/guest/overview', nadia)).status).toBe(401);
    expect((await kit.call('POST', '/api/auth/login', { body: { userId: samiId, pin: '4321' } })).status).toBe(401);
    runGuests(db, kit.ctx.print, kit.dataDir, noonOf(addDays(today, 32)));
    expect((db.prepare('SELECT purged_at FROM guest_stay WHERE id = ?').get(stayId) as { purged_at: string | null }).purged_at).toBeNull();
    runGuests(db, kit.ctx.print, kit.dataDir, noonOf(addDays(today, 33)));
    const u = db.prepare('SELECT first_name, status, birth_date FROM user WHERE id = ?').get(samiId) as { first_name: string; status: string; birth_date: string };
    expect(u).toEqual({ first_name: 'Invité', status: 'archived', birth_date: '2017-01-01' });
    expect((await call('GET', '/api/guests', f.papa)).json.stays).toEqual([]);
  });

  it('séjour à venir : fermé jusqu’au premier jour ; dates contrôlées', async () => {
    expect((await newGuest({ dateFrom: addDays(today, 2), dateTo: addDays(today, 1) })).status).toBe(400);
    expect((await newGuest({ dateFrom: addDays(today, -5), dateTo: addDays(today, -1) })).status).toBe(400);
    expect((await newGuest({ parent: { firstName: 'X', pin: '1234' } })).status).toBe(400); // code trop simple pour un parent
    const r = (await newGuest({ dateFrom: addDays(today, 1), dateTo: addDays(today, 1), parent: null })).json.stay;
    expect(r.state).toBe('upcoming');
    expect((await kit.call('POST', '/api/auth/login', { body: { userId: r.children[0].id, pin: '4321' } })).status).toBe(401);
    // Commencer aujourd'hui : le compte s'ouvre tout de suite.
    expect((await call('PATCH', `/api/guests/${r.id}`, f.papa, { dateFrom: today })).json.stay.state).toBe('active');
    expect((await kit.call('POST', '/api/auth/login', { body: { userId: r.children[0].id, pin: '4321' } })).status).toBe(200);
    // Effacer tout de suite.
    expect((await call('DELETE', `/api/guests/${r.id}`, f.papa)).status).toBe(200);
    expect((await call('GET', '/api/guests', f.papa)).json.stays).toEqual([]);
  });
});

describe('Missions des invités copiées d’un enfant de la famille', () => {
  it('l’invité reçoit les missions et habitudes de l’enfant modèle, puis suit ses changements', async () => {
    const occOf = async (childId: number) => ((await call('GET', `/api/occurrences?childId=${childId}`, f.papa)).json.occurrences as any[]).filter((o) => o.status !== 'cancelled').map((o) => o.title.fr).sort();
    // Lina a déjà une mission quotidienne et une habitude ; Adam a la sienne.
    const lit = (await call('POST', '/api/tasks', f.papa, { startDate: today, coins: 5, xp: 5, title: { fr: 'Faire son lit' }, recurrence: { type: 'daily' }, childIds: [f.linaId] })).json.task;
    await call('POST', '/api/tasks', f.papa, { kind: 'habit', startDate: today, coins: 2, xp: 2, title: { fr: 'Se brosser les dents' }, recurrence: { type: 'daily' }, childIds: [f.linaId] });
    await call('POST', '/api/tasks', f.papa, { startDate: today, coins: 5, xp: 5, title: { fr: 'Mission d’Adam' }, childIds: [f.adamId] });
    const r = await newGuest({ modelChildId: f.linaId, parent: null, child: { firstName: 'Yanis', birthDate: '2016-02-02', pin: '4321' } });
    expect(r.status).toBe(201);
    const yanis = r.json.stay.children[0].id;
    expect(r.json.stay.children[0].modelChildId).toBe(f.linaId);
    const linaToday = await occOf(f.linaId);
    expect(linaToday).toContain('Faire son lit');
    expect(await occOf(yanis)).toEqual(expect.arrayContaining(['Faire son lit', 'Se brosser les dents']));
    expect(await occOf(yanis)).not.toContain('Mission d’Adam');
    // Nouvelle mission pour Lina pendant le séjour : Yanis la reçoit aussi, sans rien faire.
    await call('POST', '/api/tasks', f.papa, { startDate: today, coins: 3, xp: 3, title: { fr: 'Arroser les plantes' }, childIds: [f.linaId] });
    expect(await occOf(yanis)).toContain('Arroser les plantes');
    // Lina n'a plus « Faire son lit » : Yanis non plus.
    await call('PATCH', `/api/tasks/${lit.id}`, f.papa, { childIds: [f.adamId] });
    expect(await occOf(yanis)).not.toContain('Faire son lit');
    // Une mission donnée directement à l'invité reste à lui.
    await call('POST', '/api/tasks', f.papa, { startDate: today, coins: 1, xp: 1, title: { fr: 'Rien que pour Yanis' }, childIds: [yanis] });
    await call('PATCH', `/api/guests/${r.json.stay.id}/children/${yanis}`, f.papa, { modelChildId: null });
    const after = await occOf(yanis);
    expect(after).toContain('Rien que pour Yanis');
    expect(after).not.toContain('Arroser les plantes');
    // Le modèle doit être un enfant de la famille.
    expect((await call('PATCH', `/api/guests/${r.json.stay.id}/children/${yanis}`, f.papa, { modelChildId: yanis })).status).toBe(400);
  });

  it('un invité effacé quitte les missions partagées : elles restent modifiables', async () => {
    const db = kit.ctx.db;
    const t = (await call('POST', '/api/tasks', f.papa, { startDate: today, coins: 2, xp: 2, title: { fr: 'Ranger le salon' }, recurrence: { type: 'daily' }, childIds: [f.linaId] })).json.task;
    const r = await newGuest({ modelChildId: f.linaId, parent: null, child: { firstName: 'Ilyes', birthDate: '2016-03-03', pin: '4321' } });
    const ilyes = r.json.stay.children[0].id;
    expect((await call('GET', `/api/tasks/${t.id}`, f.papa)).json.task.childIds).toEqual(expect.arrayContaining([f.linaId, ilyes]));
    expect((await call('DELETE', `/api/guests/${r.json.stay.id}`, f.papa)).status).toBe(200);
    expect((db.prepare('SELECT COUNT(*) n FROM task_assignee WHERE child_id = ? AND removed_at IS NULL').get(ilyes) as { n: number }).n).toBe(0);
    expect((await call('GET', `/api/tasks/${t.id}`, f.papa)).json.task.childIds).toEqual([f.linaId]);
    // Cas déjà présent sur le Pi (invité effacé avant la correction) : caché dans la liste, puis retiré à l'enregistrement.
    db.prepare('UPDATE task_assignee SET removed_at = NULL WHERE task_id = ? AND child_id = ?').run(t.id, ilyes);
    const got = (await call('GET', `/api/tasks/${t.id}`, f.papa)).json.task;
    expect(got.childIds).toEqual([f.linaId]);
    const saved = await call('PATCH', `/api/tasks/${t.id}`, f.papa, { coins: 3, childIds: got.childIds });
    expect(saved.status).toBe(200);
    expect(saved.json.task.childIds).toEqual([f.linaId]);
  });
});

describe('Frères et sœurs invités avec un seul parent (Papa, 20 déc. 2026)', () => {
  it('un séjour, plusieurs enfants, chacun son modèle et son ticket ; un frère ajouté ensuite', async () => {
    const db = kit.ctx.db;
    const r = await call('POST', '/api/guests', f.papa, {
      children: [
        { firstName: 'Rayan', birthDate: '2015-01-01', pin: '4321', modelChildId: f.adamId },
        { firstName: 'Inès', birthDate: '2021-01-01', pin: '4321', modelChildId: f.linaId },
      ],
      parent: { firstName: 'Karima', pin: '583920' }, dateFrom: today, dateTo: addDays(today, 1), ticket: 'manual',
    });
    expect(r.status).toBe(201);
    const st = r.json.stay;
    expect(st.children.map((c: any) => [c.firstName, c.modelChildId])).toEqual([['Rayan', f.adamId], ['Inès', f.linaId]]);
    const [rayan, ines] = st.children.map((c: any) => c.id as number);
    // Chacun reçoit les missions de son propre modèle.
    const t = (await call('POST', '/api/tasks', f.papa, { startDate: today, coins: 4, xp: 4, title: { fr: 'Mission de Lina seule' }, childIds: [f.linaId] })).json.task;
    const ids = (await call('GET', `/api/tasks/${t.id}`, f.papa)).json.task.childIds;
    expect(ids).toContain(ines);
    expect(ids).not.toContain(rayan);
    // Le modèle de Rayan change : seulement lui.
    expect((await call('PATCH', `/api/guests/${st.id}/children/${rayan}`, f.papa, { modelChildId: f.linaId })).json.stay.children
      .map((c: any) => c.modelChildId)).toEqual([f.linaId, f.linaId]);
    expect((await call('GET', `/api/tasks/${t.id}`, f.papa)).json.task.childIds).toEqual(expect.arrayContaining([rayan, ines]));
    // Un frère arrive ensuite : mêmes dates, même parent.
    const add = await call('POST', `/api/guests/${st.id}/children`, f.papa, { firstName: 'Nour', birthDate: '2018-01-01', pin: '4321', modelChildId: null });
    expect(add.status).toBe(201);
    const nour = add.json.childId as number;
    expect(add.json.stay.children.map((c: any) => c.firstName)).toEqual(['Rayan', 'Inès', 'Nour']);
    expect((await kit.call('POST', '/api/auth/login', { body: { userId: nour, pin: '4321' } })).status).toBe(200);
    // Le parent voit et valide ses trois enfants, et seulement eux.
    const karima = await kit.login(st.parent.id, '583920');
    const kids = (await call('GET', '/api/guest/overview', karima)).json.children.map((c: any) => c.child.id);
    expect(kids).toEqual([rayan, ines, nour]);
    const nourCookie = await kit.login(nour, '4321');
    await call('POST', '/api/tasks', f.papa, { startDate: today, coins: 2, xp: 2, title: { fr: 'Pour Nour' }, childIds: [nour, f.linaId] });
    const occ = (await call('GET', `/api/occurrences?childId=${nour}`, f.papa)).json.occurrences.find((o: any) => o.title.fr === 'Pour Nour');
    const linaOcc = (await call('GET', `/api/occurrences?childId=${f.linaId}`, f.papa)).json.occurrences.find((o: any) => o.title.fr === 'Pour Nour');
    expect((await call('POST', `/api/occurrences/${occ.id}/submit`, nourCookie)).status).toBe(200);
    expect((await call('POST', '/api/occurrences/validate', karima, { ids: [linaOcc.id] })).status).toBe(404);
    expect((await call('POST', '/api/occurrences/validate', karima, { ids: [occ.id] })).status).toBe(200);
    // Un ticket par enfant ; ou celui d'un seul enfant.
    const jobs = () => (db.prepare("SELECT COUNT(*) n FROM print_job WHERE json_extract(payload, '$.guestStayId') = ?").get(st.id) as { n: number }).n;
    expect((await call('POST', `/api/guests/${st.id}/ticket`, f.papa)).json.jobIds).toHaveLength(3);
    expect((await call('POST', `/api/guests/${st.id}/ticket`, f.papa, { childId: nour })).json.jobIds).toHaveLength(1);
    expect(jobs()).toBe(4);
    // Ticket automatique : un par enfant, une seule fois.
    await call('PATCH', `/api/guests/${st.id}`, f.papa, { ticket: 'morning' });
    db.prepare('UPDATE guest_stay_child SET ticket_printed_at = NULL WHERE stay_id = ?').run(st.id);
    runGuests(db, kit.ctx.print, kit.dataDir, noonOf(addDays(today, 1)));
    runGuests(db, kit.ctx.print, kit.dataDir, noonOf(addDays(today, 1)));
    expect(jobs()).toBe(7);
    await kit.ctx.print.kick(); // laisser la file se vider avant la fin du test
    // Effacer le séjour : les trois enfants et le parent disparaissent ; les missions de Nour seul sont archivées.
    expect((await call('DELETE', `/api/guests/${st.id}`, f.papa)).status).toBe(200);
    const left = db.prepare("SELECT COUNT(*) n FROM user WHERE guest_stay_id = ? AND status <> 'archived'").get(st.id) as { n: number };
    expect(left.n).toBe(0);
    expect((db.prepare('SELECT COUNT(*) n FROM task_assignee WHERE child_id IN (?,?,?) AND removed_at IS NULL').get(rayan, ines, nour) as { n: number }).n).toBe(0);
    }, 30_000); // beaucoup de codes à chiffrer : plus lent quand toute la suite tourne
});
