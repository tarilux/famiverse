import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { nameIn, useArabicNames } from '../names';
import { badgeIcon } from './Badges';
import { AVATARS } from '../components/ui';
import './tv.css';

/**
 * FAMIVERSE TV (décisions de Papa du 10 déc. 2026) : écran de veille des box Android TV.
 * Page /tv sans connexion : la box s'identifie avec son code (donné une fois au parent), en lecture seule.
 * Diaporama (30 s par écran par défaut), moitié FAMIVERSE moitié photos, langue réglable (alterner par défaut),
 * style violet / bleu / turquoise le jour, plus sombre le soir, mode calme la nuit, horloge toujours visible,
 * rappel du coucher 30 min avant. Jamais de classement. Cahier des charges validé le 10 déc. 2026.
 * C'est aussi l'aperçu des parents ; l'application Android TV (dossier famiverse-tv/) reprend les mêmes écrans.
 */
type L = 'fr' | 'ar';
type Text = Record<string, string>;
interface Child {
  id: number; firstName: string; age: number; avatarKey: string | null; photoUrl: string | null; photoCrop: { x: number; y: number; zoom: number } | null;
  xp: number; coins: number | null; level: { number: number; name: Text; xpThreshold: number; nextThreshold: number | null }; bedtime: string | null;
  xpToNext: number | null; encourage: boolean; levelUp: boolean; onVacation: boolean;
  badges: { code: string; name: Text; awardedAt: string }[]; successes: { title: Text; at: string }[];
}
type Lang = 'alternate' | L;
type ClockPos = 'top-right' | 'top-left' | 'bottom-right' | 'bottom-left';
interface Feed {
  device: { name: string }; family: { name: string; timezone: string }; serverTime: number; today: string;
  display: { language: Lang; slideSeconds: number; clock: ClockPos; encouragements: boolean; hideCoins: boolean };
  dark: { from: string; to: string }; quiet: { from: string; to: string }; message: { text: string; at: string | null } | null;
  children: Child[]; newBadges: { childId: number; firstName: string; code: string; name: Text; awardedAt: string }[];
  offers: { id: number; kind: string; title: Text; dateTo: string; daysLeft: number; multiplier: number | null; children: string | null;
    reward: { title: Text; price: number; offerPrice: number | null; remaining: number | null } | null }[];
  goalsReached: { id: number; title: Text; reachedAt: string; children: string[] }[];
  birthdays: { key: string; name: string; relation: string | null; date: string; inDays: number; age: number | null; isChild: boolean }[];
  countdowns: { kind: string; label: Text; startDate: string; endDate: string; inDays: number }[];
  photos: { id: number; caption: string | null; takenOn: string | null; url: string }[];
}
type Slide =
  | { kind: 'child'; child: Child } | { kind: 'family' } | { kind: 'encourage'; child: Child } | { kind: 'levelUp'; child: Child }
  | { kind: 'goals' } | { kind: 'vacation'; children: Child[] } | { kind: 'birthdayToday'; b: Feed['birthdays'][number] }
  | { kind: 'badge'; b: Feed['newBadges'][number]; child?: Child }
  | { kind: 'offers' } | { kind: 'birthdays' } | { kind: 'countdowns' } | { kind: 'message' }
  | { kind: 'photo'; photo: Feed['photos'][number] };

export const SLIDE_MS = 30_000; // par défaut ; réglable par les parents (10 à 120 s)
const REFRESH_MS = 5 * 60_000;
const BEDTIME_BEFORE_MIN = 30;
const CODE_KEY = 'famiverse.tv.code';
const FEED_KEY = 'famiverse.tv.feed'; // dernier affichage connu, gardé si le Pi ne répond plus

