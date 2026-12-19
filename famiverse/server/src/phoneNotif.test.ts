import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { isQuiet, phoneText } from './lib/phoneNotif.js';
import { createKit, seedFamily, type Kit } from './test/kit.js';

let kit: Kit;
let f: Awaited<ReturnType<typeof seedFamily>>;
/* eslint-disable @typescript-eslint/no-explicit-any */
const call = (m: string, url: string, cookie: string, body?: unknown) => kit.call(m, url, { cookie, ...(body !== undefined ? { body } : {}) });

beforeAll(async () => { kit = await createKit(); f = await seedFamily(kit); }, 60_000);
afterAll(async () => kit.close());

describe('Notifications sur le téléphone', () => {
  it('premier passage : seulement le dernier numéro ; ensuite les nouvelles non lues, avec leur texte', async () => {
    expect((await kit.call('GET', '/api/notifications/phone')).status).toBe(401);
    const first = (await call('GET', '/api/notifications/phone', f.lina)).json;
    expect(first.items).toEqual([]);
    expect(typeof first.quiet).toBe('boolean');

    expect((await call('POST', '/api/messages', f.papa, { content: 'Bravo pour ta chambre !', childId: f.linaId })).status).toBeLessThan(300);
    const r = (await call('GET', `/api/notifications/phone?after=${first.lastId}`, f.lina)).json;
    expect(r.items).toHaveLength(1);
    expect(r.items[0]).toMatchObject({ title: 'Nouveau message', body: 'Papa : Bravo pour ta chambre !', path: '/messages' });
    expect(r.lastId).toBe(r.items[0].id);
    // Rien de nouveau après le dernier numéro ; Adam ne voit pas les notifications de Lina.
    expect((await call('GET', `/api/notifications/phone?after=${r.lastId}`, f.lina)).json.items).toEqual([]);
    expect((await call('GET', '/api/notifications/phone?after=0', f.adam)).json.items).toEqual([]);

    // Lue dans l'appli : elle ne ressort plus.
    await call('POST', '/api/notifications/read-all', f.lina);
    expect((await call('GET', `/api/notifications/phone?after=${first.lastId}`, f.lina)).json.items).toEqual([]);

    // En arabe pour une personne réglée en arabe.
    await call('PATCH', '/api/me', f.lina, { locale: 'ar' });
    await call('POST', '/api/messages', f.papa, { content: 'Salam', childId: f.linaId });
    const ar = (await call('GET', `/api/notifications/phone?after=${r.lastId}`, f.lina)).json;
    expect(ar.items[0].title).not.toBe('Nouveau message');
    expect(ar.items[0].title.length).toBeGreaterThan(0);
  });

  it('textes : missions regroupées, récompense, rappel d’agenda, titres en deux langues', () => {
    const sub = phoneText({ id: 1, type: 'mission_submitted', payload: { childName: 'Lina', items: [{ occurrenceId: 1, title: { fr: 'Mettre la table', ar: 'ترتيب المائدة' } }, { occurrenceId: 2, title: { fr: 'Ranger', ar: 'الترتيب' } }] } }, 'fr', 'parent');
    expect(sub).toMatchObject({ title: 'Lina : 2 mission(s) à valider', body: 'Mettre la table · Ranger', path: '/valider' });
    expect(phoneText({ id: 2, type: 'reward_requested', payload: { childName: 'Adam', title: { fr: 'Film' }, cost: 12 } }, 'fr', 'parent'))
      .toMatchObject({ title: 'Adam demande « Film » (12 🪙)', path: '/boutique' });
    expect(phoneText({ id: 3, type: 'family_event', payload: { event: 'agenda_reminder', when: 'hour', title: 'Dentiste', time: '15:00', place: 'Rabat' } }, 'fr', 'child'))
      .toMatchObject({ title: 'Dans 1 heure : Dentiste (15:00)', body: '📍 Rabat', path: '/agenda' });
    expect(phoneText({ id: 4, type: 'mission_assigned', payload: { title: { fr: 'Lire', ar: 'القراءة' } } }, 'ar', 'child').title).toContain('القراءة');
    expect(phoneText({ id: 5, type: 'inconnu', payload: {} }, 'fr', 'child')).toMatchObject({ title: 'Notification', path: '/notifications' });
  });

  it('mode calme de la nuit, y compris quand il passe minuit', () => {
    expect(isQuiet('22:00', '21:30', '07:00')).toBe(true);
    expect(isQuiet('06:59', '21:30', '07:00')).toBe(true);
    expect(isQuiet('07:00', '21:30', '07:00')).toBe(false);
    expect(isQuiet('12:00', '21:30', '07:00')).toBe(false);
    expect(isQuiet('13:30', '13:00', '15:00')).toBe(true);
    expect(isQuiet('10:00', '10:00', '10:00')).toBe(false);
  });
});
