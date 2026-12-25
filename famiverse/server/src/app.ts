import cookie from '@fastify/cookie';
import multipart from '@fastify/multipart';
import fastifyStatic from '@fastify/static';
import Fastify, { type FastifyInstance, type FastifyServerFactory } from 'fastify';
import fs from 'node:fs';
import path from 'node:path';
import { ZodError } from 'zod';
import { guestRoutes } from './routes/guests.js';
import { runGuests } from './lib/guests.js';
import { guestParentAllowed, loadSessionUser, SESSION_COOKIE } from './auth.js';
import type { Config } from './config.js';
import { migrate, openDatabase, type DB } from './db.js';
import { AppError } from './lib/errors.js';
import { activityRoutes } from './routes/activity.js';
import { runAutoPrint } from './lib/print/auto.js';
import { applyPendingRestore, BackupService, runAutoBackup } from './lib/backup.js';
import { backupRoutes } from './routes/backups.js';
import { runAlerts } from './lib/alerts.js';
import { runWeeklySummary } from './lib/weekly.js';
import { bilanRoutes } from './routes/bilan.js';
import { adminRoutes } from './routes/admin.js';
import { documentRoutes } from './routes/documents.js';
import { delegationRoutes } from './routes/delegations.js';
import { penaltyRoutes } from './routes/penalties.js';
import { pauseRoutes } from './routes/pauses.js';
import { goalRoutes } from './routes/goals.js';
import { offerRoutes } from './routes/offers.js';
import { libraryRoutes } from './routes/activities.js';
import { birthdayRoutes } from './routes/birthdays.js';
import { tvRoutes } from './routes/tv.js';
import { tabletAccessRoutes } from './routes/tabletAccess.js';
import { agendaRoutes } from './routes/agenda.js';
import { mealRoutes } from './routes/meals.js';
import { runAgendaReminders } from './lib/agenda.js';
import { checkNewVersions } from './lib/appUpdates.js';
import { runBirthdays } from './lib/birthdays.js';
import { expireGoals } from './lib/goals.js';
import { sweepMissed } from './lib/penalties.js';
import { familyTimezone } from './lib/profiles.js';
import type { TlsMaterial } from './lib/tls.js';
import { createPrinter } from './lib/print/printer.js';
import { fontDirs, loadFonts } from './lib/print/render.js';
import { PrintService } from './lib/print/service.js';
import { printRoutes } from './routes/printing.js';
import { authRoutes } from './routes/auth.js';
import { badgeRoutes } from './routes/badges.js';
import { ledgerRoutes } from './routes/ledger.js';
import { messageRoutes } from './routes/messages.js';
import { missionRoutes } from './routes/missions.js';
import { bookRoutes } from './routes/books.js';
import { notificationRoutes } from './routes/notifications.js';
import { parentRoutes } from './routes/parents.js';
import { profileRoutes } from './routes/profiles.js';
import { characterRoutes } from './routes/characters.js';
import { runCharacters } from './lib/character/index.js';
import { rewardRoutes } from './routes/rewards.js';
import { systemRoutes } from './routes/system.js';

export const VERSION = '0.1.0';

export interface AppContext {
  db: DB;
  config: Config;
  version: string;
  print: PrintService;
  backup: BackupService;
  /** HTTPS actif (certificats chargés), sinon null. Rempli au démarrage par index.ts. */
  tls: TlsMaterial | null;
}

