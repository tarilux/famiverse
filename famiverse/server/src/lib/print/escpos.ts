import { createCanvas, loadImage } from '@napi-rs/canvas';
import type { PrintSettings } from './render.js';

/**
 * Conversion de l'image du ticket en commandes ESC/POS (imprimante thermique) :
 * initialisation, image « raster » (GS v 0) par bandes, avance papier, coupe.
 */
const ESC = 0x1b, GS = 0x1d;
const BAND = 256; // lignes de points par commande d'image (évite de saturer la mémoire de l'imprimante)

/** Lit l'image PNG noir et blanc et la transforme en lignes de bits (1 = point noir). */
export async function pngToBits(png: Buffer): Promise<{ width: number; height: number; bytesPerRow: number; bits: Uint8Array }> {
  const img = await loadImage(png);
  const canvas = createCanvas(img.width, img.height);
  const ctx = canvas.getContext('2d');
  ctx.drawImage(img, 0, 0);
  const d = ctx.getImageData(0, 0, img.width, img.height).data;
  const bytesPerRow = Math.ceil(img.width / 8);
  const bits = new Uint8Array(bytesPerRow * img.height);
  for (let y = 0; y < img.height; y++) {
    for (let x = 0; x < img.width; x++) {
      const i = (y * img.width + x) * 4;
      if (d[i] < 128 && d[i + 3] > 0) bits[y * bytesPerRow + (x >> 3)] |= 0x80 >> (x & 7);
    }
  }
  return { width: img.width, height: img.height, bytesPerRow, bits };
}

export function escposFromBits(b: { height: number; bytesPerRow: number; bits: Uint8Array }, s: Pick<PrintSettings, 'feedLines' | 'autoCut'>): Buffer {
  const parts: Buffer[] = [Buffer.from([ESC, 0x40])]; // ESC @ : initialisation
  for (let y0 = 0; y0 < b.height; y0 += BAND) {
    const rows = Math.min(BAND, b.height - y0);
    parts.push(Buffer.from([GS, 0x76, 0x30, 0x00, b.bytesPerRow & 0xff, b.bytesPerRow >> 8, rows & 0xff, rows >> 8]));
    parts.push(Buffer.from(b.bits.subarray(y0 * b.bytesPerRow, (y0 + rows) * b.bytesPerRow)));
  }
  if (s.feedLines > 0) parts.push(Buffer.from([ESC, 0x64, Math.min(255, s.feedLines)])); // ESC d n : avance de n lignes
  if (s.autoCut) parts.push(Buffer.from([GS, 0x56, 0x42, 0x00]));                           // GS V 66 0 : coupe
  return Buffer.concat(parts);
}

export async function escposFromPng(png: Buffer, s: Pick<PrintSettings, 'feedLines' | 'autoCut'>): Promise<Buffer> {
  return escposFromBits(await pngToBits(png), s);
}
