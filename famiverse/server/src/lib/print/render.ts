import fs from 'node:fs';
import path from 'node:path';
import { createCanvas, GlobalFonts, loadImage, Path2D, type Image, type SKRSContext2D } from '@napi-rs/canvas';
import type { Run } from '../rich.js';

/**
 * Rendu des tickets en IMAGE côté serveur (largeur 576 points = 72 mm imprimables sur papier 80 mm, 8 points/mm).
 * L'image noir et blanc produite ici sert à la fois d'aperçu à l'écran et de contenu envoyé à l'imprimante :
 * l'aperçu est donc identique au papier. L'arabe (mise en forme, droite à gauche) et les emojis sont dessinés
 * par le moteur graphique, sans dépendre des polices de l'imprimante.
 */
export const PAPER_DOTS = 576;
export const DOTS_PER_MM = 8;

export interface PrintSettings {
  marginSideMm: number;   // marge à gauche et à droite
  marginBottomMm: number; // marge blanche sous le contenu
  density: 'light' | 'normal' | 'dark';
  feedLines: number;      // avance papier avant la coupe
  autoCut: boolean;
}
export const DEFAULT_SETTINGS: PrintSettings = { marginSideMm: 2, marginBottomMm: 6, density: 'normal', feedLines: 3, autoCut: true };

export type Block =
  | { t: 'title' | 'subtitle' | 'heading' | 'text' | 'small' | 'center'; text: string }
  | { t: 'check'; text: string; checked: boolean; note?: string }
  | { t: 'row'; label: string; value: string; bold?: boolean }
  | { t: 'bar'; value: number; label?: string }
  | { t: 'quote'; text: string; by?: string }
  | { t: 'divider' }
  | { t: 'space'; h: number }
  // Image (éditeur de documents) : chargée d'avance par prepareImages ; sans elle, rien n'est dessiné.
  | { t: 'image'; path: string; caption?: string; img?: Image }
  // Dessin libre (jeux et exercices des bibliothèques) : hauteur selon la largeur utile, dessin en noir.
  | { t: 'figure'; height: (width: number) => number; draw: (ctx: SKRSContext2D, left: number, top: number, width: number) => void }
  | RichBlock;

/** Paragraphe de l'éditeur de texte riche : morceaux mis en forme, puce / numéro / case, retrait, citation, code. */
export interface RichBlock {
  t: 'rich'; runs: Run[]; size: number; bold?: boolean; rtl?: boolean; align?: 'center' | 'right' | 'justify';
  indent?: number; marker?: string; check?: boolean; quote?: boolean; code?: boolean; before?: number;
}

export interface TicketSpec {
  header: boolean; // logo + nom FAMIVERSE (jamais sur les images et coloriages)
  rtl: boolean;
  blocks: Block[];
}

let fontsLoaded = false;
/** Charge les polices (latin, arabe, emojis) une seule fois. */
export function loadFonts(dirs: string[]): void {
  if (fontsLoaded) return;
  fontsLoaded = true;
  for (const d of dirs) if (d && fs.existsSync(d)) GlobalFonts.loadFontsFromDir(d);
}
export const fontDirs = (configured?: string) =>
  [configured ?? '', '/usr/share/fonts/truetype/famiverse', '/usr/share/fonts/truetype/noto'].filter((d, i, a) => d && a.indexOf(d) === i).map((d) => path.resolve(d));

const FAMILY = '"Noto Sans", "Noto Sans Arabic", "Noto Color Emoji", sans-serif';
const font = (size: number, bold = false) => `${bold ? 'bold ' : ''}${size}px ${FAMILY}`;

