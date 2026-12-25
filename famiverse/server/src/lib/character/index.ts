import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { createCanvas, loadImage, type SKRSContext2D } from '@napi-rs/canvas';
import type { DB } from '../../db.js';
import { todayIn } from '../age.js';
import type { Block } from '../print/render.js';
import { characterHash, familyTimezone, levelFor } from '../profiles.js';
import { engine, type Character, type Lock } from './engine.js';

export type Season = 'hiver' | 'printemps' | 'fetes' | 'anniversaire';

/** Date de fin de la collection « Fêtes » (ouverte par un parent), ou null si elle est fermée. */
export function fetesUntil(db: DB, familyId: number): string | null {
  const row = db.prepare("SELECT value FROM setting WHERE family_id = ? AND key = 'character_fetes'").get(familyId) as { value: string } | undefined;
  const until = row ? (JSON.parse(row.value) as { until: string | null }).until : null;
  return until && until >= todayIn(familyTimezone(db, familyId)) ? until : null;
}

/** Collections ouvertes aujourd'hui pour un enfant. */
export function openSeasons(db: DB, child: { family_id: number; birth_date: string | null }): Season[] {
  const today = todayIn(familyTimezone(db, child.family_id)), md = today.slice(5), month = Number(today.slice(5, 7)), year = Number(today.slice(0, 4));
  const out: Season[] = [];
  if (month === 12 || month <= 2) out.push('hiver');
  if (month >= 3 && month <= 5) out.push('printemps');
  if (fetesUntil(db, child.family_id)) out.push('fetes');
  const leap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
  const bd = child.birth_date?.slice(5);
  if (bd && (bd === '02-29' && !leap ? '02-28' : bd) === md) out.push('anniversaire');
  return out;
}

/**
 * Enregistre les pièces que l'enfant vient de mériter (niveau, badge, saison) et renvoie toutes ses pièces.
 * Rien n'est jamais retiré : un niveau perdu ou une saison finie ne reprend pas une pièce.
 */
export function syncItems(db: DB, childId: number): Set<string> {
  const child = db.prepare("SELECT family_id, birth_date, guest_stay_id FROM user WHERE id = ? AND role = 'child'").get(childId) as
    { family_id: number; birth_date: string | null; guest_stay_id: number | null } | undefined;
  if (!child || child.guest_stay_id) return new Set();
  const owned = new Set((db.prepare('SELECT item FROM character_item WHERE child_id = ?').all(childId) as { item: string }[]).map((r) => r.item));
  const missing = Object.entries(engine.locks).filter(([k, l]) => l.by !== 'coins' && !owned.has(k));
  if (!missing.length) return owned;
  const xp = (db.prepare('SELECT xp_total FROM child_balance WHERE child_id = ?').get(childId) as { xp_total: number }).xp_total;
  const level = levelFor(db, xp).number, seasons = openSeasons(db, child);
  const badges = new Set((db.prepare('SELECT b.code FROM child_badge cb JOIN badge b ON b.id = cb.badge_id WHERE cb.child_id = ?').all(childId) as { code: string }[]).map((b) => b.code));
  const won = (l: Lock) => (l.by === 'level' ? level >= l.n : l.by === 'badge' ? badges.has(l.code) : l.by === 'season' ? seasons.includes(l.s) : false);
  const ins = db.prepare('INSERT OR IGNORE INTO character_item(child_id, item, source) VALUES (?,?,?)');
  for (const [k, l] of missing) if (won(l)) { ins.run(childId, k, l.by); owned.add(k); }
  return owned;
}

/** Chaque minute : pièces de saison et d'anniversaire, même si l'enfant n'ouvre pas son personnage ce jour-là. */
export function runCharacters(db: DB): void {
  for (const c of db.prepare("SELECT id FROM user WHERE role = 'child' AND status = 'active' AND guest_stay_id IS NULL").all() as { id: number }[]) syncItems(db, c.id);
}

// ------------------------------------------------------------------ Images
const cacheDir = (dataDir: string) => path.join(dataDir, 'character-cache');
const portraitFile = (dataDir: string, hash: string) => path.join(cacheDir(dataDir), `${hash}.webp`);
const ticketFile = (dataDir: string, hash: string) => path.join(cacheDir(dataDir), `${hash}.gray`);
const PORTRAIT = 320, TICKET_H = 200, SUPER = 2;

