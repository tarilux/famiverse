import { useEffect, useRef, useState } from 'react';
import { useLocation } from 'react-router';
import { api, type Badge, type Text } from '../api';
import { useI18n } from '../i18n';
import { useSession } from '../session';
import { badgeIcon } from '../pages/Badges';
import { Chest } from './Chest';

type Seen = { award: number; level: number; ledger?: number };
type Show =
  | { kind: 'badge'; badge: Badge; owned: number }
  | { kind: 'level'; n: number; name: Text }
  | { kind: 'coins'; total: number; parts: number[]; count: number; by: string | null; balance: number; lastId: number };

const calm = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;

/** Confettis légers dessinés une fois à l'ouverture (et en touchant le coffre). Coupés si le téléphone demande moins d'animations. */
function confetti(canvas: HTMLCanvasElement | null, colors: string[]) {
  if (!canvas || calm()) return;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const r = canvas.getBoundingClientRect();
  canvas.width = r.width; canvas.height = r.height;
  const parts = Array.from({ length: 60 }, () => ({
    x: r.width / 2 + (Math.random() - 0.5) * 70, y: r.height * 0.45, vx: (Math.random() - 0.5) * 9, vy: -Math.random() * 9 - 4,
    s: Math.random() * 6 + 4, c: colors[Math.floor(Math.random() * colors.length)], a: 1, rot: Math.random() * 6, vr: (Math.random() - 0.5) * 0.25, round: Math.random() < 0.35,
  }));
  const step = () => {
    ctx.clearRect(0, 0, r.width, r.height);
    let alive = false;
    for (const q of parts) {
      q.vy += 0.24; q.x += q.vx; q.y += q.vy; q.rot += q.vr; q.a -= 0.011;
      if (q.a <= 0) continue;
      alive = true;
      ctx.save(); ctx.globalAlpha = q.a; ctx.translate(q.x, q.y); ctx.rotate(q.rot); ctx.fillStyle = q.c;
      if (q.round) { ctx.beginPath(); ctx.arc(0, 0, q.s / 2, 0, Math.PI * 2); ctx.fill(); } else ctx.fillRect(-q.s / 2, -q.s / 3, q.s, q.s * 0.65);
      ctx.restore();
    }
    if (alive) requestAnimationFrame(step); else ctx.clearRect(0, 0, r.width, r.height);
  };
  requestAnimationFrame(step);
}

/** Compteur qui défile jusqu'au total (« +28 pièces »). */
function Counter({ to }: { to: number }) {
  const [n, setN] = useState(calm() ? to : 0);
  useEffect(() => {
    if (calm()) { setN(to); return; }
    const t0 = performance.now();
    let id = 0;
    const tick = (now: number) => {
      const k = Math.min((now - t0) / 1100, 1);
      setN(Math.round((1 - Math.pow(1 - k, 3)) * to));
      if (k < 1) id = requestAnimationFrame(tick);
    };
    id = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(id);
  }, [to]);
  return <>{n}</>;
}

/**
 * Écran « Bravo ! » (décisions de Papa, 17 déc. 2026) : une seule fois, quand l'enfant ouvre l'appli après avoir gagné
 * un badge, un nouveau niveau, ou des pièces (missions validées depuis sa dernière visite). Coffre 3D, bulles, confettis.
 * Ce qui a déjà été montré est retenu sur l'appareil.
 */