// Logo FAMIVERSE monochrome (chapeau de magicien sur un coffre, étoiles), dessiné en vecteurs.
const LOGO_PATHS: { d: string; fill: boolean }[] = [
  { d: 'M30 58 L36 30 Q64 18 92 30 L98 58 Z', fill: true },                // chapeau
  { d: 'M30 60 L98 60 L94 70 L34 70 Z', fill: false },                     // bord du chapeau
  { d: 'M36 68 H92 Q100 68 100 76 V100 Q100 108 92 108 H36 Q28 108 28 100 V76 Q28 68 36 68 Z', fill: false }, // coffre
  { d: 'M28 80 H100 V86 H28 Z', fill: true },                              // bande du coffre
  { d: 'M58 76 H70 V92 H58 Z', fill: true },                               // serrure
  { d: 'M104 9 L106.4 14.8 L112.6 15.2 L107.8 19.2 L109.3 25.3 L104 22 L98.7 25.3 L100.2 19.2 L95.4 15.2 L101.6 14.8 Z', fill: true },
  { d: 'M22 24 L23.6 27.8 L27.7 28.1 L24.5 30.8 L25.5 34.8 L22 32.7 L18.5 34.8 L19.5 30.8 L16.3 28.1 L20.4 27.8 Z', fill: true },
];

function drawLogo(ctx: SKRSContext2D, cx: number, y: number, size: number) {
  ctx.save();
  ctx.translate(cx - size / 2, y);
  ctx.scale(size / 128, size / 128);
  ctx.fillStyle = '#000'; ctx.strokeStyle = '#000'; ctx.lineWidth = 5; ctx.lineJoin = 'round';
  for (const p of LOGO_PATHS) {
    const path2 = new Path2D(p.d);
    if (p.fill) ctx.fill(path2); else ctx.stroke(path2);
  }
  ctx.restore();
}

/** Coupe un texte en lignes qui tiennent dans la largeur donnée (mots entiers ; mot trop long coupé). */
function wrap(ctx: SKRSContext2D, text: string, width: number): string[] {
  const out: string[] = [];
  for (const para of text.split('\n')) {
    let line = '';
    for (const word of para.split(/\s+/).filter(Boolean)) {
      const next = line ? `${line} ${word}` : word;
      if (ctx.measureText(next).width <= width || !line) {
        if (!line && ctx.measureText(word).width > width) {
          // mot plus large que la ligne : on le coupe
          let part = '';
          for (const ch of [...word]) {
            if (ctx.measureText(part + ch).width > width && part) { out.push(part); part = ''; }
            part += ch;
          }
          line = part;
        } else line = next;
      } else { out.push(line); line = word; }
    }
    out.push(line);
  }
  return out;
}

