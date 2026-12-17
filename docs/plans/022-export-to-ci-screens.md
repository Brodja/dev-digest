# Plan 022 — Export to CI, P3: wizard, CI tab, CI Runs (screens)
Status: approved · Date: 2026-12-17 · Mode: single-agent · Branch: feat/export-to-ci
Spec: SPEC-2026-12-15-export-to-ci · Path: [specs/2026-12-15-export-to-ci.md](../../specs/2026-12-15-export-to-ci.md) · Spec status at planning: approved (2026-12-15; AC-25 changed 2026-12-17)

## 1. Goal
The author exports an agent to a repository in a four-step wizard, sees on the agent's CI tab where it is installed, what is outdated and how it ran, and reads all CI runs on `/ci-runs`. Client only, on the API of Plans 020 and 021.

## 2. Acceptance criteria (from the spec)
- **AC-21** wizard, step Target; **AC-22** step Preview; **AC-23** step Configure; **AC-24** step Install, PR or zip
- **AC-25** CI tab: installations, history, refresh and its errors; **AC-26** "Fail CI on" moves from Config to the CI tab
- **AC-27** sidebar item and the CI Runs table; **AC-28** stored rows at once, refresh on open, by button, every 30 s while `running`
- **NFR-5** plain text, links only to GitHub; **NFR-6** strings from the message files
- **U-5** agent name of a result file, GitHub error texts → AC-27

## 3. Out of scope
- The spec's non-goals.
- **Plan 020 (P1) and Plan 021 (P2), in the code:** AC-1…AC-20, NFR-1…NFR-4, C-1…C-11, U-1…U-4. The integration check inside AC-25 is H14 of Plan 021. No server, contract, migration or dependency change here.
- Not built, because no AC asks for it: polling on the CI tab (one refresh per opening), a warning about unsaved Config edits.

## 4. Context
`AP/` = `client/src/app/agents/[id]/_components/`; `AE/` = `client/src/app/agents/[id]/_components/AgentEditor/`; `CO/` = `client/src/components/`; `HK/` = `client/src/lib/hooks/`.

- **API as built:** `server/src/modules/ci/routes.ts:33-85`, types in `client/src/vendor/shared/contracts/eval-ci.ts:118-237`. The refresh answers with the list of `GET /ci-runs` without `agent_id`, plus `errors` for **every** repository of the workspace (`service.ts:271-297`). `github_url` and `commit_sha` can be `''` (`:134-135`).
- **Zip name.** The API sends it in `content-disposition`, but CORS exposes no header (`server/src/app.ts:112`), so the browser cannot read it. The client builds the same name, `devdigest-ci-<slug>.zip` (`service.ts:248`), from the path of the manifest.
- **`api.ts:21-63`** always reads JSON; its error handling must serve the zip too.
- **Errors.** Mutation errors are toasted globally unless `meta: LOCAL_ERROR_TOAST`; queries only with status 0 or 5xx (`client/src/lib/providers.tsx:36-47`). Query default `retry: 1`, `staleTime` 30 s (`:28-29`).
- **StrictMode is on** (`client/next.config.mjs:34`): an effect on mount runs twice, so a plain "refresh on open" sends two POSTs. A mutation started there is observed again after the second mount (`@tanstack/query-core/src/mutationObserver.ts:131-137`).
- **The editor is not keyed by agent** (`client/src/app/agents/[id]/page.tsx:118`): for a cached agent only the prop changes.
- **PUT /agents/:id** takes a body with only `ci_fail_on` (`server/src/modules/agents/routes.ts:57,109`) and raises the version (`agents/helpers.ts:87`).
- **Design system:** `Modal` closes on its x and on the backdrop only when it gets `onClose` (`client/src/vendor/ui/kit/Modal.tsx:22,58`). `SelectInput` has no `disabled`. `a` has no colour and no underline (`client/src/vendor/ui/styles.css:214-217`), and `MonoLink` is grey, so a link needs its own style. `Badge` never wraps (`primitives/Badge.tsx:38`).
- **Modal precedent:** `CO/EvalCaseModal/EvalCaseModal.tsx:64-87`: a portal on `body`, focus on open, keys stopped before the global shortcuts, Escape closes.
- **Ready wiring:** `activeKeyFor` (`CO/app-shell/helpers.ts:38`), `shell.json:28`, `agents.json:52` (tab label). The command palette reads `NAV`.
- **Existing tests, by Grep.** Only `client/src/vendor/ui/shell/Sidebar.multiagent.test.tsx:21` breaks. No test and no component reads `ci.json` or "CI gate"; `AgentEditor.test.tsx` and `AgentEditor.evals.test.tsx` compare the tabs by relative order and never open the CI tab.
- INSIGHTS, client: 2026-11-21 (only `import type` from `@devdigest/shared`: a value import breaks the Next page while tests pass) · 2026-11-26 (MutationCache toasts; ConfigTab stays mounted) · 2026-11-30 (`@/` through bracket folders) · 2026-12-03 (a number in a message: only `#` and `{n, number}` are formatted) · 2026-12-05 (a missing namespace fails when `useTranslations` is called) · 2026-12-10 (a failed repeated read keeps `data`: show the error only without data) · 2026-12-16 (a local error needs a place that is always mounted).

