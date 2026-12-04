import { pgTable, uuid, text, integer, boolean, jsonb, primaryKey, unique, uniqueIndex } from 'drizzle-orm/pg-core';
import { now } from './_shared';
import { workspaces } from './core';

export const skills = pgTable(
  'skills',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    workspaceId: uuid('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    description: text('description').notNull(),
    type: text('type', { enum: ['rubric', 'convention', 'security', 'custom'] }).notNull(),
    // text + TS enum, no CHECK in Postgres: adding a value needs no migration,
    // but keep this list in sync with SkillSource (vendor/shared/contracts/knowledge.ts).
    source: text('source', {
      enum: ['manual', 'imported_url', 'imported_file', 'extracted', 'community'],
    }).notNull(),
    body: text('body').notNull(),
    enabled: boolean('enabled').notNull().default(true),
    version: integer('version').notNull().default(1),
    evidenceFiles: jsonb('evidence_files').$type<string[]>(),
    createdAt: now(),
  },
  // Skill names are slugs, unique per workspace (shown in the trace, used in
  // the prompt's <untrusted source="skill:<name>"> attribute).
  (t) => ({ workspaceName: uniqueIndex('skills_workspace_name_uq').on(t.workspaceId, t.name) }),
);

export const skillVersions = pgTable(
  'skill_versions',
  {
    skillId: uuid('skill_id')
      .notNull()
      .references(() => skills.id, { onDelete: 'cascade' }),
    version: integer('version').notNull(),
    body: text('body').notNull(),
    createdAt: now(),
  },
  (t) => ({ pk: primaryKey({ columns: [t.skillId, t.version] }) }),
);

// Project Context: the documents a skill attaches, in prompt order. `path` is a repo-relative
// path, not a FK — the list outlives any repo (specs/2026-12-03-project-context.md AC-35).
export const skillContextDocs = pgTable(
  'skill_context_docs',
  {
    skillId: uuid('skill_id')
      .notNull()
      .references(() => skills.id, { onDelete: 'cascade' }),
    position: integer('position').notNull(),
    path: text('path').notNull(),
  },
  (t) => ({
    pk: primaryKey({ columns: [t.skillId, t.position] }),
    uniquePath: unique('skill_context_docs_skill_id_path_unique').on(t.skillId, t.path),
  }),
);
