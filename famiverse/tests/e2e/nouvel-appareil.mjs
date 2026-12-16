// Phase 8 — vérifie le parcours du guide « Le Raspberry Pi est perdu : tout réinstaller depuis une sauvegarde ».
// Instance A (ancienne) : famille + données, sauvegarde téléchargée. Instance B (neuve) : configuration provisoire,
// import de l'archive, restauration → on retrouve la famille d'origine avec ses anciens codes.
// Usage : node nouvel-appareil.mjs http://ancienne:8090 http://neuve:8090
const [A, B] = process.argv.slice(2);
let fails = 0;
const ok = (n, c, d) => { if (c) console.log(`  ✓ ${n}`); else { fails++; console.log(`  ✗ ${n} — ${JSON.stringify(d ?? null).slice(0, 300)}`); } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function call(base, method, url, { cookie, body } = {}) {
  const r = await fetch(base + url, { method, headers: { ...(body ? { 'content-type': 'application/json' } : {}), ...(cookie ? { cookie } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const raw = await r.text(); let json = null; try { json = JSON.parse(raw); } catch { /* */ }
  return { status: r.status, json, headers: r.headers };
}
async function login(base, userId, pin) {
  const r = await call(base, 'POST', '/api/auth/login', { body: { userId, pin } });
  return (r.headers.getSetCookie?.() ?? []).find((x) => x.startsWith('fv_session='))?.split(';')[0] ?? null;
}
async function healthy(base) { for (let i = 0; i < 90; i++) { try { if ((await fetch(`${base}/api/health`)).ok) return true; } catch { /* */ } await sleep(1000); } return false; }

ok('les deux instances répondent', (await healthy(A)) && (await healthy(B)));
// Ancienne instance
const s = await call(A, 'POST', '/api/setup', { body: { familyName: 'Famille d’origine', parentFirstName: 'Papa', pin: '482917' } });
const papaId = s.json.user.id;
const papa = await login(A, papaId, '482917');
const c = await call(A, 'POST', '/api/children', { cookie: papa, body: { firstName: 'Lina', birthDate: '2020-03-01', pin: '1357' } });
const linaId = c.json.child.id;
await call(A, 'POST', `/api/children/${linaId}/adjustments`, { cookie: papa, body: { direction: 'credit', coins: 42, xp: 130, reason: 'Avant la panne' } });
let bk; for (let i = 0; i < 20; i++) { bk = await call(A, 'POST', '/api/backups', { cookie: papa }); if (bk.json?.error?.code !== 'backup.busy') break; await sleep(1000); }
ok('ancienne instance : sauvegarde vérifiée', bk.json?.backup?.verifyResult === 'ok', bk.json);
const archive = Buffer.from(await (await fetch(`${A}/api/backups/${bk.json.backup.file}/download`, { headers: { cookie: papa } })).arrayBuffer());
ok('archive téléchargée', archive.length === bk.json.backup.size);

// Nouvelle instance : configuration provisoire
const s2 = await call(B, 'POST', '/api/setup', { body: { familyName: 'Provisoire', parentFirstName: 'Provisoire', pin: '735194' } });
const tmp = await login(B, s2.json.user.id, '735194');
ok('nouvelle instance : configuration provisoire', !!tmp);
const fd = new FormData();
fd.append('file', new Blob([archive], { type: 'application/gzip' }), bk.json.backup.file);
let imp; for (let i = 0; i < 20; i++) { imp = await fetch(`${B}/api/backups/import`, { method: 'POST', headers: { cookie: tmp }, body: fd }); if (imp.status !== 409) break; await sleep(1000); }
const ij = await imp.json();
ok('import de l’archive : vérifiée', imp.status === 201 && ij.backup?.verifyResult === 'ok', ij);
const rs = await call(B, 'POST', `/api/backups/${ij.backup.file}/restore`, { cookie: tmp, body: { pin: '735194' } });
ok('restauration lancée (code du profil provisoire)', rs.status === 200 && rs.json.restarting === true, rs.json);
await sleep(3000);
ok('nouvelle instance redémarrée', await healthy(B));
const profiles = (await call(B, 'GET', '/api/auth/profiles')).json.profiles.map((p) => p.firstName);
ok('les profils d’origine sont revenus, le provisoire a disparu', profiles.includes('Papa') && profiles.includes('Lina') && !profiles.includes('Provisoire'), profiles);
const papaB = await login(B, papaId, '482917');
const linaB = await login(B, linaId, '1357');
ok('connexion avec les anciens codes', !!papaB && !!linaB);
const me = (await call(B, 'GET', '/api/auth/me', { cookie: linaB })).json.user;
ok('Lina retrouve 42 pièces et 130 XP', me?.balance?.coins === 42 && me?.balance?.xp === 130, me?.balance);
ok('nom de la famille d’origine', (await call(B, 'GET', '/api/admin/overview', { cookie: papaB })).json?.family?.name === 'Famille d’origine');
ok('contrôle de cohérence', (await call(B, 'GET', '/api/admin/check', { cookie: papaB })).json?.ok === true);
console.log(fails ? `❌ ${fails} échec(s)` : '✅ parcours « nouvel appareil » réussi');
process.exit(fails ? 1 : 0);
