import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { AgentEstimates, MultiAgentRun, MultiAgentRunList } from '@devdigest/shared';
import { getContext } from '../_shared/context.js';
import { IdParams } from '../_shared/schemas.js';
import { MultiAgentService } from './service.js';

/**
 * multi-agent module (reads only; the launch is `POST /pulls/:id/review` with `agentIds`).
 *   GET /multi-agent-runs/:id          → one run: columns, totals, finding groups
 *   GET /repos/:id/multi-agent-runs    → the repository's newest runs
 *   GET /multi-agent/estimates         → mean duration and cost per agent
 */
export default async function multiAgentRoutes(appBase: FastifyInstance) {
  const app = appBase.withTypeProvider<ZodTypeProvider>();
  const { container } = app;
  const service = new MultiAgentService(container);

  app.get(
    '/multi-agent-runs/:id',
    { schema: { params: IdParams, response: { 200: MultiAgentRun } } },
    async (req) => {
      const { workspaceId } = await getContext(container, req);
      return service.get(workspaceId, req.params.id);
    },
  );

  app.get(
    '/repos/:id/multi-agent-runs',
    { schema: { params: IdParams, response: { 200: MultiAgentRunList } } },
    async (req) => {
      const { workspaceId } = await getContext(container, req);
      return service.list(workspaceId, req.params.id);
    },
  );

  app.get(
    '/multi-agent/estimates',
    { schema: { response: { 200: AgentEstimates } } },
    async (req) => {
      const { workspaceId } = await getContext(container, req);
      return service.estimates(workspaceId);
    },
  );
}
