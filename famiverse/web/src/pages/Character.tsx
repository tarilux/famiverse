import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router';
import { api, type CharacterState } from '../api';
import { engine, type Character, type Lock } from '../character/engine';
import { AR, AR_GROUPS } from '../character/names';
import { Avatar, Confirm, useErrorText } from '../components/ui';
import { useI18n } from '../i18n';
import type { MessageKey } from '../i18n/fr';
import { useSession } from '../session';
import './character.css';

const { catalog: C, palettes: P, locks } = engine;
const VIEWS = ['face', 'droite', 'dos', 'gauche'] as const;

/** Un réglage : des vignettes (crop) ou des couleurs (pal). `force` : ce qui est fixé dans les vignettes pour bien voir la pièce. */
interface Section { k: string; title: MessageKey; crop?: string; pal?: string[]; free?: boolean; force?: Character; when?: (c: Character) => boolean }
const pick = (k: string, title: MessageKey, crop: string, force?: Character): Section => ({ k, title, crop, force });
const color = (k: string, title: MessageKey, pal: string[], free = true, when?: (c: Character) => boolean): Section => ({ k, title, pal, free, when });
const worn = (k: string) => (c: Character) => c[k] !== 'non';

const TABS: { key: MessageKey; icon: string; subs: { key: MessageKey; bases?: boolean; sections: Section[] }[] }[] = [
  { key: 'chr.tab.base', icon: 'M12 3a4 4 0 110 8 4 4 0 010-8zM5 21c0-5 3-7 7-7s7 2 7 7', subs: [
    { key: 'chr.start', bases: true, sections: [] },
    { key: 'chr.shape', sections: [pick('size', 'chr.size', 'corps'), pick('build', 'chr.build', 'corps')] },
    { key: 'chr.pose', sections: [pick('pose', 'chr.pose', 'corps')] },
    { key: 'chr.style', sections: [pick('style', 'chr.style', 'carre')] },
    { key: 'chr.bg', sections: [pick('bg', 'chr.bg', 'corps')] }] },
  { key: 'chr.tab.skin', icon: 'M12 3s6 6.5 6 11a6 6 0 01-12 0c0-4.5 6-11 6-11z', subs: [
    { key: 'chr.skin', sections: [color('skin', 'chr.skin', P.skin.map((x) => x[0]), false)] },
    { key: 'chr.freckles', sections: [pick('freckles', 'chr.freckles', 'visage')] }] },
  { key: 'chr.tab.face', icon: 'M12 3a9 9 0 110 18 9 9 0 010-18zM9 10h.01M15 10h.01M8.5 14.5c2 2 5 2 7 0', subs: [
    { key: 'chr.face', sections: [pick('face', 'chr.face', 'tete')] },
    { key: 'chr.eyes', sections: [pick('eyes', 'chr.eyes', 'visage'), color('eyeColor', 'chr.eyeColor', P.eye, false), pick('eyeSize', 'chr.eyeSize', 'visage'), pick('lashes', 'chr.lashes', 'visage')] },
    { key: 'chr.brows', sections: [pick('brows', 'chr.brows', 'visage')] },
    { key: 'chr.nose', sections: [pick('nose', 'chr.nose', 'visage')] },
    { key: 'chr.mouth', sections: [pick('mouth', 'chr.mouth', 'visage'), color('lips', 'chr.lips', P.lips, false)] },
    { key: 'chr.cheeks', sections: [pick('cheeks', 'chr.cheeks', 'visage')] }] },
  { key: 'chr.tab.hair', icon: 'M5 20V11a7 7 0 0114 0v9M5 12c5 0 8-2 9-5 1 3 3 4 5 5', subs: [
    { key: 'chr.cut', sections: [pick('hair', 'chr.cut', 'tete', { hat: 'non' })] },
    { key: 'chr.color', sections: [color('hairColor', 'chr.hairNatural', P.hair, false), color('hairColor', 'chr.hairFun', P.fun), pick('hairFx', 'chr.hairFx', 'tete', { hat: 'non' }),
      color('hairColor2', 'chr.color2', [...P.fun, ...P.hair], true, worn('hairFx'))] },
    { key: 'chr.hairAcc', sections: [pick('hairAcc', 'chr.hairAcc', 'tete', { hat: 'non' }), color('hairAccColor', 'chr.color', P.cloth)] }] },
  { key: 'chr.tab.clothes', icon: 'M8 4L3 8l3 4 2-1v9h8v-9l2 1 3-4-5-4c-1 2-7 2-8 0z', subs: [
    { key: 'chr.top', sections: [pick('top', 'chr.top', 'haut'), color('topColor', 'chr.color', P.cloth), color('topColor2', 'chr.color2', P.cloth)] },
    { key: 'chr.pattern', sections: [pick('pattern', 'chr.fabric', 'haut', { motif: 'non' }), pick('motif', 'chr.motif', 'haut', { pattern: 'uni' }), color('topColor2', 'chr.patternColor', P.cloth)] },
    { key: 'chr.bottom', sections: [pick('bottom', 'chr.bottom', 'bas'), color('bottomColor', 'chr.color', P.cloth)] },
    { key: 'chr.shoes', sections: [pick('shoes', 'chr.shoes', 'pieds'), color('shoesColor', 'chr.color', P.cloth)] }] },
  { key: 'chr.tab.extras', icon: 'M4 15c0-5 3-9 8-9s8 4 8 9M2 15h20c0 2-4 3-10 3S2 17 2 15z', subs: [
    { key: 'chr.hat', sections: [pick('hat', 'chr.hat', 'tete'), color('hatColor', 'chr.color', P.cloth, true, worn('hat'))] },
    { key: 'chr.glasses', sections: [pick('glasses', 'chr.glasses', 'visage'), color('glassesColor', 'chr.color', P.cloth, true, worn('glasses'))] },
    { key: 'chr.neck', sections: [pick('neck', 'chr.neck', 'haut'), color('neckColor', 'chr.color', P.cloth, true, worn('neck'))] },
    { key: 'chr.ear', sections: [pick('ear', 'chr.ear', 'tete', { hat: 'non' })] },
    { key: 'chr.bag', sections: [pick('bag', 'chr.bag', 'corps'), color('bagColor', 'chr.color', P.cloth, true, worn('bag'))] },
    { key: 'chr.hand', sections: [pick('hand', 'chr.hand', 'corps'), color('handColor', 'chr.color', P.cloth, true, worn('hand'))] }] },
];

