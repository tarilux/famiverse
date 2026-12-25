// @ts-nocheck
/*
 * FAMIVERSE - moteur de personnages (dessins originaux, assemblés par couches).
 * Une fonction pure : configuration -> image SVG. Aucune dépendance.
 * ⚠️ Ce fichier existe en double, à l'identique : server/src/lib/character/engine.ts et web/src/character/engine.ts
 * (l'écran et le serveur sont construits à part). Un test vérifie que les deux copies sont les mêmes.
 */

/** À augmenter quand un dessin change : les images déjà fabriquées sont refaites. */
export const ENGINE_VERSION = 1;
// ------------------------------------------------------------------ Couleurs
const rgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const mix = (a, b, t) => { const A = rgb(a), B = rgb(b); return '#' + A.map((v, i) => Math.round(v + (B[i] - v) * t).toString(16).padStart(2, '0')).join(''); };
const dark = (c, t) => mix(c, '#2a1248', t);
const light = (c, t) => mix(c, '#fffaf0', t);
const lum = (c) => { const [r, g, b] = rgb(c); return (0.3 * r + 0.59 * g + 0.11 * b) / 255; };
const f = (n) => Math.round(n * 10) / 10;

// ------------------------------------------------------------------ Catalogue
// [identifiant, nom, (inutilisé), groupe]
const C = {
  style: [['relief', 'Relief'], ['bd', 'Dessin animé'], ['papier', 'Papier découpé']],
  size: [['petit', 'Petit'], ['moyen', 'Moyen'], ['grand', 'Grand']],
  build: [['fin', 'Fin'], ['moyen', 'Moyen'], ['costaud', 'Costaud'], ['rond', 'Rond']],
  pose: [['neutre', 'Tranquille'], ['coucou', 'Coucou'], ['hanches', 'Fier'], ['joie', 'Youpi']],
  face: [['rond', 'Rond'], ['ovale', 'Ovale'], ['carre', 'Carré'], ['long', 'Allongé'], ['coeur', 'Cœur'], ['joufflu', 'Joufflu']],
  eyes: [['rond', 'Ronds'], ['amande', 'Amande'], ['grand', 'Grands'], ['etire', 'Étirés'], ['doux', 'Doux'], ['malin', 'Malins'], ['rieur', 'Rieurs'], ['clin', 'Clin d’œil']],
  eyeSize: [['s', 'Petits'], ['m', 'Moyens'], ['l', 'Grands'], ['xl', 'Très grands']],
  lashes: [['non', 'Sans cils'], ['oui', 'Avec cils']],
  brows: [['arc', 'Arqués'], ['droit', 'Droits'], ['epais', 'Épais'], ['fin', 'Fins'], ['malin', 'Décidés'], ['doux', 'Doux'], ['leve', 'Étonnés']],
  nose: [['bouton', 'Bouton'], ['rond', 'Rond'], ['pointu', 'Pointu'], ['large', 'Large'], ['long', 'Long'], ['point', 'Tout petit']],
  mouth: [['sourire', 'Sourire'], ['dents', 'Grand sourire'], ['rire', 'Rire'], ['petit', 'Petite'], ['coin', 'En coin'], ['calme', 'Calme'], ['langue', 'Langue tirée'], ['trou', 'Dent en moins'], ['oh', 'Oh !']],
  cheeks: [['non', 'Naturelles'], ['roses', 'Roses'], ['fossettes', 'Fossettes'], ['deux', 'Roses et fossettes']],
  freckles: [['non', 'Sans'], ['peu', 'Quelques-unes'], ['beaucoup', 'Beaucoup']],
  hair: [
    ['court', 'Classique', 0, 'Courts'], ['meche', 'Mèche', 0, 'Courts'], ['houppe', 'Houppe', 0, 'Courts'], ['pics', 'En pics', 0, 'Courts'], ['fondu', 'Dégradé court', 0, 'Courts'], ['rase', 'Très court', 0, 'Courts'], ['bol', 'Au bol', 0, 'Courts'], ['crete', 'Crête', 0, 'Courts'],
    ['carre', 'Carré', 0, 'Raides'], ['long', 'Long', 0, 'Raides'], ['frange', 'Long à frange', 0, 'Raides'],
    ['onde', 'Carré ondulé', 0, 'Ondulés'], ['ondelong', 'Long ondulé', 0, 'Ondulés'],
    ['boucles', 'Boucles courtes', 0, 'Bouclés et frisés'], ['boucleslong', 'Longues boucles', 0, 'Bouclés et frisés'], ['afro', 'Afro', 0, 'Bouclés et frisés'], ['afrocourt', 'Frisé court', 0, 'Bouclés et frisés'], ['pompons', 'Deux pompons', 0, 'Bouclés et frisés'],
    ['queue', 'Queue de cheval', 0, 'Attachés'], ['couettes', 'Couettes', 0, 'Attachés'], ['chignon', 'Chignon', 0, 'Attachés'], ['macarons', 'Deux macarons', 0, 'Attachés'],
    ['tresses', 'Deux tresses', 0, 'Tresses'], ['tresse', 'Tresse de côté', 0, 'Tresses'], ['nattes', 'Nattes fines', 0, 'Tresses'], ['locks', 'Locks', 0, 'Tresses'],
    ['chauve', 'Sans cheveux', 0, 'Courts']],
  hairFx: [['non', 'Une couleur'], ['degrade', 'Dégradé'], ['meches', 'Mèches']],
  hairAcc: [['non', 'Rien'], ['noeud', 'Nœud'], ['barrettes', 'Barrettes'], ['bandeau', 'Bandeau'], ['fleur', 'Fleur'], ['etoile', 'Étoile'], ['couronnefleurs', 'Couronne de fleurs']],
  top: [['tshirt', 'T-shirt'], ['debardeur', 'Débardeur'], ['polo', 'Polo'], ['chemise', 'Chemise'], ['sweat', 'Sweat à capuche'], ['pull', 'Pull'], ['veste', 'Veste'], ['blouson', 'Blouson'], ['robe', 'Robe'], ['robelongue', 'Robe longue'], ['salopette', 'Salopette'], ['djellaba', 'Djellaba'], ['caftan', 'Caftan'], ['heros', 'Tenue de héros'], ['etoilee', 'Tenue étoilée']],
  pattern: [['uni', 'Uni'], ['rayures', 'Rayures'], ['pois', 'Pois'], ['carreaux', 'Carreaux'], ['etoiles', 'Étoiles'], ['coeurs', 'Cœurs'], ['zigzag', 'Zigzag'], ['bicolore', 'Bicolore']],
  motif: [['non', 'Rien'], ['etoile', 'Étoile'], ['eclair', 'Éclair'], ['coeur', 'Cœur'], ['fusee', 'Fusée'], ['lune', 'Lune'], ['f', 'F de FAMIVERSE']],
  bottom: [['pantalon', 'Pantalon'], ['jean', 'Jean'], ['jogging', 'Jogging'], ['short', 'Short'], ['bermuda', 'Bermuda'], ['jupe', 'Jupe'], ['jupelongue', 'Jupe longue'], ['legging', 'Legging']],
  shoes: [['baskets', 'Baskets'], ['montantes', 'Montantes'], ['ballerines', 'Ballerines'], ['bottines', 'Bottines'], ['sandales', 'Sandales'], ['babouches', 'Babouches'], ['bottes', 'Bottes']],
  hat: [['non', 'Rien'], ['casquette', 'Casquette'], ['envers', 'Casquette à l’envers'], ['bonnet', 'Bonnet'], ['bob', 'Bob'], ['paille', 'Chapeau de paille'], ['foulard', 'Foulard'], ['casque', 'Casque audio'], ['chat', 'Oreilles de chat'], ['fete', 'Chapeau de fête'], ['couronne', 'Couronne'], ['sorcier', 'Chapeau de magicien'], ['pompon', 'Bonnet d’hiver']],
  glasses: [['non', 'Rien'], ['rondes', 'Rondes'], ['carrees', 'Carrées'], ['ovales', 'Ovales'], ['soleil', 'De soleil'], ['coeurs', 'Cœurs'], ['etoiles', 'Étoiles'], ['masque', 'Masque de héros']],
  neck: [['non', 'Rien'], ['echarpe', 'Écharpe'], ['collier', 'Collier'], ['perles', 'Perles'], ['papillon', 'Nœud papillon'], ['medaille', 'Médaille'], ['cape', 'Cape']],
  ear: [['non', 'Rien'], ['perle', 'Perles'], ['anneau', 'Anneaux'], ['etoile', 'Étoiles']],
  bag: [['non', 'Rien'], ['dos', 'Sac à dos'], ['bandouliere', 'Bandoulière'], ['ailes', 'Ailes de papillon']],
  hand: [['non', 'Rien'], ['montre', 'Montre'], ['bracelet', 'Bracelets'], ['ballon', 'Ballon'], ['ballonfoot', 'Ballon de foot'], ['livre', 'Livre'], ['baguette', 'Baguette magique'], ['lanterne', 'Lanterne']],
  bg: [['violet', 'Violet'], ['turquoise', 'Turquoise'], ['or', 'Or'], ['rose', 'Rose'], ['ciel', 'Ciel'], ['nuit', 'Nuit étoilée'], ['prairie', 'Prairie']],
};
/**
 * Pièces à gagner (barème accepté par Papa le 25 déc. 2026). Tout ce qui n'est pas ici est gratuit.
 * Une pièce gagnée reste gagnée. Les parents ont toutes les pièces.
 */
const LOCKS = {
  'hat:casque': { by: 'level', n: 2 }, 'hairAcc:etoile': { by: 'level', n: 2 }, 'ear:etoile': { by: 'level', n: 2 },
  'hair:macarons': { by: 'level', n: 3 }, 'pose:joie': { by: 'level', n: 3 },
  'hair:crete': { by: 'level', n: 4 }, 'top:blouson': { by: 'level', n: 4 },
  'motif:f': { by: 'level', n: 5 }, 'hat:couronne': { by: 'level', n: 6 },
  'top:heros': { by: 'level', n: 7 }, 'glasses:masque': { by: 'level', n: 7 },
  'hat:sorcier': { by: 'level', n: 8 }, 'neck:cape': { by: 'level', n: 8 },
  'bag:ailes': { by: 'level', n: 9 }, 'top:etoilee': { by: 'level', n: 10 },
  'neck:medaille': { by: 'badge', code: 'missions_100' }, 'glasses:etoiles': { by: 'badge', code: 'streak_7' }, 'motif:fusee': { by: 'badge', code: 'educational_20' },
  'hat:chat': { by: 'coins', n: 10 }, 'glasses:coeurs': { by: 'coins', n: 10 }, 'hand:baguette': { by: 'coins', n: 30 }, 'bg:nuit': { by: 'coins', n: 30 },
  'hat:pompon': { by: 'season', s: 'hiver' }, 'shoes:bottes': { by: 'season', s: 'hiver' }, 'hairAcc:couronnefleurs': { by: 'season', s: 'printemps' },
  'top:caftan': { by: 'season', s: 'fetes' }, 'hand:lanterne': { by: 'season', s: 'fetes' }, 'motif:lune': { by: 'season', s: 'fetes' },
  'hat:fete': { by: 'season', s: 'anniversaire' },
};
const P = {
  skin: [['#ffe9dc', 'Très claire'], ['#fddcc8', 'Très claire rosée'], ['#f8d0b0', 'Claire'], ['#f2c19c', 'Claire pêche'], ['#eab98d', 'Beige'], ['#e0a878', 'Beige rosé'], ['#dba266', 'Dorée'], ['#cf9152', 'Dorée soutenue'], ['#c08552', 'Mate'], ['#ad7345', 'Mate soutenue'], ['#9a6239', 'Brune'], ['#85512f', 'Brune chaude'], ['#6e4127', 'Foncée'], ['#583220', 'Foncée chaude'], ['#45271a', 'Très foncée'], ['#352019', 'Très foncée ébène']],
  hair: ['#17131a', '#2e1f1b', '#4a2d1f', '#6b4027', '#8d5a33', '#b57b3f', '#d9a552', '#f0cd84', '#a8432a', '#d2652d', '#8e8b94', '#e9e6ea'],
  fun: ['#7c4dff', '#3b6cf6', '#18b7c9', '#22b573', '#a6d934', '#ffc93c', '#ff8a34', '#f4465e', '#ff6fae', '#c65bdc'],
  eye: ['#4a2c1b', '#7a4a24', '#a9712d', '#6d7d35', '#2f8f5f', '#2d7fb8', '#4aa8dd', '#7d8894', '#7c4dff', '#232026'],
  lips: ['auto', '#c9505c', '#e0707c', '#b2413f', '#d9608f', '#9b3a4d'],
  cloth: ['#ffffff', '#f1e6d2', '#ffd166', '#ffa62b', '#f4654a', '#e23c55', '#ff85b3', '#c06be0', '#7c4dff', '#3a4fd8', '#4ba3f2', '#19b8b0', '#37b46c', '#9bd14c', '#8a5a3c', '#7f8797', '#3a3f55', '#1f1c2b'],
};
const BG = { violet: ['#b89bff', '#7c4dff'], turquoise: ['#9cf0e4', '#2dbfb0'], or: ['#ffe39a', '#f6b93b'], rose: ['#ffc6dc', '#ff7dab'], ciel: ['#d5f0ff', '#79c4f2'], nuit: ['#4b3aa8', '#1b1450'], prairie: ['#c9f0ff', '#8ed0ef'] };

