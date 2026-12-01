import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { eq } from 'drizzle-orm';
import { SmartDiff } from '@devdigest/shared';
import { startPg, dockerAvailable, type PgFixture } from './helpers/pg.js';
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/platform/config.js';
import { seed } from '../src/db/seed.js';
import * as t from '../src/db/schema.js';
import { MockEmbedder, MockGitClient, MockGitHubClient, MockLLMProvider, MockWebFetchClient } from '../src/adapters/mocks.js';

/**
 * Plan 003 §10 — GET /pulls/:id/smart-diff on real Postgres with the seeded PR #482:
 * response matches the SmartDiff contract, 5 ordered groups, 404 for an unknown PR,
 * and the endpoint never calls a model.
 */
const hasDocker = await dockerAvailable();
const d = hasDocker ? describe : describe.skip;

d('GET /pulls/:id/smart-diff (Testcontainers pg)', () => {
  let pg: PgFixture;

  beforeAll(async () => {
    pg = await startPg();
    await seed(pg.handle.db);
  });
  afterAll(async () => {
    await pg?.stop();
  });

  async function appWithSpies() {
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
      },
    });
    return { app, llm };
  }

  it('returns a valid SmartDiff with 5 ordered groups and makes zero LLM calls', async () => {
    const [pr] = await pg.handle.db.select().from(t.pullRequests).where(eq(t.pullRequests.number, 482));
    const { app, llm } = await appWithSpies();
    try {
      const res = await app.inject({ method: 'GET', url: `/pulls/${pr!.id}/smart-diff` });
      expect(res.statusCode).toBe(200);
      expect(res.headers['content-type']).toMatch(/application\/json/);
      const body = SmartDiff.parse(res.json());

      expect(body.groups.map((g) => g.role)).toEqual(['core', 'tests', 'wiring', 'docs', 'boilerplate']);
      // seed pr_files: 4 paths, all core; the other groups are empty arrays
      expect(body.groups[0]!.files.map((f) => f.path)).toEqual([
        'src/api/public/webhooks.ts',
        'src/api/users.ts',
        'src/config.ts',
        'src/middleware/ratelimit.ts',
      ]);
      for (const g of body.groups.slice(1)) expect(g.files).toEqual([]);
      // the seeded review's CRITICAL finding on src/config.ts:12 is a counted line
      expect(body.groups[0]!.files.find((f) => f.path === 'src/config.ts')!.finding_lines).toContain(12);
      expect(body.split_suggestion.total_lines).toBe(84 + 31 + 6 + 4 + 7 + 2);

      for (const p of Object.values(llm)) expect(p.calls).toEqual([]);
    } finally {
      await app.close();
    }
  });

  it('returns 404 for an unknown PR', async () => {
    const { app } = await appWithSpies();
    try {
      const res = await app.inject({ method: 'GET', url: '/pulls/00000000-0000-4000-8000-000000000000/smart-diff' });
      expect(res.statusCode).toBe(404);
    } finally {
      await app.close();
    }
  });
});
