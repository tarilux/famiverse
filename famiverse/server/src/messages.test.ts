import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { addDays } from './lib/dates.js';
import { createKit, seedFamily, type Kit } from './test/kit.js';

let kit: Kit;
let f: Awaited<ReturnType<typeof seedFamily>>;
let today = '';
type Msg = { id: number; content: string; read: boolean; author: string; toAll: boolean; recipients?: { childId: number; name: string; readAt: string | null }[] };
const send = (body: Record<string, unknown>, cookie = f.papa) => kit.call('POST', '/api/messages', { cookie, body });
const inbox = async (cookie: string, q = '') => (await kit.call('GET', `/api/messages${q}`, { cookie })).json as { unread?: number; messages: Msg[] };

beforeAll(async () => {
  kit = await createKit();
  f = await seedFamily(kit);
  today = (await kit.call('GET', '/api/occurrences', { cookie: f.papa })).json.today;
});
afterAll(async () => kit.close());

describe('Messages', () => {
  it('message à un seul enfant : lui seul le reçoit, avec une notification', async () => {
    expect((await send({ content: 'Bravo pour ton dessin Lina !', childId: f.linaId })).status).toBe(201);
    const lina = await inbox(f.lina);
    expect(lina.messages[0]).toMatchObject({ content: 'Bravo pour ton dessin Lina !', author: 'Papa', read: false, toAll: false });
    expect(lina.unread).toBe(1);
    expect((await inbox(f.adam)).messages).toHaveLength(0);
    const n = (await kit.call('GET', '/api/notifications', { cookie: f.lina })).json.notifications[0];
    expect(n).toMatchObject({ type: 'message_new', payload: { from: 'Papa' } });
  });

  it('message à tous les enfants', async () => {
    await send({ content: 'Ce soir : pizza ! 🍕', toAll: true });
    expect((await inbox(f.adam)).messages[0].content).toBe('Ce soir : pizza ! 🍕');
    expect((await inbox(f.lina)).messages[0].content).toBe('Ce soir : pizza ! 🍕');
  });

  it('un destinataire obligatoire, un contenu non vide', async () => {
    expect((await send({ content: 'Sans destinataire' })).json.error.code).toBe('message.recipient_required');
    expect((await send({ content: 'Les deux', toAll: true, childId: f.linaId })).json.error.code).toBe('message.recipient_required');
    expect((await send({ content: '   ', toAll: true })).status).toBe(400);
  });

  it('un enfant ne peut pas envoyer de message', async () => {
    expect((await send({ content: 'Coucou', toAll: true }, f.lina)).status).toBe(403);
  });

  it('lu / non lu : le parent voit qui a lu', async () => {
    const m = (await inbox(f.adam)).messages[0];
    await kit.call('POST', `/api/messages/${m.id}/read`, { cookie: f.adam });
    expect((await inbox(f.adam)).messages[0].read).toBe(true);
    const parent = (await inbox(f.papa)).messages.find((x) => x.id === m.id)!;
    expect(parent.recipients!.find((r) => r.childId === f.adamId)!.readAt).not.toBeNull();
    expect(parent.recipients!.find((r) => r.childId === f.linaId)!.readAt).toBeNull();
  });

  it('un enfant ne peut pas marquer le message d’un autre', async () => {
    const linaOnly = (await inbox(f.lina)).messages.find((x) => !x.toAll)!;
    expect((await kit.call('POST', `/api/messages/${linaOnly.id}/read`, { cookie: f.adam })).status).toBe(404);
  });

  it("date d'expiration : visible jusqu'au jour indiqué inclus", async () => {
    await send({ content: 'Valable aujourd’hui', childId: f.adamId, expiresOn: today });
    expect((await inbox(f.adam)).messages.some((x) => x.content === 'Valable aujourd’hui')).toBe(true);
    expect((await send({ content: 'Passé', childId: f.adamId, expiresOn: addDays(today, -1) })).json.error.code).toBe('message.expiry_past');
  });

  it("retirer un message : l'enfant ne le voit plus, le parent le garde dans l'historique", async () => {
    const r = await send({ content: 'Erreur de destinataire', childId: f.adamId });
    expect((await kit.call('POST', `/api/messages/${r.json.id}/withdraw`, { cookie: f.papa })).status).toBe(200);
    expect((await inbox(f.adam)).messages.some((x) => x.id === r.json.id)).toBe(false);
    expect((await inbox(f.papa)).messages.some((x) => x.id === r.json.id)).toBe(true);
    expect((await kit.call('POST', `/api/messages/${r.json.id}/withdraw`, { cookie: f.papa })).json.error.code).toBe('message.already_withdrawn');
  });

  it('un parent d’une autre famille ne peut écrire à ces enfants', async () => {
    expect((await send({ content: 'x', childId: 9999 })).json.error.code).toBe('task.invalid_children');
  });
});
