// Phase 7 — scénario complet de bout en bout, contre une instance FAMIVERSE réelle (image Docker) et VIDE.
// Usage : node scenario.mjs http://hote:8090
// Ne jamais lancer contre l'instance de la famille : le scénario crée une famille de test et fait une restauration.
const BASE = process.argv[2] ?? 'http://localhost:8090';
let fails = 0, passes = 0;
const ok = (name, cond, detail) => {
  if (cond) { passes++; console.log(`  ✓ ${name}`); } else { fails++; console.log(`  ✗ ${name}${detail !== undefined ? ` — ${JSON.stringify(detail).slice(0, 300)}` : ''}`); }
};
const section = (t) => console.log(`\n▶ ${t}`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function call(method, url, { cookie, body, headers } = {}) {
  const res = await fetch(BASE + url, {
    method, headers: { ...(body !== undefined ? { 'content-type': 'application/json' } : {}), ...(cookie ? { cookie } : {}), ...(headers ?? {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const raw = await res.text();
  let json = null; try { json = JSON.parse(raw); } catch { /* pas du JSON */ }
  return { status: res.status, json, raw, headers: res.headers };
}
async function login(userId, pin) {
  const r = await call('POST', '/api/auth/login', { body: { userId, pin } });
  const c = (r.headers.getSetCookie?.() ?? []).find((x) => x.startsWith('fv_session='));
  return { status: r.status, cookie: c ? c.split(';')[0] : null, json: r.json };
}
async function waitHealthy(maxMs = 90_000) {
  const t0 = Date.now();
  while (Date.now() - t0 < maxMs) {
    try { if ((await fetch(`${BASE}/api/health`)).ok) return true; } catch { /* pas encore */ }
    await sleep(1000);
  }
  return false;
}

const PIN = { papa: '482917', maman: '615283', lina: '1357', youssef: '2468' };
const year = new Date().getUTCFullYear();

section('Démarrage');
ok('FAMIVERSE répond', await waitHealthy());
const st = await call('GET', '/api/setup/status');
if (st.json?.needsSetup === false || st.json?.done === true) { console.log('Instance déjà configurée : arrêt (le scénario ne tourne que sur une instance vide).'); process.exit(3); }

section('Première configuration et profils');
const setup = await call('POST', '/api/setup', { body: { familyName: 'Famille E2E', parentFirstName: 'Papa', pin: PIN.papa } });
ok('première configuration', setup.status === 201 || setup.status === 200, setup.json);
ok('impossible de refaire la configuration', (await call('POST', '/api/setup', { body: { familyName: 'X', parentFirstName: 'Pirate', pin: '918273' } })).status === 409);
const papaId = setup.json.user.id;

section('Connexion parent');
ok('mauvais code refusé', (await login(papaId, '000001')).status === 401);
const papa = (await login(papaId, PIN.papa)).cookie;
ok('connexion de Papa', !!papa);
const me = await call('GET', '/api/auth/me', { cookie: papa });
ok('Papa est super administrateur', me.json?.user?.adminLevel === 'super_admin', me.json?.user);
const m = await call('POST', '/api/parents', { cookie: papa, body: { firstName: 'Maman', pin: PIN.maman } });
ok('Papa crée Maman', m.status === 201, m.json);
const mamanId = m.json.parent.id;
const maman = (await login(mamanId, PIN.maman)).cookie;
ok('connexion de Maman (admin)', !!maman);

const c1 = await call('POST', '/api/children', { cookie: maman, body: { firstName: 'Lina', birthDate: `${year - 6}-03-01`, pin: PIN.lina } });
const c2 = await call('POST', '/api/children', { cookie: papa, body: { firstName: 'Youssef', birthDate: `${year - 11}-07-01`, pin: PIN.youssef } });
ok('deux enfants créés', c1.status === 201 && c2.status === 201, [c1.json, c2.json]);
const linaId = c1.json.child.id, yId = c2.json.child.id;

section('Connexion enfant');
const lina = (await login(linaId, PIN.lina)).cookie;
const you = (await login(yId, PIN.youssef)).cookie;
ok('connexion de Lina et Youssef', !!lina && !!you);
const linaMe = (await call('GET', '/api/auth/me', { cookie: lina })).json?.user;
ok('Lina démarre à 0 pièce, 0 XP, niveau 1', linaMe?.balance?.coins === 0 && linaMe?.balance?.xp === 0 && linaMe?.level?.number === 1, linaMe);
const profiles = (await call('GET', '/api/auth/profiles')).json.profiles;
ok("l'écran de choix des profils ne montre ni code ni donnée sensible", profiles.length === 4 && !JSON.stringify(profiles).match(/pin|hash/i));

section("Tentatives d'accès à un autre profil");
ok('sans connexion : refusé', (await call('GET', '/api/children')).status === 401);
ok('cookie inventé : refusé', (await call('GET', '/api/auth/me', { cookie: 'fv_session=inventé' })).status === 401);
ok("Lina ne lit pas la fiche de Youssef", [403, 404].includes((await call('GET', `/api/children/${yId}`, { cookie: lina })).status));
const yLed = await call('GET', `/api/ledger?childId=${yId}`, { cookie: lina });
ok("Lina ne lit pas le registre de Youssef", [403, 404].includes(yLed.status) || (yLed.json?.entries ?? []).every((e) => e.childId !== yId), yLed.json);
ok("Lina n'a pas accès à l'administration", (await call('GET', '/api/admin/overview', { cookie: lina })).status === 403);
ok("Lina ne liste pas les sauvegardes", (await call('GET', '/api/backups', { cookie: lina })).status === 403);
ok("Lina ne change pas le code de Youssef", (await call('POST', `/api/children/${yId}/reset-pin`, { cookie: lina, body: { pin: '9999' } })).status === 403);
ok("Maman (admin) ne peut pas changer le code de Papa", (await call('POST', `/api/parents/${papaId}/reset-pin`, { cookie: maman, body: { pin: '736251' } })).status === 403);
ok("requête venant d'un autre site refusée", (await call('POST', '/api/children', { cookie: papa, headers: { origin: 'http://pirate.example' }, body: { firstName: 'X', birthDate: '2015-01-01', pin: '1234' } })).json?.error?.code === 'auth.bad_origin');

section('Création et attribution d’une mission');
const today = (await call('GET', '/api/occurrences', { cookie: papa })).json.today;
const t = await call('POST', '/api/tasks', { cookie: papa, body: { title: { fr: 'Ranger sa chambre', ar: 'ترتيب الغرفة' }, coins: 30, xp: 120, recurrence: { type: 'once' }, startDate: today, childIds: [linaId] } });
ok('Papa crée « Ranger sa chambre » pour Lina (30 pièces, 120 XP)', t.status === 201, t.json);
const lOcc = (await call('GET', '/api/occurrences', { cookie: lina })).json.occurrences;
ok('Lina voit sa mission du jour', lOcc.length === 1 && lOcc[0].status === 'planned', lOcc);
const occId = lOcc[0]?.id;
ok("Youssef ne voit pas la mission de Lina, même en la demandant", (await call('GET', `/api/occurrences?childId=${linaId}`, { cookie: you })).json.occurrences.length === 0);
ok("un enfant ne peut pas créer de mission", (await call('POST', '/api/tasks', { cookie: lina, body: { title: { fr: 'x' }, coins: 999, xp: 0, recurrence: { type: 'once' }, startDate: today, childIds: [linaId] } })).status === 403);

section('Soumission');
ok("Youssef ne peut pas signaler la mission de Lina", (await call('POST', `/api/occurrences/${occId}/submit`, { cookie: you })).status === 404);
const sub = await call('POST', `/api/occurrences/${occId}/submit`, { cookie: lina });
ok('Lina signale sa mission terminée', sub.json?.occurrence?.status === 'submitted', sub.json);
ok('pas deux fois', (await call('POST', `/api/occurrences/${occId}/submit`, { cookie: lina })).status === 409);
ok('la mission attend la validation des parents', (await call('GET', '/api/occurrences/pending', { cookie: maman })).json.occurrences.some((o) => o.id === occId));
ok('signaler ne donne encore rien', (await call('GET', '/api/auth/me', { cookie: lina })).json.user.balance.coins === 0);

section('Validation, pièces, XP, niveau, badge');
ok("Lina ne peut pas se valider elle-même", (await call('POST', '/api/occurrences/validate', { cookie: lina, body: { ids: [occId] } })).status === 403);
ok("Lina ne peut pas se créditer de pièces", (await call('POST', `/api/children/${linaId}/adjustments`, { cookie: lina, body: { direction: 'credit', coins: 500, reason: 'triche' } })).status === 403);
const v = await call('POST', '/api/occurrences/validate', { cookie: papa, body: { ids: [occId] } });
ok('Papa valide', v.status === 200, v.json);
ok('pas deux fois', (await call('POST', '/api/occurrences/validate', { cookie: maman, body: { ids: [occId] } })).status === 409);
const after = (await call('GET', '/api/auth/me', { cookie: lina })).json.user;
ok('Calcul des pièces : 30', after.balance.coins === 30, after.balance);
ok("Calcul de l'XP : 120", after.balance.xp === 120, after.balance);
ok('Changement de niveau : niveau 2 à 100 XP', after.level.number === 2, after.level);
const bdg = (await call('GET', `/api/badges?childId=${linaId}`, { cookie: lina })).json.badges;
const got = (code) => (bdg.find((b) => b.code === code)?.awards.length ?? 0) > 0;
ok('Déblocage de badge : « première mission » et « première pièce »', got('first_mission') && got('first_coin'), bdg.filter((b) => b.awards.length).map((b) => b.code));
const notif = (await call('GET', '/api/notifications', { cookie: lina })).json;
ok('Lina est prévenue (notifications)', JSON.stringify(notif).includes('badge_unlocked'), notif);

section('Récompense : demande, acceptation, débit');
const rw = await call('POST', '/api/rewards', { cookie: papa, body: { title: { fr: 'Choisir le dessert' }, costCoins: 20 } });
ok('Papa crée une récompense à 20 pièces', rw.status === 201, rw.json);
const big = await call('POST', '/api/rewards', { cookie: papa, body: { title: { fr: 'Sortie au parc' }, costCoins: 500 } });
ok('pas assez de pièces : demande refusée', (await call('POST', '/api/reward-requests', { cookie: lina, body: { rewardId: big.json.reward.id } })).json?.error?.code === 'balance.insufficient');
const rq = await call('POST', '/api/reward-requests', { cookie: lina, body: { rewardId: rw.json.reward.id } });
ok('Lina demande « Choisir le dessert »', rq.status === 201 && rq.json.request.status === 'pending', rq.json);
ok("rien n'est débité avant l'accord", (await call('GET', '/api/auth/me', { cookie: lina })).json.user.balance.coins === 30);
ok("Lina ne peut pas accepter sa propre demande", (await call('POST', `/api/reward-requests/${rq.json.request.id}/accept`, { cookie: lina, body: {} })).status === 403);
const acc = await call('POST', `/api/reward-requests/${rq.json.request.id}/accept`, { cookie: maman, body: { note: 'Ce soir' } });
ok('Maman accepte', acc.json?.request?.status === 'accepted', acc.json);
ok('Débit : 30 − 20 = 10 pièces', (await call('GET', '/api/auth/me', { cookie: lina })).json.user.balance.coins === 10);
ok("l'XP n'est jamais débité", (await call('GET', '/api/auth/me', { cookie: lina })).json.user.balance.xp === 120);
ok('accepter deux fois est impossible', (await call('POST', `/api/reward-requests/${rq.json.request.id}/accept`, { cookie: papa, body: {} })).status === 409);

section('Historique');
const led = (await call('GET', `/api/ledger?childId=${linaId}&currency=coins`, { cookie: lina })).json.entries;
ok('registre de Lina : +30 (mission) puis −20 (récompense)', led.length === 2 && led.some((e) => e.direction === 'credit' && e.amount === 30) && led.some((e) => e.direction === 'debit' && e.amount === 20 && e.sourceType === 'reward_request'), led);
const act = (await call('GET', '/api/activity', { cookie: papa })).json;
ok("journal d'activité des parents rempli", (act.events ?? []).length >= 5, (act.events ?? []).length);
const yAct = JSON.stringify((await call('GET', '/api/activity', { cookie: you })).json);
ok("Youssef ne voit pas l'historique de Lina", !yAct.includes('Choisir le dessert') && !yAct.includes('Ranger sa chambre'));
const occH = await call('GET', `/api/occurrences/${occId}/history`, { cookie: lina });
ok('historique de la mission : signalée → validée', JSON.stringify(occH.json?.events?.map((e) => e.to_status)) === '["submitted","validated"]', occH.json);

section('Cohérence des soldes');
await call('POST', `/api/children/${yId}/adjustments`, { cookie: papa, body: { direction: 'credit', coins: 15, xp: 40, reason: 'Aide au ménage' } });
ok('un débit au-delà du solde est refusé', [400, 409].includes((await call('POST', `/api/children/${yId}/adjustments`, { cookie: papa, body: { direction: 'debit', coins: 999, reason: 'test' } })).status));
const chk = (await call('GET', '/api/admin/check', { cookie: papa })).json;
ok('contrôle : base saine, soldes = somme du registre, aucun solde négatif', chk.ok === true && chk.integrity === 'ok' && chk.balances.every((b) => b.ok), chk);
ok('Youssef : 15 pièces, 40 XP', (await call('GET', '/api/auth/me', { cookie: you })).json.user.balance.coins === 15);

section('Impression');
const ps = (await call('GET', '/api/print/status', { cookie: papa })).json;
ok("état de l'imprimante connu", !!ps, ps);
const tj = await call('POST', '/api/print/test', { cookie: papa });
ok("ticket d'essai envoyé", tj.status === 201, tj.json);
const pj = await call('POST', '/api/print/jobs', { cookie: papa, body: { kind: 'mission_ticket', childId: linaId, note: 'Bravo Lina !' } });
ok('ticket de missions de Lina', pj.status === 201, pj.json);
let jobs = [];
for (let i = 0; i < 20; i++) { jobs = (await call('GET', '/api/print/jobs', { cookie: papa })).json.jobs ?? []; if (jobs.length && jobs.every((j) => j.status !== 'queued' && j.status !== 'printing')) break; await sleep(500); }
ok('tickets imprimés sans erreur', jobs.length >= 2 && jobs.every((j) => j.status === 'done'), jobs.map((j) => [j.id, j.status, j.error]));
const img = await fetch(`${BASE}/api/print/jobs/${pj.json?.job?.id ?? jobs[0]?.id}/image`, { headers: { cookie: papa } });
ok('aperçu du ticket (image PNG)', img.ok && (img.headers.get('content-type') ?? '').includes('png'));
const lp = await call('POST', '/api/print/jobs', { cookie: lina, body: { kind: 'mission_ticket', childId: yId } });
ok("Lina qui demande le ticket de Youssef n'obtient que le sien", lp.status === 201 && lp.json.job.childId === linaId, lp.json);

section('Sauvegarde');
let bk = await call('POST', '/api/backups', { cookie: maman });
for (let i = 0; i < 20 && bk.json?.error?.code === 'backup.busy'; i++) { await sleep(1000); bk = await call('POST', '/api/backups', { cookie: maman }); } // la sauvegarde automatique du jour peut tourner au même moment
ok('sauvegarde manuelle créée et vérifiée', bk.status === 201 && bk.json.backup.verifyResult === 'ok', bk.json);
const file = bk.json.backup.file;
const dl = await fetch(`${BASE}/api/backups/${file}/download`, { headers: { cookie: papa } });
ok("l'archive se télécharge entièrement", dl.ok && (await dl.arrayBuffer()).byteLength === bk.json.backup.size);

section('Restauration');
// Après la sauvegarde : Lina gagne encore 50 pièces, puis on revient à la sauvegarde.
await call('POST', `/api/children/${linaId}/adjustments`, { cookie: papa, body: { direction: 'credit', coins: 50, reason: 'Après la sauvegarde' } });
ok('avant restauration : Lina a 60 pièces', (await call('GET', '/api/auth/me', { cookie: lina })).json.user.balance.coins === 60);
ok("Maman (admin) ne peut pas restaurer", (await call('POST', `/api/backups/${file}/restore`, { cookie: maman, body: { pin: PIN.maman } })).status === 403);
ok('mauvais code de Papa : refusé', (await call('POST', `/api/backups/${file}/restore`, { cookie: papa, body: { pin: '111111' } })).json?.error?.code === 'backup.wrong_pin');
const rs = await call('POST', `/api/backups/${file}/restore`, { cookie: papa, body: { pin: PIN.papa } });
ok('restauration lancée, données actuelles mises de côté', rs.status === 200 && !!rs.json.safetyBackup, rs.json);
ok('FAMIVERSE redémarre tout seul (Docker)', rs.json?.restarting === true);
await sleep(3000);
ok('FAMIVERSE répond de nouveau', await waitHealthy());
const papa2 = (await login(papaId, PIN.papa)).cookie;
const lina2 = (await login(linaId, PIN.lina)).cookie;
ok('connexion après restauration', !!papa2 && !!lina2);
const restored = (await call('GET', '/api/auth/me', { cookie: lina2 })).json?.user;
ok('Lina est revenue à 10 pièces et 120 XP (état de la sauvegarde)', restored?.balance?.coins === 10 && restored?.balance?.xp === 120, restored?.balance);
const list = (await call('GET', '/api/backups', { cookie: papa2 })).json;
ok('la sauvegarde de sécurité (avant restauration) est conservée', list.backups.some((b) => b.file === rs.json.safetyBackup && b.kind === 'pre_restore'));
const chk2 = (await call('GET', '/api/admin/check', { cookie: papa2 })).json;
ok('contrôle de cohérence après restauration', chk2.ok === true, chk2);

console.log(`\n${fails === 0 ? '✅' : '❌'} ${passes} vérifications réussies, ${fails} en échec`);
process.exit(fails ? 1 : 0);