const T = {
  fr: {
    level: 'Niveau', coins: 'pièces', xp: 'XP', badges: 'badges', badge1: 'badge', noBadge: 'Premier badge bientôt !', next: 'encore {n} XP pour le niveau suivant', max: 'Niveau maximum !',
    bravo: 'Bravo {name} !', newBadge: 'Nouveau badge', offers: 'Offres en cours', until: 'jusqu’au {d}', forKids: 'Pour {names}',
    birthdays: 'Anniversaires', today: 'Aujourd’hui !', tomorrow: 'Demain', inDays: 'Dans {n} jours', turns: '{n} ans',
    countdown: 'Compte à rebours', daysLeft: 'Plus que {n} jours', dayLeft: 'C’est demain !', message: 'Un mot des parents',
    bed: '🌙 {name} : au lit à {t}', pairTitle: 'Relier cette télé', pairTitleTablet: 'Relier cette tablette', pairText: 'Entrez le code donné dans FAMIVERSE (Accueil → 📺 Télé).', pairBtn: 'Relier',
    pairBad: 'Code refusé. Vérifiez-le dans FAMIVERSE.', pairScan: 'Scannez ce QR code avec l’appareil photo du téléphone d’un parent, puis confirmez.', pairOr: 'Ou, dans FAMIVERSE → 📱 Tablette, tapez le code :', off: 'FAMIVERSE TV est arrêtée pour le moment. Vous pouvez désinstaller l’appli de cette télé.', pairManual: 'J’ai un ancien code de box', pairQrBack: '← Revenir au QR code', offline: 'Pas de connexion au Pi',
    effort: 'Encore un petit effort !', soon: 'Bientôt un nouveau niveau', onlyXp: 'Plus que {n} XP pour atteindre le prochain niveau !',
    levelUp: 'Nouveau niveau !', reached: '{name} passe au niveau {n}', successes: 'Dernières réussites', goals: 'Objectif atteint !', together: 'Bravo {names} !',
    hbd: 'Joyeux anniversaire {name} !', hbdAge: '{n} ans aujourd’hui 🎉', holidays: 'Bonnes vacances !', holidaysFor: 'Bonnes vacances {names} !',
    price: '{p} pièces au lieu de {old}', left: 'Plus que {n} jours', lastDay: 'Dernier jour !', stock: 'Plus que {n} disponibles', and: ' et ',
  },
  ar: {
    level: 'المستوى', coins: 'قطعة', xp: 'نقطة خبرة', badges: 'شارات', badge1: 'شارة', noBadge: 'الشارة الأولى قريباً!', next: 'بقي {n} نقطة للمستوى التالي', max: 'أعلى مستوى!',
    bravo: 'أحسنت يا {name}!', newBadge: 'شارة جديدة', offers: 'العروض الحالية', until: 'حتى {d}', forKids: 'لـ {names}',
    birthdays: 'أعياد الميلاد', today: 'اليوم!', tomorrow: 'غداً', inDays: 'بعد {n} أيام', turns: '{n} سنة',
    countdown: 'العد التنازلي', daysLeft: 'بقي {n} يوماً', dayLeft: 'غداً!', message: 'كلمة من الوالدين',
    bed: '🌙 {name}: النوم على الساعة {t}', pairTitle: 'ربط هذا التلفاز', pairTitleTablet: 'ربط هذا الجهاز اللوحي', pairText: 'أدخل الرمز المعطى في FAMIVERSE.', pairBtn: 'ربط',
    pairBad: 'الرمز غير صحيح.', pairScan: 'امسحوا رمز QR هذا بكاميرا هاتف أحد الوالدين ثم أكّدوا.', pairOr: 'أو اكتبوا في FAMIVERSE ← الجهاز اللوحي الرمز:', off: 'FAMIVERSE TV متوقف حاليًا. يمكنكم حذف التطبيق من هذا التلفاز.', pairManual: 'لدي رمز قديم', pairQrBack: '← العودة إلى رمز QR', offline: 'لا اتصال بالخادم',
    effort: 'مجهود صغير بعد!', soon: 'مستوى جديد قريباً', onlyXp: 'بقي {n} نقطة خبرة فقط للوصول إلى المستوى التالي!',
    levelUp: 'مستوى جديد!', reached: '{name} يصل إلى المستوى {n}', successes: 'آخر النجاحات', goals: 'تم بلوغ الهدف!', together: 'أحسنتم يا {names}!',
    hbd: 'عيد ميلاد سعيد يا {name}!', hbdAge: '{n} سنة اليوم 🎉', holidays: 'عطلة سعيدة!', holidaysFor: 'عطلة سعيدة يا {names}!',
    price: '{p} قطعة بدل {old}', left: 'بقي {n} أيام', lastDay: 'آخر يوم!', stock: 'بقي {n} فقط', and: ' و',
  },
} as const;
type Key = keyof typeof T.fr;
const tt = (l: L, k: Key, v: Record<string, string | number> = {}) => T[l][k].replace(/\{(\w+)\}/g, (_, x) => String(v[x] ?? ''));
const tr = (l: L, t: Text) => t[l] || t.fr || Object.values(t)[0] || '';

