import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AppContext } from '../app.js';
import { requireParent, requireUser, type SessionUser } from '../auth.js';
import { audit } from '../lib/audit.js';
import { isoNow } from '../lib/dates.js';
import { AppError, badRequest, forbidden, notFound } from '../lib/errors.js';
import { notify, notifyParents } from '../lib/notify.js';
import { delegatedCoins, isPaused } from '../lib/occurrences.js';
import { applyOffers } from '../lib/offers.js';
import { applyOptional } from '../lib/birthdays.js';
import { photoUrl } from '../lib/profiles.js';
import { OCC_SELECT, occDto, type OccRow } from './missions.js';

/**
 * Délégation de missions entre enfants (V1.1, cahier des charges section 18 ; décisions de Papa du 5 déc. 2026).
 * - Un enfant propose de confier une de ses missions ou habitudes (pas encore faite) à un frère ou une sœur.
 * - Celui qui reçoit accepte ou refuse ; pas de délai, pas de limite ; le parent n'a pas besoin d'accepter avant.
 * - Un parent peut annuler à tout moment tant que la mission n'est pas validée.
 * - Celui qui délègue ne perd rien ; celui qui reçoit gagne les XP normaux et le double de pièces
 *   (0 pièce → autant de pièces que d'XP). Valeurs figées à la validation. Une seule exécution récompensée.
 */
interface DelegationRow {
  id: number; occurrence_id: number; from_child_id: number; to_child_id: number; status: string;
  new_occurrence_id: number | null; decided_at: string | null; created_at: string;
  from_name: string; to_name: string; family_id: number; title_snapshot: string; scheduled_date: string;
  coins_planned: number; xp_planned: number; task_coins: number; kind: string; orig_status: string; new_status: string | null;
}

const D_SELECT = `SELECT d.*, uf.first_name AS from_name, ut.first_name AS to_name, t.family_id, o.title_snapshot, o.scheduled_date,
    o.coins_planned, o.xp_planned, t.coins AS task_coins, t.kind, o.status AS orig_status, n.status AS new_status
  FROM occurrence_delegation d
  JOIN occurrence o ON o.id = d.occurrence_id JOIN task t ON t.id = o.task_id
  JOIN user uf ON uf.id = d.from_child_id JOIN user ut ON ut.id = d.to_child_id
  LEFT JOIN occurrence n ON n.id = d.new_occurrence_id`;

const IdParam = z.object({ id: z.coerce.number().int().positive() });

function dto(d: DelegationRow) {
  return {
    id: d.id, status: d.status, occurrenceId: d.occurrence_id, newOccurrenceId: d.new_occurrence_id,
    fromChildId: d.from_child_id, fromName: d.from_name, toChildId: d.to_child_id, toName: d.to_name,
    title: JSON.parse(d.title_snapshot), date: d.scheduled_date, kind: d.kind,
    // Ce que gagnera celui qui reçoit (valeurs actuelles de la mission ; figées à la validation).
    coins: Math.max(d.coins_planned, delegatedCoins(d.task_coins, d.xp_planned)), xp: d.xp_planned, baseCoins: d.coins_planned,
    newStatus: d.new_status, createdAt: d.created_at, decidedAt: d.decided_at,
  };
}

