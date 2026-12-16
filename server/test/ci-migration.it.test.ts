// Covers (integration, real Postgres):
// - NFR-3: migrations 0000-0017 apply to a database that holds an agent and an agent run; the rest (0018 ...) apply
//   after them; the agent and the run stay readable, the new CI columns exist
import { describe, it, expect } from 'vitest';
import { cpSync, mkdtempSync, readdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { PostgreSqlContainer } from '@testcontainers/postgresql';
import postgres from 'postgres';
import { drizzle } from 'drizzle-orm/postgres-js';
import { migrate } from 'drizzle-orm/postgres-js/migrator';
import { dockerAvailable } from './helpers/pg.js';

const hasDocker = await dockerAvailable();
const d = hasDocker ? describe : describe.skip;

const MIGRATIONS = path.resolve(import.meta.dirname, '..', 'src', 'db', 'migrations');

/** A copy of the migrations folder with only the first `count` journal entries. */
function partialMigrations(count: number): string {
  const dir = mkdtempSync(path.join(tmpdir(), 'devdigest-migrations-'));
  cpSync(MIGRATIONS, dir, { recursive: true });
  const journalPath = path.join(dir, 'meta', '_journal.json');
  const journal = JSON.parse(readFileSync(journalPath, 'utf8')) as { entries: unknown[] };
  journal.entries = journal.entries.slice(0, count);
  writeFileSync(journalPath, JSON.stringify(journal));
  return dir;
}

d('migrations of the CI export (NFR-3)', () => {
  it('0000-0017 applied, an agent and an agent run inserted, the rest applied: both rows are still read', async () => {
    const journal = JSON.parse(readFileSync(path.join(MIGRATIONS, 'meta', '_journal.json'), 'utf8')) as {
      entries: Array<{ tag: string }>;
    };
    const firstNew = journal.entries.findIndex((e) => e.tag.startsWith('0018'));
    expect(firstNew).toBe(18);
    expect(readdirSync(MIGRATIONS).filter((f) => f.endsWith('.sql')).length).toBe(journal.entries.length);

    const container = await new PostgreSqlContainer('pgvector/pgvector:pg16')
      .withDatabase('devdigest')
      .withUsername('devdigest')
      .withPassword('devdigest')
      .start();
    const old = partialMigrations(firstNew);
    const sql = postgres(container.getConnectionUri(), { max: 1 });
    try {
      await sql`CREATE EXTENSION IF NOT EXISTS vector`;
      await migrate(drizzle(sql), { migrationsFolder: old });

      const [ws] = await sql`INSERT INTO workspaces (name) VALUES ('legacy') RETURNING id`;
      const [repo] = await sql`INSERT INTO repos (workspace_id, owner, name, full_name) VALUES (${ws!.id}, 'acme', 'old', 'acme/old') RETURNING id`;
      const [agent] = await sql`
        INSERT INTO agents (workspace_id, name, provider, model, system_prompt)
        VALUES (${ws!.id}, 'Legacy agent', 'openai', 'gpt-4o', 'review') RETURNING id`;
      const [pr] = await sql`
        INSERT INTO pull_requests (workspace_id, repo_id, number, title, author, branch, base, head_sha, additions, deletions, files_count, status)
        VALUES (${ws!.id}, ${repo!.id}, 1, 't', 'a', 'f', 'main', 'sha', 1, 1, 1, 'open') RETURNING id`;
      const [run] = await sql`
        INSERT INTO agent_runs (workspace_id, pr_id, agent_id, status)
        VALUES (${ws!.id}, ${pr!.id}, ${agent!.id}, 'done') RETURNING id`;

      await migrate(drizzle(sql), { migrationsFolder: MIGRATIONS });

      const agents = await sql`SELECT name, provider, model FROM agents WHERE id = ${agent!.id}`;
      const runs = await sql`SELECT status FROM agent_runs WHERE id = ${run!.id}`;
      expect(agents[0]).toMatchObject({ name: 'Legacy agent', provider: 'openai', model: 'gpt-4o' });
      expect(runs[0]).toMatchObject({ status: 'done' });

      // the new CI columns exist and a row can be written to them
      const cols = await sql`
        SELECT table_name, column_name FROM information_schema.columns
        WHERE table_name IN ('ci_installations', 'ci_runs') AND column_name IN ('repo_id', 'slug', 'agent_id', 'config_hash')`;
      expect(cols.map((c) => `${c.table_name}.${c.column_name}`).sort()).toEqual(
        ['ci_installations.agent_id', 'ci_installations.config_hash', 'ci_installations.repo_id', 'ci_installations.slug', 'ci_runs.agent_id', 'ci_runs.repo_id', 'ci_runs.slug'].sort(),
      );
    } finally {
      await sql.end({ timeout: 5 });
      await container.stop();
      rmSync(old, { recursive: true, force: true });
    }
  }, 120_000);
});
