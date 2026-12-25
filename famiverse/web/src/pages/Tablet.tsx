import { MEALS } from '../features';
import { useCallback, useEffect, useRef, useState, type MouseEvent, type ReactNode } from 'react';
import { nameIn, useArabicNames } from '../names';
import { AVATARS } from '../components/ui';
import { IDLE, native, TABLET_FLAG, type ScreenMode } from '../tablet';
import { Pair } from './Tv';
import './tv.css';
import './tablet.css';

/**
 * Écran de la tablette (décisions de Papa des 9, 11 et 15 déc. 2026), page /tablette, sans connexion :
 * tableau du jour → photos après 2 min sans personne → veille après 5 min (horloge très sombre).
 * Quelqu'un approche (caméra, dans l'appli Android) ou touche l'écran : retour au tableau.
 * Seul le bouton rond « Connexion » ouvre la page de connexion (décision de Papa, 20 déc. 2026).
 * Ensuite, TabletGuard (tablet.tsx) déconnecte après 5 min sans toucher et revient ici.
 */
type L = 'fr' | 'ar';
type Text = Record<string, string>;
type Moment = 'morning' | 'after_school' | 'evening' | 'bedtime';
interface Mission { title: Text; picto: string | null; kind: 'mission' | 'habit'; state: 'todo' | 'waiting' | 'done'; optional: boolean; time: string | null; moment?: Moment | null }
interface Kid {
  id: number; firstName: string; avatarKey: string | null; photoUrl: string | null;
  photoCrop: { x: number; y: number; zoom: number } | null; onVacation: boolean;
}
interface Board {
  family: { name: string; timezone: string }; serverTime: number; today: string; message: { text: string } | null; slideSeconds: number;
  children: Kid[]; missions: { childId: number; missions: Mission[] }[];
  meals: { lunch: string | null; dinner: string | null };
  events: { id: number; title: string; category: string; place: string | null; time: string | null; endTime: string | null; persons: string[] }[];
  countdowns: { key: string; kind: string; title: Text; inDays: number }[];
  birthdaysToday: { name: string; age: number | null }[];
  photos: { id: number; caption: string | null; url: string }[];
  weather: { temp: number; code: number; isDay: boolean; min: number; max: number; rain: number | null; city: Text } | null;
  appUpdate: { versionName: string } | null;
  wakeCm?: number;
}

const CODE_KEY = 'famiverse.tablet.code';
const BOARD_KEY = 'famiverse.tablet.board'; // dernier tableau connu, si le Pi ne répond plus
const LANG_KEY = 'famiverse.tablet.lang';
const REFRESH_MS = 60_000;

