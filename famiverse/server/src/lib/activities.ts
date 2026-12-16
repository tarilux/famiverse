import type { SKRSContext2D } from '@napi-rs/canvas';
import { ticketFont as font, type Block, type TicketSpec } from './print/render.js';

/**
 * Bibliothèques enrichies (V1.1) : exercices (calcul, écriture, lecture) et jeux (labyrinthe, mots mêlés, sudoku,
 * relier les points) fabriqués par FAMIVERSE et imprimés sur le ticket. Tout est tiré au hasard à partir d'un
 * « numéro de tirage » (seed) : l'aperçu et l'impression avec le même numéro donnent exactement la même fiche.
 */
export type Loc = 'fr' | 'ar';
export const ACTIVITY_TYPES = ['calc', 'writing', 'words', 'maze', 'wordsearch', 'sudoku', 'dots'] as const;
export type ActivityType = (typeof ACTIVITY_TYPES)[number];
export const THEMES = ['animals', 'fruits', 'home', 'school'] as const;
export type Theme = (typeof THEMES)[number];
export const SHAPES = ['star', 'heart', 'house', 'fish', 'boat', 'rocket', 'tree', 'cat'] as const;
export type Shape = (typeof SHAPES)[number];
export type Level = 1 | 2 | 3;
export type CalcOp = '+' | '-' | 'x' | '/';

export type ActivityOptions =
  | { type: 'calc'; ops: CalcOp[]; level: Level; count: number; solutions: boolean }
  | { type: 'writing'; mode: 'letters' | 'lowercase' | 'digits' | 'custom'; group: 1 | 2 | 3 | 4; text?: string }
  | { type: 'words'; mode: 'missing' | 'shuffle'; theme: Theme; count: number; solutions: boolean }
  | { type: 'maze'; level: Level }
  | { type: 'wordsearch'; level: Level; theme: Theme }
  | { type: 'sudoku'; size: 4 | 6 | 9; level: Level; solutions: boolean }
  | { type: 'dots'; shape: Shape | 'random' };

// ------------------------------------------------------------------ hasard reproductible
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
type R = () => number;
const int = (r: R, lo: number, hi: number) => lo + Math.floor(r() * (hi - lo + 1));
const pick = <T>(r: R, a: readonly T[]): T => a[Math.floor(r() * a.length)];
function shuffle<T>(r: R, a: T[]): T[] {
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}

// ------------------------------------------------------------------ textes
const TXT = {
  fr: {
    calc: 'Calcul', calcHelp: 'Calcule et écris le résultat.',
    writing: 'Écriture', writingHelp: 'Repasse sur les pointillés, puis écris seul dans les cases vides.',
    missing: 'Mots à compléter', missingHelp: 'Écris la lettre qui manque.',
    shuffle: 'Mots mélangés', shuffleHelp: 'Remets les lettres dans l’ordre et écris le mot.',
    maze: 'Labyrinthe', mazeHelp: 'Aide la souris à trouver le fromage !',
    wordsearch: 'Mots mêlés', wordsearchHelp: 'Retrouve les mots cachés dans la grille et coche-les.',
    sudoku: 'Sudoku', sudokuHelp: 'Chaque ligne, chaque colonne et chaque bloc contient une seule fois chaque chiffre de 1 à {n}.',
    dots: 'Relie les points', dotsHelp: 'Relie les points de 1 à {n} dans l’ordre, puis reviens au 1.',
    solutions: 'Solutions', forChild: 'Pour {name}', name: 'Prénom : ....................',
  },
  ar: {
    calc: 'حساب', calcHelp: 'احسب واكتب النتيجة.',
    writing: 'كتابة', writingHelp: 'مرّر القلم على النقط، ثم اكتب وحدك في الخانات الفارغة.',
    missing: 'أكمل الكلمات', missingHelp: 'اكتب الحرف الناقص.',
    shuffle: 'كلمات مبعثرة', shuffleHelp: 'رتّب الحروف واكتب الكلمة.',
    maze: 'متاهة', mazeHelp: 'ساعد الفأر على الوصول إلى الجبن!',
    wordsearch: 'البحث عن الكلمات', wordsearchHelp: 'ابحث عن الكلمات المخفية في الشبكة وأشّر عليها.',
    sudoku: 'سودوكو', sudokuHelp: 'كل سطر وكل عمود وكل مربع يحتوي على كل رقم من 1 إلى {n} مرة واحدة.',
    dots: 'صل النقاط', dotsHelp: 'صل النقاط من 1 إلى {n} بالترتيب، ثم عد إلى 1.',
    solutions: 'الحلول', forChild: 'إلى {name}', name: 'الاسم: ....................',
  },
} as const;
type TxtKey = keyof (typeof TXT)['fr'];
const tx = (loc: Loc, k: TxtKey, vars: Record<string, string | number> = {}) =>
  TXT[loc][k].replace(/\{(\w+)\}/g, (_, v: string) => String(vars[v] ?? ''));

