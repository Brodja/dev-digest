import type { FastifyRequest } from 'fastify';
import { LRUCache } from 'lru-cache';
import type { Container } from '../../platform/container.js';

export interface RequestContext {
  workspaceId: string;
  userId: string;
}

const MAX_CACHED_CONTEXTS = 500;

// One cache per container: the container owns its AuthProvider (and DB), so a cached id must
// never be served to another container (tests build several in one process).
const caches = new WeakMap<Container, LRUCache<string, RequestContext>>();

function cacheFor(container: Container): LRUCache<string, RequestContext> | undefined {
  const ttl = container.config.contextCacheTtlMs;
  // lru-cache reads `ttl: 0` as "never expire", so 0 must bypass the cache instead.
  if (ttl <= 0) return undefined;
  let cache = caches.get(container);
  if (!cache) {
    cache = new LRUCache<string, RequestContext>({ max: MAX_CACHED_CONTEXTS, ttl });
    caches.set(container, cache);
  }
  return cache;
}

function headerValue(req: FastifyRequest, name: string): string {
  const raw = req.headers[name];
  return (Array.isArray(raw) ? raw[0] : raw) ?? '';
}

/** Cache key: the workspace and user the request names (empty = the default tenant). */
function cacheKey(req: FastifyRequest): string {
  return `${headerValue(req, 'x-workspace-id')}:${headerValue(req, 'x-user-id')}`;
}

/**
 * Resolve the tenancy context for a request via the AuthProvider. In MVP
 * (LocalNoAuthProvider) this always returns the default workspace + system user.
 * Every module uses this so workspace scoping is never forgotten.
 *
 * The result is cached per workspace + user for `CONTEXT_CACHE_TTL_MS` (0 = off).
 */
export async function getContext(
  container: Container,
  req: FastifyRequest,
): Promise<RequestContext> {
  const cache = cacheFor(container);
  const key = cacheKey(req);
  const hit = cache?.get(key);
  if (hit) return hit;

  const [user, workspace] = await Promise.all([
    container.auth.currentUser(req),
    container.auth.currentWorkspace(req),
  ]);
  const ctx: RequestContext = { workspaceId: workspace.id, userId: user.id };
  cache?.set(key, ctx);
  return ctx;
}
