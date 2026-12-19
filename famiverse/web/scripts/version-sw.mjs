// Allègement (19 déc. 2026) : donne au service worker un nom de cache propre à chaque version.
// Quand une nouvelle version arrive, le téléphone efface le cache de l'ancienne (voir « activate » dans sw.js)
// au lieu de garder pour toujours les fichiers de toutes les versions passées.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const dist = path.resolve(import.meta.dirname, '..', 'dist');
const sw = path.join(dist, 'sw.js');
const names = fs.readdirSync(path.join(dist, 'assets')).sort().join('\n');
const version = crypto.createHash('sha256').update(names).digest('hex').slice(0, 12);
const src = fs.readFileSync(sw, 'utf8');
const marker = "const CACHE = 'famiverse-v1';";
if (!src.includes(marker)) throw new Error('version-sw : repère introuvable dans sw.js');
fs.writeFileSync(sw, src.replace(marker, `const CACHE = 'famiverse-${version}';`));
console.log(`version-sw : cache famiverse-${version}`);