export async function delegationRoutes(app: FastifyInstance, { db }: AppContext): Promise<void> {
  const getD = (u: SessionUser, id: number): DelegationRow => {
    const d = db.prepare(`${D_SELECT} WHERE d.id = ?`).get(id) as DelegationRow | undefined;
    if (!d || d.family_id !== u.familyId) throw notFound('delegation.not_found');
    // Un enfant ne voit que les délégations qui le concernent.
    if (u.role === 'child' && d.from_child_id !== u.id && d.to_child_id !== u.id) throw notFound('delegation.not_found');
    return d;
  };
  const getOcc = (id: number) => db.prepare(`${OCC_SELECT} WHERE o.id = ?`).get(id) as OccRow;
  const event = (occId: number, from: string | null, to: string, actor: number | null, note: string) =>
    db.prepare('INSERT INTO occurrence_event(occurrence_id, from_status, to_status, actor_id, note) VALUES (?,?,?,?,?)').run(occId, from, to, actor, note);
  const close = (id: number, status: string, actor: number) =>
    db.prepare('UPDATE occurrence_delegation SET status = ?, decided_at = ?, decided_by = ? WHERE id = ?').run(status, isoNow(), actor, id);
  const payload = (d: DelegationRow) => ({ delegationId: d.id, title: JSON.parse(d.title_snapshot), fromName: d.from_name, toName: d.to_name,
    coins: Math.max(d.coins_planned, delegatedCoins(d.task_coins, d.xp_planned)), xp: d.xp_planned });

  /** Enfant : propositions reçues, ses propres propositions en cours, et les frères et sœurs à qui confier une mission. Parent : délégations en cours. */
  app.get('/api/delegations', async (req) => {
    const u = requireUser(req);
    if (u.role === 'child') {
      const rows = db.prepare(`${D_SELECT} WHERE (d.to_child_id = ? OR d.from_child_id = ?) AND d.status = 'proposed' ORDER BY d.id`)
        .all(u.id, u.id) as DelegationRow[];
      const siblings = db.prepare("SELECT id, first_name, avatar_key, photo_path, photo_crop FROM user WHERE family_id = ? AND role = 'child' AND status = 'active' AND id <> ? ORDER BY first_name")
        .all(u.familyId, u.id) as { id: number; first_name: string; avatar_key: string | null; photo_path: string | null; photo_crop: string | null }[];
      return {
        incoming: rows.filter((d) => d.to_child_id === u.id).map(dto),
        outgoing: rows.filter((d) => d.from_child_id === u.id).map(dto),
        siblings: siblings.map((s) => ({ id: s.id, firstName: s.first_name, avatarKey: s.avatar_key, photoUrl: photoUrl(s), photoCrop: s.photo_crop ? JSON.parse(s.photo_crop) : null })),
      };
    }
    // Parent : propositions sans réponse + délégations acceptées dont la mission n'est pas encore terminée.
    const rows = db.prepare(`${D_SELECT} WHERE t.family_id = ? AND (d.status = 'proposed'
        OR (d.status = 'accepted' AND n.status IN ('planned','submitted','rejected'))) ORDER BY o.scheduled_date, d.id`).all(u.familyId) as DelegationRow[];
    return { delegations: rows.map(dto) };
  });

  /** L'enfant propose de confier sa mission à un frère ou une sœur. */
  app.post('/api/occurrences/:id/delegate', async (req, reply) => {
    const u = requireUser(req);
    if (u.role !== 'child') throw forbidden();
    const { toChildId } = z.object({ toChildId: z.number().int().positive() }).strict().parse(req.body);
    const o = db.prepare(`${OCC_SELECT} WHERE o.id = ?`).get(IdParam.parse(req.params).id) as OccRow | undefined;
    if (!o || o.family_id !== u.familyId || o.child_id !== u.id) throw notFound('occurrence.not_found');
    if (!['planned', 'rejected'].includes(o.status)) throw new AppError(409, 'delegation.not_delegable');
    // Une mission déjà reçue par délégation ne peut pas être confiée de nouveau (plafond ×2).
    if (o.delegation_id !== null) throw new AppError(409, 'delegation.already_delegated');
    if (toChildId === u.id) throw badRequest('delegation.self');
    const to = db.prepare("SELECT id, first_name FROM user WHERE id = ? AND family_id = ? AND role = 'child' AND status = 'active'").get(toChildId, u.familyId) as { id: number; first_name: string } | undefined;
    if (!to) throw badRequest('delegation.invalid_child');
    if (db.prepare("SELECT 1 FROM occurrence_delegation WHERE occurrence_id = ? AND status IN ('proposed','accepted')").get(o.id)) {
      throw new AppError(409, 'delegation.exists');
    }
    if (isPaused(db, to.id, o.scheduled_date, o.task_id)) throw new AppError(409, 'delegation.recipient_paused');
    if (recipientHasTask(o.task_id, to.id, o.scheduled_date)) throw new AppError(409, 'delegation.recipient_has_task');
    const id = db.transaction(() => {
      const r = db.prepare('INSERT INTO occurrence_delegation(occurrence_id, from_child_id, to_child_id) VALUES (?,?,?)').run(o.id, u.id, to.id);
      const did = Number(r.lastInsertRowid);
      const d = getD(u, did);
      notify(db, to.id, 'delegation_proposed', payload(d));
      notifyParents(db, u.familyId, 'delegation_proposed', payload(d));
      audit(db, { familyId: u.familyId, actorId: u.id, action: 'occurrence.delegate', entityType: 'occurrence', entityId: o.id, data: { toChildId: to.id } });
      return did;
    })();
    reply.code(201);
    return { delegation: dto(getD(u, id)) };
  });

  /** Le frère ou la sœur a-t-il déjà cette mission ce jour-là ? (une mission reçue puis annulée peut être reprise) */
  function recipientHasTask(taskId: number, childId: number, date: string): boolean {
    const r = db.prepare('SELECT status, delegation_id FROM occurrence WHERE task_id = ? AND child_id = ? AND scheduled_date = ?').get(taskId, childId, date) as
      { status: string; delegation_id: number | null } | undefined;
    return !!r && !(r.status === 'cancelled' && r.delegation_id !== null);
  }

  /** Celui qui reçoit accepte : la mission d'origine est annulée (sans conséquence) et une mission est créée pour lui. */
  app.post('/api/delegations/:id/accept', async (req) => {
    const u = requireUser(req);
    if (u.role !== 'child') throw forbidden();
    const d = getD(u, IdParam.parse(req.params).id);
    if (d.to_child_id !== u.id) throw forbidden();
    if (d.status !== 'proposed') throw new AppError(409, 'delegation.closed');
    const o = getOcc(d.occurrence_id);
    if (!['planned', 'rejected'].includes(o.status)) {
      close(d.id, 'cancelled', u.id);
      throw new AppError(409, 'delegation.stale');
    }
    if (isPaused(db, u.id, o.scheduled_date, o.task_id)) throw new AppError(409, 'delegation.recipient_paused');
    if (recipientHasTask(o.task_id, u.id, o.scheduled_date)) throw new AppError(409, 'delegation.recipient_has_task');
    // Calculé sur les pièces de la tâche, sans le bonus d'une offre (pas de cumul) ; applyOffers garde ensuite le plus grand bonus.
    const coins = delegatedCoins(o.task_coins, o.xp_planned);
    db.transaction(() => {
      db.prepare("UPDATE occurrence SET status = 'cancelled', decided_at = ? WHERE id = ?").run(isoNow(), o.id);
      event(o.id, o.status, 'cancelled', u.id, 'delegated');
      const existing = db.prepare('SELECT id FROM occurrence WHERE task_id = ? AND child_id = ? AND scheduled_date = ?').get(o.task_id, u.id, o.scheduled_date) as { id: number } | undefined;
      let newId: number;
      if (existing) {
        // Mission déjà reçue puis annulée par un parent : elle est reprise.
        db.prepare(`UPDATE occurrence SET status = 'planned', decided_at = NULL, decided_by = NULL, decision_note = NULL, submitted_at = NULL,
          title_snapshot = ?, due_at = ?, coins_planned = ?, xp_planned = ?, delegation_id = ?, offer_id = NULL WHERE id = ?`)
          .run(o.title_snapshot, o.due_at, coins, o.xp_planned, d.id, existing.id);
        event(existing.id, 'cancelled', 'planned', u.id, 'delegated');
        newId = existing.id;
      } else {
        const r = db.prepare(`INSERT INTO occurrence(task_id, child_id, scheduled_date, due_at, title_snapshot, coins_planned, xp_planned, delegation_id)
          VALUES (?,?,?,?,?,?,?,?)`).run(o.task_id, u.id, o.scheduled_date, o.due_at, o.title_snapshot, coins, o.xp_planned, d.id);
        newId = Number(r.lastInsertRowid);
        event(newId, null, 'planned', u.id, 'delegated');
      }
      db.prepare("UPDATE occurrence_delegation SET status = 'accepted', new_occurrence_id = ?, decided_at = ?, decided_by = ? WHERE id = ?")
        .run(newId, isoNow(), u.id, d.id);
      notify(db, d.from_child_id, 'delegation_accepted', payload(d));
      notifyParents(db, u.familyId, 'delegation_accepted', payload(d));
      audit(db, { familyId: u.familyId, actorId: u.id, action: 'occurrence.delegate_accept', entityType: 'occurrence', entityId: o.id, data: { coins, xp: o.xp_planned } });
      applyOffers(db, u.familyId, o.scheduled_date, o.scheduled_date);
      applyOptional(db, u.familyId, o.scheduled_date);
    })();
    const after = getD(u, d.id);
    return { delegation: dto(after), occurrence: occDto(getOcc(after.new_occurrence_id!)) };
  });

  /** Celui qui reçoit refuse : rien ne change, la mission reste à celui qui l'a proposée. */
  app.post('/api/delegations/:id/refuse', async (req) => {
    const u = requireUser(req);
    if (u.role !== 'child') throw forbidden();
    const d = getD(u, IdParam.parse(req.params).id);
    if (d.to_child_id !== u.id) throw forbidden();
    if (d.status !== 'proposed') throw new AppError(409, 'delegation.closed');
    db.transaction(() => {
      close(d.id, 'refused', u.id);
      notify(db, d.from_child_id, 'delegation_refused', payload(d));
      audit(db, { familyId: u.familyId, actorId: u.id, action: 'occurrence.delegate_refuse', entityType: 'occurrence', entityId: d.occurrence_id });
    })();
    return { delegation: dto(getD(u, d.id)) };
  });

  /** Celui qui a proposé retire sa proposition (tant qu'il n'y a pas de réponse). */
  app.post('/api/delegations/:id/withdraw', async (req) => {
    const u = requireUser(req);
    if (u.role !== 'child') throw forbidden();
    const d = getD(u, IdParam.parse(req.params).id);
    if (d.from_child_id !== u.id) throw forbidden();
    if (d.status !== 'proposed') throw new AppError(409, 'delegation.closed');
    db.transaction(() => {
      close(d.id, 'withdrawn', u.id);
      notify(db, d.to_child_id, 'delegation_cancelled', payload(d));
      audit(db, { familyId: u.familyId, actorId: u.id, action: 'occurrence.delegate_withdraw', entityType: 'occurrence', entityId: d.occurrence_id });
    })();
    return { delegation: dto(getD(u, d.id)) };
  });

  /**
   * Un parent annule (ou refuse) une délégation : proposée → elle est simplement fermée ;
   * acceptée → la mission reçue est annulée et la mission d'origine redevient « à faire » pour celui qui l'avait proposée.
   */
  app.post('/api/delegations/:id/cancel', async (req) => {
    const u = requireParent(req);
    const d = getD(u, IdParam.parse(req.params).id);
    if (d.status !== 'proposed' && d.status !== 'accepted') throw new AppError(409, 'delegation.closed');
    if (d.status === 'accepted' && !['planned', 'submitted', 'rejected'].includes(d.new_status ?? '')) throw new AppError(409, 'delegation.finished');
    db.transaction(() => {
      if (d.status === 'accepted') {
        const n = getOcc(d.new_occurrence_id!);
        db.prepare("UPDATE occurrence SET status = 'cancelled', decided_at = ?, decided_by = ? WHERE id = ?").run(isoNow(), u.id, n.id);
        event(n.id, n.status, 'cancelled', u.id, 'delegation_cancelled');
        const o = getOcc(d.occurrence_id);
        if (o.status === 'cancelled') {
          db.prepare("UPDATE occurrence SET status = 'planned', decided_at = NULL, decided_by = NULL WHERE id = ?").run(o.id);
          event(o.id, 'cancelled', 'planned', u.id, 'delegation_cancelled');
        }
      }
      close(d.id, 'cancelled', u.id);
      notify(db, d.from_child_id, 'delegation_cancelled', payload(d));
      notify(db, d.to_child_id, 'delegation_cancelled', payload(d));
      audit(db, { familyId: u.familyId, actorId: u.id, action: 'occurrence.delegate_cancel', entityType: 'occurrence', entityId: d.occurrence_id });
    })();
    return { delegation: dto(getD(u, d.id)) };
  });
}
