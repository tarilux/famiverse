import type { DB } from '../db.js';

export interface AuditEntry {
  familyId: number | null;
  actorId: number | null;
  action: string;
  entityType?: string;
  entityId?: number | null;
  data?: Record<string, unknown>;
}

/** Journal d'activité (non modifiable). Ne jamais y mettre de code PIN ni de jeton. */
export function audit(db: DB, e: AuditEntry): void {
  db.prepare(
    'INSERT INTO audit_log(family_id, actor_id, action, entity_type, entity_id, data) VALUES (?,?,?,?,?,?)',
  ).run(e.familyId, e.actorId, e.action, e.entityType ?? null, e.entityId ?? null, e.data ? JSON.stringify(e.data) : null);
}
