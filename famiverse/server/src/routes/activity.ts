import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AppContext } from '../app.js';
import { assertCanAccessChild, requireUser } from '../auth.js';
import { addDays, localMidnightUtc } from '../lib/dates.js';
import { familyTimezone } from '../lib/profiles.js';

/**
 * Historique / journal d'activité de la famille, lu dans audit_log (jamais modifié ni effacé).
 * Les parents voient toute la famille (filtrable par enfant, type, période) ; un enfant ne voit
 * que les événements qui le concernent, parmi une liste d'actions qui lui sont destinées.
 */
export const ACTIVITY_CATEGORIES = ['missions', 'coins', 'rewards', 'messages', 'badges', 'printing', 'family'] as const;
type Category = (typeof ACTIVITY_CATEGORIES)[number];

const PREFIXES: Record<Category, string[]> = {
  missions: ['mission.', 'habit.', 'occurrence.', 'exception.', 'pause.', 'template.', 'category.'],
  coins: ['ledger.', 'penalty.'],
  rewards: ['reward.', 'offer.'],
  messages: ['message.'],
  badges: ['badge.', 'level.'],
  printing: ['print.', 'calendar.'],
  family: ['child.', 'parent.', 'pin.', 'photo.', 'profile.', 'family.', 'setup.', 'auth.', 'birthday.', 'agenda.', 'meal.'],
};

/** Connexions réussies : trop nombreuses, elles noieraient le journal (elles restent dans la base). */
const HIDDEN = ['auth.login'];

/** Ce qu'un enfant voit dans son historique personnel. */
const CHILD_ACTIONS = [
  'mission.create', 'habit.create', 'occurrence.submit', 'occurrence.unsubmit', 'occurrence.validate', 'occurrence.unvalidate', 'occurrence.reject', 'occurrence.excuse',
  'occurrence.cancel', 'ledger.adjust.credit', 'ledger.adjust.debit', 'ledger.correct', 'reward.request', 'reward.accept',
  'reward.refuse', 'reward.cancel', 'reward.goal_create', 'reward.goal_contribute', 'reward.goal_reached', 'reward.goal_give', 'reward.goal_cancelled', 'reward.goal_expired', 'reward.character_buy', 'occurrence.missed', 'penalty.decide', 'penalty.cancel', 'penalty.recount', 'pause.create', 'pause.end', 'offer.create', 'offer.stop', 'message.send', 'badge.award', 'badge.revoke', 'badge.unlock', 'level.up',
];

export function categoryOf(action: string): Category {
  for (const c of ACTIVITY_CATEGORIES) if (PREFIXES[c].some((p) => action.startsWith(p))) return c;
  return 'family';
}

// L'événement concerne-t-il l'enfant @cid ?
const CONCERNS_CHILD = `(
  (a.entity_type = 'user' AND a.entity_id = @cid)
  OR (a.entity_type = 'occurrence' AND EXISTS (SELECT 1 FROM occurrence o WHERE o.id = a.entity_id AND o.child_id = @cid))
  OR (a.entity_type = 'reward_request' AND EXISTS (SELECT 1 FROM reward_request r WHERE r.id = a.entity_id AND r.child_id = @cid))
  OR (a.entity_type = 'reward_goal' AND EXISTS (SELECT 1 FROM reward_goal_child g WHERE g.goal_id = a.entity_id AND g.child_id = @cid))
  OR (a.entity_type = 'reward_goal_contribution' AND EXISTS (SELECT 1 FROM reward_goal_contribution g WHERE g.id = a.entity_id AND g.child_id = @cid))
  OR (a.entity_type = 'offer' AND EXISTS (SELECT 1 FROM offer_child f WHERE f.offer_id = a.entity_id AND f.child_id = @cid))
  OR (a.entity_type = 'ledger_entry' AND EXISTS (SELECT 1 FROM ledger_entry l WHERE l.id = a.entity_id AND l.child_id = @cid))
  OR (a.entity_type = 'message' AND EXISTS (SELECT 1 FROM message_recipient m WHERE m.message_id = a.entity_id AND m.recipient_id = @cid))
  OR (a.entity_type = 'print_job' AND EXISTS (SELECT 1 FROM print_job pj WHERE pj.id = a.entity_id AND pj.child_id = @cid))
  OR (a.entity_type = 'task' AND EXISTS (SELECT 1 FROM task_assignee ta WHERE ta.task_id = a.entity_id AND ta.child_id = @cid))
)`;