const T = {
  fr: {
    missions: 'Missions du jour', none: 'Rien de prévu aujourd’hui', allDone: 'Tout est fait, bravo !', waiting: 'à valider', bonus: 'bonus', vacation: 'En vacances 🌴',
    meals: 'Repas', lunch: 'Midi', dinner: 'Soir', noMeal: 'Pas encore choisi', events: 'Rendez-vous', noEvent: 'Aucun rendez-vous', allDay: 'Journée',
    countdowns: 'Compte à rebours', inDays: 'dans {n} jours', tomorrow: 'demain', birthdayOf: 'Anniversaire de {name}', hbd: '🎂 Joyeux anniversaire {name} !',
    rain: 'pluie {n} %', login: 'Connexion', loginAs: 'Se connecter : {name}', pageKids: 'Enfants', pageInfo: 'Infos du jour', other: 'العربية', offline: 'Pas de connexion au Pi',
    noLogin: 'Le Raspberry Pi ne répond pas : connexion impossible pour l’instant.',
    camera: 'La caméra surveille seulement si quelqu’un approche. Aucune image n’est gardée.', update: 'Mise à jour {v}',
    m_morning: 'Matin', m_after_school: 'Après l’école', m_evening: 'Soir', m_bedtime: 'Coucher', next: 'Ensuite', momentDone: 'Fini pour ce moment 👍',
    notDoneAt: 'Pas encore fait · {m}', doneChip: 'Fait', waitChip: 'En attente', todoChip: 'À faire', doneN: '{n} faite(s)',
  },
  ar: {
    missions: 'مهام اليوم', none: 'لا شيء مبرمج اليوم', allDone: 'تم كل شيء، أحسنت!', waiting: 'في انتظار التأكيد', bonus: 'إضافية', vacation: 'في عطلة 🌴',
    meals: 'الوجبات', lunch: 'الغداء', dinner: 'العشاء', noMeal: 'لم تُختر بعد', events: 'المواعيد', noEvent: 'لا مواعيد', allDay: 'طوال اليوم',
    countdowns: 'العد التنازلي', inDays: 'بعد {n} يوماً', tomorrow: 'غداً', birthdayOf: 'عيد ميلاد {name}', hbd: '🎂 عيد ميلاد سعيد يا {name}!',
    rain: 'مطر {n}%', login: 'الدخول', loginAs: 'دخول {name}', pageKids: 'الأطفال', pageInfo: 'معلومات اليوم', other: 'Français', offline: 'لا اتصال بالخادم',
    noLogin: 'الخادم لا يستجيب: تعذر تسجيل الدخول الآن.',
    camera: 'الكاميرا ترصد فقط اقتراب شخص. لا تُحفظ أي صورة.', update: 'التحديث {v}',
    m_morning: 'الصباح', m_after_school: 'بعد المدرسة', m_evening: 'المساء', m_bedtime: 'قبل النوم', next: 'بعد ذلك', momentDone: 'انتهى هذا الوقت 👍',
    notDoneAt: 'لم يُنجز بعد · {m}', doneChip: 'تم', waitChip: 'في الانتظار', todoChip: 'للإنجاز', doneN: 'تم {n}',
  },
} as const;
const tt = (l: L, k: keyof typeof T.fr, v: Record<string, string | number> = {}) => T[l][k].replace(/\{(\w+)\}/g, (_, x) => String(v[x] ?? ''));
const tr = (l: L, t: Text) => t[l] || t.fr || Object.values(t)[0] || '';
const CATEGORY: Record<string, string> = { health: '🩺', school: '🏫', sport: '⚽', outing: '🎡', other: '📌' };

/** Codes météo internationaux (WMO) → image et mot simple. */
function weatherLook(code: number, isDay: boolean): { icon: string; label: Text } {
  if (code === 0) return { icon: isDay ? '☀️' : '🌙', label: { fr: 'Beau temps', ar: 'صحو' } };
  if (code <= 2) return { icon: isDay ? '🌤️' : '☁️', label: { fr: 'Quelques nuages', ar: 'غيوم متفرقة' } };
  if (code === 3) return { icon: '☁️', label: { fr: 'Nuageux', ar: 'غائم' } };
  if (code <= 48) return { icon: '🌫️', label: { fr: 'Brouillard', ar: 'ضباب' } };
  if (code <= 57) return { icon: '🌦️', label: { fr: 'Bruine', ar: 'رذاذ' } };
  if (code <= 67 || (code >= 80 && code <= 82)) return { icon: '🌧️', label: { fr: 'Pluie', ar: 'مطر' } };
  if (code <= 77 || code === 85 || code === 86) return { icon: '❄️', label: { fr: 'Neige', ar: 'ثلج' } };
  return { icon: '⛈️', label: { fr: 'Orage', ar: 'عاصفة رعدية' } };
}

/** Écran à montrer selon le temps écoulé depuis la dernière présence. Sans photo, le tableau reste jusqu'à la veille. */
function modeFor(idleMs: number, hasPhotos: boolean): ScreenMode {
  if (idleMs >= IDLE.sleepMs) return 'sleep';
  return idleMs >= IDLE.photosMs && hasPhotos ? 'photos' : 'board';
}

