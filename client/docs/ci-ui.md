# Export to CI UI (client)

The screens that export an agent to a GitHub repository and show what its CI runs did. What the export writes, how the workflow is protected, the secret, and how to make the check required are in [export-to-ci.md](../../server/docs/export-to-ci.md); this page covers only the UI. Requirements and design frames are in the spec: [specs/2026-12-15-export-to-ci.md](../../specs/2026-12-15-export-to-ci.md).

## Where it appears

| Place | Component | What it does |
|-------|-----------|--------------|
| Agent editor, CI tab | `CiTab` | Where the agent is exported, "Fail CI on", the agent's run history; opens the wizard |
| Opened from the CI tab | `ExportWizard` | The four steps, in a modal |
| `/ci-runs` (sidebar item "CI Runs") | `CiRunsView` | The 100 newest CI runs of the workspace |

The tables are one component, `CiRunsTable`, shared by the tab (without the agent column) and the page. `CiRunStatusBadge`, `CiRefreshErrors` and `GithubLink` are shared too.

## Export wizard

Opened by **Add to CI** or **Add repository** (every imported repository; the active one is picked) and by **Update CI config** (only the repositories already exported; the first outdated one is picked). The modal cannot be closed or left while Install runs.

| Step | What the user does | Continue is enabled when |
|------|--------------------|--------------------------|
| Target | GitHub Actions is the only target. Picks the repository. An agent that is not on OpenRouter gets a notice and cannot go on | A repository is picked and the provider is OpenRouter |
| Preview | Lists every file; shows the text of the chosen one. Only the workflow is editable, runner files show their size | The preview loaded and the workflow text is valid |
| Configure | Adds the `reopened` trigger, chooses how results are posted (GitHub review, PR comment, none), sees which secrets are expected with a link to the repository's Actions secrets, and a note on blocking merges | The same as Preview |
| Install | Chooses "Open a PR with these files" or "Download as a zip", presses Install | The button is Install; there is no Continue |

- **Result.** A PR shows `created`, `updated` or `unchanged` with a View PR link and a reminder that reviews start after the merge and the key is added. A zip is saved from a Blob and named after the slug in the manifest path. A failure stays on the step with the inputs and both cards, and the error text from the API in place.
- **Settings are shared.** A note says they apply to every DevDigest agent in the repository.
- **Empty or too long workflow.** Continue is disabled for a workflow that is empty (only spaces counts as empty) or longer than 65 536 characters, the limit of the API. The Preview step then shows the reason, with the count and the limit, next to **Reset to generated**.
- **Hand-edited workflow.** When the text differs from the generated one, or the server says an earlier export was edited, the Configure controls are read-only with a note and Reset. Reset drops the text, and the API generates it again from the settings.

## State

Everything lives in `useExportWizard` and `useInstall` while the wizard is open; nothing goes to the URL, local storage or another hook.

- **Drafts per repository.** A draft holds the settings and the workflow text the user changed, `null` for what was not touched. Switching the repository shows that repository's draft. Closing the wizard drops all drafts.
- **Preview request.** Settings go with it only once the user has chosen them; before that the API answers with those of the newest export of the repository. Changing a setting writes both settings and drops the text, so the workflow is generated again.
- **Install lock.** A ref blocks a second click while a request runs; a new request clears the outcome of the one before.

## CI tab

- **Installations.** One row per repository: outdated mark, version, PR link, last run with its status, time and job link. An empty list shows "Not deployed to CI yet".
- **Fail CI on.** `FailOnSelect` saves at once (`PUT /agents/:id`). The shown value is the one being saved, else the stored one, so a failed save shows the stored level and an error. A note says it takes effect in a repository only after Update CI config and the merge.
- **Run history.** The agent's 10 newest runs and a link to `/ci-runs`.

## Refresh

`useCiRefresh` posts `/ci-runs/refresh`, which reads GitHub and stores the runs.

- **When.** On opening, on the Refresh button of `/ci-runs`, and on that page every 30 s while a row is `running`. The CI tab refreshes once on opening and never polls.
- **One at a time.** A ref lock ignores a call while one runs (StrictMode, a double click); the next timer starts only after the request ends.
- **Errors.** The outcome of the last refresh stays on screen while the next one runs: one line per repository, or the message of a failed request. The stored rows stay too. The tab shows only the errors of the repositories the agent is exported to. All API text is rendered as plain text.

## Query keys

| Key | Read by | Notes |
|-----|---------|-------|
| `["ci-runs", "all"]` or `["ci-runs", agentId]` | `useCiRuns` | `staleTime: 0`, no retry |
| `["ci-installations", agentId]` | `useCiInstallations` | `staleTime: 0`, no retry |
| `["ci-preview", agentId, input]` | `useCiPreview` | A POST used as a query; `staleTime: Infinity`, `gcTime: 0` |

| Action | Writes or invalidates |
|--------|-----------------------|
| Refresh | Sets `["ci-runs", "all"]` from the answer; invalidates the runs of single agents and every `ci-installations` |
| Export to a PR | `["ci-installations", agentId]` |
| Zip | Nothing |
| Save "Fail CI on" | Sets `["agent", agentId]`; invalidates `["agents"]` and `["ci-installations", agentId]` |

## Limits and known gaps

- Links go only to `https://github.com/`: `GithubLink` renders the fallback (a dash or plain text) for any other address, an empty one or `javascript:`.
- The page shows the 100 newest rows and the tab the 10 newest; there is no paging or filter.
- The CI tab does not poll, so a run in progress shows its state only after the next refresh.
- The wizard cannot say whether `OPENROUTER_API_KEY` is set; the studio never reads it.
- The wizard offers GitHub Actions only.
- `WORKFLOW_MAX_LENGTH` in the wizard's `constants.ts` repeats the limit of the API contract, because a value import from `@devdigest/shared` breaks the Next page.

## Code map

| Path | Role |
|------|------|
| `src/lib/hooks/ci.ts` | Reads, refresh, preview, export, zip, "Fail CI on"; not re-exported from `hooks/index.ts` |
| `src/app/agents/[id]/_components/ExportWizard/` | The wizard, its hooks and the four step folders |
| `src/app/agents/[id]/_components/AgentEditor/_components/CiTab/` | The tab, `FailOnSelect`, `InstallationRow`, `RunHistory` |
| `src/app/ci-runs/` | The `/ci-runs` page and `CiRunsView` |
| `src/components/CiRunsTable`, `CiRunStatusBadge`, `CiRefreshErrors`, `GithubLink` | Shared pieces |
| `messages/en/ci.json` | All strings of these screens |
