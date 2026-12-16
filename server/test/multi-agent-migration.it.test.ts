// Covers:
// - NFR-3 (H14): migrations 0000-0016 (a byte-checked trimmed copy of the folder) apply, an agent run with a review is
//   inserted, then runMigrations adds 0017: run and review read as before, the run belongs to no multi-agent run
// - NFR-3: 0017 is a new migration after 0016 (journal order, existing files untouched in the copy)
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import postgres from 'postgres';
import { drizzle } from 'drizzle-orm/postgres-js';
import { migrate } from 'drizzle-orm/postgres-js/migrator';
import { cpSync, mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { dockerAvailable } from './helpers/pg.js';
import { runMigrations } from '../src/db/migrate.js';

const hasDocker = await dockerAvailable();
const d = hasDocker ? describe : describe.skip;

const SRC = resolve(import.meta.dirname, '..', 'src/db/migrations');

d('migration 0017 on a database with data (Testcontainers pg)', () => {
  let container: StartedPostgreSqlContainer;
  let tmp: string;

  beforeAll(async () => {
    container = await new PostgreSqlContainer('pgvector/pgvector:pg16')
      .withDatabase('devdigest')
      .withUsername('devdigest')
      .withPassword('devdigest')
      .start();
    tmp = mkdtempSync(join(tmpdir(), 'dd-mig-'));
  }, 120_000);
  afterAll(async () => {
    await container?.stop();
    if (tmp) rmSync(tmp, { recursive: true, force: true });
  });

  it('0000-0016 apply, a run with a review is inserted, then 0017 applies: both read as before, the link is null', async () => {
    // ---- the trimmed copy: journal entries 0..16 and their sql files, byte for byte
    const journal = JSON.parse(readFileSync(join(SRC, 'meta/_journal.json'), 'utf8')) as {
      entries: { idx: number; tag: string }[];
    };
    const old = journal.entries.filter((e) => e.idx <= 16);
    expect(old).toHaveLength(17);
    expect(old[16]!.tag.startsWith('0016_')).toBe(true);
    // 0017 is the next migration, after 0016
    expect(journal.entries[17]?.tag.startsWith('0017_')).toBe(true);

    const copy = join(tmp, 'migrations');
    mkdirSync(join(copy, 'meta'), { recursive: true });
    for (const e of old) cpSync(join(SRC, `${e.tag}.sql`), join(copy, `${e.tag}.sql`));
    writeFileSync(join(copy, 'meta/_journal.json'), JSON.stringify({ ...journal, entries: old }, null, 2));
    for (const e of old) {
      expect(readFileSync(join(copy, `${e.tag}.sql`)).equals(readFileSync(join(SRC, `${e.tag}.sql`)))).toBe(true);
    }
    expect(readdirSync(copy).filter((f) => f.endsWith('.sql'))).toHaveLength(17);

    const url = container.getConnectionUri();
    const sql = postgres(url, { max: 1 });
    try {
      await sql`CREATE EXTENSION IF NOT EXISTS vector`;
      await migrate(drizzle(sql), { migrationsFolder: copy });

      const cols = await sql`SELECT column_name FROM information_schema.columns WHERE table_name = 'agent_runs'`;
      expect(cols.map((c) => c.column_name)).not.toContain('multi_agent_run_id');

      // ---- data at the 0016 state
      const [ws] = await sql`INSERT INTO workspaces (name) VALUES ('mig') RETURNING id`;
      const [repo] = await sql`INSERT INTO repos (workspace_id, owner, name, full_name) VALUES (${ws!.id}, 'acme', 'mig', 'acme/mig') RETURNING id`;
      const [pr] = await sql`
        INSERT INTO pull_requests (workspace_id, repo_id, number, title, author, branch, base, head_sha)
        VALUES (${ws!.id}, ${repo!.id}, 1, 'T', 'a', 'b', 'main', 'sha') RETURNING id`;
      const [run] = await sql`
        INSERT INTO agent_runs (workspace_id, pr_id, provider, model, status, duration_ms, cost_usd, score)
        VALUES (${ws!.id}, ${pr!.id}, 'openai', 'm', 'done', 1234, 0.5, 77) RETURNING id`;
      const [review] = await sql`
        INSERT INTO reviews (workspace_id, pr_id, run_id, kind, verdict, summary, score)
        VALUES (${ws!.id}, ${pr!.id}, ${run!.id}, 'review', 'comment', 'old summary', 77) RETURNING id`;
      await sql`
        INSERT INTO findings (review_id, file, start_line, end_line, severity, category, title, rationale, confidence)
        VALUES (${review!.id}, 'a.ts', 1, 2, 'WARNING', 'bug', 'old finding', 'r', 0.9)`;

      // ---- 0017 on top, through the app's own runner
      await runMigrations(url);

      const [after] = await sql`SELECT * FROM agent_runs WHERE id = ${run!.id}`;
      expect(after).toMatchObject({ status: 'done', duration_ms: 1234, cost_usd: 0.5, score: 77, provider: 'openai', model: 'm' });
      expect(after!.multi_agent_run_id).toBeNull();
      expect(after!.multi_agent_position).toBeNull();
      const [rev] = await sql`SELECT * FROM reviews WHERE id = ${review!.id}`;
      expect(rev).toMatchObject({ run_id: run!.id, summary: 'old summary', verdict: 'comment', score: 77 });
      const fs = await sql`SELECT title FROM findings WHERE review_id = ${review!.id}`;
      expect(fs.map((f) => f.title)).toEqual(['old finding']);
      const parents = await sql`SELECT count(*)::int AS n FROM multi_agent_runs`;
      expect(parents[0]!.n).toBe(0);
    } finally {
      await sql.end({ timeout: 5 });
    }
  }, 120_000);
});
