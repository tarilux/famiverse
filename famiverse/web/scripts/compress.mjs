// Pré-compresse les fichiers construits (brotli + gzip) : le Raspberry Pi n'a pas à compresser à chaque visite.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const root = path.resolve(import.meta.dirname, '..', 'dist');
const exts = new Set(['.js', '.css', '.html', '.svg', '.json', '.webmanifest']);
let n = 0;
function walk(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) { walk(p); continue; }
    if (!exts.has(path.extname(p))) continue;
    const buf = fs.readFileSync(p);
    if (buf.length < 1024) continue;
    fs.writeFileSync(`${p}.br`, zlib.brotliCompressSync(buf, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 11 } }));
    fs.writeFileSync(`${p}.gz`, zlib.gzipSync(buf, { level: 9 }));
    n++;
  }
}
walk(root);
console.log(`compress: ${n} fichiers pré-compressés`);
