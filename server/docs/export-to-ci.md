# Export to CI (server)

An agent of the studio can be exported to a GitHub repository, where a workflow runs it on every pull request with the bundled `agent-runner`. The studio then reads the results back from GitHub and shows them as CI runs. The server side is the `ci` module; no route of it calls a model.

The screens are in [ci-ui.md](../../client/docs/ci-ui.md). Requirements and reasons are in the spec: [specs/2026-12-15-export-to-ci.md](../../specs/2026-12-15-export-to-ci.md). The routes are in the API map of [server/README.md](../README.md); the runner's env vars and exit codes are in [agent-runner/README.md](../../agent-runner/README.md).

## How it works

```mermaid
sequenceDiagram
  accTitle: Export to CI, end to end
  accDescr: The studio previews the files, then commits them to the devdigest/ci branch and opens a PR, or hands out a zip. After the merge the workflow of the target repository runs the runner on every PR and uploads a result file. A refresh in the studio reads the runs and their result files back.
  participant U as Studio
  participant A as API (ci module)
  participant G as GitHub
  participant W as Workflow run
  U->>A: preview (no GitHub call)
  A-->>U: files, settings, workflow text
  alt PR
    U->>A: export
    A->>G: one commit on devdigest/ci, then a PR
    A->>A: save ci_installations (last)
  else zip
    U->>A: zip (nothing stored)
  end
  Note over G,W: the PR is merged, the secret is set
  G->>W: pull_request: run the runner from the base branch
  W->>G: post the review, upload devdigest-result-N
  U->>A: refresh
  A->>G: list workflow runs, download result files
  A->>A: store ci_workflow_runs, ci_runs, agent runs
  A-->>U: CI runs and per-repository errors
```

- **Preview.** `preview` builds the files from the agent's current config and calls no GitHub API. The files are the manifest `.devdigest/agents/<slug>.yaml`, one file per active skill in `.devdigest/skills/`, an empty `.devdigest/memory.jsonl`, the workflow, and the files of `agent-runner/dist` under `.devdigest/runner/` (listed by size only). Without settings in the request, the settings and a hand-edited workflow text come from the newest export of that repository, else the defaults.
- **Export.** Only agents on the `openrouter` provider can be exported (409 `provider_not_supported`). One commit goes to `devdigest/ci`; the default branch is never written. With an open PR from that branch, the commit is added on top of the branch. Without one, the branch is rebuilt from the default branch (replaced if it exists) and a PR is opened. A commit with the same tree as its parent is not made: the result is `unchanged`. The answer says `created`, `updated` or `unchanged`; `unchanged` also still saves the installation.
- **Order.** Exports to one repository run one after another inside one API process (`inTurn` in [service.ts](../src/modules/ci/service.ts)), also after a failed one. Two at a time would rebuild the branch from the same base and drop each other's files, or take one slug.
- **Zip.** The same paths and contents as the commit, nothing stored.
- **Refresh.** `POST /ci-runs/refresh` goes through every repository with an installation, in parallel. A repository GitHub cannot be read for goes to `errors` with a fixed text and the others go on. Only a new run, a run that has just finished, or a higher attempt is read again. Unfinished runs that GitHub no longer lists are removed. At most the 50 newest runs of a repository are listed; `GET /ci-runs` returns the 100 newest stored rows.

## Stored data

| Table | What it holds |
|-------|---------------|
| `ci_installations` | One row per agent and repository: the slug, the agent version and the settings of the export, `config_hash`, the PR link, and whether GitHub has listed the workflow (`workflow_seen`). The workflow text is stored only when it was edited by hand. The row is saved after everything GitHub had to do has succeeded |
| `ci_workflow_runs` | One row per GitHub workflow run of a repository: its attempt and whether it finished. It decides what the next refresh reads |
| `ci_runs` | One row per workflow run and agent, or one row for a whole run (no slug): status, reason, verdict, counts, cost, duration, commit. Rows of a run are replaced when it is read again |
| `agent_runs` with source `ci` | One finished run per result item whose slug has an installation, for the agent's run list. It has no PR, review, findings or trace, and is replaced together with its `ci_runs` row |

- **Slug.** The manifest file name. It comes from the agent name (lower case, other characters become `-`, empty becomes `agent`), gets a suffix `-2`, `-3`, … when another agent of the repository has it, and never changes after the first export.
- **Outdated.** The agent list marks an installation `outdated` when the config generated now (manifest, skill names and texts; not the slug) differs from the hash of the last export, or the agent has left `openrouter`. It compares with the last export, not with what was merged.
- **Status of a row.** `running` for an unfinished run; `succeeded` or `failed` (`agent_failed`) per item; `skipped` for an empty result file (`[]`, the runner was not on the base branch yet); `failed` with `invalid_result` when a result file existed but was refused; `no_result` when there was none (also an expired one); `cancelled` for a cancelled run.

## How the workflow is protected

The text comes from [workflow.ts](../src/modules/ci/workflow.ts). The rules hold for the generated text; an edited workflow is committed as typed.

