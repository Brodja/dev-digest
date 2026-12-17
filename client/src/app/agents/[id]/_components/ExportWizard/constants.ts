import type { CiPostAs } from "@devdigest/shared";

/** The steps in order: 0 Target, 1 Preview, 2 Configure, 3 Install. Labels: `exportWizard.steps.*`. */
export const STEP_KEYS = ["target", "preview", "configure", "install"] as const;
export const LAST_STEP = STEP_KEYS.length - 1;

/** The CI runner calls OpenRouter only (AC-21). */
export const EXPORT_PROVIDER = "openrouter";

/** Copied from the contract: a value import from @devdigest/shared breaks the Next page (INSIGHTS 2026-11-21). */
export const POST_AS_VALUES: readonly CiPostAs[] = ["github_review", "pr_comment", "none"];

/** The longest workflow text the API takes, copied from the contract (`CiExportInput.workflow`) for the same reason. */
export const WORKFLOW_MAX_LENGTH = 65536;

/** The agent manifests of an export live here (server `AGENTS_DIR`). */
export const MANIFEST_DIR = ".devdigest/agents/";
export const WIDTH = 844;

/** Configure and Install: the content is 704 px wide, at the left of the modal (lab-ci-4, lab-ci-5). */
export const STEP_PADDING = 24;
export const STEP_MAX_WIDTH = 704 + 2 * STEP_PADDING;