function parts(ms: number, tz: string, l: L) {
  const d = new Date(ms);
  return {
    hm: new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(d),
    date: new Intl.DateTimeFormat(l === 'ar' ? 'ar-MA' : 'fr-FR', { timeZone: tz, weekday: 'long', day: 'numeric', month: 'long' }).format(d),
    iso: new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d),
  };
}

const postLogout = (timeoutMs: number) => fetch('/api/auth/logout', {
  method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}', signal: AbortSignal.timeout(timeoutMs),
});

function Face({ c }: { c: Kid }) {
  const crop = c.photoCrop ?? { x: 50, y: 50, zoom: 1 };
  return (
    <div className="tv-face tb-face">
      {c.photoUrl
        ? <img src={c.photoUrl} alt="" style={{ objectPosition: `${crop.x}% ${crop.y}%`, transform: `scale(${crop.zoom})`, transformOrigin: `${crop.x}% ${crop.y}%` }} />
        : <span>{c.avatarKey ? AVATARS[c.avatarKey] ?? '✨' : c.firstName.slice(0, 1).toUpperCase()}</span>}
    </div>
  );
}

const MOMENTS: Moment[] = ['morning', 'after_school', 'evening', 'bedtime'];
const ORDER: Record<Mission['state'], number> = { todo: 0, waiting: 1, done: 2 };
const MOMENT_ICON: Record<Moment, string> = { morning: '🌅', after_school: '🎒', evening: '🌆', bedtime: '🌙' };
/** Même règle que l'accueil du téléphone : Matin avant 12 h, Après l'école de 12 h à 18 h, Soir de 18 h à 21 h, Coucher ensuite. */
function momentAt(hm: string): Moment {
  const h = Number(hm.slice(0, 2)) + Number(hm.slice(3, 5)) / 60;
  return h < 12 ? 'morning' : h < 18 ? 'after_school' : h < 21 ? 'evening' : 'bedtime';
}

/**
 * Moment en cours (décisions de Papa, 17 déc. 2026) : en grand, les tâches du moment en cours, celles d'un moment passé
 * pas encore faites et celles « Dans la journée » ; les moments à venir tiennent sur une ligne « Ensuite ».
 */
export function splitByMoment(list: Mission[], now: Moment) {
  const cur = MOMENTS.indexOf(now);
  const pos = (m: Mission) => (m.moment ? MOMENTS.indexOf(m.moment) : -1);
  const shown = list.filter((m) => pos(m) === -1 || pos(m) === cur || (pos(m) < cur && m.state !== 'done'));
  const later = MOMENTS.slice(cur + 1).map((k) => ({ k, n: list.filter((m) => m.moment === k && m.state !== 'done').length })).filter((x) => x.n > 0);
  return { shown, later };
}