## 5. Architecture fit
| Module / folder | Client layer | Change |
|---|---|---|
| `client/src/lib/api.ts`, `client/src/lib/github-urls.ts` | lib | file download; GitHub-only links |
| `HK/ci.ts` *new*, `HK/agents.ts` | lib, server calls | CI reads, refresh, export, zip, level |
| `CO/GithubLink/`, `CO/CiRunStatusBadge/`, `CO/CiRunsTable/`, `CO/CiRefreshErrors/` *new* | shared components | used by `/ci-runs` and `/agents/[id]` |
| `client/src/app/ci-runs/` *new* | new route | CI Runs page |
| `AP/ExportWizard/` *new* | agent route, sibling of the editor | the wizard with its four steps |
| `AE/_components/CiTab/` *new*, `AE/_components/ConfigTab/` | agent route | the tab; Config without "CI gate" |
| `client/src/vendor/ui/nav.ts` | design system | one item |

The wizard is a route sibling, because it has children of its own (`frontend-architecture`, component-organization.md, *Stop conditions*).

## 6. Contracts & data
No contract change. Types come from `@devdigest/shared` with `import type`.

```ts
// client/src/lib/api.ts
api.download(path: string, body: unknown): Promise<Blob>        // POST; the same ApiError as the JSON calls
// client/src/lib/github-urls.ts
safeGithubUrl(url: string | null): string | null                // the url when it starts with "https://github.com/", else null
githubSecretsUrl(repoFullName: string): string                  // https://github.com/<owner>/<repo>/settings/secrets/actions
// HK/ci.ts; every read: retry false, staleTime 0
CI_RUNS_KEY = ["ci-runs"]; CI_INSTALLATIONS_KEY = ["ci-installations"]
useCiRuns(agentId?: string)          // [...CI_RUNS_KEY, agentId ?? "all"], GET /ci-runs[?agent_id=]
useCiInstallations(agentId: string)  // [...CI_INSTALLATIONS_KEY, agentId]
useCiRefresh(poll: boolean): { refresh(): void; busy: boolean; errors: CiRunList["errors"]; failure: string | null }
useCiPreview(agentId: string, input: CiPreviewInput, enabled: boolean)   // ["ci-preview", agentId, input]
useCiExport(agentId: string)         // mutation CiExportInput -> CiExport
useCiZip(agentId: string)            // mutation CiExportInput -> Blob
useSetCiFailOn(agentId: string)      // mutation CiFailOn -> Agent
// shared components
GithubLink { href: string | null; children; fallback?: ReactNode }       // no safe href -> the fallback
CiRunStatusBadge { status: CiRunStatus }
CiRunsTable { runs: CiRun[]; showAgent?: boolean }                       // default true
CiRefreshErrors { errors: CiRunList["errors"]; failure: string | null }  // nothing to show -> null
// AP/ExportWizard
WizardStart { repos: { id: string; name: string }[] | null; initialRepoId: string | null }   // repos null = all imported
ExportWizard { agent: Agent; start: WizardStart; onClose(): void }
RepoDraft { settings: { reopened: boolean; post_as: CiPostAs } | null; workflow: string | null }
```

**Refresh (`useCiRefresh`).** One ref lock: a call while one is running does nothing, so StrictMode and a double click send one POST. It calls `refresh()` on mount. While `poll` is true and nothing runs, a 30 s timer calls it again; the timer starts anew after each answer, a failed one too, and is cleared on unmount. Success: cancel the running read of `"all"`, put the returned rows there, then invalidate the agents' run lists and `CI_INSTALLATIONS_KEY` without waiting for them. `errors` and `failure` hold the last outcome and stay on the screen during the next refresh. `meta: LOCAL_ERROR_TOAST`.

**Wizard state.** It lives in `useExportWizard` while the wizard is open; nothing is stored elsewhere.

| Value | Source |
|---|---|
| step | 0 Target, 1 Preview, 2 Configure, 3 Install |
| repository | the user's pick, else `initialRepoId`, else the active repository, else the first |
| draft (settings, workflow text) | **per repository**; both null at first |
| preview request | `repo_id`, plus both settings once `settings` is not null (so the first one returns the settings of AC-11) |
| shown settings | the draft's, else those of the preview |
| workflow text | the draft's, else that of the preview |
| edited by hand | the preview says `workflow_edited`, or the text differs from the preview's |