/** Une pièce en cache une autre : on l'explique et on propose d'aller la changer. */
function hiddenBy(k: string, c: Character): { msg: MessageKey; go: [number, number] } | null {
  const headgear = !['non', 'casque', 'chat', 'fete', 'couronne'].includes(String(c.hat));
  if (k === 'bottom' && (engine.isDress(c.top) || c.top === 'salopette')) return { msg: 'chr.hidden.bottom', go: [4, 0] };
  if (['hair', 'hairFx', 'hairAcc'].includes(k) && c.hat === 'foulard') return { msg: 'chr.hidden.hair', go: [5, 0] };
  if (k === 'hairAcc' && headgear) return { msg: 'chr.hidden.hairAcc', go: [5, 0] };
  if (k === 'ear' && c.hat === 'foulard') return { msg: 'chr.hidden.ear', go: [5, 0] };
  if ((k === 'motif' && ['caftan', 'etoilee'].includes(String(c.top))) || (k === 'pattern' && c.top === 'etoilee')) return { msg: 'chr.hidden.motif', go: [4, 0] };
  return null;
}

function sample(s: Section, id: string, c: Character): string {
  const x: Character = { ...c, pose: 'neutre', ...(s.force ?? {}), [s.k]: id };
  if (s.crop === 'corps' && s.k !== 'hand') x.hand = 'non';
  const crop = s.k === 'top' && (engine.isDress(id) || id === 'salopette' || id === 'etoilee') ? 'tenue' : s.crop;
  return engine.render(x, { crop, bg: s.k === 'bg' });
}

const Svg = ({ html, className }: { html: string; className?: string }) => <span className={className} aria-hidden="true" dangerouslySetInnerHTML={{ __html: html }} />;
const Icon = ({ d }: { d: string }) => <svg className="chr-i" viewBox="0 0 24 24" aria-hidden="true"><path d={d} /></svg>;

/**
 * Vignettes dessinées par petits paquets : l'écran reste fluide sur la tablette.
 * L'ancienne image reste affichée en attendant la nouvelle.
 */
