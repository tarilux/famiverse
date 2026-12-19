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
  const parents = db.prepare("SELECT id FROM user WHERE family_id = ? AND role = 'parent' AND status = 'active' AND guest_stay_id IS NULL").all(familyId) as { id: number }[];
  for (const p of parents) notify(db, p.id, type, payload, groupKey);
}

/**
 * Une seule notification par clé, qui se met à jour (décision de Papa, 17 déc. 2026) : l'élément est ajouté à la liste
 * « items », la notification redevient non lue et remonte en tête. Les autres notifications ne changent pas.
 */
export function notifyMerge(db: DB, recipientId: number, type: NotificationType, groupKey: string,
  base: Record<string, unknown>, item: { occurrenceId: number } & Record<string, unknown>): void {
  const row = db.prepare('SELECT id, payload FROM notification WHERE recipient_id = ? AND type = ? AND group_key = ? ORDER BY id DESC LIMIT 1')
    .get(recipientId, type, groupKey) as { id: number; payload: string } | undefined;
  const items = row ? ((JSON.parse(row.payload) as { items?: { occurrenceId: number }[] }).items ?? []).filter((x) => x.occurrenceId !== item.occurrenceId) : [];
  if (row) db.prepare('DELETE FROM notification WHERE id = ?').run(row.id);
  notify(db, recipientId, type, { ...base, items: [...items, item] }, groupKey);
}

/** Une mission n'est plus « à valider » : elle sort de la notification regroupée des parents (supprimée si elle devient vide). */
export function unmergeSubmitted(db: DB, occurrenceId: number): void {
  const rows = db.prepare(`SELECT id, payload FROM notification WHERE type = 'mission_submitted'
    AND EXISTS (SELECT 1 FROM json_each(payload, '$.items') WHERE json_extract(value, '$.occurrenceId') = ?)`).all(occurrenceId) as { id: number; payload: string }[];
  for (const r of rows) {
    const p = JSON.parse(r.payload) as { items: { occurrenceId: number }[] };
    p.items = p.items.filter((x) => x.occurrenceId !== occurrenceId);
    if (p.items.length) db.prepare('UPDATE notification SET payload = ? WHERE id = ?').run(JSON.stringify(p), r.id);
    else db.prepare('DELETE FROM notification WHERE id = ?').run(r.id);
  }
}
