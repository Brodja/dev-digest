import type { CiPostAs } from '@devdigest/shared';
import {
  ACTION_CHECKOUT,
  ACTION_UPLOAD_ARTIFACT,
  RESULT_FILE,
  RUNNER_ENTRY,
  SKIP_NOTICE,
} from './constants.js';

export interface WorkflowSettings {
  /** Also run on `reopened`. */
  reopened: boolean;
  postAs: CiPostAs;
}

/**
 * The generated GitHub Actions workflow (AC-4, AC-5, AC-6). Pure text, no I/O.
 *
 * - The job checks out the BASE branch only: the runner, the manifests and the
 *   skills come from there, and no file of the PR is run (U-2).
 * - No `run:` text holds a `${{ }}` expression (U-1): values reach the runner
 *   through `env` only.
 * - `OPENROUTER_API_KEY` appears in the `env` of the runner step only.
 */
export function renderWorkflow({ reopened, postAs }: WorkflowSettings): string {
  const types = reopened ? 'opened, synchronize, reopened' : 'opened, synchronize';
  const lines = [
    'name: DevDigest Review',
    '',
    'on:',
    '  pull_request:',
    `    types: [${types}]`,
    '',
    'permissions:',
    '  contents: read',
    '  pull-requests: write',
    '',
    'concurrency:',
    '  group: devdigest-review-${{ github.event.pull_request.number }}',
    '  cancel-in-progress: true',
    '',
    'jobs:',
    '  review:',
    '    runs-on: ubuntu-latest',
    '    timeout-minutes: 15',
    '    if: github.event.pull_request.head.repo.full_name == github.repository',
    '    steps:',
    `      - uses: actions/checkout@${ACTION_CHECKOUT.sha} # ${ACTION_CHECKOUT.tag}`,
    '        with:',
    '          ref: ${{ github.event.pull_request.base.ref }}',
    '          persist-credentials: false',
    `      - name: Run the DevDigest reviewer`,
    `        if: hashFiles('${RUNNER_ENTRY}') != ''`,
    `        run: node ${RUNNER_ENTRY}`,
    '        env:',
    '          OPENROUTER_API_KEY: ${{ secrets.OPENROUTER_API_KEY }}',
    '          GITHUB_TOKEN: ${{ secrets.GITHUB_TOKEN }}',
    `          DEVDIGEST_POST_AS: ${postAs}`,
    '      - name: Skip the review',
    `        if: hashFiles('${RUNNER_ENTRY}') == ''`,
    '        run: |',
    `          echo "::notice::${SKIP_NOTICE}"`,
    `          echo '[]' > ${RESULT_FILE}`,
    `      - uses: actions/upload-artifact@${ACTION_UPLOAD_ARTIFACT.sha} # ${ACTION_UPLOAD_ARTIFACT.tag}`,
    '        if: always()',
    '        with:',
    '          name: devdigest-result-${{ github.run_attempt }}',
    `          path: ${RESULT_FILE}`,
    '          if-no-files-found: ignore',
  ];
  return `${lines.join('\n')}\n`;
}