/** Moitié FAMIVERSE, moitié photos : une info, une photo… (s'il manque des photos, les infos continuent seules). */
/**
 * Ordre du cahier des charges : message des parents, grands événements, réussites, encouragements, informations générales.
 * En mode calme (la nuit) : seulement les fêtes du jour, la famille, les profils et les photos.
 */
export function buildSlides(feed: Feed, quiet = false): Slide[] {
  const info: Slide[] = [];
  const kids = feed.children;
  const onVacation = kids.filter((c) => c.onVacation);
  if (feed.message && !quiet) info.push({ kind: 'message' });
  for (const b of feed.birthdays.filter((x) => x.inDays === 0)) info.push({ kind: 'birthdayToday', b });
  if (onVacation.length) info.push({ kind: 'vacation', children: onVacation });
  if (!quiet) {
    if (feed.goalsReached.length) info.push({ kind: 'goals' });
    for (const c of kids.filter((k) => k.levelUp)) info.push({ kind: 'levelUp', child: c });
    for (const b of feed.newBadges.slice(0, 3)) info.push({ kind: 'badge', b, child: kids.find((c) => c.id === b.childId) });
    for (const c of kids.filter((k) => k.encourage)) info.push({ kind: 'encourage', child: c });
  }
  if (kids.length > 1) info.push({ kind: 'family' });
  for (const c of kids) info.push({ kind: 'child', child: c });
  if (!quiet) {
    if (feed.offers.length) info.push({ kind: 'offers' });
    if (feed.birthdays.some((x) => x.inDays > 0)) info.push({ kind: 'birthdays' });
    if (feed.countdowns.length) info.push({ kind: 'countdowns' });
  }
  const photos: Slide[] = feed.photos.map((photo) => ({ kind: 'photo', photo }));
  if (!photos.length) return info;
  if (!info.length) return photos;
  const out: Slide[] = [];
  const n = Math.max(info.length, photos.length);
  for (let i = 0; i < n; i++) { out.push(info[i % info.length]); out.push(photos[i % photos.length]); }
  return out;
}

/**
 * Langue de l'écran : on alterne français et arabe d'une info à l'autre (une photo garde la langue de l'info qui la précède),
 * et chaque info change de langue au tour suivant du diaporama.
 */
export function langFor(idx: number, slides: Slide[]): L {
  if (!slides.length) return 'fr';
  const mixed = slides.length > 1 && slides[1].kind === 'photo' && slides[0].kind !== 'photo';
  const step = mixed ? 2 : 1;
  const n = slides.length / step;
  const p = Math.floor(idx / step);
  return ((p % n) + Math.floor(p / n)) % 2 === 0 ? 'fr' : 'ar';
}

/** « HH:MM » dans [from, to[ (passe minuit si from > to). */
export function inRange(hhmm: string, from: string, to: string): boolean {
  return from <= to ? hhmm >= from && hhmm < to : hhmm >= from || hhmm < to;
}
const minutes = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));
/** Rappel du coucher : dans les 30 minutes avant l'heure. */
export function bedtimeSoon(now: string, bedtime: string): boolean {
  const d = (minutes(bedtime) - minutes(now) + 1440) % 1440;
  return d > 0 && d <= BEDTIME_BEFORE_MIN;
}

function localParts(ms: number, tz: string, l: L) {
  const d = new Date(ms);
  const hm = new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(d);
  const date = new Intl.DateTimeFormat(l === 'ar' ? 'ar-MA' : 'fr-FR', { timeZone: tz, weekday: 'long', day: 'numeric', month: 'long' }).format(d);
  return { hm, date };
}
const fmtDay = (iso: string, l: L) => new Intl.DateTimeFormat(l === 'ar' ? 'ar-MA' : 'fr-FR', { day: 'numeric', month: 'long', timeZone: 'UTC' }).format(new Date(`${iso}T12:00:00Z`));
const fmtTime = (hhmm: string, l: L) => (l === 'fr' ? hhmm.replace(/^0/, '').replace(':', ' h ') : hhmm);