const DEFAULT = {
  v: 1, style: 'relief', size: 'moyen', build: 'moyen', pose: 'neutre', skin: '#eab98d', face: 'rond',
  eyes: 'rond', eyeSize: 'm', eyeColor: '#7a4a24', lashes: 'non', brows: 'arc', nose: 'bouton', mouth: 'sourire', lips: 'auto', cheeks: 'roses', freckles: 'non',
  hair: 'court', hairColor: '#4a2d1f', hairFx: 'non', hairColor2: '#ff8a34', hairAcc: 'non', hairAccColor: '#ff85b3',
  top: 'tshirt', topColor: '#7c4dff', topColor2: '#ffd166', pattern: 'uni', motif: 'etoile', bottom: 'jean', bottomColor: '#3a4fd8', shoes: 'baskets', shoesColor: '#f4654a',
  hat: 'non', hatColor: '#19b8b0', glasses: 'non', glassesColor: '#3a3f55', neck: 'non', neckColor: '#e23c55', ear: 'non', bag: 'non', bagColor: '#ffa62b', hand: 'non', handColor: '#ffd166', bg: 'violet',
};
const BASES = [
  { name: 'Départ 1', c: {} },
  { name: 'Départ 2', c: { hair: 'ondelong', hairColor: '#6b4027', lashes: 'oui', eyes: 'grand', top: 'robe', topColor: '#ff85b3', topColor2: '#ffffff', pattern: 'pois', motif: 'non', shoes: 'ballerines', shoesColor: '#e23c55', brows: 'fin', bg: 'rose' } },
  { name: 'Départ 3', c: { skin: '#6e4127', hair: 'fondu', hairColor: '#17131a', eyeColor: '#4a2c1b', top: 'sweat', topColor: '#ffa62b', motif: 'eclair', topColor2: '#ffffff', bottom: 'jogging', bottomColor: '#3a3f55', nose: 'large', mouth: 'dents', build: 'costaud', bg: 'turquoise', shoesColor: '#ffffff' } },
  { name: 'Départ 4', c: { skin: '#85512f', hair: 'pompons', hairColor: '#17131a', lashes: 'oui', eyes: 'grand', eyeColor: '#4a2c1b', top: 'salopette', topColor: '#4ba3f2', topColor2: '#ffd166', motif: 'non', nose: 'rond', mouth: 'rire', shoes: 'montantes', shoesColor: '#ffd166', bg: 'or', cheeks: 'fossettes' } },
  { name: 'Départ 5', c: { skin: '#fddcc8', hair: 'meche', hairColor: '#d2652d', freckles: 'beaucoup', eyeColor: '#2f8f5f', eyes: 'amande', face: 'ovale', top: 'chemise', pattern: 'carreaux', topColor: '#37b46c', topColor2: '#ffffff', motif: 'non', bottom: 'bermuda', bottomColor: '#f1e6d2', glasses: 'rondes', build: 'fin', size: 'grand', bg: 'ciel' } },
  { name: 'Départ 6', c: { skin: '#cf9152', hair: 'tresses', hairColor: '#17131a', lashes: 'oui', eyes: 'amande', eyeColor: '#4a2c1b', top: 'djellaba', topColor: '#19b8b0', topColor2: '#ffd166', motif: 'non', shoes: 'babouches', shoesColor: '#ffd166', face: 'coeur', brows: 'arc', size: 'petit', bg: 'prairie' } },
];

// ------------------------------------------------------------------ Pinceau (style graphique)
let serial = 0;
function Brush(mode, uid) {
  const defs = []; let n = 0;
  const id = () => `${uid}${(n++).toString(36)}`;
  const OW = mode === 'relief' ? 1.6 : mode === 'bd' ? 3.4 : mode === 'ticket' ? 4 : 0;
  const flat = mode !== 'relief';
  const tone = (c) => (lum(c) > 0.55 ? '#ffffff' : lum(c) > 0.3 ? hatch() : '#111111');
  let hid = null;
  const hatch = () => { if (!hid) { hid = id(); defs.push(`<pattern id="${hid}" width="7" height="7" patternUnits="userSpaceOnUse"><rect width="7" height="7" fill="#fff"/><path d="M-1 8L8 -1M-1 1L1 -1M6 8L8 6" stroke="#111" stroke-width="1.6"/></pattern>`); } return `url(#${hid})`; };
  const B = {
    mode, OW, id, defs,
    line: (c) => (mode === 'bd' ? '#2b1a3f' : mode === 'ticket' ? '#111111' : dark(c, 0.42)),
    st: (c, k = 1) => (OW ? ` stroke="${B.line(c)}" stroke-width="${f(OW * k)}" stroke-linejoin="round" stroke-linecap="round"` : ''),
    fill: (c) => {
      if (mode === 'ticket') return tone(c);
      if (flat) return c;
      const i = id(); defs.push(`<linearGradient id="${i}" x1=".15" y1="0" x2=".85" y2="1"><stop offset="0" stop-color="${light(c, 0.24)}"/><stop offset=".55" stop-color="${c}"/><stop offset="1" stop-color="${dark(c, 0.12)}"/></linearGradient>`); return `url(#${i})`;
    },
    clip: (d) => { const i = id(); defs.push(`<clipPath id="${i}"><path d="${d}"/></clipPath>`); return i; },
    /** Volume : couleur, plan d'ombre à droite et en bas, reflet à gauche, contour. `inner` est dessiné dans la forme. */
    vol: (d, c, o = {}) => {
      const { dx = 8, dy = 5, inner = '', fill = null } = o;
      const main = fill || B.fill(c);
      if (mode === 'ticket') return `<g clip-path="url(#${B.clip(d)})"><path d="${d}" fill="${main}"/>${inner}</g><path d="${d}" fill="none"${B.st(c)}/>`;
      // L'ombre est tracée sur le bord droit/bas ; le reflet sur le bord gauche/haut.
      const rim = mode === 'relief' ? `<path d="${d}" fill="none" stroke="${light(c, 0.75)}" stroke-opacity=".5" stroke-width="3" transform="translate(3 3)"/>` : '';
      const k = B.clip(d);
      const sh = mode !== 'papier' ? `<path d="${d}" fill="none" stroke="${dark(c, 0.3)}" stroke-opacity="${mode === 'bd' ? 0.55 : 0.34}" stroke-width="${f(dx * 2)}" transform="translate(${f(dx * 0.7)} ${f(dy * 0.7)})"/>` : '';
      const cut = mode === 'papier' ? `<path d="${d}" fill="#1a0a33" fill-opacity=".22" transform="translate(2.5 4)"/>` : '';
      return `${cut}<path d="${d}" fill="${main}"${B.st(c)}/><g clip-path="url(#${k})">${inner}${sh ? `<g clip-path="url(#${B.half()})">${sh}</g>` : ''}${rim}</g>${OW ? `<path d="${d}" fill="none"${B.st(c)}/>` : ''}`;
    },
    half: () => B._h || (B._h = B.clip('M-600 -600H1200V1400H-600Z')),
    /** Bras ou jambe : une courbe épaisse avec ombre et reflet. */
    limb: (q, w, c, o = {}) => {
      const { a = 0, b = 1, cap = 'round', over = '' } = o; const d = curve(q, a, b);
      const s = (col, sw, extra = '') => `<path d="${d}" fill="none" stroke="${col}" stroke-width="${f(sw)}" stroke-linecap="${cap}"${extra}/>`;
      if (mode === 'ticket') return s('#111', w + OW * 2 - 1) + s(tone(c), w - 2);
      let r = '';
      if (mode === 'papier') r += s('#1a0a33', w, ' stroke-opacity=".2" transform="translate(2.5 4)"');
      if (OW) r += s(B.line(c), w + OW * 2);
      r += s(flat && mode === 'papier' ? c : dark(c, mode === 'bd' ? 0.24 : 0.17), w);
      if (mode !== 'papier') { r += s(c, w * 0.72, ` transform="translate(${f(-w * 0.13)} 0)"`); if (mode === 'relief') r += s(light(c, 0.6), w * 0.16, ` stroke-opacity=".5" transform="translate(${f(-w * 0.28)} 0)"`); }
      return r + over;
    },
    thin: (d, c, w, extra = '') => `<path d="${d}" fill="none" stroke="${mode === 'ticket' ? '#111' : c}" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round" ${extra}/>`,
    plain: (d, c, extra = '') => `<path d="${d}" fill="${mode === 'ticket' ? tone(c) : c}" ${extra}/>`,
  };
  return B;
}
// Morceau [a,b] d'une courbe quadratique
function pt(q, t) { const u = 1 - t; return [u * u * q[0] + 2 * u * t * q[2] + t * t * q[4], u * u * q[1] + 2 * u * t * q[3] + t * t * q[5]]; }
function curve(q, a = 0, b = 1) {
  const A = pt(q, a), Z = pt(q, b);
  const cx = (1 - a) * (1 - b) * q[0] + ((1 - a) * b + a * (1 - b)) * q[2] + a * b * q[4];
  const cy = (1 - a) * (1 - b) * q[1] + ((1 - a) * b + a * (1 - b)) * q[3] + a * b * q[5];
  return `M${f(A[0])} ${f(A[1])}Q${f(cx)} ${f(cy)} ${f(Z[0])} ${f(Z[1])}`;
}
const ci = (x, y, r, ry = r) => `M${f(x - r)} ${f(y)}a${f(r)} ${f(ry)} 0 1 0 ${f(r * 2)} 0a${f(r)} ${f(ry)} 0 1 0 ${f(-r * 2)} 0Z`;
const caps = (x, y1, y2, w, dx = 0) => `M${f(x - w / 2)} ${f(y1)}Q${f(x)} ${f(y1 - w / 2)} ${f(x + w / 2)} ${f(y1)}L${f(x + dx + w / 2.4)} ${f(y2)}Q${f(x + dx)} ${f(y2 + w * 0.8)} ${f(x + dx - w / 2.4)} ${f(y2)}Z`;
const star = (x, y, r, k = 0.48) => { let d = ''; for (let i = 0; i < 10; i++) { const a = -Math.PI / 2 + i * Math.PI / 5, R = i % 2 ? r * k : r; d += `${i ? 'L' : 'M'}${f(x + Math.cos(a) * R)} ${f(y + Math.sin(a) * R)}`; } return d + 'Z'; };
const heart = (x, y, r) => `M${f(x)} ${f(y + r)}C${f(x - r * 1.7)} ${f(y - r * 0.1)} ${f(x - r * 0.8)} ${f(y - r * 1.2)} ${f(x)} ${f(y - r * 0.35)}C${f(x + r * 0.8)} ${f(y - r * 1.2)} ${f(x + r * 1.7)} ${f(y - r * 0.1)} ${f(x)} ${f(y + r)}Z`;
const rrect = (x, y, w, h, r) => `M${f(x + r)} ${f(y)}h${f(w - 2 * r)}q${r} 0 ${r} ${r}v${f(h - 2 * r)}q0 ${r} ${-r} ${r}h${f(-(w - 2 * r))}q${-r} 0 ${-r} ${-r}v${f(-(h - 2 * r))}q0 ${-r} ${r} ${-r}Z`;

function patternFill(B, kind, c, c2, y, stroke) {
  if (kind === 'uni' || B.mode === 'ticket' || (stroke && kind === 'bicolore')) return '';
  if (kind === 'bicolore') return `<rect x="-50" y="${f(y + 62)}" width="500" height="400" fill="${c2}"/>`;
  const i = B.id(); const t = {
    rayures: [20, 20, `<rect width="20" height="9" fill="${c2}"/>`],
    pois: [24, 24, `<circle cx="6" cy="6" r="4.2" fill="${c2}"/><circle cx="18" cy="18" r="4.2" fill="${c2}"/>`],
    carreaux: [26, 26, `<rect width="26" height="9" fill="${c2}" fill-opacity=".6"/><rect width="9" height="26" fill="${c2}" fill-opacity=".6"/>`],
    etoiles: [30, 30, `<path d="${star(8, 9, 6)}${star(23, 24, 6)}" fill="${c2}"/>`],
    coeurs: [28, 28, `<path d="${heart(8, 8, 5)}${heart(22, 22, 5)}" fill="${c2}"/>`],
    zigzag: [24, 22, `<path d="M0 14L12 4L24 14" fill="none" stroke="${c2}" stroke-width="5"/>`],
  }[kind];
  B.defs.push(`<pattern id="${i}" width="${t[0]}" height="${t[1]}" patternUnits="userSpaceOnUse">${t[2]}</pattern>`);
  return stroke ? `<path d="${stroke.d}" fill="none" stroke="url(#${i})" stroke-width="${f(stroke.w)}"/>` : `<rect x="-50" y="0" width="500" height="700" fill="url(#${i})"/>`;
}

// ------------------------------------------------------------------ Corps
const BUILD = { fin: [42, 35, 37, 18, 25], moyen: [48, 41, 42, 21, 29], costaud: [57, 47, 46, 25, 33], rond: [53, 56, 53, 25, 34] };
const SIZE = { petit: [102, 102, 1.08], moyen: [130, 114, 1], grand: [158, 126, 0.93] };
const FEET = 606, CX = 200;
function frame(c) {
  const [sw, ww, hw, aw, lw] = BUILD[c.build], [leg, tor, hs] = SIZE[c.size];
  const hip = FEET - 12 - leg, y0 = hip - tor, hy = y0 - 6 - 74 * hs;
  return { sw, ww, hw, aw, lw, leg, hip, y0, hy, hs };
}
function torso(F, o = {}) {
  const { e = 0, b = 0, fl = 0, nd = 13, nw = 18 } = o; const { sw, ww, hw, hip, y0 } = F; const yb = hip + b, ym = y0 + (hip - y0) * 0.68;
  const side = (s) => [CX + s * (sw + e), CX + s * (ww + e), CX + s * (hw + e + fl)];
  const [l1, l2, l3] = side(-1), [r1, r2, r3] = side(1);
  return `M${CX - nw} ${f(y0 - 3)}Q${f(CX - sw * 0.8)} ${f(y0)} ${f(l1)} ${f(y0 + 21)}C${f(l1 + 1)} ${f(y0 + 48)} ${f(l2)} ${f(ym - 22)} ${f(l2)} ${f(ym)}L${f(l3)} ${f(yb)}Q${CX} ${f(yb + 9)} ${f(r3)} ${f(yb)}L${f(r2)} ${f(ym)}C${f(r2)} ${f(ym - 22)} ${f(r1 - 1)} ${f(y0 + 48)} ${f(r1)} ${f(y0 + 21)}Q${f(CX + sw * 0.8)} ${f(y0)} ${CX + nw} ${f(y0 - 3)}Q${CX} ${f(y0 + nd * 2)} ${CX - nw} ${f(y0 - 3)}Z`;
}
function armCurve(F, s, pose) {
  const { sw, hw, y0, hip } = F, sx = CX + s * (sw - 5), sy = y0 + 20;
  const up = pose === 'joie' || (pose === 'coucou' && s === 1);
  if (up) return [sx, sy, CX + s * (sw + 64), y0 + 46, CX + s * (sw + 53), y0 - 34];
  if (pose === 'hanches') return [sx, sy, CX + s * (sw + 62), y0 + 66, CX + s * (hw + 5), hip - 12];
  return [sx, sy, CX + s * (sw + 17), y0 + 58, CX + s * (sw + 15), hip + 8];
}
const LONG = { chemise: 0.93, sweat: 0.93, pull: 0.94, veste: 0.93, blouson: 0.93, djellaba: 0.86, caftan: 0.84, heros: 0.95, etoilee: 0.93 };
const SHORT = { tshirt: 0.4, polo: 0.4, robe: 0.3, robelongue: 0.36, salopette: 0.4 };
const isDress = (t) => ['robe', 'robelongue', 'djellaba', 'caftan'].includes(t);

