import { z } from 'zod';

/** Project Context (specs/2026-12-03-project-context.md, C-1…C-4). */

export const ContextDocType = z.enum(['specs', 'docs', 'insights', 'other']);
export type ContextDocType = z.infer<typeof ContextDocType>;

/** C-3 — an agent that uses a document (empty in P1). */
export const ContextUsedBy = z.object({
  agent_id: z.string().uuid(),
  agent_name: z.string(),
  via: z.string(),
});
export type ContextUsedBy = z.infer<typeof ContextUsedBy>;

/** C-2 */
export const ContextDocument = z.object({
  path: z.string(),
  type: ContextDocType,
  tokens: z.number().int().nonnegative(),
  size_bytes: z.number().int().nonnegative(),
  used_by: z.array(ContextUsedBy),
});
export type ContextDocument = z.infer<typeof ContextDocument>;

/** C-1 */
export const ContextListing = z.object({
  repo_id: z.string().uuid(),
  roots: z.array(z.string()),
  clone_available: z.boolean(),
  synced_at: z.string().datetime().nullable(),
  total_files: z.number().int().nonnegative(),
  total_tokens: z.number().int().nonnegative(),
  truncated: z.boolean(),
  documents: z.array(ContextDocument),
});
export type ContextListing = z.infer<typeof ContextListing>;

/** C-4 */
export const ContextDocumentContent = z.object({
  path: z.string(),
  type: ContextDocType,
  tokens: z.number().int().nonnegative(),
  content: z.string(),
});
export type ContextDocumentContent = z.infer<typeof ContextDocumentContent>;

/** A clone-relative path with no traversal (shared by the document query and list saves). */
const isCloneRelative = (p: string) =>
  !p.startsWith('/') &&
  !/^[a-zA-Z]:/.test(p) &&
  !p.includes('\\') &&
  !p.includes('\0') &&
  !p.split('/').includes('..');

const CLONE_RELATIVE_MESSAGE = 'path must be relative, without backslash, NUL or ".." segments';

/** Query of GET /repos/:id/context/document — a clone-relative path, no traversal. */
export const ContextDocumentQuery = z.object({
  path: z.string().min(1).max(500).refine(isCloneRelative, CLONE_RELATIVE_MESSAGE),
});
export type ContextDocumentQuery = z.infer<typeof ContextDocumentQuery>;

/** An attachable document path: clone-relative, at most 500 chars, ends with `.md`. */
export const ContextListPath = z
  .string()
  .min(1)
  .max(500)
  .refine(isCloneRelative, CLONE_RELATIVE_MESSAGE)
  .refine((p) => p.endsWith('.md'), 'path must end with .md');
export type ContextListPath = z.infer<typeof ContextListPath>;

/** C-6 — a document an agent inherits from an active skill (empty until P3). */
export const InheritedDoc = z.object({
  path: z.string(),
  skill_id: z.string().uuid(),
  skill_name: z.string(),
});
export type InheritedDoc = z.infer<typeof InheritedDoc>;

/** C-5 */
export const AgentContextList = z.object({
  agent_id: z.string().uuid(),
  paths: z.array(z.string()),
  inherited: z.array(InheritedDoc),
  budget_tokens: z.number().int().min(1),
});
export type AgentContextList = z.infer<typeof AgentContextList>;

/** C-7 - a skill's own document list. */
export const SkillContextList = z.object({
  skill_id: z.string().uuid(),
  paths: z.array(z.string()),
  budget_tokens: z.number().int().min(1),
});
export type SkillContextList = z.infer<typeof SkillContextList>;

/** C-8 — request body of a list save (agent or skill). */
export const ContextListReplace = z.object({
  paths: z
    .array(ContextListPath)
    .max(100)
    .refine((ps) => new Set(ps).size === ps.length, 'paths must be unique'),
});
export type ContextListReplace = z.infer<typeof ContextListReplace>;