// Données montrées à un enfant (jamais les identifiants des autres enfants, ni le texte d'un message retiré).
const CHILD_DATA_KEYS = ['coins', 'xp', 'cost', 'reason', 'from', 'to'];

export async function activityRoutes(app: FastifyInstance, { db }: AppContext): Promise<void> {
  const DateStr = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((s) => !Number.isNaN(Date.parse(s)));

  const childNames = (familyId: number) => new Map(
    (db.prepare("SELECT id, first_name FROM user WHERE family_id = ? AND role = 'child'").all(familyId) as { id: number; first_name: string }[])
      .map((r) => [r.id, r.first_name]),
  );
  const childrenOf = {
    occurrence: db.prepare('SELECT child_id AS id FROM occurrence WHERE id = ?'),
    reward_request: db.prepare('SELECT child_id AS id FROM reward_request WHERE id = ?'),
    reward_goal: db.prepare('SELECT child_id AS id FROM reward_goal_child WHERE goal_id = ?'),
    reward_goal_contribution: db.prepare('SELECT child_id AS id FROM reward_goal_contribution WHERE id = ?'),
    offer: db.prepare('SELECT child_id AS id FROM offer_child WHERE offer_id = ?'),
    ledger_entry: db.prepare('SELECT child_id AS id FROM ledger_entry WHERE id = ?'),
    message: db.prepare('SELECT recipient_id AS id FROM message_recipient WHERE message_id = ?'),
    task: db.prepare('SELECT child_id AS id FROM task_assignee WHERE task_id = ?'),
    print_job: db.prepare('SELECT child_id AS id FROM print_job WHERE id = ? AND child_id IS NOT NULL'),
  } as const;
  const titleOf = {
    task: db.prepare('SELECT title AS t FROM task WHERE id = ?'),
    occurrence: db.prepare('SELECT title_snapshot AS t FROM occurrence WHERE id = ?'),
    reward_request: db.prepare('SELECT title_snapshot AS t FROM reward_request WHERE id = ?'),
    reward: db.prepare('SELECT title AS t FROM reward WHERE id = ?'),
    reward_goal: db.prepare('SELECT title AS t FROM reward_goal WHERE id = ?'),
    reward_goal_contribution: db.prepare('SELECT g.title AS t FROM reward_goal_contribution c JOIN reward_goal g ON g.id = c.goal_id WHERE c.id = ?'),
    offer: db.prepare('SELECT title AS t FROM offer WHERE id = ?'),
    mission_template: db.prepare('SELECT title AS t FROM mission_template WHERE id = ?'),
    category: db.prepare('SELECT name AS t FROM category WHERE id = ?'),
    badge: db.prepare('SELECT name AS t FROM badge WHERE id = ?'),
  } as const;
  const messageText = db.prepare('SELECT content FROM message WHERE id = ?');
  const correctedTitle = db.prepare(`SELECT COALESCE(o.title_snapshot, rq.title_snapshot) AS t, l.reason FROM ledger_entry l
      LEFT JOIN occurrence o ON l.source_type = 'occurrence' AND o.id = l.source_id
      LEFT JOIN reward_request rq ON l.source_type = 'reward_request' AND rq.id = l.source_id WHERE l.id = ?`);

  app.get('/api/activity', async (req) => {
    const u = requireUser(req);
    const q = z.object({
      childId: z.coerce.number().int().positive().optional(),
      category: z.enum(ACTIVITY_CATEGORIES).optional(),
      from: DateStr.optional(),
      to: DateStr.optional(),
      before: z.coerce.number().int().positive().optional(), // pagination : id du dernier événement affiché
      limit: z.coerce.number().int().min(1).max(100).default(50),
    }).parse(req.query);
    const childId = u.role === 'child' ? u.id : q.childId;
    if (childId) assertCanAccessChild(db, u, childId);
    const tz = familyTimezone(db, u.familyId);

    const where = ['a.family_id = @fam', `a.action NOT IN (${HIDDEN.map((_, i) => `@h${i}`).join(',')})`];
    const params: Record<string, unknown> = { fam: u.familyId, limit: q.limit + 1 };
    HIDDEN.forEach((h, i) => { params[`h${i}`] = h; });
    if (childId) { where.push(CONCERNS_CHILD); params.cid = childId; }
    if (u.role === 'child') {
      where.push(`a.action IN (${CHILD_ACTIONS.map((_, i) => `@c${i}`).join(',')})`);
      CHILD_ACTIONS.forEach((c, i) => { params[`c${i}`] = c; });
    }
    if (q.category) {
      where.push(`(${PREFIXES[q.category].map((_, i) => `a.action LIKE @p${i}`).join(' OR ')})`);
      PREFIXES[q.category].forEach((p, i) => { params[`p${i}`] = `${p}%`; });
    }
    if (q.from) { where.push('a.at >= @from'); params.from = localMidnightUtc(q.from, tz); }
    if (q.to) { where.push('a.at < @to'); params.to = localMidnightUtc(addDays(q.to, 1), tz); }
    if (q.before) { where.push('a.id < @before'); params.before = q.before; }

    const rows = db.prepare(`SELECT a.id, a.action, a.entity_type, a.entity_id, a.data, a.at, a.actor_id,
        act.first_name AS actor_name, act.role AS actor_role
      FROM audit_log a LEFT JOIN user act ON act.id = a.actor_id
      WHERE ${where.join(' AND ')} ORDER BY a.id DESC LIMIT @limit`).all(params) as {
        id: number; action: string; entity_type: string | null; entity_id: number | null; data: string | null; at: string;
        actor_id: number | null; actor_name: string | null; actor_role: string | null;
      }[];
    const more = rows.length > q.limit;
    const names = childNames(u.familyId);

    const events = rows.slice(0, q.limit).map((r) => {
      const data = (r.data ? JSON.parse(r.data) : {}) as Record<string, unknown>;
      const et = r.entity_type, eid = r.entity_id;
      // Enfants concernés
      let kids: number[] = [];
      if (et === 'user' && eid !== null && names.has(eid)) kids = [eid];
      else if (et && eid !== null && et in childrenOf) kids = (childrenOf[et as keyof typeof childrenOf].all(eid) as { id: number }[]).map((x) => x.id);
      if (u.role === 'child') kids = kids.filter((k) => k === u.id);
      // Titre de ce dont il s'agit
      let title: unknown = null;
      if (et && eid !== null && et in titleOf) {
        const t = (titleOf[et as keyof typeof titleOf].get(eid) as { t: string } | undefined)?.t;
        title = t ? JSON.parse(t) : null;
      }
      if (typeof data.badgeId === 'number') {
        const t = (titleOf.badge.get(data.badgeId) as { t: string } | undefined)?.t;
        title = t ? JSON.parse(t) : null;
      }
      if (et === 'ledger_entry' && eid !== null) {
        const c = correctedTitle.get(eid) as { t: string | null; reason: string | null } | undefined;
        title = c?.t ? JSON.parse(c.t) : c?.reason ?? null;
      }
      let text: string | null = null;
      if (et === 'message' && eid !== null && u.role === 'parent') text = (messageText.get(eid) as { content: string } | undefined)?.content ?? null;
      const shown = u.role === 'parent' ? data : Object.fromEntries(Object.entries(data).filter(([k]) => CHILD_DATA_KEYS.includes(k)));
      return {
        id: r.id, at: r.at, action: r.action, category: categoryOf(r.action),
        actor: r.actor_id === null ? null : { id: r.actor_id, name: r.actor_name, role: r.actor_role },
        children: kids.map((k) => ({ id: k, name: names.get(k) ?? '?' })),
        title, text, data: shown,
      };
    });
    return { more, events };
  });
}