function arms(B, c, F, back) {
  let r = '';
  for (const s of [-1, 1]) {
    const q = armCurve(F, s, c.pose), up = q[5] < F.y0, h = [q[4], q[5]], w = F.aw;
    let g = B.limb(q, w, c.skin);
    // Main : paume, doigts si le bras est levé, pouce
    const R = w * 0.6; let hand = '';
    if (up) for (let i = 0; i < 4; i++) hand += caps(h[0] - R * 0.78 + i * R * 0.52, h[1] - R * (1.35 + (i === 1 || i === 2 ? 0.28 : 0)), h[1], R * 0.5);
    const palm = ci(h[0], h[1], R * 1.02, R * 1.12), thumb = ci(h[0] - s * R * (up ? 1.05 : 0.7), h[1] + (up ? -R * 0.1 : -R * 0.35), R * 0.42, R * 0.62);
    const hd = (up ? hand : '') + thumb;
    g += (B.OW ? `<path d="${hd}${palm}" fill="none"${B.st(c.skin, 2)}/>` : '') + `<path d="${hd}${palm}" fill="${B.mode === 'ticket' ? '#fff' : B.mode === 'relief' ? light(c.skin, 0.06) : c.skin}"/>`;
    if (B.mode === 'relief') g += `<path d="${ci(h[0] - R * 0.2, h[1] - R * 0.2, R * 0.55)}" fill="${light(c.skin, 0.4)}" fill-opacity=".45"/>`;
    if (c.hand === 'montre' && s === -1) { const p = pt(q, 0.86); g += B.limb(q, w + 3, c.handColor, { a: 0.82, b: 0.9, cap: 'butt' }) + B.vol(ci(p[0], p[1], 7.5), '#ffffff', { dx: 2, dy: 1 }) + B.thin(`M${f(p[0])} ${f(p[1] - 4)}V${f(p[1])}H${f(p[0] + 3)}`, '#2b1a3f', 1.6); }
    if (c.hand === 'bracelet') for (const [t, col] of [[0.8, c.handColor], [0.86, dark(c.handColor, 0.25)]]) g += B.limb(q, w + 3, col, { a: t, b: t + 0.035, cap: 'butt' });
    const sl = LONG[c.top] || SHORT[c.top];
    if (sl) {
      const wide = { djellaba: 13, caftan: 12, sweat: 10, blouson: 11, pull: 9 }[c.top] || 7;
      const col = c.top === 'salopette' ? c.topColor2 : c.top === 'blouson' ? c.topColor2 : c.topColor;
      g += B.limb(q, w + wide, col, { b: sl, cap: 'butt' }) + B.limb(q, w + wide, col, { b: 0.05 });
      if (!['salopette', 'blouson', 'heros'].includes(c.top)) g += patternFill(B, c.top === 'etoilee' ? 'etoiles' : c.pattern, col, c.topColor2, 0, { d: curve(q, 0.06, sl), w: w + wide - 2 });
      if (['sweat', 'blouson', 'pull'].includes(c.top)) g += B.limb(q, w + wide - 2, dark(col, 0.14), { a: sl - 0.07, b: sl, cap: 'butt' });
      if (['djellaba', 'caftan', 'polo'].includes(c.top)) g += B.limb(q, w + wide, c.topColor2, { a: sl - 0.05, b: sl, cap: 'butt' });
      if (['heros', 'etoilee'].includes(c.top)) g += B.limb(q, w + 10, c.top === 'heros' ? c.topColor2 : '#ffd166', { a: c.top === 'heros' ? 0.7 : 0.84, b: 0.95, cap: 'butt' });
    }
    r += g;
  }
  return back ? r : r;
}
function legs(B, c, F) {
  const { hw, lw, hip } = F, lx = hw - lw / 2 + 1; let r = ''; const dress = isDress(c.top), bt = dress ? 'nu' : c.top === 'salopette' ? 'salopette' : c.bottom, col = c.top === 'salopette' ? c.topColor : c.bottomColor;
  for (const s of [-1, 1]) {
    const q = [CX + s * lx, hip, CX + s * (lx + 1), hip + F.leg / 2, CX + s * (lx + 2), FEET - 14];
    r += B.limb(q, lw, c.skin);
    if (['baskets', 'montantes', 'bottines'].includes(c.shoes)) r += B.limb(q, lw + 1, '#ffffff', { a: 0.86, b: 1, cap: 'butt' });
    const end = { pantalon: 0.98, jean: 0.98, salopette: 0.96, jogging: 0.93, short: 0.36, bermuda: 0.55, legging: 0.93 }[bt];
    if (end) {
      const w = lw + ({ legging: 3, short: 11, bermuda: 9, jogging: 9 }[bt] || 7);
      r += B.limb(q, w, col, { b: end, cap: 'butt' });
      if (bt === 'jogging') r += B.limb(q, w - 4, dark(col, 0.18), { a: 0.87, b: 0.94, cap: 'butt' }) + B.thin(curve(q.map((v, i) => (i % 2 ? v : v + s * (w / 2 - 5))), 0.06, 0.85), light(col, 0.75), 3);
      if (['jean', 'salopette'].includes(bt)) r += B.limb(q, w + 1, light(col, 0.28), { a: end - 0.07, b: end, cap: 'butt' });
      if (bt === 'jean' && B.mode === 'relief') r += `<ellipse cx="${f(CX + s * lx - 2)}" cy="${f(hip + F.leg * 0.45)}" rx="7" ry="16" fill="#fff" fill-opacity=".16"/>`;
    }
    r += shoe(B, c, F, s, CX + s * (lx + 2));
  }
  if (!['nu', 'jupe', 'jupelongue'].includes(bt)) {
    const e = bt === 'legging' ? 1 : 4, d = `M${f(CX - hw - e)} ${f(hip - 16)}H${f(CX + hw + e)}L${f(CX + hw + e + 1)} ${f(hip + 12)}Q${CX} ${f(hip + 27)} ${f(CX - hw - e - 1)} ${f(hip + 12)}Z`;
    r += `<path d="${d}" fill="${B.mode === 'ticket' ? (lum(col) > 0.4 ? '#fff' : '#111') : col}"/>` + B.thin(`M${CX} ${hip}V${f(hip + 19)}`, dark(col, 0.4), 2);
    if (['jean', 'pantalon', 'bermuda'].includes(bt)) for (const s of [-1, 1]) r += B.thin(`M${f(CX + s * (hw - 14))} ${hip}Q${f(CX + s * (hw - 12))} ${f(hip + 11)} ${f(CX + s * (hw + 1))} ${f(hip + 12)}`, bt === 'jean' ? '#ffb94a' : dark(col, 0.35), 1.6);
  }
  if (bt === 'jupe' || bt === 'jupelongue') r += skirt(B, F, hip - 16, hip + F.leg * (bt === 'jupe' ? 0.38 : 0.78), bt === 'jupe' ? 25 : 28, col, '', 3);
  return r;
}
function skirt(B, F, yt, yb, fl, col, inner, e = 0, tw = null) {
  const a = (tw || F.hw) + e, z = F.hw + fl, n = 5; let hem = '';
  for (let i = 0; i < n; i++) { const x1 = CX + z - (i + 1) * (2 * z / n), xm = CX + z - (i + 0.5) * (2 * z / n); hem += `Q${f(xm)} ${f(yb + 13)} ${f(x1)} ${f(yb + (i === n - 1 ? 0 : 4))}`; }
  const d = `M${f(CX - a)} ${f(yt)}H${f(CX + a)}Q${f(CX + a + 5)} ${f(yt + (yb - yt) * 0.4)} ${f(CX + z)} ${f(yb)}${hem}Q${f(CX - a - 5)} ${f(yt + (yb - yt) * 0.4)} ${f(CX - a)} ${f(yt)}Z`;
  let folds = ''; for (const k of [-0.6, -0.2, 0.2, 0.6]) folds += B.thin(`M${f(CX + k * a)} ${f(yt + (yb - yt) * 0.25)}L${f(CX + k * z)} ${f(yb + 6)}`, dark(col, 0.35), 2.4, 'stroke-opacity=".38"');
  return B.vol(d, col, { inner: inner + folds, dx: 10, dy: 3 });
}
function shoe(B, c, F, s, x) {
  const y = FEET - 14, w = F.lw * 0.5 + 9, col = c.shoesColor; let r = '';
  const body = (h) => `M${f(x - w)} ${f(y + 13)}C${f(x - w - 1)} ${f(y - h * 0.4)} ${f(x - w * 0.7)} ${f(y - h)} ${f(x)} ${f(y - h)}C${f(x + w * 0.7)} ${f(y - h)} ${f(x + w + 1)} ${f(y - h * 0.4)} ${f(x + w)} ${f(y + 13)}Z`;
  const sole = (cl, t = 7) => B.vol(rrect(x - w - 2, y + 9, w * 2 + 4, t, 3.4), cl, { dx: 2, dy: 1 });
  if (c.shoes === 'baskets' || c.shoes === 'montantes') {
    if (c.shoes === 'montantes') r += B.vol(rrect(x - F.lw / 2 - 4, y - 26, F.lw + 8, 30, 6), col, { dx: 4 });
    r += B.vol(body(12), col, { dx: 4, inner: B.plain(`M${f(x - w)} ${f(y + 14)}Q${f(x)} ${f(y - 4)} ${f(x + w)} ${f(y + 14)}Z`, '#ffffff') });
    for (const k of [0, 6]) r += B.thin(`M${f(x - 7)} ${f(y - 7 - (c.shoes === 'montantes' ? k * 1.6 : 0) + (c.shoes === 'baskets' ? k * 0.7 : 0))}h14`, '#ffffff', 2.6);
    r += sole('#ffffff');
  } else if (c.shoes === 'ballerines') r += B.vol(body(3), col, { dx: 4, inner: B.plain(ci(x, y - 3, w * 0.62, 7), c.skin) }) + B.vol(`M${f(x)} ${f(y + 5)}l-7 -4v8zM${f(x)} ${f(y + 5)}l7 -4v8z`, light(col, 0.3), { dx: 1, dy: 1 });
  else if (c.shoes === 'bottines' || c.shoes === 'bottes') { const h = c.shoes === 'bottes' ? 50 : 30; r += B.vol(rrect(x - F.lw / 2 - 5, y - h, F.lw + 10, h + 6, 6), col, { dx: 4 }) + B.vol(body(11), col, { dx: 4 }) + sole(dark(col, 0.5)); if (c.shoes === 'bottes') r += B.vol(rrect(x - F.lw / 2 - 8, y - h - 4, F.lw + 16, 12, 6), '#fff6ea', { dx: 3 }); }
  else if (c.shoes === 'babouches') r += B.vol(`M${f(x - w)} ${f(y + 14)}C${f(x - w)} ${f(y - 5)} ${f(x - 8)} ${f(y - 4)} ${f(x)} ${f(y + 1)}C${f(x + 8)} ${f(y - 4)} ${f(x + w)} ${f(y - 5)} ${f(x + w)} ${f(y + 14)}Z`, col, { dx: 4 }) + B.plain(star(x, y + 7, 4), light(col, 0.7));
  else { r += B.vol(body(4), c.skin, { dx: 3 }); for (const k of [-1, 5]) r += B.thin(`M${f(x - w + 1)} ${f(y + k)}Q${f(x)} ${f(y + k - 7)} ${f(x + w - 1)} ${f(y + k)}`, col, 6); r += sole(dark(col, 0.35), 6); }
  return r;
}

