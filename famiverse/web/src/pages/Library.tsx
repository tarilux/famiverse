import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router';
import { api, type ActivityLevel, type ActivityOptions, type ActivityTheme, type ActivityType, type DotShape, type Locale, type Profile } from '../api';
import { Alert, useErrorText } from '../components/ui';
import { useI18n } from '../i18n';
import type { MessageKey } from '../i18n/fr';
import { useSession } from '../session';

/** Bibliothèques enrichies (V1.1) : exercices et jeux fabriqués par FAMIVERSE, aperçu identique au ticket, impression. */
const TYPES: { type: ActivityType; icon: string; group: 'ex' | 'game' }[] = [
  { type: 'calc', icon: '🔢', group: 'ex' }, { type: 'writing', icon: '✍️', group: 'ex' }, { type: 'words', icon: '📖', group: 'ex' },
  { type: 'maze', icon: '🌀', group: 'game' }, { type: 'wordsearch', icon: '🔎', group: 'game' }, { type: 'sudoku', icon: '🧩', group: 'game' },
  { type: 'dots', icon: '✏️', group: 'game' },
];
const DEFAULTS: { [K in ActivityType]: Extract<ActivityOptions, { type: K }> } = {
  calc: { type: 'calc', ops: ['+', '-'], level: 1, count: 12, solutions: false },
  writing: { type: 'writing', mode: 'letters', group: 1, text: '' },
  words: { type: 'words', mode: 'missing', theme: 'animals', count: 8, solutions: false },
  maze: { type: 'maze', level: 1 },
  wordsearch: { type: 'wordsearch', level: 1, theme: 'animals' },
  sudoku: { type: 'sudoku', size: 4, level: 1, solutions: false },
  dots: { type: 'dots', shape: 'random' },
};
const THEMES: ActivityTheme[] = ['animals', 'fruits', 'home', 'school'];
const SHAPES: DotShape[] = ['star', 'heart', 'house', 'fish', 'boat', 'rocket', 'tree', 'cat'];
const GROUPS: Record<Locale, string[]> = { fr: ['A – G', 'H – N', 'O – T', 'U – Z'], ar: ['ا – خ', 'د – ص', 'ض – ق', 'ك – ي'] };
const newSeed = () => Math.floor(Math.random() * 2_000_000_000);