/** Titre de la fiche, dans les deux langues (historique des impressions). */
export function activityTitle(o: ActivityOptions): { fr: string; ar: string } {
  const k: TxtKey = o.type === 'words' ? o.mode : o.type;
  return { fr: TXT.fr[k], ar: TXT.ar[k] };
}

// ------------------------------------------------------------------ mots (lecture, mots mêlés)
type Word = { e: string; fr: string; ar: string };
const W = (e: string, fr: string, ar: string): Word => ({ e, fr, ar });
export const WORDS: Record<Theme, Word[]> = {
  animals: [W('🐱', 'CHAT', 'قط'), W('🐶', 'CHIEN', 'كلب'), W('🦁', 'LION', 'أسد'), W('🐘', 'ÉLÉPHANT', 'فيل'), W('🐴', 'CHEVAL', 'حصان'),
    W('🐰', 'LAPIN', 'أرنب'), W('🐮', 'VACHE', 'بقرة'), W('🐟', 'POISSON', 'سمكة'), W('🐻', 'OURS', 'دب'), W('🐯', 'TIGRE', 'نمر'),
    W('🦒', 'GIRAFE', 'زرافة'), W('🐫', 'CHAMEAU', 'جمل'), W('🐑', 'MOUTON', 'خروف'), W('🦆', 'CANARD', 'بطة')],
  fruits: [W('🍎', 'POMME', 'تفاحة'), W('🍌', 'BANANE', 'موزة'), W('🍇', 'RAISIN', 'عنب'), W('🍊', 'ORANGE', 'برتقالة'), W('🍓', 'FRAISE', 'فراولة'),
    W('🍉', 'PASTÈQUE', 'بطيخ'), W('🍋', 'CITRON', 'ليمون'), W('🍒', 'CERISE', 'كرز'), W('🍑', 'PÊCHE', 'خوخ'), W('🍍', 'ANANAS', 'أناناس'),
    W('🥝', 'KIWI', 'كيوي'), W('🍐', 'POIRE', 'إجاص')],
  home: [W('🏠', 'MAISON', 'منزل'), W('🚪', 'PORTE', 'باب'), W('🪟', 'FENÊTRE', 'نافذة'), W('🛏️', 'LIT', 'سرير'), W('🪑', 'CHAISE', 'كرسي'),
    W('💡', 'LAMPE', 'مصباح'), W('⏰', 'RÉVEIL', 'منبه'), W('🔑', 'CLÉ', 'مفتاح'), W('🛋️', 'CANAPÉ', 'أريكة'), W('🪞', 'MIROIR', 'مرآة'),
    W('🧹', 'BALAI', 'مكنسة'), W('📺', 'TÉLÉ', 'تلفاز')],
  school: [W('🏫', 'ÉCOLE', 'مدرسة'), W('📕', 'LIVRE', 'كتاب'), W('📓', 'CAHIER', 'دفتر'), W('🖊️', 'STYLO', 'قلم'), W('📏', 'RÈGLE', 'مسطرة'),
    W('🎒', 'CARTABLE', 'محفظة'), W('✂️', 'CISEAUX', 'مقص'), W('📄', 'FEUILLE', 'ورقة'), W('🖌️', 'PINCEAU', 'فرشاة'), W('🔔', 'CLOCHE', 'جرس'),
    W('🧑‍🏫', 'MAÎTRE', 'معلم')],
};
const AR_LETTERS = [...'ابتثجحخدذرزسشصضطظعغفقكلمنهوي'];
const FR_LETTERS = [...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'];
/** Lettres d'un mot pour une grille : sans accents en français. */
const gridLetters = (w: string, loc: Loc) =>
  loc === 'fr' ? [...w.normalize('NFD').replace(/[^A-Z]/g, '')] : [...w.replace(/\s/g, '')];

// ------------------------------------------------------------------ petits outils de dessin
type Ctx = SKRSContext2D;
function say(ctx: Ctx, s: string, x: number, y: number, size: number, o: { bold?: boolean; align?: CanvasTextAlign; rtl?: boolean } = {}) {
  ctx.font = font(size, o.bold);
  ctx.direction = o.rtl ? 'rtl' : 'ltr';
  ctx.textAlign = o.align ?? 'left';
  ctx.fillText(s, x, y);
}
const fig = (height: (w: number) => number, draw: (ctx: Ctx, left: number, top: number, width: number) => void): Block =>
  ({ t: 'figure', height, draw });

// ------------------------------------------------------------------ calcul
type Problem = { a: number; b: number; op: CalcOp; r: number };
export function makeProblem(r: R, op: CalcOp, level: Level): Problem {
  switch (op) {
    case '+': {
      const max = level === 1 ? 10 : level === 2 ? 100 : 1000, min = level === 1 ? 0 : level === 2 ? 10 : 100;
      const a = int(r, min, max - min), b = int(r, min, Math.max(min, max - a));
      return { a, b, op, r: a + b };
    }
    case '-': {
      const max = level === 1 ? 10 : level === 2 ? 100 : 1000, min = level === 1 ? 0 : level === 2 ? 10 : 100;
      const a = int(r, min + 1, max), b = int(r, Math.min(min, a), a);
      return { a, b, op, r: a - b };
    }
    case 'x': {
      if (level === 3) { const a = int(r, 12, 99), b = int(r, 2, 9); return { a, b, op, r: a * b }; }
      const a = level === 1 ? int(r, 1, 5) : int(r, 2, 10), b = int(r, 1, 10);
      return r() < 0.5 ? { a, b, op, r: a * b } : { a: b, b: a, op, r: a * b };
    }
    case '/': {
      const d = level === 1 ? int(r, 2, 5) : level === 2 ? int(r, 2, 10) : int(r, 2, 9);
      const q = level === 3 ? int(r, 10, 99) : int(r, 1, 10);
      return { a: d * q, b: d, op, r: q };
    }
  }
}
const SIGN: Record<CalcOp, string> = { '+': '+', '-': '-', x: '×', '/': '÷' };

function calcBlocks(r: R, o: Extract<ActivityOptions, { type: 'calc' }>, loc: Loc): Block[] {
  const seen = new Set<string>(), list: Problem[] = [];
  for (let tries = 0; list.length < o.count && tries < o.count * 50; tries++) {
    const p = makeProblem(r, pick(r, o.ops), o.level);
    const key = `${p.a}${p.op}${p.b}`;
    if (seen.has(key)) continue;
    seen.add(key); list.push(p);
  }
  const rowH = 58, rows = Math.ceil(list.length / 2);
  const blocks: Block[] = [{ t: 'text', text: tx(loc, 'calcHelp') }, fig(() => rows * rowH, (ctx, left, top, width) => {
    const colW = width / 2;
    list.forEach((p, i) => {
      // Les calculs s'écrivent toujours de gauche à droite, même sur une fiche en arabe.
      const col = i % 2, row = Math.floor(i / 2);
      const x = left + col * colW, y = top + row * rowH + 40;
      say(ctx, `${i + 1}.`, x + 4, y, 18);
      const s = `${p.a} ${SIGN[p.op]} ${p.b} =`;
      say(ctx, s, x + 40, y, 30, { bold: true });
      ctx.font = font(30, true);
      const end = x + 40 + ctx.measureText(s).width + 10;
      ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(end, y + 4); ctx.lineTo(x + colW - 12, y + 4); ctx.stroke();
    });
  })];
  if (o.solutions) blocks.push(...solutionBlocks(loc, list.map((p, i) => `${i + 1}) ${p.r}`), 4));
  return blocks;
}

/** Solutions en petit, en colonnes, en bas de la fiche. */
function solutionBlocks(loc: Loc, items: string[], cols: number): Block[] {
  const rowH = 30, rows = Math.ceil(items.length / cols);
  return [{ t: 'divider' }, { t: 'small', text: tx(loc, 'solutions') }, fig(() => rows * rowH, (ctx, left, top, width) => {
    const colW = width / cols;
    items.forEach((s, i) => {
      const col = i % cols, row = Math.floor(i / cols);
      const x = loc === 'ar' ? left + width - col * colW - 4 : left + col * colW + 4;
      say(ctx, s, x, top + row * rowH + 22, 20, { align: loc === 'ar' ? 'right' : 'left', rtl: loc === 'ar' });
    });
  })];
}

// ------------------------------------------------------------------ écriture
const FR_GROUPS = ['ABCDEFG', 'HIJKLMN', 'OPQRST', 'UVWXYZ'];
const AR_GROUPS = ['ابتثجحخ', 'دذرزسشص', 'ضطظعغفق', 'كلمنهوي'];

function writingBlocks(o: Extract<ActivityOptions, { type: 'writing' }>, loc: Loc): Block[] {
  const rtl = loc === 'ar';
  const blocks: Block[] = [{ t: 'text', text: tx(loc, 'writingHelp') }];
  const rowH = 120, size = 84;
  const guide = (ctx: Ctx, left: number, width: number, base: number) => {
    ctx.save(); ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(left, base + 2); ctx.lineTo(left + width, base + 2); ctx.stroke(); ctx.restore();
  };
  const dotted = (ctx: Ctx, s: string, x: number, y: number) => {
    ctx.save(); ctx.font = font(size); ctx.direction = rtl ? 'rtl' : 'ltr'; ctx.textAlign = 'center';
    ctx.setLineDash([5, 5]); ctx.lineWidth = 2; ctx.strokeText(s, x, y); ctx.restore();
  };
  if (o.mode === 'custom') {
    const text = (o.text ?? '').trim().slice(0, 30) || (rtl ? 'أسرة' : 'Famille');
    // Une ligne modèle, trois lignes en pointillés, une ligne vide pour écrire seul.
    blocks.push(fig(() => 5 * rowH, (ctx, left, top, width) => {
      let fs = size;
      ctx.font = font(fs, true);
      while (fs > 30 && ctx.measureText(text).width > width - 20) { fs -= 4; ctx.font = font(fs, true); }
      for (let i = 0; i < 5; i++) {
        const base = top + i * rowH + 95;
        guide(ctx, left, width, base);
        if (i === 4) continue;
        ctx.font = font(fs, i === 0); ctx.direction = rtl ? 'rtl' : 'ltr'; ctx.textAlign = 'center';
        if (i === 0) ctx.fillText(text, left + width / 2, base);
        else { ctx.save(); ctx.setLineDash([5, 5]); ctx.lineWidth = 2; ctx.strokeText(text, left + width / 2, base); ctx.restore(); }
      }
    }));
    return blocks;
  }
  const chars = o.mode === 'digits' ? [...'0123456789']
    : [...(rtl ? AR_GROUPS : FR_GROUPS)[o.group - 1]].map((c) => (o.mode === 'lowercase' && !rtl ? c.toLowerCase() : c));
  blocks.push(fig(() => chars.length * rowH, (ctx, left, top, width) => {
    const cell = 86, n = Math.floor(width / cell);
    chars.forEach((c, i) => {
      const base = top + i * rowH + 95;
      guide(ctx, left, width, base);
      for (let k = 0; k < n - 2; k++) { // les deux dernières cases restent vides
        const x = rtl ? left + width - cell * (k + 0.5) : left + cell * (k + 0.5);
        if (k === 0) say(ctx, c, x, base, size, { bold: true, align: 'center', rtl });
        else dotted(ctx, c, x, base);
      }
    });
  }));
  return blocks;
}

// ------------------------------------------------------------------ lecture et mots
function wordsBlocks(r: R, o: Extract<ActivityOptions, { type: 'words' }>, loc: Loc): Block[] {
  const rtl = loc === 'ar';
  const list = shuffle(r, [...WORDS[o.theme]]).slice(0, Math.min(o.count, WORDS[o.theme].length));
  const rows = list.map((w) => {
    const letters = [...w[loc]];
    if (o.mode === 'missing') {
      const spots = letters.map((ch, i) => (/\p{L}/u.test(ch) ? i : -1)).filter((i) => i >= 0);
      const hide = pick(r, spots);
      return { e: w.e, shown: letters.map((ch, i) => (i === hide ? null : ch)), word: w[loc] };
    }
    let mixed = letters;
    for (let k = 0; k < 10 && mixed.join('') === letters.join(''); k++) mixed = shuffle(r, [...letters]);
    return { e: w.e, shown: mixed as (string | null)[], word: w[loc] };
  });
  const rowH = o.mode === 'missing' ? 76 : 120;
  const blocks: Block[] = [{ t: 'text', text: tx(loc, o.mode === 'missing' ? 'missingHelp' : 'shuffleHelp') },
    fig(() => rows.length * rowH, (ctx, left, top, width) => {
      rows.forEach((w, i) => {
        const y = top + i * rowH + 52;
        const ex = rtl ? left + width - 30 : left + 30, tx0 = rtl ? left + width - 80 : left + 80;
        say(ctx, w.e, ex, y, 44, { align: 'center' });
        // Lettres posées une à une (sens de lecture garanti, même en arabe) ; la lettre qui manque est un trait.
        ctx.font = font(34, true); ctx.direction = 'ltr'; ctx.textAlign = 'left';
        let x = tx0;
        for (const ch of w.shown) {
          const cw = ch === null ? 30 : ctx.measureText(ch).width;
          if (rtl) x -= cw;
          if (ch === null) ctx.fillRect(x, y + 4, cw, 4); else ctx.fillText(ch, x, y);
          x += rtl ? -18 : cw + 18;
        }
        if (o.mode === 'shuffle') {
          ctx.save(); ctx.lineWidth = 2; ctx.setLineDash([4, 6]); ctx.beginPath();
          ctx.moveTo(rtl ? left + 20 : left + 80, y + 48); ctx.lineTo(rtl ? left + width - 80 : left + width - 20, y + 48); ctx.stroke(); ctx.restore();
        }
      });
    })];
  if (o.solutions) blocks.push(...solutionBlocks(loc, rows.map((w, i) => `${i + 1}) ${w.word}`), 3));
  return blocks;
}

// ------------------------------------------------------------------ labyrinthe
function mazeBlocks(r: R, o: Extract<ActivityOptions, { type: 'maze' }>, loc: Loc): Block[] {
  const [cols, rows] = o.level === 1 ? [7, 9] : o.level === 2 ? [11, 15] : [16, 22];
  // Murs : bit 1 = haut, 2 = droite, 4 = bas, 8 = gauche. Parcours en profondeur au hasard.
  const walls = new Array<number>(cols * rows).fill(15), seen = new Array<boolean>(cols * rows).fill(false);
  const stack = [0]; seen[0] = true;
  const DIRS = [[0, -1, 1, 4], [1, 0, 2, 8], [0, 1, 4, 1], [-1, 0, 8, 2]] as const;
  while (stack.length) {
    const c = stack[stack.length - 1], x = c % cols, y = Math.floor(c / cols);
    const next = shuffle(r, [...DIRS]).find(([dx, dy]) => {
      const nx = x + dx, ny = y + dy;
      return nx >= 0 && ny >= 0 && nx < cols && ny < rows && !seen[ny * cols + nx];
    });
    if (!next) { stack.pop(); continue; }
    const n = (y + next[1]) * cols + x + next[0];
    walls[c] &= ~next[2]; walls[n] &= ~next[3]; seen[n] = true; stack.push(n);
  }
  walls[0] &= ~1; walls[cols * rows - 1] &= ~4; // entrée en haut, sortie en bas
  return [{ t: 'text', text: tx(loc, 'mazeHelp') }, fig((w) => Math.floor(w / cols) * rows + 4, (ctx, left, top, width) => {
    const cell = Math.floor(width / cols), x0 = left + Math.floor((width - cell * cols) / 2), y0 = top + 2;
    ctx.lineWidth = 4; ctx.lineCap = 'square'; ctx.beginPath();
    for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) {
      const w = walls[y * cols + x], px = x0 + x * cell, py = y0 + y * cell;
      if (w & 1) { ctx.moveTo(px, py); ctx.lineTo(px + cell, py); }
      if (w & 8) { ctx.moveTo(px, py); ctx.lineTo(px, py + cell); }
      if (x === cols - 1 && w & 2) { ctx.moveTo(px + cell, py); ctx.lineTo(px + cell, py + cell); }
      if (y === rows - 1 && w & 4) { ctx.moveTo(px, py + cell); ctx.lineTo(px + cell, py + cell); }
    }
    for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) { // murs intérieurs droite et bas
      const w = walls[y * cols + x], px = x0 + x * cell, py = y0 + y * cell;
      if (x < cols - 1 && w & 2) { ctx.moveTo(px + cell, py); ctx.lineTo(px + cell, py + cell); }
      if (y < rows - 1 && w & 4) { ctx.moveTo(px, py + cell); ctx.lineTo(px + cell, py + cell); }
    }
    ctx.stroke();
    const es = Math.round(cell * 0.62);
    say(ctx, '🐭', x0 + cell / 2, y0 + cell / 2 + es * 0.36, es, { align: 'center' });
    say(ctx, '🧀', x0 + (cols - 0.5) * cell, y0 + (rows - 0.5) * cell + es * 0.36, es, { align: 'center' });
  })];
}