function emblem(B, c, x, y) {
  if (c.motif === 'non') return ''; const k = c.topColor2 === c.topColor ? light(c.topColor, 0.8) : c.topColor2;
  const d = {
    etoile: star(x, y, 17), coeur: heart(x, y, 14), eclair: `M${x + 4} ${y - 19}L${x - 12} ${y + 3}H${x - 1}L${x - 5} ${y + 19}L${x + 12} ${y - 5}H${x + 1}Z`,
    lune: `M${x + 7} ${y - 16}A17 17 0 1 0 ${x + 15} ${y + 9}A14 14 0 0 1 ${x + 7} ${y - 16}Z`,
    fusee: `M${x} ${y - 20}C${x + 11} ${y - 9} ${x + 9} ${y + 5} ${x + 7} ${y + 11}H${x - 7}C${x - 9} ${y + 5} ${x - 11} ${y - 9} ${x} ${y - 20}ZM${x - 8} ${y + 1}L${x - 15} ${y + 13}L${x - 7} ${y + 10}ZM${x + 8} ${y + 1}L${x + 15} ${y + 13}L${x + 7} ${y + 10}ZM${x - 4} ${y + 13}L${x} ${y + 22}L${x + 4} ${y + 13}Z`,
    f: `M${x - 9} ${y + 17}V${y - 17}H${x + 11}V${y - 9}H${x}V${y - 3}H${x + 8}V${y + 5}H${x}V${y + 17}Z`,
  }[c.motif];
  return B.vol(d, k, { dx: 3, dy: 2 }) + (c.motif === 'fusee' ? B.plain(ci(x, y - 4, 4), c.topColor) : '') + (c.motif === 'lune' ? B.plain(star(x + 9, y - 4, 5), k) : '');
}
function top(B, c, F, yaw, back) {
  const { y0, hip, sw, ww, hw } = F, col = c.topColor, c2 = c.topColor2, t = c.top, mx = f(CX + yaw * 9); let r = '';
  const pat = (y = y0) => patternFill(B, c.pattern, col, c2, y);
  const neckRib = (cl, nd = 13) => B.thin(`M${CX - 18} ${f(y0 - 3)}Q${CX} ${f(y0 + nd * 2)} ${CX + 18} ${f(y0 - 3)}`, cl, 5);
  if (t === 'tshirt' || t === 'polo' || t === 'pull' || t === 'chemise' || t === 'sweat') {
    const e = { tshirt: 2, polo: 2, chemise: 3, sweat: 6, pull: 5 }[t];
    if (t === 'sweat' && !back) r += B.vol(`M${CX - 37} ${f(y0 + 12)}C${CX - 45} ${f(y0 - 24)} ${CX + 45} ${f(y0 - 24)} ${CX + 37} ${f(y0 + 12)}Q${CX} ${f(y0 + 34)} ${CX - 37} ${f(y0 + 12)}Z`, dark(col, 0.14));
    r += B.vol(torso(F, { e, b: t === 'chemise' ? 12 : 6, nd: t === 'sweat' ? 12 : 12 }), col, { inner: pat(), dx: 10 });
    if (['sweat', 'pull'].includes(t)) r += B.vol(rrect(CX - hw - e, hip - 3, (hw + e) * 2, 13, 5), dark(col, 0.1), { dx: 3 });
    if (back) { if (t === 'sweat') r += B.vol(`M${CX - 36} ${f(y0 - 4)}H${CX + 36}Q${CX + 34} ${f(y0 + 46)} ${CX} ${f(y0 + 50)}Q${CX - 34} ${f(y0 + 46)} ${CX - 36} ${f(y0 - 4)}Z`, dark(col, 0.1)); return r; }
    if (t === 'tshirt') r += neckRib(dark(col, 0.18));
    if (t === 'pull') r += B.vol(`M${CX - 21} ${f(y0 - 9)}Q${CX} ${f(y0 + 13)} ${CX + 21} ${f(y0 - 9)}L${CX + 23} ${f(y0 + 3)}Q${CX} ${f(y0 + 27)} ${CX - 23} ${f(y0 + 3)}Z`, dark(col, 0.1), { dx: 3 });
    if (t === 'sweat') { r += neckRib(dark(col, 0.24), 12) + B.vol(`M${CX - 27} ${f(hip - 34)}H${CX + 27}L${CX + 35} ${f(hip - 5)}H${CX - 35}Z`, dark(col, 0.08), { dx: 4 }); for (const s of [-1, 1]) r += B.thin(`M${CX + s * 9} ${f(y0 + 10)}l${s * 2} 25`, '#ffffff', 3.4); }
    if (t === 'polo' || t === 'chemise') {
      const cc = t === 'polo' ? c2 : light(col, 0.35);
      r += B.thin(`M${mx} ${f(y0 + 14)}V${f(t === 'polo' ? y0 + 42 : hip + 14)}`, dark(col, 0.4), 2);
      for (let y = y0 + 22; y < (t === 'polo' ? y0 + 44 : hip + 6); y += 19) r += B.vol(ci(+mx, y, 3), '#ffffff', { dx: 1, dy: 1 });
      for (const s of [-1, 1]) r += B.vol(`M${CX + s * 18} ${f(y0 - 8)}L${CX + s * 1} ${f(y0 + 12)}L${CX + s * 15} ${f(y0 + 23)}L${CX + s * 28} ${f(y0 + 2)}Z`, cc, { dx: 3, dy: 2 });
    }
    r += emblem(B, c, t === 'chemise' || t === 'polo' ? CX - 22 : CX + Math.round(yaw * 9), Math.round(y0 + (t === 'chemise' || t === 'polo' ? 52 : t === 'sweat' ? 53 : 56)));
  } else if (t === 'debardeur') {
    const d = `M${CX - 30} ${f(y0 - 2)}Q${CX - 30} ${f(y0 + 30)} ${f(CX - sw + 1)} ${f(y0 + 40)}L${f(CX - ww - 2)} ${f(y0 + 74)}L${f(CX - hw - 3)} ${f(hip + 6)}Q${CX} ${f(hip + 14)} ${f(CX + hw + 3)} ${f(hip + 6)}L${f(CX + ww + 2)} ${f(y0 + 74)}L${f(CX + sw - 1)} ${f(y0 + 40)}Q${CX + 30} ${f(y0 + 30)} ${CX + 30} ${f(y0 - 2)}L${CX + 18} ${f(y0 - 3)}Q${CX} ${f(y0 + 38)} ${CX - 18} ${f(y0 - 3)}Z`;
    r += B.vol(d, col, { inner: pat(), dx: 9 }) + (back ? '' : emblem(B, c, CX + Math.round(yaw * 9), Math.round(y0 + 60)));
  } else if (t === 'veste' || t === 'blouson') {
    r += B.vol(torso(F, { e: 2, b: 4 }), c2, { inner: '', dx: 8 });
    if (!back) { r += neckRib(dark(c2, 0.2)); r += emblem(B, { ...c, topColor2: col, topColor: c2 }, CX, Math.round(y0 + 56)); }
    const jc = col, long = t === 'veste' ? 14 : 4;
    if (back) return r + B.vol(torso(F, { e: 6, b: long, nd: 0 }), jc, { inner: pat() });
    for (const s of [-1, 1]) {
      const X = (v) => f(CX + s * v), d = `M${X(17)} ${f(y0 - 5)}Q${X(sw * 0.8)} ${f(y0 - 1)} ${X(sw + 6)} ${f(y0 + 20)}C${X(sw + 5)} ${f(y0 + 50)} ${X(ww + 7)} ${f(y0 + 60)} ${X(ww + 7)} ${f(y0 + 78)}L${X(hw + 8)} ${f(hip + long)}L${X(17)} ${f(hip + long + 5)}Q${X(26)} ${f(y0 + 60)} ${X(17)} ${f(y0 - 5)}Z`;
      r += B.vol(d, jc, { inner: pat(), dx: 7 });
      if (t === 'veste') r += B.vol(`M${X(17)} ${f(y0 - 6)}L${X(33)} ${f(y0 + 2)}L${X(32)} ${f(y0 + 30)}L${X(20)} ${f(y0 + 40)}Z`, dark(jc, 0.14), { dx: 3 }) + B.thin(`M${X(33)} ${f(hip - 16)}H${X(47)}`, dark(jc, 0.45), 3);
      else r += B.vol(`M${X(23)} ${f(hip - 4)}L${X(hw + 8)} ${f(hip - 8)}V${f(hip + 6)}L${X(18)} ${f(hip + 10)}Z`, dark(jc, 0.25), { dx: 2 }) + B.vol(`M${X(16)} ${f(y0 - 9)}Q${X(28)} ${f(y0 - 6)} ${X(31)} ${f(y0 + 4)}L${X(21)} ${f(y0 + 16)}Z`, dark(jc, 0.25), { dx: 2 });
    }
  } else if (t === 'robe' || t === 'robelongue') {
    const w = y0 + (hip - y0) * 0.66;
    r += skirt(B, F, w, hip + F.leg * (t === 'robe' ? 0.36 : 0.84), t === 'robe' ? 34 : 32, col, pat(), 2, ww) + B.vol(torso({ ...F, hw: ww }, { e: 1, b: w - hip + 4 }), col, { inner: pat() });
    r += B.vol(rrect(CX - ww - 2, w - 5, ww * 2 + 4, 11, 5), c2, { dx: 3 });
    if (!back) r += B.vol(`M${CX} ${f(w)}l-13 -8v16zM${CX} ${f(w)}l13 -8v16z`, c2, { dx: 2 }) + neckRib(c2) + emblem(B, c, CX, Math.round(y0 + 44));
  } else if (t === 'salopette') {
    r += B.vol(torso(F, { e: 2, b: 0 }), c2, { inner: '' }) + (back ? '' : neckRib(dark(c2, 0.2)));
    const wy = hip - 26; for (const s of [-1, 1]) r += B.limb([CX + s * 30, y0 - 1, CX + s * 30, y0 + 25, CX + s * 23, y0 + 44], 10, col, { cap: 'butt' });
    r += B.vol(`M${CX - 29} ${f(y0 + 40)}H${CX + 29}L${CX + 32} ${f(wy)}L${f(CX + hw + 4)} ${f(wy + 5)}V${f(hip + 9)}H${f(CX - hw - 4)}V${f(wy + 5)}L${CX - 32} ${f(wy)}Z`, col, { inner: patternFill(B, c.pattern === 'bicolore' ? 'uni' : c.pattern, col, light(col, 0.5), y0) });
    if (!back) { r += B.vol(rrect(CX - 15, y0 + 51, 30, 21, 5), light(col, 0.14), { dx: 3 }); for (const s of [-1, 1]) r += B.vol(ci(CX + s * 23, y0 + 46, 4.5), '#ffd166', { dx: 1, dy: 1 }); if (c.motif !== 'non') r += emblem(B, { ...c, topColor2: c2 }, CX, Math.round(y0 + 62)).replace(/^/, ''); }
  } else if (t === 'djellaba' || t === 'caftan') {
    const yb = hip + F.leg * 0.86, fl = t === 'caftan' ? 34 : 20, e = 6;
    const d = `M${CX - 18} ${f(y0 - 3)}Q${f(CX - sw * 0.8)} ${f(y0)} ${f(CX - sw - e)} ${f(y0 + 21)}C${f(CX - sw - e)} ${f(y0 + 60)} ${f(CX - ww - e - 4)} ${f(hip)} ${f(CX - hw - fl)} ${f(yb)}Q${CX} ${f(yb + 14)} ${f(CX + hw + fl)} ${f(yb)}C${f(CX + ww + e + 4)} ${f(hip)} ${f(CX + sw + e)} ${f(y0 + 60)} ${f(CX + sw + e)} ${f(y0 + 21)}Q${f(CX + sw * 0.8)} ${f(y0)} ${CX + 18} ${f(y0 - 3)}Q${CX} ${f(y0 + 26)} ${CX - 18} ${f(y0 - 3)}Z`;
    r += B.vol(d, col, { inner: pat() + B.thin(`M${f(CX - hw - fl)} ${f(yb - 7)}Q${CX} ${f(yb + 8)} ${f(CX + hw + fl)} ${f(yb - 7)}`, c2, 6), dx: 12 });
    if (back) return r + (t === 'djellaba' ? B.vol(`M${CX - 34} ${f(y0 - 4)}H${CX + 34}L${CX} ${f(y0 + 70)}Z`, dark(col, 0.08)) : '');
    r += B.thin(`M${mx} ${f(y0 + 14)}V${f(t === 'caftan' ? yb + 5 : hip)}`, c2, 5) + neckRib(c2);
    for (let y = y0 + 22; y < hip - 6; y += 11) r += B.plain(ci(+mx, y, 3.6), light(c2, 0.45));
    if (t === 'caftan') { const w = y0 + (hip - y0) * 0.7; r += B.vol(rrect(CX - ww - 8, w - 7, ww * 2 + 16, 15, 5), c2, { dx: 3 }) + B.vol(ci(CX, w, 8), light(c2, 0.5), { dx: 2 }); for (const s of [-1, 1]) r += B.thin(`M${CX + s * 9} ${f(y0 + 26)}q${s * 15} 8 0 17q${s * 15} 8 0 17`, c2, 3); }
    else r += emblem(B, { ...c }, CX - 26, Math.round(y0 + 48));
  } else if (t === 'etoilee') {
    // Tenue du niveau 10 : tunique parsemée d'étoiles, col, ceinture et ourlet dorés.
    const g = '#ffd166', e = 5;
    r += B.vol(torso(F, { e, b: 26, fl: 9 }), col, { inner: patternFill(B, 'etoiles', col, c2, y0) + B.thin(`M${f(CX - hw - 30)} ${f(hip + 18)}Q${CX} ${f(hip + 27)} ${f(CX + hw + 30)} ${f(hip + 18)}`, g, 7), dx: 11 });
    r += B.vol(rrect(CX - ww - 7, hip - 32, ww * 2 + 14, 13, 5), g, { dx: 3 });
    if (back) return r;
    r += neckRib(g) + B.vol(star(CX, hip - 25, 14), light(g, 0.45), { dx: 2 }) + B.vol(star(CX, y0 + 45, 20), g, { dx: 3 });
  } else if (t === 'heros') {
    r += B.vol(torso(F, { e: 2, b: 4 }), col, { inner: pat(), dx: 11 }) + B.vol(rrect(CX - hw - 4, hip - 6, hw * 2 + 8, 13, 5), c2, { dx: 3 });
    if (!back) r += B.vol(ci(CX, hip, 9), '#ffd166', { dx: 2 }) + neckRib(c2) + (c.motif === 'non' ? '' : B.vol(`M${CX - 27} ${f(y0 + 34)}Q${CX} ${f(y0 + 24)} ${CX + 27} ${f(y0 + 34)}Q${CX + 24} ${f(y0 + 70)} ${CX} ${f(y0 + 84)}Q${CX - 24} ${f(y0 + 70)} ${CX - 27} ${f(y0 + 34)}Z`, light(c2, 0.55), { dx: 4 }) + emblem(B, { ...c, topColor2: col }, CX, Math.round(y0 + 53)));
  }
  return r;
}

// ------------------------------------------------------------------ Tête (repère local : centre du visage en 0,0)
const FACE = { rond: [77, 74, 1.02, 0.66], ovale: [71, 78, 0.98, 0.46], carre: [75, 74, 1.05, 0.92], long: [67, 86, 1, 0.6], coeur: [77, 76, 0.92, 0.42], joufflu: [79, 72, 1.16, 0.74] };
const chinOf = (c) => FACE[c.face][1];
function headPath(c) { const [w, b, k, j] = FACE[c.face]; return `M0 -88C${f(w * 0.72)} -88 ${w} -46 ${w} -4C${f(w * k)} ${f(b * 0.5)} ${f(w * j)} ${b} 0 ${b}C${f(-w * j)} ${b} ${f(-w * k)} ${f(b * 0.5)} ${-w} -4C${-w} -46 ${f(-w * 0.72)} -88 0 -88Z`; }