/** Dessine le ticket ; en mode « mesure », ne fait que calculer la hauteur. */
function draw(ctx: SKRSContext2D, spec: TicketSpec, s: PrintSettings, measureOnly: boolean): number {
  const margin = Math.round(s.marginSideMm * DOTS_PER_MM);
  const left = margin, right = PAPER_DOTS - margin, width = right - left;
  const startX = spec.rtl ? right : left;
  const align = (a: 'start' | 'center' | 'end') => {
    ctx.textAlign = a === 'center' ? 'center' : (a === 'start') !== spec.rtl ? 'left' : 'right';
  };
  ctx.direction = spec.rtl ? 'rtl' : 'ltr';
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = '#000'; ctx.strokeStyle = '#000';
  let y = 12;
  const text = (str: string, size: number, opts: { bold?: boolean; align?: 'start' | 'center' | 'end'; indent?: number; gap?: number } = {}) => {
    ctx.font = font(size, opts.bold);
    const indent = opts.indent ?? 0;
    for (const line of wrap(ctx, str, width - indent)) {
      y += Math.round(size * 1.3);
      if (!measureOnly) {
        align(opts.align ?? 'start');
        const x = opts.align === 'center' ? (left + right) / 2 : spec.rtl ? right - indent : left + indent;
        ctx.fillText(line, x, y - Math.round(size * 0.28));
      }
    }
    y += opts.gap ?? 4;
  };

  if (spec.header) {
    if (!measureOnly) drawLogo(ctx, PAPER_DOTS / 2, y, 104);
    y += 104;
    text('FAMIVERSE', 40, { bold: true, align: 'center', gap: 6 });
    if (!measureOnly) dashed(ctx, left, right, y);
    y += 14;
  }

  for (const b of spec.blocks) {
    switch (b.t) {
      case 'title': text(b.text, 38, { bold: true, align: 'center' }); break;
      case 'subtitle': text(b.text, 24, { align: 'center', gap: 8 }); break;
      case 'center': text(b.text, 26, { align: 'center' }); break;
      case 'heading': y += 8; text(b.text, 28, { bold: true, gap: 6 }); break;
      case 'text': text(b.text, 25); break;
      case 'small': text(b.text, 21); break;
      case 'check': {
        const box = 28, top = y + 8;
        if (!measureOnly) {
          ctx.lineWidth = 3;
          const bx = spec.rtl ? right - box : left;
          ctx.strokeRect(bx + 1.5, top + 1.5, box - 3, box - 3);
          if (b.checked) {
            ctx.lineWidth = 4; ctx.beginPath();
            ctx.moveTo(bx + 6, top + box / 2); ctx.lineTo(bx + box / 2 - 1, top + box - 7); ctx.lineTo(bx + box - 5, top + 5); ctx.stroke();
          }
        }
        text(b.text, 26, { indent: box + 14, gap: 0 });
        if (b.note) text(b.note, 20, { indent: box + 14, gap: 0 });
        y = Math.max(y, top + box) + 8;
        break;
      }
      case 'row': {
        ctx.font = font(26, b.bold);
        y += 34;
        if (!measureOnly) {
          align('start'); ctx.fillText(b.label, startX, y - 8);
          // La valeur (nombre, « +10 ») est toujours écrite de gauche à droite, même en arabe.
          ctx.direction = 'ltr'; ctx.textAlign = spec.rtl ? 'left' : 'right';
          ctx.fillText(b.value, spec.rtl ? left : right, y - 8);
          ctx.direction = spec.rtl ? 'rtl' : 'ltr';
        }
        y += 4;
        break;
      }
      case 'bar': {
        if (b.label) text(b.label, 21, { gap: 2 });
        const h = 22;
        if (!measureOnly) {
          ctx.lineWidth = 3; ctx.strokeRect(left + 1.5, y + 1.5, width - 3, h - 3);
          const w = Math.round((width - 8) * Math.max(0, Math.min(1, b.value)));
          if (w > 0) ctx.fillRect(spec.rtl ? right - 4 - w : left + 4, y + 4, w, h - 8);
        }
        y += h + 8;
        break;
      }
      case 'quote': {
        const top = y + 6;
        y += 14;
        text(`« ${b.text} »`, 25, { indent: 18 });
        if (b.by) text(`— ${b.by}`, 21, { align: 'end' });
        if (!measureOnly) { ctx.lineWidth = 3; ctx.strokeRect(left + 1.5, top, width - 3, y - top + 4); }
        y += 14;
        break;
      }
      case 'image': {
        if (!b.img) break;
        // Toute la largeur au plus, jamais plus haute que 1,5 fois la largeur du ticket, jamais agrandie plus de 2 fois.
        const scale = Math.min(width / b.img.width, (PAPER_DOTS * 1.5) / b.img.height, 2);
        const w = Math.max(1, Math.round(b.img.width * scale)), h = Math.max(1, Math.round(b.img.height * scale));
        y += 6;
        if (!measureOnly) ctx.drawImage(b.img, Math.round((left + right - w) / 2), y, w, h);
        y += h + 6;
        if (b.caption) text(b.caption, 21, { align: 'center' });
        break;
      }
      case 'figure': {
        const h = Math.round(b.height(width));
        y += 6;
        if (!measureOnly) { ctx.save(); ctx.fillStyle = '#000'; ctx.strokeStyle = '#000'; b.draw(ctx, left, y, width); ctx.restore(); }
        y += h + 6;
        break;
      }
      case 'divider': if (!measureOnly) dashed(ctx, left, right, y + 10); y += 22; break;
      case 'space': y += b.h; break;
      case 'rich': y = drawRich(ctx, b, left, right, y, spec.rtl, measureOnly); break;
    }
  }
  return y + Math.round(s.marginBottomMm * DOTS_PER_MM);
}

