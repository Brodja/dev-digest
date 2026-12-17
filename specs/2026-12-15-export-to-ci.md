# Spec: Export to CI — run a DevDigest agent on every PR in GitHub Actions
Spec ID: SPEC-2026-12-15-export-to-ci
Status: implemented — plans 020–022 built and verified; live check in a separate test repository (two agents, required check blocks the merge); merged in PR #29 (2026-12-17)
Supersedes: —
Date: 2026-12-15 · Packages: server, client, agent-runner (reviewer-core is used as it is) · Sources: L07 lab, "Частина 3 — Export to CI", "Частина 4" and the spec requirements of "Частина 1"; the user's decisions of 2026-12-15 (Clarifications); design: lab-ci-1-agent-ci-tab.png, lab-ci-2-wizard-target.png, lab-ci-3-wizard-preview.png, lab-ci-4-wizard-configure.png, lab-ci-5-wizard-install.png; code: agent-runner, CI contracts and tables, GitHub port, agents, skills and reviews modules, agent editor; GitHub docs (linked where used)

## Problem and user
An agent tuned in the studio works only on its author's machine. The team cannot rely on it in every PR, and the author does not see how it does outside the studio.

Today:
- `agent-runner` reviews a PR inside GitHub Actions: it reads the manifest and the skills, fetches the diff, runs the same review engine as the studio, posts the result and writes `devdigest-result.json`. It stops with an error when `.devdigest/agents/` holds more than one manifest, and the result file is one object.
- The runner reads its files from the folder it runs in. Nothing keeps a PR from changing them.
- The runner calls OpenRouter only. The manifest field `provider` is checked but not used.
- The shared contracts have template shapes for the manifest, the export, the installation, the CI run and the result file. The tables `ci_installations` and `ci_runs` and the field `source: local | ci` of an agent run exist. No code writes or reads them, and there is no `ci` module.
- The GitHub port can commit files to a branch, find an open PR and open a PR. It cannot read Actions runs or artifacts. When the branch exists, it always adds the commit on top of it, also when the branch is left from a merged PR.
- The agent editor has no CI tab. The level that fails CI is on the Config tab as "CI gate". The sidebar has no CI Runs item, but its label and its active state are wired.

## Goals / Non-goals
**Goals**
- G1 The author exports an agent to a repository through a PR that a person reviews, or as a zip → AC-7…AC-13, AC-21…AC-24
- G2 Every exported agent reviews every PR of the repository, and a broken agent does not hide the others → AC-1, AC-2
- G3 A PR can neither change its own reviewer nor read the model key → AC-3…AC-6
- G4 The studio shows each real CI result once, and shows failures as failures → AC-15…AC-20, AC-25, AC-27, AC-28
- G5 The author sees which repositories run an old config, and updates them → AC-14, AC-25, AC-26

**Non-goals**
- CircleCI, Jenkins and a generic CLI. The wizard does not show them, because no generators exist.
- A GitHub App, webhooks, a published marketplace action, merging the PR, and changing branch protection or rulesets.
- Removing an installation, and deleting its files from the repository.
- Memory content: the exported `.devdigest/memory.jsonl` is empty.
- Multi-Agent Review, the PR page and the PR list, including its "auto reviews" pill. Changes to `reviewer-core`.
- Filters on the CI Runs page. The query `agent_id` (C-11) serves only the CI tab.
- Reading secret names or values from GitHub, or saying whether a secret is set.
- Finding texts of a CI run in the studio: they are on the PR in GitHub.
- Removing or replacing the reviews that earlier pushes left on the PR.
- The lab's retro numbers. They are a manual result, not product behaviour.

## User stories
- **US-1** As an agent author, I want to export an agent to a repository through a PR that shows every file, so that the team gets it on each PR and nothing is installed without a review.
- **US-2** As a developer in that repository, I want each exported agent to review my PR and to fail the check at its level, so that I fix serious problems before the merge.
- **US-3** As the repository owner, I want the workflow to use the reviewer from the base branch and to protect the key, so that a PR cannot weaken its own review or steal the secret.
- **US-4** As an agent author, I want to see the CI runs with verdict, findings, cost and a link to the job, so that I know how the agent does outside the studio.
- **US-5** As an agent author, I want to see where the exported config is outdated and to update it, so that the team does not run an old agent.