- The preview is read from step 1 on, with `staleTime: Infinity` and `gcTime: 0`: the text never changes under the user, and the next opening reads anew.
- A changed setting writes both settings into the draft and drops its text → a new generated workflow.
- "Reset to generated" writes the shown settings into the draft and drops its text → the API generates the text, also when the edit came from an earlier export.
- Continue: step 0 needs a repository and the provider `openrouter`; steps 1 and 2 need a successful preview for the current request.
- Install body (C-5): `repo_id`, the shown settings, the shown workflow text.

**Widths at 1440 px.** Sidebar 264, page scrollbar 10. `/ci-runs`: padding 32 + 32 → 1102 px, 1100 inside the border. CI tab: agent list 280, padding 28 + 28 → 830 px, 828 inside. `table-layout: fixed`, `width: 100%`, the widths from `<col>`, cell padding 8.

| px | time | repository | PR | agent | verdict | findings | cost | duration | status | job | fixed | left for the rest |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| page | 132 | rest | 72 | rest | 140 | 72 | 78 | 72 | 140 | 76 | 782 | 318 = 2 × 159 |
| tab | 88 | rest | 72 | none | 140 | 72 | 78 | 72 | 116 | 76 | 714 | 114 |

`min-width` 1000 (page) and 814 (tab): in a narrower window only the table scrolls (`overflow-x: auto` on its frame). Date, clock time, status, verdict, "View job" never break (`nowrap`); date and time may stand on two lines. Repository and agent wrap anywhere; reasons wrap between words. Badge "succeeded" ≈ 94 px + 16 = 110 < 116.

**Messages, `client/messages/en/ci.json`** (T1 writes all; later tasks only read).
- Remove: `runs.autoRefresh`, `runs.filters`, `runs.table`, `runs.view`, `runs.status` (both rewritten below), the whole old `ciTab`, the whole `publishDialog`; in `exportWizard`: `thisAgent`, `circle*`, `jenkins*`, `cli*` of `targets`, `repoHint`, `repoPlaceholder`, `generating`, `blockMergeTitle`, `blockMergeDesc`, `ownerRepo`, `secretNote`.
- `runs`, add: loadError "Couldn't load the CI runs", refreshFailed "Couldn't refresh from GitHub: {message}", refreshError "{repo} — {message}", prNumber "#{number}", viewJob "View job", skippedNote "Not installed on the base branch", unknown "—"; `table`: time "Time", repository "Repository", pr "PR", agent "Agent", verdict "Verdict", findings "Findings", cost "Cost", duration "Duration", status "Status", job "Job"; `status`: running "running", succeeded "succeeded", failed "failed", skipped "skipped"; `reason`: agent_failed "The agent could not finish its review", no_result "No result file", invalid_result "The result file is not valid", cancelled "The run was cancelled"; `verdict`: request_changes "Changes requested", approve "Approved", comment "Commented"
- `ciTab`, new: heading "CI deployment", exported "Exported to {count, plural, one {# repo} other {# repos}}", update "Update CI config", add "Add to CI", addRepository "Add repository", empty "Not deployed to CI yet", version "v{version}", viewPr "View PR", noRuns "No runs yet", outdated "Config in the repo is outdated", loadError "Couldn't load the installations", history "Run history", allRuns "All CI runs"; `failOn`: label "Fail CI on", note "Takes effect in a repository after Update CI config and after its PR is merged.", error "Couldn't save the level: {message}", never "Never", critical "Critical", warning "Warning", any "Any"
- `exportWizard`, add: noRepo "Connect a repository first", reposError "Couldn't load the repositories", providerBlocked "This agent uses {provider}. The CI runner calls OpenRouter only. Pick an OpenRouter model on the Config tab to export it.", previewError "Couldn't build the files", fileSize "{bytes, number} bytes", emptyFile "Empty file", secretsLabel "Secrets expected", openrouterSecret "Your OpenRouter key — same BYO key from L06", githubSecret "Auto-provided by Actions", secretsNote "Add these to your repo's Actions secrets before the workflow runs.", secretsLink "Open Actions secrets", sharedNote "These settings apply to every DevDigest agent in this repository", blockNote "To block merges: set <b>Fail CI on</b> (CI tab) so the run exits non-zero, then add a <b>required status check</b> in the repo's GitHub branch protection. No GitHub App needed.", lockedNote "The workflow was edited by hand, so these settings are read-only.", reset "Reset to generated", zipTitle "Download as a zip", zipHint "add them manually", zipDone "Downloaded {name}", created "Opened a PR in {repo}", updated "Updated the open PR in {repo}", unchanged "Already up to date", viewPr "View PR", reminder "Reviews start when the PR is merged and OPENROUTER_API_KEY is added to the repository's Actions secrets.", close "Close"

Identifiers are constants, not messages: `pull_request:opened`, `OPENROUTER_API_KEY`, `GITHUB_TOKEN`.

## 7. Data flow
The spec's "Export an agent to CI and read its results" diagram holds. Client side: page or tab → `HK/ci.ts` → `client/src/lib/api.ts`.