// ------------------------------------------------------------------ mots mêlés
function wordsearchBlocks(r: R, o: Extract<ActivityOptions, { type: 'wordsearch' }>, loc: Loc): Block[] {
  const n = o.level === 1 ? 8 : o.level === 2 ? 10 : 12, want = o.level === 1 ? 5 : o.level === 2 ? 7 : 9;
  // En arabe, le sens de lecture va de droite à gauche : les directions sont retournées.
  const flip = loc === 'ar' ? -1 : 1;
  const dirs = ([[1, 0], [0, 1], [1, 1], [1, -1]] as const).slice(0, o.level === 1 ? 2 : o.level === 2 ? 3 : 4).map(([dx, dy]) => [dx * flip, dy] as const);
  const grid: (string | null)[] = new Array(n * n).fill(null);
  const placed: Word[] = [];
  for (const w of shuffle(r, [...WORDS[o.theme]])) {
    if (placed.length >= want) break;
    const letters = gridLetters(w[loc], loc);
    if (letters.length > n || letters.length < 2) continue;
    for (let tries = 0; tries < 200; tries++) {
      const [dx, dy] = pick(r, dirs), x = int(r, 0, n - 1), y = int(r, 0, n - 1);
      const ex = x + dx * (letters.length - 1), ey = y + dy * (letters.length - 1);
      if (ex < 0 || ey < 0 || ex >= n || ey >= n) continue;
      if (!letters.every((ch, i) => { const g = grid[(y + dy * i) * n + x + dx * i]; return g === null || g === ch; })) continue;
      letters.forEach((ch, i) => { grid[(y + dy * i) * n + x + dx * i] = ch; });
      placed.push(w);
      break;
    }
  }
  const fill = loc === 'fr' ? FR_LETTERS : AR_LETTERS;
  const cells = grid.map((g) => g ?? pick(r, fill));
  const rowH = 46, listRows = Math.ceil(placed.length / 2);
  return [{ t: 'text', text: tx(loc, 'wordsearchHelp') },
    fig((w) => Math.min(Math.floor(w / n), 52) * n + 4, (ctx, left, top, width) => {
      const cell = Math.min(Math.floor(width / n), 52), x0 = left + Math.floor((width - cell * n) / 2);
      ctx.lineWidth = 3; ctx.strokeRect(x0, top + 2, cell * n, cell * n);
      cells.forEach((ch, i) => {
        const x = x0 + (i % n + 0.5) * cell, y = top + 2 + (Math.floor(i / n) + 0.5) * cell + cell * 0.2;
        say(ctx, ch, x, y, Math.round(cell * 0.56), { bold: true, align: 'center' });
      });
    }),
    fig(() => listRows * rowH, (ctx, left, top, width) => {
      const colW = width / 2, rtl = loc === 'ar';
      placed.forEach((w, i) => {
        const col = i % 2, row = Math.floor(i / 2), y = top + row * rowH + 32;
        const bx = rtl ? left + width - col * colW - 26 : left + col * colW + 4;
        ctx.lineWidth = 2; ctx.strokeRect(bx, y - 20, 22, 22);
        say(ctx, `${w.e} ${w[loc]}`, rtl ? bx - 10 : bx + 34, y, 26, { align: rtl ? 'right' : 'left', rtl });
      });
    })];
}

