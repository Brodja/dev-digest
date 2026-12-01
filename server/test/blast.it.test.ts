import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import { BlastRadiusResponse } from '@devdigest/shared';
import { startPg, dockerAvailable, type PgFixture } from './helpers/pg.js';
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/platform/config.js';
import { seed } from '../src/db/seed.js';
import * as t from '../src/db/schema.js';
import { MockEmbedder, MockGitClient, MockGitHubClient, MockLLMProvider, MockWebFetchClient } from '../src/adapters/mocks.js';

/**
 * Plan 005 §10 — GET /pulls/:id/blast on real Postgres with the seeded PR #482 and a
 * fake repo-intel: 200 matching the contract, 404, 422, zero LLM calls, and an
 * invalid mapped body is a 500 (response schema enforced), never a silent pass.
 */
const hasDocker = await dockerAvailable();
const d = hasDocker ? describe : describe.skip;

d('GET /pulls/:id/blast (Testcontainers pg)', () => {
  let pg: PgFixture;

  beforeAll(async () => {
    pg = await startPg();
    await seed(pg.handle.db);
  });
  afterAll(async () => {
    await pg?.stop();
  });

  function fakeIntel(callerLine: unknown = 12) {
    return {
      getBlastRadius: vi.fn(async (_repoId: string, _files: string[]) => ({
        changedSymbols: [{ file: 'src/config.ts', name: 'loadConfig', kind: 'function' }],
        callers: [
          { file: 'src/api/users.ts', symbol: 'listUsers', viaSymbol: 'loadConfig', line: callerLine, rank: 3 },
          { file: 'src/config.ts', symbol: 'self', viaSymbol: 'loadConfig', line: 40, rank: 9 }, // self-file
        ],
        factsByFile: { 'src/api/users.ts': { endpoints: ['GET /users'], crons: ['0 3 * * *'] } },
        degraded: false,
      })),
      getIndexState: vi.fn(async () => ({ status: 'full', lastIndexedSha: 'deadbeef' })),
    };
  }

  async function appWith(intel: ReturnType<typeof fakeIntel>) {
    const llm = {
      openrouter: new MockLLMProvider('openai'),
      openai: new MockLLMProvider('openai'),
      anthropic: new MockLLMProvider('anthropic'),
    };
    const app = await buildApp({
      config: loadConfig({ ...process.env, NODE_ENV: 'test' } as NodeJS.ProcessEnv),
      db: pg.handle.db,
      overrides: {
        embedder: new MockEmbedder(),
        git: new MockGitClient(),
        github: new MockGitHubClient(),
        web: new MockWebFetchClient(),
        llm,
        repoIntel: intel as never,
      },
    });
    return { app, llm };
  }

  async function seededPr() {
    const [pr] = await pg.handle.db.select().from(t.pullRequests).where(eq(t.pullRequests.number, 482));
    return pr!;
  }

  it('200: contract-valid body built from pr_files + facade, self-file caller dropped, no LLM call', async () => {
    const pr = await seededPr();
    const intel = fakeIntel();
    const { app, llm } = await appWith(intel);
    try {
      const res = await app.inject({ method: 'GET', url: `/pulls/${pr.id}/blast` });
      expect(res.statusCode).toBe(200);
      expect(res.headers['content-type']).toMatch(/application\/json/);
      const body = BlastRadiusResponse.parse(res.json());

      expect(body.downstream).toHaveLength(1);
      expect(body.downstream[0]!.callers).toEqual([{ name: 'listUsers', file: 'src/api/users.ts', line: 12 }]);
      expect(body.downstream[0]!.endpoints_affected).toEqual(['GET /users']);
      expect(body.downstream[0]!.crons_affected).toEqual(['0 3 * * *']);
      expect(body.counts).toEqual({ symbols: 1, callers: 1, endpoints: 1, crons: 1 });
      expect(body.blob_ref).toBe('deadbeef');
      expect(body.degraded).toBe(false);

      // one facade call with the seeded pr_files paths
      expect(intel.getBlastRadius).toHaveBeenCalledTimes(1);
      const files = intel.getBlastRadius.mock.calls[0]![1];
      expect([...files].sort()).toEqual([
        'src/api/public/webhooks.ts',
        'src/api/users.ts',
        'src/config.ts',
        'src/middleware/ratelimit.ts',
      ]);
      for (const p of Object.values(llm)) expect(p.calls).toEqual([]);
    } finally {
      await app.close();
    }
  });

  it('404 for an unknown PR uuid, 422 for a non-uuid id', async () => {
    const { app } = await appWith(fakeIntel());
    try {
      const missing = await app.inject({ method: 'GET', url: '/pulls/00000000-0000-4000-8000-000000000000/blast' });
      expect(missing.statusCode).toBe(404);
      const bad = await app.inject({ method: 'GET', url: '/pulls/not-a-uuid/blast' });
      expect(bad.statusCode).toBe(422);
    } finally {
      await app.close();
    }
  });

  it('a caller with a non-numeric line violates the response contract → 500, not a 200', async () => {
    const pr = await seededPr();
    const { app } = await appWith(fakeIntel('x'));
    try {
      const res = await app.inject({ method: 'GET', url: `/pulls/${pr.id}/blast` });
      expect(res.statusCode).toBe(500);
    } finally {
      await app.close();
    }
  });
});
