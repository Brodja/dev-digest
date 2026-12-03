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

/** Query of GET /repos/:id/context/document — a clone-relative path, no traversal. */
export const ContextDocumentQuery = z.object({
  path: z
    .string()
    .min(1)
    .max(500)
    .refine(
      (p) =>
        !p.startsWith('/') &&
        !/^[a-zA-Z]:/.test(p) &&
        !p.includes('\\') &&
        !p.includes('\0') &&
        !p.split('/').includes('..'),
      'path must be relative, without backslash, NUL or ".." segments',
    ),
});
export type ContextDocumentQuery = z.infer<typeof ContextDocumentQuery>;
