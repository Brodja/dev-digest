import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { getContext } from '../_shared/context.js';
import { IdParams } from '../_shared/schemas.js';
import { RECOMPUTE_RATE_LIMIT } from './constants.js';

/**
 * PR intent (plan 002).
 *   GET  /pulls/:id/intent             → stored intent, or computes it (INTENT_AUTO_COMPUTE)
 *   POST /pulls/:id/intent/recompute   → forces a compute (one model call), 5/min
 * Both use `app.container.intent`: the in-flight map is shared with the review run.
 */
export default async function intentRoutes(appBase: FastifyInstance) {
  const app = appBase.withTypeProvider<ZodTypeProvider>();

  app.get('/pulls/:id/intent', { schema: { params: IdParams } }, async (req) => {
    const { workspaceId } = await getContext(app.container, req);
    return app.container.intent.get(workspaceId, req.params.id, { correlationId: req.id, log: req.log });
  });

  // Each call is a model call: tight per-route limit (as POST /pulls/:id/review).
  app.post(
    '/pulls/:id/intent/recompute',
    { schema: { params: IdParams }, config: { rateLimit: { ...RECOMPUTE_RATE_LIMIT } } },
    async (req) => {
      const { workspaceId } = await getContext(app.container, req);
      return app.container.intent.recompute(workspaceId, req.params.id, { correlationId: req.id, log: req.log });
    },
  );
}
