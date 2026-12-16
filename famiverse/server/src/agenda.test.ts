import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { occurrencesBetween, occursOn, runAgendaReminders, type EventRow } from './lib/agenda.js';
import { addDays, isoWeekday, localMidnightUtc } from './lib/dates.js';
import { familyTimezone } from './lib/profiles.js';
import { createKit, seedFamily, type Kit } from './test/kit.js';

let kit: Kit;
let f: Awaited<ReturnType<typeof seedFamily>>;
let today = '';
let familyId = 0;

/* eslint-disable @typescript-eslint/no-explicit-any */
const call = (m: string, url: string, body?: unknown, cookie = f.papa) => kit.call(m, url, { cookie, ...(body !== undefined ? { body } : {}) });
const ev = (over: Record<string, unknown> = {}) => ({
  title: 'Dentiste', category: 'health', date: addDays(today, 3), startTime: '10:00', endTime: '10:30', repeat: 'none',
  remindEve: true, remindHour: false, countdown: false, parentsOnly: false, personIds: [f.linaId], ...over,
});
/** Instant UTC correspondant à une heure locale de la famille. */
const at = (date: string, hhmm: string) => new Date(Date.parse(localMidnightUtc(date, familyTimezone(kit.ctx.db, familyId)))
  + (Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5))) * 60_000);
const agendaNotifs = async (cookie: string) => ((await kit.call('GET', '/api/notifications', { cookie })).json.notifications as any[])
  .filter((n) => n.type === 'family_event' && n.payload.event === 'agenda_reminder');

beforeAll(async () => {
  kit = await createKit();
  f = await seedFamily(kit); // Lina 4 ans, Adam 11 ans
  today = (await call('GET', '/api/agenda/today')).json.today;
  familyId = (kit.ctx.db.prepare('SELECT family_id FROM user WHERE id = ?').get(f.papaId) as { family_id: number }).family_id;
}, 60_000);
afterAll(async () => kit.close());

describe('Agenda : dates des rendez-vous répétés', () => {
  const row = (o: Partial<EventRow>): EventRow => ({ id: 1, family_id: 1, title: 'x', category: 'other', place: null, note: null, start_date: '2027-01-31',
    start_time: null, end_time: null, repeat: 'none', weekdays: null, until_date: null, remind_eve: 0, remind_hour: 0, countdown: 0, parents_only: 0,
    created_by: 1, created_at: '', updated_at: null, deleted_at: null, ...o });

  it('chaque mois : un 31 tombe le dernier jour des mois plus courts', () => {
    const m = row({ repeat: 'monthly' });
    expect(occurrencesBetween(m, '2027-01-01', '2027-05-31', new Set())).toEqual(['2027-01-31', '2027-02-28', '2027-03-31', '2027-04-30', '2027-05-31']);
    expect(occursOn(m, '2028-02-29')).toBe(true);
  });

  it('chaque semaine : jours choisis, date de fin et dates retirées', () => {
    const w = row({ start_date: '2027-03-01', repeat: 'weekly', weekdays: '[3,6]', until_date: '2027-03-20' }); // mercredis et samedis
    expect(occurrencesBetween(w, '2027-02-01', '2027-04-30', new Set(['2027-03-10'])))
      .toEqual(['2027-03-03', '2027-03-06', '2027-03-13', '2027-03-17', '2027-03-20']);
    expect(occursOn(w, '2027-03-24')).toBe(false); // après la date de fin
  });
});

