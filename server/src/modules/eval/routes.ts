import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import {
  EvalCaseDraft,
  EvalCaseInput,
  EvalCaseList,
  EvalCaseRecord,
  EvalCaseUpdate,
  EvalDashboard,
  EvalOkResult,
  EvalRunDetail,
  EvalRunList,
  EvalRunRecord,
} from '@devdigest/shared';
import { getContext } from '../_shared/context.js';
import { IdParams } from '../_shared/schemas.js';

/**
 * Eval cases (plan 014):
 *   GET    /findings/:id/eval-case-draft  -> draft case from a decided finding
 *   GET    /agents/:id/eval-cases         -> the agent's cases + dataset version
 *   POST   /agents/:id/eval-cases         -> create a case from a finding
 *   PUT    /eval-cases/:id                -> rename / change ranges
 *   DELETE /eval-cases/:id                -> delete
 * Eval runs (plan 015):
 *   POST   /agents/:id/eval-runs          -> 202, start a run
 *   GET    /agents/:id/eval-runs          -> the agent's 50 newest runs
 *   GET    /eval-runs/:id                 -> one run with its results
 *   GET    /eval/dashboard                -> agents + recent runs
 * Only POST /agents/:id/eval-runs resolves an LLM provider (to check the key); the case routes do not.
 */
export default async function evalRoutes(appBase: FastifyInstance) {
  const app = appBase.withTypeProvider<ZodTypeProvider>();
  const service = app.container.evals;

  app.get(
    '/findings/:id/eval-case-draft',
    { schema: { params: IdParams, response: { 200: EvalCaseDraft } } },
    async (req) => {
      const { workspaceId } = await getContext(app.container, req);
      return service.draft(workspaceId, req.params.id);
    },
  );

  app.get(
    '/agents/:id/eval-cases',
    { schema: { params: IdParams, response: { 200: EvalCaseList } } },
    async (req) => {
      const { workspaceId } = await getContext(app.container, req);
      return service.list(workspaceId, req.params.id);
    },
  );

  app.post(
    '/agents/:id/eval-cases',
    { schema: { params: IdParams, body: EvalCaseInput, response: { 201: EvalCaseRecord } } },
    async (req, reply) => {
      const { workspaceId } = await getContext(app.container, req);
      const created = await service.create(workspaceId, req.params.id, req.body);
      reply.status(201);
      return created;
    },
  );

  app.put(
    '/eval-cases/:id',
    { schema: { params: IdParams, body: EvalCaseUpdate, response: { 200: EvalCaseRecord } } },
    async (req) => {
      const { workspaceId } = await getContext(app.container, req);
      return service.update(workspaceId, req.params.id, req.body);
    },
  );

  app.delete(
    '/eval-cases/:id',
    { schema: { params: IdParams, response: { 200: EvalOkResult } } },
    async (req) => {
      const { workspaceId } = await getContext(app.container, req);
      return service.remove(workspaceId, req.params.id);
    },
  );

  app.post(
    '/agents/:id/eval-runs',
    { schema: { params: IdParams, response: { 202: EvalRunRecord } } },
    async (req, reply) => {
      const { workspaceId } = await getContext(app.container, req);
      const run = await service.startRun(workspaceId, req.params.id, req.log);
      reply.status(202);
      return run;
    },
  );

  app.get(
    '/agents/:id/eval-runs',
    { schema: { params: IdParams, response: { 200: EvalRunList } } },
    async (req) => {
      const { workspaceId } = await getContext(app.container, req);
      return service.listRuns(workspaceId, req.params.id);
    },
  );

  app.get(
    '/eval-runs/:id',
    { schema: { params: IdParams, response: { 200: EvalRunDetail } } },
    async (req) => {
      const { workspaceId } = await getContext(app.container, req);
      return service.getRun(workspaceId, req.params.id);
    },
  );

  app.get('/eval/dashboard', { schema: { response: { 200: EvalDashboard } } }, async (req) => {
    const { workspaceId } = await getContext(app.container, req);
    return service.dashboard(workspaceId);
  });
}
