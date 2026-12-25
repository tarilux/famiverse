import crypto from 'node:crypto';
import type { DB } from '../db.js';
import { childPermissions } from '../auth.js';
import { ageOn, bandForAge, todayIn } from './age.js';
import { ENGINE_VERSION } from './character/engine.js';

export interface UserRow {
  id: number;
  family_id: number;
  role: 'parent' | 'child';
  admin_level: 'super_admin' | 'admin' | null;
  first_name: string;
  first_name_ar: string | null;
  birth_date: string | null;
  age_band_override: string | null;
  avatar_key: string | null;
  photo_path: string | null;
  photo_crop: string | null;
  character: string | null;
  show_character: number;
  characters_saved: string;
  locale: 'fr' | 'ar';
  display_prefs: string;
  status: 'active' | 'disabled' | 'archived';
  archived_at: string | null;
  created_at: string;
  guest_stay_id: number | null;
}

export function getUser(db: DB, id: number): UserRow | undefined {
  return db.prepare('SELECT * FROM user WHERE id = ?').get(id) as UserRow | undefined;
}

export function familyTimezone(db: DB, familyId: number): string {
  return (db.prepare('SELECT timezone FROM family WHERE id = ?').get(familyId) as { timezone: string }).timezone;
}

export function photoUrl(u: Pick<UserRow, 'id' | 'photo_path'>): string | null {
  // Le nom du fichier change à chaque nouvelle photo : sert d'identifiant de version pour le cache.
  return u.photo_path ? `/api/users/${u.id}/photo?v=${encodeURIComponent(u.photo_path.split('/').pop()!)}` : null;
}

/** Colonnes à lire pour savoir quel visage afficher. */
export type FaceRow = Pick<UserRow, 'id' | 'photo_path' | 'photo_crop' | 'character' | 'show_character'>;

/**
 * Image affichée partout pour une personne : son personnage si elle l'a choisi, sinon sa photo (Papa, 25 déc. 2026).
 * Sans image, l'écran montre son avatar simple ou la première lettre de son prénom.
 */
export function faceOf(u: FaceRow): { photoUrl: string | null; photoCrop: { x: number; y: number; zoom: number } | null } {
  if (u.show_character && u.character) return { photoUrl: `/api/users/${u.id}/character?v=${characterHash(u.character)}`, photoCrop: null };
  return { photoUrl: photoUrl(u), photoCrop: u.photo_crop ? JSON.parse(u.photo_crop) : null };
}
/** Change avec le personnage ou avec le dessin : sert de nom de fichier et de version pour le cache. */
export const characterHash = (json: string) => crypto.createHash('sha1').update(`${ENGINE_VERSION}:${json}`).digest('hex').slice(0, 12);

interface LevelRow { number: number; name: string; xp_threshold: number }

export function levelFor(db: DB, xp: number) {
  const levels = db.prepare('SELECT number, name, xp_threshold FROM level ORDER BY xp_threshold').all() as LevelRow[];
  let idx = 0;
  for (let i = 0; i < levels.length; i++) if (xp >= levels[i].xp_threshold) idx = i;
  const cur = levels[idx];
  const next = levels[idx + 1];
  return {
    number: cur.number,
    name: JSON.parse(cur.name) as Record<string, string>,
    xpThreshold: cur.xp_threshold,
    nextThreshold: next ? next.xp_threshold : null,
  };
}

/** Représentation publique d'un profil (jamais le hash du code). */
export function profileDto(db: DB, u: UserRow) {
  const base = {
    id: u.id,
    role: u.role,
    adminLevel: u.admin_level,
    firstName: u.first_name,
    firstNameAr: u.first_name_ar,
    locale: u.locale,
    avatarKey: u.avatar_key,
    ...faceOf(u),
    // La photo elle-même (réglages du profil), même quand c'est le personnage qui s'affiche.
    ownPhoto: { photoUrl: photoUrl(u), photoCrop: u.photo_crop ? JSON.parse(u.photo_crop) : null },
    character: { made: !!u.character, shown: !!u.character && u.show_character === 1 },
    displayPrefs: JSON.parse(u.display_prefs),
    status: u.status,
    archivedAt: u.archived_at,
    // Invité : dates du séjour (l'appli affiche un petit badge « Invité »).
    guest: u.guest_stay_id ? guestOf(db, u.guest_stay_id) : null,
  };
  if (u.role !== 'child' || !u.birth_date) return base;
  const age = ageOn(u.birth_date, todayIn(familyTimezone(db, u.family_id)));
  const auto = bandForAge(db, age);
  const bal = db.prepare('SELECT xp_total, coins_balance FROM child_balance WHERE child_id = ?').get(u.id) as
    { xp_total: number; coins_balance: number };
  return {
    ...base,
    birthDate: u.birth_date,
    age,
    ageBandAuto: auto,
    ageBandOverride: u.age_band_override,
    ageBand: u.age_band_override ?? auto,
    balance: { xp: bal.xp_total, coins: bal.coins_balance },
    level: levelFor(db, bal.xp_total),
    permissions: childPermissions(db, u.id),
  };
}

function guestOf(db: DB, stayId: number) {
  const g = db.prepare('SELECT id, date_from, date_to FROM guest_stay WHERE id = ?').get(stayId) as
    { id: number; date_from: string; date_to: string } | undefined;
  if (!g) return null;
  const childIds = (db.prepare('SELECT child_id FROM guest_stay_child WHERE stay_id = ? ORDER BY added_at, child_id').all(stayId) as { child_id: number }[]).map((c) => c.child_id);
  return { stayId: g.id, dateFrom: g.date_from, dateTo: g.date_to, childIds };
}
