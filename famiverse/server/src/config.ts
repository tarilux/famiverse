import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { trustedProxy } from './lib/proxy.js';

const here = path.dirname(fileURLToPath(import.meta.url));
// En développement : famiverse/server/src → famiverse ; en production : /app/server/dist → /app
const projectRoot = path.resolve(here, '..', '..');

export interface Config {
  port: number;
  host: string;
  dataDir: string;
  migrationsDir: string;
  webDir: string | null;
  cookieSecure: boolean;
  sessionDays: number;
  logLevel: string;
  /** Imprimante : périphérique USB (/dev/usb/lp0), « file:<dossier> » (simulation) ou « none ». */
  printerDevice: string;
  fontsDir: string | undefined;
  /** Tâches automatiques (impression de 16 h 15, file d'impression). Désactivées pendant les tests. */
  backgroundJobs: boolean;
  /** Copie des sauvegardes vers un dossier externe (disque USB, partage réseau monté) — facultatif. */
  backupExternalDir: string | null;
  /** HTTPS (certificat de la maison) : port d'écoute, ou null = HTTPS désactivé. Le HTTP reste ouvert sur `port`. */
  httpsPort: number | null;
  /** Adresses et noms du Raspberry Pi écrits dans le certificat (séparés par des virgules). */
  tlsHosts: string;
  /** Seule adresse dont on croit « X-Forwarded-For » (accès à distance par Tailscale), ou null. */
  trustedProxy: string | null;
  /** FAMIVERSE TV (box Android TV). Arrêtée par Papa le 20 déc. 2026 « jusqu'à nouvel ordre » : seule la tablette reste. TV_ENABLED=1 la rallume. */
  tvEnabled: boolean;
  /** Repas et courses. Retirés par Papa le 25 déc. 2026 (presque jamais utilisés) ; code et données gardés. MEALS_ENABLED=1 rallume le serveur (et MEALS dans web/src/features.ts). */
  mealsEnabled: boolean;
}

function bool(v: string | undefined, def: boolean): boolean {
  if (v === undefined || v === '') return def;
  return ['1', 'true', 'yes', 'on'].includes(v.toLowerCase());
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  return {
    port: Number(env.PORT ?? 8090),
    host: env.HOST ?? '0.0.0.0',
    dataDir: path.resolve(env.DATA_DIR ?? path.join(projectRoot, 'data')),
    migrationsDir: path.resolve(env.MIGRATIONS_DIR ?? path.join(projectRoot, 'db', 'migrations')),
    webDir: env.WEB_DIR ? path.resolve(env.WEB_DIR) : null,
    // Sur le réseau local en HTTP simple, le cookie ne peut pas être « Secure ».
    cookieSecure: bool(env.COOKIE_SECURE, false),
    sessionDays: Number(env.SESSION_DAYS ?? 30),
    logLevel: env.LOG_LEVEL ?? 'info',
    printerDevice: env.PRINTER_DEVICE ?? '/dev/usb/lp0',
    fontsDir: env.FONTS_DIR,
    backgroundJobs: bool(env.BACKGROUND_JOBS, true),
    backupExternalDir: env.BACKUP_EXTERNAL_DIR ? path.resolve(env.BACKUP_EXTERNAL_DIR) : null,
    httpsPort: env.HTTPS_PORT ? Number(env.HTTPS_PORT) : null,
    tlsHosts: env.TLS_HOSTS || 'localhost,127.0.0.1',
    trustedProxy: trustedProxy(env.TRUSTED_PROXY),
    tvEnabled: bool(env.TV_ENABLED, false),
    mealsEnabled: bool(env.MEALS_ENABLED, false),
  };
}