// ------------------------------------------------------------------ sudoku
type Grid = number[];
function sudokuBox(size: 4 | 6 | 9): [number, number] { return size === 4 ? [2, 2] : size === 6 ? [3, 2] : [3, 3]; } // [largeur, hauteur] d'un bloc

/** Nombre de solutions (on s'arrête à 2). */
function countSolutions(g: Grid, size: number, bw: number, bh: number, limit = 2): number {
  const full = (1 << (size + 1)) - 2;
  let count = 0;
  const cand = (i: number) => {
    const r = Math.floor(i / size), c = i % size, br = r - (r % bh), bc = c - (c % bw);
    let used = 0;
    for (let k = 0; k < size; k++) { used |= 1 << g[r * size + k]; used |= 1 << g[k * size + c]; }
    for (let y = br; y < br + bh; y++) for (let x = bc; x < bc + bw; x++) used |= 1 << g[y * size + x];
    return full & ~used;
  };
  const solve = (): void => {
    let best = -1, bestMask = 0, bestN = 99;
    for (let i = 0; i < g.length; i++) {
      if (g[i]) continue;
      const m = cand(i), cnt = popcount(m);
      if (cnt < bestN) { best = i; bestMask = m; bestN = cnt; if (cnt <= 1) break; }
    }
    if (best < 0) { count++; return; }
    for (let d = 1; d <= size && count < limit; d++) {
      if (!(bestMask & (1 << d))) continue;
      g[best] = d; solve(); g[best] = 0;
    }
  };
  solve();
  return count;
}
const popcount = (m: number) => { let c = 0; while (m) { m &= m - 1; c++; } return c; };

