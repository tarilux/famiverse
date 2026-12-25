import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import QRCode from 'qrcode';
import { z } from 'zod';
import type { AppContext } from '../app.js';
import { requireParent, requireUser } from '../auth.js';
import { ageOn, todayIn } from '../lib/age.js';
import { APP_KINDS, latestVersion, type AppKind } from '../lib/appUpdates.js';
import { audit } from '../lib/audit.js';
import { dayBoard } from '../lib/board.js';
import { upcomingBirthdays } from '../lib/birthdays.js';
import { addDays, isoNow, localMidnightUtc } from '../lib/dates.js';
import { offerRemaining, type OfferRow } from '../lib/offers.js';
import { AppError, badRequest, notFound } from '../lib/errors.js';
import { detectImage, MAX_PHOTO_BYTES, MIME_BY_EXT } from '../lib/photos.js';
import { faceOf, familyTimezone, levelFor } from '../lib/profiles.js';
import { hashTvCode } from '../lib/tabletAccess.js';
import { WeatherService } from '../lib/weather.js';

/**
 * FAMIVERSE TV (décisions de Papa du 10 déc. 2026) : écran de veille des box Android TV.
 * La box ne fait que lire (aucune modification possible) avec son code, envoyé dans l'en-tête « Authorization: TV <code> ».
 * Les parents gèrent les box, le message pour la télé, les heures du coucher, le mode sombre et les photos de la télé.
 */
const IdParam = z.object({ id: z.coerce.number().int().positive() });
const Hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // sans 0/O ni 1/I : plus facile à recopier
export const TV_PHOTO_DIR = 'tv';
const COUNTDOWN_DAYS = 60;
const PAIR_MINUTES = 10;      // une demande de couplage vaut 10 minutes
const PAIR_CODE_LENGTH = 6;   // code court de secours, montré sous le QR code

const RECENT_DAYS = 7; // réussites, nouveaux niveaux, objectifs atteints
/** Encouragement « Encore un petit effort ! » à 20 XP ou moins du niveau suivant (cahier des charges, décision du 10 déc. 2026). */
export const ENCOURAGE_XP = 20;
export const CLOCK_POSITIONS = ['top-right', 'top-left', 'bottom-right', 'bottom-left'] as const;

export interface TvSettings {
  message: string | null; messageAt: string | null;
  darkFrom: string; darkTo: string; // plus sombre le soir
  quietFrom: string; quietTo: string; // mode calme la nuit
  language: 'alternate' | 'fr' | 'ar';
  slideSeconds: number;
  photos: boolean; offers: boolean; encouragements: boolean; hideCoins: boolean;
  clock: (typeof CLOCK_POSITIONS)[number];
  hiddenChildren: number[];
  /** Tablette : distance de réveil par la caméra en cm, 0 = loin (décision de Papa, 17 déc. 2026 : environ 70 cm, réglable). */
  wakeCm: 0 | 50 | 70 | 100 | 200;
}
export const DEFAULT_SETTINGS: TvSettings = {
  message: null, messageAt: null, darkFrom: '18:00', darkTo: '07:00', quietFrom: '21:30', quietTo: '07:00',
  language: 'alternate', slideSeconds: 30, photos: true, offers: true, encouragements: true, hideCoins: false,
  clock: 'top-right', hiddenChildren: [], wakeCm: 70,
};
const SettingsPatch = z.object({
  message: z.string().trim().max(200).nullable().optional(),
  darkFrom: Hhmm.optional(), darkTo: Hhmm.optional(), quietFrom: Hhmm.optional(), quietTo: Hhmm.optional(),
  language: z.enum(['alternate', 'fr', 'ar']).optional(),
  slideSeconds: z.number().int().min(10).max(120).optional(),
  photos: z.boolean().optional(), offers: z.boolean().optional(), encouragements: z.boolean().optional(), hideCoins: z.boolean().optional(),
  clock: z.enum(CLOCK_POSITIONS).optional(),
  hiddenChildren: z.array(z.number().int().positive()).max(20).optional(),
  wakeCm: z.union([z.literal(0), z.literal(50), z.literal(70), z.literal(100), z.literal(200)]).optional(),
}).strict();

function newCode(): string {
  const bytes = crypto.randomBytes(10);
  return Array.from(bytes, (b) => CODE_ALPHABET[b % CODE_ALPHABET.length]).join('');
}

/** Date de prise de vue d'une photo JPEG (EXIF « DateTimeOriginal » lu en texte), sinon null. */
export function exifDate(buf: Buffer): string | null {
  const m = /(\d{4}):(\d{2}):(\d{2}) \d{2}:\d{2}:\d{2}/.exec(buf.subarray(0, 128 * 1024).toString('latin1'));
  if (!m) return null;
  const d = `${m[1]}-${m[2]}-${m[3]}`;
  return /^(19|20)\d\d-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(d) ? d : null;
}