// ——— Texte riche ———
const FAMILIES = {
  sans: FAMILY,
  serif: '"Noto Serif", "Noto Sans Arabic", "Noto Color Emoji", serif',
  mono: '"Noto Mono", "Noto Sans Arabic", "Noto Color Emoji", monospace',
};
const SIZE_FACTOR = { small: 0.8, large: 1.3, huge: 1.7 } as const;
const RTL_CHAR = /[֐-ࣿיִ-﷿ﹰ-﻿]/;
const LTR_CHAR = /[A-Za-z0-9À-ɏ]/;
const LATIN_LETTER = /[A-Za-zÀ-ɏ]/; // les chiffres ne décident pas du sens d'un paragraphe
/** Couleur des fonds (surlignage, code) sur le papier : un gris clair, quelle que soit la couleur choisie à l'écran. */
const PAPER_GREY = '#efefef';

interface Piece { text: string; run: Run; css: string; px: number; w: number; space: boolean; dir: 'ltr' | 'rtl' | null; extra: number }

/** Sens du paragraphe : celui choisi, sinon celui de la première lettre (comme dir="auto"), sinon celui du ticket. */
export function richDirection(runs: Run[], forced: boolean | undefined, ticketRtl: boolean): boolean {
  if (forced) return true;
  for (const r of runs) for (const ch of r.text) { if (RTL_CHAR.test(ch)) return true; if (LATIN_LETTER.test(ch)) return false; }
  return ticketRtl;
}

