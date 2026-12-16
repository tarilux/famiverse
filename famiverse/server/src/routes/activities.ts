import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AppContext } from '../app.js';
import { assertCanAccessChild, requireChildPermission, requireUser, type SessionUser } from '../auth.js';
import { activityTitle, buildActivity, SHAPES, THEMES, type ActivityOptions } from '../lib/activities.js';
import { audit } from '../lib/audit.js';
import { AppError } from '../lib/errors.js';

const Level = z.union([z.literal(1), z.literal(2), z.literal(3)]);
const Options = z.discriminatedUnion('type', [
  z.object({ type: z.literal('calc'), ops: z.array(z.enum(['+', '-', 'x', '/'])).min(1).max(4), level: Level, count: z.number().int().min(4).max(30), solutions: z.boolean() }).strict(),
  z.object({ type: z.literal('writing'), mode: z.enum(['letters', 'lowercase', 'digits', 'custom']),
    group: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4)]), text: z.string().trim().max(30).optional() }).strict(),
  z.object({ type: z.literal('words'), mode: z.enum(['missing', 'shuffle']), theme: z.enum(THEMES), count: z.number().int().min(3).max(14), solutions: z.boolean() }).strict(),
  z.object({ type: z.literal('maze'), level: Level }).strict(),
  z.object({ type: z.literal('wordsearch'), level: Level, theme: z.enum(THEMES) }).strict(),
  z.object({ type: z.literal('sudoku'), size: z.union([z.literal(4), z.literal(6), z.literal(9)]), level: Level, solutions: z.boolean() }).strict(),
  z.object({ type: z.literal('dots'), shape: z.enum([...SHAPES, 'random']) }).strict(),
]);
const Body = z.object({
  options: Options,
  locale: z.enum(['fr', 'ar']).optional(),
  seed: z.number().int().min(0).max(2 ** 31 - 1),
  childId: z.number().int().positive().nullable().optional(),
}).strict();

/**
 * Bibliothèques enrichies (V1.1) : exercices et jeux fabriqués à la demande, aperçu puis impression sur le ticket.
 * Parents et enfants ; un enfant imprime selon son autorisation « demander une impression », une à la fois.
 */
export async function libraryRoutes(app: FastifyInstance, { db, print }: AppContext): Promise<void> {
  const prepare = (u: SessionUser, raw: unknown) => {
    const b = Body.parse(raw);
    // Un enfant fait toujours la fiche pour lui-même.
    const childId = u.role === 'child' ? u.id : b.childId ?? null;
    if (childId) assertCanAccessChild(db, u, childId);
    const child = childId ? (db.prepare('SELECT first_name, locale FROM user WHERE id = ?').get(childId) as { first_name: string; locale: 'fr' | 'ar' }) : null;
    const locale = b.locale ?? child?.locale ?? u.locale;
    const options = b.options as ActivityOptions;
    return { b, childId, locale, options, spec: buildActivity(options, locale, b.seed, child?.first_name) };
  };

  app.post('/api/activities/preview', async (req, reply) => {
    const u = requireUser(req);
    const { spec } = prepare(u, req.body);
    reply.header('Cache-Control', 'no-store').type('image/png');
    return print.render(u.familyId, spec);
  });

  app.post('/api/activities/print', async (req, reply) => {
    const u = requireUser(req);
    requireChildPermission(db, u, 'print.request');
    if (u.role === 'child' && db.prepare("SELECT 1 FROM print_job WHERE requested_by = ? AND status IN ('queued','printing')").get(u.id)) {
      throw new AppError(409, 'print.already_queued');
    }
    const { b, childId, locale, options, spec } = prepare(u, req.body);
    const id = print.enqueue({ familyId: u.familyId, kind: 'document', childId, spec, origin: 'manual', requestedBy: u.id,
      payload: { activity: options.type, title: activityTitle(options), locale, seed: b.seed } });
    audit(db, { familyId: u.familyId, actorId: u.id, action: 'print.activity', entityType: 'print_job', entityId: id, data: { activity: options.type } });
    void print.kick();
    reply.code(201);
    return { jobId: id };
  });
}
