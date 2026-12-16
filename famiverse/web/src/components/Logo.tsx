/**
 * Logo FAMIVERSE (provisoire, à remplacer par le logo de référence s'il est fourni) :
 * coffre magique violet ouvert, baguette, étoiles et points d'interrogation.
 * mono = version noir et blanc pour l'impression thermique.
 */
export function Logo({ size = 96, mono = false, title = 'FAMIVERSE' }: { size?: number; mono?: boolean; title?: string }) {
  const c = mono
    ? { lidA: '#000', lidB: '#000', body: '#000', bodyDark: '#000', band: '#fff', glow: '#fff', gold: '#000', star: '#000', q: '#000', wand: '#000', stroke: '#000' }
    : { lidA: '#9b6bff', lidB: '#6a3fd6', body: '#7c4dff', bodyDark: '#4a2aa8', band: '#f6c453', glow: '#ffe9a6', gold: '#f6c453', star: '#ffd86b', q: '#5ee6d6', wand: '#2b1d5c', stroke: 'none' };
  return (
    <svg width={size} height={size} viewBox="0 0 128 128" role="img" aria-label={title}>
      <title>{title}</title>
      {!mono && (
        <defs>
          <radialGradient id="fv-glow" cx="50%" cy="60%" r="50%">
            <stop offset="0%" stopColor="#fff6cf" stopOpacity="0.95" />
            <stop offset="100%" stopColor="#ffd86b" stopOpacity="0" />
          </radialGradient>
          <linearGradient id="fv-body" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={c.body} />
            <stop offset="100%" stopColor={c.bodyDark} />
          </linearGradient>
        </defs>
      )}
      {/* lueur magique */}
      {!mono && <ellipse cx="64" cy="66" rx="44" ry="30" fill="url(#fv-glow)" />}
      {/* couvercle ouvert (vers l'arrière) */}
      <path d="M30 58 L36 30 Q64 18 92 30 L98 58 Z" fill={c.lidB} stroke={c.stroke} strokeWidth={mono ? 3 : 0} />
      <path d="M36 30 Q64 18 92 30 L90 38 Q64 27 38 38 Z" fill={c.lidA} />
      {/* intérieur lumineux */}
      <path d="M30 60 L98 60 L94 70 L34 70 Z" fill={mono ? '#fff' : c.glow} stroke={c.stroke} strokeWidth={mono ? 3 : 0} />
      {/* corps du coffre */}
      <rect x="28" y="68" width="72" height="40" rx="8" fill={mono ? c.body : 'url(#fv-body)'} />
      <rect x="28" y="80" width="72" height="6" fill={c.band} />
      <rect x="58" y="76" width="12" height="16" rx="3" fill={c.band} stroke={mono ? '#fff' : 'none'} strokeWidth="2" />
      <circle cx="64" cy="84" r="2.2" fill={mono ? '#fff' : c.bodyDark} />
      {/* baguette magique */}
      <g transform="rotate(-35 96 40)">
        <rect x="92" y="30" width="6" height="44" rx="3" fill={c.wand} stroke={mono ? '#000' : '#f6c453'} strokeWidth="1.2" />
        <rect x="92" y="30" width="6" height="8" rx="2" fill={c.gold} />
      </g>
      {/* étoiles */}
      <Star x={104} y={18} r={9} fill={c.star} />
      <Star x={22} y={30} r={6} fill={c.star} />
      <Star x={70} y={10} r={5} fill={c.star} />
      {/* points d'interrogation */}
      <text x="46" y="22" fontSize="16" fontWeight="800" fill={c.q} fontFamily="Nunito, sans-serif">?</text>
      <text x="84" y="16" fontSize="12" fontWeight="800" fill={c.q} fontFamily="Nunito, sans-serif">?</text>
      <text x="14" y="56" fontSize="13" fontWeight="800" fill={c.q} fontFamily="Nunito, sans-serif">?</text>
    </svg>
  );
}

function Star({ x, y, r, fill }: { x: number; y: number; r: number; fill: string }) {
  const pts = Array.from({ length: 10 }, (_, i) => {
    const a = (Math.PI / 5) * i - Math.PI / 2;
    const rad = i % 2 === 0 ? r : r * 0.45;
    return `${(x + rad * Math.cos(a)).toFixed(1)},${(y + rad * Math.sin(a)).toFixed(1)}`;
  }).join(' ');
  return <polygon points={pts} fill={fill} />;
}
