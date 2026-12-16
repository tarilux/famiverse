import type { DB } from '../db.js';

export type NotificationType =
  | 'mission_assigned' | 'mission_submitted' | 'mission_validated' | 'mission_rejected'
  | 'reward_requested' | 'reward_accepted' | 'reward_refused'
  | 'message_new' | 'family_event' | 'badge_unlocked' | 'level_up' | 'system'
  | 'delegation_proposed' | 'delegation_accepted' | 'delegation_refused' | 'delegation_cancelled'
  | 'mission_missed';

/** Notification interne. Le texte est composé par l'interface (traductions) à partir du type et des données. */
export function notify(db: DB, recipientId: number, type: NotificationType, payload: Record<string, unknown>, groupKey?: string): void {
  db.prepare('INSERT INTO notification(recipient_id, type, payload, group_key) VALUES (?,?,?,?)')
    .run(recipientId, type, JSON.stringify(payload), groupKey ?? null);
}

export function notifyParents(db: DB, familyId: number, type: NotificationType, payload: Record<string, unknown>, groupKey?: string): void {
  const parents = db.prepare("SELECT id FROM user WHERE family_id = ? AND role = 'parent' AND status = 'active'").all(familyId) as { id: number }[];
  for (const p of parents) notify(db, p.id, type, payload, groupKey);
}
