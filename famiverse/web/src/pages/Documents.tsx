import { lazy, Suspense, useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { Link } from 'react-router';
import { api, type DocKind, type DocumentsList, type EditorBlock, type FamDocument, type ListItem, type Locale, type Profile, type TicketBlock } from '../api';
import { BlocksView, textToBlocks, ticketToBlocks } from '../components/BlockEditor';
import { blocksToOps, cleanOps, toggleCheck, type RichOp } from '../components/rich';
import { RichView } from '../components/RichView';
import { Alert, Confirm, useErrorText } from '../components/ui';
import { useI18n } from '../i18n';
import type { MessageKey } from '../i18n/fr';
import { useSession } from '../session';

// Allègement (19 déc. 2026) : l'éditeur de texte (le plus gros morceau de l'appli) n'est téléchargé qu'au moment d'écrire.
const RichEditor = lazy(() => import('../components/RichEditor').then((m) => ({ default: m.RichEditor })));

type Msg = { kind: 'ok' | 'error'; text: string } | null;
const ICON: Record<DocKind, string> = { list: '☑️', document: '📄', certificate: '🏅', printable: '🖨️' };

function Preview({ doc, locale }: { doc: FamDocument; locale?: Locale }) {
  const { t, tr } = useI18n();
  return <div className="ticket-preview"><img src={api.documentPreviewUrl(doc.id, locale)} alt={`${t('doc.preview')} — ${tr(doc.title)}`} /></div>;
}

export function DocumentsPage() {
  const { user } = useSession();
  return user?.role === 'parent' ? <ParentDocuments /> : <ChildDocuments />;
}

// ===================================================================== Parents
type Editing = { doc: FamDocument | null; kind: Exclude<DocKind, 'printable'>; from?: FamDocument };

/** Blocs d'un document : nouveau format, ancien texte, ou copie d'un support imprimable fourni. */
function blocksOf(d: FamDocument | undefined | null, locale: Locale): EditorBlock[] {
  const c = d?.content;
  if (!c) return [];
  if (Array.isArray(c.blocks)) return c.blocks;
  if (c.blocks && typeof c.blocks === 'object') { const m = c.blocks as Record<string, TicketBlock[]>; return ticketToBlocks(m[locale] ?? m.fr ?? []); }
  return c.text ? textToBlocks(c.text) : [];
}

/** Contenu d'un document pour l'éditeur de texte riche : tel quel, ou converti depuis l'ancien format (blocs, texte). */
function richOf(d: FamDocument | undefined | null, locale: Locale): RichOp[] {
  if (d && Array.isArray(d.content.rich)) return d.content.rich;
  return blocksToOps(blocksOf(d, locale));
}

function ParentDocuments() {
  const { nm, t, tr, formatDate } = useI18n();
  const errText = useErrorText();
  const [tab, setTab] = useState<'mine' | 'new' | 'printables' | 'archived'>('mine');
  const [data, setData] = useState<{ templates: FamDocument[]; documents: FamDocument[] } | null>(null);
  const [archived, setArchived] = useState<FamDocument[]>([]);
  const [kids, setKids] = useState<Profile[]>([]);
  const [msg, setMsg] = useState<Msg>(null);
  const [editing, setEditing] = useState<Editing | null>(null);
  const [showing, setShowing] = useState<FamDocument | null>(null);
  const [lang, setLang] = useState<Locale | ''>('');
  const [archive, setArchive] = useState<FamDocument | null>(null);
  const load = async () => {
    try {
      const [d, a, c] = await Promise.all([api.documents(), api.documents(true), api.children()]);
      setData(d); setArchived(a.documents); setKids(c.children.filter((k) => k.status !== 'archived'));
    } catch (e) { setMsg({ kind: 'error', text: errText(e) }); }
  };
  useEffect(() => { void load(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  async function printDoc(d: FamDocument) {
    setMsg(null);
    try { await api.printDocument(d.id, lang || undefined); setMsg({ kind: 'ok', text: t('doc.printed') }); } catch (e) { setMsg({ kind: 'error', text: errText(e) }); }
  }
  async function setArchivedState(d: FamDocument, value: boolean) {
    setMsg(null);
    try { await api.archiveDocument(d.id, value); setMsg({ kind: 'ok', text: t(value ? 'doc.archivedOk' : 'doc.restoredOk') }); setShowing(null); await load(); }
    catch (e) { setMsg({ kind: 'error', text: errText(e) }); }
  }
  const kindLabel = (k: DocKind) => t(`doc.kind.${k}` as MessageKey);

  if (editing) {
    return <DocEditor editing={editing} kids={kids} onDone={async (text) => { setEditing(null); if (text) { setMsg({ kind: 'ok', text }); setTab('mine'); } await load(); }} />;
  }

  const row = (d: FamDocument, actions: ReactNode) => (
    <div key={d.id} className="occ-row">
      <div className="stack" style={{ gap: 2, flex: 1, minWidth: 200 }}>
        <b>{ICON[d.kind]} {tr(d.title)}</b>
        <span className="dim small">
          {kindLabel(d.kind)}{d.childName ? ` · ${nm(d.childName)}` : ''}
          {d.kind === 'list' && d.content.items ? ` · ${t('doc.checkedCount', { done: d.content.items.filter((i) => i.done).length, total: d.content.items.length })}` : ''}
          {!d.template ? ` · ${formatDate(d.updatedAt.slice(0, 10))}` : ''}
        </span>
      </div>
      <div className="row" style={{ gap: 6 }}>{actions}</div>
    </div>
  );
  const langPick = (
    <label className="field" style={{ maxWidth: 260 }}><span>{t('doc.printLang')}</span>
      <select className="input" value={lang} onChange={(e) => setLang(e.target.value as Locale | '')}>
        <option value="">{t('doc.langAuto')}</option><option value="fr">Français</option><option value="ar">العربية</option>
      </select></label>
  );

  return (
    <div className="stack" style={{ gap: 16 }}>
      <div className="row"><Link className="btn ghost small" to="/">{t('common.back')}</Link><h1 style={{ margin: 0 }}>📄 {t('doc.title')}</h1></div>
      <p className="dim" style={{ margin: 0 }}>{t('doc.intro')}</p>
      <Alert kind={msg?.kind ?? 'ok'}>{msg?.text}</Alert>
      <div className="segmented">
        {(['mine', 'new', 'printables', 'archived'] as const).map((k) => (
          <button key={k} type="button" className={tab === k ? 'on' : ''} onClick={() => { setTab(k); setShowing(null); }}>{t(`doc.tab.${k}` as MessageKey)}</button>
        ))}
      </div>

      {showing && (
        <section className="card stack">
          <div className="row" style={{ justifyContent: 'space-between' }}>
            <h2 style={{ margin: 0 }}>{ICON[showing.kind]} {tr(showing.title)}</h2>
            <button className="btn ghost small" onClick={() => setShowing(null)}>{t('common.close')}</button>
          </div>
          {langPick}
          <Preview doc={showing} locale={lang || undefined} />
          <div className="row">
            <button className="btn gold" onClick={() => void printDoc(showing)}>🖨️ {t('doc.print')}</button>
            {!showing.template && !showing.archived && <button className="btn" onClick={() => setEditing({ doc: showing, kind: showing.kind as Editing['kind'] })}>✏️ {t('doc.edit')}</button>}
          </div>
        </section>
      )}

      {data && tab === 'mine' && (
        <section className="card stack">
          {data.documents.length === 0 && <p className="dim" style={{ margin: 0 }}>{t('doc.none')}</p>}
          {data.documents.map((d) => row(d, <>
            <button className="btn small" onClick={() => setShowing(d)}>👁️ {t('doc.preview')}</button>
            <button className="btn ghost small" onClick={() => setEditing({ doc: d, kind: d.kind as Editing['kind'] })}>{t('doc.edit')}</button>
            <button className="btn ghost small" onClick={() => setArchive(d)}>{t('doc.archive')}</button>
          </>))}
        </section>
      )}

      {data && tab === 'new' && (
        <section className="card stack">
          <h2 style={{ margin: 0 }}>{t('doc.fromScratch')}</h2>
          <div className="row">
            {(['list', 'document', 'certificate'] as const).map((k) => (
              <button key={k} className="btn" onClick={() => setEditing({ doc: null, kind: k })}>{ICON[k]} {kindLabel(k)}</button>
            ))}
          </div>
          <h2 style={{ margin: '8px 0 0' }}>{t('doc.fromTemplate')}</h2>
          {data.templates.filter((d) => d.kind !== 'printable').map((d) => row(d,
            <button className="btn small" onClick={() => setEditing({ doc: null, kind: d.kind as Editing['kind'], from: d })}>{t('doc.use')}</button>))}
        </section>
      )}

      {data && tab === 'printables' && (
        <section className="card stack">
          <p className="dim small" style={{ margin: 0 }}>{t('doc.printablesHelp')}</p>
          {data.templates.filter((d) => d.kind === 'printable').map((d) => row(d, <>
            <button className="btn small" onClick={() => setShowing(d)}>👁️ {t('doc.preview')}</button>
            <button className="btn gold small" onClick={() => void printDoc(d)}>🖨️ {t('doc.print')}</button>
            <button className="btn ghost small" onClick={() => setEditing({ doc: null, kind: 'document', from: d })}>✏️ {t('editor.copy')}</button>
          </>))}
        </section>
      )}

      {tab === 'archived' && (
        <section className="card stack">
          {archived.length === 0 && <p className="dim" style={{ margin: 0 }}>{t('doc.noneArchived')}</p>}
          {archived.map((d) => row(d, <button className="btn ghost small" onClick={() => void setArchivedState(d, false)}>{t('doc.unarchive')}</button>))}
        </section>
      )}

      {archive && (
        <Confirm message={t('doc.archiveConfirm', { title: tr(archive.title) })} onCancel={() => setArchive(null)}
          onConfirm={() => { const d = archive; setArchive(null); void setArchivedState(d, true); }} />
      )}
    </div>
  );
}

function DocEditor({ editing, kids, onDone, asChild = false }: { editing: Editing; kids: Profile[]; onDone: (okText: string | null) => void; asChild?: boolean }) {
  const { nm, t, tr, locale } = useI18n();
  const { user } = useSession();
  const errText = useErrorText();
  const src = editing.doc ?? editing.from;
  const today = new Date().toISOString().slice(0, 10);
  const [titleFr, setTitleFr] = useState(src?.title.fr ?? '');
  const [titleAr, setTitleAr] = useState(src?.title.ar ?? '');
  const [childId, setChildId] = useState<number | ''>(editing.doc?.childId ?? '');
  const [items, setItems] = useState<ListItem[]>(editing.doc?.content.items ?? []);
  const [newItem, setNewItem] = useState('');
  const [rich, setRich] = useState<RichOp[]>(() => richOf(editing.doc ?? editing.from, locale));
  const [previewLang, setPreviewLang] = useState<Locale>(locale);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  useEffect(() => () => { if (previewUrl) URL.revokeObjectURL(previewUrl); }, [previewUrl]);
  const [reason, setReason] = useState(editing.doc?.content.reason ?? '');
  const [date, setDate] = useState(editing.doc?.content.date ?? today);
  const [signedBy, setSignedBy] = useState(editing.doc?.content.signedBy ?? user?.firstName ?? '');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const k = editing.kind;

  function addItem() {
    const v = newItem.trim();
    if (!v) return;
    setItems([...items, { text: v, done: false }]); setNewItem('');
  }
  async function save(e: FormEvent) {
    e.preventDefault();
    setError('');
    const title = { ...(titleFr.trim() ? { fr: titleFr.trim() } : {}), ...(titleAr.trim() ? { ar: titleAr.trim() } : {}) };
    if (!Object.keys(title).length) return setError(t('missions.titleRequired'));
    if (k === 'certificate' && !childId) return setError(t('doc.childRequired'));
    const content = k === 'list' ? { items } : k === 'document' ? { rich: cleanOps(rich) } : { reason, date, signedBy };
    setBusy(true);
    try {
      if (asChild) {
        if (editing.doc) await api.updateDocument(editing.doc.id, { title, content });
        else await api.createDocument({ kind: k, title, childId: null, content });
      } else if (editing.doc) await api.updateDocument(editing.doc.id, { title, childId: childId || null, content });
      else await api.createDocument({ kind: k, title, childId: childId || null, content });
      onDone(t('doc.saved'));
    } catch (err) { setError(errText(err)); setBusy(false); }
  }

  async function showPreview() {
    setError('');
    const title = { ...(titleFr.trim() ? { fr: titleFr.trim() } : {}), ...(titleAr.trim() ? { ar: titleAr.trim() } : {}) };
    try { setPreviewUrl(await api.documentDraftPreview({ title, content: { rich: cleanOps(rich) }, locale: previewLang })); }
    catch (err) { setError(errText(err)); }
  }

  return (
    <form className="stack" style={{ gap: 16 }} onSubmit={save}>
      <div className="row"><button type="button" className="btn ghost small" onClick={() => onDone(null)}>{t('common.back')}</button>
        <h1 style={{ margin: 0 }}>{ICON[k]} {editing.doc ? tr(editing.doc.title) : t(`doc.new.${k}` as MessageKey)}</h1></div>
      <section className="card stack">
        <div className="grid3">
          <label className="field"><span>{t('doc.titleFr')}</span><input className="input" value={titleFr} maxLength={120} onChange={(e) => setTitleFr(e.target.value)} /></label>
          <label className="field"><span>{t('doc.titleAr')}</span><input className="input" dir="rtl" value={titleAr} maxLength={120} onChange={(e) => setTitleAr(e.target.value)} /></label>
          {!asChild && (
            <label className="field"><span>{k === 'certificate' ? t('doc.awardedTo') : t('doc.forChild')}</span>
              <select className="input" value={childId} onChange={(e) => setChildId(e.target.value ? Number(e.target.value) : '')}>
                {k !== 'certificate' && <option value="">{t('doc.forFamily')}</option>}
                {k === 'certificate' && <option value="">—</option>}
                {kids.map((c) => <option key={c.id} value={c.id}>{nm(c.firstName)}</option>)}
              </select></label>
          )}
        </div>
        {k !== 'certificate' && !asChild && <p className="dim small" style={{ margin: 0 }}>{t('doc.childHelp')}</p>}
      </section>

      {k === 'list' && (
        <section className="card stack">
          <h2 style={{ margin: 0 }}>{t('doc.items')}</h2>
          {items.length === 0 && <p className="dim" style={{ margin: 0 }}>{t('doc.noItems')}</p>}
          {items.map((it, i) => (
            <div key={i} className="row" style={{ gap: 8 }}>
              <input type="checkbox" checked={it.done} aria-label={it.text} style={{ width: 20, height: 20 }}
                onChange={(e) => setItems(items.map((x, j) => (j === i ? { ...x, done: e.target.checked } : x)))} />
              <input className="input" style={{ flex: 1 }} value={it.text} maxLength={200} aria-label={t('doc.itemText')}
                onChange={(e) => setItems(items.map((x, j) => (j === i ? { ...x, text: e.target.value } : x)))} />
              <button type="button" className="btn ghost small" aria-label={t('doc.removeItem')} onClick={() => setItems(items.filter((_, j) => j !== i))}>✕</button>
            </div>
          ))}
          <div className="row" style={{ gap: 8 }}>
            <input className="input" style={{ flex: 1 }} value={newItem} maxLength={200} placeholder={t('doc.newItem')} aria-label={t('doc.newItem')}
              onChange={(e) => setNewItem(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addItem(); } }} />
            <button type="button" className="btn" onClick={addItem} disabled={!newItem.trim() || items.length >= 100}>＋ {t('doc.add')}</button>
          </div>
        </section>
      )}
      {k === 'document' && (
        <section className="card stack">
          <h2 style={{ margin: 0 }}>{t('editor.blocks')}</h2>
          <p className="dim small" style={{ margin: 0 }}>{t('rich.help')}</p>
          <Suspense fallback={<div className="center dim">{t('common.loading')}</div>}><RichEditor value={rich} onChange={(ops) => { setRich(ops); setPreviewUrl(null); }} /></Suspense>
        </section>
      )}
      {k === 'document' && (
        <section className="card stack">
          <div className="row" style={{ gap: 8, alignItems: 'flex-end' }}>
            <label className="field" style={{ maxWidth: 200 }}><span>{t('editor.previewLang')}</span>
              <select className="input" value={previewLang} onChange={(e) => { setPreviewLang(e.target.value as Locale); setPreviewUrl(null); }}>
                <option value="fr">Français</option><option value="ar">العربية</option>
              </select></label>
            <button type="button" className="btn" onClick={() => void showPreview()}>👁️ {t('editor.preview')}</button>
          </div>
          {previewUrl && <div className="ticket-preview"><img src={previewUrl} alt={t('doc.preview')} /></div>}
        </section>
      )}
      {k === 'certificate' && (
        <section className="card stack">
          <label className="field"><span>{t('doc.reason')}</span>
            <textarea className="input" rows={3} maxLength={300} value={reason} dir="auto" placeholder={t('doc.reasonPh')} onChange={(e) => setReason(e.target.value)} /></label>
          <div className="grid3">
            <label className="field"><span>{t('doc.date')}</span><input className="input" type="date" value={date} required onChange={(e) => setDate(e.target.value)} /></label>
            <label className="field"><span>{t('doc.signedBy')}</span><input className="input" value={signedBy} maxLength={60} onChange={(e) => setSignedBy(e.target.value)} /></label>
          </div>
        </section>
      )}

      <Alert kind="error">{error}</Alert>
      <div className="row">
        <button className="btn gold" disabled={busy}>{t('common.save')}</button>
      </div>
    </form>
  );
}

// ===================================================================== Enfant
function ChildDocuments() {
  const { t, tr } = useI18n();
  const errText = useErrorText();
  const [data, setData] = useState<DocumentsList | null>(null);
  const [msg, setMsg] = useState<Msg>(null);
  const [open, setOpen] = useState<number | null>(null);
  const [editing, setEditing] = useState<Editing | null>(null);
  const [archive, setArchive] = useState<FamDocument | null>(null);
  const load = () => api.documents().then(setData).catch((e) => setMsg({ kind: 'error', text: errText(e) }));
  useEffect(() => { void load(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const docs = data?.documents ?? null;
  const replace = (d: FamDocument, content: FamDocument['content']) =>
    setData((cur) => (cur ? { ...cur, documents: cur.documents.map((x) => (x.id === d.id ? { ...x, content } : x)) } : cur));

  async function toggle(d: FamDocument, i: number) {
    const items = (d.content.items ?? []).map((x, j) => (j === i ? { ...x, done: !x.done } : x));
    replace(d, { ...d.content, items });
    try { await api.updateDocument(d.id, { content: { items } }); } catch (e) { setMsg({ kind: 'error', text: errText(e) }); await load(); }
  }
  async function toggleRich(d: FamDocument, nl: number) {
    const rich = toggleCheck(d.content.rich ?? [], nl);
    replace(d, { ...d.content, rich });
    try { await api.updateDocument(d.id, { content: { rich } }); } catch (e) { setMsg({ kind: 'error', text: errText(e) }); await load(); }
  }
  async function toggleBlock(d: FamDocument, i: number) {
    const blocks = (d.content.blocks as EditorBlock[]).map((b, j) => (j === i && b.type === 'check' ? { ...b, checked: !b.checked } : b));
    replace(d, { ...d.content, blocks });
    try { await api.updateDocument(d.id, { content: { blocks } }); } catch (e) { setMsg({ kind: 'error', text: errText(e) }); await load(); }
  }
  async function printDoc(d: FamDocument) {
    setMsg(null);
    try { await api.printDocument(d.id); setMsg({ kind: 'ok', text: t('doc.printed') }); } catch (e) { setMsg({ kind: 'error', text: errText(e) }); }
  }
  async function doArchive(d: FamDocument) {
    setMsg(null);
    try { await api.archiveDocument(d.id, true); setMsg({ kind: 'ok', text: t('doc.archivedOk') }); await load(); } catch (e) { setMsg({ kind: 'error', text: errText(e) }); }
  }

  if (editing) {
    return <DocEditor editing={editing} kids={[]} asChild onDone={async (text) => { setEditing(null); if (text) setMsg({ kind: 'ok', text }); await load(); }} />;
  }
  return (
    <div className="stack" style={{ gap: 16 }}>
      <div className="row"><Link className="btn ghost small" to="/">{t('common.back')}</Link><h1 style={{ margin: 0 }}>📄 {t('doc.mine')}</h1></div>
      <Alert kind={msg?.kind ?? 'ok'}>{msg?.text}</Alert>
      {data?.canCreate && (
        <div className="row" style={{ gap: 8 }}>
          <button className="btn gold" onClick={() => setEditing({ doc: null, kind: 'document' })}>{ICON.document} {t('doc.new.document')}</button>
          <button className="btn" onClick={() => setEditing({ doc: null, kind: 'list' })}>{ICON.list} {t('doc.new.list')}</button>
        </div>
      )}
      {docs && docs.length === 0 && <p className="dim">{t('doc.noneChild')}</p>}
      {docs?.map((d) => (
        <section key={d.id} className="card stack">
          <h2 style={{ margin: 0 }}>{ICON[d.kind]} {tr(d.title)}</h2>
          {d.kind === 'list' && (d.content.items ?? []).map((it, i) => (
            <label key={i} className="check"><input type="checkbox" checked={it.done} onChange={() => void toggle(d, i)} /> {it.text}</label>
          ))}
          {d.kind === 'document' && (Array.isArray(d.content.rich)
            ? <RichView ops={d.content.rich} onToggle={(nl) => void toggleRich(d, nl)} />
            : Array.isArray(d.content.blocks)
            ? <BlocksView blocks={d.content.blocks} onToggle={(i) => void toggleBlock(d, i)} />
            : (d.content.text ?? '').split(/\n\s*\n/).filter((p) => p.trim()).map((p, i) => <p key={i} style={{ margin: 0, whiteSpace: 'pre-wrap' }} dir="auto">{p}</p>))}
          {d.kind === 'certificate' && (open === d.id
            ? <Preview doc={d} />
            : <div><button className="btn gold" onClick={() => setOpen(d.id)}>🏅 {t('doc.seeCertificate')}</button></div>)}
          {(data?.canPrint || (d.mine && data?.canCreate)) && (
            <div className="row" style={{ gap: 6 }}>
              {data?.canPrint && <button className="btn small" onClick={() => void printDoc(d)}>🖨️ {t('doc.print')}</button>}
              {d.mine && data?.canCreate && <button className="btn ghost small" onClick={() => setEditing({ doc: d, kind: d.kind as Editing['kind'] })}>✏️ {t('doc.edit')}</button>}
              {d.mine && <button className="btn ghost small" onClick={() => setArchive(d)}>{t('doc.archive')}</button>}
            </div>
          )}
        </section>
      ))}
      {archive && (
        <Confirm message={t('editor.childArchiveConfirm', { title: tr(archive.title) })} onCancel={() => setArchive(null)}
          onConfirm={() => { const d = archive; setArchive(null); void doArchive(d); }} />
      )}
    </div>
  );
}
