// Commandes de secours FAMIVERSE, à lancer sur le Raspberry Pi :
//   docker exec famiverse node dist/cli.js list
//   docker exec famiverse node dist/cli.js reset-pin Papa
//   docker exec famiverse node dist/cli.js backup        (avant une mise à jour)
//   docker exec -i famiverse node dist/cli.js calendar-import - < calendrier.json
import fs from 'node:fs';
import path from 'node:path';
import { importCalendar } from './lib/calendar.js';
import { loadConfig } from './config.js';
import { VERSION } from './app.js';
import { openDatabase } from './db.js';
import { BackupService } from './lib/backup.js';
import { listProfiles, resetPinFromConsole } from './lib/recovery.js';

const [cmd, ...args] = process.argv.slice(2);
const config = loadConfig();
const db = openDatabase(path.join(config.dataDir, 'famiverse.db'));
try {
  if (cmd === 'list') {
    for (const u of listProfiles(db)) {
      const role = u.role === 'child' ? 'enfant' : u.adminLevel === 'super_admin' ? 'parent (super admin)' : 'parent';
      console.log(`${String(u.id).padStart(3)}  ${u.firstName}  — ${role}${u.status !== 'active' ? ` [${u.status}]` : ''}`);
    }
  } else if (cmd === 'reset-pin' && args.length > 0) {
    const { user, pin } = await resetPinFromConsole(db, args.join(' '));
    console.log(`Nouveau code provisoire pour ${user.firstName} : ${pin}`);
    console.log('Ses appareils ont été déconnectés. Changez ce code dans « Mon profil » dès la prochaine connexion.');
  } else if (cmd === 'backup') {
    const svc = new BackupService(db, { dataDir: config.dataDir, migrationsDir: config.migrationsDir, appVersion: VERSION, externalDir: config.backupExternalDir });
    const info = await svc.create('manual', 'mise à jour', process.env.TZ ?? 'Africa/Casablanca');
    console.log(`Sauvegarde ${info.file} : ${info.verifyResult === 'ok' ? 'vérifiée ✓' : `problème (${info.verifyResult})`}`);
    if (info.verifyResult !== 'ok') process.exitCode = 2;
  } else if (cmd === 'calendar-import' && args.length === 1) {
    // « - » = lire le fichier sur l'entrée standard (pratique avec docker exec -i).
    const text = fs.readFileSync(args[0] === '-' ? 0 : args[0], 'utf8');
    const r = importCalendar(db, JSON.parse(text));
    console.log(`Calendrier : ${r.added} date(s) ajoutée(s), ${r.skipped} déjà présente(s).`);
  } else {
    console.log('Commandes : list | reset-pin <prénom ou numéro> | backup | calendar-import <fichier.json | ->');
    process.exitCode = 1;
  }
} catch (e) {
  console.error((e as Error).message);
  process.exitCode = 1;
} finally {
  db.close();
}
