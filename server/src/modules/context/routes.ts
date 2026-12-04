import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { ContextDocumentQuery } from '@devdigest/shared';
import { getContext } from '../_shared/context.js';
import { IdParams } from '../_shared/schemas.js';
import { ContextService } from './service.js';

/**
 * Project Context (specs/2026-12-03-project-context.md).
 *   GET /repos/:id/context                  → ContextListing (C-1)
 *   GET /repos/:id/context/document?path=   → ContextDocumentContent (C-4)
 */
export default async function contextRoutes(appBase: FastifyInstance) {
  const app = appBase.withTypeProvider<ZodTypeProvider>();
  const service = new ContextService(app.container);

  app.get('/repos/:id/context', { schema: { params: IdParams } }, async (req) => {
    const { workspaceId } = await getContext(app.container, req);
    return service.listing(workspaceId, req.params.id);
  });

  app.get(
    '/repos/:id/context/document',
    { schema: { params: IdParams, querystring: ContextDocumentQuery } },
    async (req) => {
      const { workspaceId } = await getContext(app.container, req);
      return service.document(workspaceId, req.params.id, req.query.path);
    },
  );
}