describe('Agenda partagé (API)', () => {
  it("plusieurs jours : chaque jour de la période, un seul rappel (la veille du premier jour), compte à rebours jusqu'au départ", async () => {
    const d0 = addDays(today, 5), d3 = addDays(today, 8);
    expect((await call('POST', '/api/agenda/events', ev({ title: 'X', date: d0, endDate: d0, endTime: null }))).status).toBe(400);             // fin = début
    expect((await call('POST', '/api/agenda/events', ev({ title: 'X', endDate: d3 }))).status).toBe(400);                           // heure de fin interdite
    expect((await call('POST', '/api/agenda/events', ev({ title: 'X', endDate: d3, repeat: 'weekly', weekdays: [1], endTime: null }))).status).toBe(400);
    const r = await call('POST', '/api/agenda/events', ev({ title: 'Colonie', date: d0, endDate: d3, startTime: '09:00', endTime: null, countdown: true, personIds: [f.adamId] }));
    expect(r.status).toBe(201);
    expect(r.json.event.endDate).toBe(d3);
    const id = r.json.event.id;
    const list = (await call('GET', `/api/agenda?from=${today}&to=${addDays(today, 20)}`)).json.items.filter((i: any) => i.event.id === id).map((i: any) => i.date);
    expect(list).toEqual([d0, addDays(today, 6), addDays(today, 7), d3]);
    // Commencé avant la page affichée : les jours restants apparaissent quand même.
    expect((await call('GET', `/api/agenda?from=${addDays(today, 7)}&to=${addDays(today, 20)}`)).json.items.filter((i: any) => i.event.id === id).length).toBe(2);
    expect((await call('GET', '/api/agenda/today', undefined, f.adam)).json.countdowns.find((c: any) => c.eventId === id)).toMatchObject({ date: d0, inDays: 5 });
    // Rappels : la veille du premier jour seulement, pas la veille des jours suivants.
    const before = (await agendaNotifs(f.adam)).filter((n) => n.payload.eventId === id).length;
    for (let k = 4; k <= 8; k++) runAgendaReminders(kit.ctx.db, at(addDays(today, k), '20:30'));
    expect((await agendaNotifs(f.adam)).filter((n) => n.payload.eventId === id).length - before).toBe(1);
    expect((await call('POST', `/api/agenda/events/${id}/delete`)).status).toBe(200);
  });

  it('droits : parents et enfants de 9 ans et plus ajoutent ; auteur ou parent modifie', async () => {
    const r = await call('POST', '/api/agenda/events', ev({ personIds: [f.linaId, f.adamId] }));
    expect(r.status).toBe(201);
    expect(r.json.event.persons.map((p: any) => p.id)).toEqual([f.linaId, f.adamId].sort((a, b) => a - b));
    const papaEvent = r.json.event.id;

    const tooYoung = await call('POST', '/api/agenda/events', ev(), f.lina);
    expect(tooYoung.status).toBe(403);
    expect(tooYoung.json.error.code).toBe('agenda.too_young');
    expect((await call('GET', '/api/agenda', undefined, f.lina)).json.canAdd).toBe(false);

    const adam = await call('POST', '/api/agenda/events', ev({ title: 'Match de foot', category: 'sport', personIds: [f.adamId] }), f.adam);
    expect(adam.status).toBe(201);
    expect(adam.json.event.canEdit).toBe(true);
    expect((await call('POST', '/api/agenda/events', ev({ parentsOnly: true, personIds: [f.adamId] }), f.adam)).status).toBe(403);

    // Adam ne modifie pas le rendez-vous de Papa ; Papa modifie celui d'Adam.
    expect((await call('PATCH', `/api/agenda/events/${papaEvent}`, ev({ title: 'Changé' }), f.adam)).status).toBe(403);
    const lst = (await call('GET', '/api/agenda', undefined, f.adam)).json;
    expect(lst.items.find((i: any) => i.event.id === papaEvent).event.canEdit).toBe(false);
    const p = await call('PATCH', `/api/agenda/events/${adam.json.event.id}`, ev({ title: 'Match de foot (finale)', category: 'sport', personIds: [f.adamId] }));
    expect(p.status).toBe(200);
    expect(p.json.event.title).toBe('Match de foot (finale)');

    // L'auteur retire son rendez-vous.
    expect((await call('POST', `/api/agenda/events/${adam.json.event.id}/delete`, {}, f.adam)).json.ok).toBe(true);
    expect((await call('GET', `/api/agenda/events/${adam.json.event.id}`)).status).toBe(404);
    expect((await call('POST', `/api/agenda/events/${papaEvent}/delete`, {}, f.adam)).status).toBe(403);
  });

  it('contenu refusé', async () => {
    const bad = [
      ev({ startTime: '10:00', endTime: '09:00' }),        // fin avant le début
      ev({ startTime: null, endTime: null, remindHour: true }), // rappel 1 h avant sans heure
      ev({ repeat: 'weekly' }),                            // chaque semaine sans jour
      ev({ repeat: 'none', until: addDays(today, 30) }),   // date de fin sans répétition
      ev({ repeat: 'monthly', until: addDays(today, 1) }), // fin avant le début
      ev({ personIds: [] }),
      ev({ personIds: [999999] }),                         // pas de la famille
      ev({ title: ' ' }),
      ev({ category: 'party' }),
      ev({ date: '2027-02-30' }),
      { ...ev(), color: 'red' },
    ];
    for (const b of bad) expect((await call('POST', '/api/agenda/events', b)).status, JSON.stringify(b)).toBe(400);
    expect((await call('GET', `/api/agenda?from=${today}&to=${addDays(today, 90)}`)).status).toBe(400);
  });

  it('« Parents seulement » : invisible pour les enfants, partout', async () => {
    const r = await call('POST', '/api/agenda/events', ev({ title: 'Surprise pour Lina', date: today, startTime: null, endTime: null,
      countdown: true, parentsOnly: true, personIds: [f.papaId, f.linaId] }));
    expect(r.status).toBe(201);
    const id = r.json.event.id;
    const ids = (j: any) => j.items.map((i: any) => i.event.id);
    expect(ids((await call('GET', '/api/agenda')).json)).toContain(id);
    expect(ids((await call('GET', '/api/agenda', undefined, f.lina)).json)).not.toContain(id);
    expect((await call('GET', '/api/agenda/today', undefined, f.adam)).json.events.map((e: any) => e.id)).not.toContain(id);
    expect((await call('GET', '/api/agenda/today', undefined, f.adam)).json.countdowns.map((c: any) => c.key)).not.toContain(`event:${id}`);
    expect((await call('GET', '/api/agenda/today')).json.countdowns.find((c: any) => c.key === `event:${id}`).inDays).toBe(0);
    expect((await call('GET', `/api/agenda/events/${id}`, undefined, f.adam)).status).toBe(404);
  });

  it('répété chaque semaine : on peut retirer une seule date', async () => {
    const wd = isoWeekday(addDays(today, 1));
    const r = await call('POST', '/api/agenda/events', ev({ title: 'Natation', category: 'sport', date: addDays(today, 1), repeat: 'weekly', weekdays: [wd],
      until: addDays(today, 50), personIds: [f.adamId] }));
    expect(r.status).toBe(201);
    const id = r.json.event.id;
    const dates = async () => ((await call('GET', `/api/agenda?from=${today}&to=${addDays(today, 60)}`)).json.items as any[]).filter((i) => i.event.id === id).map((i) => i.date);
    expect(await dates()).toEqual([1, 8, 15, 22, 29, 36, 43, 50].map((n) => addDays(today, n)));
    expect((await call('POST', `/api/agenda/events/${id}/skip`, { date: addDays(today, 8) })).json.ok).toBe(true);
    expect((await call('POST', `/api/agenda/events/${id}/skip`, { date: addDays(today, 9) })).status).toBe(400); // pas un jour du rendez-vous
    expect(await dates()).toEqual([1, 15, 22, 29, 36, 43, 50].map((n) => addDays(today, n)));
    const once = await call('POST', '/api/agenda/events', ev());
    expect((await call('POST', `/api/agenda/events/${once.json.event.id}/skip`, { date: addDays(today, 3) })).status).toBe(400);
  });

  it('ce qui existe déjà : anniversaires, vacances, pauses, fins d’offres ; comptes à rebours', async () => {
    const db = kit.ctx.db;
    db.prepare("INSERT INTO calendar_off_period(family_id, kind, label, start_date, end_date) VALUES (?, 'school_holiday', ?, ?, ?)")
      .run(familyId, JSON.stringify({ fr: 'Vacances de printemps' }), addDays(today, 12), addDays(today, 20));
    await call('PATCH', `/api/children/${f.linaId}`, { birthDate: `${Number(addDays(today, 5).slice(0, 4)) - 4}${addDays(today, 5).slice(4)}` });
    expect((await call('POST', '/api/pauses', { from: addDays(today, 2), to: addDays(today, 4), childIds: [f.adamId], kind: 'travel', reason: 'Chez mamie' })).status).toBe(201);
    const offer = await call('POST', '/api/offers', { kind: 'coins', title: { fr: 'Pièces doublées' }, dateFrom: today, dateTo: addDays(today, 6),
      childIds: [f.adamId], multiplier: 2, taskScope: 'all' });
    expect(offer.status).toBe(201);

    const papa = (await call('GET', '/api/agenda')).json;
    expect(papa.birthdays.find((b: any) => b.name === 'Lina')).toMatchObject({ date: addDays(today, 5), age: 4, isChild: true });
    expect(papa.periods.find((p: any) => p.kind === 'school_holiday')).toMatchObject({ from: addDays(today, 12), label: { fr: 'Vacances de printemps' } });
    expect(papa.pauses[0]).toMatchObject({ kind: 'travel', reason: 'Chez mamie', children: ['Adam'] });
    expect(papa.offers[0]).toMatchObject({ date: addDays(today, 6), title: { fr: 'Pièces doublées' } });
    expect(papa.members.length).toBe(3);

    // Lina ne voit ni la pause ni l'offre d'Adam ; Adam voit sa pause sans le motif.
    const lina = (await call('GET', '/api/agenda', undefined, f.lina)).json;
    expect(lina.pauses).toEqual([]);
    expect(lina.offers).toEqual([]);
    expect((await call('GET', '/api/agenda', undefined, f.adam)).json.pauses[0].reason).toBeNull();

    const cd = (await call('GET', '/api/agenda/today', undefined, f.adam)).json.countdowns as any[];
    expect(cd.find((c) => c.kind === 'school_holiday')).toMatchObject({ title: 'Vacances de printemps', inDays: 12 });
    expect(cd.find((c) => c.key === `birthday:${f.linaId}`)).toMatchObject({ inDays: 5 });
    expect(cd.find((c) => c.key === `birthday:${f.adamId}`)).toBeTruthy();
  });

  it('rappels : la veille à 20 h et 1 h avant, une seule fois, jamais aux enfants pour « Parents seulement »', async () => {
    const d = addDays(today, 20);
    const shared = (await call('POST', '/api/agenda/events', ev({ title: 'Vaccin', date: d, startTime: '15:00', endTime: null, remindEve: true, remindHour: true,
      personIds: [f.papaId, f.linaId] }))).json.event.id;
    const secret = (await call('POST', '/api/agenda/events', ev({ title: 'Cadeau secret', date: d, startTime: null, endTime: null, parentsOnly: true,
      personIds: [f.papaId, f.linaId] }))).json.event.id;
    const before = { papa: (await agendaNotifs(f.papa)).length, lina: (await agendaNotifs(f.lina)).length };

    expect(runAgendaReminders(kit.ctx.db, at(addDays(d, -1), '19:59'))).toBe(0);
    expect(runAgendaReminders(kit.ctx.db, at(addDays(d, -1), '20:05'))).toBe(3); // Vaccin : Papa + Lina ; Cadeau secret : Papa
    expect(runAgendaReminders(kit.ctx.db, at(addDays(d, -1), '21:00'))).toBe(0); // déjà envoyé
    const lina = await agendaNotifs(f.lina);
    expect(lina.length - before.lina).toBe(1);
    expect(lina[0].payload).toMatchObject({ when: 'eve', eventId: shared, title: 'Vaccin', date: d, time: '15:00' });
    expect((await agendaNotifs(f.papa)).some((n) => n.payload.eventId === secret)).toBe(true);

    expect(runAgendaReminders(kit.ctx.db, at(d, '13:59'))).toBe(0);
    expect(runAgendaReminders(kit.ctx.db, at(d, '14:10'))).toBe(2);
    expect(runAgendaReminders(kit.ctx.db, at(d, '14:30'))).toBe(0);
    expect((await agendaNotifs(f.lina))[0].payload.when).toBe('hour');
    expect(runAgendaReminders(kit.ctx.db, at(d, '15:00'))).toBe(0);
  });
});