async function getFeed(code: string | null): Promise<Feed> {
  const r = await fetch('/api/tv/feed', { headers: code ? { Authorization: `TV ${code}` } : {}, cache: 'no-store', credentials: 'same-origin' });
  if (r.status === 401) throw new Error('code');
  if (r.status === 410) throw new Error('off'); // télé arrêtée par Papa (20 déc. 2026)
  if (!r.ok) throw new Error('network');
  return r.json();
}

interface PairStart { code: string; secret: string; url: string; qr: { size: number; rows: string[] } }

/** QR code dessiné en carrés noirs (calculé par le Pi), avec une marge blanche. */
export function QrSvg({ qr, size }: { qr: PairStart['qr']; size: string }) {
  const n = qr.size, m = 4;
  let d = '';
  qr.rows.forEach((row, y) => { for (let x = 0; x < n; x++) if (row[x] === '1') d += `M${x + m} ${y + m}h1v1h-1z`; });
  return (
    <svg viewBox={`0 0 ${n + 2 * m} ${n + 2 * m}`} style={{ width: size, height: size, background: '#fff', display: 'block', margin: '0 auto' }}
      shapeRendering="crispEdges" role="img" aria-label="QR code"><path d={d} fill="#000" /></svg>
  );
}

/**
 * Écran pas encore relié (décision de Papa du 11 déc. 2026) : il affiche un QR code à scanner avec le téléphone d'un parent,
 * et le code court en secours. Il attend la confirmation, puis reçoit son code d'accès. L'ancien code à taper reste possible.
 */
export function Pair({ onCode, bad, kind: wanted }: { onCode: (c: string) => void; bad: boolean; kind?: 'tv' | 'tablet' }) {
  const [v, setV] = useState('');
  const [req, setReq] = useState<PairStart | null>(null);
  const [manual, setManual] = useState(false);
  const [off, setOff] = useState(false);
  const kind = wanted ?? (new URLSearchParams(window.location.search).get('kind') === 'tablet' ? 'tablet' : 'tv');
  useEffect(() => {
    let stop = false, timer = 0;
    const start = async () => {
      try {
        const r = await fetch('/api/tv/pair/start', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ kind }) });
        if (r.status === 410) { if (!stop) setOff(true); return; }
        if (!r.ok) throw new Error();
        const p = await r.json() as PairStart;
        if (stop) return;
        setReq(p);
        const poll = async () => {
          if (stop) return;
          try {
            const s = await (await fetch('/api/tv/pair/status', { headers: { Authorization: `Pair ${p.secret}` }, cache: 'no-store' })).json();
            if (s.status === 'approved') { onCode(s.token); return; }
            if (s.status === 'expired' || s.status === 'delivered') { void start(); return; }
          } catch { /* Pi momentanément injoignable : on réessaie */ }
          timer = window.setTimeout(poll, 2500);
        };
        timer = window.setTimeout(poll, 2500);
      } catch { if (!stop) timer = window.setTimeout(start, 10_000); }
    };
    void start();
    return () => { stop = true; window.clearTimeout(timer); };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  if (off) return <TvOff />;
  return (
    <div className="tv tv-day tv-pair">
      {manual ? (
        <form onSubmit={(e) => { e.preventDefault(); if (v.trim()) onCode(v.trim().toUpperCase()); }}>
          <h1>📺 {T.fr.pairTitle}</h1>
          <p>{T.fr.pairText}</p>
          <input autoFocus value={v} onChange={(e) => setV(e.target.value)} maxLength={20} autoCapitalize="characters" aria-label="Code" />
          <button type="submit">{T.fr.pairBtn}</button>
          {bad && <p className="tv-err">{T.fr.pairBad}</p>}
          <p><button type="button" className="tv-link" onClick={() => setManual(false)}>{T.fr.pairQrBack}</button></p>
        </form>
      ) : (
        <div className="tv-pair-card">
          <h1>{kind === 'tablet' ? `📱 ${T.fr.pairTitleTablet}` : `📺 ${T.fr.pairTitle}`}</h1>
          <p>{T.fr.pairScan}</p>
          {req ? <QrSvg qr={req.qr} size="38vh" /> : <p>…</p>}
          {req && <p className="tv-pair-code">{T.fr.pairOr} <b>{req.code}</b></p>}
          {bad && <p className="tv-err">{T.fr.pairBad}</p>}
          <p><button type="button" className="tv-link" onClick={() => setManual(true)}>{T.fr.pairManual}</button></p>
        </div>
      )}
    </div>
  );
}