## 8. Tasks
#### T1 — Hooks, file download, GitHub links, messages
- **Surface:** client · **AC:** AC-22, AC-24, AC-25, AC-26, AC-27, AC-28, NFR-5, NFR-6
- **Owns:** `HK/ci.ts` *new*, `client/src/lib/api.ts`, `client/src/lib/github-urls.ts`, `client/messages/en/ci.json`
- **Depends on:** —
- **Skills:** frontend-architecture, react-best-practices, security
- **INSIGHTS:** client 2026-11-21 (`import type`), 2026-11-26 (`LOCAL_ERROR_TOAST`)
- **Steps:**
  1. `api.ts`: move the request and the error handling of `apiFetch` (`:21-59`) into one private function that returns the `Response`; `apiFetch` and `api.download` use it. The JSON calls behave as before.
  2. `github-urls.ts`: the two functions of §6.
  3. `ci.json`: the changes of §6.
  4. `ci.ts`, the two reads and `useCiRefresh` as in §6. Put ids into paths and queries with `encodeURIComponent`. Do not add the file to `hooks/index.ts`, as `multi-agent.ts`.
  5. `useCiPreview` is a query whose function is a POST, with the cache options of §6 and `retry: false`.
  6. `useCiExport` and `useCiZip`: `meta: LOCAL_ERROR_TOAST`, the wizard shows the error. A successful export invalidates the agent's installations, in the hook's own callback, so it also runs when the wizard is gone.
  7. `useSetCiFailOn`: PUT `/agents/:id` with `ci_fail_on` only; `meta: LOCAL_ERROR_TOAST`; `scope` with the agent id, so two quick choices are sent one after the other. Success: put the answer into `["agent", id]`, invalidate `["agents"]` and the agent's installations.
- **Acceptance:** - [ ] two `refresh()` calls in one tick, and a mount under StrictMode, send one POST - [ ] no timer is left when no row is `running` or after unmount - [ ] no value import from `@devdigest/shared`
- **Verify:** `pnpm -C client exec vitest run hooks EvalsTab ProjectContextView`

#### T2 — Shared pieces: link, status badge, runs table, refresh errors
- **Surface:** client · **AC:** AC-25, AC-27, AC-28, NFR-5, NFR-6, U-5
- **Owns:** `CO/GithubLink/` *new*, `CO/CiRunStatusBadge/` *new*, `CO/CiRunsTable/` *new*, `CO/CiRefreshErrors/` *new*
- **Depends on:** T1
- **Skills:** frontend-architecture, react-best-practices, security
- **INSIGHTS:** client 2026-12-05 (missing namespace)
- **Steps:**
  1. `GithubLink`: `href` through `safeGithubUrl`; an `<a>` in a new tab with `rel="noopener noreferrer"`, `var(--accent-text)`, underlined, `nowrap`.
  2. `CiRunStatusBadge`: `Badge` with a dot: running accent, succeeded ok, failed crit, skipped muted.
  3. `CiRunsTable`: the look of `CO/RunsTable/styles.ts:8-19` (frame, header, cells), the columns and widths of §6, rows in the given order:
     - time: `ranAtText` (`client/src/lib/eval-format.ts:43`), date and clock time in two `nowrap` parts;
     - PR: `runs.prNumber` as a link to `githubPrUrl(repo, pr_number)`, "—" without a number; under it the first 7 characters of `commit_sha` in mono;
     - verdict: text in crit / ok / warn for `request_changes` / `approve` / `comment`;
     - cost by `formatCost` (`CO/RunCostBadge`), duration by `formatSeconds`; both write "—" for null. Agent, verdict, findings and an empty SHA: `runs.unknown`. 0 findings is "0";
     - status: the badge, under it `runs.reason.*` for `failed`, `runs.skippedNote` for `skipped`;
     - job: "View job" to `github_url`, "—" without a safe link.
  4. A verdict or reason that the messages do not know is printed as it came, as text.
  5. `CiRefreshErrors`: `role="alert"`, one line per repository (`runs.refreshError`), or `runs.refreshFailed` for a failed request.
- **Acceptance:** - [ ] no word of a status, date or link breaks at the §6 widths - [ ] no `dangerouslySetInnerHTML`; every API text is a JSX child - [ ] the four folders import nothing from `client/src/app`
- **Verify:** `pnpm -C client exec vitest run CiRunsTable GithubLink RunsTable RunCostBadge --passWithNoTests`

