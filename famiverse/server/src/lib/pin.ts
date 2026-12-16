import crypto from 'node:crypto';
import { promisify } from 'node:util';

const scrypt = promisify(crypto.scrypt) as (
  pw: crypto.BinaryLike, salt: crypto.BinaryLike, keylen: number, opts: crypto.ScryptOptions,
) => Promise<Buffer>;

// scrypt (intégré à Node.js, aucune dépendance) : ~16 Mo de mémoire par calcul, lent à attaquer.
const N = 16384, r = 8, p = 1, KEYLEN = 32;

export const PIN_REGEX = /^\d{4,6}$/;

export async function hashPin(pin: string): Promise<string> {
  const salt = crypto.randomBytes(16);
  const hash = await scrypt(pin, salt, KEYLEN, { N, r, p, maxmem: 64 * 1024 * 1024 });
  return `$scrypt$N=${N},r=${r},p=${p}$${salt.toString('base64')}$${hash.toString('base64')}`;
}

export async function verifyPin(pin: string, stored: string): Promise<boolean> {
  const m = /^\$scrypt\$N=(\d+),r=(\d+),p=(\d+)\$([^$]+)\$([^$]+)$/.exec(stored);
  if (!m) return false;
  const [, n, rr, pp, salt, hash] = m;
  const expected = Buffer.from(hash, 'base64');
  const got = await scrypt(pin, Buffer.from(salt, 'base64'), expected.length, {
    N: Number(n), r: Number(rr), p: Number(pp), maxmem: 64 * 1024 * 1024,
  });
  return crypto.timingSafeEqual(got, expected);
}

/** Codes trop faciles refusés pour les parents (le code parent protège l'administration). */
export function isWeakPin(pin: string): boolean {
  if (/^(\d)\1+$/.test(pin)) return true; // 0000, 111111
  const asc = '0123456789012345', desc = '9876543210987654';
  return asc.includes(pin) || desc.includes(pin);
}