const EYE = { rond: [15, 17, 14, 0, 0], amande: [18, 14, 11, -3, 5], grand: [18, 20, 16, 0, 0], etire: [18, 11, 8, -2, 3], doux: [17, 13, 13, 2, -4], malin: [17, 12, 13, -4, 7] };
function eye(B, c, s, x) {
  const k = { s: 0.82, m: 1, l: 1.16, xl: 1.32 }[c.eyeSize], ink = B.mode === 'ticket' ? '#111' : '#2a1826';
  if (c.eyes === 'rieur' || (c.eyes === 'clin' && s === 1)) return B.thin(`M${f(x - 16 * k)} 12Q${f(x)} ${f(-14 * k + 4)} ${f(x + 16 * k)} 12`, ink, 5.4) + (c.lashes === 'oui' ? B.thin(`M${f(x + s * 16 * k)} 10l${s * 7} -6M${f(x + s * 12 * k)} 3l${s * 6} -7`, ink, 2.8) : '');
  const [rx, up, dn, inn, out] = EYE[c.eyes] || EYE.rond, X = (v) => f(x + s * v * k), Y = (v) => f(6 + v * k);
  // Coin intérieur (vers le nez) puis coin extérieur
  const topL = `M${X(-rx)} ${Y(-inn)}C${X(-rx * 0.62)} ${Y(-up * 1.28)} ${X(rx * 0.62)} ${Y(-up * 1.28 - out * 0.3)} ${X(rx)} ${Y(-out)}`;
  const d = `${topL}C${X(rx * 0.7)} ${Y(dn * 1.22)} ${X(-rx * 0.7)} ${Y(dn * 1.22)} ${X(-rx)} ${Y(-inn)}Z`;
  const R = Math.min(rx * 0.72, 11.5) * k, iy = 6 - (up - dn) * 0.18 * k; let r = '';
  const iris = B.mode === 'ticket' ? '#111' : (() => { if (B.mode !== 'relief') return c.eyeColor; const i = B.id(); B.defs.push(`<radialGradient id="${i}" cx=".5" cy=".75" r=".75"><stop offset="0" stop-color="${light(c.eyeColor, 0.42)}"/><stop offset=".6" stop-color="${c.eyeColor}"/><stop offset="1" stop-color="${dark(c.eyeColor, 0.5)}"/></radialGradient>`); return `url(#${i})`; })();
  r += `<path d="${d}" fill="#fff"/><g clip-path="url(#${B.clip(d)})"><circle cx="${f(x)}" cy="${f(iy)}" r="${f(R)}" fill="${iris}"/>${B.mode === 'bd' ? `<circle cx="${f(x)}" cy="${f(iy)}" r="${f(R)}" fill="none" stroke="#2b1a3f" stroke-width="2"/>` : ''}<circle cx="${f(x)}" cy="${f(iy)}" r="${f(R * 0.5)}" fill="#160d18"/>${B.mode === 'ticket' ? '' : `<path d="${topL}" fill="none" stroke="#43305a" stroke-opacity=".28" stroke-width="${f(9 * k)}"/>`}</g>`;
  r += `<circle cx="${f(x - R * 0.36)}" cy="${f(iy - R * 0.42)}" r="${f(R * 0.32)}" fill="#fff"/><circle cx="${f(x + R * 0.38)}" cy="${f(iy + R * 0.4)}" r="${f(R * 0.15)}" fill="#fff" fill-opacity=".85"/>`;
  r += B.thin(topL, ink, c.lashes === 'oui' ? 4.6 : 3.6) + B.thin(`M${X(-rx * 0.5)} ${Y(dn * 0.98)}Q${X(0)} ${Y(dn * 1.12)} ${X(rx * 0.6)} ${Y(dn * 0.84)}`, dark(c.skin, 0.4), 1.4, 'stroke-opacity=".6"');
  if (c.lashes === 'oui') r += B.thin(`M${X(rx * 0.98)} ${Y(-out)}l${s * 8} -5M${X(rx * 0.74)} ${Y(-out - up * 0.55)}l${s * 7} -7M${X(rx * 0.38)} ${Y(-out * 0.6 - up * 0.88)}l${s * 4} -7`, ink, 2.6);
  return r;
}
function brow(B, c, s, x) {
  const base = c.hair === 'chauve' ? '#4a2d1f' : P.fun.includes(c.hairColor) ? dark(c.hairColor, 0.35) : dark(c.hairColor, 0.12);
  const col = lum(base) > 0.72 ? '#b89a6a' : lum(base) < 0.13 && lum(c.skin) < 0.24 ? '#0d090c' : base, X = (v) => f(x + s * v);
  const [d, w] = { arc: [`M${X(-15)} -25Q${X(2)} -38 ${X(18)} -24`, 5], droit: [`M${X(-16)} -27L${X(17)} -28`, 5.4], epais: [`M${X(-16)} -26Q${X(4)} -36 ${X(19)} -25`, 9], fin: [`M${X(-15)} -26Q${X(4)} -37 ${X(18)} -25`, 2.8], malin: [`M${X(-15)} -20Q${X(4)} -33 ${X(18)} -30`, 6], doux: [`M${X(-15)} -31Q${X(4)} -35 ${X(18)} -23`, 4.6], leve: [`M${X(-15)} -34Q${X(2)} -48 ${X(18)} -34`, 5] }[c.brows];
  return B.thin(d, col, w);
}
function nose(B, c) {
  const s = dark(c.skin, lum(c.skin) < 0.3 ? 0.55 : 0.34), l = light(c.skin, 0.6), hi = (x, y, r) => (B.mode === 'relief' ? `<ellipse cx="${x}" cy="${y}" rx="${r}" ry="${r * 0.7}" fill="${l}" fill-opacity=".7"/>` : '');
  return {
    bouton: B.thin('M-7 32Q0 39 7 32', s, 3.4) + hi(-1, 26, 4), rond: B.plain(ci(0, 29, 10, 8), dark(c.skin, 0.1)) + B.thin('M-10 30Q-9 38 0 37Q9 38 10 30', s, 2.8) + hi(-3, 26, 4.5),
    pointu: B.thin('M3 12Q10 27 7 31Q3 34 -5 32', s, 3.2) + hi(0, 25, 3), large: B.thin('M-14 30Q-14 37 -7 35Q0 40 7 35Q14 37 14 30', s, 3.2) + hi(-1, 27, 5.5),
    long: B.thin('M4 4Q7 20 9 31Q6 38 -6 35', s, 3.2) + hi(0, 28, 3.4), point: B.plain(ci(-3.6, 31, 1.7) + ci(3.6, 31, 1.7), s),
  }[c.nose];
}
function mouth(B, c) {
  const lip = c.lips === 'auto' ? mix(c.skin, '#b03a48', lum(c.skin) < 0.35 ? 0.42 : 0.55) : c.lips, ink = B.mode === 'ticket' ? '#111' : dark(lip, 0.5), inside = B.mode === 'ticket' ? '#111' : '#7b2036', own = c.lips !== 'auto';
  const open = (d, teeth, tongue, ex = '') => `<path d="${d}" fill="${inside}"/><g clip-path="url(#${B.clip(d)})">${tongue ? `<ellipse cx="0" cy="${tongue}" rx="14" ry="9" fill="${B.mode === 'ticket' ? '#fff' : '#f0708a'}"/>` : ''}${teeth ? `<path d="${teeth}" fill="#fff"/>` : ''}${ex}</g>` + B.thin(d, own ? lip : ink, own ? 4.2 : 2.8);
  return {
    sourire: B.thin('M-19 49Q0 64 19 49', own ? lip : ink, own ? 5.5 : 4) + B.thin('M-22 47l4 4M22 47l-4 4', ink, 2.6),
    dents: open('M-25 46Q0 51 25 46Q21 67 0 67Q-21 67 -25 46Z', 'M-30 40H30V56Q0 60 -30 56Z', 0, B.thin('M-9 48V57M0 49V58M9 48V57', '#d8cfe0', 1.2)),
    rire: open('M-23 44Q0 49 23 44Q22 70 0 71Q-22 70 -23 44Z', 'M-30 38H30V51Q0 55 -30 51Z', 70),
    petit: B.thin('M-9 51Q0 57 9 51', own ? lip : ink, own ? 6 : 4), coin: B.thin('M-14 54Q4 58 19 45', own ? lip : ink, own ? 5.5 : 4) + B.thin('M17 42q5 1 5 6', ink, 2.4),
    calme: B.vol('M-15 51Q-6 46 0 49Q6 46 15 51Q0 63 -15 51Z', lip, { dx: 2, dy: 2 }) + B.thin('M-14 51Q0 55 14 51', ink, 1.8),
    langue: B.vol('M-3 54Q-3 73 8 73Q18 72 16 52Z', '#f0708a', { dx: 3 }) + B.thin('M-20 49Q0 62 20 48', own ? lip : ink, 4) + B.thin('M7 57V65', '#b8405c', 1.6),
    trou: open('M-23 46Q0 51 23 46Q19 66 0 66Q-19 66 -23 46Z', 'M-30 40H-3V57H-30ZM6 40H30V57H6Z', 0, B.thin('M-12 48V57M15 48V57', '#d8cfe0', 1.2)),
    oh: open(ci(0, 55, 9, 11), '', 63),
  }[c.mouth];
}
function glasses(B, c) {
  if (c.glasses === 'non') return ''; const col = c.glassesColor, x = 33; let r = '';
  if (c.glasses === 'masque') return B.vol('M-70 -6Q-52 -26 -28 -20Q0 -12 28 -20Q52 -26 70 -6Q66 28 34 30Q12 30 0 16Q-12 30 -34 30Q-66 28 -70 -6ZM-52 6Q-33 24 -14 8Q-33 -12 -52 6ZM52 6Q33 24 14 8Q33 -12 52 6Z', col, { dx: 4 }).replace(/<path /g, '<path fill-rule="evenodd" clip-rule="evenodd" ');
  const lens = { rondes: (a) => ci(a, 6, 24), carrees: (a) => rrect(a - 25, -13, 50, 38, 9), ovales: (a) => ci(a, 6, 26, 18), soleil: (a) => `M${a - 26} -10H${a + 26}Q${a + 26} 27 ${a} 28Q${a - 26} 27 ${a - 26} -10Z`, coeurs: (a) => heart(a, 5, 21), etoiles: (a) => star(a, 6, 31, 0.6) }[c.glasses];
  const sun = ['soleil', 'coeurs', 'etoiles'].includes(c.glasses);
  r += B.thin('M-9 2Q0 -5 9 2', col, 5) + B.thin('M-57 0L-76 -6M57 0L76 -6', col, 5);
  for (const a of [-x, x]) { r += `<path d="${lens(a)}" fill="${sun ? dark(col, 0.35) : '#dff4ff'}" fill-opacity="${sun ? 0.82 : 0.22}"/>` + B.thin(lens(a), B.mode === 'ticket' ? '#111' : B.mode === 'bd' ? '#2b1a3f' : dark(col, 0.45), 7) + B.thin(lens(a), col, 4.6); if (B.mode !== 'ticket') r += B.thin(`M${a - 13} 5L${a - 4} -6`, '#ffffff', 3.4, 'stroke-opacity=".75"'); }
  return r;
}