interface DeviceRow {
  id: number; family_id: number; name: string; created_at: string; last_seen_at: string | null; revoked_at: string | null;
  app_kind: AppKind | null; app_version_code: number | null; app_version_name: string | null;
}
interface PairRow {
  id: number; code: string; kind: 'tv' | 'tablet'; expires_at: string; device_id: number | null; approved_at: string | null;
  token: string | null; delivered_at: string | null;
}
interface PhotoRow { id: number; family_id: number; path: string; caption: string | null; taken_on: string | null; created_at: string }

export async function tvRoutes(app: FastifyInstance, { db, config }: AppContext): Promise<void> {
  const settings = (familyId: number): TvSettings => {
    const r = db.prepare("SELECT value FROM setting WHERE family_id = ? AND key = 'tv'").get(familyId) as { value: string } | undefined;
    return { ...DEFAULT_SETTINGS, ...(r ? JSON.parse(r.value) : {}) };
  };
  const saveSettings = (familyId: number, s: TvSettings) => {
    db.prepare(`INSERT INTO setting(family_id, key, value, updated_at) VALUES (?, 'tv', ?, ?)
      ON CONFLICT(family_id, key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`).run(familyId, JSON.stringify(s), isoNow());
  };
  const deviceDto = (d: DeviceRow) => ({ id: d.id, name: d.name, createdAt: d.created_at, lastSeenAt: d.last_seen_at, revoked: d.revoked_at !== null,
    app: d.app_kind ? { kind: d.app_kind, versionCode: d.app_version_code, versionName: d.app_version_name } : null });
  const photoDto = (p: PhotoRow) => ({ id: p.id, caption: p.caption, takenOn: p.taken_on, createdAt: p.created_at, url: `/api/tv/photos/${p.id}` });
  const getPhoto = (familyId: number, id: number) => {
    const p = db.prepare('SELECT * FROM tv_photo WHERE id = ? AND family_id = ?').get(id, familyId) as PhotoRow | undefined;
    if (!p) throw notFound('tv.photo_not_found');
    return p;
  };

  /** Télé arrêtée (Papa, 20 déc. 2026) : réponse 410, l'écran de la télé affiche « FAMIVERSE TV est arrêtée ». */
  const tvOff = () => new AppError(410, 'tv.disabled');
  /** Genre d'écran : celui annoncé par l'appli, sinon celui du couplage ; les anciennes box reliées par code sont des télés. */
  const kindOf = (d: DeviceRow): AppKind => d.app_kind
    ?? ((db.prepare('SELECT kind FROM tv_pair_request WHERE device_id = ?').get(d.id) as { kind: AppKind } | undefined)?.kind ?? 'tv');

  /** La box TV qui appelle (code dans l'en-tête), sinon 401. */
  const requireTv = (req: FastifyRequest): DeviceRow => {
    const m = /^TV\s+([A-Za-z0-9-]{8,40})$/.exec(req.headers.authorization ?? '');
    if (!m) throw new AppError(401, 'tv.code_required');
    const d = db.prepare('SELECT * FROM tv_device WHERE token_hash = ?').get(hashTvCode(m[1])) as DeviceRow | undefined;
    if (!d || d.revoked_at) throw new AppError(401, 'tv.code_invalid');
    // On note la dernière visite au plus une fois par minute (pas d'écriture à chaque diapositive).
    const now = isoNow();
    if (!d.last_seen_at || d.last_seen_at.slice(0, 16) !== now.slice(0, 16)) db.prepare('UPDATE tv_device SET last_seen_at = ? WHERE id = ?').run(now, d.id);
    // Version de l'appli de l'écran (en-tête « X-Famiverse-App: tv/2/1.1.0 »), pour la page 📺 Télé et la proposition de mise à jour.
    const a = /^(tv|tablet)\/(\d{1,6})\/([0-9A-Za-z.\-]{1,20})$/.exec(String(req.headers['x-famiverse-app'] ?? ''));
    if (a && (d.app_kind !== a[1] || d.app_version_code !== Number(a[2]) || d.app_version_name !== a[3])) {
      db.prepare('UPDATE tv_device SET app_kind = ?, app_version_code = ?, app_version_name = ? WHERE id = ?').run(a[1], Number(a[2]), a[3], d.id);
      Object.assign(d, { app_kind: a[1] as AppKind, app_version_code: Number(a[2]), app_version_name: a[3] });
    }
    if (!config.tvEnabled && kindOf(d) === 'tv') throw tvOff();
    return d;
  };
  /** Nouvelle version à proposer à cet écran (plus récente que celle qu'il a), sinon null. */
  const pendingUpdate = (d: Pick<DeviceRow, 'app_kind' | 'app_version_code'>) => {
    if (!d.app_kind || d.app_version_code === null) return null;
    const v = latestVersion(config.dataDir, d.app_kind);
    return v && v.versionCode > d.app_version_code ? { versionCode: v.versionCode, versionName: v.versionName } : null;
  };
  const latestDto = () => Object.fromEntries(APP_KINDS.filter((k) => config.tvEnabled || k !== 'tv').map((k) => {
    const v = latestVersion(config.dataDir, k);
    return [k, v ? { versionCode: v.versionCode, versionName: v.versionName, notes: v.notes } : null];
  }));

  // ------------------------------------------------------------------ Parents : réglages
  app.get('/api/tv/settings', async (req) => {
    const u = requireParent(req);
    const devices = db.prepare('SELECT * FROM tv_device WHERE family_id = ? ORDER BY revoked_at IS NOT NULL, id').all(u.familyId) as DeviceRow[];
    const children = db.prepare("SELECT id, first_name, bedtime FROM user WHERE family_id = ? AND role = 'child' AND status = 'active' ORDER BY birth_date")
      .all(u.familyId) as { id: number; first_name: string; bedtime: string | null }[];
    const photos = db.prepare('SELECT * FROM tv_photo WHERE family_id = ? ORDER BY COALESCE(taken_on, substr(created_at,1,10)) DESC, id DESC').all(u.familyId) as PhotoRow[];
    return {
      tvEnabled: config.tvEnabled,
      latest: latestDto(),
      settings: settings(u.familyId),
      devices: devices.map(deviceDto),
      bedtimes: children.map((c) => ({ childId: c.id, firstName: c.first_name, bedtime: c.bedtime })),
      photos: photos.map(photoDto),
    };
  });

  app.put('/api/tv/settings', async (req) => {
    const u = requireParent(req);
    const { message, ...rest } = SettingsPatch.parse(req.body);
    const s = settings(u.familyId);
    if (message !== undefined) {
      const msg = message ? message : null;
      if (msg !== s.message) { s.message = msg; s.messageAt = msg ? isoNow() : null; }
    }
    if (rest.hiddenChildren) {
      const kids = new Set((db.prepare("SELECT id FROM user WHERE family_id = ? AND role = 'child'").all(u.familyId) as { id: number }[]).map((k) => k.id));
      if (rest.hiddenChildren.some((id) => !kids.has(id))) throw notFound('tv.child_not_found');
      rest.hiddenChildren = [...new Set(rest.hiddenChildren)];
    }
    Object.assign(s, Object.fromEntries(Object.entries(rest).filter(([, v]) => v !== undefined)));
    saveSettings(u.familyId, s);
    const b = { message, ...rest };
    audit(db, { familyId: u.familyId, actorId: u.id, action: 'tv.settings', data: { fields: Object.keys(b).filter((k) => b[k as keyof typeof b] !== undefined) } });
    return { settings: s };
  });

  app.put('/api/tv/bedtimes', async (req) => {
    const u = requireParent(req);
    const b = z.object({ bedtimes: z.array(z.object({ childId: z.number().int().positive(), bedtime: Hhmm.nullable() }).strict()).max(20) }).strict().parse(req.body);
    db.transaction(() => {
      for (const x of b.bedtimes) {
        const r = db.prepare("UPDATE user SET bedtime = ?, updated_at = ? WHERE id = ? AND family_id = ? AND role = 'child'").run(x.bedtime, isoNow(), x.childId, u.familyId);
        if (!r.changes) throw notFound('tv.child_not_found');
      }
    })();
    audit(db, { familyId: u.familyId, actorId: u.id, action: 'tv.bedtimes' });
    return { ok: true };
  });

  // ------------------------------------------------------------------ Parents : box TV
  app.post('/api/tv/devices', async (req, reply) => {
    const u = requireParent(req);
    if (!config.tvEnabled) throw tvOff(); // « Relier une box » par code : seulement pour les télés
    const { name } = z.object({ name: z.string().trim().min(1).max(40) }).strict().parse(req.body);
    const active = db.prepare('SELECT COUNT(*) n FROM tv_device WHERE family_id = ? AND revoked_at IS NULL').get(u.familyId) as { n: number };
    if (active.n >= 10) throw badRequest('tv.too_many_devices');
    const code = newCode();
    const id = Number(db.prepare('INSERT INTO tv_device(family_id, name, token_hash, created_by) VALUES (?,?,?,?)')
      .run(u.familyId, name, hashTvCode(code), u.id).lastInsertRowid);
    audit(db, { familyId: u.familyId, actorId: u.id, action: 'tv.device_create', entityType: 'tv_device', entityId: id, data: { name } });
    reply.code(201);
    // Le code n'est donné qu'ici : il n'est enregistré nulle part en clair.
    return { device: deviceDto(db.prepare('SELECT * FROM tv_device WHERE id = ?').get(id) as DeviceRow), code };
  });

  // ------------------------------------------------------------------ Couplage par QR code (décisions de Papa du 11 déc. 2026)
  /** Adresse que le téléphone du parent ouvrira : en https si FAMIVERSE en propose (même nom d'hôte que l'écran a utilisé). */
  const pairUrl = (req: FastifyRequest, code: string) => {
    const host = String(req.headers.host ?? 'localhost');
    const hostname = host.startsWith('[') ? host.slice(0, host.indexOf(']') + 1) : host.split(':')[0];
    // Adresse du réseau privé (Tailscale) : certificat reconnu, port https habituel.
    if (hostname.endsWith('.ts.net')) return `https://${hostname}/relier?c=${code}`;
    const base = config.httpsPort ? `https://${hostname}:${config.httpsPort}` : `${req.protocol}://${host}`;
    return `${base}/relier?c=${code}`;
  };
  const openRequest = (code: string) => db.prepare('SELECT * FROM tv_pair_request WHERE code = ? AND expires_at > ?').get(code.toUpperCase(), isoNow()) as PairRow | undefined;

  /** L'écran (sans compte) demande un couplage : QR code + code court de secours, valables 10 minutes. */
  app.post('/api/tv/pair/start', async (req) => {
    const { kind } = z.object({ kind: z.enum(['tv', 'tablet']).default('tv') }).strict().parse(req.body ?? {});
    if (kind === 'tv' && !config.tvEnabled) throw tvOff();
    const now = isoNow();
    db.prepare("DELETE FROM tv_pair_request WHERE expires_at < datetime(?, '-1 day')").run(now); // ménage
    const open = db.prepare('SELECT COUNT(*) n FROM tv_pair_request WHERE expires_at > ? AND approved_at IS NULL').get(now) as { n: number };
    if (open.n >= 20) throw new AppError(429, 'tv.pair_busy');
    const secret = crypto.randomBytes(24).toString('base64url');
    const expiresAt = new Date(Date.now() + PAIR_MINUTES * 60_000).toISOString().replace(/\.\d{3}Z$/, 'Z');
    let code = '';
    for (let i = 0; i < 10 && !code; i++) {
      const c = Array.from(crypto.randomBytes(PAIR_CODE_LENGTH), (b) => CODE_ALPHABET[b % CODE_ALPHABET.length]).join('');
      const r = db.prepare('INSERT OR IGNORE INTO tv_pair_request(code, secret_hash, kind, expires_at) VALUES (?,?,?,?)').run(c, hashTvCode(secret), kind, expiresAt);
      if (r.changes) code = c;
    }
    if (!code) throw new AppError(503, 'tv.pair_busy');
    const url = pairUrl(req, code);
    const q = QRCode.create(url, { errorCorrectionLevel: 'M' });
    const n = q.modules.size;
    const rows = Array.from({ length: n }, (_, y) => Array.from({ length: n }, (_, x) => (q.modules.get(y, x) ? '1' : '0')).join(''));
    return { code, secret, expiresAt, url, qr: { size: n, rows } };
  });

  /** L'écran attend (toutes les 2 à 3 secondes) : quand un parent a confirmé, il reçoit son code d'accès, une seule fois. */
  app.get('/api/tv/pair/status', async (req) => {
    const m = /^Pair\s+([A-Za-z0-9_-]{20,60})$/.exec(req.headers.authorization ?? '');
    if (!m) throw new AppError(401, 'tv.code_required');
    const r = db.prepare('SELECT * FROM tv_pair_request WHERE secret_hash = ?').get(hashTvCode(m[1])) as PairRow | undefined;
    if (!r) throw new AppError(401, 'tv.code_invalid');
    if (r.token && !r.delivered_at) {
      db.prepare('UPDATE tv_pair_request SET token = NULL, delivered_at = ? WHERE id = ?').run(isoNow(), r.id);
      const d = db.prepare('SELECT name FROM tv_device WHERE id = ?').get(r.device_id) as { name: string };
      return { status: 'approved', token: r.token, name: d.name };
    }
    if (r.delivered_at) return { status: 'delivered' };
    return { status: r.expires_at > isoNow() ? 'pending' : 'expired' };
  });

  /** Parent : ce qu'il vient de scanner (ou de taper). */
  app.get('/api/tv/pair/:code', async (req) => {
    requireParent(req);
    const { code } = z.object({ code: z.string().regex(/^[A-Za-z0-9]{6}$/) }).parse(req.params);
    const r = openRequest(code);
    if (!r || r.approved_at) throw notFound('tv.pair_not_found');
    return { code: r.code, kind: r.kind, expiresAt: r.expires_at };
  });

  /** Parent : confirme et nomme l'écran ; une box est créée comme avec « Relier une box ». */
  app.post('/api/tv/pair/:code/approve', async (req) => {
    const u = requireParent(req);
    const { code } = z.object({ code: z.string().regex(/^[A-Za-z0-9]{6}$/) }).parse(req.params);
    const { name } = z.object({ name: z.string().trim().min(1).max(40) }).strict().parse(req.body);
    const device = db.transaction(() => {
      const r = openRequest(code);
      if (!r || r.approved_at) throw notFound('tv.pair_not_found');
      const active = db.prepare('SELECT COUNT(*) n FROM tv_device WHERE family_id = ? AND revoked_at IS NULL').get(u.familyId) as { n: number };
      if (active.n >= 10) throw badRequest('tv.too_many_devices');
      const token = newCode();
      const id = Number(db.prepare('INSERT INTO tv_device(family_id, name, token_hash, created_by) VALUES (?,?,?,?)')
        .run(u.familyId, name, hashTvCode(token), u.id).lastInsertRowid);
      db.prepare('UPDATE tv_pair_request SET family_id = ?, device_id = ?, approved_by = ?, approved_at = ?, token = ? WHERE id = ?')
        .run(u.familyId, id, u.id, isoNow(), token, r.id);
      audit(db, { familyId: u.familyId, actorId: u.id, action: 'tv.device_pair', entityType: 'tv_device', entityId: id, data: { name, kind: r.kind } });
      return db.prepare('SELECT * FROM tv_device WHERE id = ?').get(id) as DeviceRow;
    })();
    return { device: deviceDto(device) };
  });

  app.post('/api/tv/devices/:id/revoke', async (req) => {
    const u = requireParent(req);
    const { id } = IdParam.parse(req.params);
    const r = db.prepare('UPDATE tv_device SET revoked_at = ? WHERE id = ? AND family_id = ? AND revoked_at IS NULL').run(isoNow(), id, u.familyId);
    if (!r.changes) throw notFound('tv.device_not_found');
    audit(db, { familyId: u.familyId, actorId: u.id, action: 'tv.device_revoke', entityType: 'tv_device', entityId: id });
    return { ok: true };
  });

  // ------------------------------------------------------------------ Parents : photos de la télé
  app.post('/api/tv/photos', async (req, reply) => {
    const u = requireParent(req);
    const file = await req.file({ limits: { fileSize: MAX_PHOTO_BYTES, files: 1 } });
    if (!file) throw badRequest('photo.missing');
    const buf = await file.toBuffer().catch(() => { throw badRequest('photo.too_large'); });
    if (file.file.truncated) throw badRequest('photo.too_large');
    const kind = detectImage(buf);
    if (!kind) throw badRequest('photo.invalid_format');
    const rel = path.posix.join(TV_PHOTO_DIR, `${Date.now()}-${crypto.randomBytes(4).toString('hex')}.${kind.ext}`);
    const abs = path.join(config.dataDir, 'uploads', rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, buf);
    const takenOn = kind.ext === 'jpg' ? exifDate(buf) : null;
    const id = Number(db.prepare('INSERT INTO tv_photo(family_id, path, taken_on, created_by) VALUES (?,?,?,?)').run(u.familyId, rel, takenOn, u.id).lastInsertRowid);
    audit(db, { familyId: u.familyId, actorId: u.id, action: 'tv.photo_add', entityType: 'tv_photo', entityId: id });
    reply.code(201);
    return { photo: photoDto(getPhoto(u.familyId, id)) };
  });

  app.patch('/api/tv/photos/:id', async (req) => {
    const u = requireParent(req);
    const p = getPhoto(u.familyId, IdParam.parse(req.params).id);
    const b = z.object({
      caption: z.string().trim().max(80).nullable().optional(),
      takenOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((d) => !Number.isNaN(Date.parse(d))).nullable().optional(),
    }).strict().parse(req.body);
    if (b.caption !== undefined) db.prepare('UPDATE tv_photo SET caption = ? WHERE id = ?').run(b.caption || null, p.id);
    if (b.takenOn !== undefined) db.prepare('UPDATE tv_photo SET taken_on = ? WHERE id = ?').run(b.takenOn, p.id);
    return { photo: photoDto(getPhoto(u.familyId, p.id)) };
  });

  // Retirer une photo de la télé : le fichier est effacé (le parent confirme dans l'appli).
  app.delete('/api/tv/photos/:id', async (req) => {
    const u = requireParent(req);
    const p = getPhoto(u.familyId, IdParam.parse(req.params).id);
    db.prepare('DELETE FROM tv_photo WHERE id = ?').run(p.id);
    const abs = path.join(config.dataDir, 'uploads', p.path);
    if (abs.startsWith(path.join(config.dataDir, 'uploads', TV_PHOTO_DIR) + path.sep)) fs.rmSync(abs, { force: true });
    audit(db, { familyId: u.familyId, actorId: u.id, action: 'tv.photo_remove', entityType: 'tv_photo', entityId: p.id });
    return { ok: true };
  });

  // Une photo de la télé : pour un parent connecté ou pour une box TV de la famille.
  app.get('/api/tv/photos/:id', async (req, reply) => {
    const familyId = req.user ? requireParent(req).familyId : requireTv(req).family_id;
    const p = getPhoto(familyId, IdParam.parse(req.params).id);
    const abs = path.join(config.dataDir, 'uploads', p.path);
    if (!fs.existsSync(abs)) throw notFound('tv.photo_not_found');
    reply.header('Content-Type', MIME_BY_EXT[path.extname(abs).slice(1)] ?? 'application/octet-stream');
    reply.header('Cache-Control', 'private, max-age=31536000, immutable');
    return reply.send(fs.createReadStream(abs));
  });

  // ------------------------------------------------------------------ La box TV : tout ce qu'il faut afficher
  app.get('/api/tv/feed', async (req) => {
    // Aperçu pour un parent connecté (bouton « Voir l'écran de la télé ») ; sinon, une box avec son code.
    if (!config.tvEnabled) throw tvOff();
    if (!req.headers.authorization && req.user?.role === 'parent') return { ...buildFeed(req.user.familyId, ''), appUpdate: null };
    const d = requireTv(req);
    return { ...buildFeed(d.family_id, d.name), appUpdate: pendingUpdate(d) };
  });

  // ------------------------------------------------------------------ La tablette : tableau du jour et photos (15 déc. 2026)
  const weather = new WeatherService(config.dataDir, config.backgroundJobs, fetch, (e) => app.log.warn({ err: String(e) }, 'météo'));
  app.get('/api/tablet/board', async (req) => {
    const preview = !req.headers.authorization && req.user?.role === 'parent' ? req.user : null; // aperçu pour un parent connecté
    const d = preview ? null : requireTv(req);
    const fam = preview ? preview.familyId : d!.family_id;
    const f = buildFeed(fam, d?.name ?? '');
    return {
      device: f.device, family: f.family, serverTime: f.serverTime, today: f.today, message: f.message, photos: f.photos, slideSeconds: f.display.slideSeconds, wakeCm: settings(fam).wakeCm,
      children: f.children.map((c) => ({ id: c.id, firstName: c.firstName, avatarKey: c.avatarKey, photoUrl: c.photoUrl, photoCrop: c.photoCrop, onVacation: c.onVacation })),
      birthdaysToday: f.birthdays.filter((b) => b.inDays === 0).map((b) => ({ name: b.name, age: b.age })),
      ...dayBoard(db, fam, f.today, f.children.map((c) => c.id), config.mealsEnabled),
      weather: weather.current(f.today), appUpdate: d ? pendingUpdate(d) : null,
    };
  });

  // ------------------------------------------------------------------ Mises à jour des applis (décisions de Papa du 11 déc. 2026)
  /** L'écran demande la dernière version de son appli (dossier updates/<tv|tablet> du Pi). */
  // Appli mobile : pour toute personne connectée de la famille (parents et enfants), pas d'écran relié.
  const appKind = (req: FastifyRequest): AppKind => {
    const { kind } = z.object({ kind: z.enum(APP_KINDS) }).parse(req.params);
    if (kind === 'tv' && !config.tvEnabled) throw tvOff();
    if (kind === 'mobile') requireUser(req); else requireTv(req);
    return kind;
  };
  app.get('/api/updates/:kind', async (req) => {
    const kind = appKind(req);
    const v = latestVersion(config.dataDir, kind);
    return { latest: v ? { versionCode: v.versionCode, versionName: v.versionName, notes: v.notes, size: v.size, sha256: v.sha256, url: `/api/updates/${kind}/apk` } : null };
  });

  /** Téléchargement de la dernière version (réservé aux écrans reliés ; appli mobile : personne connectée). */
  app.get('/api/updates/:kind/apk', async (req, reply) => {
    const kind = appKind(req);
    const v = latestVersion(config.dataDir, kind);
    if (!v) throw notFound('update.not_found');
    reply.header('Content-Type', 'application/vnd.android.package-archive');
    reply.header('Content-Length', String(v.size));
    reply.header('Content-Disposition', `attachment; filename="famiverse-${kind}-${v.versionName}.apk"`);
    return reply.send(fs.createReadStream(v.apk));
  });

  /**
   * Tout ce que la télé affiche, en lecture seule. Jamais de classement ; jamais d'oublis, de pénalités, d'humeur ni de messages privés.
   * Les enfants masqués par les parents n'apparaissent nulle part.
   */
  function buildFeed(fam: number, deviceName: string) {
    const tz = familyTimezone(db, fam);
    const today = todayIn(tz);
    const s = settings(fam);
    const hidden = new Set(s.hiddenChildren);
    const since = addDays(today, -RECENT_DAYS);
    const sinceUtc = localMidnightUtc(since, tz);
    const kids = (db.prepare(`SELECT u.id, u.first_name, u.first_name_ar, u.birth_date, u.avatar_key, u.photo_path, u.photo_crop, u.character, u.show_character, u.bedtime, b.xp_total, b.coins_balance
      FROM user u JOIN child_balance b ON b.child_id = u.id WHERE u.family_id = ? AND u.role = 'child' AND u.status = 'active'
      ORDER BY (u.guest_stay_id IS NOT NULL), u.birth_date`) // enfants de la maison d'abord, puis les invités (Papa, 20 déc. 2026)
      .all(fam) as { id: number; first_name: string; first_name_ar: string | null; birth_date: string; avatar_key: string | null; photo_path: string | null; photo_crop: string | null; character: string | null; show_character: number;
        bedtime: string | null; xp_total: number; coins_balance: number }[]).filter((k) => !hidden.has(k.id));
    const visible = new Set(kids.map((k) => k.id));
    // Prénoms en arabe : envoyés à part (la télé 1.2.1 choisit selon la langue de la diapo). Les télés plus anciennes
    // ne lisent que firstName : en mode « arabe seulement », il porte déjà la version arabe.
    const arByName = new Map((db.prepare("SELECT first_name, first_name_ar FROM user WHERE family_id = ? AND first_name_ar IS NOT NULL")
      .all(fam) as { first_name: string; first_name_ar: string }[]).map((u) => [u.first_name, u.first_name_ar]));
    const shownName = (latin: string) => (s.language === 'ar' ? arByName.get(latin) ?? latin : latin);
    const shown = (latin: string, ar: string | null) => (s.language === 'ar' && ar ? ar : latin);
    const badgesOf = db.prepare(`SELECT b.code, b.name, cb.awarded_at FROM child_badge cb JOIN badge b ON b.id = cb.badge_id
      WHERE cb.child_id = ? ORDER BY cb.awarded_at DESC, cb.id DESC`);
    const xpSince = db.prepare(`SELECT COALESCE(SUM(CASE direction WHEN 'credit' THEN amount ELSE -amount END), 0) n
      FROM ledger_entry WHERE child_id = ? AND currency = 'xp' AND created_at >= ?`);
    const successesOf = db.prepare(`SELECT title_snapshot, decided_at FROM occurrence
      WHERE child_id = ? AND status = 'validated' AND decided_at >= ? ORDER BY decided_at DESC, id DESC LIMIT 3`);
    const onVacation = db.prepare(`SELECT 1 FROM pause p JOIN pause_child c ON c.pause_id = p.id
      WHERE c.child_id = ? AND p.kind = 'vacation' AND p.date_from <= ? AND p.date_to >= ?`);
    const children = kids.map((k) => {
      const badges = (badgesOf.all(k.id) as { code: string; name: string; awarded_at: string }[])
        .map((b) => ({ code: b.code, name: JSON.parse(b.name) as Record<string, string>, awardedAt: b.awarded_at }));
      const level = levelFor(db, k.xp_total);
      const gained = (xpSince.get(k.id, sinceUtc) as { n: number }).n;
      const before = levelFor(db, Math.max(0, k.xp_total - gained));
      const toNext = level.nextThreshold === null ? null : level.nextThreshold - k.xp_total;
      return {
        id: k.id, firstName: shown(k.first_name, k.first_name_ar), firstNameAr: k.first_name_ar ?? k.first_name, age: ageOn(k.birth_date, today), avatarKey: k.avatar_key,
        ...faceOf(k),
        xp: k.xp_total, coins: s.hideCoins ? null : k.coins_balance, level, xpToNext: toNext,
        encourage: s.encouragements && toNext !== null && toNext > 0 && toNext <= ENCOURAGE_XP,
        levelUp: level.number > before.number,
        bedtime: k.bedtime, badges,
        successes: (successesOf.all(k.id, sinceUtc) as { title_snapshot: string; decided_at: string }[])
          .map((o) => ({ title: JSON.parse(o.title_snapshot) as Record<string, string>, at: o.decided_at })),
        onVacation: !!onVacation.get(k.id, today, today),
      };
    });
    const newBadges = children.flatMap((c) => c.badges.filter((b) => b.awardedAt >= sinceUtc)
      .map((b) => ({ childId: c.id, firstName: c.firstName, firstNameAr: c.firstNameAr, code: b.code, name: b.name, awardedAt: b.awardedAt })))
      .sort((a, b) => b.awardedAt.localeCompare(a.awardedAt));
    const namesOf = (sql: string, id: number) => (db.prepare(sql).all(id) as { id: number; first_name: string }[]).filter((u) => visible.has(u.id)).map((u) => u.first_name);
    const arOf = (names: string[]) => names.map((x) => arByName.get(x) ?? x);
    const offers = !s.offers ? [] : (db.prepare(`SELECT * FROM offer o WHERE o.family_id = ? AND o.status = 'active' AND o.date_from <= ? AND o.date_to >= ?
      ORDER BY o.date_to, o.id`).all(fam, today, today) as OfferRow[])
      .map((o) => {
        const names = namesOf('SELECT u.id, u.first_name FROM offer_child oc JOIN user u ON u.id = oc.child_id WHERE oc.offer_id = ? ORDER BY u.birth_date', o.id);
        const r = o.reward_id ? db.prepare('SELECT title, cost_coins FROM reward WHERE id = ?').get(o.reward_id) as { title: string; cost_coins: number } | undefined : undefined;
        return {
          id: o.id, kind: o.kind, title: JSON.parse(o.title) as Record<string, string>, dateTo: o.date_to,
          daysLeft: Math.round((Date.parse(o.date_to) - Date.parse(today)) / 86_400_000),
          multiplier: o.multiplier_x10 ? o.multiplier_x10 / 10 : null, children: names.length ? names.map((x) => shownName(x)).join(', ') : null,
          childrenAr: names.length ? arOf(names).join('، ') : null, childCount: names.length,
          reward: r ? { title: JSON.parse(r.title) as Record<string, string>, price: r.cost_coins, offerPrice: o.price, remaining: offerRemaining(db, o) } : null,
        };
      })
      .filter((o) => o.childCount > 0);
    const goalsReached = (db.prepare(`SELECT id, title, reached_at FROM reward_goal WHERE family_id = ? AND status IN ('reached','given') AND reached_at >= ?
      ORDER BY reached_at DESC LIMIT 3`).all(fam, sinceUtc) as { id: number; title: string; reached_at: string }[])
      .map((g) => ({ id: g.id, title: JSON.parse(g.title) as Record<string, string>, reachedAt: g.reached_at,
        ...((names) => ({ children: names.map((x) => shownName(x)), childrenAr: arOf(names) }))(namesOf('SELECT u.id, u.first_name FROM reward_goal_child gc JOIN user u ON u.id = gc.child_id WHERE gc.goal_id = ? ORDER BY u.birth_date', g.id)) }));
    const countdowns = (db.prepare(`SELECT kind, label, start_date, end_date FROM calendar_off_period
      WHERE family_id = ? AND kind IN ('school_holiday','public_holiday') AND start_date > ? AND start_date <= ? ORDER BY start_date LIMIT 3`)
      .all(fam, today, addDays(today, COUNTDOWN_DAYS)) as { kind: string; label: string; start_date: string; end_date: string }[])
      .map((c) => {
        const label = JSON.parse(c.label) as Record<string, string> | string;
        return { kind: c.kind, label: typeof label === 'string' ? { fr: label, ar: label } : label, startDate: c.start_date, endDate: c.end_date,
          inDays: Math.round((Date.parse(c.start_date) - Date.parse(today)) / 86_400_000) };
      });
    const birthdays = upcomingBirthdays(db, fam, today).filter((b) => b.userId === null || !hidden.has(b.userId))
      .map((b) => ({ ...b, name: shownName(b.name), nameAr: arByName.get(b.name) ?? b.name }));
    const photos = s.photos ? (db.prepare('SELECT * FROM tv_photo WHERE family_id = ? ORDER BY id').all(fam) as PhotoRow[]).map(photoDto) : [];
    const family = db.prepare('SELECT name FROM family WHERE id = ?').get(fam) as { name: string };
    return {
      device: { name: deviceName }, family: { name: family.name, timezone: tz }, serverTime: Date.now(), today,
      display: { language: s.language, slideSeconds: s.slideSeconds, clock: s.clock, encouragements: s.encouragements, hideCoins: s.hideCoins },
      dark: { from: s.darkFrom, to: s.darkTo }, quiet: { from: s.quietFrom, to: s.quietTo },
      message: s.message ? { text: s.message, at: s.messageAt } : null,
      children, newBadges, offers, goalsReached, birthdays, countdowns, photos,
    };
  }
}