function Face({ c, size }: { c: Child; size: string }) {
  const crop = c.photoCrop ?? { x: 50, y: 50, zoom: 1 };
  return (
    <div className="tv-face" style={{ width: size, height: size }}>
      {c.photoUrl
        ? <img src={c.photoUrl} alt="" style={{ objectPosition: `${crop.x}% ${crop.y}%`, transform: `scale(${crop.zoom})`, transformOrigin: `${crop.x}% ${crop.y}%` }} />
        : <span>{c.avatarKey ? AVATARS[c.avatarKey] ?? '✨' : c.firstName.slice(0, 1).toUpperCase()}</span>}
    </div>
  );
}

const levelPct = (c: Child) => {
  const { level } = c;
  if (level.nextThreshold === null) return 100;
  return Math.max(0, Math.min(100, Math.round(((c.xp - level.xpThreshold) / (level.nextThreshold - level.xpThreshold)) * 100)));
};
const names = (l: L, list: string[]) => (list.length < 2 ? list.join('') : `${list.slice(0, -1).join(', ')}${tt(l, 'and')}${list[list.length - 1]}`);

function ChildSlide({ c, l }: { c: Child; l: L }) {
  const { level } = c;
  const pct = levelPct(c);
  return (
    <div className="tv-card tv-child">
      <Face c={c} size="26vh" />
      <div className="tv-child-main">
        <h1>{nameIn(l, c.firstName)}</h1>
        <div className="tv-level">{tt(l, 'level')} {level.number} · {tr(l, level.name)}</div>
        <div className="tv-bar"><div style={{ width: `${pct}%` }} /></div>
        <div className="tv-small">{level.nextThreshold === null ? tt(l, 'max') : tt(l, 'next', { n: level.nextThreshold - c.xp })}</div>
        <div className="tv-stats">
          {c.coins !== null && <span>🪙 <b>{c.coins}</b> {tt(l, 'coins')}</span>}
          <span>⚡ <b>{c.xp}</b> {tt(l, 'xp')}</span>
          <span>🏅 <b>{c.badges.length}</b> {tt(l, c.badges.length > 1 ? 'badges' : 'badge1')}</span>
        </div>
        <div className="tv-badges">
          {c.badges.length === 0 ? <span className="tv-small">{tt(l, 'noBadge')}</span>
            : c.badges.slice(0, 8).map((b, i) => <span key={i} className="tv-badge" title={tr(l, b.name)}>{badgeIcon(b)}</span>)}
        </div>
        {c.successes.length > 0 && (
          <div className="tv-success"><span className="tv-small">✅ {tt(l, 'successes')} :</span> {c.successes.map((x) => tr(l, x.title)).join(' · ')}</div>
        )}
      </div>
    </div>
  );
}

function PhotoSlide({ p, url, l, idx }: { p: Feed['photos'][number]; url: string | undefined; l: L; idx: number }) {
  const date = p.takenOn ? `${fmtDay(p.takenOn, l)} ${p.takenOn.slice(0, 4)}` : null;
  return (
    <div className="tv-photo">
      {url && <img className="tv-photo-bg" src={url} alt="" />}
      {url && <img className={`tv-photo-img kb${idx % 4}`} src={url} alt="" />}
      {(p.caption || date) && <div className="tv-legend">{p.caption && <bdi>{p.caption}</bdi>}{p.caption && date ? ' · ' : ''}{date && <bdi>{date}</bdi>}</div>}
    </div>
  );
}