function drawRich(ctx: SKRSContext2D, b: RichBlock, left: number, right: number, y0: number, ticketRtl: boolean, measureOnly: boolean): number {
  const rtl = richDirection(b.runs, b.rtl, ticketRtl);
  const level = (b.indent ?? 0) * 36, mark = b.marker !== undefined || b.check !== undefined ? 44 : 0, quote = b.quote ? 24 : 0;
  const startPad = level + mark + quote + (b.code ? 10 : 0), endPad = b.code ? 10 : 0;
  const boxL = rtl ? left + endPad : left + startPad, boxR = rtl ? right - startPad : right - endPad, boxW = boxR - boxL;
  let y = y0 + (b.before ?? 0) + (b.code || b.quote ? 4 : 0);
  const top = y;

  const cssOf = (r: Run) => {
    let px = b.size * (r.size ? SIZE_FACTOR[r.size] : 1);
    if (r.script) px *= 0.65;
    const fam = b.code || r.code || r.font === 'monospace' ? FAMILIES.mono : r.font === 'serif' ? FAMILIES.serif : FAMILIES.sans;
    return { px: Math.round(px), css: `${r.italic ? 'italic ' : ''}${b.bold || r.bold ? 'bold ' : ''}${Math.round(px)}px ${fam}` };
  };
  const piece = (text: string, r: Run): Piece => {
    const { css, px } = cssOf(r);
    ctx.font = css;
    const space = /^\s+$/.test(text);
    return { text, run: r, css, px, w: ctx.measureText(text).width, space, dir: space ? null : RTL_CHAR.test(text) ? 'rtl' : LTR_CHAR.test(text) ? 'ltr' : null, extra: 0 };
  };

  // Découpe en mots (les espaces gardent la mise en forme de leur morceau), puis en lignes.
  const lines: Piece[][] = [[]];
  let used = 0;
  for (const r of b.runs) {
    for (const tok of r.text.replace(/\t/g, '    ').split(/(\s+)/).filter(Boolean)) {
      let p = piece(tok, r);
      const line = lines[lines.length - 1];
      if (p.space) { if (line.length) { line.push(p); used += p.w; } continue; }
      if (used + p.w > boxW && line.length) {
        while (line.length && line[line.length - 1].space) used -= line.pop()!.w;
        lines.push([]); used = 0;
      }
      // Mot plus large que la ligne : coupé en morceaux.
      while (p.w > boxW && [...p.text].length > 1) {
        let part = '';
        for (const ch of [...p.text]) { if (piece(part + ch, r).w > boxW && part) break; part += ch; }
        lines[lines.length - 1].push(piece(part, r));
        lines.push([]); used = 0;
        p = piece(p.text.slice(part.length), r);
      }
      lines[lines.length - 1].push(p); used += p.w;
    }
  }
  const base = cssOf({ text: '' }).px;
  lines.forEach((line, li) => {
    while (line.length && line[line.length - 1].space) line.pop();
    const px = Math.max(base, ...line.map((p) => (p.run.script ? base : p.px)));
    const lh = Math.round(px * 1.32);
    const baseline = y + Math.round(lh * 0.78);
    // Sens de chaque mot (les espaces prennent celui de leurs voisins), puis ordre à l'écran.
    const dirs = line.map((p) => p.dir);
    line.forEach((p, i) => {
      if (p.dir) return;
      const prev = dirs.slice(0, i).reverse().find(Boolean), next = dirs.slice(i + 1).find(Boolean);
      p.dir = prev && prev === next ? prev : rtl ? 'rtl' : 'ltr';
    });
    const groups: Piece[][] = [];
    for (const p of line) { const g = groups[groups.length - 1]; if (g && g[0].dir === p.dir) g.push(p); else groups.push([p]); }
    const visual = (rtl ? groups.reverse() : groups).flatMap((g) => (g[0].dir === 'rtl' ? [...g].reverse() : g));
    const total = visual.reduce((n, p) => n + p.w, 0);
    const spaces = visual.filter((p) => p.space);
    const fill = b.align === 'justify' && li < lines.length - 1 && spaces.length > 0;
    if (fill) for (const p of spaces) p.extra = (boxW - total) / spaces.length;
    let x = fill ? boxL : b.align === 'center' ? (boxL + boxR - total) / 2 : b.align === 'right' || rtl ? boxR - total : boxL;
    if (!measureOnly) {
      if (b.code) { ctx.fillStyle = PAPER_GREY; ctx.fillRect(left + level + quote, y, right - left - level - quote, lh); }
      for (const p of visual) {
        const w = p.w + p.extra;
        if (p.run.background && !b.code) { ctx.fillStyle = PAPER_GREY; ctx.fillRect(x, y + 2, w, lh - 2); }
        ctx.fillStyle = '#000'; ctx.strokeStyle = '#000';
        ctx.font = p.css; ctx.direction = p.dir === 'rtl' ? 'rtl' : 'ltr'; ctx.textAlign = p.dir === 'rtl' ? 'right' : 'left';
        const shift = p.run.script === 'super' ? -Math.round(px * 0.38) : p.run.script === 'sub' ? Math.round(px * 0.18) : 0;
        if (!p.space) ctx.fillText(p.text, p.dir === 'rtl' ? x + p.w : x, baseline + shift);
        const thick = Math.max(2, Math.round(p.px / 14));
        if (p.run.underline || p.run.link) ctx.fillRect(x, baseline + shift + 3, w, thick);
        if (p.run.strike) ctx.fillRect(x, baseline + shift - Math.round(p.px * 0.3), w, thick);
        x += w;
      }
    }
    y += lh;
  });

  if (!measureOnly) {
    ctx.fillStyle = '#000'; ctx.strokeStyle = '#000';
    const firstBase = top + Math.round(Math.round(base * 1.32) * 0.78);
    const markX = rtl ? right - level - quote - mark : left + level + quote; // début de la zone de la puce
    if (b.check !== undefined) {
      const box = Math.round(base * 1.05), bx = rtl ? markX + mark - box - 4 : markX + 4, by = firstBase - box + 4;
      ctx.lineWidth = 3; ctx.strokeRect(bx + 1.5, by + 1.5, box - 3, box - 3);
      if (b.check) {
        ctx.lineWidth = 4; ctx.beginPath();
        ctx.moveTo(bx + 6, by + box / 2); ctx.lineTo(bx + box / 2 - 1, by + box - 7); ctx.lineTo(bx + box - 5, by + 5); ctx.stroke();
      }
    } else if (b.marker !== undefined) {
      ctx.font = font(b.size, b.bold); ctx.direction = 'ltr';
      ctx.textAlign = rtl ? 'right' : 'left';
      ctx.fillText(b.marker, rtl ? markX + mark - 4 : markX + 4, firstBase);
    }
    if (b.quote) { const qx = rtl ? right - level - 6 : left + level; ctx.fillRect(qx, top, 6, y - top); }
    ctx.direction = ticketRtl ? 'rtl' : 'ltr';
  }
  return y + (b.code || b.quote ? 4 : 2);
}