function useThumbs(jobs: { id: string; make: () => string }[], deps: unknown[]): Record<string, string> {
  const [done, setDone] = useState<Record<string, string>>({});
  useEffect(() => {
    let alive = true, i = 0;
    const step = () => {
      if (!alive) return;
      const t0 = performance.now(), part: Record<string, string> = {};
      while (i < jobs.length && performance.now() - t0 < 12) { part[jobs[i].id] = jobs[i].make(); i++; }
      setDone((d) => ({ ...d, ...part }));
      if (i < jobs.length) setTimeout(step, 0);
    };
    step();
    return () => { alive = false; };
  }, deps); // eslint-disable-line react-hooks/exhaustive-deps
  return done;
}

/** Créateur de personnage (Papa, 25 déc. 2026) : plein écran, sur téléphone, tablette et ordinateur. */
export function CharacterPage() {
  const { t, tr, locale } = useI18n();
  const { user, setUser } = useSession();
  const errText = useErrorText();
  const navigate = useNavigate();
  const [st, setSt] = useState<CharacterState | null>(null);
  const [c, setC] = useState<Character>(engine.DEFAULT);
  const [past, setPast] = useState<Character[]>([]);
  const [next, setNext] = useState<Character[]>([]);
  const [tab, setTab] = useState(0);
  const [subs, setSubs] = useState(TABS.map(() => 0));
  const [view, setView] = useState(0);
  const [near, setNear] = useState(false);
  const [screen, setScreen] = useState<'edit' | 'done' | 'mine'>('edit');
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const [buy, setBuy] = useState<{ item: string; name: string; cost: number; apply: Character } | null>(null);
  const [leave, setLeave] = useState(false);
  const [err, setErr] = useState('');
  const saved = useRef('');
  const box = useRef<HTMLDivElement>(null);
  const drag = useRef<number | null>(null);

  const load = useCallback(async () => {
    setErr('');
    try {
      const s = await api.character();
      const start = s.character ?? engine.DEFAULT;
      setSt(s); setC(start); saved.current = JSON.stringify(start);
    } catch (e) { setErr(errText(e)); }
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { void load(); }, [load]);
  useEffect(() => { if (!msg) return; const id = setTimeout(() => setMsg(''), 3200); return () => clearTimeout(id); }, [msg]);
  useLayoutEffect(() => { box.current?.scrollTo(0, 0); }, [tab, subs, screen]);

  const owned = useMemo(() => new Set(st?.owned ?? []), [st]);
  const nameOf = (k: string, id: string) => (locale === 'ar' ? AR[k]?.[id] : undefined) ?? C[k].find((o) => o[0] === id)?.[1] ?? id;
  const change = (n: Character) => {
    if (JSON.stringify(n) === JSON.stringify(c)) return;
    setPast((p) => [...p.slice(-60), c]); setNext([]); setC(n);
  };
  const undo = () => { if (past.length) { setNext((n) => [...n, c]); setC(past[past.length - 1]); setPast(past.slice(0, -1)); } };
  const redo = () => { if (next.length) { setPast((p) => [...p, c]); setC(next[next.length - 1]); setNext(next.slice(0, -1)); } };
  const turn = (n: number) => { setNear(false); setView((v) => (v + n + 4) % 4); };
  const go = (a: number, b: number) => { setTab(a); setSubs((s) => s.map((x, i) => (i === a ? b : x))); };
  const quit = () => { if (JSON.stringify(c) !== saved.current) setLeave(true); else void navigate('/profil'); };

  const badgeName = (code: string) => t(`chr.badge.${code}` as MessageKey);
  const lockText = (l: Lock) => (l.by === 'level' ? t('chr.lock.level', { n: l.n }) : l.by === 'coins' ? t('chr.lock.coins', { n: l.n })
    : l.by === 'badge' ? t('chr.lock.badge', { badge: badgeName(l.code) }) : t(`chr.lock.${l.s}`));
  const lockChip = (l: Lock): ReactNode => (l.by === 'level' ? t('chr.chip.level', { n: l.n }) : l.by === 'coins' ? `${l.n} 🪙` : l.by === 'badge' ? '🏅' : t(`chr.chip.${l.s}`));

  function choose(s: Section, id: string) {
    const n: Character = { ...c, [s.k]: id };
    if (s.k === 'motif' && id !== 'non') n.pattern = 'uni';
    if (s.k === 'pattern' && id !== 'uni') n.motif = 'non';
    const key = `${s.k}:${id}`, l = locks[key];
    if (l && !owned.has(key)) {
      if (l.by !== 'coins') return setMsg(`${nameOf(s.k, id)} : ${lockText(l)}`);
      if ((st?.coins ?? 0) < l.n) return setMsg(t('chr.missing', { n: l.n - (st?.coins ?? 0) }));
      return setBuy({ item: key, name: nameOf(s.k, id), cost: l.n, apply: n });
    }
    if (s.k === 'bag' && id === 'dos' && VIEWS[view] === 'face') setMsg(t('chr.turnForBag'));
    change(n);
  }

  async function act(fn: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    try { await fn(); } catch (e) { setMsg(errText(e)); } finally { setBusy(false); }
  }
  const confirmBuy = () => void act(async () => {
    const b = buy!;
    setBuy(null);
    const r = await api.buyCharacterItem(b.item);
    setSt(r.state); setUser(r.user); change(b.apply); setMsg(t('chr.bought', { item: b.name }));
  });
  const validate = () => void act(async () => {
    const r = await api.saveCharacter(c);
    setSt(r.state); setUser(r.user); saved.current = JSON.stringify(c); setScreen('done');
  });

  const sub = TABS[tab].subs[subs[tab]];
  const shown = sub.sections.filter((s) => !s.when || s.when(c));
  const jobs = screen !== 'edit' || !st ? []
    : sub.bases ? engine.BASES.map((b, i) => ({ id: `base-${i}`, make: () => engine.render({ ...engine.DEFAULT, ...b.c, style: c.style }, { crop: 'carre', bg: true }) }))
      : shown.filter((s) => s.crop && !hiddenBy(s.k, c)).flatMap((s) => C[s.k].map((o) => ({ id: `${s.k}-${o[0]}`, make: () => sample(s, o[0], c) })));
  const thumbs = useThumbs(jobs, [c, tab, subs, screen, st]);
  const big = useMemo(() => engine.render(c, { view: near ? 'face' : VIEWS[view], crop: near ? 'tete' : 'corps' }), [c, view, near]);
  const ticket = useMemo(() => (screen === 'done' ? engine.render(c, { mode: 'ticket', crop: 'ticket' }) : ''), [c, screen]);
  const [g1, g2] = engine.backgrounds[String(c.bg)];

  const thumb = (s: Section, o: [string, string, number?, string?]) => {
    const key = `${s.k}:${o[0]}`, l = locks[key], closed = l && !owned.has(key);
    return (
      <button key={o[0]} type="button" className={`chr-vig ${closed ? 'closed' : ''}`} aria-pressed={c[s.k] === o[0]} onClick={() => choose(s, o[0])}>
        <Svg className="chr-draw" html={thumbs[`${s.k}-${o[0]}`] ?? ''} />
        {closed && <span className="chr-lock"><svg viewBox="0 0 12 12" aria-hidden="true"><path d="M3.5 5V3.6a2.5 2.5 0 015 0V5M2.5 5h7v5.5h-7z" fill="none" stroke="currentColor" strokeWidth="1.6" /></svg>{lockChip(l)}</span>}
        <span className="chr-name">{nameOf(s.k, o[0])}</span>
      </button>
    );
  };
  const section = (s: Section, i: number) => {
    const h = hiddenBy(s.k, c);
    if (h) return <div key={i} className="chr-note">{t(h.msg)}<button type="button" className="chr-second" onClick={() => go(...h.go)}>{t('chr.change')}</button></div>;
    return (
      <section key={i}>
        <h2>{t(s.title)}</h2>
        {s.pal ? (
          <div className="chr-pal">
            {s.pal.map((x, n) => x === 'auto'
              ? <button key={x} type="button" className="auto" aria-pressed={c[s.k] === 'auto'} onClick={() => change({ ...c, [s.k]: 'auto' })}>{t('chr.natural')}</button>
              : <button key={x} type="button" style={{ background: x }} aria-pressed={c[s.k] === x} aria-label={`${t(s.title)} ${n + 1}`} onClick={() => change({ ...c, [s.k]: x })} />)}
            {s.free && <label title={t('chr.otherColor')}><Icon d="M12 5v14M5 12h14" /><FreeColor value={String(c[s.k])} label={t('chr.otherColor')} onPick={(v) => change({ ...c, [s.k]: v })} /></label>}
          </div>
        ) : s.k === 'hair'
          ? [...new Set(C.hair.map((o) => o[3]!))].map((gr) => <div key={gr}><h3>{locale === 'ar' ? AR_GROUPS[gr] : gr}</h3><div className="chr-grid">{C.hair.filter((o) => o[3] === gr).map((o) => thumb(s, o))}</div></div>)
          : <div className="chr-grid">{C[s.k].map((o) => thumb(s, o))}</div>}
      </section>
    );
  };

  if (!user) return null;
  if (!st) return <div className="chr chr-wait" role="dialog" aria-modal="true"><p>{err || t('common.loading')}</p>
    {err && <button type="button" className="chr-main" onClick={() => void load()}>{t('chr.retry')}</button>}
    <button type="button" className="chr-second" onClick={() => void navigate('/profil')}>{t('chr.close')}</button></div>;

  if (screen !== 'edit') {
    const level = user.level ? t('chr.level', { n: user.level.number, name: tr(user.level.name) }) : '';
    return (
      <div className="chr chr-page" role="dialog" aria-modal="true" aria-label={t('chr.title')} ref={box}>
        <div className="chr-in">
          <h1>{screen === 'done' ? t('chr.ready') : t('chr.mine')}</h1>
          {screen === 'done' && (
            <>
              <p className="chr-dim">{t('chr.readyHelp')}</p>
              <div className="chr-cards">
                <div className="chr-card chr-row"><Avatar profile={user} size={112} /><div><b className="chr-big">{user.firstName}</b><br /><span className="chr-dim">{level}</span></div></div>
                {user.role === 'child' && <div className="chr-card"><h2>{t('chr.onTicket')}</h2><Svg className="chr-ticket" html={ticket} /></div>}
              </div>
            </>
          )}
          <div className="chr-card">
            <h2>{t('chr.savedList')}</h2>
            {!st.saved.length && <p className="chr-dim">{t('chr.savedNone')}</p>}
            <div className="chr-gal">
              {st.saved.map((x, i) => (
                <div key={JSON.stringify(x)}>
                  <button type="button" className="chr-head" aria-label={t('chr.reuse', { n: i + 1 })} onClick={() => { change(x); setScreen('edit'); }}><Svg html={engine.render(x, { crop: 'tete', bg: true })} /></button>
                  <button type="button" className="chr-del" disabled={busy} onClick={() => void act(async () => setSt(await api.deleteSavedCharacter(i)))}>{t('chr.remove')}</button>
                </div>
              ))}
            </div>
          </div>
          <div className="chr-buttons">
            <button type="button" className="chr-second" onClick={() => setScreen('edit')}>{t('chr.continue')}</button>
            <button type="button" className="chr-main" onClick={() => { if (screen === 'done') void navigate('/'); else setScreen('edit'); }}>{screen === 'done' ? t('chr.finish') : t('chr.back')}</button>
          </div>
        </div>
        {msg && <div className="chr-msg" role="status">{msg}</div>}
      </div>
    );
  }

  return (
    <div className="chr chr-edit" role="dialog" aria-modal="true" aria-label={t('chr.title')}>
      <header>
        <button type="button" className="chr-round" aria-label={t('chr.close')} onClick={quit}><Icon d="M6 6l12 12M18 6L6 18" /></button>
        <h1>{t('chr.title')}</h1>
        {st.coins !== null && <span className="chr-coins">{st.coins} 🪙</span>}
        <button type="button" className="chr-round" aria-label={t('chr.undo')} disabled={!past.length} onClick={undo}><Icon d="M9 14L4 9l5-5M4 9h10a6 6 0 010 12h-3" /></button>
        <button type="button" className="chr-round" aria-label={t('chr.redo')} disabled={!next.length} onClick={redo}><Icon d="M15 14l5-5-5-5M20 9H10a6 6 0 000 12h3" /></button>
        <button type="button" className="chr-round" aria-label={t('chr.reset')} onClick={() => { change(engine.DEFAULT); setMsg(t('chr.resetDone')); }}><Icon d="M4 12a8 8 0 108-8 8 8 0 00-6 3L4 9M4 4v5h5" /></button>
      </header>
      <div className="chr-stage" style={{ background: `radial-gradient(circle at 50% 38%, ${g1}, ${g2} 85%)` }}
        onPointerDown={(e) => { drag.current = (e.target as Element).closest('button') ? null : e.clientX; }}
        onPointerUp={(e) => { const x = drag.current; drag.current = null; if (x !== null && Math.abs(e.clientX - x) > 40) turn(e.clientX > x ? -1 : 1); }}
        onPointerCancel={() => { drag.current = null; }}>
        <Svg className="chr-person" html={big} />
        <button type="button" className="chr-random" onClick={() => change({ ...engine.random(owned), style: c.style })}>
          <Icon d="M7 4h10a3 3 0 013 3v10a3 3 0 01-3 3H7a3 3 0 01-3-3V7a3 3 0 013-3zM8.5 8.5h.01M15.5 8.5h.01M12 12h.01M8.5 15.5h.01M15.5 15.5h.01" />{t('chr.random')}</button>
        <button type="button" className="chr-turn zoom" aria-label={near ? t('chr.wide') : t('chr.near')} onClick={() => setNear(!near)}><Icon d="M11 4a7 7 0 110 14 7 7 0 010-14zM20 20l-4-4M8 11h6M11 8v6" /></button>
        <button type="button" className="chr-turn left" aria-label={t('chr.turnLeft')} onClick={() => turn(-1)}><Icon d="M15 5l-7 7 7 7" /></button>
        <button type="button" className="chr-turn right" aria-label={t('chr.turnRight')} onClick={() => turn(1)}><Icon d="M9 5l7 7-7 7" /></button>
      </div>
      <div className="chr-panel">
        <div className="chr-tabs" role="tablist">
          {TABS.map((x, i) => <button key={x.key} type="button" role="tab" aria-selected={i === tab} onClick={(e) => { setTab(i); e.currentTarget.scrollIntoView({ block: 'nearest', inline: 'nearest' }); }}><Icon d={x.icon} />{t(x.key)}</button>)}
        </div>
        <div className="chr-subs">
          {TABS[tab].subs.map((x, i) => <button key={x.key} type="button" aria-pressed={i === subs[tab]} onClick={() => go(tab, i)}>{t(x.key)}</button>)}
        </div>
        <div className="chr-list" ref={box}>
          {sub.bases && (
            <section>
              <h2>{t('chr.startHelp')}</h2>
              <div className="chr-grid">
                {engine.BASES.map((b, i) => (
                  <button key={i} type="button" className="chr-vig" onClick={() => change({ ...engine.DEFAULT, ...b.c, style: c.style })}>
                    <Svg className="chr-draw" html={thumbs[`base-${i}`] ?? ''} /><span className="chr-name">{t('chr.model', { n: i + 1 })}</span></button>
                ))}
              </div>
            </section>
          )}
          {shown.map(section)}
        </div>
      </div>
      <footer>
        <button type="button" className="chr-second" onClick={() => setScreen('mine')}>{t('chr.mine')}</button>
        <button type="button" className="chr-main" disabled={busy} onClick={validate}>{t('chr.validate')}</button>
      </footer>
      {msg && <div className="chr-msg" role="status">{msg}</div>}
      {buy && <Confirm message={t('chr.buyAsk', { item: buy.name, n: buy.cost, left: (st.coins ?? 0) - buy.cost })} onConfirm={confirmBuy} onCancel={() => setBuy(null)} />}
      {leave && <Confirm message={t('chr.leaveAsk')} onConfirm={() => void navigate('/profil')} onCancel={() => setLeave(false)} />}
    </div>
  );
}

/** Couleur libre : appliquée une seule fois, à la fin du choix (pas à chaque mouvement du doigt). */
function FreeColor({ value, label, onPick }: { value: string; label: string; onPick: (v: string) => void }) {
  const ref = useRef<HTMLInputElement>(null), fn = useRef(onPick);
  fn.current = onPick;
  useEffect(() => {
    const el = ref.current!, on = () => fn.current(el.value);
    el.addEventListener('change', on);
    return () => el.removeEventListener('change', on);
  }, []);
  useEffect(() => { if (/^#[0-9a-f]{6}$/i.test(value)) ref.current!.value = value; }, [value]);
  return <input ref={ref} type="color" aria-label={label} defaultValue="#7c4dff" />;
}
