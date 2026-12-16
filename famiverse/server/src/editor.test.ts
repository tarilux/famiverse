import { createCanvas } from '@napi-rs/canvas';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createKit, HOST, seedFamily, type Kit } from './test/kit.js';

let kit: Kit;
let f: Awaited<ReturnType<typeof seedFamily>>;

/* eslint-disable @typescript-eslint/no-explicit-any */
const call = (m: string, url: string, body?: unknown, cookie = f.papa) => kit.call(m, url, { cookie, ...(body !== undefined ? { body } : {}) });

/** Une vraie petite image PNG (un rond noir sur fond blanc). */
function pngImage(w = 200, h = 120): Buffer {
  const c = createCanvas(w, h);
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = '#000'; ctx.beginPath(); ctx.arc(w / 2, h / 2, Math.min(w, h) / 3, 0, Math.PI * 2); ctx.fill();
  return c.toBuffer('image/png');
}
async function upload(cookie: string, content: Buffer) {
  const boundary = '----fv' + Date.now();
  const payload = Buffer.concat([
    Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="img.png"\r\nContent-Type: application/octet-stream\r\n\r\n`),
    content, Buffer.from(`\r\n--${boundary}--\r\n`),
  ]);
  const res = await kit.app.inject({ method: 'POST', url: '/api/documents/images', payload,
    headers: { host: HOST, cookie, 'content-type': `multipart/form-data; boundary=${boundary}` } });
  return { status: res.statusCode, json: JSON.parse(res.body) };
}
const pngHeight = (buf: Buffer) => buf.readUInt32BE(20);
const preview = async (id: number, cookie = f.papa) => {
  const res = await kit.app.inject({ method: 'GET', url: `/api/documents/${id}/preview`, headers: { host: HOST, cookie } });
  expect(res.statusCode).toBe(200);
  return res.rawPayload;
};

const BLOCKS = [
  { type: 'title', text: 'Notre week-end' }, { type: 'heading', text: 'Samedi' }, { type: 'text', text: 'Piscine le matin.' },
  { type: 'bullet', text: 'Serviette' }, { type: 'check', text: 'Maillot', checked: false }, { type: 'quote', text: 'On s’amuse !', by: 'Papa' },
  { type: 'row', label: 'Départ', value: '9 h' }, { type: 'divider' }, { type: 'space' }, { type: 'small', text: 'Bon week-end' }, { type: 'center', text: '⭐' },
];

beforeAll(async () => {
  kit = await createKit();
  f = await seedFamily(kit); // Lina a 4 ans, Adam 11 ans
}, 60_000);
afterAll(async () => kit.close());

describe('Éditeur avancé de documents', () => {
  let imageId = 0, docId = 0;

  it('un parent compose un document de blocs ; le ticket grandit avec le contenu', async () => {
    const small = await call('POST', '/api/documents', { kind: 'document', title: { fr: 'Court' }, content: { blocks: [{ type: 'text', text: 'Bonjour' }] } });
    expect(small.status).toBe(201);
    const r = await call('POST', '/api/documents', { kind: 'document', title: { fr: 'Week-end' }, childId: f.adamId, content: { blocks: BLOCKS } });
    expect(r.status).toBe(201);
    docId = r.json.document.id;
    expect(r.json.document).toMatchObject({ mine: true, content: { blocks: BLOCKS.map((b) => (b.type === 'check' ? { ...b, checked: false } : b)) } });
    expect(pngHeight(await preview(docId))).toBeGreaterThan(pngHeight(await preview(small.json.document.id)));
    // Blocs invalides refusés
    for (const bad of [[{ type: 'video', url: 'x' }], [{ type: 'text', text: '' }], [{ type: 'image', imageId: 999 }]]) {
      const e = await call('POST', '/api/documents', { kind: 'document', title: { fr: 'X' }, content: { blocks: bad } });
      expect(e.status).toBe(400);
    }
  });

  it("les anciens documents texte restent lisibles et imprimables", async () => {
    const r = await call('POST', '/api/documents', { kind: 'document', title: { fr: 'Ancien' }, content: { text: 'Paragraphe 1\n\nParagraphe 2' } });
    expect(r.status).toBe(201);
    expect((await preview(r.json.document.id)).length).toBeGreaterThan(100);
  });

  it('image envoyée du téléphone : vérifiée, imprimée dans le ticket ; une fausse image est refusée', async () => {
    expect((await upload(f.papa, Buffer.from('<script>alert(1)</script>'))).status).toBe(400);
    const up = await upload(f.papa, pngImage());
    expect(up.status).toBe(201);
    imageId = up.json.image.id;
    expect(up.json.image).toMatchObject({ width: 200, height: 120 });
    const img = await kit.app.inject({ method: 'GET', url: `/api/documents/images/${imageId}`, headers: { host: HOST, cookie: f.papa } });
    expect(img.headers['content-type']).toBe('image/png');
    const without = await call('POST', '/api/documents', { kind: 'document', title: { fr: 'Img' }, content: { blocks: [{ type: 'text', text: 'Voici' }] } });
    const withImg = await call('POST', '/api/documents', { kind: 'document', title: { fr: 'Img' }, content: { blocks: [{ type: 'text', text: 'Voici' }, { type: 'image', imageId, caption: 'Un rond' }] } });
    expect(withImg.status).toBe(201);
    // Une petite image est agrandie au plus 2 fois : 200×120 → 400×240, plus la légende.
    expect(pngHeight(await preview(withImg.json.document.id)) - pngHeight(await preview(without.json.document.id))).toBeGreaterThan(250);
    // Aperçu d'un brouillon (pas encore enregistré)
    const draft = await kit.app.inject({ method: 'POST', url: '/api/documents/preview', headers: { host: HOST, cookie: f.papa },
      payload: { title: { fr: 'Brouillon' }, content: { blocks: [{ type: 'image', imageId }] }, locale: 'ar' } });
    expect(draft.statusCode).toBe(200);
    expect(draft.headers['content-type']).toBe('image/png');
  });

  it('un enfant de moins de 9 ans ne crée pas de document ; il coche seulement les cases de ce qu’on lui donne', async () => {
    expect((await call('GET', '/api/documents', undefined, f.lina)).json).toMatchObject({ canCreate: false, minAge: 9 });
    expect((await call('POST', '/api/documents', { kind: 'list', title: { fr: 'X' }, content: { items: [] } }, f.lina)).json.error.code).toBe('document.too_young');
    expect((await upload(f.lina, pngImage())).status).toBe(403);
  });

  it('dès 9 ans, un enfant crée, modifie et range ses propres documents (jamais de certificat)', async () => {
    expect((await call('GET', '/api/documents', undefined, f.adam)).json.canCreate).toBe(true);
    expect((await call('POST', '/api/documents', { kind: 'certificate', title: { fr: 'X' }, content: { date: '2026-01-01' } }, f.adam)).status).toBe(403);
    const up = await upload(f.adam, pngImage(50, 50));
    expect(up.status).toBe(201);
    const r = await call('POST', '/api/documents', { kind: 'document', title: { fr: 'Mon exposé' }, childId: f.linaId,
      content: { blocks: [{ type: 'title', text: 'Les volcans' }, { type: 'image', imageId: up.json.image.id }] } }, f.adam);
    expect(r.status).toBe(201);
    expect(r.json.document).toMatchObject({ childId: f.adamId, mine: true }); // toujours pour lui-même
    const id = r.json.document.id;
    const p = await call('PATCH', `/api/documents/${id}`, { title: { fr: 'Mon exposé sur les volcans' }, content: { blocks: [{ type: 'text', text: 'Lave' }] } }, f.adam);
    expect(p.json.document.title).toEqual({ fr: 'Mon exposé sur les volcans' });
    expect((await call('PATCH', `/api/documents/${id}`, { childId: f.linaId }, f.adam)).status).toBe(403);
    // Les parents voient le document d'Adam
    expect((await call('GET', '/api/documents')).json.documents.some((d: any) => d.id === id && d.mine === false)).toBe(true);
    expect((await call('POST', `/api/documents/${id}/archive`, { archived: true }, f.adam)).json.document.archived).toBe(true);
    expect((await call('GET', '/api/documents?archived=1', undefined, f.adam)).json.documents.map((d: any) => d.id)).toContain(id);
  });

  it('document d’un parent : l’enfant coche les cases, mais ne change rien d’autre ni ne le range', async () => {
    const blocks = (await call('GET', `/api/documents/${docId}`, undefined, f.adam)).json.document.content.blocks as any[];
    const ticked = blocks.map((b) => (b.type === 'check' ? { ...b, checked: true } : b));
    const ok = await call('PATCH', `/api/documents/${docId}`, { content: { blocks: ticked } }, f.adam);
    expect(ok.status).toBe(200);
    expect(ok.json.document.content.blocks.find((b: any) => b.type === 'check').checked).toBe(true);
    const changed = ticked.map((b) => (b.type === 'text' ? { ...b, text: 'Autre chose' } : b));
    expect((await call('PATCH', `/api/documents/${docId}`, { content: { blocks: changed } }, f.adam)).status).toBe(403);
    expect((await call('PATCH', `/api/documents/${docId}`, { title: { fr: 'Non' } }, f.adam)).status).toBe(403);
    expect((await call('POST', `/api/documents/${docId}/archive`, { archived: true }, f.adam)).status).toBe(403);
  });

  it("impression par l'enfant : selon son autorisation « demander une impression », une à la fois", async () => {
    await call('PUT', `/api/children/${f.adamId}/permissions`, { permissions: { 'print.request': false } });
    expect((await call('GET', '/api/documents', undefined, f.adam)).json.canPrint).toBe(false);
    expect((await call('POST', `/api/documents/${docId}/print`, {}, f.adam)).json.error.code).toBe('permission.denied');
    await call('PUT', `/api/children/${f.adamId}/permissions`, { permissions: { 'print.request': true } });
    expect((await call('GET', '/api/documents', undefined, f.adam)).json.canPrint).toBe(true);
    // Imprimante pas encore libre dans le test : la première demande attend ou part, la deuxième est refusée si la première attend encore.
    const first = await call('POST', `/api/documents/${docId}/print`, {}, f.adam);
    expect(first.status).toBe(201);
    const jobs = (await call('GET', '/api/print/jobs')).json.jobs as any[];
    expect(jobs.find((j) => j.id === first.json.jobId)).toMatchObject({ kind: 'document' });
    await kit.ctx.print.kick(); // laisser la file se vider avant la fin du test
  });
});

describe('Éditeur de texte riche (façon Quill)', () => {
  const RICH = [
    { insert: 'Notre week-end' }, { insert: '\n', attributes: { header: 1, align: 'center' } },
    { insert: 'Piscine ' }, { insert: 'le matin', attributes: { bold: true, italic: true, color: '#e60000' } },
    { insert: ' avec ' }, { insert: 'Mamie', attributes: { underline: true, background: '#ffff00', font: 'serif', size: 'large' } },
    { insert: ', H' }, { insert: '2', attributes: { script: 'sub' } }, { insert: 'O et x' }, { insert: '2', attributes: { script: 'super' } },
    { insert: ' ' }, { insert: 'site', attributes: { link: 'https://example.org', strike: true } }, { insert: '\n' },
    { insert: 'Serviette\nMaillot\n', attributes: { list: 'bullet' } },
    { insert: 'Un' }, { insert: '\n', attributes: { list: 'ordered' } }, { insert: 'Deux' }, { insert: '\n', attributes: { list: 'ordered', indent: 1 } },
    { insert: 'Crème solaire' }, { insert: '\n', attributes: { list: 'unchecked' } },
    { insert: 'On s’amuse !' }, { insert: '\n', attributes: { blockquote: true } },
    { insert: 'let x = 1;' }, { insert: '\n', attributes: { 'code-block': 'plain' } },
    { insert: { divider: true } }, { insert: { row: { label: 'Départ', value: '9 h' } } },
    { insert: 'مرحبا بكم في عطلة نهاية الأسبوع' }, { insert: '\n', attributes: { direction: 'rtl', align: 'right' } },
    { insert: 'Texte justifié assez long pour tenir sur plusieurs lignes du ticket de caisse, afin de vérifier la répartition des espaces.' },
    { insert: '\n', attributes: { align: 'justify' } },
  ];
  let richId = 0;

  it('lignes : titre, listes, éléments spéciaux ; la dernière ligne vide de Quill est retirée', async () => {
    const { opsToLines } = await import('./lib/rich.js');
    const lines = opsToLines(RICH as any);
    expect(lines[0]).toEqual({ kind: 'text', runs: [{ text: 'Notre week-end' }], format: { header: 1, align: 'center' } });
    expect(lines.filter((l) => l.kind === 'text' && l.format.list === 'bullet').map((l: any) => l.runs[0].text)).toEqual(['Serviette', 'Maillot']);
    expect(lines.map((l) => l.kind)).toContain('divider');
    expect(lines.find((l) => l.kind === 'row')).toEqual({ kind: 'row', label: 'Départ', value: '9 h' });
    expect(opsToLines([{ insert: 'A\n' }, { insert: '\n' }] as any)).toHaveLength(1);
  });

  it('un parent enregistre un document riche ; aperçu en français et en arabe ; fond gris du bloc de code imprimé', async () => {
    const small = await call('POST', '/api/documents', { kind: 'document', title: { fr: 'Court' }, content: { rich: [{ insert: 'Bonjour\n' }] } });
    expect(small.status).toBe(201);
    const imageId = (await upload(f.papa, pngImage())).json.image.id;
    const r = await call('POST', '/api/documents', { kind: 'document', title: { fr: 'Week-end' }, childId: f.adamId, content: { rich: [...RICH, { insert: { image: imageId } }, { insert: '\n' }] } });
    expect(r.status).toBe(201);
    richId = r.json.document.id;
    expect(r.json.document.content.rich).toHaveLength(RICH.length + 2);
    expect(pngHeight(await preview(richId))).toBeGreaterThan(pngHeight(await preview(small.json.document.id)) + 600);
    const ar = await kit.app.inject({ method: 'GET', url: `/api/documents/${richId}/preview?locale=ar`, headers: { host: HOST, cookie: f.papa } });
    expect(ar.statusCode).toBe(200);
    const { renderTicket, DEFAULT_SETTINGS } = await import('./lib/print/render.js');
    const black = (bold: boolean) => {
      const { png } = renderTicket({ header: false, rtl: false, blocks: [{ t: 'rich', size: 25, runs: [{ text: 'Bonjour tout le monde' }], code: bold }] }, DEFAULT_SETTINGS);
      return png.length;
    };
    expect(black(true)).not.toBe(black(false));
  });

  it('contenu riche invalide refusé (couleur, lien, mise en forme inconnue, image d’ailleurs, vide)', async () => {
    for (const rich of [
      [{ insert: 'x', attributes: { color: 'red' } }, { insert: '\n' }],
      [{ insert: 'x', attributes: { link: 'javascript:alert(1)' } }, { insert: '\n' }],
      [{ insert: 'x', attributes: { onclick: 'y' } }, { insert: '\n' }],
      [{ insert: { image: 999999 } }, { insert: '\n' }],
      [{ insert: { video: 'https://x' } }],
      [{ insert: { row: { label: '', value: 'x' } } }],
      [],
    ]) {
      const e = await call('POST', '/api/documents', { kind: 'document', title: { fr: 'X' }, content: { rich } });
      expect(e.status, JSON.stringify(rich)).toBe(400);
    }
  });

  it('l’enfant coche les cases d’un document riche, sans rien changer d’autre', async () => {
    const rich = (await call('GET', `/api/documents/${richId}`, undefined, f.adam)).json.document.content.rich as any[];
    const ticked = rich.map((o) => (o.attributes?.list === 'unchecked' ? { ...o, attributes: { ...o.attributes, list: 'checked' } } : o));
    const ok = await call('PATCH', `/api/documents/${richId}`, { content: { rich: ticked } }, f.adam);
    expect(ok.status).toBe(200);
    expect(ok.json.document.content.rich.some((o: any) => o.attributes?.list === 'checked')).toBe(true);
    const changed = ticked.map((o, i) => (i === 0 ? { insert: 'Autre titre' } : o));
    expect((await call('PATCH', `/api/documents/${richId}`, { content: { rich: changed } }, f.adam)).status).toBe(403);
  });
});
