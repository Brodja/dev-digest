/** Caps and limits of the intent classifier (plan 002 §6.8). */

export const MAX_BODY_CHARS = 4000;
export const MAX_REF_CHARS = 6000;
export const MAX_REFS_TOTAL_CHARS = 12000;

export const MAX_FILE_REFS = 5;
export const MAX_GITHUB_REFS = 5;
export const MAX_URL_REFS = 3;

export const MAX_FILES = 100;
export const MAX_HUNKS_PER_FILE = 5;
export const MAX_HUNK_HEADER_CHARS = 120;

/** Only documentation-like files are read from the repo; code files never are. */
export const REPO_DOC_EXTS = ['.md', '.mdx', '.txt', '.rst', '.adoc'] as const;

export const FETCH_TIMEOUT_MS = 5000;
export const FETCH_MAX_BYTES = 262144;

export const LLM_TIMEOUT_MS = 60000;
export const LLM_MAX_RETRIES = 1;

export const MAX_SCOPE_ITEMS = 8;
export const MAX_ITEM_CHARS = 200;
export const MAX_SUMMARY_CHARS = 500;

export const RECOMPUTE_RATE_LIMIT = { max: 5, timeWindow: '1 minute' } as const;

/** Longest raw path / ref string kept in `sources` and `missing_context`. */
export const MAX_REF_LABEL_CHARS = 200;