function dashed(ctx: SKRSContext2D, x1: number, x2: number, y: number) {
  ctx.save(); ctx.lineWidth = 2; ctx.setLineDash([10, 8]);
  ctx.beginPath(); ctx.moveTo(x1, y); ctx.lineTo(x2, y); ctx.stroke(); ctx.restore();
}

/** Charge les images d'un ticket avant le rendu (le dessin lui-même est synchrone). Image illisible : ignorée. */
export async function prepareImages(spec: TicketSpec): Promise<TicketSpec> {
  for (const b of spec.blocks) {
    if (b.t === 'image' && !b.img) {
      try { b.img = await loadImage(fs.readFileSync(b.path)); } catch { /* image absente ou abîmée : ce bloc n'est pas imprimé */ }
    }
  }
  return spec;
}

const THRESHOLD: Record<PrintSettings['density'], number> = { light: 100, normal: 135, dark: 170 };
const GAMMA = 2.4;

/**
 * Produit l'image noir et blanc du ticket (PNG) : c'est exactement ce qui sera imprimé.
 * Conversion en 1 bit par diffusion d'erreur (Floyd–Steinberg) pour que les emojis restent lisibles ;
 * la « densité » règle le seuil (plus foncé = plus de points noirs).
 */
export { font as ticketFont };
export function renderTicket(spec: TicketSpec, s: PrintSettings): { png: Buffer; width: number; height: number } {
  const probe = createCanvas(PAPER_DOTS, 10).getContext('2d');
  const height = Math.min(Math.max(draw(probe, spec, s, true), 40), 20000);
  const canvas = createCanvas(PAPER_DOTS, height);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, PAPER_DOTS, height);
  draw(ctx, spec, s, false);

  const img = ctx.getImageData(0, 0, PAPER_DOTS, height);
  const d = img.data, n = PAPER_DOTS * height;
  const lum = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const a = d[i * 4 + 3] / 255;
    const l = 255 - a * (255 - (0.299 * d[i * 4] + 0.587 * d[i * 4 + 1] + 0.114 * d[i * 4 + 2]));
    // Les couleurs claires des emojis (jaune, or) disparaîtraient sur papier thermique : on les assombrit.
    lum[i] = 255 * (l / 255) ** GAMMA;
  }
  const th = THRESHOLD[s.density];
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < PAPER_DOTS; x++) {
      const i = y * PAPER_DOTS + x, old = lum[i], nv = old < th ? 0 : 255, err = old - nv;
      lum[i] = nv;
      if (x + 1 < PAPER_DOTS) lum[i + 1] += (err * 7) / 16;
      if (y + 1 < height) {
        if (x > 0) lum[i + PAPER_DOTS - 1] += (err * 3) / 16;
        lum[i + PAPER_DOTS] += (err * 5) / 16;
        if (x + 1 < PAPER_DOTS) lum[i + PAPER_DOTS + 1] += err / 16;
      }
    }
  }
  for (let i = 0; i < n; i++) {
    const v = lum[i] === 0 ? 0 : 255;
    d[i * 4] = d[i * 4 + 1] = d[i * 4 + 2] = v; d[i * 4 + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  return { png: canvas.toBuffer('image/png'), width: PAPER_DOTS, height };
}