function ChildColumn({ c, list: all, l, now, idx, onLogin }: { c: Kid; list: Mission[]; l: L; now: Moment; idx: number; onLogin: (id: number) => void }) {
  const done = all.filter((m) => m.state === 'done').length;
  const { shown: list, later } = splitByMoment(all, now);
  const cur = MOMENTS.indexOf(now);
  const many = list.length > 6;
  const doneShown = list.filter((m) => m.state === 'done').length;
  return (
    <section className={`tb-card tb-child tb-c${idx % 4} ${c.firstName.length > 12 ? 'tb-xlong' : c.firstName.length > 7 ? 'tb-long' : ''} ${many ? 'tb-many' : ''}`}>
      {/* Le compteur est sur la ligne de la barre : le prénom garde toute la largeur et n'est plus coupé (20 déc. 2026). */}
      {/* Toucher sa photo : connexion directe à son profil, il ne reste que le code (décision de Papa, 20 déc. 2026). */}
      <header><button type="button" className="tb-face-btn" aria-label={tt(l, 'loginAs', { name: nameIn(l, c.firstName) })}
        onClick={(e) => { e.stopPropagation(); onLogin(c.id); }}><Face c={c} /></button><h2>{nameIn(l, c.firstName)}</h2></header>
      {all.length > 0 && <div className="tb-prog"><span className="tb-bar" aria-hidden="true"><i style={{ width: `${Math.max(3, Math.round((done / all.length) * 100))}%` }} /></span>
        <span className="tb-count" dir="ltr">{done} / {all.length}</span></div>}
      {all.length > 0 && <p className="tb-moment">{MOMENT_ICON[now]} {tt(l, `m_${now}` as keyof typeof T.fr)}</p>}
      {all.length === 0 ? <p className="tb-dim">{tt(l, c.onVacation ? 'vacation' : 'none')}</p> : list.length === 0 ? <p className="tb-dim">{tt(l, 'momentDone')}</p> : (
        <ul>
          {/* Longue liste : ce qui reste à faire en haut, ce qui est fait en bas. */}
          {/* Liste longue : à faire, puis en attente ; ce qui est fait tient sur une ligne « ✓ 3 faites ». */}
          {[...list].filter((m) => !many || m.state !== 'done').sort((a, b) => ORDER[a.state] - ORDER[b.state]).map((m, i) => (
            <li key={i} className={`tb-${m.state} tb-k${i % 4}`}>
              <span className="tb-pic" aria-hidden="true">{m.picto ?? '⭐'}</span>
              <span className="tb-title"><bdi>{tr(l, m.title)}</bdi>
                {m.moment && MOMENTS.indexOf(m.moment) < cur && m.state !== 'done'
                  ? <small className="tb-before">{MOMENT_ICON[m.moment]} {tt(l, 'notDoneAt', { m: tt(l, `m_${m.moment}` as keyof typeof T.fr) })}</small>
                  : m.optional ? <small>⭐ {tt(l, 'bonus')}</small> : null}</span>
              <span className="tb-state">{m.state === 'done' ? <span className="tb-chip tb-ok">✓ {tt(l, 'doneChip')}</span>
                : m.state === 'waiting' ? <span className="tb-chip tb-wait">⏳ {tt(l, 'waitChip')}</span>
                : <span className="tb-todo-dot" role="img" aria-label={tt(l, 'todoChip')} />}</span>
            </li>
          ))}
          {many && doneShown > 0 && <li className="tb-done tb-done-sum"><span className="tb-chip tb-ok">✓ {tt(l, 'doneN', { n: doneShown })}</span></li>}
        </ul>
      )}
      {later.length > 0 && <p className="tb-next">{tt(l, 'next')} : {later.map((x) => `${MOMENT_ICON[x.k]} ${tt(l, `m_${x.k}` as keyof typeof T.fr)} ${x.n}`).join(' · ')}</p>}
      {all.length > 0 && done === all.length && <p className="tb-bravo">🎉 {tt(l, 'allDone')}</p>}
    </section>
  );
}

/**
 * Pages de la tablette (décisions de Papa, 20 déc. 2026) : les enfants 3 par page, puis une page « Infos du jour »
 * (repas, rendez-vous, compte à rebours). On glisse du doigt d'une page à l'autre ; les points en bas montrent la page.
 * 💡 Sans toucher pendant 30 s, on revient à la première page.
 */