// ------------------------------------------------------------------ Coiffures
const SK = 'M-79 14C-94 -58 -62 -106 0 -106C62 -106 94 -58 79 14';
const LINE = {
  haut: 'L73 -8C66 -44 34 -60 0 -60C-34 -60 -66 -44 -73 -8Z', cote: 'L72 -6C70 -32 58 -44 46 -50C16 -28 -28 -30 -54 -46C-64 -38 -70 -24 -72 -6Z',
  cote2: 'L74 -2C72 -26 60 -42 38 -58C18 -34 -30 -16 -66 -22C-70 -14 -72 -6 -73 4Z', milieu: 'L75 20C73 -20 42 -40 0 -70C-42 -40 -73 -20 -75 20Z',
  frange: 'L74 16L70 -20Q58 -13 46 -20Q34 -12 22 -19Q10 -11 -2 -18Q-14 -11 -26 -19Q-38 -12 -50 -20Q-60 -13 -70 -20L-74 16Z',
  pics: 'L73 -10L60 -42L48 -26L34 -52L18 -30L4 -56L-12 -32L-26 -54L-40 -30L-54 -46L-62 -24L-73 -10Z',
};
const curls = (list) => list.map(([x, y, r]) => ci(x, y, r));
const ring = (n, a0, a1, rx, ry, r, cy = -14) => Array.from({ length: n }, (_, i) => { const a = (a0 + (a1 - a0) * i / (n - 1)) * Math.PI / 180; return [Math.cos(a) * rx, cy + Math.sin(a) * ry, r + (i % 2 ? 2 : -1)]; });
const braid = (x, y, n, w, dx = 0) => Array.from({ length: n }, (_, i) => ci(x + dx * i + (i % 2 ? 2 : -2), y + i * w * 0.82, w * (0.62 - i * 0.012), w * 0.56));
const wavy = (s, x, y1, y2, amp, w) => { const n = 4, h = (y2 - y1) / n; let a = `M${s * (x - w)} ${y1}`, d = a; for (let i = 0; i < n; i++) d += `Q${f(s * (x - w + (i % 2 ? -amp : amp)))} ${f(y1 + h * (i + 0.5))} ${f(s * (x - w))} ${f(y1 + h * (i + 1))}`; d += `Q${f(s * x)} ${f(y2 + 18)} ${f(s * (x + w * 0.8))} ${f(y2 - 4)}`; for (let i = n - 1; i >= 0; i--) d += i ? `Q${f(s * (x + w + (i % 2 ? -amp : amp)))} ${f(y1 + h * (i + 0.5))} ${f(s * (x + w))} ${f(y1 + h * i)}` : `C${f(s * (x + w + amp))} ${f(y1 + h * 0.4)} ${f(s * (x + w * 0.35))} ${f(y1 - 12)} ${f(s * 62)} ${f(y1 - 26)}`; return d + 'Z'; };
const lockS = (s, y2, w = 21) => `M${s * 62} -44C${s * 92} -20 ${s * 86} 30 ${s * 88} ${f(y2 - 30)}Q${s * 86} ${y2} ${s * (88 - w)} ${y2 + 6}Q${s * 64} ${f(y2 - 26)} ${s * 69} 22C${s * 71} -8 ${s * 66} -26 ${s * 62} -44Z`;
const sheet = (y2, w = 92) => `M0 -104C70 -104 ${w + 4} -50 ${w} 10L${w + 3} ${y2 - 16}Q${w - 4} ${y2 + 4} ${w - 26} ${y2}Q0 ${y2 + 12} ${-w + 26} ${y2}Q${-w + 4} ${y2 + 4} ${-w - 3} ${y2 - 16}L${-w} 10C${-w - 4} -50 -70 -104 0 -104Z`;
// chaque coiffure : arrière (derrière le corps), avant (sur le visage), dos (vue de dos), y = bas des pointes
const HAIR = {
  chauve: () => ({}),
  rase: () => ({ front: [SK.replace(/106/g, '95').replace(/79/g, '77') + LINE.haut], soft: 0.62, y: 0 }),
  court: () => ({ front: [SK + LINE.cote], y: 10 }),
  meche: () => ({ front: ['M-79 12C-96 -58 -66 -112 -6 -112C62 -114 98 -60 79 12L74 -2C72 -26 62 -40 44 -54C26 -20 -34 0 -76 -6Q-60 -16 -52 -28Q-64 -18 -74 -4Z'], y: 10 }),
  houppe: () => ({ front: ['M-77 6C-88 -40 -84 -66 -62 -80C-62 -120 -10 -142 38 -128C70 -120 84 -96 74 -76C86 -56 84 -26 77 6L72 -14C70 -34 62 -46 50 -52C20 -40 -22 -42 -52 -56C-64 -44 -70 -30 -72 -14Z'], y: 8, lines: 'M-52 -70C-40 -110 10 -124 44 -112M-34 -62C-14 -96 30 -104 60 -92' }),
  pics: () => ({ front: ['M-79 10C-90 -26 -90 -46 -84 -58L-96 -84L-68 -82L-70 -112L-42 -102L-32 -134L-8 -110L12 -138L26 -108L54 -126L54 -96L84 -100L74 -74L96 -66L82 -44C86 -26 84 -8 79 10' + LINE.pics], y: 8 }),
  fondu: () => ({ fade: SK.replace(/106/g, '92').replace(/79/g, '77') + LINE.haut, front: ['M-66 -44C-76 -78 -58 -114 -20 -116C10 -124 56 -120 66 -88C74 -72 70 -56 66 -44Q56 -58 44 -56Q30 -48 16 -57Q2 -48 -12 -57Q-28 -48 -40 -57Q-56 -58 -66 -44Z'], y: 0 }),
  bol: () => ({ front: ['M-84 26C-98 -58 -64 -108 0 -108C64 -108 98 -58 84 26Q76 32 70 26L70 -18Q0 -30 -70 -18L-70 26Q-76 32 -84 26Z'], y: 28 }),
  crete: () => ({ fade: SK.replace(/106/g, '92').replace(/79/g, '77') + LINE.haut, front: ['M-24 -52C-34 -90 -30 -104 -26 -108L-34 -132L-12 -124L-6 -156L10 -128L30 -146L26 -114L42 -108L28 -90C32 -74 28 -60 22 -50Q0 -62 -24 -52Z'], y: -40 }),
  carre: () => ({ back: [sheet(74, 90)], front: [SK + LINE.cote2, lockS(-1, 66), lockS(1, 66)], y: 74 }),
  long: () => ({ back: [sheet(176)], front: [SK + LINE.milieu, lockS(-1, 150), lockS(1, 150)], y: 176 }),
  frange: () => ({ back: [sheet(182)], front: [SK + LINE.frange, lockS(-1, 128, 17), lockS(1, 128, 17)], y: 182 }),
  onde: () => ({ back: [sheet(72, 92), wavy(-1, 84, 0, 74, 9, 22), wavy(1, 84, 0, 74, 9, 22)], front: [SK + LINE.cote2, wavy(-1, 81, -30, 62, 7, 13), wavy(1, 81, -30, 62, 7, 13)], y: 76 }),
  ondelong: () => ({ back: [sheet(140, 92), wavy(-1, 86, 0, 178, 12, 26), wavy(1, 86, 0, 178, 12, 26)], front: [SK + LINE.milieu, wavy(-1, 82, -34, 150, 9, 14), wavy(1, 82, -34, 150, 9, 14)], y: 180 }),
  boucles: () => ({ front: [SK + LINE.haut, ...curls([...ring(11, 188, 352, 82, 84, 19), ...ring(8, 200, 340, 56, 50, 17, -26), [-78, -2, 13], [78, -2, 13]])], curl: 1, y: 14 }),
  boucleslong: () => ({ back: [...curls([...[-1, 1].flatMap((s) => [[s * 84, 0, 25], [s * 94, 34, 26], [s * 90, 70, 27], [s * 96, 104, 25], [s * 84, 134, 25], [s * 58, 152, 22], [s * 60, 96, 30], [s * 56, 50, 34]]), [0, 90, 60]])], front: [SK + LINE.haut, ...curls([...ring(11, 180, 360, 84, 88, 21), ...ring(7, 204, 336, 56, 50, 17, -26), [-82, 18, 16], [82, 18, 16], [-86, 48, 16], [86, 48, 16], [-88, 80, 16], [88, 80, 16]])], curl: 1, y: 160 }),
  afro: () => ({ back: [ci(0, -30, 118, 112), ...curls(ring(20, 128, 412, 112, 106, 19, -30))], front: [SK + LINE.haut, ...curls([...ring(13, 178, 362, 96, 100, 24, -22), ...ring(9, 200, 340, 62, 48, 15, -24)])], curl: 2, y: 60 }),
  afrocourt: () => ({ front: [SK + LINE.haut, ...curls([...ring(19, 184, 356, 80, 88, 11, -10), ...ring(13, 202, 338, 66, 46, 9, -24)])], curl: 2, y: 10 }),
  pompons: () => ({ back: [], front: [SK + LINE.haut, ...curls([-1, 1].flatMap((s) => [[s * 80, -90, 38], ...ring(11, 0, 330, 35, 35, 10, -90).map(([x, y, r]) => [s * 80 + x, y, r])]))], curl: 2, y: 0, ties: [[-60, -70], [60, -70]] }),
  queue: () => ({ back: ['M10 -92C84 -138 130 -80 114 -10C108 40 116 74 96 104Q90 70 78 62C88 10 74 -38 26 -66Z'], front: [SK + LINE.haut], y: 104, ties: [[38, -96]], lines: 'M-60 -30Q-30 -70 30 -98M60 -30Q56 -70 38 -94', behind: 1 }),
  couettes: () => ({ back: [-1, 1].map((s) => `M${s * 70} -46C${s * 128} -70 ${s * 138} 0 ${s * 122} 50Q${s * 118} 86 ${s * 98} 100Q${s * 104} 66 ${s * 88} 40Q${s * 78} 0 ${s * 70} -46Z`), front: [SK + LINE.milieu.replace('75 20', '74 -6').replace('-75 20', '-74 -6').replace('-73 -20 -74 -6', '-73 -20 -74 -6')], y: 100, ties: [[-80, -38], [80, -38]] }),
  chignon: () => ({ back: [], front: [ci(0, -122, 35, 31), SK + LINE.haut], y: 0, ties: [[0, -99]], lines: 'M-60 -30Q-40 -70 -4 -96M60 -30Q40 -70 4 -96M-20 -128Q0 -146 20 -128' }),
  macarons: () => ({ front: [ci(-60, -100, 28), ci(60, -100, 28), SK + LINE.milieu.replace('75 20', '74 -4').replace('-75 20', '-74 -4')], y: 0, ties: [[-52, -80], [52, -80]], lines: 'M-74 -104Q-60 -118 -48 -104Q-54 -90 -64 -98M74 -104Q60 -118 48 -104Q54 -90 64 -98' }),
  tresses: () => ({ front: [SK + LINE.milieu, ...braid(-84, 26, 9, 21, -0.6), ...braid(84, 26, 9, 21, 0.6)], y: 170, braid: 1, ties: [[-88, 176], [88, 176]] }),
  tresse: () => ({ back: [sheet(52, 86)], front: [SK + LINE.cote2, ...braid(78, 34, 9, 25, -2.2)], y: 200, braid: 1, ties: [[59, 212]] }),
  nattes: () => ({ back: [-88, -72, -54, 54, 72, 88].map((x) => caps(x, -20, 158, 15, x * 0.05)), front: [SK + LINE.haut, ...[-1, 1].flatMap((s) => [caps(s * 84, -30, 140, 13, s * 3), caps(s * 70, -46, 128, 12, s * 7)])], y: 165, beads: 1, lines: 'M-46 -56Q-40 -84 -20 -104M-22 -60Q-18 -84 -8 -104M0 -60V-104M22 -60Q18 -84 8 -104M46 -56Q40 -84 20 -104' }),
  locks: () => ({ back: [-86, -64, 64, 86].map((x) => caps(x, -30, 86, 20, x * 0.08)), front: [SK + LINE.haut, ...[[-80, -62, 66], [80, -62, 66], [-58, -92, -14], [-32, -100, -24], [-6, -104, -28], [22, -100, -24], [48, -92, -16], [68, -76, 10], [-72, -78, 6]].map(([x, a, b]) => caps(x, a, b, 21, x * 0.12))], y: 90, sep: 1 }),
};
function hairPaint(B, c, y) {
  const a = c.hairColor, k = c.hairColor2; if (B.mode === 'ticket') return lum(a) > 0.55 ? '#ffffff' : '#111111';
  const i = B.id(), y2 = Math.max(20, y || 20);
  const st = c.hairFx === 'degrade' ? [[0, a], [0.42, a], [1, k]] : B.mode === 'relief' ? [[0, light(a, 0.2)], [0.45, a], [1, dark(a, 0.16)]] : [[0, a], [1, a]];
  B.defs.push(`<linearGradient id="${i}" gradientUnits="userSpaceOnUse" x1="0" y1="-120" x2="0" y2="${y2}">${st.map(([o, s]) => `<stop offset="${o}" stop-color="${s}"/>`).join('')}</linearGradient>`); return `url(#${i})`;
}
function hairMass(B, c, ds, h, front) {
  if (!ds || !ds.length) return ''; const a = c.hairColor, all = ds.join(''), fill = hairPaint(B, c, h.y), inkLight = B.mode === 'ticket' && lum(a) <= 0.55;
  let r = B.mode === 'papier' ? `<path d="${all}" fill="#1a0a33" fill-opacity=".2" transform="translate(2 4)"/>` : '';
  if (B.OW) r += ds.map((d) => `<path d="${d}" fill="none"${B.st(a, 2)}/>`).join('');
  r += ds.map((d) => `<path d="${d}" fill="${fill}"${h.soft ? ` fill-opacity="${h.soft}"` : ''}/>`).join('');
  const k = `<g clip-path="url(#${(() => { const i = B.id(); B.defs.push(`<clipPath id="${i}">${ds.map((d) => `<path d="${d}"/>`).join('')}</clipPath>`); return i; })()})">`;
  if (h.soft) return r;
  const ln = inkLight ? '#ffffff' : dark(a, 0.45), lt = light(a, lum(a) < 0.15 ? 0.34 : 0.5);
  let g = '';
  if (c.hairFx === 'meches' && B.mode !== 'ticket') { const q = (d, w) => `<path d="${d}" fill="none" stroke="${c.hairColor2}" stroke-width="${w}" stroke-linecap="round"/>`; g += front ? q('M-28 -108Q-54 -76 -58 -20', 12) + q('M30 -108Q58 -78 62 -16', 10) + q('M4 -112Q-14 -80 -10 -10', 9) + q(`M-80 -10V${h.y}`, 9) + q(`M81 -10V${h.y}`, 9) : q(`M-90 -20V${h.y}`, 11) + q(`M90 -20V${h.y}`, 11); }
  if (B.mode !== 'papier') {
    if (h.curl) g += ds.filter((d) => /^M[-\d.]+ [-\d.]+a/.test(d)).map((d) => { const m = d.match(/^M([-\d.]+) ([-\d.]+)a([\d.]+)/), R = +m[3], x = +m[1] + R, y = +m[2]; return R > 45 ? '' : B.thin(`M${f(x - R * 0.55)} ${f(y + R * 0.35)}A${f(R * 0.66)} ${f(R * 0.66)} 0 1 1 ${f(x + R * 0.6)} ${f(y + R * 0.15)}`, ln, h.curl === 2 ? 1.6 : 2.2, 'stroke-opacity=".42"') + (B.mode === 'relief' ? B.thin(`M${f(x - R * 0.5)} ${f(y - R * 0.3)}Q${f(x - R * 0.2)} ${f(y - R * 0.68)} ${f(x + R * 0.2)} ${f(y - R * 0.62)}`, lt, 2.6, 'stroke-opacity=".5"') : ''); }).join('');
    else if (h.braid) g += ds.filter((d) => /^M[-\d.]+ [-\d.]+a/.test(d)).map((d, i) => { const m = d.match(/^M([-\d.]+) ([-\d.]+)a([\d.]+)/), R = +m[3], x = +m[1] + R, y = +m[2], s = i % 2 ? 1 : -1; return B.thin(`M${f(x + s * R)} ${f(y - R * 0.6)}Q${f(x)} ${f(y + R * 0.1)} ${f(x - s * R * 0.8)} ${f(y + R * 0.8)}`, ln, 2.4, 'stroke-opacity=".6"') + B.thin(`M${f(x - R * 0.4)} ${f(y - R * 0.3)}h${f(R * 0.5)}`, lt, 2.4, 'stroke-opacity=".45"'); }).join('');
    if (h.sep) g += ds.slice(1).map((d) => B.thin(d, ln, 2, 'stroke-opacity=".55"')).join('');
    if (h.lines) g += B.thin(h.lines, ln, 2.2, 'stroke-opacity=".5"');
    else if (!h.curl && !h.sep) g += B.thin(front ? `M-44 -100Q-72 -64 -74 6M-14 -106Q-36 -78 -44 -46M22 -106Q46 -80 54 -48M52 -96Q76 -60 76 8${h.y > 60 && !h.braid ? `M-79 20Q-76 70 -80 ${h.y - 30}M79 20Q76 70 80 ${h.y - 30}` : ''}` : `M-80 20V${h.y}M-60 40V${h.y}M80 20V${h.y}M60 40V${h.y}`, ln, 2, 'stroke-opacity=".34"');
    if (B.mode === 'relief' && front && h.curl !== 2) g += `<path d="M-62 -58Q-44 -92 2 -94Q46 -94 60 -66Q38 -80 2 -80Q-34 -80 -62 -58Z" fill="${lt}" fill-opacity=".5"/>`;
    if (B.mode === 'bd' && front && !h.curl) g += `<path d="M-60 -62Q-46 -90 -14 -94Q-38 -80 -52 -56Z" fill="${lt}"/>`;
  }
  if (h.beads) g += [-84, 84, -72, 72].map((x) => B.plain(ci(x * 1.05, 118, 7), c.hairAccColor) + B.plain(ci(x * 1.05, 134, 7), light(c.hairAccColor, 0.5))).join('');
  return r + k + g + '</g>';
}
function hairAcc(B, c, h) {
  const col = c.hairAccColor; let r = '';
  const bow = (x, y, k) => B.vol(`M${x} ${y}L${x - 24 * k} ${y - 15 * k}Q${x - 30 * k} ${y} ${x - 24 * k} ${y + 15 * k}ZM${x} ${y}L${x + 24 * k} ${y - 15 * k}Q${x + 30 * k} ${y} ${x + 24 * k} ${y + 15 * k}Z`, col, { dx: 3 }) + B.vol(ci(x, y, 7 * k), dark(col, 0.12), { dx: 2 });
  const flower = (x, y, R, cl) => { let d = ''; for (let i = 0; i < 5; i++) { const a = i * 1.2566 - 1.57; d += ci(x + Math.cos(a) * R * 0.62, y + Math.sin(a) * R * 0.62, R * 0.46); } return (B.OW ? `<path d="${d}" fill="none"${B.st(cl, 2)}/>` : '') + B.plain(d, cl) + B.vol(ci(x, y, R * 0.34), '#ffd166', { dx: 1 }); };
  if (c.hairAcc === 'noeud') r += bow(44, -86, 1.05);
  if (c.hairAcc === 'barrettes') r += B.thin('M50 -58L66 -34M60 -66L74 -44', col, 7) + B.thin('M52 -58L62 -43', '#ffffff', 2, 'stroke-opacity=".7"');
  if (c.hairAcc === 'bandeau') r += B.vol('M-84 -26C-80 -80 -46 -104 0 -104C46 -104 80 -80 84 -26L75 -28C68 -70 42 -88 0 -88C-42 -88 -68 -70 -75 -28Z', col, { dx: 4 });
  if (c.hairAcc === 'fleur') r += flower(56, -72, 24, col);
  if (c.hairAcc === 'etoile') r += B.vol(star(54, -70, 21), col, { dx: 3 });
  if (c.hairAcc === 'couronnefleurs') { r += B.thin('M-76 -46Q0 -104 76 -46', '#37b46c', 6); [[-68, -54], [-38, -76], [0, -84], [38, -76], [68, -54]].forEach(([x, y], i) => { r += flower(x, y, 19, i % 2 ? '#ffffff' : col); }); }
  return r;
}
const HATCLIP = { casquette: -50, envers: -46, bonnet: -40, pompon: -40, bob: -44, paille: -52, sorcier: -52 };
function hat(B, c, back) {
  const col = c.hatColor, dome = (y, t = 114) => `M-86 ${y}C-92 ${y - 46} -58 -${t} 0 -${t}C58 -${t} 92 ${y - 46} 86 ${y}Q0 ${y - 16} -86 ${y}Z`;
  switch (c.hat) {
    case 'casquette': case 'envers': {
      const rev = (c.hat === 'envers') !== back; let r = B.vol(dome(-38), col, { dx: 10, inner: B.thin('M0 -116V-40M-6 -116Q-52 -92 -56 -40M6 -116Q52 -92 56 -40', dark(col, 0.35), 2, 'stroke-opacity=".5"') }) + B.vol(ci(0, -114, 7, 5), dark(col, 0.2), { dx: 1 });
      if (rev) r += B.vol('M-34 -50Q0 -92 34 -50Q0 -60 -34 -50Z', back ? col : c.skin === col ? col : dark(col, 0.5), { dx: 1 }) + B.vol('M-88 -44Q0 -70 88 -44L87 -32Q0 -58 -87 -32Z', dark(col, 0.16), { dx: 3 });
      else r += B.vol('M-80 -42Q0 -72 80 -42Q104 -26 96 -16Q0 -44 -96 -16Q-104 -26 -80 -42Z', dark(col, 0.12), { dx: 5 }) + B.vol(star(0, -80, 14), '#ffffff', { dx: 2 });
      return r;
    }
    case 'bonnet': case 'pompon': return (c.hat === 'pompon' ? B.vol(ci(0, -132, 23), '#ffffff', { dx: 5 }) : '') + B.vol(dome(-34, 122), col, { dx: 10, inner: c.hat === 'pompon' ? B.thin('M-90 -66L-70 -80L-50 -66L-30 -80L-10 -66L10 -80L30 -66L50 -80L70 -66L90 -80', '#ffffff', 5) : B.thin('M-40 -120V-40M-14 -124V-40M14 -124V-40M40 -120V-40M-64 -110V-40M64 -110V-40', dark(col, 0.35), 2, 'stroke-opacity=".4"') }) + B.vol('M-90 -52Q0 -78 90 -52Q95 -40 90 -26Q0 -50 -90 -26Q-95 -40 -90 -52Z', c.hat === 'pompon' ? '#ffffff' : dark(col, 0.12), { dx: 5 });
    case 'bob': return B.vol(dome(-44, 112), col) + B.vol('M-82 -56Q0 -78 82 -56L108 -18Q0 -50 -108 -18Z', col, { dx: 6, inner: B.thin('M-94 -32Q0 -62 94 -32', dark(col, 0.3), 2, 'stroke-opacity=".6"') });
    case 'paille': { const s = '#f0cf85'; return B.vol('M-128 -34Q0 -84 128 -34Q132 -20 112 -18Q0 -50 -112 -18Q-132 -20 -128 -34Z', s, { dx: 6 }) + B.vol('M-68 -48C-70 -98 -42 -116 0 -116C42 -116 70 -98 68 -48Q0 -72 -68 -48Z', s, { inner: B.thin('M-70 -84Q0 -108 70 -84M-66 -98Q0 -120 66 -98', dark(s, 0.3), 1.6, 'stroke-opacity=".5"') }) + B.vol('M-69 -62Q0 -86 69 -62L68 -46Q0 -70 -68 -46Z', col, { dx: 3 }); }
    case 'foulard': return back ? B.vol('M0 -108C68 -108 96 -56 90 10Q92 90 60 128Q0 146 -60 128Q-92 90 -90 10C-96 -56 -68 -108 0 -108Z', col) : B.vol(`M0 -106C64 -106 95 -56 90 6C90 60 70 92 44 ${chinOf(c) + 26}Q0 ${chinOf(c) + 44} -44 ${chinOf(c) + 26}C-70 92 -90 60 -90 6C-95 -56 -64 -106 0 -106ZM0 -62C-44 -62 -66 -36 -66 4C-66 42 -44 ${chinOf(c) - 1} 0 ${chinOf(c) + 1}C44 ${chinOf(c) - 1} 66 42 66 4C66 -36 44 -62 0 -62Z`, col, { dx: 7 }).replace(/<path /g, '<path fill-rule="evenodd" clip-rule="evenodd" ') + B.thin(`M-72 50Q-30 ${chinOf(c) + 24} 40 ${chinOf(c) + 18}M-60 -58Q0 -92 60 -58`, dark(col, 0.35), 2.4, 'stroke-opacity=".5"');
    case 'casque': return B.vol('M-92 6C-100 -80 -58 -120 0 -120C58 -120 100 -80 92 6L80 6C86 -70 50 -107 0 -107C-50 -107 -86 -70 -80 6Z', dark(col, 0.45), { dx: 3 }) + [-1, 1].map((s) => B.vol(rrect(s * 86 - 15, -20, 30, 52, 13), col, { dx: 4 })).join('');
    case 'chat': return [-1, 1].map((s) => B.vol(`M${s * 72} -66L${s * 74} -128Q${s * 40} -116 ${s * 26} -96Z`, col, { dx: 4 }) + B.plain(`M${s * 64} -78L${s * 66} -112Q${s * 48} -106 ${s * 40} -94Z`, '#ff9ec4')).join('') + B.thin('M-84 -22C-82 -78 -48 -103 0 -103C48 -103 82 -78 84 -22', dark(col, 0.1), 7);
    case 'fete': return B.vol('M-36 -90L4 -178L44 -86Q4 -104 -36 -90Z', col, { inner: B.thin('M-30 -110L30 -132M-20 -92L44 -112M-14 -140L20 -152', '#ffd166', 7) }) + B.vol(ci(4, -178, 12), '#ffd166', { dx: 3 });
    case 'couronne': return B.vol('M-58 -76L-68 -128L-34 -106L0 -144L34 -106L68 -128L58 -76Q0 -96 -58 -76Z', '#ffc93c', { dx: 6 }) + [[-34, -92, '#e23c55'], [0, -100, col], [34, -92, '#e23c55']].map(([x, y, k]) => B.vol(ci(x, y, 7), k, { dx: 2 })).join('');
    case 'sorcier': return B.vol('M-66 -52Q-34 -110 -10 -176Q14 -206 50 -188Q28 -180 32 -160Q46 -110 66 -52Q0 -78 -66 -52Z', col, { inner: B.plain(star(-14, -90, 9) + star(20, -122, 8) + star(4, -152, 6) + star(34, -78, 7), '#ffd166') }) + B.vol('M-122 -34Q0 -86 122 -34Q0 -58 -122 -34Z', dark(col, 0.12), { dx: 5 }) + B.vol('M-65 -62Q0 -88 65 -62L67 -49Q0 -74 -67 -49Z', '#ffd166', { dx: 3 });
    default: return '';
  }
}
function neckWear(B, c, F) {
  const { y0 } = F, col = c.neckColor;
  switch (c.neck) {
    case 'echarpe': return B.vol(`M${CX + 8} ${f(y0 + 8)}L${CX + 36} ${f(y0 + 5)}L${CX + 40} ${f(y0 + 78)}H${CX + 15}Z`, dark(col, 0.08), { inner: B.thin(`M${CX} ${f(y0 + 62)}H${CX + 60}M${CX} ${f(y0 + 50)}H${CX + 60}`, light(col, 0.7), 5) }) + B.vol(`M${CX - 41} ${f(y0 - 8)}Q${CX} ${f(y0 + 13)} ${CX + 41} ${f(y0 - 8)}Q${CX + 49} ${f(y0 + 9)} ${CX + 39} ${f(y0 + 19)}Q${CX} ${f(y0 + 35)} ${CX - 39} ${f(y0 + 19)}Q${CX - 49} ${f(y0 + 9)} ${CX - 41} ${f(y0 - 8)}Z`, col);
    case 'collier': return B.thin(`M${CX - 21} ${f(y0 + 1)}Q${CX} ${f(y0 + 50)} ${CX + 21} ${f(y0 + 1)}`, '#d99a1c', 3) + B.vol(heart(CX, y0 + 32, 9), col, { dx: 2 });
    case 'perles': return Array.from({ length: 9 }, (_, i) => { const p = pt([CX - 25, y0 + 1, CX, y0 + 50, CX + 25, y0 + 1], i / 8); return B.vol(ci(p[0], p[1], 5), i % 2 ? '#ffffff' : col, { dx: 1.5, dy: 1 }); }).join('');
    case 'papillon': return B.vol(`M${CX} ${f(y0 + 13)}l-23 -13v26zM${CX} ${f(y0 + 13)}l23 -13v26z`, col, { dx: 3 }) + B.vol(ci(CX, y0 + 13, 6), dark(col, 0.15), { dx: 2 });
    case 'medaille': return B.thin(`M${CX - 23} ${f(y0)}L${CX} ${f(y0 + 56)}L${CX + 23} ${f(y0)}`, col, 7) + B.vol(ci(CX, y0 + 66, 16), '#ffc93c', { dx: 4 }) + B.plain(star(CX, y0 + 66, 9), '#fff3c4');
    case 'cape': return B.vol(`M${CX - 38} ${f(y0 - 5)}Q${CX} ${f(y0 + 22)} ${CX + 38} ${f(y0 - 5)}L${CX + 36} ${f(y0 + 8)}Q${CX} ${f(y0 + 34)} ${CX - 36} ${f(y0 + 8)}Z`, col, { dx: 3 }) + B.vol(ci(CX, y0 + 17, 8), '#ffd166', { dx: 2 });
    default: return '';
  }
}
const capeBack = (B, c, F) => B.vol(`M${CX - F.sw} ${f(F.y0 + 2)}H${CX + F.sw}Q${f(CX + F.sw + 24)} ${f(F.hip)} ${f(CX + F.sw + 40)} ${f(FEET - 44)}Q${CX + 50} ${f(FEET - 26)} ${CX + 26} ${f(FEET - 42)}Q${CX} ${f(FEET - 22)} ${CX - 26} ${f(FEET - 42)}Q${CX - 50} ${f(FEET - 26)} ${f(CX - F.sw - 40)} ${f(FEET - 44)}Q${f(CX - F.sw - 24)} ${f(F.hip)} ${CX - F.sw} ${f(F.y0 + 2)}Z`, c.neckColor, { dx: 14 });
function bag(B, c, F, where) { // where : 'arriere' | 'avant' (vue de face), 'dos' (vue de dos)
  const { y0, hip, sw } = F, col = c.bagColor;
  if (c.bag === 'dos') {
    const sac = B.vol(rrect(CX - sw - 6, y0 + 6, sw * 2 + 12, hip - y0 - 2, 24), col, { dx: 12 });
    if (where === 'arriere') return sac; if (where === 'dos') return sac + B.vol(rrect(CX - sw + 8, y0 + 56, sw * 2 - 16, 44, 12), dark(col, 0.1)) + B.thin(`M${CX - sw + 14} ${f(y0 + 36)}H${CX + sw - 14}`, '#ffffff', 3) + B.vol(star(CX, y0 + 78, 13), '#ffffff', { dx: 2 });
    return [-1, 1].map((s) => B.limb([CX + s * (sw - 17), y0 - 1, CX + s * (sw - 11), y0 + 40, CX + s * (sw - 1), y0 + 74], 11, col, { cap: 'butt' })).join('');
  }
  if (c.bag === 'bandouliere' && where !== 'arriere') return B.limb([CX - sw + 13, y0, CX, y0 + 50, CX + F.hw, hip - 6], 6, dark(col, 0.2), { cap: 'butt' }) + B.vol(rrect(CX + F.hw - 20, hip - 12, 44, 36, 9), col, { dx: 4 }) + B.vol(`M${CX + F.hw - 20} ${f(hip - 10)}h44v12q-22 14 -44 0z`, dark(col, 0.1), { dx: 3 }) + B.vol(ci(CX + F.hw + 2, hip + 9, 4), '#ffd166', { dx: 1 });
  if (c.bag === 'ailes' && where !== 'avant') return [-1, 1].map((s) => B.vol(`M${CX + s * 12} ${f(y0 + 40)}C${CX + s * 60} ${f(y0 - 70)} ${CX + s * 176} ${f(y0 - 66)} ${CX + s * 160} ${f(y0 + 16)}C${CX + s * 152} ${f(y0 + 54)} ${CX + s * 90} ${f(y0 + 62)} ${CX + s * 12} ${f(y0 + 50)}Z`, col, { inner: B.plain(ci(CX + s * 122, y0 - 4, 19) + ci(CX + s * 84, y0 + 20, 11), light(col, 0.6)) }) + B.vol(`M${CX + s * 12} ${f(y0 + 52)}C${CX + s * 90} ${f(y0 + 52)} ${CX + s * 146} ${f(y0 + 84)} ${CX + s * 112} ${f(y0 + 128)}C${CX + s * 76} ${f(y0 + 150)} ${CX + s * 34} ${f(y0 + 106)} ${CX + s * 12} ${f(y0 + 52)}Z`, dark(col, 0.12), { inner: B.plain(ci(CX + s * 92, y0 + 104, 14), light(col, 0.6)) })).join('');
  return '';
}
function handItem(B, c, F) {
  const q = armCurve(F, -1, c.pose), x = q[4], y = q[5], col = c.handColor;
  switch (c.hand) {
    case 'ballon': return B.thin(`M${f(x)} ${f(y)}Q${f(x - 22)} ${f(y - 80)} ${f(x - 20)} ${f(F.y0 - 26)}`, '#8a7ba6', 2) + B.vol(`M${f(x - 20)} ${f(F.y0 - 22)}C${f(x - 62)} ${f(F.y0 - 52)} ${f(x - 56)} ${f(F.y0 - 110)} ${f(x - 20)} ${f(F.y0 - 112)}C${f(x + 16)} ${f(F.y0 - 110)} ${f(x + 22)} ${f(F.y0 - 52)} ${f(x - 20)} ${f(F.y0 - 22)}Z`, col, { dx: 9 }) + B.plain(ci(x - 34, F.y0 - 88, 6, 10), '#ffffff', 'fill-opacity=".7"');
    case 'ballonfoot': { const X = CX - F.hw - 48, Y = FEET - 24; return B.vol(ci(X, Y, 27), '#ffffff', { dx: 7, inner: B.plain(`M${X} ${Y - 10}l10 7l-4 12h-12l-4 -12zM${X - 27} ${Y - 14}l12 -3l3 -11l-9 -4zM${X + 27} ${Y - 14}l-12 -3l-3 -11l9 -4zM${X - 21} ${Y + 20}l5 -11l12 2l1 13zM${X + 21} ${Y + 20}l-5 -11l-9 4l1 13z`, '#2b2440') }); }
    case 'livre': return B.vol(`M${f(x - 25)} ${f(y - 24)}l40 -5v47l-40 5z`, col, { dx: 5, inner: B.plain(star(x - 5, y - 2, 10), '#ffffff') }) + B.thin(`M${f(x - 25)} ${f(y - 22)}v43`, dark(col, 0.4), 4);
    case 'baguette': return B.limb([x + 2, y + 8, x - 12, y - 24, x - 26, y - 54], 6, '#6b4027') + B.vol(star(x - 30, y - 64, 19), col, { dx: 3 }) + B.plain(star(x - 58, y - 78, 6) + star(x - 4, y - 88, 5), col);
    case 'lanterne': return B.thin(`M${f(x)} ${f(y + 2)}v16`, '#8a5a1c', 3) + B.vol(`M${f(x - 13)} ${f(y + 26)}L${f(x)} ${f(y + 14)}L${f(x + 13)} ${f(y + 26)}Z`, '#d99a1c', { dx: 2 }) + B.vol(`M${f(x - 15)} ${f(y + 26)}h30l5 17l-9 21h-22l-9 -21z`, col, { dx: 4, inner: B.plain(ci(x, y + 46, 8, 11), '#fff6cf') }) + B.vol(rrect(x - 13, y + 62, 26, 6, 3), '#d99a1c', { dx: 2 });
    default: return '';
  }
}

