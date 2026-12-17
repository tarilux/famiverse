import { useId } from 'react';

/**
 * Coffre au trésor en 3D (dessin intégré, aucun fichier externe) pour l'écran « Bravo ! ».
 * Décision de Papa (17 déc. 2026) : coffre 3D moderne, inspiré de son image « coffre de pièces ».
 */
export function Chest({ size = 260 }: { size?: number }) {
  const p = useId().replace(/:/g, '');
  const u = (n: string) => `url(#${p}${n})`;
  return (
    <svg viewBox="0 0 320 280" width={size} height={(size * 280) / 320} aria-hidden="true" className="bv-chest-svg">
      <defs>
        <linearGradient id={`${p}wf`} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#c9773a" /><stop offset="0.55" stopColor="#9a4f1f" /><stop offset="1" stopColor="#6e3212" /></linearGradient>
        <linearGradient id={`${p}ws`} x1="0" y1="0" x2="1" y2="0"><stop offset="0" stopColor="#7a3a16" /><stop offset="1" stopColor="#55250b" /></linearGradient>
        <linearGradient id={`${p}li`} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#4a1f08" /><stop offset="1" stopColor="#7a3a16" /></linearGradient>
        <linearGradient id={`${p}g`} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#fff7c2" /><stop offset="0.35" stopColor="#ffd23f" /><stop offset="0.7" stopColor="#e79a0c" /><stop offset="1" stopColor="#a85f00" /></linearGradient>
        <linearGradient id={`${p}gv`} x1="0" y1="0" x2="1" y2="0"><stop offset="0" stopColor="#b06800" /><stop offset="0.35" stopColor="#ffe27a" /><stop offset="0.6" stopColor="#f5b316" /><stop offset="1" stopColor="#a85f00" /></linearGradient>
        <radialGradient id={`${p}c`} cx="38%" cy="32%" r="70%"><stop offset="0" stopColor="#fffbe0" /><stop offset="0.3" stopColor="#ffd84a" /><stop offset="0.75" stopColor="#f0a514" /><stop offset="1" stopColor="#b86f00" /></radialGradient>
        <radialGradient id={`${p}gb`} cx="35%" cy="30%" r="75%"><stop offset="0" stopColor="#e8fdff" /><stop offset="0.4" stopColor="#5fe0ff" /><stop offset="1" stopColor="#1477c9" /></radialGradient>
        <radialGradient id={`${p}gp`} cx="35%" cy="30%" r="75%"><stop offset="0" stopColor="#ffe6ff" /><stop offset="0.4" stopColor="#d36bff" /><stop offset="1" stopColor="#6a1fb8" /></radialGradient>
        <radialGradient id={`${p}sh`} cx="50%" cy="50%" r="50%"><stop offset="0" stopColor="#1a0c40" stopOpacity="0.45" /><stop offset="1" stopColor="#1a0c40" stopOpacity="0" /></radialGradient>
        <g id={`${p}cn`}>
          <ellipse cx="0" cy="3" rx="17" ry="7" fill="#9a5a00" />
          <ellipse cx="0" cy="0" rx="17" ry="7" fill={u('c')} />
          <ellipse cx="0" cy="0" rx="11" ry="4.3" fill="none" stroke="#c07a00" strokeWidth="1.6" opacity="0.7" />
          <ellipse cx="-6" cy="-2.5" rx="4" ry="1.4" fill="#fff" opacity="0.8" />
        </g>
        <g id={`${p}cs`}>
          <circle r="15" fill="#a35f00" /><circle r="14" cx="-1" cy="-1" fill={u('c')} />
          <circle r="9" cx="-1" cy="-1" fill="none" stroke="#c07a00" strokeWidth="1.8" opacity="0.75" />
          <ellipse cx="-6" cy="-7" rx="4.5" ry="2.4" fill="#fff" opacity="0.85" transform="rotate(-30 -6 -7)" />
        </g>
      </defs>
      <ellipse cx="160" cy="262" rx="130" ry="14" fill={u('sh')} />
      <path d="M70 118 Q72 52 128 34 L238 34 Q262 44 266 70 L254 120 Z" fill={u('li')} />
      <path d="M70 118 Q72 52 128 34 L238 34 Q262 44 266 70 L254 120 Z" fill="none" stroke={u('gv')} strokeWidth="7" strokeLinejoin="round" />
      <g>
        {[[104, 122], [134, 116], [166, 114], [198, 117], [226, 123], [118, 106], [150, 100], [182, 101], [212, 107], [136, 88], [166, 84], [196, 90], [152, 72], [180, 70]]
          .map(([x, y]) => <use key={`${x}-${y}`} href={`#${p}cn`} x={x} y={y} />)}
        <use href={`#${p}cs`} x="166" y="58" />
        <path d="M232 92 l12 -16 l14 16 l-14 18 z" fill={u('gp')} stroke="#4d1390" strokeWidth="1.5" />
        <path d="M238 92 l6 -8 l6 8 z" fill="#fff" opacity="0.6" />
      </g>
      <path d="M254 120 L278 108 L278 214 L254 240 Z" fill={u('ws')} />
      <path d="M254 120 L278 108 L278 120 L254 134 Z" fill={u('gv')} opacity="0.9" />
      <path d="M254 222 L278 200 L278 214 L254 240 Z" fill="#8a5200" />
      <rect x="62" y="120" width="192" height="120" rx="10" fill={u('wf')} />
      <g stroke="#5a2a0c" strokeWidth="2" opacity="0.35"><line x1="66" y1="160" x2="250" y2="160" /><line x1="66" y1="200" x2="250" y2="200" /></g>
      <rect x="58" y="116" width="200" height="20" rx="6" fill={u('g')} />
      <rect x="58" y="222" width="200" height="20" rx="6" fill={u('g')} />
      <rect x="88" y="116" width="20" height="126" rx="4" fill={u('gv')} />
      <rect x="208" y="116" width="20" height="126" rx="4" fill={u('gv')} />
      <g fill="#fff3b0"><circle cx="98" cy="150" r="3" /><circle cx="98" cy="210" r="3" /><circle cx="218" cy="150" r="3" /><circle cx="218" cy="210" r="3" /></g>
      <rect x="140" y="128" width="36" height="46" rx="9" fill={u('g')} stroke="#9a5800" strokeWidth="2" />
      <circle cx="158" cy="146" r="6" fill="#5a2a0c" /><path d="M155 148 L161 148 L163 162 L153 162 Z" fill="#5a2a0c" />
      <path d="M146 132 Q158 128 170 132" stroke="#fff" strokeWidth="2.5" fill="none" opacity="0.7" />
      <use href={`#${p}cs`} x="44" y="236" /><use href={`#${p}cs`} x="70" y="252" /><use href={`#${p}cs`} x="288" y="240" />
      <path d="M258 250 l10 -14 l12 14 l-12 14 z" fill={u('gb')} stroke="#0d5a9e" strokeWidth="1.5" />
      <path d="M30 214 l8 -11 l9 11 l-9 11 z" fill={u('gb')} stroke="#0d5a9e" strokeWidth="1.2" />
      <g fill="#fff">
        <path d="M100 60 l3 9 l9 3 l-9 3 l-3 9 l-3 -9 l-9 -3 l9 -3 z" opacity="0.95" />
        <path d="M262 40 l2 7 l7 2 l-7 2 l-2 7 l-2 -7 l-7 -2 l7 -2 z" opacity="0.9" />
      </g>
    </svg>
  );
}
