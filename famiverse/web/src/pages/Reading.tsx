import { useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { api, type Book, type BookProgress, type BookSummary, type Profile } from '../api';
import { Alert, Avatar, Confirm, useErrorText } from '../components/ui';
import { useI18n } from '../i18n';
import { useSession } from '../session';

/**
 * Espace Lecture (décisions de Papa, 17 déc. 2026) : les parents ajoutent les livres (titre, chapitres, photo de couverture),
 * choisissent pièces et XP par chapitre ; l'enfant signale les chapitres dans l'ordre ; un parent valide chaque chapitre.
 */

const COVER_COLORS = [['#38bdf8', '#4f46e5'], ['#4ade80', '#0f766e'], ['#f6c66b', '#c2410c'], ['#f472b6', '#7e22ce'], ['#fb923c', '#b91c1c'], ['#a78bfa', '#4338ca']];
const COVER_EMOJIS = ['🐉', '🦊', '🚀', '🏰', '🌟', '🐢', '🦁', '🌈', '🧚', '🐬'];
const hash = (s: string) => [...s].reduce((h, c) => (h * 31 + c.codePointAt(0)!) >>> 0, 7);

/** Couverture : la photo prise par le parent, sinon une couverture colorée dessinée avec le titre. */
export function BookCover({ book, size = 72 }: { book: Pick<Book, 'title' | 'coverUrl'>; size?: number }) {
  const h = hash(book.title);
  const [a, b] = COVER_COLORS[h % COVER_COLORS.length];
  const style = { width: size, height: Math.round(size * 1.4) };
  if (book.coverUrl) return <img className="book-cover" src={book.coverUrl} alt="" style={style} />;
  return (
    <span className="book-cover gen" style={{ ...style, background: `linear-gradient(160deg, ${a}, ${b})` }} aria-hidden="true">
      <span className="book-cover-emoji" style={{ fontSize: size * 0.4 }}>{COVER_EMOJIS[h % COVER_EMOJIS.length]}</span>
      {size >= 64 && <span className="book-cover-title" style={{ fontSize: size * 0.13 }}>{book.title}</span>}
    </span>
  );
}

const pct = (p: BookProgress, b: Book) => Math.round((p.read / b.chapters) * 100);

export function ReadingPage() {
  const { user } = useSession();
  if (!user) return null;
  return user.role === 'child' ? <ChildReading /> : <ParentReading />;
}

export function ReadingBookPage() {
  const { user } = useSession();
  if (!user) return null;
  return user.role === 'child' ? <ChildBook /> : <BookForm />;
}

/** Envoie le prochain chapitre (dans l'ordre) à « À valider ». */
async function finishNext(b: Book) {
  const n = await api.bookNext(b.id);
  await api.submit(n.occurrenceId);
  return n.chapter;
}

function BookAction({ b, p, onDone, big }: { b: Book; p: BookProgress; onDone: (msg: string) => void; big?: boolean }) {
  const { t } = useI18n();
  const errText = useErrorText();
  const [busy, setBusy] = useState(false);
  if (p.finishedAt) return <span className="chip book-done">🏆 {t('read.finished')}</span>;
  const undoBtn = p.waitingId !== null && (
    <button type="button" className="btn ghost small" title={t('child.undoHelp')} disabled={busy} onClick={async (e) => {
      e.preventDefault(); e.stopPropagation();
      setBusy(true);
      try { await api.unsubmit(p.waitingId!); onDone(t('read.undone')); } catch (err) { onDone(`!${errText(err)}`); } finally { setBusy(false); }
    }}>{t('child.undo')}</button>
  );
  if (p.next === null) return <><span className="chip kid-wait">⏳ {t('read.waitingN', { n: p.waiting })}</span>{undoBtn}</>;
  return (
    <>
      <button type="button" className={`btn ${big ? 'gold book-big-btn' : 'gold small'}`} disabled={busy} onClick={async (e) => {
        e.preventDefault(); e.stopPropagation();
        setBusy(true);
        try { const c = await finishNext(b); onDone(t('read.sent', { n: c })); } catch (err) { onDone(`!${errText(err)}`); } finally { setBusy(false); }
      }}>{t(p.nextRedo ? 'read.redoBtn' : 'read.doneBtn', { n: p.next })}</button>
      {undoBtn}
    </>
  );
}

function ChildReading() {
  const { t } = useI18n();
  const errText = useErrorText();
  const [books, setBooks] = useState<Book[] | null>(null);
  const [summary, setSummary] = useState<BookSummary | null>(null);
  const [msg, setMsg] = useState('');
  const [error, setError] = useState('');
  const load = () => api.books().then((r) => { setBooks(r.books); setSummary(r.summary); }).catch((e) => setError(errText(e)));
  useEffect(() => { void load(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const done = (m: string) => { if (m.startsWith('!')) setError(m.slice(1)); else { setError(''); setMsg(m); } void load(); };
  return (
    <div className="stack" style={{ gap: 14 }}>
      <h1>📖 {t('read.title')}</h1>
      <Alert kind="ok">{msg}</Alert>
      <Alert kind="error">{error}</Alert>
      {summary && (
        <section className="read-recap">
          <small>{t('read.recapTitle')}</small>
          <div className="read-recap-nums">
            <span>{summary.chapters}<em>{t('read.chaptersRead')}</em></span>
            <span>{summary.coins} 🪙<em>{t('child.coins')}</em></span>
            <span>{summary.xp} ⚡<em>{t('child.xp')}</em></span>
            <span>{summary.booksFinished}<em>{t('read.booksFinished')}</em></span>
          </div>
        </section>
      )}
      {books && books.length === 0 && <div className="card"><p className="dim">{t('read.none')}</p></div>}
      {books?.map((b) => {
        const p = b.progress[0];
        return (
          <Link key={b.id} to={`/lecture/${b.id}`} className="card book-card">
            <BookCover book={b} size={66} />
            <span className="stack" style={{ gap: 4, flex: 1, minWidth: 0 }}>
              <b className="book-title">{b.title}</b>
              <span className="small dim">{p.finishedAt ? t('read.doneOf', { a: p.read, b: b.chapters })
                : t('read.progressLine', { a: p.read, b: b.chapters })}{p.waiting ? ` · ⏳ ${p.waiting}` : ''}</span>
              <span className="book-bar"><i style={{ width: `${pct(p, b)}%` }} /></span>
              <span className="small"><span className="coin">🪙 {b.coins}</span> · <span className="xp">⚡ {b.xp}</span> <span className="dim">{t('read.perChapter')}</span></span>
              <span><BookAction b={b} p={p} onDone={done} /></span>
            </span>
          </Link>
        );
      })}
    </div>
  );
}

function ChildBook() {
  const { t } = useI18n();
  const errText = useErrorText();
  const id = Number(useParams().id);
  const [b, setB] = useState<Book | null>(null);
  const [msg, setMsg] = useState('');
  const [error, setError] = useState('');
  const load = () => api.book(id).then((r) => setB(r.book)).catch((e) => setError(errText(e)));
  useEffect(() => { void load(); }, [id]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!b) return <Alert kind="error">{error}</Alert>;
  const p = b.progress[0];
  const left = b.chapters - p.read;
  return (
    <div className="stack" style={{ gap: 14 }}>
      <Link to="/lecture" className="btn ghost small" style={{ alignSelf: 'flex-start' }}>← {t('read.title')}</Link>
      <div className="book-head">
        <BookCover book={b} size={96} />
        <div className="stack" style={{ gap: 6, flex: 1, minWidth: 0 }}>
          <h1 style={{ margin: 0 }}>{b.title}</h1>
          <span className="dim"><b>{t('read.readLeft', { a: p.read, b: left })}</b></span>
          <span className="book-bar"><i style={{ width: `${pct(p, b)}%` }} /></span>
          <span className="small"><span className="coin">🪙 {b.coins}</span> + <span className="xp">⚡ {b.xp}</span> <span className="dim">{t('read.perChapter')}</span></span>
        </div>
      </div>
      <Alert kind="ok">{msg}</Alert>
      <Alert kind="error">{error}</Alert>
      <div className="chapter-grid" role="list">
        {p.states.map((s, i) => {
          const n = i + 1;
          const cls = s === 'read' ? 'c-read' : s === 'waiting' ? 'c-wait' : n === p.next ? (s === 'redo' ? 'c-redo' : 'c-next') : 'c-left';
          const label = s === 'read' ? t('read.st.read') : s === 'waiting' ? t('read.st.waiting') : s === 'redo' ? t('read.st.redo') : t('read.st.left');
          return <span key={n} role="listitem" className={`chapter ${cls}`} title={`${t('read.chapter', { n })} · ${label}`} aria-label={`${t('read.chapter', { n })} : ${label}`}>
            {s === 'read' ? '✓' : s === 'waiting' ? '⏳' : n}</span>;
        })}
      </div>
      <p className="small dim" style={{ margin: 0 }}>{t('read.legend')}</p>
      <BookAction b={b} p={p} big onDone={(m) => { if (m.startsWith('!')) setError(m.slice(1)); else { setError(''); setMsg(m); } void load(); }} />
      <div className="card small">
        {t('read.earnedBook')} <b><span className="coin">{p.coins} 🪙</span> · <span className="xp">{p.xp} ⚡</span></b>
        {left > 0 && <><br />{t('read.toEarn')} <b><span className="coin">{left * b.coins} 🪙</span> · <span className="xp">{left * b.xp} ⚡</span></b></>}
      </div>
    </div>
  );
}

function ParentReading() {
  const { t } = useI18n();
  const errText = useErrorText();
  const [books, setBooks] = useState<Book[] | null>(null);
  const [kids, setKids] = useState<Profile[]>([]);
  const [archived, setArchived] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    Promise.all([api.books(archived), api.children()]).then(([r, c]) => { setBooks(r.books); setKids(c.children); }).catch((e) => setError(errText(e)));
  }, [archived]); // eslint-disable-line react-hooks/exhaustive-deps
  const byId = new Map(kids.map((k) => [k.id, k]));
  return (
    <div className="stack" style={{ gap: 14 }}>
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <h1 style={{ margin: 0 }}>📖 {t('read.parentTitle')}</h1>
        <Link to="/lecture/nouveau" className="btn gold">{t('read.new')}</Link>
      </div>
      <p className="dim small" style={{ margin: 0 }}>{t('read.parentHelp')}</p>
      <Alert kind="error">{error}</Alert>
      {books && books.length === 0 && <div className="card"><p className="dim">{t('read.noneParent')}</p></div>}
      {books?.map((b) => (
        <Link key={b.id} to={`/lecture/${b.id}`} className="card book-card" style={{ opacity: b.archived ? 0.6 : 1 }}>
          <BookCover book={b} size={60} />
          <span className="stack" style={{ gap: 6, flex: 1, minWidth: 0 }}>
            <b className="book-title">{b.title}</b>
            <span className="small dim">{t('read.chaptersN', { n: b.chapters })} · <span className="coin">🪙 {b.coins}</span> · <span className="xp">⚡ {b.xp}</span> {t('read.perChapter')}</span>
            {b.progress.map((p) => byId.get(p.childId) && (
              <span key={p.childId} className="row book-kid" style={{ gap: 8 }}>
                <Avatar profile={byId.get(p.childId)!} size={26} />
                <span className="book-bar" style={{ flex: 1 }}><i style={{ width: `${pct(p, b)}%` }} /></span>
                <span className="small"><b>{p.read}/{b.chapters}</b>{p.waiting ? ` · ⏳ ${p.waiting}` : ''}{p.finishedAt ? ' 🏆' : ''}</span>
              </span>
            ))}
          </span>
        </Link>
      ))}
      <label className="check"><input type="checkbox" checked={archived} onChange={(e) => setArchived(e.target.checked)} /> <span>{t('read.showArchived')}</span></label>
    </div>
  );
}

function BookForm() {
  const { nm, t } = useI18n();
  const errText = useErrorText();
  const navigate = useNavigate();
  const param = useParams().id;
  const id = param && param !== 'nouveau' ? Number(param) : null;
  const [kids, setKids] = useState<Profile[]>([]);
  const [book, setBook] = useState<Book | null>(null);
  const [f, setF] = useState({ title: '', chapters: 10, coins: 2, xp: 10, childIds: [] as number[] });
  const [file, setFile] = useState<File | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [askArchive, setAskArchive] = useState(false);
  useEffect(() => {
    api.children().then((c) => setKids(c.children)).catch((e) => setError(errText(e)));
    if (id) api.book(id).then(({ book: b }) => { setBook(b); setF({ title: b.title, chapters: b.chapters, coins: b.coins, xp: b.xp, childIds: b.childIds }); }).catch((e) => setError(errText(e)));
  }, [id]); // eslint-disable-line react-hooks/exhaustive-deps
  const toggle = (c: number) => setF({ ...f, childIds: f.childIds.includes(c) ? f.childIds.filter((x) => x !== c) : [...f.childIds, c] });
  async function submit(e: FormEvent) {
    e.preventDefault();
    setError('');
    if (!f.title.trim()) return setError(t('read.errTitle'));
    if (!f.childIds.length) return setError(t('read.errKids'));
    setBusy(true);
    try {
      const r = id ? await api.updateBook(id, f) : await api.createBook(f);
      if (file) await api.uploadBookCover(r.book.id, file);
      navigate('/lecture');
    } catch (err) { setError(errText(err)); } finally { setBusy(false); }
  }
  const preview = file ? URL.createObjectURL(file) : book?.coverUrl ?? null;
  return (
    <div className="stack" style={{ gap: 14 }}>
      <Link to="/lecture" className="btn ghost small" style={{ alignSelf: 'flex-start' }}>← {t('read.parentTitle')}</Link>
      <h1 style={{ margin: 0 }}>{id ? t('read.edit') : t('read.new')}</h1>
      <form className="card stack" onSubmit={submit}>
        <label className="book-photo">
          <BookCover book={{ title: f.title || '…', coverUrl: preview }} size={64} />
          <span className="stack" style={{ gap: 2 }}>
            <b>📷 {t('read.photo')}</b>
            <span className="dim small">{t('read.photoHelp')}</span>
          </span>
          <input type="file" accept="image/*" capture="environment" hidden onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
        </label>
        <label className="field"><span>{t('read.bookTitle')}</span>
          <input className="input" maxLength={120} value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} dir="auto" /></label>
        <div className="grid3">
          <label className="field"><span>📑 {t('read.chapters')}</span>
            <input className="input" type="number" min={1} max={300} value={f.chapters} onChange={(e) => setF({ ...f, chapters: Math.min(300, Math.max(1, Number(e.target.value))) })} /></label>
          <label className="field"><span>🪙 {t('read.coinsPer')}</span>
            <input className="input" type="number" min={0} max={10000} value={f.coins} onChange={(e) => setF({ ...f, coins: Math.max(0, Number(e.target.value)) })} /></label>
          <label className="field"><span>⚡ {t('read.xpPer')}</span>
            <input className="input" type="number" min={0} max={10000} value={f.xp} onChange={(e) => setF({ ...f, xp: Math.max(0, Number(e.target.value)) })} /></label>
        </div>
        <div className="field"><span className="dim">{t('read.forKids')}</span>
          <div className="row">
            {kids.map((c) => (
              <button key={c.id} type="button" className={`pick-child ${f.childIds.includes(c.id) ? 'selected' : ''}`} aria-pressed={f.childIds.includes(c.id)} onClick={() => toggle(c.id)}>
                <Avatar profile={c} size={32} /> {nm(c.firstName)}
              </button>
            ))}
          </div>
          <span className="dim small">{t('read.kidsHelp')}</span>
        </div>
        <Alert kind="error">{error}</Alert>
        <button className="btn gold" disabled={busy}>{id ? t('common.save') : t('read.create')}</button>
        {book && (
          <button type="button" className="btn ghost" onClick={() => (book.archived ? void api.archiveBook(book.id, false).then(() => navigate('/lecture')) : setAskArchive(true))}>
            {book.archived ? t('read.unarchive') : t('read.archive')}
          </button>
        )}
      </form>
      {askArchive && book && <Confirm message={t('read.archiveConfirm')} onCancel={() => setAskArchive(false)}
        onConfirm={() => void api.archiveBook(book.id, true).then(() => navigate('/lecture')).catch((e) => setError(errText(e)))} />}
    </div>
  );
}

/** Petite carte « Ma lecture » sur l'accueil de l'enfant (le livre en cours). */
export function ReadingCard() {
  const { t } = useI18n();
  const [b, setB] = useState<Book | null>(null);
  useEffect(() => { api.books().then((r) => setB(r.books.find((x) => !x.progress[0]?.finishedAt) ?? null)).catch(() => undefined); }, []);
  if (!b) return null;
  const p = b.progress[0];
  return (
    <Link to={`/lecture/${b.id}`} className="card book-card book-home">
      <BookCover book={b} size={52} />
      <span className="stack" style={{ gap: 4, flex: 1, minWidth: 0 }}>
        <span className="small dim">📖 {t('read.title')}</span>
        <b className="book-title">{b.title}</b>
        <span className="book-bar"><i style={{ width: `${pct(p, b)}%` }} /></span>
        <span className="small dim">{t('read.progressLine', { a: p.read, b: b.chapters })}{p.waiting ? ` · ⏳ ${p.waiting}` : ''}</span>
      </span>
    </Link>
  );
}