export function makeSudoku(r: R, size: 4 | 6 | 9, level: Level): { puzzle: Grid; solution: Grid } {
  const [bw, bh] = sudokuBox(size);
  // Grille complète : motif régulier, puis mélange des chiffres, des lignes dans les bandes, des bandes, des colonnes, des piles.
  const digits = shuffle(r, Array.from({ length: size }, (_, i) => i + 1));
  const bands = shuffle(r, Array.from({ length: size / bh }, (_, i) => i));
  const stacks = shuffle(r, Array.from({ length: size / bw }, (_, i) => i));
  const rowsOrder = bands.flatMap((b) => shuffle(r, Array.from({ length: bh }, (_, i) => b * bh + i)));
  const colsOrder = stacks.flatMap((s) => shuffle(r, Array.from({ length: bw }, (_, i) => s * bw + i)));
  const base = (row: number, col: number) => (bw * (row % bh) + Math.floor(row / bh) + col) % size;
  const solution: Grid = [];
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) solution.push(digits[base(rowsOrder[y], colsOrder[x])]);
  const target = { 4: [10, 8, 6], 6: [22, 18, 14], 9: [42, 34, 28] }[size][level - 1];
  const puzzle = [...solution];
  let givens = size * size;
  for (const i of shuffle(r, Array.from({ length: size * size }, (_, k) => k))) {
    if (givens <= target) break;
    const keep = puzzle[i];
    puzzle[i] = 0;
    if (countSolutions([...puzzle], size, bw, bh) !== 1) puzzle[i] = keep; else givens--;
  }
  return { puzzle, solution };
}

