import {
  pgTable,
  uuid,
  text,
  integer,
  boolean,
  timestamp,
  doublePrecision,
  bigint,
  index,
  uniqueIndex,
} from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { agents } from './agents';
import { repos } from './repos';
import { agentRuns } from './runs';

export const ciInstallations = pgTable(
  'ci_installations',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    agentId: uuid('agent_id')
      .notNull()
      .references(() => agents.id, { onDelete: 'cascade' }),
    repoId: uuid('repo_id')
      .notNull()
      .references(() => repos.id, { onDelete: 'cascade' }),
    // `owner/name` — the code writes it next to `repoId`.
    repo: text('repo').notNull(),
    // The code always writes `gha`.
    targetType: text('target_type', { enum: ['gha', 'circle', 'jenkins', 'cli'] }).notNull(),
    slug: text('slug').notNull(),
    agentVersion: integer('agent_version').notNull(),
    reopened: boolean('reopened').notNull(),
    postAs: text('post_as', { enum: ['github_review', 'pr_comment', 'none'] }).notNull(),
    configHash: text('config_hash').notNull(),
    // Only a hand-edited workflow text is stored.
    workflow: text('workflow'),
    prUrl: text('pr_url'),
    installedAt: timestamp('installed_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
    // True once GitHub listed the workflow file for this repository.
    workflowSeen: boolean('workflow_seen').notNull().default(false),
  },
  (t) => ({
    agentRepoUq: uniqueIndex('ci_installations_agent_repo_uq').on(t.agentId, t.repoId),
    repoSlugUq: uniqueIndex('ci_installations_repo_slug_uq').on(t.repoId, t.slug),
  }),
);

// One row per GitHub workflow run of a repository: what the last refresh stored.
export const ciWorkflowRuns = pgTable(
  'ci_workflow_runs',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    repoId: uuid('repo_id')
      .notNull()
      .references(() => repos.id, { onDelete: 'cascade' }),
    githubRunId: bigint('github_run_id', { mode: 'number' }).notNull(),
    runAttempt: integer('run_attempt').notNull(),
    finished: boolean('finished').notNull(),
  },
  (t) => ({
    repoRunUq: uniqueIndex('ci_workflow_runs_repo_run_uq').on(t.repoId, t.githubRunId),
  }),
);

export const ciRuns = pgTable(
  'ci_runs',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    ciInstallationId: uuid('ci_installation_id').references(() => ciInstallations.id, {
      onDelete: 'set null',
    }),
    repoId: uuid('repo_id')
      .notNull()
      .references(() => repos.id, { onDelete: 'cascade' }),
    agentId: uuid('agent_id').references(() => agents.id, { onDelete: 'set null' }),
    prNumber: integer('pr_number'),
    ranAt: timestamp('ran_at', { withTimezone: true }),
    status: text('status'),
    findingsCount: integer('findings_count'),
    costUsd: doublePrecision('cost_usd'),
    githubUrl: text('github_url'),
    source: text('source'),
    workflowRunId: uuid('workflow_run_id').references(() => ciWorkflowRuns.id, {
      onDelete: 'cascade',
    }),
    agentRunId: uuid('agent_run_id').references(() => agentRuns.id, { onDelete: 'set null' }),
    slug: text('slug'),
    agent: text('agent'),
    reason: text('reason'),
    verdict: text('verdict'),
    commitSha: text('commit_sha'),
    model: text('model'),
    runnerVersion: text('runner_version'),
    durationMs: integer('duration_ms'),
    agentVersion: integer('agent_version'),
  },
  (t) => ({
    repoRanIdx: index('ci_runs_repo_ran_at_idx').on(t.repoId, t.ranAt),
    runSlugUq: uniqueIndex('ci_runs_workflow_run_slug_uq').on(t.workflowRunId, t.slug),
    runNoSlugUq: uniqueIndex('ci_runs_workflow_run_no_slug_uq')
      .on(t.workflowRunId)
      .where(sql`${t.slug} IS NULL`),
    agentRunUq: uniqueIndex('ci_runs_agent_run_uq').on(t.agentRunId),
    agentRanIdx: index('ci_runs_agent_ran_at_idx').on(t.agentId, t.ranAt),
  }),
);