#### T3 — CI Runs page and sidebar item
- **Surface:** client · **AC:** AC-27, AC-28, NFR-5, NFR-6, U-5
- **Owns:** `client/src/app/ci-runs/` *new*, `client/src/vendor/ui/nav.ts`, `client/src/vendor/ui/shell/Sidebar.multiagent.test.tsx`
- **Depends on:** T1, T2
- **Skills:** frontend-architecture, next-best-practices, react-best-practices, security
- **INSIGHTS:** client 2026-12-10 (error only without data), 2026-12-03 (nav wiring exists before the item)
- **Steps:**
  1. `nav.ts`: after Multi-Agent Review in GLOBAL: key `ci-runs`, label "CI Runs", icon `Workflow`, href `/ci-runs`. Nothing else.
  2. `Sidebar.multiagent.test.tsx`: the new item breaks the expectation of line 21. The user allowed exactly this edit: `["multi-agent", "ci-runs"]`, and the words "one item" in the comment of line 2 and in the test name of line 15. No other line.
  3. `page.tsx`: thin, as `client/src/app/eval/page.tsx`; `_components/CiRunsView/` holds the view. Crumb `ci.page.crumb`.
  4. `CiRunsView`: title and subtitle; at the right the Refresh button (icon `RefreshCw`, loading and `runs.refreshing` while `busy`); `CiRefreshErrors`; the table. Padding 28 / 32 / 44, full width.
  5. Body: rows → the table; an empty list → `EmptyState` (icon `Workflow`, `emptyTitle`, `emptyBody`); no data and an error → `ErrorState` (`runs.loadError`) with Retry; else `Skeleton`. The table never waits for the refresh.
  6. `useCiRefresh(poll)` with `poll` = some shown row is `running`.
- **Acceptance:** - [ ] stored rows show while the refresh is pending - [ ] a failed refresh or a failed repeated read keeps the rows - [ ] no filters
- **Verify:** `pnpm -C client exec vitest run Sidebar app-shell CiRunsView --passWithNoTests`

