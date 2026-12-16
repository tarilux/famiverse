import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createKit, HOST, seedFamily, type Kit } from './test/kit.js';

let kit: Kit;
let f: Awaited<ReturnType<typeof seedFamily>>;
beforeAll(async () => { kit = await createKit(); f = await seedFamily(kit); });
afterAll(async () => kit.close());

type Doc = { id: number; kind: string; template: boolean; builtIn: boolean; title: Record<string, string>; content: any; childId: number | null; archived: boolean }; // eslint-disable-line @typescript-eslint/no-explicit-any
const list = async (cookie: string, q = '') => (await kit.call('GET', `/api/documents${q}`, { cookie })).json as { templates: Doc[]; documents: Doc[] };
const png = async (url: string, cookie: string) => {
  const r = await kit.app.inject({ method: 'GET', url, headers: { host: HOST, cookie } });
  return { status: r.statusCode, type: String(r.headers['content-type']), size: r.rawPayload.length };
};

describe('Documents, listes, certificats, imprimables (section 14)', () => {
  let valise = 0, cert = 0;

  it('modèles de base : 2 listes, 2 certificats, 3 imprimables (français et arabe)', async () => {
    const t = (await list(f.papa)).templates;
    const count = (k: string) => t.filter((d) => d.kind === k).length;
    expect([count('list'), count('certificate'), count('printable')]).toEqual([2, 2, 3]);
    expect(t.every((d) => d.builtIn && d.title.fr && d.title.ar)).toBe(true);
  });

  it('un imprimable de base : aperçu en français et en arabe, impression', async () => {
    const p = (await list(f.papa)).templates.find((d) => d.kind === 'printable')!;
    for (const loc of ['fr', 'ar']) {
      const img = await png(`/api/documents/${p.id}/preview?locale=${loc}`, f.papa);
      expect(img.status).toBe(200);
      expect(img.type).toContain('png');
    }
    const r = await kit.call('POST', `/api/documents/${p.id}/print`, { cookie: f.papa, body: { locale: 'ar' } });
    expect(r.status).toBe(201);
    await kit.ctx.print.kick();
    const job = (await kit.call('GET', '/api/print/jobs', { cookie: f.papa })).json.jobs.find((j: { id: number }) => j.id === r.json.jobId);
    expect(job).toMatchObject({ kind: 'document', status: 'done' });
    // Un modèle de base ne se modifie pas et ne s'archive pas
    expect((await kit.call('PATCH', `/api/documents/${p.id}`, { cookie: f.papa, body: { title: { fr: 'x' } } })).status).toBe(403);
    expect((await kit.call('POST', `/api/documents/${p.id}/archive`, { cookie: f.papa, body: {} })).status).toBe(403);
  });

  it('liste pour Lina : créée par un parent, Lina coche ses cases', async () => {
    const r = await kit.call('POST', '/api/documents', { cookie: f.papa, body: {
      kind: 'list', title: { fr: 'Valise de vacances' }, childId: f.linaId,
      content: { items: [{ text: 'Pyjama', done: false }, { text: 'Brosse à dents', done: false }, { text: 'Doudou', done: false }] } } });
    expect(r.status).toBe(201);
    valise = r.json.document.id;
    const mine = (await list(f.lina)).documents;
    expect(mine.map((d) => d.id)).toEqual([valise]);
    const tick = { items: [{ text: 'Pyjama', done: true }, { text: 'Brosse à dents', done: false }, { text: 'Doudou', done: true }] };
    const p = await kit.call('PATCH', `/api/documents/${valise}`, { cookie: f.lina, body: { content: tick } });
    expect(p.json.document.content.items.filter((i: { done: boolean }) => i.done)).toHaveLength(2);
  });

  it('Lina ne peut ni changer le texte de sa liste, ni la renommer, ni en créer (4 ans) ; elle peut l’imprimer', async () => {
    const changed = { items: [{ text: 'Tablette', done: true }, { text: 'Brosse à dents', done: false }, { text: 'Doudou', done: true }] };
    expect((await kit.call('PATCH', `/api/documents/${valise}`, { cookie: f.lina, body: { content: changed } })).status).toBe(403);
    expect((await kit.call('PATCH', `/api/documents/${valise}`, { cookie: f.lina, body: { title: { fr: 'x' } } })).status).toBe(403);
    expect((await kit.call('POST', '/api/documents', { cookie: f.lina, body: { kind: 'list', title: { fr: 'x' }, content: { items: [] } } })).status).toBe(403);
    // V1.1 (décision de Papa du 9 déc. 2026) : l'enfant imprime ses documents selon son autorisation « demander une impression ».
    expect((await kit.call('POST', `/api/documents/${valise}/print`, { cookie: f.lina, body: {} })).status).toBe(201);
  });

  it('Adam ne voit pas les documents de Lina', async () => {
    expect((await list(f.adam)).documents).toHaveLength(0);
    expect((await kit.call('GET', `/api/documents/${valise}`, { cookie: f.adam })).status).toBe(404);
    expect((await png(`/api/documents/${valise}/preview`, f.adam)).status).toBe(404);
    expect((await kit.call('PATCH', `/api/documents/${valise}`, { cookie: f.adam, body: { content: { items: [] } } })).status).toBe(404);
    expect((await list(f.adam)).templates).toHaveLength(0);
  });

  it('certificat : un enfant est obligatoire ; aperçu et impression ; Lina le voit', async () => {
    expect((await kit.call('POST', '/api/documents', { cookie: f.papa, body: { kind: 'certificate', title: { fr: 'Certificat de réussite' },
      content: { reason: 'x', date: '2026-12-04', signedBy: 'Papa' } } })).json.error.code).toBe('document.child_required');
    const r = await kit.call('POST', '/api/documents', { cookie: f.papa, body: { kind: 'certificate', title: { fr: 'Certificat de réussite', ar: 'شهادة نجاح' },
      childId: f.linaId, content: { reason: 'Pour avoir rangé sa chambre toute la semaine', date: '2026-12-04', signedBy: 'Papa' } } });
    expect(r.status).toBe(201);
    cert = r.json.document.id;
    expect((await png(`/api/documents/${cert}/preview`, f.papa)).status).toBe(200);
    expect((await png(`/api/documents/${cert}/preview`, f.lina)).status).toBe(200);
    const pr = await kit.call('POST', `/api/documents/${cert}/print`, { cookie: f.papa, body: {} });
    expect(pr.status).toBe(201);
    await kit.ctx.print.kick();
    const job = (await kit.call('GET', '/api/print/jobs', { cookie: f.papa })).json.jobs.find((j: { id: number }) => j.id === pr.json.jobId);
    expect(job).toMatchObject({ kind: 'certificate', childId: f.linaId, status: 'done' });
    expect((await list(f.lina)).documents.map((d) => d.id).sort()).toEqual([valise, cert].sort());
  });

  it('contenu invalide refusé ; un enfant d’une autre famille ou inexistant refusé', async () => {
    expect((await kit.call('POST', '/api/documents', { cookie: f.papa, body: { kind: 'certificate', title: { fr: 'x' }, childId: f.linaId, content: { reason: 'x' } } })).json.error.code).toBe('document.invalid_content');
    expect((await kit.call('POST', '/api/documents', { cookie: f.papa, body: { kind: 'list', title: { fr: 'x' }, childId: 999, content: { items: [] } } })).status).toBe(404);
    expect((await kit.call('POST', '/api/documents', { cookie: f.papa, body: { kind: 'printable', title: { fr: 'x' }, content: {} } })).status).toBe(400);
  });

  it('document simple ; archiver (jamais supprimer) puis désarchiver', async () => {
    const r = await kit.call('POST', '/api/documents', { cookie: f.papa, body: { kind: 'document', title: { fr: 'Règles de la maison' },
      content: { text: 'On range ses chaussures.\n\nOn dit bonjour.' } } });
    const id = r.json.document.id;
    expect((await png(`/api/documents/${id}/preview`, f.papa)).status).toBe(200);
    expect((await kit.call('POST', `/api/documents/${id}/archive`, { cookie: f.papa, body: {} })).json.document.archived).toBe(true);
    expect((await list(f.papa)).documents.some((d) => d.id === id)).toBe(false);
    expect((await list(f.papa, '?archived=1')).documents.some((d) => d.id === id)).toBe(true);
    expect((await kit.call('POST', `/api/documents/${id}/print`, { cookie: f.papa, body: {} })).json.error.code).toBe('document.archived');
    expect((await kit.call('POST', `/api/documents/${id}/archive`, { cookie: f.papa, body: { archived: false } })).json.document.archived).toBe(false);
    const a = (await kit.call('GET', '/api/activity', { cookie: f.papa })).json.events.map((e: { action: string }) => e.action);
    expect(a).toEqual(expect.arrayContaining(['document.create', 'document.archive']));
  });
});