function sudokuFigure(g: Grid, size: 4 | 6 | 9, maxCell: number): Block {
  const [bw, bh] = sudokuBox(size);
  return fig((w) => Math.min(Math.floor(w / size), maxCell) * size + 6, (ctx, left, top, width) => {
    const cell = Math.min(Math.floor(width / size), maxCell), x0 = left + Math.floor((width - cell * size) / 2), y0 = top + 3;
    for (let k = 0; k <= size; k++) {
      ctx.lineWidth = k % bw === 0 ? 4 : 1.5; ctx.beginPath(); ctx.moveTo(x0 + k * cell, y0); ctx.lineTo(x0 + k * cell, y0 + size * cell); ctx.stroke();
      ctx.lineWidth = k % bh === 0 ? 4 : 1.5; ctx.beginPath(); ctx.moveTo(x0, y0 + k * cell); ctx.lineTo(x0 + size * cell, y0 + k * cell); ctx.stroke();
    }
    g.forEach((d, i) => {
      if (!d) return;
      say(ctx, String(d), x0 + (i % size + 0.5) * cell, y0 + (Math.floor(i / size) + 0.5) * cell + cell * 0.2, Math.round(cell * 0.56), { bold: true, align: 'center' });
    });
  });
}

function sudokuBlocks(r: R, o: Extract<ActivityOptions, { type: 'sudoku' }>, loc: Loc): Block[] {
  const { puzzle, solution } = makeSudoku(r, o.size, o.level);
  const blocks: Block[] = [{ t: 'text', text: tx(loc, 'sudokuHelp', { n: o.size }) }, sudokuFigure(puzzle, o.size, 100)];
  if (o.solutions) blocks.push({ t: 'divider' }, { t: 'small', text: tx(loc, 'solutions') }, sudokuFigure(solution, o.size, 28));
  return blocks;
}