- **Base branch.** The job checks out the base branch of the PR without credentials. The runner, manifests and skills come from there, so no file of the PR is run, and a PR cannot change the agent that reviews it.
- **One trigger.** `pull_request` with `opened` and `synchronize` (plus `reopened` when chosen). No `pull_request_target`.
- **Permissions.** `contents: read` and `pull-requests: write` only.
- **Pinned actions.** `actions/checkout` and `actions/upload-artifact` are fixed to full commit SHAs, the tag is a comment.
- **No expression in `run:`.** `${{ }}` appears only in `with`, `env`, `if` and the concurrency group. Values reach the runner through `env`.
- **Forks.** The job runs only when the head repository is the repository itself, so a fork PR gets no secret.
- **Protected paths.** A PR that touches `.devdigest/` or `.github/workflows/` gets a warning as the first line of every posted body; the runner drops those files from the diff, and when nothing else changed it makes no model call and every agent answers `comment`.
- **Timeout and concurrency.** 15 minutes; a new push cancels the older run of the same PR.

A result file is written by anyone with write access, so the refresh accepts it by rules ([results.ts](../src/modules/ci/results.ts)), and never runs anything from it:

- **Origin.** A workflow run counts only for the workflow file, event `pull_request`, and the repository as both base and head (no fork). The artifact is `devdigest-result-<attempt>`, not expired, at most 256 KB.
- **Content.** One entry `devdigest-result.json`, at most 256 KB unpacked, valid `CiResultFile` (a negative cost or duration refuses the file), every `commit_sha` the head commit of the run, every `pr_number` one of the PRs GitHub names for that commit, no slug twice, values that fit the database. Anything else is `invalid_result`; nothing of the file is stored.

## The secret and the tokens

- **`OPENROUTER_API_KEY`.** The user adds it as a repository secret in GitHub (Settings, Secrets and variables, Actions); the wizard links there and the PR body says so. The studio never writes this secret, reads it or checks whether it is set. In the workflow it appears once, in `env` of the runner step as `${{ secrets.OPENROUTER_API_KEY }}`.
- **Before the PR is merged** the runner is not on the base branch, so the job skips the review with a notice and ends green; the row is `skipped`.
- **After the merge without the key** every agent fails, no model call is made, and the job is red (`agent_failed`). Adding the key and running the job again fixes it.
- **`GITHUB_TOKEN`** is provided by Actions; the runner reads the diff and posts the review with it.
- **The studio's own GitHub token** needs, for the export: Contents read and write, Workflows write and Pull requests write (fine-grained) or `repo` and `workflow` (classic). For reading results it needs Actions read (fine-grained) or `repo` (classic). A refused call becomes `github_permission_missing` with the permission named; GitHub's own text is never forwarded.

## Making the check required

1. On the agent's CI tab set **Fail CI on** (`never`, `critical`, `warning`, `any`). It is saved in the agent at once, but reaches the repository only with the manifest: press **Update CI config** and merge its PR.
2. In the target repository, under branch protection or a ruleset for the default branch, require the status check named `review`. It is the job `review` of the workflow `DevDigest Review`, and GitHub offers it for selection only after a recent run in that repository.

The job is red when the runner exits 1: a finding at or above the level (the level never uses the model's own verdict), an agent that failed (bad manifest, missing skill, empty key, model error, unreadable diff), a post GitHub rejected, or no manifest. A timeout is red too. With `never` only failures and rejected posts turn it red.

## Limits and known gaps

| Limit | Meaning |
|-------|---------|
| Same-repository PRs (L-1) | The PR runs its own workflow file, so an author with write access can remove the review or upload a false result. The change is visible in that PR; the result rules above limit the harm |
| Fork PRs (L-2) | The job is skipped, and GitHub counts a skipped job as passed for a required check |
| Dependabot (L-3) | Treated like a fork by GitHub: no secrets, so every agent fails |
| Edited workflow (L-4) | Committed as typed; the protections above are not checked |
| Outdated mark (L-5) | Compares with the last export, not with the merged files |
| Less context (L-6) | The runner sends the prompt, skills, PR title, description and diff. Documents, repo intelligence and the PR intent are not exported |
| Large PRs (L-7) | GitHub returns no diff above 20 000 lines, so every agent fails, also on an update PR with a much changed runner |
| Same slug twice | The runner takes the slug from the file name without its extension. A hand-made `a.yml` next to `a.yaml` gives two items with one slug, and the studio refuses the whole file (`invalid_result`). The export writes only `.yaml`, so only a file added by hand causes it |
| Stale runner | The export ships what is in `agent-runner/dist`. After a change in `agent-runner` or `reviewer-core`, run `pnpm -C agent-runner build` first; a missing build is `runner_not_built` |
| Export queue | Lives in one API process; two API processes can still collide |
| Refresh window | Only the 50 newest workflow runs of a repository are read; expired artifacts become `no_result` |

## Code map

| Path | Role |
|------|------|
| `src/modules/ci/service.ts` | Preview, export, zip, list, refresh, the per-repository queue |
| `src/modules/ci/workflow.ts`, `helpers.ts`, `constants.ts` | Workflow text, manifest, slug and hash, fixed names and action SHAs |
| `src/modules/ci/results.ts` | Which runs and result files are accepted, and the rows they make |
| `src/modules/ci/errors.ts` | GitHub errors to fixed `AppError` texts and permission names |
| `src/modules/ci/repository.ts`, `src/db/schema/ci.ts` | The three CI tables |
| `src/modules/reviews/repository/ci-run.repo.ts` | The agent run with source `ci` |
| `src/adapters/github/octokit.ts` | `commitFiles`, `findOpenPr`, `openPullRequest`, workflow runs and artifacts |
| `../agent-runner/src/` | The runner: `run.ts`, `manifest.ts`, `artifact.ts`, `diff.ts` |