function SlideView({ s, feed, l, photoUrls, idx }: { s: Slide; feed: Feed; l: L; photoUrls: Record<number, string>; idx: number }) {
  switch (s.kind) {
    case 'child': return <ChildSlide c={s.child} l={l} />;
    case 'photo': return <PhotoSlide p={s.photo} url={photoUrls[s.photo.id]} l={l} idx={idx} />;
    case 'badge': return (
      <div className="tv-card tv-center tv-bravo">
        <div className="tv-big-icon">{badgeIcon(s.b)}</div>
        <h1>{tt(l, 'bravo', { name: nameIn(l, s.b.firstName) })}</h1>
        <p className="tv-lead">{tt(l, 'newBadge')} : <b>{tr(l, s.b.name)}</b></p>
        {s.child && <Face c={s.child} size="14vh" />}
      </div>
    );
    case 'family': return (
      <div className="tv-card tv-center">
        <h2>🏡 <bdi>{feed.family.name}</bdi></h2>
        <div className="tv-family">
          {feed.children.map((c) => (
            <div key={c.id} className="tv-member">
              <Face c={c} size="17vh" />
              <b>{nameIn(l, c.firstName)}</b>
              <span className="tv-small">{tt(l, 'level')} {c.level.number}</span>
              <div className="tv-bar tv-bar-sm"><div style={{ width: `${levelPct(c)}%` }} /></div>
            </div>
          ))}
        </div>
      </div>
    );
    case 'encourage': return (
      <div className="tv-card tv-center">
        <Face c={s.child} size="16vh" />
        <h1>{tt(l, 'effort')}</h1>
        <p className="tv-lead">{nameIn(l, s.child.firstName)} · {tt(l, 'soon')}</p>
        <div className="tv-bar tv-bar-wide"><div className="tv-glow-bar" style={{ width: `${levelPct(s.child)}%` }} /></div>
        <p className="tv-lead"><b dir="ltr">{s.child.xp} / {s.child.level.nextThreshold} XP</b></p>
        <p className="tv-small">{tt(l, 'onlyXp', { n: s.child.xpToNext ?? 0 })}</p>
      </div>
    );
    case 'levelUp': return (
      <div className="tv-card tv-center tv-bravo">
        <div className="tv-big-icon tv-glow">⭐</div>
        <h1>{tt(l, 'levelUp')}</h1>
        <p className="tv-lead">{tt(l, 'reached', { name: nameIn(l, s.child.firstName), n: s.child.level.number })} · <b>{tr(l, s.child.level.name)}</b></p>
        <Face c={s.child} size="14vh" />
      </div>
    );
    case 'goals': return (
      <div className="tv-card tv-center tv-bravo">
        <div className="tv-big-icon tv-glow">🎯</div>
        <h1>{tt(l, 'goals')}</h1>
        {feed.goalsReached.map((g) => <p key={g.id} className="tv-lead"><b>{tr(l, g.title)}</b> — {tt(l, 'together', { names: names(l, g.children.map((x) => nameIn(l, x))) })}</p>)}
      </div>
    );
    case 'birthdayToday': return (
      <div className="tv-card tv-center tv-bravo tv-party">
        <div className="tv-big-icon tv-glow">🎂</div>
        <h1>{tt(l, 'hbd', { name: nameIn(l, s.b.name) })}</h1>
        {s.b.age !== null && <p className="tv-lead">{tt(l, 'hbdAge', { n: s.b.age })}</p>}
        {(() => { const c = feed.children.find((k) => k.firstName === s.b.name && s.b.isChild); return c ? <Face c={c} size="16vh" /> : null; })()}
      </div>
    );
    case 'vacation': return (
      <div className="tv-card tv-center tv-party">
        <div className="tv-big-icon">🌴</div>
        <h1>{s.children.length === feed.children.length ? tt(l, 'holidays') : tt(l, 'holidaysFor', { names: names(l, s.children.map((c) => nameIn(l, c.firstName))) })}</h1>
        <div className="tv-family">{s.children.map((c) => <Face key={c.id} c={c} size="14vh" />)}</div>
      </div>
    );
    case 'message': return (
      <div className="tv-card tv-center">
        <div className="tv-big-icon">💌</div>
        <h2>{tt(l, 'message')}</h2>
        <p className="tv-quote">« {feed.message?.text} »</p>
      </div>
    );
    case 'offers': return (
      <div className="tv-card">
        <h2>✨ {tt(l, 'offers')}</h2>
        <ul className="tv-list">
          {feed.offers.map((o) => (
            <li key={o.id}><b>{o.multiplier ? <span className="tv-glow">×{String(o.multiplier).replace('.', l === 'fr' ? ',' : '.')} </span> : ''}{tr(l, o.title)}</b>
              {o.reward && o.reward.offerPrice !== null && <div className="tv-price">🏷️ {tr(l, o.reward.title)} : {tt(l, 'price', { p: o.reward.offerPrice, old: o.reward.price })}</div>}
              <span className="tv-small"> ⏳ {o.daysLeft === 0 ? tt(l, 'lastDay') : tt(l, 'left', { n: o.daysLeft })}
                {o.reward?.remaining != null ? ` · ${tt(l, 'stock', { n: o.reward.remaining })}` : ''}{o.children ? ` · ${tt(l, 'forKids', { names: o.children })}` : ''}</span></li>
          ))}
        </ul>
      </div>
    );
    case 'birthdays': return (
      <div className="tv-card">
        <h2>🎂 {tt(l, 'birthdays')}</h2>
        <ul className="tv-list">
          {feed.birthdays.filter((b) => b.inDays > 0).map((b) => (
            <li key={b.key}><b>{nameIn(l, b.name)}</b>{b.age !== null ? ` · ${tt(l, 'turns', { n: b.age })}` : ''}
              <span className="tv-small"> — {b.inDays === 0 ? tt(l, 'today') : b.inDays === 1 ? tt(l, 'tomorrow') : tt(l, 'inDays', { n: b.inDays })}</span></li>
          ))}
        </ul>
      </div>
    );
    case 'countdowns': return (
      <div className="tv-card tv-center">
        <h2>⏳ {tt(l, 'countdown')}</h2>
        {feed.countdowns.map((c, i) => (
          <div key={i} className={i === 0 ? 'tv-count-main' : 'tv-count'}>
            <b>{tr(l, c.label)}</b> — {c.inDays === 1 ? tt(l, 'dayLeft') : tt(l, 'daysLeft', { n: c.inDays })}
          </div>
        ))}
      </div>
    );
  }
}