#### T4 — Wizard: shell, state, Target, Preview
- **Surface:** client · **AC:** AC-21, AC-22, NFR-5, NFR-6
- **Owns:** `AP/ExportWizard/` *new*
- **Depends on:** T1
- **Skills:** frontend-architecture, next-best-practices, react-best-practices, security
- **INSIGHTS:** client 2026-11-21 (`import type`; copy enum values locally), 2026-11-30 (`@/` through bracket folders)
- **Steps:**
  1. `hooks/useExportWizard.ts`: the state of §6; pure parts (edited, chosen file, request body, zip name) in `helpers.ts`.
  2. `ExportWizard.tsx`: portal, focus, keys and Escape as `EvalCaseModal`; `Modal` 844 px wide with title and subtitle; on top `ExportWizardSteps` with the four labels and a line under it; footer: Back (icon `ChevronLeft`, not on step 0) at the left, Continue (right icon `ArrowRight`) at the right. The steps `Configure` and `Install` come in T5.
  3. `_components/TargetStep/` (frame lab-ci-2): one selected card, GitHub Actions: icon `Workflow`, `ghaDesc`, the "recommended" badge; half of the width. Under it `repoLabel` and `SelectInput` with the same accessible name.
     - `start.repos` null: `useRepos` (`HK/core.ts:65`); loading → `Skeleton`, failed without data → `ErrorState` (`reposError`) with Retry, empty → `noRepo`.
     - Provider of the saved agent not `openrouter` → `providerBlocked`.
  4. `_components/PreviewStep/` (frame lab-ci-3): a box 398 px high. Left pane 305 px: `filesToCreate` and one button per file in the order of the API (icon `FileText`, mono path that wraps, the chosen one in accent). Right pane: the path, for the editable file the badge `editable` (icon `Edit`), the text on `var(--code-bg)`. The workflow is chosen first, and again when the chosen path is not in the list.
     - editable: a `<textarea>` named by the path, `spellCheck` off;
     - other text: `<pre>`; an empty file → `emptyFile`; `contents` null → `fileSize`;
     - both: mono, `white-space: pre-wrap`, `overflow-wrap: anywhere`, so only the pane scrolls, and only vertically;
     - loading → `Skeleton`; any error → `ErrorState` (`previewError`, the API's message) with Retry.
- **Acceptance:** - [ ] no request before step 1, one request for the first preview - [ ] back to Target and another repository: the first one keeps its edit, the second starts from its own preview - [ ] no CircleCI, Jenkins or CLI
- **Verify:** `pnpm -C client exec vitest run ExportWizard EvalCaseModal --passWithNoTests`

#### T5 — Wizard: Configure, Install, PR or zip
- **Surface:** client · **AC:** AC-23, AC-24, NFR-5, NFR-6
- **Owns:** `AP/ExportWizard/`
- **Depends on:** T2, T4
- **Skills:** frontend-architecture, next-best-practices, react-best-practices, security
- **INSIGHTS:** client 2026-12-16 (a local error needs a mounted place)
- **Steps:**
  1. `_components/ConfigureStep/` (frame lab-ci-4, content 580 px wide):
     - `triggerLabel`: three chips; `pull_request:opened` and `pull_request:synchronize` with a check mark, fixed; `pull_request:reopened` a toggle button with `aria-pressed`;
     - `secretsLabel`: a box with two rows, name in mono and its text; under it `secretsNote` and the `GithubLink` `secretsLink` to `githubSecretsUrl(repo)`. No badge, no word about a set key;
     - `postResultsLabel`: a `fieldset` with three native radios, the "recommended" badge on GitHub review;
     - `sharedNote`, and the box with `Info` and `blockNote` (`t.rich`, `<b>` → `<strong>`);
     - edited by hand: toggle and radios `disabled`, `lockedNote` with the button `reset` in link style;
     - a preview that fails after a change: the controls stay, `ErrorState` with Retry under them.
  2. `_components/InstallStep/` (frame lab-ci-5): two cards as buttons with `aria-pressed`: `installCardTitle` (icon `GitPullRequest`, "recommended", `installCardBody` with the repository and the real number of files; chosen first) and `zipTitle` (icon `Copy`, `zipHint`).
  3. Footer of the Install step: Install (icon `Check`; disabled and `installing` until the answer). A ref lock, as `useLaunchMultiAgent` (`HK/multi-agent.ts:122-141`): one click, one request, for the chosen card only. Before a request clear the outcome of the last one.
  4. PR: success → in place of the cards `created` / `updated` / `unchanged`, the `GithubLink` `viewPr` when `pr_url` is there, and `reminder`; the footer holds only Close.
  5. Zip: `helpers.ts` gives the name (§4) and saves the Blob through an object URL and an `<a download>`, then revokes the URL; `zipDone` under the cards. Install can be used again.
  6. Failure of either: the message as text under the cards, `role="alert"`; step, inputs and both cards stay usable.
  7. While a request runs: `Modal` without `onClose`, Escape ignored, Back disabled.
- **Acceptance:** - [ ] a changed setting gives a new text in Preview - [ ] Install sends the text left in the editor - [ ] after a failed export a click on the zip card and on Install sends only the zip request
- **Verify:** `pnpm -C client exec vitest run ExportWizard --passWithNoTests`

#### T6 — CI tab, "Fail CI on", Config without "CI gate"
- **Surface:** client · **AC:** AC-25, AC-26, NFR-5, NFR-6, U-5
- **Owns:** `AE/_components/CiTab/` *new*, `AE/AgentEditor.tsx`, `AE/constants.ts`, `AE/_components/ConfigTab/ConfigTab.tsx`, `AE/_components/ConfigTab/constants.ts`, `HK/agents.ts`, `client/messages/en/agents.json`
- **Depends on:** T2, T4, T5
- **Skills:** frontend-architecture, next-best-practices, react-best-practices, security
- **INSIGHTS:** client 2026-12-10 (error only without data), 2026-11-26 (ConfigTab stays mounted)
- **Steps:**
  1. `constants.ts`: the tab `ci` after `evals`, icon `Workflow`. `AgentEditor.tsx`: render `CiTab` with `key={agent.id}`, so another agent means a new opening; fix the header comment.
  2. `CiTab`: width at most 980 as `EvalsTab`; from the top: header, refresh errors, installations, "Fail CI on", history. `useCiRefresh(false)`; its `errors` filtered to the repositories of the installations.
  3. Header (frame lab-ci-1): `heading`, the `exported` badge with a dot when there are installations, "Update CI config" (secondary, icon `RefreshCw`, disabled without installations), "Add to CI" (primary, icon `Plus`).
  4. `_components/InstallationRow/`: icon `GitBranch`, the repository in mono, under it the mark `outdated` in warn; at the right the badge GitHub Actions (icon `Workflow`), `version`, `GithubLink` `viewPr`, then the status badge, the time and "View job", or `noRuns`. Time: `format.relativeTime(ran_at, { now, style: "narrow" })` of next-intl ("4m ago"), the full time as `title`. The last row, dashed: the button "Add repository". Without installations: `empty` in place of the rows.
  5. The wizard opens with a `WizardStart` computed at the click: Add → `repos: null`; Update → the repositories of the installations, the first outdated one picked, else the first.
  6. `_components/RunHistory/`: `history`, the `Link` `allRuns` to `/ci-runs` in link style, `CiRunsTable` without the agent column for the first 10 rows of `useCiRuns(agent.id)`; no rows → `runs.emptyTitle`.
  7. Installations and history each have their own `Skeleton` and, failed without data, their own `ErrorState` with Retry.
  8. `_components/FailOnSelect/`: `SelectInput` (`mono={false}`, accessible name `failOn.label`) with the four levels, `failOn.note`. Value = the level being saved, else `agent.ci_fail_on`; no local copy. The error as text, `role="alert"`.
  9. `ConfigTab`: remove the field, its state and `ci_fail_on` from the request; move `CI_FAIL_ON_VALUES` to `CiTab/constants.ts`; remove `ciFailOn`, `ciFailOnHint`, `ciFailOnOptions` from `agents.json`, and `ci_fail_on` from `UpdateAgentInput` (`HK/agents.ts:56`), so that no other save can send it.
- **Acceptance:** - [ ] an unsaved Config edit survives a new level, and a later Config save keeps that level - [ ] every key of `ci.json` has a reader, and no reader lacks a key - [ ] `AgentEditor.test.tsx` and `AgentEditor.evals.test.tsx` pass unchanged
- **Verify:** `pnpm -C client exec vitest run AgentEditor SkillsTab ContextTab EvalsTab AgentCard AgentsListView`

## 9. Verification
- `pnpm -C client typecheck` · `pnpm -C client test`
- Boundary, only the client and nothing of feature A: `git diff --name-only c0eeb5a -- server reviewer-core agent-runner mcp-server client/package.json client/pnpm-lock.yaml client/src/vendor/shared client/src/app/repos client/src/components/FindingCard client/src/components/RunTraceDrawer client/src/lib/hooks/multi-agent.ts client/src/lib/hooks/reviews.ts client/src/lib/hooks/index.ts client/src/lib/run-format.ts client/messages/en/runs.json client/messages/en/prReview.json client/messages/en/shell.json` prints nothing

The user's checks in the browser, window 1440 px wide, API and web of this worktree; before them `pnpm -C agent-runner build`. Keep a screenshot of each.
- manual (stack): lab-ci-2-wizard-target.png (AC-21) — Add to CI: header, four steps, the card, the repository select, Continue. By the spec: one target, the select added — `./scripts/dev.sh`
- manual (stack): lab-ci-3-wizard-preview.png (AC-22) — file list, the workflow open and editable, long lines wrapped without a horizontal scrollbar, a runner file shows its size. By the spec: the real workflow text, the runner files — same stack
- manual (stack): lab-ci-4-wizard-configure.png (AC-23) — triggers, secrets, posting mode, the note; then edit the workflow: controls locked, Reset unlocks them. By the spec: no "not set" and "ready", the link to the secrets page — same stack
- manual (stack): lab-ci-5-wizard-install.png (AC-24) — both cards, the real number of files; the zip downloads and unpacks. By the spec: "Download as a zip", no link to docs — same stack
- manual (stack): lab-ci-1-agent-ci-tab.png (AC-25, AC-26) — header, rows with "4m ago", "Add repository". By the spec: "Exported to", version, PR link, outdated mark, "Fail CI on", history — same stack
- manual (stack): CI Runs at 1440 px (AC-27, AC-28) — real rows, also a failed and a skipped one: no horizontal scrollbar on the page and on the CI tab, unbroken status words, visible links; in the network panel one refresh on opening, none later without a `running` row — same stack
- manual (stack): the spec's "Live check", steps 1–5, and every row of its "Check commands" before the merge of B — same stack

## 10. Handoff
- test-writer: client only, tests next to the code; fixtures in `client/src/test/ci-fixtures.tsx` *new*, parsed with `client/src/vendor/shared/contracts/eval-ci.ts`, on top of `stubApi`, `newClient` of `eval-fixtures.tsx` (its answers are JSON: the zip needs an own `fetch` stub). Render under `StrictIntl` with `ci`, `agents`, `common`; mock `next/navigation`, `@/components/app-shell`, `@/lib/repo-context`. jsdom has no `URL.createObjectURL`: stub it. `waitFor` hangs under fake timers: advance them inside `act`. Each item follows its spec Verify; additions:
- **H1** AC-21 — unit: also an unknown active repository → the first one; the repository list fails → error and Retry.
- **H2** AC-22 — unit: also an empty file, a runner file; another repository and back keeps the edit.
- **H3** AC-23 — unit: also a preview with `workflow_edited: true` opens locked, and Reset sends both settings; an edit undone by hand unlocks; the first preview request holds only `repo_id`. "No set / not set" means a state of the key, not the verb in `blockNote`.
- **H4** AC-24 — unit: two clicks in one tick; `unchanged` with `pr_url` null → no link; while the request runs x, backdrop and Escape do not close; a failed export, then the zip; the file name `devdigest-ci-<slug>.zip`.
- **H5** AC-25 — unit: also the wizard of "Add repository" offers all imported repositories; a failed refresh request → its message, the rows stay; another `agent` prop → one more refresh; under `React.StrictMode` one POST per opening; the time text compared with the same formatter, not with a literal.
- **H6** AC-26 — unit: render with a parent that reads `["agent", id]`; an unsaved Config name survives the new level.
- **H7** AC-27 — unit (with U-5): also a `failed` row of every reason, a row without an agent, 0 findings → "0", null cost and duration → "—", an empty `commit_sha`; GLOBAL order.
- **H8** AC-28 — unit: also the next refresh 30 s after a failed one while a row is `running`; the timer ends when the last `running` row is gone and on unmount; the error lines stay during the next refresh.
- **H9** NFR-5 — unit: each field of the AC in the table, the wizard, the installation row and the error lines; `javascript:`, `http://github.com/`, `https://github.com.evil.com/` → no link.
- **H10** NFR-6 — unit: every new component under `StrictIntl`; every leaf of `ci.json` is used.
- architecture-reviewer: the four shared folders, `import type` only, no import of `app/` from `components/` or `lib/`. security-reviewer: `GithubLink`, `githubSecretsUrl`, the error texts, the Blob download. plan-verifier: the spec, §2, §13.
- main session, after the run: `client/README.md` (route map), `client/AGENTS.md:12`, a page `client/docs/ci-ui.md` by doc-writer; a look at `/ci-runs` and the CI tab in `next dev`, because a value import breaks only there.

## 11. Risks & mitigations
- **Timer in a hidden window.** It goes on (browsers slow it down): one GitHub request per repository every 30 s, only while a row is `running`.
- **A `running` run on the CI tab** stays so until the tab is opened again: the spec asks for one refresh per opening.
- **Long names.** On the CI tab a repository has 98 px of text, so a 32-character name takes three lines. The table still fits.
- **Unsaved Config edits** are not exported: the API builds the files from the saved agent (AC-7).
- **`api.ts` serves every screen.** T1 moves code and changes no JSON call; the whole client suite runs in §9.

## 12. Decisions and recommendations
- **Decisions:**
  - The user, 2026-12-17 (Q1): A — single-agent, T1…T6 in order.
  - The user, 2026-12-17 (Q2): A — in `Sidebar.multiagent.test.tsx` only the expectation `["multi-agent", "ci-runs"]`, the test name and the comment change → T3
  - The user, 2026-12-17 (Q3): A — the CI tab shows why the refresh failed, only for repositories of this agent; AC-25 says so since the same day → T2, T6, H5
  - The user, 2026-12-17: the zip name comes from the manifest's path → T5
  - The user, 2026-12-17: the wizard keeps its state per repository → T4
  - The user, 2026-12-17: the wizard does not close while a request of Install runs; at any other time closing drops the input (spec) → T5
  - The user, 2026-12-17: long lines in Preview wrap, also in the editor → T4
  - The user, 2026-12-17: statuses in small letters and "4m ago" in the installation rows, as in lab-ci-1; full time in the table → T1, T2, T6
  - The user, 2026-12-17: "Fail CI on" shows the saved level of the agent, and the Config form does not touch it → T6
  - The user (brief): no server change, no new dependency, deviations from the frames only those of the spec → texts of the frames stay word for word, "same BYO key from L06" too → T1, T5
  - Reading — AC-25, AC-28: "cannot be read" is an error in the place of the part only when there is nothing to show; a failed repeated read keeps the rows (INSIGHTS 2026-12-10) → T3, T6
  - Reading — AC-25: without installations the text "Not deployed to CI yet" stands in place of the badge and the rows, "Add repository" among them; "Exported to 1 repo" for one → T6
  - Reading — AC-24: the reminder is one text for all three results, true also for `unchanged` after the merge → T5
  - Planner — the refresh is a mutation with a lock and an own timer, not a polled query: no toast next to the line on the page, one POST under StrictMode → T1
  - Planner — the verdict is coloured text, not a badge: without the badge's 20 px of padding the table fits the CI tab → T2
  - Planner — `lineLabel` is not used: the table shows no finding → T2
- **Back to spec-creator:** none.

## 13. Traceability
AC-1…AC-20, NFR-1…NFR-4, C-1…C-11, U-1…U-4: §13 of Plans 020 and 021.

| ID | Tasks | Tests / checks | Commit |
|----|-------|----------------|--------|
| AC-21 | T4 | H1 (unit); manual (stack) lab-ci-2 | 0b55eaf |
| AC-22 | T1, T4 | H2 (unit); manual (stack) lab-ci-3 | 0b55eaf |
| AC-23 | T5 | H3 (unit); manual (stack) lab-ci-4 | 0b55eaf |
| AC-24 | T1, T5 | H4 (unit); manual (stack) lab-ci-5 | 0b55eaf |
| AC-25 | T1, T2, T6 | H5 (unit); Plan 021 H14; manual (stack) lab-ci-1 | 0b55eaf |
| AC-26 | T1, T6 | H6 (unit); manual (stack) lab-ci-1 | 0b55eaf |
| AC-27 | T1, T2, T3 | H7 (unit); manual (stack) CI Runs at 1440 px | 0b55eaf |
| AC-28 | T1, T2, T3 | H8 (unit); manual (stack) CI Runs at 1440 px | 0b55eaf |
| NFR-5 | T1, T2, T3, T4, T5, T6 | H9 (unit) | 0b55eaf |
| NFR-6 | T1, T2, T3, T4, T5, T6 | H10 (unit) | 0b55eaf |
| U-5 | T2, T3, T6 | H7 (via AC-27), H9 | 0b55eaf |