const PER_PAGE = 3;
const BACK_AFTER_MS = 30_000;
function Pager({ pages, labels, dotsLabel }: { pages: ReactNode[]; labels: string[]; dotsLabel: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const [cur, setCur] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    let t: ReturnType<typeof setTimeout> | undefined;
    const check = () => {
      setCur(Math.round(Math.abs(el.scrollLeft) / Math.max(1, el.clientWidth))); // scrollLeft est négatif en arabe
      clearTimeout(t);
      t = setTimeout(() => el.scrollTo({ left: 0, behavior: 'smooth' }), BACK_AFTER_MS);
    };
    el.addEventListener('scroll', check, { passive: true });
    return () => { el.removeEventListener('scroll', check); clearTimeout(t); };
  }, []);
  const go = (i: number) => (e: MouseEvent) => {
    e.stopPropagation();
    const el = ref.current;
    if (el) el.scrollTo({ left: (getComputedStyle(el).direction === 'rtl' ? -1 : 1) * i * el.clientWidth, behavior: 'smooth' });
  };
  return (
    <>
      <div ref={ref} className="tb-pager">
        {pages.map((p, i) => <div key={i} className="tb-page" aria-label={labels[i]} aria-hidden={i !== cur}>{p}</div>)}
        {cur < pages.length - 1 && <span className="tb-more" aria-hidden="true"><span>›</span></span>}
      </div>
      {pages.length > 1 && (
        <nav className="tb-dots" aria-label={dotsLabel}>
          {labels.map((x, i) => <button key={i} type="button" className={i === cur ? 'on' : ''} aria-current={i === cur} onClick={go(i)}>{x}</button>)}
        </nav>
      )}
    </>
  );
}

interface ViewProps { b: Board; l: L; hm: string; date: string; cam: boolean; onLang: () => void; onUpdate: (() => void) | null; onLogin: (id?: number) => void }
function BoardView({ b, l, hm, date, cam, onLang, onUpdate, onLogin }: ViewProps) {
  const w = b.weather ? weatherLook(b.weather.code, b.weather.isDay) : null;
  const only = (f: () => void) => (e: MouseEvent) => { e.stopPropagation(); f(); };
  const kidPages: Kid[][] = [];
  for (let i = 0; i < b.children.length; i += PER_PAGE) kidPages.push(b.children.slice(i, i + PER_PAGE));
  return (
    <div className="tb-board">
      <header className="tb-head">
        <div><div className="tb-time">{hm}</div><div className="tb-date">{date}</div></div>
        <div className="tb-center">
          {b.birthdaysToday.map((x) => <p key={x.name} className="tb-hbd">{tt(l, 'hbd', { name: nameIn(l, x.name) })}</p>)}
          {b.message && <p className="tb-message">💌 <bdi>{b.message.text}</bdi></p>}
        </div>
        {b.weather && w && (
          <div className="tb-weather"><span className="tb-wicon">{w.icon}</span>
            <div><b dir="ltr">{b.weather.temp}°</b> <span>{tr(l, w.label)}</span>
              <div className="tb-dim"><bdi>{tr(l, b.weather.city)}</bdi> · <bdi dir="ltr">{b.weather.min}° / {b.weather.max}°</bdi>
                {b.weather.rain ? ` · ${tt(l, 'rain', { n: b.weather.rain })}` : ''}</div></div></div>
        )}
      </header>
      <main className="tb-main">
        <Pager dotsLabel={tt(l, 'missions')} labels={[...kidPages.map((_, i) => kidPages.length > 1 ? `👧 ${i + 1}` : `👧 ${tt(l, 'pageKids')}`), `📋 ${tt(l, 'pageInfo')}`]} pages={[
          ...kidPages.map((kids, p) => (
            <div key={p} className="tb-children" aria-label={tt(l, 'missions')}>
              {kids.map((c, i) => <ChildColumn key={c.id} idx={p * PER_PAGE + i} c={c} l={l} now={momentAt(hm)} list={b.missions.find((m) => m.childId === c.id)?.missions ?? []} onLogin={onLogin} />)}
            </div>
          )),
          <div key="info" className={`tb-info ${MEALS ? '' : 'tb-info2'}`}>
            {MEALS && <section className="tb-card">
              <h2>🍽️ {tt(l, 'meals')}</h2>
              {(['lunch', 'dinner'] as const).map((k) => (
                <p key={k} className="tb-line"><span className="tb-when">{tt(l, k)}</span>
                  <span className="tb-what">{b.meals[k] ? <b><bdi>{b.meals[k]}</bdi></b> : <span className="tb-dim">{tt(l, 'noMeal')}</span>}</span></p>
              ))}
            </section>}
            <section className="tb-card tb-grow">
              <h2>📅 {tt(l, 'events')}</h2>
              {b.events.length === 0 && <p className="tb-dim">{tt(l, 'noEvent')}</p>}
              {b.events.map((e) => (
                <p key={e.id} className="tb-line"><span className="tb-when">{e.time ? <bdi dir="ltr">{e.time}</bdi> : tt(l, 'allDay')}</span>
                  <span className="tb-what">{CATEGORY[e.category] ?? '📌'} <b><bdi>{e.title}</bdi></b>
                    <small className="tb-dim">{[e.persons.map((x) => nameIn(l, x)).join(', '), e.place].filter(Boolean).map((x) => ` · ${x}`).join('')}</small></span></p>
              ))}
            </section>
            <section className="tb-card tb-grow">
              <h2>⏳ {tt(l, 'countdowns')}</h2>
              {b.countdowns.length === 0 && <p className="tb-dim">—</p>}
              {b.countdowns.map((c) => (
                <p key={c.key} className="tb-line"><span className="tb-what"><bdi>{c.kind === 'birthday' ? `🎂 ${tt(l, 'birthdayOf', { name: nameIn(l, tr(l, c.title)) })}` : tr(l, c.title)}</bdi></span>
                  <b className="tb-days">{c.inDays === 1 ? tt(l, 'tomorrow') : tt(l, 'inDays', { n: c.inDays })}</b></p>
              ))}
            </section>
          </div>,
        ]} />
      </main>
      <footer className="tb-foot">
        <span className="tb-foot-btns">
          <button type="button" onClick={only(onLang)}>{tt(l, 'other')}</button>
          {onUpdate && b.appUpdate && <button type="button" className="tb-update" onClick={only(onUpdate)}>⬆️ {tt(l, 'update', { v: b.appUpdate.versionName })}</button>}
          {cam && <span className="tb-cam" title={tt(l, 'camera')} role="img" aria-label={tt(l, 'camera')}>📷</span>}
        </span>
      </footer>
      {/* Bouton de connexion rond, sur toutes les pages (décision de Papa, 20 déc. 2026). */}
      <button type="button" className="tb-login" onClick={only(() => onLogin())}><span aria-hidden="true">🔑</span>{tt(l, 'login')}</button>
    </div>
  );
}