export function TvApp() {
  useArabicNames();
  const [code, setCode] = useState<string | null>(() => {
    const q = new URLSearchParams(window.location.search).get('code');
    if (q) { localStorage.setItem(CODE_KEY, q.toUpperCase()); window.history.replaceState(null, '', '/tv'); return q.toUpperCase(); }
    return localStorage.getItem(CODE_KEY);
  });
  const [feed, setFeed] = useState<Feed | null>(null);
  const [badCode, setBadCode] = useState(false);
  const [offline, setOffline] = useState(false);
  const [offset, setOffset] = useState(0);
  const [now, setNow] = useState(Date.now());
  const [idx, setIdx] = useState(0);
  const [photoUrls, setPhotoUrls] = useState<Record<number, string>>({});
  const loading = useRef(new Set<number>());

  // Sans code : aperçu pour un parent connecté ; s'il n'y en a pas, écran « Relier cette télé ».
  const [preview, setPreview] = useState(code === null);
  const [off, setOff] = useState(false);
  const load = useCallback(async () => {
    if (!code && !preview) return;
    try {
      const f = await getFeed(code);
      if (code) try { localStorage.setItem(FEED_KEY, JSON.stringify(f)); } catch { /* plein : tant pis */ }
      setFeed(f); setOffset(f.serverTime - Date.now()); setOffline(false); setBadCode(false);
    } catch (e) {
      if ((e as Error).message === 'off') { localStorage.removeItem(CODE_KEY); localStorage.removeItem(FEED_KEY); setOff(true); return; }
      if ((e as Error).message !== 'code') {
        setOffline(true);
        // Le Pi ne répond plus : on garde le dernier affichage connu (même après un redémarrage de la box).
        if (code) setFeed((cur) => cur ?? (() => { try { const c = localStorage.getItem(FEED_KEY); return c ? JSON.parse(c) as Feed : null; } catch { return null; } })());
      }
      else if (!code) setPreview(false);
      else { localStorage.removeItem(CODE_KEY); localStorage.removeItem(FEED_KEY); setBadCode(true); setCode(null); setFeed(null); }
    }
  }, [code, preview]);
  useEffect(() => { void load(); const t = setInterval(load, REFRESH_MS); return () => clearInterval(t); }, [load]);
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, []);

  const hmNow = feed ? localParts(now + offset, feed.family.timezone, 'fr').hm : '00:00';
  const quiet = !!feed && inRange(hmNow, feed.quiet.from, feed.quiet.to);
  const slides = useMemo(() => (feed ? buildSlides(feed, quiet) : []), [feed, quiet]);
  // Mode calme : les écrans restent deux fois plus longtemps.
  const slideMs = (feed?.display.slideSeconds ?? SLIDE_MS / 1000) * 1000 * (quiet ? 2 : 1);
  useEffect(() => {
    if (!slides.length) return;
    const t = setInterval(() => setIdx((i) => i + 1), slideMs);
    return () => clearInterval(t);
  }, [slides.length, slideMs]);

  // Photos : chargées avec le code de la box (une image <img> ne peut pas l'envoyer), l'écran en cours et le suivant.
  useEffect(() => {
    if ((!code && !preview) || !slides.length) return;
    for (const k of [0, 1]) {
      const s = slides[(idx + k) % slides.length];
      if (s.kind !== 'photo' || photoUrls[s.photo.id] || loading.current.has(s.photo.id)) continue;
      const id = s.photo.id;
      loading.current.add(id);
      fetch(s.photo.url, { headers: code ? { Authorization: `TV ${code}` } : {}, credentials: 'same-origin' })
        .then((r) => (r.ok ? r.blob() : Promise.reject(new Error('photo'))))
        .then((b) => setPhotoUrls((m) => ({ ...m, [id]: URL.createObjectURL(b) })))
        .catch(() => undefined)
        .finally(() => loading.current.delete(id));
    }
  }, [idx, slides, code, preview, photoUrls]);
  // Photos retirées par un parent : on libère leur mémoire.
  useEffect(() => {
    if (!feed) return;
    const keep = new Set(feed.photos.map((p) => p.id));
    setPhotoUrls((m) => {
      const gone = Object.keys(m).map(Number).filter((id) => !keep.has(id));
      if (!gone.length) return m;
      const n = { ...m };
      for (const id of gone) { URL.revokeObjectURL(n[id]); delete n[id]; }
      return n;
    });
  }, [feed]);

  if (off) return <TvOff />;
  if (!code && !preview) return <Pair bad={badCode} onCode={(c) => { localStorage.setItem(CODE_KEY, c); setBadCode(false); setCode(c); }} />;
  if (!feed) return <div className="tv tv-dark tv-center-screen">{offline ? T.fr.offline : '…'}</div>;

  const l: L = feed.display.language === 'alternate' ? langFor(idx, slides) : feed.display.language;
  const t = now + offset;
  const { hm, date } = localParts(t, feed.family.timezone, l);
  const dark = quiet || inRange(hm, feed.dark.from, feed.dark.to);
  const bed = feed.children.filter((c) => c.bedtime && bedtimeSoon(hm, c.bedtime));
  const s = slides.length ? slides[idx % slides.length] : null;

  return (
    <div className={`tv ${dark ? 'tv-dark' : 'tv-day'}${quiet ? ' tv-quiet' : ''} tv-clock-${feed.display.clock}${s?.kind === 'photo' ? ' tv-on-photo' : ''}`} dir={l === 'ar' ? 'rtl' : 'ltr'} lang={l}>
      <div className="tv-clock"><div className="tv-time">{hm}</div><div className="tv-date">{date}</div></div>
      {offline && <div className="tv-offline" title={T.fr.offline}>●</div>}
      <main className="tv-stage" key={`${idx}-${l}`}>
        {s ? <SlideView s={s} feed={feed} l={l} photoUrls={photoUrls} idx={idx} /> : <div className="tv-card tv-center"><h1>{feed.family.name}</h1></div>}
      </main>
      {bed.length > 0 && (
        <div className="tv-bed">{bed.map((c) => <span key={c.id}>{tt(l, 'bed', { name: nameIn(l, c.firstName), t: fmtTime(c.bedtime!, l) })}</span>)}</div>
      )}
    </div>
  );
}

/** FAMIVERSE TV arrêtée par Papa le 20 déc. 2026 (« jusqu'à nouvel ordre ») : la télé l'indique au lieu de rester vide. */
function TvOff() {
  return (
    <div className="tv tv-dark tv-center-screen" style={{ flexDirection: 'column', gap: '3vh', textAlign: 'center', padding: '0 8vw' }}>
      <div>{T.fr.off}</div>
      <div dir="rtl" lang="ar">{T.ar.off}</div>
    </div>
  );
}
