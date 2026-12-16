import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AppContext } from '../app.js';
import { requireParent, requireUser } from '../auth.js';
import { todayIn } from '../lib/age.js';
import { audit } from '../lib/audit.js';
import { isoNow } from '../lib/dates.js';
import { AppError, notFound } from '../lib/errors.js';
import { balance, record } from '../lib/ledger.js';
import { notify } from '../lib/notify.js';
import { familyTimezone } from '../lib/profiles.js';

interface PenaltyRow {
  id: number; occurrence_id: number; child_id: number; month: string; rank: number; step: string; coins_planned: number;
  coins_taken: number; status: string; decided_at: string | null; created_at: string; family_id: number;
  first_name: string; title_snapshot: string; scheduled_date: string; missed_count: number;
}

const P_SELECT = `SELECT p.*, u.family_id, u.first_name, o.title_snapshot, o.scheduled_date,
    (SELECT COUNT(*) FROM occurrence m WHERE m.child_id = p.child_id AND m.scheduled_date = p.date AND m.status = 'missed') AS missed_count
  FROM penalty p JOIN user u ON u.id = p.child_id JOIN occurrence o ON o.id = p.occurrence_id`;

const dto = (p: PenaltyRow, db: AppContext['db']) => ({
  id: p.id, occurrenceId: p.occurrence_id, childId: p.child_id, childName: p.first_name, title: JSON.parse(p.title_snapshot),
  date: p.scheduled_date, month: p.month, rank: p.rank, step: p.step, coinsPlanned: p.coins_planned, coinsTaken: p.coins_taken,
  others: Math.max(0, p.missed_count - 1), status: p.status, createdAt: p.created_at, decidedAt: p.decided_at,
  ...(p.status === 'pending_parent' ? { childCoins: balance(db, p.child_id).coins } : {}),
});

/** Oublis et pénalités (V1.1). Le calcul des oublis se fait tout seul (lib/penalties.ts) ; ici : consultation et décision du parent. */
export async function penaltyRoutes(app: FastifyInstance, { db }: AppContext): Promise<void> {
  /** Oublis d'un mois (par défaut le mois en cours) : un enfant ne voit que les siens. Le parent voit aussi ce qui attend sa décision. */
  app.get('/api/penalties', async (req) => {
    const u = requireUser(req);
    const q = z.object({ month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/).optional() }).parse(req.query);
    const month = q.month ?? todayIn(familyTimezone(db, u.familyId)).slice(0, 7);
    const where = u.role === 'child' ? 'p.child_id = ?' : 'u.family_id = ?';
    const rows = db.prepare(`${P_SELECT} WHERE ${where} AND p.month = ? ORDER BY p.id DESC`).all(u.role === 'child' ? u.id : u.familyId, month) as PenaltyRow[];
    const pending = u.role === 'parent'
      ? db.prepare(`${P_SELECT} WHERE u.family_id = ? AND p.status = 'pending_parent' ORDER BY p.id`).all(u.familyId) as PenaltyRow[]
      : [];
    return { month, penalties: rows.map((p) => dto(p, db)), pending: pending.map((p) => dto(p, db)) };
  });

  /** Intervention parentale (4e oubli du mois et suivants) : le parent choisit combien de pièces retirer (0 = rien). */
  app.post('/api/penalties/:id/decide', async (req) => {
    const u = requireParent(req);
    const { id } = z.object({ id: z.coerce.number().int().positive() }).parse(req.params);
    const { coins } = z.object({ coins: z.number().int().min(0).max(10_000) }).strict().parse(req.body);
    const p = db.prepare(`${P_SELECT} WHERE p.id = ?`).get(id) as PenaltyRow | undefined;
    if (!p || p.family_id !== u.familyId) throw notFound();
    if (p.status !== 'pending_parent') throw new AppError(409, 'penalty.already_decided');
    const bal = balance(db, p.child_id);
    if (coins > bal.coins) throw new AppError(409, 'balance.insufficient', { coins: bal.coins, xp: bal.xp });
    db.transaction(() => {
      const entryId = record(db, { childId: p.child_id, currency: 'coins', direction: 'debit', amount: coins, sourceType: 'occurrence', sourceId: p.occurrence_id, reason: 'penalty', actorId: u.id });
      db.prepare("UPDATE penalty SET status = 'done', coins_planned = ?, coins_taken = ?, ledger_entry_id = ?, decided_by = ?, decided_at = ? WHERE id = ?")
        .run(coins, coins, entryId, u.id, isoNow(), p.id);
      notify(db, p.child_id, 'mission_missed', { penaltyId: p.id, occurrenceId: p.occurrence_id, title: JSON.parse(p.title_snapshot), step: 'decided', rank: p.rank, coins });
      audit(db, { familyId: u.familyId, actorId: u.id, action: 'penalty.decide', entityType: 'occurrence', entityId: p.occurrence_id, data: { coins } });
    })();
    return { penalty: dto(db.prepare(`${P_SELECT} WHERE p.id = ?`).get(id) as PenaltyRow, db) };
  });
}
