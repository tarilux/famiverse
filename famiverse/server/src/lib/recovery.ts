import { randomInt } from 'node:crypto';
import type { DB } from '../db.js';
import { audit } from './audit.js';
import { isoNow } from './dates.js';
import { hashPin, isWeakPin } from './pin.js';

export interface ProfileLine { id: number; role: string; adminLevel: string | null; firstName: string; status: string }

export function listProfiles(db: DB): ProfileLine[] {
  return (db.prepare(`SELECT id, role, admin_level, first_name, status FROM user ORDER BY role DESC, id`).all() as
    { id: number; role: string; admin_level: string | null; first_name: string; status: string }[])
    .map((u) => ({ id: u.id, role: u.role, adminLevel: u.admin_level, firstName: u.first_name, status: u.status }));
}

/**
 * Secours (commande lancée sur le Raspberry Pi) : donne un nouveau code provisoire à 6 chiffres,
 * débloque le profil et déconnecte ses appareils. Le code est à changer ensuite dans « Mon profil ».
 */
export async function resetPinFromConsole(db: DB, who: string): Promise<{ user: ProfileLine; pin: string }> {
  const all = listProfiles(db).filter((u) => u.status !== 'archived');
  const matches = /^\d+$/.test(who) ? all.filter((u) => u.id === Number(who))
    : all.filter((u) => u.firstName.localeCompare(who, 'fr', { sensitivity: 'base' }) === 0);
  if (matches.length === 0) throw new Error(`Aucun profil « ${who} ». Utilisez « list » pour voir les profils.`);
  if (matches.length > 1) throw new Error(`Plusieurs profils « ${who} » : indiquez son numéro (voir « list »).`);
  const user = matches[0];
  let pin: string;
  do pin = String(randomInt(0, 1_000_000)).padStart(6, '0'); while (isWeakPin(pin));
  const h = await hashPin(pin);
  const now = isoNow();
  db.transaction(() => {
    db.prepare('UPDATE user SET pin_hash = ?, pin_changed_at = ?, pin_failed_count = 0, pin_locked_until = NULL WHERE id = ?').run(h, now, user.id);
    db.prepare('UPDATE session SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL').run(now, user.id);
    const fam = db.prepare('SELECT family_id FROM user WHERE id = ?').get(user.id) as { family_id: number };
    audit(db, { familyId: fam.family_id, actorId: null, action: 'pin.reset', entityType: 'user', entityId: user.id, data: { via: 'console' } });
  })();
  return { user, pin };
}