// ------------------------------------------------------------------ relier les points (coordonnées de 0 à 100)
const heart: [number, number][] = [[50, 28], [62, 13], [78, 8], [92, 18], [95, 36], [85, 55], [68, 72], [50, 92], [32, 72], [15, 55], [5, 36], [8, 18], [22, 8], [38, 13]];
const star = Array.from({ length: 10 }, (_, i) => {
  const a = -Math.PI / 2 + (i * Math.PI) / 5, rr = i % 2 ? 20 : 48;
  return [50 + rr * Math.cos(a), 54 + rr * Math.sin(a)] as [number, number];
});
export const DOT_SHAPES: Record<Shape, [number, number][]> = {
  star, heart,
  house: [[20, 95], [20, 50], [8, 50], [50, 10], [92, 50], [80, 50], [80, 95], [60, 95], [60, 70], [40, 70], [40, 95]],
  fish: [[8, 50], [28, 30], [52, 24], [72, 34], [92, 18], [86, 50], [92, 82], [72, 66], [52, 76], [28, 70]],
  boat: [[22, 86], [6, 64], [46, 64], [46, 8], [86, 64], [94, 64], [78, 86]],
  rocket: [[50, 4], [64, 24], [64, 64], [80, 86], [62, 78], [56, 94], [44, 94], [38, 78], [20, 86], [36, 64], [36, 24]],
  tree: [[50, 4], [74, 30], [60, 30], [84, 55], [66, 55], [94, 80], [57, 80], [57, 96], [43, 96], [43, 80], [6, 80], [34, 55], [16, 55], [40, 30], [26, 30]],
  cat: [[22, 92], [14, 46], [12, 6], [36, 26], [64, 26], [88, 6], [86, 46], [78, 92], [50, 96]],
};