export function Bravo() {
  const { t, tr } = useI18n();
  const { user } = useSession();
  const { pathname } = useLocation();
  const [show, setShow] = useState<Show | null>(null);
  const [tick, setTick] = useState(0); // après « Super ! », on regarde s'il reste autre chose à fêter
  const [pop, setPop] = useState(0);
  const canvas = useRef<HTMLCanvasElement>(null);
  const key = user ? `fv.bravo.${user.id}` : '';
  const level = user?.level?.number ?? 0;
  useEffect(() => {
    if (!user || user.role !== 'child' || show) return;
    let stop = false;
    Promise.all([api.badges(), api.ledger({ currency: 'coins', limit: 50 })]).then(([{ badges }, page]) => {
      if (stop) return;
      const awards = badges.flatMap((b) => b.awards.map((a) => ({ b, id: a.id })));
      const maxAward = awards.reduce((m, a) => Math.max(m, a.id), 0);
      const maxLedger = page.entries.reduce((m, e) => Math.max(m, e.id), 0);
      const raw = localStorage.getItem(key);
      // Première fois sur cet appareil : on retient l'état actuel sans rien montrer.
      if (!raw) { localStorage.setItem(key, JSON.stringify({ award: maxAward, level, ledger: maxLedger } satisfies Seen)); return; }
      const seen = JSON.parse(raw) as Seen;
      if (seen.ledger === undefined) { seen.ledger = maxLedger; localStorage.setItem(key, JSON.stringify(seen)); }
      const fresh = awards.filter((a) => a.id > seen.award).sort((x, y) => x.id - y.id)[0];
      if (fresh) { setShow({ kind: 'badge', badge: fresh.b, owned: badges.filter((b) => b.awards.length).length }); return; }
      if (level > seen.level && user.level) { setShow({ kind: 'level', n: level, name: user.level.name }); return; }
      // Pièces gagnées par des missions validées depuis la dernière visite (le plus récent en premier).
      const won = page.entries.filter((e) => e.id > seen.ledger! && e.sourceType === 'occurrence' && e.direction === 'credit' && !e.correctedBy && e.amount > 0);
      if (won.length) setShow({
        kind: 'coins', total: won.reduce((s, e) => s + e.amount, 0), parts: won.slice(0, 3).map((e) => e.amount), count: won.length,
        by: won[0].actorName, balance: page.balance.coins, lastId: maxLedger,
      });
    }).catch(() => undefined);
    return () => { stop = true; };
  }, [pathname, level, tick]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!show) return;
    const id = setTimeout(() => confetti(canvas.current, show.kind === 'coins' ? ['#FDE047', '#FBBF24', '#F59E0B', '#FEF08A', '#FFFFFF'] : ['#FDE047', '#FBBF24', '#38BDF8', '#C084FC', '#FFFFFF']), 300);
    return () => clearTimeout(id);
  }, [show]);
  if (!show || !user) return null;
  function close() {
    const seen = JSON.parse(localStorage.getItem(key) ?? '{"award":0,"level":0}') as Seen;
    if (show!.kind === 'badge') seen.award = Math.max(seen.award, ...show!.badge.awards.map((a) => a.id));
    else if (show!.kind === 'level') seen.level = show!.n;
    else seen.ledger = Math.max(seen.ledger ?? 0, show!.lastId);
    localStorage.setItem(key, JSON.stringify(seen));
    setShow(null);
    setTick((n) => n + 1);
  }
  function tap() {
    setPop((n) => n + 1);
    confetti(canvas.current, ['#FDE047', '#FBBF24', '#38BDF8', '#C084FC', '#FFFFFF']);
  }
  const bubbles: string[] = show.kind === 'badge'
    ? [`+1 🏅`, `${badgeIcon(show.badge)} ${tr(show.badge.name)}`, t('bravo.owned', { n: show.owned })]
    : show.kind === 'level'
      ? ['+1 ⭐', `🏆 ${tr(show.name)}`, t('bravo.levelBubble', { n: show.n })]
      : show.parts.map((n) => `+${n} 🪙`);
  const [left, top, right] = show.kind === 'coins' && bubbles.length < 3 ? [bubbles[1], bubbles[0], undefined] : bubbles;
  return (
    <div className="bv-screen" role="dialog" aria-modal="true" aria-labelledby="bravo-title">
      <canvas ref={canvas} className="bv-confetti" aria-hidden="true" />
      <div className="bv-sun" aria-hidden="true" />
      <div className="bv-aura" aria-hidden="true" />
      <div className="bv-stage" aria-hidden="true">
        <span className="bv-spark" style={{ top: '6%', left: '30%' }}>✦</span>
        <span className="bv-spark d1" style={{ top: '16%', right: '8%', fontSize: 26 }}>★</span>
        <span className="bv-spark d2" style={{ top: '24%', left: '7%', fontSize: 22 }}>★</span>
        <span className="bv-spark d3" style={{ top: '58%', left: '14%' }}>✦</span>
        <span className="bv-spark d4" style={{ top: '60%', right: '14%' }}>✦</span>
        {left && <div className="bv-bubble l"><b dir="ltr">{left}</b></div>}
        {top && <div className="bv-bubble t"><b dir="auto">{top}</b></div>}
        {right && <div className="bv-bubble r"><b dir="auto">{right}</b></div>}
        <button type="button" key={pop} className={`bv-chest${pop ? ' pop' : ''}`} onClick={tap} tabIndex={-1}><Chest /></button>
      </div>
      <div className="bv-sheet">
        <span className="bv-pill">{t(show.kind === 'badge' ? 'bravo.newBadge' : show.kind === 'level' ? 'bravo.newLevel' : 'bravo.coinsKicker')}</span>
        {show.kind === 'coins' ? (<>
          <h2 id="bravo-title">+<Counter to={show.total} /> {t('bravo.coinsWord')}</h2>
          <p>{show.by ? t('bravo.coinsBy', { by: show.by, n: show.count }) : t('bravo.coinsN', { n: show.count })} {t('bravo.coinsNow', { n: show.balance })}</p>
        </>) : (<>
          <h2 id="bravo-title">{t('bravo.title', { name: user.firstName })}</h2>
          <p>{show.kind === 'badge' ? t('bravo.badgeWon', { name: tr(show.badge.name) }) : t('kid.levelLine', { n: show.n, name: tr(show.name) })}</p>
        </>)}
        <button type="button" className="bv-btn" onClick={close} autoFocus>{t('bravo.ok')}</button>
      </div>
    </div>
  );
}
