import { sql } from 'drizzle-orm';
import {
  pgTable,
  uuid,
  text,
  integer,
  boolean,
  jsonb,
  timestamp,
  doublePrecision,
  index,
  unique,
} from 'drizzle-orm/pg-core';
import { now } from './_shared';
import { agents } from './agents';
import { findings } from './reviews';
import { workspaces } from './core';
import { pullRequests } from './pulls';

// ============================================================ Eval / Conformance / Compose

export const evalCases = pgTable(
  'eval_cases',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    workspaceId: uuid('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    ownerKind: text('owner_kind', { enum: ['skill', 'agent'] }).notNull(),
    ownerId: uuid('owner_id').notNull(),
    name: text('name').notNull(),
    inputDiff: text('input_diff'),
    inputFiles: jsonb('input_files'),
    inputMeta: jsonb('input_meta'),
    expectedOutput: jsonb('expected_output'),
    notes: text('notes'),
    kind: text('kind', { enum: ['must_find', 'must_not_flag'] }).notNull().default('must_find'),
    sourceFindingId: uuid('source_finding_id').references(() => findings.id, { onDelete: 'set null' }),
    createdAt: now(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => ({
    ownerNameUnique: unique('eval_cases_owner_id_name_unique').on(t.ownerId, t.name),
    ownerFindingUnique: unique('eval_cases_owner_id_source_finding_id_unique').on(
      t.ownerId,
      t.sourceFindingId,
    ),
  }),
);

/** One row per agent: the dataset version, also the lock row for case writes and runs. */
export const evalDatasets = pgTable('eval_datasets', {
  agentId: uuid('agent_id')
    .primaryKey()
    .references(() => agents.id, { onDelete: 'cascade' }),
  version: integer('version').notNull().default(0),
});

/** One row per eval run (template columns kept; `case_id` is unused). */
export const evalRuns = pgTable(
  'eval_runs',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    caseId: uuid('case_id').references(() => evalCases.id, { onDelete: 'cascade' }),
    ranAt: timestamp('ran_at', { withTimezone: true }).defaultNow().notNull(),
    actualOutput: jsonb('actual_output'),
    pass: boolean('pass'),
    recall: doublePrecision('recall'),
    precision: doublePrecision('precision'),
    citationAccuracy: doublePrecision('citation_accuracy'),
    durationMs: integer('duration_ms'),
    costUsd: doublePrecision('cost_usd'),
    workspaceId: uuid('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    agentId: uuid('agent_id')
      .notNull()
      .references(() => agents.id, { onDelete: 'cascade' }),
    status: text('status', { enum: ['queued', 'running', 'done', 'partial', 'failed'] })
      .notNull()
      .default('queued'),
    finishedAt: timestamp('finished_at', { withTimezone: true }),
    agentName: text('agent_name').notNull(),
    agentVersion: integer('agent_version').notNull(),
    provider: text('provider', { enum: ['openai', 'anthropic', 'openrouter'] }).notNull(),
    model: text('model').notNull(),
    systemPrompt: text('system_prompt').notNull(),
    strategy: text('strategy', { enum: ['single-pass', 'map-reduce', 'auto'] }).notNull(),
    skills: jsonb('skills').$type<Array<{ name: string; version: number }>>().notNull().default(sql`'[]'::jsonb`),
    datasetVersion: integer('dataset_version').notNull(),
    casesTotal: integer('cases_total').notNull(),
    casesDone: integer('cases_done').notNull().default(0),
    casesPassed: integer('cases_passed').notNull().default(0),
    casesFailed: integer('cases_failed').notNull().default(0),
    casesErrored: integer('cases_errored').notNull().default(0),
    groundingPassRate: doublePrecision('grounding_pass_rate'),
    mustFindTotal: integer('must_find_total').notNull().default(0),
    mustFindMatched: integer('must_find_matched').notNull().default(0),
    truePositives: integer('true_positives').notNull().default(0),
    falsePositives: integer('false_positives').notNull().default(0),
    candidateFindings: integer('candidate_findings').notNull().default(0),
    invalidCitations: integer('invalid_citations').notNull().default(0),
    tokensIn: integer('tokens_in').notNull().default(0),
    tokensOut: integer('tokens_out').notNull().default(0),
    error: text('error'),
  },
  (t) => ({
    agentRanAtIdx: index('eval_runs_agent_id_ran_at_idx').on(t.agentId, t.ranAt),
  }),
);

/** One row per case of a run (snapshot). `case_id` has no FK: deleting a case keeps the result. */
export const evalRunResults = pgTable(
  'eval_run_results',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    runId: uuid('run_id')
      .notNull()
      .references(() => evalRuns.id, { onDelete: 'cascade' }),
    position: integer('position').notNull(),
    caseId: uuid('case_id').notNull(),
    caseName: text('case_name').notNull(),
    kind: text('kind', { enum: ['must_find', 'must_not_flag'] }).notNull(),
    inputDiff: text('input_diff').notNull(),
    inputMeta: jsonb('input_meta').notNull(),
    expectedOutput: jsonb('expected_output').notNull(),
    status: text('status', { enum: ['pending', 'pass', 'fail', 'error'] })
      .notNull()
      .default('pending'),
    expectedCount: integer('expected_count').notNull().default(0),
    gotCount: integer('got_count').notNull().default(0),
    findings: jsonb('findings').notNull().default(sql`'[]'::jsonb`),
    candidateFindings: integer('candidate_findings').notNull().default(0),
    invalidCitations: integer('invalid_citations').notNull().default(0),
    tokensIn: integer('tokens_in').notNull().default(0),
    tokensOut: integer('tokens_out').notNull().default(0),
    costUsd: doublePrecision('cost_usd'),
    durationMs: integer('duration_ms'),
    error: text('error'),
  },
  (t) => ({
    runPositionUnique: unique('eval_run_results_run_id_position_unique').on(t.runId, t.position),
  }),
);

export const conformanceChecks = pgTable('conformance_checks', {
  id: uuid('id').primaryKey().defaultRandom(),
  prId: uuid('pr_id')
    .notNull()
    .references(() => pullRequests.id, { onDelete: 'cascade' }),
  specId: text('spec_id').notNull(),
  completenessPct: doublePrecision('completeness_pct'),
  items: jsonb('items'),
});

export const composedReviews = pgTable('composed_reviews', {
  id: uuid('id').primaryKey().defaultRandom(),
  prId: uuid('pr_id')
    .notNull()
    .references(() => pullRequests.id, { onDelete: 'cascade' }),
  body: text('body').notNull(),
  verdict: text('verdict'),
  postedAt: timestamp('posted_at', { withTimezone: true }),
  githubReviewId: text('github_review_id'),
});
