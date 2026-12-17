import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import {
  CiExport,
  CiExportInput,
  CiInstallation,
  CiPreview,
  CiPreviewInput,
  CiRunList,
  CiRunsQuery,
} from '@devdigest/shared';
import { getContext } from '../_shared/context.js';
import { IdParams } from '../_shared/schemas.js';
import { CiService } from './service.js';

const CiInstallationList = z.object({ installations: z.array(CiInstallation) });

/**
 * Export to CI (plan 020):
 *   POST /agents/:id/export-ci/preview  -> the files of the export, no GitHub call
 *   POST /agents/:id/export-ci          -> one commit on devdigest/ci + a PR, saves the installation
 *   POST /agents/:id/export-ci/zip      -> the same files as a zip, no GitHub call, nothing stored
 *   GET  /agents/:id/ci-installations   -> the agent's installations with `outdated` and `last_run`
 *   POST /ci-runs/refresh               -> read GitHub, store the runs, answer the list + `errors`
 *   GET  /ci-runs                       -> the stored runs (`?agent_id=`), no GitHub call
 * No route here resolves an LLM provider.
 */
export default async function ciRoutes(appBase: FastifyInstance) {
  const app = appBase.withTypeProvider<ZodTypeProvider>();
  const service = new CiService(app.container);

  app.post(
    '/agents/:id/export-ci/preview',
    { schema: { params: IdParams, body: CiPreviewInput, response: { 200: CiPreview } } },
    async (req) => {
      const { workspaceId } = await getContext(app.container, req);
      return service.preview(workspaceId, req.params.id, req.body);
    },
  );

  app.post(
    '/agents/:id/export-ci',
    { schema: { params: IdParams, body: CiExportInput, response: { 200: CiExport } } },
    async (req) => {
      const { workspaceId } = await getContext(app.container, req);
      return service.exportToRepo(workspaceId, req.params.id, req.body);
    },
  );

  app.post(
    '/agents/:id/export-ci/zip',
    { schema: { params: IdParams, body: CiExportInput } },
    async (req, reply) => {
      const { workspaceId } = await getContext(app.container, req);
      const { filename, bytes } = await service.zip(workspaceId, req.params.id, req.body);
      reply
        .header('content-type', 'application/zip')
        .header('content-disposition', `attachment; filename="${filename}"`);
      return Buffer.from(bytes);
    },
  );

  app.get(
    '/agents/:id/ci-installations',
    { schema: { params: IdParams, response: { 200: CiInstallationList } } },
    async (req) => {
      const { workspaceId } = await getContext(app.container, req);
      return service.list(workspaceId, req.params.id);
    },
  );

  app.post('/ci-runs/refresh', { schema: { response: { 200: CiRunList } } }, async (req) => {
    const { workspaceId } = await getContext(app.container, req);
    return service.refresh(workspaceId);
  });

  app.get(
    '/ci-runs',
    { schema: { querystring: CiRunsQuery, response: { 200: CiRunList } } },
    async (req) => {
      const { workspaceId } = await getContext(app.container, req);
      return service.runs(workspaceId, req.query.agent_id);
    },
  );
}
