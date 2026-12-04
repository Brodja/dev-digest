/** Project Context module constants (specs/2026-12-03-project-context.md). */

/** Globs used while CONTEXT_DISCOVERY_ROOTS is unset (AC-2). */
export const DEFAULT_ROOTS: readonly string[] = ['**/{specs,docs,insights}/**/*.md', '**/INSIGHTS.md'];

/** Folder names never entered, at any depth (AC-3). */
export const SKIP_DIRS: readonly string[] = ['node_modules', '.git'];

/** Listing cap (AC-8). */
export const MAX_LISTED_FILES = 500;

/** Files above this are left out (AC-4). */
export const MAX_CHECKOUT_FILE_BYTES = 2 * 1024 * 1024;

/** Parallel stat/read calls. */
export const IO_CONCURRENCY = 16;

/** Folder names that give a document its type (AC-6). */
export const TYPE_FOLDERS = ['specs', 'docs', 'insights'] as const;
