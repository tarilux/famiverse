import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { FastifyRequest } from 'fastify';
import { badRequest } from './errors.js';

export const MAX_PHOTO_BYTES = 8 * 1024 * 1024;

/** Reconnaît le format réel d'après le contenu (on ne fait pas confiance au nom ni au type annoncé). */
export function detectImage(buf: Buffer): { ext: string; mime: string } | null {
  if (buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return { ext: 'jpg', mime: 'image/jpeg' };
  if (buf.length > 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) {
    return { ext: 'png', mime: 'image/png' };
  }
  if (buf.length > 12 && buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') {
    return { ext: 'webp', mime: 'image/webp' };
  }
  return null;
}

export const MIME_BY_EXT: Record<string, string> = { jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp' };

/** Lit le fichier envoyé, vérifie le format et l'enregistre dans uploads/photos. Retourne le chemin relatif. */
export async function receivePhoto(req: FastifyRequest, dataDir: string, userId: number): Promise<string> {
  const file = await req.file({ limits: { fileSize: MAX_PHOTO_BYTES, files: 1 } });
  if (!file) throw badRequest('photo.missing');
  const buf = await file.toBuffer().catch(() => { throw badRequest('photo.too_large'); });
  if (file.file.truncated) throw badRequest('photo.too_large');
  const kind = detectImage(buf);
  if (!kind) throw badRequest('photo.invalid_format');
  const rel = path.posix.join('photos', `${userId}-${Date.now()}-${crypto.randomBytes(4).toString('hex')}.${kind.ext}`);
  const abs = path.join(dataDir, 'uploads', rel);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, buf);
  return rel;
}

export function removePhoto(dataDir: string, rel: string | null): void {
  if (!rel) return;
  const abs = path.join(dataDir, 'uploads', rel);
  // Protection : on ne supprime qu'à l'intérieur du dossier des photos.
  if (!abs.startsWith(path.join(dataDir, 'uploads', 'photos') + path.sep)) return;
  fs.rmSync(abs, { force: true });
}
