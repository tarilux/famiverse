import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AppContext } from '../app.js';
import { requireParent } from '../auth.js';
import { todayIn } from '../lib/age.js';
import { familyTimezone } from '../lib/profiles.js';
import { mondayOf, weekSummary } from '../lib/weekly.js';

/** Bilan de la semaine (parents) : ?from=AAAA-MM-JJ (n'importe quel jour de la semaine voulue), par défaut la semaine en cours. */
export async function bilanRoutes(app: FastifyInstance, { db }: AppContext): Promise<void> {
  app.get('/api/bilan', async (req) => {
    const u = requireParent(req);
    const q = z.object({ from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() }).parse(req.query);
    const today = todayIn(familyTimezone(db, u.familyId));
    const monday = mondayOf(q.from ?? today);
    return { today, ...weekSummary(db, u.familyId, monday, today) };
  });
}