export function LibraryPage() {
  const { nm, t, locale } = useI18n();
  const { user } = useSession();
  const errText = useErrorText();
  const isParent = user?.role === 'parent';
  const [type, setType] = useState<ActivityType | null>(null);
  const [options, setOptions] = useState<ActivityOptions>(DEFAULTS.calc);
  const [sheetLang, setSheetLang] = useState<Locale>(locale);
  const [kids, setKids] = useState<Profile[]>([]);
  const [childId, setChildId] = useState<number | ''>('');
  const [seed, setSeed] = useState(newSeed);
  const [preview, setPreview] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [msg, setMsg] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const last = useRef(0);
  const shown = useRef<string | null>(null);
  useEffect(() => { shown.current = preview; }, [preview]);
  useEffect(() => () => { if (shown.current) URL.revokeObjectURL(shown.current); }, []);

  useEffect(() => { if (isParent) api.children().then((c) => setKids(c.children.filter((k) => k.status !== 'archived'))).catch(() => undefined); }, [isParent]); // eslint-disable-line react-hooks/exhaustive-deps
  // Aperçu refait (avec un léger délai) à chaque changement de réglage.
  useEffect(() => {
    if (!type) return;
    const n = ++last.current;
    setLoading(true);
    const timer = setTimeout(() => {
      api.activityPreview({ options, locale: sheetLang, seed, childId: childId || null })
        .then((url) => { if (n === last.current) setPreview((old) => { if (old) URL.revokeObjectURL(old); return url; }); else URL.revokeObjectURL(url); })
        .catch((e) => { if (n === last.current) setMsg({ kind: 'error', text: errText(e) }); })
        .finally(() => { if (n === last.current) setLoading(false); });
    }, 350);
    return () => clearTimeout(timer);
  }, [type, options, sheetLang, seed, childId]); // eslint-disable-line react-hooks/exhaustive-deps

  const choose = (ty: ActivityType) => { setType(ty); setOptions(DEFAULTS[ty]); setSeed(newSeed()); setMsg(null); };
  const set = (patch: Partial<ActivityOptions>) => setOptions((o) => ({ ...o, ...patch }) as ActivityOptions);
  const label = (k: string) => t(k as MessageKey);

  async function doPrint() {
    setMsg(null);
    try { await api.printActivity({ options, locale: sheetLang, seed, childId: childId || null }); setMsg({ kind: 'ok', text: t('lib.printed') }); }
    catch (e) { setMsg({ kind: 'error', text: errText(e) }); }
  }

  if (!type) {
    return (
      <div className="stack" style={{ gap: 16 }}>
        <div className="row"><Link className="btn ghost small" to="/">{t('common.back')}</Link><h1 style={{ margin: 0 }}>📚 {t('lib.title')}</h1></div>
        <p className="dim" style={{ margin: 0 }}>{t('lib.intro')}</p>
        {(['ex', 'game'] as const).map((g) => (
          <section key={g} className="stack" style={{ gap: 8 }}>
            <h2 style={{ margin: 0 }}>{t(g === 'ex' ? 'lib.exercises' : 'lib.games')}</h2>
            <div className="lib-grid">
              {TYPES.filter((x) => x.group === g).map((x) => (
                <button key={x.type} className="card clickable lib-card" onClick={() => choose(x.type)}>
                  <span style={{ fontSize: '2rem' }}>{x.icon}</span>
                  <b>{label(`lib.type.${x.type}`)}</b>
                  <span className="small dim">{label(`lib.desc.${x.type}`)}</span>
                </button>
              ))}
            </div>
          </section>
        ))}
      </div>
    );
  }

  const icon = TYPES.find((x) => x.type === type)!.icon;
  const levelSelect = (o: { level: ActivityLevel }) => (
    <label className="field"><span>{t('lib.level')}</span>
      <select className="input" value={o.level} onChange={(e) => set({ level: Number(e.target.value) as ActivityLevel })}>
        {[1, 2, 3].map((l) => <option key={l} value={l}>{label(`lib.level.${l}`)}{type === 'calc' ? ` — ${label(`lib.calcLevel.${l}`)}` : ''}</option>)}
      </select></label>
  );
  const themeSelect = (o: { theme: ActivityTheme }) => (
    <label className="field"><span>{t('lib.theme')}</span>
      <select className="input" value={o.theme} onChange={(e) => set({ theme: e.target.value as ActivityTheme })}>
        {THEMES.map((th) => <option key={th} value={th}>{label(`lib.theme.${th}`)}</option>)}
      </select></label>
  );
  const countSelect = (o: { count: number }, values: number[]) => (
    <label className="field"><span>{t('lib.count')}</span>
      <select className="input" value={o.count} onChange={(e) => set({ count: Number(e.target.value) })}>
        {values.map((v) => <option key={v} value={v}>{v}</option>)}
      </select></label>
  );
  const solutionsBox = (o: { solutions: boolean }) => (
    <label className="check"><input type="checkbox" checked={o.solutions} onChange={(e) => set({ solutions: e.target.checked })} /> {t('lib.solutions')}</label>
  );

  return (
    <div className="stack" style={{ gap: 16 }}>
      <div className="row"><button className="btn ghost small" onClick={() => { setType(null); setPreview(null); }}>{t('common.back')}</button>
        <h1 style={{ margin: 0 }}>{icon} {label(`lib.type.${type}`)}</h1></div>
      <Alert kind={msg?.kind ?? 'ok'}>{msg?.text}</Alert>
      <section className="card stack">
        <div className="grid2">
          <label className="field"><span>{t('lib.sheetLang')}</span>
            <select className="input" value={sheetLang} onChange={(e) => setSheetLang(e.target.value as Locale)}>
              <option value="fr">Français</option><option value="ar">العربية</option>
            </select></label>
          {isParent && (
            <label className="field"><span>{t('lib.forChild')}</span>
              <select className="input" value={childId} onChange={(e) => setChildId(e.target.value ? Number(e.target.value) : '')}>
                <option value="">{t('lib.noChild')}</option>
                {kids.map((c) => <option key={c.id} value={c.id}>{nm(c.firstName)}</option>)}
              </select></label>
          )}
          {options.type === 'calc' && (<>
            <div className="field"><span>{t('lib.ops')}</span>
              <div className="row" style={{ gap: 12 }}>
                {(['+', '-', 'x', '/'] as const).map((op) => (
                  <label key={op} className="check"><input type="checkbox" checked={options.ops.includes(op)}
                    disabled={options.ops.length === 1 && options.ops.includes(op)}
                    onChange={(e) => set({ ops: e.target.checked ? [...options.ops, op] : options.ops.filter((x) => x !== op) })} /> {{ '+': '+', '-': '−', x: '×', '/': '÷' }[op]}</label>
                ))}
              </div></div>
            {levelSelect(options)}
            {countSelect(options, [6, 10, 12, 16, 20])}
          </>)}
          {options.type === 'writing' && (<>
            <label className="field"><span>{t('lib.writeWhat')}</span>
              <select className="input" value={options.mode} onChange={(e) => set({ mode: e.target.value as 'letters' })}>
                <option value="letters">{t(sheetLang === 'ar' ? 'lib.write.arLetters' : 'lib.write.upper')}</option>
                {sheetLang === 'fr' && <option value="lowercase">{t('lib.write.lower')}</option>}
                <option value="digits">{t('lib.write.digits')}</option>
                <option value="custom">{t('lib.write.custom')}</option>
              </select></label>
            {(options.mode === 'letters' || options.mode === 'lowercase') && (
              <label className="field"><span>{t('lib.letters')}</span>
                <select className="input" value={options.group} onChange={(e) => set({ group: Number(e.target.value) as 1 })}>
                  {GROUPS[sheetLang].map((g, i) => <option key={i} value={i + 1}>{g}</option>)}
                </select></label>
            )}
            {options.mode === 'custom' && (
              <label className="field"><span>{t('lib.word')}</span>
                <input className="input" dir="auto" maxLength={30} value={options.text ?? ''} placeholder={sheetLang === 'ar' ? 'أسرة' : 'Famille'}
                  onChange={(e) => set({ text: e.target.value })} /></label>
            )}
          </>)}
          {options.type === 'words' && (<>
            <label className="field"><span>{t('lib.wordsMode')}</span>
              <select className="input" value={options.mode} onChange={(e) => set({ mode: e.target.value as 'missing' })}>
                <option value="missing">{t('lib.words.missing')}</option><option value="shuffle">{t('lib.words.shuffle')}</option>
              </select></label>
            {themeSelect(options)}
            {countSelect(options, [5, 8, 10])}
          </>)}
          {options.type === 'maze' && levelSelect(options)}
          {options.type === 'wordsearch' && (<>{levelSelect(options)}{themeSelect(options)}</>)}
          {options.type === 'sudoku' && (<>
            <label className="field"><span>{t('lib.size')}</span>
              <select className="input" value={options.size} onChange={(e) => set({ size: Number(e.target.value) as 4 })}>
                {[4, 6, 9].map((n) => <option key={n} value={n}>{n} × {n}</option>)}
              </select></label>
            {levelSelect(options)}
          </>)}
          {options.type === 'dots' && (
            <label className="field"><span>{t('lib.shape')}</span>
              <select className="input" value={options.shape} onChange={(e) => set({ shape: e.target.value as DotShape })}>
                <option value="random">{t('lib.shape.random')}</option>
                {SHAPES.map((s) => <option key={s} value={s}>{label(`lib.shape.${s}`)}</option>)}
              </select></label>
          )}
        </div>
        {'solutions' in options && solutionsBox(options)}
        <div className="row" style={{ gap: 8 }}>
          {type !== 'writing' && <button className="btn" onClick={() => setSeed(newSeed())}>🎲 {t('lib.another')}</button>}
          <button className="btn gold" onClick={() => void doPrint()}>🖨️ {t('lib.print')}</button>
        </div>
      </section>
      <section className="card stack">
        <span className="small dim">{loading ? t('lib.loading') : t('lib.previewHelp')}</span>
        {preview && <div className="ticket-preview"><img src={preview} alt={t('lib.preview')} style={{ opacity: loading ? 0.5 : 1 }} /></div>}
      </section>
    </div>
  );
}