// ------------------------------------------------------------------ Assemblage
function clean(c) { // une valeur inconnue ne casse jamais le dessin
  const r = { ...DEFAULT }; if (!c || typeof c !== 'object') return r;
  for (const k of Object.keys(DEFAULT)) { const v = c[k]; if (v === undefined) continue; if (C[k]) { if (C[k].some((o) => o[0] === v)) r[k] = v; } else if (k === 'lips') { if (v === 'auto' || /^#[0-9a-f]{6}$/i.test(v)) r[k] = v; } else if (k !== 'v' && /^#[0-9a-f]{6}$/i.test(v)) r[k] = v; }
  return r;
}
/** opt : view 'face' | 'gauche' | 'droite' | 'dos', crop 'corps' | 'tete' | 'visage' | 'haut' | 'bas' | 'pieds', bg, mode 'ticket' */
function render(conf, opt = {}) {
  const c = clean(conf); if (opt.mode === 'ticket') c.skin = lum(c.skin) < 0.42 ? '#808080' : '#ffffff'; const F = frame(c), B = Brush(opt.mode || c.style, `p${(serial = (serial + 1) % 1e6).toString(36)}_`), back = opt.view === 'dos', yaw = opt.view === 'gauche' ? -1 : opt.view === 'droite' ? 1 : 0;
  const h = HAIR[c.hair](), hatted = HATCLIP[c.hat] !== undefined, veil = c.hat === 'foulard';
  const H = (s, dx = 0, sx = 1) => (s ? `<g transform="translate(${f(CX + dx)} ${f(F.hy)}) scale(${f(F.hs * sx * 100) / 100} ${F.hs})">${s}</g>` : '');
  const clipHat = (s) => { if (!hatted || !s) return s; const i = B.clip(`M-300 ${HATCLIP[c.hat]}H300V600H-300Z`); return `<g clip-path="url(#${i})">${s}</g>`; };
  const ears = (() => { const w = FACE[c.face][0]; let r = ''; for (const s of [-1, 1]) { const x = s * (w + 1) - yaw * 7; r += B.vol(ci(x, 12, 14, 18), c.skin, { dx: 3 }) + (back ? '' : B.thin(`M${f(x + s * 5)} 4Q${f(x - s * 3)} 8 ${f(x + s * 2)} 20`, dark(c.skin, 0.4), 2, 'stroke-opacity=".6"')); if (c.ear !== 'non') r += c.ear === 'perle' ? B.vol(ci(x, 33, 5.5), '#fff6ea', { dx: 1.5 }) : c.ear === 'etoile' ? B.vol(star(x, 38, 9), '#ffc93c', { dx: 2 }) : `<circle cx="${f(x)}" cy="39" r="8.5" fill="none" stroke="${B.mode === 'ticket' ? '#111' : '#b57a12'}" stroke-width="5"/><circle cx="${f(x)}" cy="39" r="8.5" fill="none" stroke="${B.mode === 'ticket' ? '#111' : '#ffc93c'}" stroke-width="3"/>`; } return r; })();
  const neck = B.vol(`M${CX - 16} ${f(F.y0 - 34)}H${CX + 16}V${f(F.y0 + 2)}Q${CX} ${f(F.y0 + 25)} ${CX - 16} ${f(F.y0 + 2)}Z`, dark(c.skin, 0.13), { dx: 3 });
  const chest = c.top === 'debardeur' ? B.vol(torso(F, { nd: 4 }), c.skin) : '';
  const body = legs(B, c, F) + arms(B, c, F, back) + (chest || B.plain(torso(F, { nd: 2 }), c.skin, 'fill-opacity="1"')) + neck;
  const ties = (h.ties || []).map(([x, y]) => B.vol(ci(x, y, 9, 7), c.hairAccColor, { dx: 2 })).join('');
  let g = '';
  if (!back) {
    if (c.neck === 'cape') g += capeBack(B, c, F);
    g += bag(B, c, F, 'arriere');
    if (!veil) g += H(clipHat(hairMass(B, c, h.back, h, false)), -yaw * 5);
    g += body + top(B, c, F, yaw, false) + bag(B, c, F, 'avant') + neckWear(B, c, F) + handItem(B, c, F);
    const head = B.vol(headPath(c), c.skin, { dx: 11, dy: 7 });
    let face = '';
    const ck = B.mode === 'ticket' ? '' : mix(c.skin, '#ff4f6d', lum(c.skin) < 0.35 ? 0.3 : 0.42);
    if (ck && ['roses', 'deux'].includes(c.cheeks)) { if (B.mode === 'relief') { const i = B.id(); B.defs.push(`<radialGradient id="${i}"><stop offset="0" stop-color="${ck}" stop-opacity=".75"/><stop offset="1" stop-color="${ck}" stop-opacity="0"/></radialGradient>`); face += `<ellipse cx="-49" cy="37" rx="21" ry="15" fill="url(#${i})"/><ellipse cx="49" cy="37" rx="21" ry="15" fill="url(#${i})"/>`; } else face += `<ellipse cx="-50" cy="36" rx="13" ry="8" fill="${ck}" fill-opacity=".6"/><ellipse cx="50" cy="36" rx="13" ry="8" fill="${ck}" fill-opacity=".6"/>`; }
    if (['fossettes', 'deux'].includes(c.cheeks)) face += B.thin('M-33 46Q-38 51 -34 57M33 46Q38 51 34 57', dark(c.skin, 0.4), 3);
    if (c.freckles !== 'non') { const l = [[-44, 28], [-34, 32], [-52, 35], [44, 28], [34, 32], [52, 35]]; if (c.freckles === 'beaucoup') l.push([-40, 40], [-26, 27], [-58, 27], [40, 40], [26, 27], [58, 27], [-10, 20], [8, 18], [0, 24], [-47, 43], [47, 43]); face += B.plain(l.map(([x, y]) => ci(x, y, 2.2)).join(''), dark(mix(c.skin, '#8a3d12', 0.4), 0.12), 'fill-opacity=".75"'); }
    face += nose(B, c) + mouth(B, c) + eye(B, c, -1, -33) + eye(B, c, 1, 33);
    const fdx = yaw * 19, fsx = yaw ? 0.91 : 1;
    g += H((veil ? '' : ears) + head) + H(face, fdx, fsx) + (h.fade && !veil ? H(clipHat(`<path clip-path="url(#${B.clip(headPath(c))})" d="${h.fade}" fill="${B.mode === 'ticket' ? '#111' : c.hairColor}" fill-opacity="${B.mode === 'ticket' ? 0.2 : 0.42}"/>`)) : '');
    if (!veil) g += H(clipHat(hairMass(B, c, h.front, h, true) + ties), yaw * 4) + (hatted ? '' : H(hairAcc(B, c, h), yaw * 4));
    g += H(brow(B, c, -1, -33) + brow(B, c, 1, 33), fdx, fsx) + H(glasses(B, c), fdx * 0.9, fsx) + H(hat(B, c, false), yaw * 4);
  } else {
    g += handItem(B, c, F) + body + top(B, c, F, 0, true);
    if (c.neck === 'echarpe') g += neckWear(B, c, F);
    g += H(ears + B.vol(headPath(c), c.skin));
    if (!veil && c.hair !== 'chauve') {
      const nape = 'M0 -106C62 -106 94 -58 80 14Q78 48 52 62Q0 74 -52 62Q-78 48 -80 14C-94 -58 -62 -106 0 -106Z', fd = h.fade || h.soft;
      const m = (fd ? [] : [nape]).concat(h.back || [], (h.front || []).map((d) => (d.startsWith(SK) ? (fd ? 'M0 0Z' : nape) : d)).filter((d) => d !== 'M0 0Z' && !/^M-79 12C|^M-77 6C|^M-84 26C|^M-79 10C/.test(d) || /^M-7[79] 1?[0-6]C/.test(d)));
      g += H(clipHat((fd ? `<path clip-path="url(#${B.clip(headPath(c))})" d="${nape}" fill="${B.mode === 'ticket' ? '#111' : c.hairColor}" fill-opacity=".5"/>` : '') + hairMass(B, c, m, h, true) + ties));
    }
    if (c.neck === 'cape') g += capeBack(B, c, F);
    g += bag(B, c, F, 'dos') + H(hat(B, c, true));
  }
  const tall = !back && (['sorcier', 'fete', 'pompon'].includes(c.hat) || (!hatted && !veil && ['afro', 'pics', 'crete', 'chignon', 'pompons', 'macarons'].includes(c.hair)));
  const vb = { corps: [30, 50, 340, 590], tete: tall ? [CX - 156, F.hy - 200, 312, 312] : [CX - 136, F.hy - 154, 272, 272], visage: [CX - 92, F.hy - 76, 184, 184], haut: [CX - 118, F.y0 - 44, 236, 236], bas: [CX - 104, F.hip - 40, 208, 208], ticket: [CX - 140, F.hy - (tall ? 200 : 130), 280, FEET + 8 - F.hy + (tall ? 200 : 130)], pieds: [CX - 62, FEET - 84, 124, 100], carre: [CX - 150, F.hy - 160, 300, 300], tenue: [CX - (FEET - F.y0 + 60) / 2, F.y0 - 40, FEET - F.y0 + 60, FEET - F.y0 + 60], buste: [CX - 150, F.hy - 160, 300, 380] }[opt.crop || 'corps'];
  const [x, y, w, hh] = vb; let bg = '';
  if (opt.bg) {
    const [a, z] = BG[c.bg], i = B.id(); B.defs.push(`<radialGradient id="${i}" cx=".5" cy=".38" r=".8"><stop offset="0" stop-color="${a}"/><stop offset="1" stop-color="${z}"/></radialGradient>`); bg = `<rect x="${x}" y="${y}" width="${w}" height="${hh}" fill="url(#${i})"/>`;
    if (c.bg === 'nuit') bg += `<path d="${[[.12, .16], [.3, .08], [.84, .12], [.9, .42], [.08, .5], [.7, .06]].map(([p, q], n) => star(x + w * p, y + hh * q, w * (n % 2 ? 0.018 : 0.03))).join('')}" fill="#ffe9a8"/>`;
    if (c.bg === 'prairie') bg += `<path d="M${x} ${y + hh * 0.76}Q${x + w * 0.5} ${y + hh * 0.62} ${x + w} ${y + hh * 0.78}V${y + hh}H${x}Z" fill="#7ccf6b"/>`;
  }
  const sh = opt.crop && opt.crop !== 'corps' && opt.crop !== 'pieds' ? '' : B.mode === 'ticket' ? '' : `<ellipse cx="${CX}" cy="${FEET + 3}" rx="${F.hw + 50}" ry="11" fill="#1a0a33" fill-opacity=".2"/>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${vb.map(f).join(' ')}"${opt.size ? ` width="${opt.size}" height="${f(opt.size * hh / w)}"` : ''}><defs>${B.defs.join('')}</defs>${bg}${sh}${g}</svg>`;
}

/** Personnage au hasard, sans jamais prendre une pièce verrouillée. `owned` : pièces déjà gagnées ('hat:chat'…). */
function random(owned = new Set(), rnd = Math.random) {
  const pick = (l) => l[Math.floor(rnd() * l.length)], free = (k) => pick(C[k].filter((o) => !LOCKS[`${k}:${o[0]}`] || owned.has(`${k}:${o[0]}`)))[0], maybe = (k, p) => (rnd() < p ? free(k) : 'non'), c = { ...DEFAULT };
  for (const k of ['size', 'build', 'pose', 'face', 'eyes', 'eyeSize', 'lashes', 'brows', 'nose', 'mouth', 'cheeks', 'top', 'pattern', 'motif', 'bottom', 'shoes', 'bg', 'hair']) c[k] = free(k);
  if (c.hair === 'chauve') c.hair = 'court';
  if (rnd() < 0.55) c.pattern = 'uni'; if (c.pattern !== 'uni') c.motif = 'non';
  c.skin = pick(P.skin)[0]; c.hairColor = rnd() < 0.8 ? pick(P.hair) : pick(P.fun); c.hairColor2 = pick(P.fun); c.hairFx = rnd() < 0.25 ? pick(['degrade', 'meches']) : 'non'; c.eyeColor = pick(P.eye.slice(0, 8));
  for (const k of ['topColor', 'topColor2', 'bottomColor', 'shoesColor', 'hatColor', 'neckColor', 'bagColor', 'handColor', 'hairAccColor', 'glassesColor']) c[k] = pick(P.cloth);
  while (c.topColor2 === c.topColor) c.topColor2 = pick(P.cloth);
  c.freckles = maybe('freckles', 0.25); c.hat = maybe('hat', 0.25); c.glasses = maybe('glasses', 0.25); c.neck = maybe('neck', 0.2); c.bag = maybe('bag', 0.2); c.hand = maybe('hand', 0.25); c.hairAcc = maybe('hairAcc', 0.2);
  return c;
}
/** Pièces à gagner utilisées par un personnage ('hat:chat'…). */
function lockedIn(conf) { const c = clean(conf); return Object.keys(LOCKS).filter((k) => { const [a, b] = k.split(':'); return c[a] === b; }); }

export type Character = Record<string, string | number>;
export type Lock = { by: 'level'; n: number } | { by: 'coins'; n: number } | { by: 'badge'; code: string } | { by: 'season'; s: 'hiver' | 'printemps' | 'fetes' | 'anniversaire' };
export interface RenderOptions { view?: 'face' | 'gauche' | 'droite' | 'dos'; crop?: string; bg?: boolean | number; mode?: 'ticket'; size?: number }
export interface Engine {
  render: (c: Character, o?: RenderOptions) => string;
  random: (owned?: Set<string>, rnd?: () => number) => Character;
  clean: (c: unknown) => Character;
  isDress: (top: unknown) => boolean;
  lockedIn: (c: unknown) => string[];
  locks: Record<string, Lock>;
  catalog: Record<string, [string, string, number?, string?][]>;
  palettes: { skin: [string, string][]; hair: string[]; fun: string[]; eye: string[]; lips: string[]; cloth: string[] };
  backgrounds: Record<string, [string, string]>;
  DEFAULT: Character;
  BASES: { name: string; c: Character }[];
}
export const engine: Engine = { render, random, clean, isDress, lockedIn, locks: LOCKS, catalog: C, palettes: P, backgrounds: BG, DEFAULT, BASES } as unknown as Engine;