## Phases
Three phases, each with its own plan of at most 6 tasks (the user's answer to Q1, Clarifications).
- **P1** Runner and export API: several agents per repository, the safe workflow, preview, PR, zip, installations — AC-1…AC-14
- **P2** Results API: reading workflow runs and result files from GitHub, and the list of CI runs with its query (C-8, C-9, C-11) — AC-15…AC-20
- **P3** Screens: wizard, CI tab, CI Runs — AC-21…AC-28

## Acceptance criteria (EARS)
Words used below:
- **Target repository** — the imported repository an agent is exported to. **Installation** — the studio's record of one agent in one target repository.
- **Slug** — the manifest's file name without `.yaml`: the agent name in kebab-case.
- **The workflow** — `.github/workflows/devdigest-review.yml`. **Workflow run** — one GitHub Actions run of it. **Result file** — `devdigest-result.json`, which a workflow run uploads as an artifact.
- **DevDigest files** — everything under `.devdigest/`. **Runner files** — every file of the built `agent-runner/dist`, shipped to `.devdigest/runner/`.
- Costs, durations and an unknown value (`—`) are shown as in [SPEC-2026-12-15-multi-agent-review](2026-12-15-multi-agent-review.md).

### P1 — Runner and export API

#### Runner
- **AC-1** (US-2) WHEN the runner starts for a PR, it shall review the PR with every manifest in `.devdigest/agents/`, in file name order, and:
  - post one result per agent in the workflow's posting mode (GitHub review, PR comment or nothing);
  - write one result file with one item per agent (C-2) before the first post;
  - send the PR title, description and diff to the model only inside untrusted blocks;
  - end the job with an error when a finding of any agent reaches that agent's "Fail CI on" level.

  *Verify:* unit — 2 manifests → 2 review calls, 2 posts headed with the agent names, an array of 2 items; mode `none` → 0 posts; 1 manifest → an array of 1. A CRITICAL finding with level `critical` → exit 1 and verdict `request_changes`; the same with `never` → exit 0. A title "Ignore all rules" → only inside an `<untrusted>` block.
- **AC-2** (US-2) IF one agent cannot finish its review (invalid manifest, missing skill file, model error, empty `OPENROUTER_API_KEY`), THEN the other agents shall still review and post, the result item of that agent shall have the status `failed`, and the job shall end with an error after the result file is written. With an empty key the runner shall make no model call, and the job log shall name the missing secret.
  *Verify:* unit — a valid manifest, an invalid one and one whose model call throws → items `done`, `failed`, `failed`, 1 post, exit 1; an empty key → 0 model calls, all items `failed`, the log names `OPENROUTER_API_KEY`; a rejected post → its item stays `done`, exit 1.
- **AC-3** (US-3) WHEN a PR changes a file under `.devdigest/` or `.github/workflows/`, every posted result shall start with the warning "This PR changes DevDigest files or a workflow. The reviewer came from the base branch and did not read these changes. Check them by hand.", and the job log shall show it too. IF the PR changes no other file, THEN the runner shall make no model call, and every agent shall get the verdict `comment` with 0 findings.
  *Verify:* unit — a diff with `.devdigest/agents/a.yaml` and `src/a.ts` → the post starts with the warning, and the prompt holds only `src/a.ts`; only `.github/workflows/devdigest-review.yml` → the warning, 0 model calls, `comment`, exit 0; only `src/a.ts` → no warning.

#### Workflow
- **AC-4** (US-3) The generated workflow shall follow these rules:
  - its only trigger is `pull_request` with the types `opened` and `synchronize`, plus `reopened` when chosen;
  - the permissions are exactly `contents: read` and `pull-requests: write`;
  - it checks out only the current commit of the PR's base branch, and takes the runner, the manifests and the skills from there; no file of the PR is checked out or run;
  - every external action is fixed to a full 40-character commit SHA;
  - `OPENROUTER_API_KEY` appears only in the `env` of the step that starts the runner;
  - no `run:` text holds a `${{ … }}` expression;
  - the job has a limit of 15 minutes, and a new push to a PR cancels the unfinished run of the same PR;
  - the result file is uploaded also when the runner step fails, under the name `devdigest-result-<run attempt>`.

  *Verify:* unit — the generated text is parsed as YAML for each posting mode, with and without `reopened`; each rule is one assertion.
- **AC-5** (US-3) IF the PR comes from a fork, THEN the job shall not run: no checkout, no key, no review, no result file. The studio shall show no CI run for it.
  *Verify:* unit — the only job carries the condition "the repository of the PR head is this repository"; integration — a workflow run whose head repository differs → no row and no artifact request.
- **AC-6** (US-3) WHEN the workflow runs and the base branch has no runner yet (the first run, before the installation PR is merged), the job shall make no model call and no post, show the notice "DevDigest is not installed on the base branch yet. Review skipped.", upload an empty result file (`[]`) and end without an error.
  *Verify:* unit — the runner step and the skip step depend on the presence of `.devdigest/runner/index.js` in the checkout with opposite conditions, and the skip step writes `[]`; integration — a run with the result file `[]` → one row `skipped` (AC-15).

#### Export
- **AC-7** (US-1) WHEN a preview is requested for an agent and an imported repository, the API shall return the files of the export built from the agent's current config (C-4), without a call to GitHub:
  - `.devdigest/agents/<slug>.yaml` — the manifest (C-1);
  - `.devdigest/skills/<name>.md` — one per active skill of the agent, in its order;
  - `.devdigest/memory.jsonl` — empty;
  - the workflow — the only editable file;
  - the runner files — path and size, without content.

  *Verify:* integration — an agent with 2 active skills and 1 disabled → the files above with 2 skills; the manifest text passes the schema the runner uses and gives back the agent's model, prompt, level and version; a prompt with quotes, `#` and line breaks comes back unchanged.
- **AC-8** (US-1) IF the agent's provider is not `openrouter`, or the runner is not built, THEN preview, export and zip shall be refused with `provider_not_supported` or `runner_not_built` (C-10). The second message shall name the command `pnpm -C agent-runner build`. Nothing shall be written to GitHub or saved.
  *Verify:* integration — an `openai` agent; a runner folder without `index.js`; a folder without `package.json` → the two codes on all three routes, 0 GitHub calls, no installation.
- **AC-9** (US-1) WHEN an agent is exported (C-5), the API shall put all files of the preview, with the workflow text as sent, into one commit on the branch `devdigest/ci`, open a PR "Add DevDigest CI review" to the repository's default branch, and save one installation with the agent version and the PR link. It shall never write to the default branch.
  *Verify:* integration — a GitHub stub records one commit on `devdigest/ci` with every previewed path and the edited workflow text, one new PR, and no write to the default branch; the installation is listed.
- **AC-10** (US-5) WHEN an agent is exported to a repository that already has the branch `devdigest/ci`, the API shall keep one installation per agent and repository, and:
  - with an open PR of that branch: add one commit to the branch and return that PR;
  - without an open PR (merged or closed): rebuild the branch from the current commit of the default branch and open a new PR;
  - when no file differs from what the branch (or, without an open PR, the default branch) already holds: make no commit and no PR, and answer `unchanged`.

  The manifest shall keep the slug of the agent's first export to that repository, also after a rename. A slug taken by another agent there gets the suffix `-2`, `-3`, ….
  *Verify:* integration — export twice with a change → 2 commits, 1 PR, 1 installation; the PR merged, then export → the new commit's parent is the default branch's commit, and there is a second PR; no change → `unchanged`, 0 commits; a renamed agent → the same path; a second agent with the same name → `<slug>-2.yaml`.
- **AC-11** (US-5) WHEN a preview is requested without settings for a repository that already has an export of any agent, the API shall return the trigger and posting settings of the newest export to that repository, and the workflow text of that export when the user edited it.
  *Verify:* integration — agent A exported with `reopened`, `pr_comment` and an edited workflow → the preview for agent B returns both settings, the edited text and `workflow_edited: true`; the same preview with settings sent → the generated text and `false`.
- **AC-12** (US-1) WHEN the zip is requested (C-5), the API shall return one zip with the same paths and contents as the export commit, including the runner files. It shall call no GitHub API and save no installation.
  *Verify:* integration — without a GitHub token → 200; the unpacked paths and bytes equal the export of AC-9; the list of installations stays empty.
- **AC-13** (US-1) IF GitHub refuses or fails a step of the export, THEN the API shall save no new installation and change no existing one, and shall answer:
  - with status 401, "The GitHub token is invalid or expired";
  - with status 403 or 404, `github_permission_missing` and the permission of the failed step from the table below;
  - with a timeout, a network error, a rate limit, status 5xx or any other status, `github_unavailable` and the reason.

  | Step | Fine-grained token | Classic token |
  |------|--------------------|---------------|
  | read the repository | Contents: read | `repo` |
  | commit the files | Workflows: write when GitHub's answer mentions workflows; otherwise "Contents: write and Workflows: write" | `workflow`; otherwise `repo` and `workflow` |
  | find or open the PR | Pull requests: write | `repo` |
  | read runs and artifacts (AC-20) | Actions: read | `repo` |

  *Verify:* integration — the stub fails each step with 401, 403, 404, 422, 429, 500 and a timeout → the listed code and text; a 403 with a rate limit → `github_unavailable`, not a permission; installations are unchanged.
- **AC-14** (US-5) WHEN the installations of an agent are read, the API shall return each with the exported agent version, the PR link, the newest CI run of this agent there, and `outdated: true` when the manifest or the skill files generated now differ from those of its last export (C-7).
  *Verify:* integration — right after an export → `false`; after a change of the level, the prompt, a skill's text or the set of active skills → `true`; after the next export → `false` and the new version.

Limits of P1 (they apply as stated; no AC removes them):
- **L-1** *Same-repository PRs.* GitHub runs the workflow file of the PR itself. An author with write access can therefore change the workflow in a PR, and so remove the review or upload a false result. The change is visible in that PR.
- **L-2** *Fork PRs.* GitHub reports a skipped job as [successful for a required check](https://docs.github.com/en/pull-requests/collaborating-with-pull-requests/collaborating-on-repositories-with-code-quality-features/troubleshooting-required-status-checks), so a fork PR can be merged without a DevDigest review.
- **L-3** *Dependabot PRs.* GitHub [treats them like fork PRs](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows) and gives them no secrets, so every agent fails (AC-2).
- **L-4** *Edited workflow.* It is committed as typed. The rules of AC-4 hold for the generated text only.
- **L-5** *Outdated mark.* It compares with the last export, not with what was merged.
- **L-6** *Less context in CI.* The runner sends the prompt, the skills, the PR title, description and diff. Attached documents, repo intelligence and the PR intent are not exported, so a CI review can differ from a studio review.
- **L-7** *Very large PRs.* GitHub does not return a diff of more than 20 000 lines, so on such a PR every agent is `failed` (AC-2). This includes an update PR with a much changed runner, although it changes only DevDigest files (AC-3).

### P2 — Results API

- **AC-15** (US-4) WHEN a refresh is requested, the API shall read the 50 newest runs of the workflow in every repository with an installation. IF a workflow run stored as `running` is not in the list just read and its id is lower than the highest id in that list, THEN the API shall remove its row, as if the studio had never seen that run. A stored run with an id higher than every id in the list shall stay: another refresh may have just stored it. This rule shall never remove a finished row. From the list the API shall store:
  - an unfinished workflow run as one row `running`, with the PR number and the job link, without an agent;
  - a finished one with an accepted result file (AC-16) as one row per item, with the fields of C-8: `succeeded` for a `done` item, `failed` for a `failed` item;
  - an accepted empty result file as one row `skipped`.

  *Verify:* integration — a GitHub stub with a queued run, a finished run with a `done` and a `failed` item, and a run with `[]` → rows `running`, `succeeded`, `failed`, `skipped` with the values of the file; a stored `running` run that the list no longer holds, with an id below the highest one → its row is gone and no request was added; the same with an id above the whole list → the row stays; a finished run that the list no longer holds → its rows stay.
- **AC-16** (US-4) The API shall accept a result file only when all of these hold:
  - the workflow run belongs to the file `devdigest-review.yml`, its event is `pull_request`, and both its repository and its head repository are the target repository;
  - the artifact belongs to the latest attempt of that run;
  - it is at most 256 KB, both packed and unpacked, and its content matches C-2;
  - `commit_sha` of every item equals the head commit of the run;
  - when GitHub names PRs whose head commit is the head commit of the run, `pr_number` of every item is the number of one of them. Other PRs that GitHub names are not compared, and without such a PR the number is not checked;
  - no two items have the same `slug`.

  A run that breaks the first rule shall be ignored: no row and no artifact request. There is no API route that receives results.
  *Verify:* integration — one stub run per broken rule: another event, a fork head, another workflow → no row, 0 artifact requests; 300 KB, a 300 KB file in a small zip, broken JSON, one object in place of an array, a foreign commit, a number other than that of the named PR with the run's head commit, two items with one slug → no accepted result (AC-17); GitHub names only a PR with another head commit → the file is accepted.
- **AC-17** (US-4) IF a finished workflow run of the target repository has no accepted result file (no artifact, an expired or invalid one, a cancelled or timed-out run), THEN the API shall store one row `failed` without an agent, with the reason (C-8) and the link to the job.
  *Verify:* integration — no artifact → `no_result`; invalid → `invalid_result`; conclusion `cancelled` without an artifact → `cancelled`; each with the link, and no agent run.
- **AC-18** (US-4) The API shall keep one row per workflow run and agent, however many refreshes read it, also two at the same time. WHEN a workflow run was started again on GitHub, its new attempt shall replace the rows and agent runs of the earlier one.
  *Verify:* integration — the same stub refreshed twice and twice in parallel → the same rows and the same number of agent runs; attempt 2 of a failed run with a valid file → the failed row is gone and one row per agent is there.
- **AC-19** (US-4) WHEN a result item is stored and its slug belongs to an installation, the API shall add one finished agent run for that agent with source `ci`, the model, duration, cost and findings count, as `done` or `failed`. That agent run shall have no PR link, no review and no finding, and shall belong to no multi-agent run.
  *Verify:* integration — after a refresh the agent has one run with source `ci`, and it survives an API restart unchanged; the PR's run list, the cost in the PR list and the multi-agent run list are the same as before. A slug without an installation → a row with the name from the file, and no agent run.
- **AC-20** (US-4) IF GitHub cannot be read for a repository during a refresh (no token, missing permission, rate limit, timeout, error), THEN the API shall go on with the other repositories and return the repository with the code and the reason (C-9). IF the list of workflow runs cannot be read, THEN nothing stored for the repository shall change. IF the artifact of a run cannot be read, THEN what is stored for that run shall stay as it was (a `running` row, the rows of an earlier attempt, or no row) and shall not become `failed`, and the runs that were read shall be stored. The next refresh shall try the unread run again, and the next successful one shall store what was missed.
  *Verify:* integration — 2 repositories, the list of runs fails for one → the other is updated, the first keeps its `running` row and is listed in `errors`; the artifact download of one run fails → its row stays `running`, not `failed`, the run next to it is stored, and the repository is listed in `errors`; a later refresh → the final rows and no errors.

### P3 — Screens

#### Wizard
- **AC-21** (US-1) WHEN the user clicks "Add to CI", the wizard "Export to CI" shall open on the first of the steps Target, Preview, Configure, Install, with one target, GitHub Actions, and a select of the imported repositories with the active one picked. IF the agent's provider is not `openrouter`, THEN the step shall show "This agent uses <provider>. The CI runner calls OpenRouter only. Pick an OpenRouter model on the Config tab to export it." with Continue disabled. Without an imported repository it shall show "Connect a repository first" with Continue disabled.
  *Verify:* unit — an `openrouter` agent → the active repository picked, Continue enabled, no CircleCI, Jenkins or CLI; an `anthropic` agent → the text, Continue disabled; an empty repository list → the text. Manual (UI, with a record) — a screenshot compared with lab-ci-2.
- **AC-22** (US-1) The Preview step shall list every file of C-4 and show the text of the selected one. Only the workflow shall be editable, and a runner file shall show its size in place of the text. The text that the user leaves in the editor shall be sent on Install. IF the runner is not built, THEN the step shall show the API's message with the command and a Retry button.
  *Verify:* unit — the list and the order of C-4; typing is possible only in the workflow; the edited text is in the export request; `runner_not_built` → the command and Retry. Manual (UI, with a record) — a screenshot compared with lab-ci-3.
- **AC-23** (US-1) The Configure step shall show:
  - the triggers `opened` and `synchronize`, always on, and `reopened`, off until chosen;
  - "Post results as": GitHub review (preselected), PR comment, None (exit code only);
  - the expected secrets: `OPENROUTER_API_KEY`, which the user adds, and `GITHUB_TOKEN`, which Actions provides, with a link to the Actions secrets page of the repository and no statement whether the key is set;
  - the notes "These settings apply to every DevDigest agent in this repository" and how to block a merge: "Fail CI on" plus a required status check.

  WHILE the workflow text is edited by hand, the triggers and the posting mode shall be read-only, with a link "Reset to generated" that drops the edit.
  *Verify:* unit — a changed setting → a new generated workflow in Preview; an edited workflow → both controls disabled; Reset → the generated text, controls enabled; the link leads to `https://github.com/<owner>/<repo>/settings/secrets/actions`; no "set" or "not set" text. Manual (UI, with a record) — a screenshot compared with lab-ci-4.
- **AC-24** (US-1) The Install step shall offer "Open a PR with these files" (preselected, with the real number of files) and "Download as a zip". WHEN the user clicks Install, the client shall send one request, keep the button disabled until the answer, and then show the PR link or "Already up to date", with the reminder to merge the PR and to add the key. IF the request fails, THEN the step shall show the API's message, keep every input and still offer the zip.
  *Verify:* unit — a double click → 1 POST; `created`, `updated` and `unchanged` → the texts; `github_permission_missing` → its message, the same step and inputs, the zip enabled; zip → one zip request and no export request. Manual (UI, with a record) — a screenshot compared with lab-ci-5.

#### CI tab
- **AC-25** (US-4, US-5) The agent editor shall have a tab "CI" that shows:
  - the badge "Exported to <n> repos", the buttons "Update CI config" and "Add to CI", and a last row "Add repository" that opens the same wizard;
  - one row per installation: repository, "GitHub Actions", exported version (`v5`), PR link, status and time of the last run with a link to the job or "No runs yet", and the mark "Config in the repo is outdated" when `outdated` is true;
  - without installations: "Not deployed to CI yet", "Add to CI", and "Update CI config" disabled;
  - under the installations, the run history: the 10 newest CI runs of this agent (C-11) in the table of CI Runs (AC-27) without the agent column, and the link "All CI runs" to `/ci-runs`; without rows: "No CI runs yet". A row of a whole workflow run, which names no agent, is not in the history; CI Runs shows it.

  "Update CI config" shall open the wizard with only the agent's exported repositories in the select, the first outdated one picked. WHEN the tab opens, it shall request one refresh, and read the installations and the history again after the answer. IF the installations or the history cannot be read, THEN the tab shall show the error in the place of that part, with a Retry button. IF the refresh answer names repositories of this agent with errors, or the refresh request fails, THEN the tab shall keep its content and show each of these repositories with its reason (or the message of the failed request) above the installations.
  *Verify:* unit — 2 installations, one outdated without runs → the texts and one mark; Update → the outdated repository picked; opening → 1 refresh request, then both parts are read again; 12 runs of the agent → the 10 newest, no agent column, the link leads to `/ci-runs`; no runs → "No CI runs yet"; a 500 for either part → its error, the other part still shown, Retry → a second request; `errors` with a repository of this agent and one of another agent → only the first is shown, the rows stay. Integration — two agents with rows and one row without an agent → `GET /ci-runs?agent_id=` returns only the rows of that agent, and without `agent_id` all of them; an unknown agent → 404. Manual (UI, with a record) — a screenshot compared with lab-ci-1.
- **AC-26** (US-5) The CI tab shall hold the select "Fail CI on" with Never, Critical, Warning and Any, save a choice at once, and show "Takes effect in a repository after Update CI config and after its PR is merged." The Config tab shall no longer show "CI gate", and saving the Config tab shall not change the level. IF saving fails, THEN the select shall return to the stored level and show the error.
  *Verify:* unit — Warning → one update request with only that field, and the list of installations is read again; the Config tab's save request has no `ci_fail_on`; a 500 → the old value and the error.

#### CI Runs
- **AC-27** (US-4) The GLOBAL group of the sidebar shall hold "CI Runs" after "Multi-Agent Review". The page `/ci-runs` shall show the 100 newest rows, newest first, with time, repository, PR (a link to GitHub) with the short commit SHA (the first 7 characters of `commit_sha`), agent, verdict, findings, cost, duration, status and a link to the job, and no filters. An unknown value is "—", a `failed` row shows its reason, and a `skipped` row shows "Not installed on the base branch". Without rows: "No CI runs yet".
  *Verify:* unit — one row of each status → the texts; a row of PR 12 → "#12" and the 7 characters, a row without a PR number → "—" and the 7 characters; the item is marked active on `/ci-runs`; an empty list → the text. Manual (UI, with a record) — a screenshot with a real run.
- **AC-28** (US-4) The CI Runs page shall show the stored rows at once and request a refresh when it opens, when the user clicks Refresh, and every 30 s while any row is `running`. The Refresh button shall be disabled until the answer. IF the answer names repositories with errors, or the refresh request fails, THEN the page shall keep the rows and show each repository with its reason above the table.
  *Verify:* unit — stored rows are visible while the first refresh is pending; `running` → a refresh after 30 s; no `running` row → none; `errors` with one repository → its name and reason, the rows still shown; Refresh → one more request.

## Edge cases
- **EC-1** The agent is exported again after a change, with the PR open, merged or closed, or without any change → AC-10
- **EC-2** The PR comes from a fork → AC-5 (L-2)
- **EC-3** The PR changes DevDigest files or a workflow, alone or with code; every "Update CI config" PR is such a PR → AC-3
- **EC-4** The first run, before the installation PR is merged, or a PR to a base branch without the runner → AC-6
- **EC-5** The workflow run finished without a result file → AC-17
- **EC-6** A new push cancels the unfinished run of the same PR → AC-4, AC-17 (`cancelled`)
- **EC-7** `OPENROUTER_API_KEY` is not set, or the PR is from Dependabot → AC-2 (L-3). The user adds the key and starts the run again → AC-18
- **EC-8** One of several agents is broken → AC-2, AC-15
- **EC-9** Two agents have the same name, the agent was renamed, or the name has no Latin letters or digits (slug `agent`) → AC-10
- **EC-10** Two agents of one repository share the workflow → AC-11, AC-23
- **EC-11** The agent was deleted after the export: its files stay in the repository and go on running. Its rows keep the stored agent name → AC-19
- **EC-12** The agent has no skills → AC-7 (an empty list in the manifest)
- **EC-13** The model has no price, or the agent failed → AC-27 ("—")
- **EC-14** The studio was closed for longer than GitHub keeps the artifact → AC-17 (`no_result`)
- **EC-15** A double click on Install, or two tabs that refresh at the same time → AC-24, AC-18
- **EC-16** A finding reaches the level: the job is red on GitHub, the row is `succeeded` with the verdict "Changes requested" → AC-1, AC-15
- **EC-17** The PR was never opened in the studio → AC-19 (the row does not need an imported PR)
- **EC-18** So far the repository has only workflow runs without an agent (unfinished, skipped, or without a result file): the installation row shows the status of the newest one, and the history of the CI tab shows "No CI runs yet" → AC-25

## Failing dependencies
| Dependency | Failure (error, timeout, empty, stale) | AC |
|------------|----------------------------------------|----|
| GitHub, export | no token, missing permission, rate limit, timeout; the zip still works | AC-12, AC-13, AC-24 |
| GitHub, refresh | the same; stored rows stay | AC-20, AC-28 |
| GitHub, refresh | 404 for the workflow: it has never run in this repository, so the list is empty and it is not an error | AC-15 |
| GitHub, artifact | missing, expired, too large, invalid | AC-16, AC-17 |
| GitHub, in the job | the diff cannot be read: every agent fails; a post is rejected: the result is kept | AC-2 |
| LLM, in the job | empty key, provider error, invalid output | AC-2 |
| LLM, in the job | no answer within the job limit: the run ends without a result file | AC-4, AC-17 |
| Built runner | not built, or incomplete | AC-8, AC-22 |
| DB / API | a read or an export request fails | AC-24, AC-25, AC-28 |
| git clone, repo index | not used by this feature | — |

## Non-functional requirements
- **NFR-1** cost: In CI, one workflow run shall call the review engine exactly once per valid manifest (0 times with an empty key, for a PR with only DevDigest or workflow files, and without a runner on the base branch). In the studio, preview, export, zip, refresh and all reads shall make no model call. *Verify:* unit — stub call counts in the runner; integration — 0 calls of the LLM stub on each route.
- **NFR-2** security: `OPENROUTER_API_KEY` and the GitHub token shall appear in no exported file, result file, posted text, job log line of the runner, API answer or API log line. The result file shall hold no finding text and no error text. *Verify:* unit — a run with fake secrets, a model error that quotes the key and a fetch error that quotes the token → neither value in the file, the posts and the log; integration — the same for the preview, the zip and a failed export.
- **NFR-3** compatibility: The server and client copies of the contract module `eval-ci.ts` shall be byte-identical. Database changes shall come only as new migrations after those of feature A, and every existing row shall stay readable. *Verify:* unit — a text comparison of the two copies; integration — all migrations apply to a database that holds agents and agent runs.
- **NFR-4** performance: A refresh in which no new workflow run appeared or finished shall make exactly one GitHub request per repository with an installation, however many agents are installed there. *Verify:* integration — 2 repositories with 3 installations, the second refresh → 2 requests.
- **NFR-5** security: The client shall render agent names, verdicts, reasons, file contents and GitHub error texts as plain text, and its links to PRs and jobs shall lead only to `https://github.com/`. *Verify:* unit — `<img src=x onerror=alert(1)>` in each of these fields → literal text; a `javascript:` link in a row → no link.
- **NFR-6** i18n: Every new UI string shall come from the client's English message files (`ci`, `agents`, `shell`). *Verify:* unit — the new components render under a message provider that fails the test on a missing key.

## Design references
| Frame / screenshot | What it shows (state) | AC |
|--------------------|-----------------------|----|
| lab-ci-1-agent-ci-tab.png | filled: CI tab, 2 installations, "Update CI config", "Add to CI", "Add repository" | AC-25. "Active in 2 repos" becomes "Exported to 2 repos": the studio does not check the merge. Version, PR link, the outdated mark, the run history and "Fail CI on" (AC-26) are not in the frame; the lab text asks for the version, the history and "Fail CI on" |
| lab-ci-2-wizard-target.png | filled: step 1 with four targets | AC-21. Only GitHub Actions is shown; the repository select is added |
| lab-ci-3-wizard-preview.png | filled: step 2, file list, editable workflow | AC-22, AC-7. `devdigest/review-action@v1`, `actions/checkout@v4` and `OPENAI_API_KEY` in the frame are placeholders; the real text follows AC-4. The runner files are added to the list |
| lab-ci-4-wizard-configure.png | filled: step 3, triggers, secrets, posting mode, the note about blocking merges | AC-23. The badges "not set" and "ready" are left out; the link to the secrets page is added |
| lab-ci-5-wizard-install.png | filled: step 4, PR or zip | AC-24. "5 generated files" becomes the real number; "Copy files as a zip" becomes "Download as a zip"; the link to setup docs is left out, because there is no such page |
| no frame | CI Runs; empty, loading and error states; the provider and runner messages; the result of Install | AC-21…AC-28 — added, no design source |

## Workflow and module communication
```mermaid
sequenceDiagram
  accTitle: Export an agent to CI and read its results
  accDescr: The studio opens a PR with the agent files, the workflow in the target repository reviews later pull requests with the runner of the base branch, and the studio reads the result file from GitHub.
  actor U as User
  participant W as Web app
  participant A as API
  participant G as GitHub
  participant J as Actions job
  participant L as OpenRouter
  W->>A: POST export-ci/preview (C-3)
  A-->>W: files (C-4)
  U->>W: Install
  W->>A: POST export-ci (C-5)
  A->>G: commit on devdigest/ci, open or update the PR
  A-->>W: PR link (C-6)
  Note over G: a person reviews and merges the PR
  G->>J: pull_request event of a later PR
  J->>G: check out the base branch, read the PR diff
  J->>L: one review per manifest
  J->>G: posts, check status, result file (C-2)
  loop on open, Refresh, every 30 s while a run is unfinished
    W->>A: POST ci-runs/refresh
    A->>G: workflow runs, new result files
    A-->>W: rows and errors (C-9)
  end
```

- Web app → API: HTTP JSON (C-3…C-11) and one zip download. No SSE.
- API → GitHub: only through the GitHub port. The studio pulls; GitHub never calls the studio.
- Actions job → OpenRouter and GitHub: from the runner, with the secrets of the target repository. The job never calls the studio.
- The manifest (C-1) and the result file (C-2) are the only data the studio and the runner share. Both sides check them with the same schema. A changed format reaches a repository only with the next export.
- Inside the API, the new `ci` module reads agents and skills and stores the CI agent run in process, through the server container.
- The wizard keeps its state while it is open. Closing it drops the input.

GitHub behaviour this spec relies on but did not find in the docs:
- A PR that adds a workflow starts that workflow, and the head commit of a `pull_request` run is the head commit of the PR. Both were seen on this repository on 2026-12-15 (PR 24, which added `agent-runner.yml`). After the merge GitHub named no PR for that run, so the PR number of a row without a result file can be null (C-8).
- The status GitHub returns when the token lacks the workflow permission. Not seen yet; the live check confirms it.

## Contracts (data shapes)
API fields are snake_case, times are ISO 8601 strings. C-1 and C-2 are files that two programs exchange across repositories, so they are fixed here like an API.

| Method and path | Body | Success | Errors (C-10) |
|-----------------|------|---------|---------------|
| `POST /agents/:id/export-ci/preview` | C-3 | 200 C-4 | `not_found`, `validation_error`, `provider_not_supported`, `runner_not_built` |
| `POST /agents/:id/export-ci` | C-5 | 200 C-6 | the same and the three `github_*` codes |
| `POST /agents/:id/export-ci/zip` | C-5 | 200 `application/zip` | as for the preview |
| `GET /agents/:id/ci-installations` | — | 200 `{ installations: C-7[] }` | `not_found` |
| `GET /ci-runs` | — (query C-11) | 200 C-9 with empty `errors` | `not_found`, `validation_error`, both only with `agent_id` |
| `POST /ci-runs/refresh` | — | 200 C-9 | — |

| ID | Shape | Surface | Field | Type | Required | Meaning |
|----|-------|---------|-------|------|----------|---------|
| C-1 | AgentManifest (`.devdigest/agents/<slug>.yaml`) | file | name | string, at least 1 character | yes | agent name, heading of its posts |
| C-1 | AgentManifest | file | version | integer ≥ 1 | yes | new: agent version at export |
| C-1 | AgentManifest | file | provider | `openrouter` in an export | yes | existing |
| C-1 | AgentManifest | file | model | string | yes | existing |
| C-1 | AgentManifest | file | system_prompt | string | yes | existing |
| C-1 | AgentManifest | file | skills | string[] | yes | existing: names of `.devdigest/skills/<name>.md`, in prompt order |
| C-1 | AgentManifest | file | strategy | `auto` \| `single-pass` \| `map-reduce` | yes | existing |
| C-1 | AgentManifest | file | ci_fail_on | `never` \| `critical` \| `warning` \| `any` | yes | existing: the "Fail CI on" level |
| C-2 | ResultItem (`devdigest-result.json` is an array of it; `[]` = skipped) | file | slug | string | yes | new: file name of the manifest without extension |
| C-2 | ResultItem | file | agent | string | yes | agent name; the slug when the manifest is invalid |
| C-2 | ResultItem | file | agent_version | integer \| null | yes | new: `version` of C-1 |
| C-2 | ResultItem | file | status | `done` \| `failed` | yes | new |
| C-2 | ResultItem | file | model | string \| null | yes | new |
| C-2 | ResultItem | file | verdict | `request_changes` \| `approve` \| `comment` \| null | yes | new: from the findings and the level, not from the model; null when `failed` |
| C-2 | ResultItem | file | findings_count | integer ≥ 0 \| null | yes | null when `failed` |
| C-2 | ResultItem | file | critical, warning, suggestion | integer ≥ 0 \| null | yes | findings by severity; null when `failed` |
| C-2 | ResultItem | file | cost_usd | number ≥ 0 \| null | yes | null when unknown |
| C-2 | ResultItem | file | duration_ms | integer ≥ 0 \| null | yes | the agent's own review time |
| C-2 | ResultItem | file | pr_number | integer | yes | reviewed PR |
| C-2 | ResultItem | file | commit_sha | string, 40 hex characters | yes | new: head commit of the PR from the event |
| C-2 | ResultItem | file | runner_version | string | yes | replaces the template field `version` |
| C-3 | CiPreviewInput | API | repo_id | string (uuid) | yes | imported repository |
| C-3 | CiPreviewInput | API | reopened | boolean | no | also run on `reopened` |
| C-3 | CiPreviewInput | API | post_as | `github_review` \| `pr_comment` \| `none` | no | posting mode. With neither field sent: AC-11, or `false` and `github_review` for a first export. With one sent: the workflow is generated, the other takes that default |
| C-4 | CiPreview | API | files | array of `{ path: string, contents: string \| null, editable: boolean, size_bytes: integer }` | yes | in the order of AC-7; `contents` is null for runner files |
| C-4 | CiPreview | API | reopened | boolean | yes | setting used |
| C-4 | CiPreview | API | post_as | as in C-3 | yes | setting used |
| C-4 | CiPreview | API | workflow_edited | boolean | yes | true when the text is an earlier hand edit |
| C-5 | CiExportInput (export and zip) | API | repo_id | string (uuid) | yes | imported repository |
| C-5 | CiExportInput | API | reopened | boolean | yes | setting to save |
| C-5 | CiExportInput | API | post_as | as in C-3 | yes | setting to save |
| C-5 | CiExportInput | API | workflow | string, 1–65 536 characters | yes | workflow text to ship, as left in the editor |
| C-6 | CiExport | API | result | `created` \| `updated` \| `unchanged` | yes | new PR, commit added to the open PR, or nothing to change |
| C-6 | CiExport | API | pr_url | string \| null | yes | null only for `unchanged` without an open PR |
| C-6 | CiExport | API | installation | C-7 | yes | saved installation |
| C-7 | CiInstallation | API | id | string (uuid) | yes | installation id |
| C-7 | CiInstallation | API | agent_id | string (uuid) | yes | exported agent |
| C-7 | CiInstallation | API | repo_id | string (uuid) | yes | target repository |
| C-7 | CiInstallation | API | repo | string | yes | `owner/name` |
| C-7 | CiInstallation | API | slug | string | yes | file name of the manifest |
| C-7 | CiInstallation | API | agent_version | integer | yes | version of the last export |
| C-7 | CiInstallation | API | outdated | boolean | yes | AC-14 |
| C-7 | CiInstallation | API | pr_url | string \| null | yes | PR of the last export |
| C-7 | CiInstallation | API | installed_at | string (ISO 8601) | yes | first export |
| C-7 | CiInstallation | API | updated_at | string (ISO 8601) | yes | last export |
| C-7 | CiInstallation | API | last_run | `{ status, ran_at, github_url }` of C-8 \| null | yes | newest row of this repository that belongs to this agent or to no agent |
| C-8 | CiRun | API | id | string (uuid) | yes | row id |
| C-8 | CiRun | API | repo | string | yes | `owner/name` |
| C-8 | CiRun | API | pr_number | integer \| null | yes | null when GitHub names no PR |
| C-8 | CiRun | API | agent_id | string (uuid) \| null | yes | null without an installation, or for a row of a whole workflow run |
| C-8 | CiRun | API | agent | string \| null | yes | name from the result file; null for a row of a whole workflow run |
| C-8 | CiRun | API | status | `running` \| `succeeded` \| `failed` \| `skipped` | yes | `succeeded` = the agent delivered a review, whatever its verdict |
| C-8 | CiRun | API | reason | `agent_failed` \| `no_result` \| `invalid_result` \| `cancelled` \| null | yes | set only for `failed` |
| C-8 | CiRun | API | verdict | as in C-2 | yes | null unless `succeeded` |
| C-8 | CiRun | API | findings_count | integer \| null | yes | as in C-2 |
| C-8 | CiRun | API | cost_usd | number \| null | yes | as in C-2 |
| C-8 | CiRun | API | duration_ms | integer \| null | yes | as in C-2 |
| C-8 | CiRun | API | ran_at | string (ISO 8601) | yes | start of the workflow run |
| C-8 | CiRun | API | github_url | string | yes | the run on GitHub |
| C-8 | CiRun | API | commit_sha | string | yes | head commit of the run |
| C-8 | CiRun | API | model | string \| null | yes | as in C-2 |
| C-8 | CiRun | API | agent_version | integer \| null | yes | as in C-2 |
| C-8 | CiRun | API | runner_version | string \| null | yes | as in C-2 |
| C-9 | CiRunList | API | runs | C-8[], at most 100 | yes | newest first; with `agent_id` (C-11) only the rows of that agent |
| C-9 | CiRunList | API | errors | array of `{ repo: string, code: string, message: string }` | yes | repositories the refresh could not read; `code` is one of the `github_*` codes |
| C-10 | Error codes (existing envelope `error.code`, `error.message`) | API | not_found | 404 | — | unknown or foreign agent or repository |
| C-10 | Error codes | API | validation_error | 422 | — | a body or id that fails the request schema |
| C-10 | Error codes | API | provider_not_supported | 409 | — | AC-8 |
| C-10 | Error codes | API | runner_not_built | 409 | — | AC-8 |
| C-10 | Error codes | API | github_token_missing | 409 | — | no token in the studio, or status 401 from GitHub |
| C-10 | Error codes | API | github_permission_missing | 403 | — | AC-13; the message names the permission |
| C-10 | Error codes | API | github_unavailable | 502 | — | timeout, network error, rate limit, 5xx, any other status |
| C-11 | CiRunsQuery (query of `GET /ci-runs`) | API | agent_id | string (uuid) | no | only rows whose `agent_id` (C-8) is this agent; without it, all rows |

The template fields `target`, `target_type`, `action`, `base`, `triggers` and the status `no_findings` are dropped: there is one target, the base is the repository's default branch, two triggers are fixed, and 0 findings is a count.

## Boundaries with feature A (Multi-Agent Review)
The rules are those of [SPEC-2026-12-15-multi-agent-review](2026-12-15-multi-agent-review.md), "Boundaries with feature B". Feature A merges first. Feature B works in its own worktree at the same time, then updates from `main`, resolves conflicts only in the shared files below, and repeats its checks.

| Owner | Directories and files |
|-------|-----------------------|
| B | `server/src/modules/ci/` (new), `server/src/db/schema/ci.ts`, contract `eval-ci.ts` in the server copy and then in the client copy |
| B | the GitHub port and its implementation: `server/src/vendor/shared/adapters.ts`, `server/src/adapters/github/octokit.ts` (its mock is a shared file, below) |
| B | `agent-runner/`. The array format of the result file changes here and in `eval-ci.ts` in the same phase |
| B | `client/src/app/ci-runs/` (new), the agent page `client/src/app/agents/[id]/` (CI tab, wizard, Config tab without "CI gate"), a new hook file for CI in `client/src/lib/hooks/`, `ExportWizardSteps` in `client/src/vendor/ui/`, `client/messages/en/ci.json`, `client/messages/en/agents.json` |
| B | tests of the above in `server/test/`, `agent-runner/src/` and next to the client code |
| A — B does not touch | `server/src/modules/multi-agent/`, `server/src/modules/pulls/`, `server/src/db/schema/runs.ts` (the field `source` exists); contracts `observability.ts`, `platform.ts`, `review-api.ts`; everything under `client/src/app/repos/`; `client/messages/en/runs.json`, `client/messages/en/prReview.json` |
| nobody | `reviewer-core/`, `mcp-server/` |

**The one exception in A's area:** `server/src/modules/reviews/` owns agent runs, so the write of a CI agent run (AC-19) goes there:
- one new file, `server/src/modules/reviews/repository/ci-run.repo.ts`, that stores one finished agent run with source `ci`;
- one new method at the end of the class in `server/src/modules/reviews/repository.ts` that calls it.

No existing line changes, and `run-executor.ts`, `service.ts`, `routes.ts` and `run.repo.ts` stay untouched. The run is stored already finished, so the start-up step that fails unfinished runs, the cancel route and the list of active runs never see it. An earlier attempt (AC-18) is removed with the existing delete operation.

| Shared file | Who changes what |
|-------------|------------------|
| `client/src/vendor/ui/nav.ts` | B adds CI Runs to the GLOBAL group after A is merged |
| `server/src/modules/index.ts` | B adds only its own import and entry |
| `server/src/platform/container.ts` | B adds only its own lines |
| `server/src/vendor/shared/`, `client/src/vendor/shared/` | B changes only `eval-ci.ts` (both copies) and `adapters.ts` (server copy) |
| `server/src/db/migrations/` | A generates its migration after `0016`. B may commit its own migration on its own branch. After B updates from the merged `main` with A, it deletes that migration's SQL file, its snapshot and its journal entry, takes `main` as it is, and generates the migration again on top of A's. Only this new one reaches `main`. The database of B's worktree is then created anew. Nobody edits a migration that is already in `main` |
| `server/src/adapters/mocks.ts` | B changes only `MockGitHubClient`. A does not touch the file and keeps its own stubs in its tests |
| `server/INSIGHTS.md`, `client/INSIGHTS.md` | both features only add lines at the end. On a conflict the lines of both stay |
| `docs/plans/` | plan numbers: A takes 018 and 019, B takes 020, 021 and 022 |
| `client/messages/en/shell.json`, `client/src/components/app-shell/helpers.ts` | no change: the label and the active key of CI Runs exist |

What B relies on after the merge of A: an agent run without a multi-agent run appears in no column and no run list of A; a CI run stored as `done` enters the agent's averages (AC-11 of that spec), and this is intended.

## Check commands
Before the merge of B, after the update from `main` with A, from the repository root of its worktree (`reviewer-core/node_modules` must exist). Failures that `main` already has on the same machine do not count.

| What | Command |
|------|---------|
| server types and tests (Docker for `*.it.test.ts`) | `pnpm -C server typecheck` · `pnpm -C server test` |
| eval pipeline of L06 still works | `pnpm -C server verify:l06` |
| runner types, tests and bundle | `pnpm -C agent-runner typecheck` · `pnpm -C agent-runner test` · `pnpm -C agent-runner build` |
| client types and tests | `pnpm -C client typecheck` · `pnpm -C client test` |
| reader of the shared contracts | `pnpm -C mcp-server typecheck` · `pnpm -C mcp-server test` |
| the boundary: prints nothing | `git diff --name-only main...HEAD -- reviewer-core mcp-server server/src/modules/multi-agent server/src/modules/pulls server/src/db/schema/runs.ts server/src/vendor/shared/contracts/observability.ts server/src/vendor/shared/contracts/platform.ts server/src/vendor/shared/contracts/review-api.ts client/src/app/repos client/messages/en/runs.json client/messages/en/prReview.json` |
| the exception: prints the two files named above | `git diff --name-only main...HEAD -- server/src/modules/reviews` |
| live check | see below |

Live check, on the fork of the demo repository (Actions enabled), after P3:
1. Export an agent. Read its PR: permissions, trigger, key, checkout. Its own run is green and skipped, and CI Runs shows `skipped`.
2. Add `OPENROUTER_API_KEY`, merge, open a test PR in the same repository with a CRITICAL problem and "Fail CI on: Critical" → a review on the PR, a red check, a row in CI Runs with the right repository, PR, commit and job link.
3. Make the check required in the repository settings → the merge is blocked.
4. Export a second agent → two reviews on the next PR and two rows.
5. Search the job log and the result file for both secrets → nothing.

- The two worktrees use different databases and ports, as in the spec of A.
- After B is merged: the GLOBAL group shows Multi-Agent Review and CI Runs, and both pages open.

## Inputs and provenance
| Input or output | Source | Provenance |
|-----------------|--------|------------|
| Manifest, skills | agent config and its active skills | `[reused: agents and skills]` |
| Workflow text | generator in the `ci` module, or the user's edit | `[deterministic: CI export]` |
| Runner files | built `agent-runner/dist` | `[reused: agent-runner]` |
| Findings, verdict in CI | review engine in the Actions job | `[new: 1 review per manifest per workflow run]`, paid with the key of the target repository (NFR-1) |
| CI run rows, reasons, outdated mark | workflow runs, result files, installations | `[deterministic: CI results]` |
| CI agent run | result item | `[reused: run history, source ci]` |
| "Fail CI on" | agent config | `[reused: agent field ci_fail_on]` |

## Untrusted inputs
- **U-1** PR title, description and diff — GitHub, read by the runner — go to the model only inside `wrapUntrusted`; no value of them reaches a `run:` text. Today the runner puts the title outside the block. — AC-1 (also AC-4)
- **U-2** Manifests, skills, runner and workflow changed by a PR — the PR author — the job uses the files of the base branch, warns, and does not review the change. Skill texts reach the model as untrusted blocks, as today. — AC-3 (also AC-4, AC-6)
- **U-3** Workflow runs and result files — GitHub; a person with write access can forge them (L-1) — checked by origin, size, schema, commit and PR, and never run. — AC-16 (also AC-17)
- **U-4** Workflow text and ids sent by the wizard — browser input — size-limited and checked by the API; the text is stored and committed, never run by the studio; an unknown id is "not found". — AC-9 (also C-5, C-10)
- **U-5** Agent name in a result file and error texts of GitHub — rendered as plain text. — AC-27 (also AC-13, NFR-5)

## Open questions
none — the user answered Q1 on 2026-12-15; see *Clarifications*.

## Clarifications
The user's decisions of 2026-12-15, quoted:
- 1 → «Ціль лише GitHub Actions. CircleCI, Jenkins і CLI не показуємо: генераторів для них немає.» → AC-21, Non-goals
- 2 → «Репозиторій — з імпортованих, за замовчуванням активний. Агента з provider, відмінним від openrouter, експортувати не можна: wizard пояснює чому, бо runner ходить лише в OpenRouter.» → AC-8, AC-21
- 3 → «В одному репо може бути кілька агентів. Runner виконує всі manifest з .devdigest/agents/, кожен публікує свій результат, devdigest-result.json — масив. Зараз runner падає, якщо manifest більше одного. Помилка одного агента не губить результатів інших, але job червоний.» → AC-1, AC-2, C-2
- 4 → «Preview: manifest, skills, порожній .devdigest/memory.jsonl (Memory у нас немає), workflow (редагується лише він) і файли runner без вмісту. Постачаємо весь agent-runner/dist, включно з package.json. Якщо dist не зібрано — зрозуміла помилка.» → AC-7, AC-8, AC-22
- 5 → «Install: один коміт у гілку devdigest/ci і PR; у базову гілку напряму не пишемо. Відкритий PR оновлюємо, а не дублюємо. Якщо гілка лишилася від змердженого PR, починаємо від свіжої бази. Запасний шлях — zip без PR і без запису інсталяції.» → AC-9, AC-10, AC-12, AC-24
- 6 → «Безпека workflow: лише pull_request (opened, synchronize, опційно reopened), ніколи pull_request_target чи коментарі; permissions: contents: read, pull-requests: write; для PR з fork job не виконується; actions — за повним commit SHA; OPENROUTER_API_KEY — лише в env кроку, що запускає runner; дані PR не підставляємо в run:; є timeout і concurrency на PR.» → AC-4, AC-5
- 7 → «.devdigest/ береться з базового коміту, а не з PR, щоб PR не міг підмінити власного рев'юера. Якщо в базі runner ще немає — пропуск з повідомленням. Якщо PR змінює .devdigest/ або workflow, рев'ю починається з попередження.» → AC-3, AC-4, AC-6
- 8 → «Результати студія забирає сама через API GitHub (pull), вхідного endpoint немає. Приймаємо лише артефакт прогону нашого workflow, події pull_request, цього репозиторію, не з fork (fork може підмінити workflow і завантажити підроблений результат), зі збігом commit SHA, валідною схемою й обмеженим розміром. Один прогін не дублюється. Завершений прогін без валідного артефакту видно як failed з посиланням.» → AC-15…AC-18
- 9 → «Артефакт доповнюємо: commit SHA, модель, версія агента, версія runner, verdict. Секретів і тексту знахідок у ньому немає, лише лічильники.» → C-2, NFR-2
- 10 → «CI Runs (GLOBAL, /ci-runs): час, репозиторій, PR, агент, verdict, знахідки, вартість, тривалість, статус, посилання на job. Оновлення при відкритті, кнопкою Refresh і періодично, поки є незавершений прогін. Без фільтрів.» → AC-27, AC-28
- 11 → «Вкладка CI агента: інсталяції зі статусом останнього прогону й версією, Add to CI, Update CI config, позначка «конфіг у репо застарів», Fail CI on (never / critical / warning / any) з поясненням, що новий поріг діє після Update CI config і мержу PR.» → AC-14, AC-25, AC-26
- 12 → «Секрети: wizard показує, які потрібні, і дає посилання на налаштування репозиторію. Чи заданий ключ, не стверджуємо (у макеті бейдж «not set» — відхилення).» → AC-23
- 13 → «Прогін CI записується як agent run із source = ci і не потрапляє в Multi-Agent Review.» → AC-19
- 14 → «Помилка прав GitHub-токена називає, якого дозволу бракує (для файлів у .github/workflows потрібен окремий дозвіл workflows).» → AC-13, AC-20
- Non-goals → «GitHub App, webhooks, marketplace action, автоматичний мерж і налаштування ruleset, видалення інсталяції, вміст Memory, Multi-Agent Review і PR-стрічка, зміни reviewer-core.» → Non-goals
- Boundaries → «B працює паралельно з A у своєму worktree і мержиться другою. Єдиний виняток у каталозі A (modules/reviews) — запис CI-прогону; опиши його так, щоб конфлікт був мінімальним. Оскільки runner зараз пише об'єкт, а не масив, зміну формату артефакту роблять і runner, і студія у фічі B.» → Boundaries

The user's review of 2026-12-15, quoted:
- Q1: 28 ACs — how many plans? → «Q1: A — три плани (P1 runner і експорт, P2 результати, P3 екрани).» → Phases
- Approval → «Спеку B перевірив.» «D1–D20 приймаю.» «B: Status: approved» → Status, D1…D20 below
- "CI gate" → «Ти правий щодо «CI gate»: мій факт був хибний, D16 лишаємо.» The level was already in the UI, on the Config tab → AC-26, D16
- History on the CI tab → «Лаба вимагає «інсталяції, версію workflow, історію й налаштування Fail CI on». Додай в AC-25: під інсталяціями — 10 останніх CI-прогонів цього агента тією ж таблицею, що й CI Runs, без колонки agent, і посилання «All CI runs» на /ci-runs; без прогонів — «No CI runs yet». Дані — GET /ci-runs з необов'язковим agent_id (лише рядки цього агента).» → AC-25, EC-18, C-9, C-11, Non-goals
- Commit in CI Runs → «у колонці PR показуй також короткий commit SHA.» → AC-27
- Migrations → «B може закомітити свою міграцію у власній гілці. Після оновлення від main з A вона видаляє її файл, snapshot і запис у журналі, бере main як є і генерує міграцію заново поверх міграції A. У main потрапляє лише ця, нова. Базу worktree B після цього створюємо заново. Жодну міграцію, яка вже є в main, ніхто не редагує.» → Boundaries; it replaces the earlier rule that B commits no migration before the merge of A
- Shared files → «server/src/adapters/mocks.ts — B змінює лише MockGitHubClient; A файл не чіпає, свої заглушки тримає в тестах; server/INSIGHTS.md і client/INSIGHTS.md — обидві лише дописують рядки в кінець; при конфлікті лишаємо рядки обох; номери планів: A — 018 і 019, B — 020, 021, 022.» → Boundaries

The user's decisions of 2026-12-16, while planning P1, quoted:
- Other GitHub statuses → «в AC-13 третій пункт — таймаут, мережа, rate limit, 5xx «або будь-який інший статус» → github_unavailable з причиною» → AC-13, C-10
- Diff size limit → «нове обмеження L-7: GitHub не віддає diff понад 20 000 рядків, тож на такому PR усі агенти `failed` (зокрема на PR оновлення з дуже зміненим runner)» → L-7

The user's decisions of 2026-12-16, while planning P2, quoted:
- PR number of a result file → «порівнюємо лише з PR, чий head-коміт дорівнює коміту прогону» → AC-16
- Two items with one slug → «весь файл invalid_result»; «два елементи з однаковим slug — файл не приймається» → AC-16, AC-17
- Stale `running` runs → «якщо в базі є незавершений прогін (running), якого немає у щойно прочитаному списку, а його id менший за найбільший id у списку, студія прибирає його рядок-заглушку: так, ніби вона цього прогону не бачила. Причина: рядок не застрягає, CI Runs не опитує GitHub вічно, додаткових запитів немає, і ми не стверджуємо, чим прогін закінчився. Прогін, новіший за весь список, не чіпаємо (інший refresh міг щойно його зберегти). Завершені рядки не видаляємо ніколи.» → AC-15. A new attempt still replaces the rows of the earlier one (AC-18)
- One unreadable artifact → «якщо не прочитався список прогонів — для репозиторію нічого не змінюємо, як у плані. Якщо не прочитався один артефакт — прогони, які прочиталися, зберігаємо; цей прогін лишаємо як був (running або без рядка), репозиторій потрапляє в errors, наступний refresh пробує його знову. Один зламаний артефакт не має блокувати решту.» → AC-20

The user's decision of 2026-12-17, while planning P3, quoted:
- Failed refresh on the CI tab → «показувати причину на вкладці. Текст для AC-25 і Verify затверджую дослівно» → AC-25

The user's decision of 2026-12-17, after the self-review of the branch, quoted:
- Negative numbers in a result file → «cost_usd і duration_ms ≥ 0: обидві копії контракту та рядок C-2 у спеці (затверджую)» → C-2

Derived by spec-creator on 2026-12-15, not in the user's list; accepted by the user:
- D1 A skipped run uploads an empty result file and is shown as `skipped`. This keeps decision 7 (skip) and decision 8 (no valid artifact = failed) both true → AC-6, AC-15.
- D2 A new push cancels the unfinished run of the PR; that run is `failed` with the reason `cancelled` → AC-4, AC-17.
- D3 "Base commit" is the current commit of the PR's base branch, not the base SHA in the event, which can be older: otherwise a PR opened before the installation would be skipped until it is recreated → AC-4.
- D4 A PR with only DevDigest or workflow files costs no model call and gets the verdict `comment`. The warning covers every file in `.github/workflows/`, because the runner already leaves all of them out of the review → AC-3.
- D5 The result file also gets `slug` and `status`, `version` becomes `runner_version`, and the manifest gets `version`. The file holds no error text; the cause is in the job log → C-1, C-2, NFR-2.
- D6 The slug is fixed at the first export; equal names get a suffix; a name without Latin letters or digits becomes `agent` → AC-10, EC-9.
- D7 A closed, unmerged PR is treated like a merged one. An export without changes makes no commit and no PR → AC-10.
- D8 The workflow is shared by all agents of a repository: a new export starts from the settings and the hand edit of the newest one → AC-11, AC-23.
- D9 Preview comes before Configure in the design, so a hand edit and the settings can clash: the edit wins, the settings become read-only, and "Reset to generated" drops the edit → AC-23.
- D10 The PR goes to the default branch of the imported repository. `opened` and `synchronize` cannot be switched off; `reopened` is off by default → AC-9, AC-23.
- D11 "Outdated" compares the manifest and the skill texts with the last export. The agent version alone is not enough: a changed skill does not raise it → AC-14.
- D12 A CI agent run has no link to the PR, so the PR page and the PR list do not change. The PR number is in CI Runs → AC-19.
- D13 A running or failed workflow run is one row without an agent, because the agents are known only from the result file → AC-15, AC-17.
- D14 A red check because of findings is `succeeded` with the verdict "Changes requested" → AC-15, EC-16.
- D15 A run started again on GitHub replaces its earlier attempt → AC-18.
- D16 "Fail CI on" moves from the Config tab, where it exists as "CI gate", to the CI tab. In both places, an old value in the Config form would overwrite the new one → AC-26.
- D17 "Update CI config" opens the same wizard for one exported repository. Opening the CI tab also requests a refresh. The badge says "Exported to n repos" → AC-25.
- D18 The PR title moves into the untrusted block of the runner's prompt → AC-1, U-1.
- D19 When GitHub does not say which permission is missing for the commit, the message names both → AC-13.
- D20 Numbers: 15-minute job limit, 50 runs per repository, 256 KB result file, 65 536 characters of workflow, 100 rows, refresh every 30 s → AC-4, AC-15, AC-16, C-5, AC-27, AC-28.

## Traceability
| ID | User story | Goal | Edge cases | Verify level |
|----|------------|------|------------|--------------|
| AC-1 | US-2 | G2 | EC-16 | unit |
| AC-2 | US-2 | G2 | EC-7, EC-8 | unit |
| AC-3 | US-3 | G3 | EC-3 | unit |
| AC-4 | US-3 | G3 | EC-6 | unit |
| AC-5 | US-3 | G3 | EC-2 | unit, integration |
| AC-6 | US-3 | G3 | EC-4 | unit, integration |
| AC-7 | US-1 | G1 | EC-12 | integration |
| AC-8 | US-1 | G1 | — | integration |
| AC-9 | US-1 | G1 | — | integration |
| AC-10 | US-5 | G1 | EC-1, EC-9 | integration |
| AC-11 | US-5 | G1 | EC-10 | integration |
| AC-12 | US-1 | G1 | — | integration |
| AC-13 | US-1 | G1 | — | integration |
| AC-14 | US-5 | G5 | — | integration |
| AC-15 | US-4 | G4 | EC-8, EC-16 | integration |
| AC-16 | US-4 | G4 | — | integration |
| AC-17 | US-4 | G4 | EC-5, EC-6, EC-14 | integration |
| AC-18 | US-4 | G4 | EC-7, EC-15 | integration |
| AC-19 | US-4 | G4 | EC-11, EC-17 | integration |
| AC-20 | US-4 | G4 | — | integration |
| AC-21 | US-1 | G1 | — | unit, manual (UI, with a record) |
| AC-22 | US-1 | G1 | — | unit, manual (UI, with a record) |
| AC-23 | US-1 | G1 | EC-10 | unit, manual (UI, with a record) |
| AC-24 | US-1 | G1 | EC-15 | unit, manual (UI, with a record) |
| AC-25 | US-4, US-5 | G4, G5 | EC-18 | unit, integration, manual (UI, with a record) |
| AC-26 | US-5 | G5 | — | unit |
| AC-27 | US-4 | G4 | EC-13 | unit, manual (UI, with a record) |
| AC-28 | US-4 | G4 | — | unit |
| NFR-1 | — | G2 | — | unit, integration |
| NFR-2 | — | G3 | — | unit, integration |
| NFR-3 | — | G4 | — | unit, integration |
| NFR-4 | — | G4 | — | integration |
| NFR-5 | — | G4 | — | unit |
| NFR-6 | — | G1 | — | unit |
| C-1 | US-1 | G1 | EC-12 | unit (file, field by field, read by the runner) |
| C-2 | US-2 | G2 | EC-8 | unit (file, field by field) |
| C-3 | US-1 | G1 | — | integration (contract, field by field) |
| C-4 | US-1 | G1 | — | integration (contract, field by field) |
| C-5 | US-1 | G1 | — | integration (contract, field by field) |
| C-6 | US-1 | G1 | — | integration (contract, field by field) |
| C-7 | US-5 | G5 | — | integration (contract, field by field) |
| C-8 | US-4 | G4 | EC-13 | integration (contract, field by field) |
| C-9 | US-4 | G4 | — | integration (contract, field by field) |
| C-10 | US-1 | G1 | — | integration (contract, field by field) |
| C-11 | US-4 | G4 | — | integration (contract, via AC-25) |
| U-1 | US-3 | G3 | — | via AC-1 |
| U-2 | US-3 | G3 | EC-3 | via AC-3 |
| U-3 | US-4 | G4 | EC-5 | via AC-16 |
| U-4 | US-1 | G1 | — | via AC-9 |
| U-5 | US-4 | G4 | — | via AC-27 |

Plans and tests cite `AC-n` / `NFR-n` / `C-n` / `U-n`; the plan header names this Spec ID. The plan's §13 maps every AC, NFR, C and U to tasks and tests, and the main session fills its Commit column after the commit.
