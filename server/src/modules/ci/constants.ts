import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/** The one branch an export writes to; the default branch is never written. */
export const EXPORT_BRANCH = 'devdigest/ci';

export const PR_TITLE = 'Add DevDigest CI review';

/** A fixed text: nothing of the agent, the repository or the user goes into it. */
export const PR_BODY = [
  'This PR adds the DevDigest review agent to this repository.',
  '',
  '1. Add the repository secret `OPENROUTER_API_KEY` (Settings > Secrets and variables > Actions).',
  '2. Merge this PR.',
  '',
  'Until this PR is merged, the workflow skips the review and ends without an error. ' +
    'After the merge, the check fails on every PR until the secret is set.',
].join('\n');

export const COMMIT_MESSAGE = 'Add DevDigest CI review';

export const AGENTS_DIR = '.devdigest/agents';
export const SKILLS_DIR = '.devdigest/skills';
export const RUNNER_DIR = '.devdigest/runner';
export const MEMORY_PATH = '.devdigest/memory.jsonl';
export const WORKFLOW_PATH = '.github/workflows/devdigest-review.yml';

/** The runner entry the workflow starts; its presence on the base branch switches the review on. */
export const RUNNER_ENTRY = `${RUNNER_DIR}/index.js`;

/** Files the built runner folder must hold. */
export const RUNNER_REQUIRED_FILES = ['index.js', 'package.json'] as const;

/** `agent-runner/dist`, resolved from this file: `server/src/modules/ci/` → the repository root. */
export const RUNNER_DIST_DIR = resolve(
  dirname(fileURLToPath(import.meta.url)),
  '..',
  '..',
  '..',
  '..',
  'agent-runner',
  'dist',
);

export const RUNNER_BUILD_COMMAND = 'pnpm -C agent-runner build';

/** External actions, fixed to a full commit SHA (AC-4). The tag is a comment only. */
export const ACTION_CHECKOUT = {
  sha: '3d3c42e5aac5ba805825da76410c181273ba90b1',
  tag: 'v7.0.1',
} as const;
export const ACTION_UPLOAD_ARTIFACT = {
  sha: 'cf430e030ddbb5b0abf93d22962f4752f3646cd9',
  tag: 'v7.0.2',
} as const;

/** Where the runner writes its result, and what the workflow uploads. */
export const RESULT_FILE = 'devdigest-result.json';

export const SKIP_NOTICE = 'DevDigest is not installed on the base branch yet. Review skipped.';

/** Result reading (refresh). */
export const RESULT_MAX_BYTES = 262_144;
export const RUNS_LIMIT = 50;
export const RUNS_LIST_MAX = 100;
/** The workflow file name, as the runs API takes it. */
export const WORKFLOW_FILE = 'devdigest-review.yml';
/** The artifact the workflow uploads for one attempt (see `workflow.ts`). */
export const resultArtifactName = (attempt: number): string => `devdigest-result-${attempt}`;