function dotsBlocks(r: R, o: Extract<ActivityOptions, { type: 'dots' }>, loc: Loc): Block[] {
  const shape = o.shape === 'random' ? pick(r, SHAPES) : o.shape;
  const pts = DOT_SHAPES[shape];
  const cx = pts.reduce((s, p) => s + p[0], 0) / pts.length, cy = pts.reduce((s, p) => s + p[1], 0) / pts.length;
  return [{ t: 'text', text: tx(loc, 'dotsHelp', { n: pts.length }) }, fig((w) => Math.min(w, 500) + 20, (ctx, left, top, width) => {
    const side = Math.min(width, 500) - 40, x0 = left + (width - side) / 2, y0 = top + 20;
    pts.forEach(([px, py], i) => {
      const x = x0 + (px / 100) * side, y = y0 + (py / 100) * side;
      ctx.beginPath(); ctx.arc(x, y, i === 0 ? 7 : 5, 0, Math.PI * 2); ctx.fill();
      // Le numéro est posé à l'extérieur de la forme, pour ne pas gêner le trait.
      let dx = px - cx, dy = py - cy;
      const len = Math.hypot(dx, dy) || 1; dx /= len; dy /= len;
      say(ctx, String(i + 1), x + dx * 22, y + dy * 22 + 8, i === 0 ? 26 : 22, { bold: i === 0, align: 'center' });
    });
  })];
}

// ------------------------------------------------------------------ fiche complète
export function buildActivity(o: ActivityOptions, loc: Loc, seed: number, childName?: string | null): TicketSpec {
  const r = rng(seed);
  const title = activityTitle(o)[loc];
  const head: Block[] = [{ t: 'title', text: title }, childName ? { t: 'subtitle', text: tx(loc, 'forChild', { name: childName }) } : { t: 'small', text: tx(loc, 'name') }];
  let body: Block[];
  switch (o.type) {
    case 'calc': body = calcBlocks(r, o, loc); break;
    case 'writing': body = writingBlocks(o, loc); break;
    case 'words': body = wordsBlocks(r, o, loc); break;
    case 'maze': body = mazeBlocks(r, o, loc); break;
    case 'wordsearch': body = wordsearchBlocks(r, o, loc); break;
    case 'sudoku': body = sudokuBlocks(r, o, loc); break;
    case 'dots': body = dotsBlocks(r, o, loc); break;
  }
  return { header: true, rtl: loc === 'ar', blocks: [...head, ...body] };
}