export async function buildApp(config: Config, opts: { db?: DB; logger?: boolean; serverFactory?: FastifyServerFactory } = {}): Promise<FastifyInstance> {
  // Restauration préparée avant le redémarrage : appliquée avant d'ouvrir la base.
  const restored = opts.db ? null : applyPendingRestore(config.dataDir);
  const db = opts.db ?? openDatabase(path.join(config.dataDir, 'famiverse.db'));
  migrate(db, config.migrationsDir);
  fs.mkdirSync(path.join(config.dataDir, 'uploads'), { recursive: true });

  const app = Fastify({
    logger: opts.logger === false ? false : {
      level: config.logLevel,
      redact: ['req.headers.cookie', 'res.headers["set-cookie"]'],
    },
    bodyLimit: 1024 * 1024,
    trustProxy: config.trustedProxy ? (address: string, hop: number) => hop === 0 && address === config.trustedProxy : false,
    ...(opts.serverFactory ? { serverFactory: opts.serverFactory } : {}),
  });

  loadFonts(fontDirs(config.fontsDir));
  const print = new PrintService(db, createPrinter(config.printerDevice), config.dataDir, app.log);
  const backup = new BackupService(db, {
    dataDir: config.dataDir, migrationsDir: config.migrationsDir, appVersion: VERSION, externalDir: config.backupExternalDir,
    settings: { timezone: process.env.TZ ?? null, printerDevice: config.printerDevice }, log: app.log,
  });
  if (restored) app.log.info(restored, 'restauration appliquée');
  const ctx: AppContext = { db, config, version: VERSION, print, backup, tls: null };
  app.decorate('famiverse', ctx);
  if (config.backgroundJobs) {
    // Chaque minute : impression automatique ; toutes les 15 s : file d'impression (imprimante rebranchée…).
    const tick = () => {
      try { runAutoPrint(db, print); } catch (e) { app.log.error(e, 'impression automatique'); }
      try { sweepMissed(db); } catch (e) { app.log.error(e, 'oublis et pénalités'); }
      try { expireGoals(db); } catch (e) { app.log.error(e, 'objectifs communs'); }
      try { runBirthdays(db); } catch (e) { app.log.error(e, 'anniversaires'); }
      try { runAgendaReminders(db); } catch (e) { app.log.error(e, 'rappels de l’agenda'); }
      try { checkNewVersions(db, config.dataDir); } catch (e) { app.log.error(e, 'mises à jour des applis'); }
      try { runWeeklySummary(db); } catch (e) { app.log.error(e, 'bilan du dimanche'); }
      try { runGuests(db, print, config.dataDir); } catch (e) { app.log.error(e, 'invités'); }
      try { runCharacters(db); } catch (e) { app.log.error(e, 'pièces des personnages'); }
      void print.kick();
      const fam = db.prepare('SELECT id FROM family ORDER BY id LIMIT 1').get() as { id: number } | undefined;
      const tz = fam ? familyTimezone(db, fam.id) : 'Africa/Casablanca';
      const alerts = () => { try { runAlerts(db, backup, { dataDir: config.dataDir, externalDir: config.backupExternalDir ?? null, timezone: tz }); } catch (e) { app.log.error(e, 'alertes'); } };
      runAutoBackup(db, backup, tz).catch((e) => app.log.error(e, 'sauvegarde automatique')).finally(alerts);
    };
    const timers = [setInterval(tick, 60_000), setInterval(() => void print.kick(), 15_000)];
    setTimeout(tick, 5_000).unref();
    app.addHook('onClose', async () => { timers.forEach(clearInterval); });
  }
  app.decorateRequest('user', null);
  app.addHook('onClose', async () => { if (!opts.db) db.close(); });

  await app.register(cookie);
  await app.register(multipart);

  // En-têtes de sécurité sur toutes les réponses.
  app.addHook('onSend', async (_req, reply, payload) => {
    reply.header('X-Content-Type-Options', 'nosniff');
    reply.header('Referrer-Policy', 'same-origin');
    reply.header('X-Frame-Options', 'DENY');
    reply.header('Content-Security-Policy',
      "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; font-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'");
    return payload;
  });

  // Session + protection contre les requêtes envoyées depuis un autre site.
  app.addHook('onRequest', async (req) => {
    if (!req.url.startsWith('/api/')) return;
    if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method)) {
      const origin = req.headers.origin;
      if (origin) {
        let host: string | null = null;
        try { host = new URL(origin).host; } catch { /* origine invalide */ }
        if (host !== req.headers.host) throw new AppError(403, 'auth.bad_origin');
      }
    }
    req.user = loadSessionUser(db, req.cookies[SESSION_COOKIE]);
    if (req.user?.guestParent && !guestParentAllowed(req.method, req.url)) throw new AppError(403, 'guest.forbidden');
  });

  app.setErrorHandler((err, req, reply) => {
    if (err instanceof ZodError) {
      return reply.code(400).send({ error: { code: 'validation', issues: err.issues.map((i) => ({ path: i.path.join('.'), code: i.code })) } });
    }
    if (err instanceof AppError) {
      return reply.code(err.status).send({ error: { code: err.code, ...(err.details ? { details: err.details } : {}) } });
    }
    const status = (err as { statusCode?: number }).statusCode;
    if (status && status < 500) {
      return reply.code(status).send({ error: { code: (err as { code?: string }).code ?? 'request.invalid' } });
    }
    req.log.error(err);
    return reply.code(500).send({ error: { code: 'server.error' } });
  });

  await systemRoutes(app, ctx);
  await authRoutes(app, ctx);
  await profileRoutes(app, ctx); await characterRoutes(app, ctx);
  await missionRoutes(app, ctx); await ledgerRoutes(app, ctx); await badgeRoutes(app, ctx); await rewardRoutes(app, ctx); await notificationRoutes(app, ctx); await messageRoutes(app, ctx); await activityRoutes(app, ctx); await printRoutes(app, ctx); await backupRoutes(app, ctx); await adminRoutes(app, ctx); await documentRoutes(app, ctx); await delegationRoutes(app, ctx); await penaltyRoutes(app, ctx); await pauseRoutes(app, ctx); await goalRoutes(app, ctx); await offerRoutes(app, ctx); await libraryRoutes(app, ctx); await birthdayRoutes(app, ctx); await tvRoutes(app, ctx); await tabletAccessRoutes(app, ctx); await agendaRoutes(app, ctx); if (config.mealsEnabled) await mealRoutes(app, ctx); await bilanRoutes(app, ctx); await bookRoutes(app, ctx); await guestRoutes(app, ctx);
  await parentRoutes(app, ctx);

  // Interface web (fichiers construits) + retour sur index.html pour la navigation interne.
  if (config.webDir && fs.existsSync(config.webDir)) {
    await app.register(fastifyStatic, {
      root: config.webDir, wildcard: false, index: ['index.html'], preCompressed: true,
      // Fichiers versionnés (nom avec empreinte) : gardés un an par le navigateur ; le reste est revérifié à chaque fois.
      setHeaders: (res, file) => {
        res.header('Cache-Control', /[\/]assets[\/]/.test(file) ? 'public, max-age=31536000, immutable' : 'no-cache');
      },
    });
  }
  app.setNotFoundHandler((req, reply) => {
    if (req.url.startsWith('/api/') || req.method !== 'GET' || !config.webDir) {
      return reply.code(404).send({ error: { code: 'not_found' } });
    }
    reply.header('Cache-Control', 'no-cache');
    return reply.sendFile('index.html');
  });

  return app;
}