const running = new Map<string, Promise<string>>();
/** Fabrique (une seule fois) le portrait et l'image du ticket. Renvoie le chemin du portrait. */
export function characterFiles(dataDir: string, json: string): Promise<string> {
  const hash = characterHash(json), out = portraitFile(dataDir, hash);
  if (fs.existsSync(out) && fs.existsSync(ticketFile(dataDir, hash))) return Promise.resolve(out);
  let p = running.get(hash);
  if (!p) running.set(hash, p = build(dataDir, hash, engine.clean(JSON.parse(json))).finally(() => running.delete(hash)));
  return p;
}
async function build(dataDir: string, hash: string, c: Character): Promise<string> {
  fs.mkdirSync(cacheDir(dataDir), { recursive: true });
  const portrait = createCanvas(PORTRAIT, PORTRAIT);
  portrait.getContext('2d').drawImage(await loadImage(Buffer.from(engine.render(c, { crop: 'tete', bg: true, size: PORTRAIT }))), 0, 0, PORTRAIT, PORTRAIT);
  // Ticket : largeur (2 octets) puis un octet de gris par point ; relu d'un coup, sans attente, au moment d'imprimer.
  const svg = engine.render(c, { mode: 'ticket', crop: 'ticket', size: 280 });
  const img = await loadImage(Buffer.from(svg));
  const h = TICKET_H * SUPER, w = Math.round((h * img.width) / img.height);
  const cv = createCanvas(w, h), x = cv.getContext('2d');
  x.fillStyle = '#fff'; x.fillRect(0, 0, w, h); x.drawImage(img, 0, 0, w, h);
  const d = x.getImageData(0, 0, w, h).data, gray = Buffer.alloc(2 + w * h);
  gray.writeUInt16BE(w, 0);
  for (let i = 0; i < w * h; i++) gray[i + 2] = d[i * 4];
  const save = (file: string, buf: Buffer) => { const tmp = `${file}.${crypto.randomUUID()}.tmp`; fs.writeFileSync(tmp, buf); fs.renameSync(tmp, file); };
  save(ticketFile(dataDir, hash), gray);
  save(portraitFile(dataDir, hash), await portrait.encode('webp', 88));
  return portraitFile(dataDir, hash);
}

/** Au démarrage : images manquantes refaites (après une restauration ou un nouveau dessin), anciennes images effacées. */
export async function warmCharacters(db: DB, dataDir: string): Promise<void> {
  const rows = db.prepare("SELECT character FROM user WHERE character IS NOT NULL AND status <> 'archived'").all() as { character: string }[];
  const keep = new Set(rows.map((r) => characterHash(r.character)));
  if (fs.existsSync(cacheDir(dataDir))) for (const f of fs.readdirSync(cacheDir(dataDir))) if (!keep.has(f.split('.')[0])) fs.rmSync(path.join(cacheDir(dataDir), f), { force: true });
  for (const r of rows) await characterFiles(dataDir, r.character);
}

/** Personnage de l'enfant en haut de son ticket (seulement s'il a choisi de l'afficher). */
export function characterBlock(db: DB, dataDir: string, childId: number): Block[] {
  const u = db.prepare('SELECT character, show_character FROM user WHERE id = ?').get(childId) as { character: string | null; show_character: number } | undefined;
  if (!u?.character || !u.show_character) return [];
  const file = ticketFile(dataDir, characterHash(u.character));
  if (!fs.existsSync(file)) return []; // jamais bloquant : le ticket sort sans le dessin
  const raw = fs.readFileSync(file), w = raw.readUInt16BE(0), h = (raw.length - 2) / w;
  return [{
    t: 'figure', height: () => TICKET_H,
    draw: (ctx: SKRSContext2D, left, top, width) => {
      const cv = createCanvas(w, h), x = cv.getContext('2d'), im = x.createImageData(w, h);
      for (let i = 0; i < w * h; i++) { im.data[i * 4] = im.data[i * 4 + 1] = im.data[i * 4 + 2] = raw[i + 2]; im.data[i * 4 + 3] = 255; }
      x.putImageData(im, 0, 0);
      const dw = Math.round((TICKET_H * w) / h);
      ctx.drawImage(cv, Math.round(left + (width - dw) / 2), top, dw, TICKET_H);
    },
  }];
}