export function TabletApp() {
  useArabicNames();
  const [preview] = useState(() => new URLSearchParams(window.location.search).has('apercu')); // depuis 📺 Télé, par un parent connecté
  const [code, setCode] = useState<string | null>(() => (preview ? null : localStorage.getItem(CODE_KEY)));
  const [board, setBoard] = useState<Board | null>(null);
  const [bad, setBad] = useState(false);
  const [offline, setOffline] = useState(false);
  const [noLogin, setNoLogin] = useState(false);
  const [offset, setOffset] = useState(0);
  const [now, setNow] = useState(Date.now());
  const [seen, setSeen] = useState(Date.now()); // dernière présence
  const [lang, setLang] = useState<L>(() => (localStorage.getItem(LANG_KEY) === 'ar' ? 'ar' : 'fr'));
  const [idx, setIdx] = useState(0);
  const [urls, setUrls] = useState<Record<number, string>>({});
  const loading = useRef(new Set<number>());
  const opening = useRef(false);

  const request = useCallback((url: string) => {
    const app = native()?.app?.();
    return fetch(url, {
      headers: { ...(code ? { Authorization: `TV ${code}` } : {}), ...(app ? { 'X-Famiverse-App': app } : {}) },
      credentials: code ? 'omit' : 'same-origin',
    });
  }, [code]);

  const load = useCallback(async () => {
    if (!code && !preview) return;
    try {
      const r = await request('/api/tablet/board');
      if (r.status === 401) {
        if (code) { // tablette retirée par un parent : on oublie tout et on propose de la relier
          for (const k of [CODE_KEY, BOARD_KEY, TABLET_FLAG]) localStorage.removeItem(k);
          native()?.setCode?.('');
          setBad(true); setCode(null); setBoard(null);
        }
        return;
      }
      if (!r.ok) throw new Error('network');
      const b = await r.json() as Board;
      if (code) try { localStorage.setItem(BOARD_KEY, JSON.stringify(b)); } catch { /* plein : tant pis */ }
      setBoard(b); setOffset(b.serverTime - Date.now()); setOffline(false);
      if (code && typeof b.wakeCm === 'number') native()?.setWake?.(b.wakeCm); // réglage 📺 Télé → caméra de la tablette
    } catch {
      setOffline(true);
      if (code) setBoard((cur) => cur ?? (() => { try { return JSON.parse(localStorage.getItem(BOARD_KEY) ?? 'null') as Board | null; } catch { return null; } })());
    }
  }, [code, preview, request]);

  useEffect(() => { void load(); const t = setInterval(load, REFRESH_MS); return () => clearInterval(t); }, [load]);
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, []);
  useEffect(() => {
    if (!code) return;
    localStorage.setItem(TABLET_FLAG, '1');
    native()?.setCode?.(code);
    // Sécurité : en arrivant sur le tableau, aucune session ne reste ouverte sur la tablette (même après une coupure).
    void postLogout(10_000).catch(() => undefined);
  }, [code]);
  // La caméra de l'appli Android signale une présence : retour au tableau.
  useEffect(() => {
    window.famiversePresence = () => { setNow(Date.now()); setSeen(Date.now()); };
    return () => { delete window.famiversePresence; };
  }, []);

  const hasPhotos = !!board?.photos.length;
  const mode = modeFor(now - seen, hasPhotos);
  useEffect(() => { native()?.setMode?.(code ? mode : 'board'); }, [mode, code]);
  const prevMode = useRef(mode);
  useEffect(() => { if (mode === 'board' && prevMode.current !== 'board') void load(); prevMode.current = mode; }, [mode, load]); // tableau à jour dès le réveil

  const slideMs = Math.max(10, board?.slideSeconds ?? 30) * 1000;
  useEffect(() => {
    if (mode !== 'photos') return;
    const t = setInterval(() => setIdx((i) => i + 1), slideMs);
    return () => clearInterval(t);
  }, [mode, slideMs]);

  const photo = board && hasPhotos ? board.photos[idx % board.photos.length] : null;
  useEffect(() => {
    if (!board || mode !== 'photos' || !board.photos.length) return;
    const n = board.photos.length;
    const wanted = [0, 1].map((k) => board.photos[(idx + k) % n]);
    for (const p of wanted) {
      if (urls[p.id] || loading.current.has(p.id)) continue;
      loading.current.add(p.id);
      request(p.url).then((r) => (r.ok ? r.blob() : Promise.reject(new Error('photo'))))
        .then((x) => setUrls((m) => ({ ...m, [p.id]: URL.createObjectURL(x) })))
        .catch(() => undefined).finally(() => loading.current.delete(p.id));
    }
    // L'écran reste allumé des jours entiers : on ne garde en mémoire que les photos affichées et la suivante.
    const keep = new Set([...wanted.map((p) => p.id), board.photos[(idx - 1 + n) % n].id]);
    const gone = Object.keys(urls).map(Number).filter((id) => !keep.has(id));
    if (gone.length) {
      gone.forEach((id) => URL.revokeObjectURL(urls[id]));
      setUrls((m) => Object.fromEntries(Object.entries(m).filter(([id]) => keep.has(Number(id)))));
    }
  }, [idx, mode, board, urls, request]);

  // Bouton « Connexion » : page de connexion, toujours sans session déjà ouverte.
  async function open(profile?: number) {
    if (opening.current) return;
    if (preview) { window.location.assign('/tele'); return; }
    opening.current = true;
    native()?.setMode?.('session');
    try {
      if (!(await postLogout(6000)).ok) throw new Error('logout');
      window.location.assign(profile ? `/?profil=${profile}` : '/');
    } catch {
      opening.current = false;
      native()?.setMode?.('board');
      setSeen(Date.now()); setNow(Date.now());
      setNoLogin(true);
      setTimeout(() => setNoLogin(false), 5000);
    }
  }

  if (!code && !preview) {
    return <Pair kind="tablet" bad={bad} onCode={(c) => { localStorage.setItem(CODE_KEY, c); setBad(false); setSeen(Date.now()); setNow(Date.now()); setCode(c); }} />;
  }
  if (!board) return <div className="tv tb tv-center-screen">{offline ? T.fr.offline : '…'}</div>;

  const { hm, date, iso } = parts(now + offset, board.family.timezone, lang);
  // Seul le bouton rond « Connexion » ouvre la connexion (décision de Papa, 20 déc. 2026) : toucher la veille ou les photos
  // ramène seulement le tableau, toucher le tableau le garde éveillé.
  const wake = () => { setSeen(Date.now()); setNow(Date.now()); };
  const screen = { dir: lang === 'ar' ? 'rtl' as const : 'ltr' as const, lang, onClick: wake };
  const cam = native()?.camera?.() === 'on';
  if (mode === 'sleep') {
    // Horloge très sombre, déplacée chaque minute pour ne pas marquer l'écran.
    const m = Math.floor(now / 60_000);
    return (
      <div className="tv tb-sleep" {...screen}>
        <div style={{ left: `${6 + (m * 7) % 50}%`, top: `${6 + (m * 13) % 65}%` }}><div className="tb-sleep-time">{hm}</div>{cam && <span className="tb-cam">📷</span>}</div>
      </div>
    );
  }
  if (mode === 'photos' && photo) {
    return (
      <div className="tv tv-dark tv-on-photo tb-photos" {...screen}>
        <div className="tv-clock"><div className="tv-time">{hm}</div><div className="tv-date">{date}</div></div>
        <main className="tv-stage" key={idx}>
          <div className="tv-photo">
            {urls[photo.id] && <img className="tv-photo-bg" src={urls[photo.id]} alt="" />}
            {urls[photo.id] && <img className={`tv-photo-img kb${idx % 4}`} src={urls[photo.id]} alt="" />}
            {photo.caption && <div className="tv-legend"><bdi>{photo.caption}</bdi></div>}
          </div>
        </main>
        {cam && <span className="tb-cam tb-cam-corner">📷</span>}
      </div>
    );
  }
  // Tableau d'un autre jour (Pi muet depuis hier) : on garde l'heure et les prénoms, sans les informations périmées.
  const b: Board = board.today === iso ? board
    : { ...board, missions: [], events: [], meals: { lunch: null, dinner: null }, countdowns: [], birthdaysToday: [], weather: null };
  return (
    <div className="tv tv-day tb" {...screen} onPointerDown={wake}>
      <BoardView b={b} l={lang} hm={hm} date={date} cam={cam} onLogin={(id) => void open(id)} onUpdate={native()?.update ? () => native()?.update?.() : null}
        onLang={() => { const n = lang === 'fr' ? 'ar' : 'fr'; localStorage.setItem(LANG_KEY, n); setLang(n); setSeen(Date.now()); }} />
      {offline && <div className="tv-offline" title={T[lang].offline}>●</div>}
      {noLogin && <div className="tb-toast" role="alert">{T[lang].noLogin}</div>}
    </div>
  );
}
