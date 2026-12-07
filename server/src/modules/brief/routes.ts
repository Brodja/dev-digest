import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { PrBriefRecord } from '@devdigest/shared';
import { getContext } from '../_shared/context.js';
import { IdParams } from '../_shared/schemas.js';
import { GENERATE_RATE_LIMIT } from './constants.js';

/**
 * PR brief (plan 010).
 *   GET  /pulls/:id/brief   → the stored brief with `stale`; no model call
 *   POST /pulls/:id/brief   → generates and stores one (one model call), 5/min; no body
 * Both use `app.container.brief`: its in-flight map makes parallel POSTs share one call.
 */
export default async function briefRoutes(appBase: FastifyInstance) {
  const app = appBase.withTypeProvider<ZodTypeProvider>();

  app.get(
    '/pulls/:id/brief',
    { schema: { params: IdParams, response: { 200: PrBriefRecord } } },
    async (req) => {
      const { workspaceId } = await getContext(app.container, req);
      return app.container.brief.get(workspaceId, req.params.id);
    },
  );

  // Each call is a model call: tight per-route limit (as POST /pulls/:id/intent/recompute).
  app.post(
    '/pulls/:id/brief',
    {
      schema: { params: IdParams, response: { 200: PrBriefRecord } },
      config: { rateLimit: { ...GENERATE_RATE_LIMIT } },
    },
    async (req) => {
      const { workspaceId } = await getContext(app.container, req);
      return app.container.brief.generate(workspaceId, req.params.id, req.log);
    },
  );
}
