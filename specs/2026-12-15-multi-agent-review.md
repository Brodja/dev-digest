# Spec: Multi-Agent Review — several agents on one PR, side by side
Spec ID: SPEC-2026-12-15-multi-agent-review
Status: implemented — plans 018–019 built and verified; live run with 5 agents, one cancelled; merged in PR #28 (2026-12-17)
Supersedes: —
Date: 2026-12-15 · Packages: server, client (reviewer-core is used as it is) · Sources: L07 lab, "Частина 2 — Multi-Agent Review" and the spec requirements of "Частина 1"; the user's decisions of 2026-12-15 (Clarifications); design: lab-mar-1-pr-agent-picker.png, lab-mar-2-configure-run-empty.png, lab-mar-3-configure-run-agents.png, lab-mar-4-results-columns.png, lab-mar-5-results-tabs.png; code: reviews module, observability contracts, eval scorer, PR page, sidebar

## Problem and user
A reviewer wants security, performance and convention agents to look at the same PR. Today they can run one agent or all enabled agents, and then read separate lists of findings. They cannot choose a set of agents, see the price before the start, or see where two agents talk about the same lines and where they disagree.

Today:
- `POST /pulls/:id/review` takes one agent (`agentId`) or all enabled agents (`all`). It answers at once and the reviews go on in the background.
- The diff and the PR intent are prepared once per request, but the agents then run one after another. A failed agent does not stop the next one.
- Each agent run has a status (`running`, `done`, `failed`, `cancelled`), an error text, duration, cost and a trace. Nothing links the runs that were started together: the `multi_agent_runs` table is a stub that no code uses.
- A run that is cancelled during its model call becomes `done` again when the answer arrives, and its findings are stored.
- A PR whose page was never opened can have no stored files. Its review then runs on an empty diff and approves the PR.
- The shared contracts have template shapes `MultiAgentRun`, `AgentColumn`, `Conflict` and `ConflictTake`. Nothing reads or writes them. They lack the `cancelled` status, the error text, the end line, confidence, rationale, suggestion and the accept / dismiss state.
- The eval scorer has the rule "same file and overlapping lines" for two ranges. No code groups findings.
- The PR page has the finding card (Accept, Dismiss, Turn into eval case), the run trace drawer with the live log, and the Run Review menu. The sidebar has no GLOBAL group. The label "Multi-Agent Review" and its active state are already wired.

## Goals / Non-goals
**Goals**
- G1 The user picks a PR and any set of agents, and sees the expected time and cost before the start → AC-1, AC-2, AC-11…AC-16
- G2 The agents of one launch run in parallel and do not affect each other; their statuses are live and survive a reload → AC-3…AC-5, AC-7, AC-17…AC-19
- G3 Findings about the same place are grouped and disagreements are visible, with every original finding and its author kept → AC-8…AC-10, AC-20, AC-24
- G4 The user reads one run in two views, acts on its findings and opens each agent's trace → AC-22, AC-23, AC-25
- G5 Failures are visible: a failed agent, a run where all agents failed, an empty diff, a failed request → AC-6, AC-21, AC-26

**Non-goals**
- `ci/` and `agent-runner/` (feature B, Export to CI), Agent Performance, Memory, Compose review, and any change of the grounding gate.
- Comparing the meaning of findings, with or without a model. Grouping is by location only.
- A reason under "did not flag". The design shows one, but no data holds it.
- Storing groups or conflicts in the database.
- Working Learn and Reply to author actions (they are visible and inactive, AC-23).
- The agent icons and colours of the design: agents have no such data, so all agents share one icon.
- A re-run of one failed agent, a queue, or a limit on the number of agents in a launch.
- Multi-agent runs in the MCP server, and posting results to GitHub.
- Changes to the PR page's "Agent runs" tab: the agent runs of a multi-agent run appear there like any other run.
- The lab's control measurement "one agent vs three agents" and its numbers. It is a manual result, not product behaviour.

## User stories
- **US-1** As a reviewer, I want to pick a PR and the agents to run and see the expected time and cost, so that I decide what the review is worth before I pay for it.
- **US-2** As a reviewer, I want the agents to run in parallel and to see the status of each one, so that a slow or broken agent does not hide the results of the others.
- **US-3** As a reviewer, I want to see what each agent said about the same place in the code, so that I notice disagreements and do not read duplicates twice.
- **US-4** As a reviewer, I want to read an agent's findings in detail, act on them and open its trace, so that I finish the review on one page.
- **US-5** As a reviewer, I want to come back to a run, so that a reload or a newer run does not lose it.

## Phases
Two phases, each with its own plan (the user's answer to Q1, Clarifications).
- **P1** The API: launch, parallel runs, reading a run with its groups, averages — AC-1…AC-11
- **P2** The screens: menu item, PR picker, Configure run, results in Columns and Tabs — AC-12…AC-26

## Acceptance criteria (EARS)
Words used below:
- **Launch** — one `POST /pulls/:id/review`. **Multi-agent run** — the parent record of a launch made with `agentIds`. **Agent run** — one agent's review in it.
- Durations are shown in seconds with one decimal (`8.2s`). Costs use the existing run cost format (`$0.06`, `$0.0012`). An unknown value is `—`.

### P1 — API

#### Launch and execution
- **AC-1** (US-1) WHEN `POST /pulls/:id/review` is called with `agentIds` naming one or more agents of the workspace, enabled or not, the API shall create one multi-agent run with one agent run per agent in status `running`, in the requested order (a repeated id counts once), and answer with its id (C-2) before any review ends.
  *Verify:* integration — 3 ids, one of a disabled agent, one repeated, with a held LLM stub → 200 with `multi_agent_run_id` and 3 runs in the requested order; reading the run shows 3 `running` columns.
- **AC-2** (US-1) IF `agentIds` is empty, is sent together with `agentId` or `all`, or holds an id that is not an agent of the workspace, THEN the API shall reject the request (422 `validation_error` for the first two, 404 `not_found` for the third), create no run and make no model call.
  *Verify:* integration — `[]`, `agentIds` with `all: true`, one known and one unknown id → 422, 422, 404; no new run row; the LLM stub records 0 calls.
- **AC-3** (US-2) WHEN a launch has several agents (`agentIds` or `all`), the system shall prepare the PR diff and the PR intent once for the whole launch, and then start every agent's review without waiting for another agent's review to end.
  *Verify:* integration — 3 agents and a held LLM stub → 3 review calls are pending at the same time; the diff is loaded once and the intent classifier is called at most once. With an intent stub that fails → the 3 reviews still run, without intent.
- **AC-4** (US-2) IF one agent's review fails or is cancelled, THEN the other agents of the launch shall go on and end with their own status, findings, duration and cost.
  *Verify:* integration — agent 1 answers, the stub throws for agent 2, agent 3 is cancelled → `done` with its findings, `failed` with the error text, `cancelled`.
- **AC-5** (US-2) WHEN a running agent run is cancelled, the system shall keep it `cancelled` and store no review and no finding from a model answer that arrives later.
  *Verify:* integration — cancel while the stub is held, then release the stub with findings → the status stays `cancelled`, and the run has no review and no finding.
- **AC-6** (US-2) IF neither the clone nor the stored PR files give a changed file for a multi-agent run, THEN the system shall fetch the PR's changed files and description from GitHub. IF that gives no changed file either, THEN every agent run of the launch shall end `failed` with an error that starts with "Failed to load PR diff", with no review call to the model.
  *Verify:* integration — a PR without stored files and a GitHub stub with 2 files → the review prompt holds both files, only inside the untrusted `diff` block. A GitHub stub that fails → all agent runs `failed` with that error; 0 review calls.
- **AC-7** (US-5) WHEN a multi-agent run is started on a PR that already has one, running or finished, the API shall create a separate run, and reading either run (C-3) shall return only its own agent runs, findings, totals and groups.
  *Verify:* integration — two launches on one PR, the second while the first is held → two ids; each response holds its own columns only, and the first one is the same before and after the second launch ends.

#### Groups and conflicts
The groups are computed on every read from the stored findings of the run's `done` agents, by code, with no model call. Nothing about them is stored.

Limits of the rule (they apply as stated; no AC removes them):
- **L-1** *Chains.* Findings on lines 10–12, 12–20 and 18–25 are one group, although the first and the last do not overlap.
- **L-2** *Wide findings.* A finding on a whole file joins every finding of that file into one group.
- **L-3** *Neighbour lines.* There is no tolerance: lines 27 and 28 are two groups.
- **L-4** *Content is not compared.* Two different problems on overlapping lines are one group.

- **AC-8** (US-3) The system shall put two findings of a multi-agent run into one group when their file paths are equal (exact, case-sensitive) and their line ranges overlap, both ends included, or when a chain of such overlaps connects them. Every finding of a `done` agent shall be in exactly one group; a group can hold one finding.
  *Verify:* unit — `a.ts` 10–12, 12–20 and 18–25 → one group with lines 10–25; `a.ts` 27 and `a.ts` 28 → two groups; `a.ts` 5 and `A.ts` 5 → two groups; the same findings in another order → the same groups.
- **AC-9** (US-3) Each group shall hold one take per `done` agent of the run: the highest severity of that agent's findings in the group with the ids of all of them, or `ignored` with no id when it has none there. An agent that is `running`, `failed` or `cancelled` shall have no take. Accepting or dismissing a finding shall change no group.
  *Verify:* unit — agents A (WARNING and SUGGESTION in the group), B (`done`, nothing there), C (`failed`), D (`running`) → takes A `WARNING` with 2 ids and B `ignored`; no take for C and D. With A's finding dismissed → the same groups.
- **AC-10** (US-3) The system shall mark a group as a conflict when at least one take is `ignored` or when its takes have different severities, and as no conflict otherwise.
  *Verify:* unit — WARNING and `ignored` → conflict; CRITICAL and WARNING → conflict; WARNING and WARNING → none; a single take → none.

#### Averages
- **AC-11** (US-1) WHEN `GET /multi-agent/estimates` is called, the API shall return for every agent of the workspace the mean duration and the mean cost of all its `done` runs (C-8). A run with an unknown duration or cost is left out of that mean, and a mean without any run is null.
  *Verify:* integration — an agent with `done` runs of 6 s / $0.04 and 8 s / unknown cost and one `failed` run → 7 000 ms and 0.04; an agent without `done` runs → null and null.

### P2 — Screens

#### Start
- **AC-12** (US-5) The sidebar shall show a GLOBAL group after SKILLS LAB with one item, "Multi-Agent Review". Opening it shall show the newest multi-agent run of the active repository, or the Configure run screen when the repository has none.
  *Verify:* unit — the groups in order WORKSPACE, SKILLS LAB, GLOBAL with one item, marked active on every multi-agent page; a run list with 2 runs → the newest one opens; an empty list → Configure run.
- **AC-13** (US-1) WHEN the user opens Run Review on the PR page, the menu shall show the agent picker in place of "Run all enabled agents" and the single-agent items:
  - the heading "Pick agents to run" with a "Clear" link, or "Select all" when no agent is ticked;
  - one checkbox row per agent of the workspace, by name, with its mean duration; a disabled agent is marked "disabled";
  - the enabled agents ticked and the disabled ones unticked at opening;
  - the button "Run multi-agent review (<number of ticked agents>)";
  - the "Configure agents…" link and the merged / closed warning, as today.

  *Verify:* unit — 2 enabled agents and 1 disabled → 3 rows, 2 ticked, "(2)"; Clear → "(0)"; an agent without history → "—". Manual (UI, with a record) — a screenshot compared with lab-mar-1.
- **AC-14** (US-1) The Configure run screen shall show:
  - step 1, a select with the active repository's pull requests as "#<number> · <title>";
  - step 2, before a PR is picked: "Pick a pull request first"; after that: one checkbox row per agent with its name, description, mean duration and mean cost, ticked as in AC-13, with "Select all" / "Clear";
  - the button "Run multi-agent review (<n>)" and, once a PR is picked, beside it "≈ <time> · <cost> · parallel" (before that no estimate is shown), where time is the largest mean duration and cost is the sum of the mean costs of the ticked agents. A total is "—" when a ticked agent has no mean for it.

  *Verify:* unit — no PR picked → no "≈" text beside the button; a PR picked, means 8.2 s / $0.06 and 7.4 s / $0.05 → "≈ 8.2s · $0.11 · parallel"; a third ticked agent without history → "≈ — · — · parallel"; unticked again → the first text. Manual (UI, with a record) — screenshots compared with lab-mar-2 and lab-mar-3.
- **AC-15** (US-1) WHILE no agent is ticked, or no PR is picked on Configure run, the "Run multi-agent review" button shall be disabled and send no request.
  *Verify:* unit — the picker with no tick, Configure run with no PR, Configure run with a PR and no tick → disabled, a click sends no POST; one tick and a PR → enabled.
- **AC-16** (US-1) WHEN the user clicks "Run multi-agent review", the client shall send one launch request with the ticked agents in list order, keep the button disabled until the answer, and then open the results page of the new run in the Columns view.
  *Verify:* unit — a double click → one POST with `agentIds` in list order; 200 → navigation to the page of `multi_agent_run_id`. The same from the PR picker and from Configure run.

#### Results
- **AC-17** (US-2) The results page shall show in the Columns view:
  - a header with the PR number and title, "<n> agents · parallel · <total time> total · <total cost>", a "Configure run" button, and a run selector with the repository's 20 newest multi-agent runs that opens the picked one;
  - one column per agent run in the requested order, with the agent name ("Deleted agent" when it no longer exists), the status Running, Done, Failed or Cancelled, duration, cost and score;
  - in a `done` column, each finding with its severity, title and `file:line`, and the number of findings;
  - in a `running` column, a Cancel button that cancels only this agent;
  - in a `failed` column, the stored error text, or "Run failed" when none is stored.

  *Verify:* unit — a run with one column of each status → the texts above; Cancel → one cancel request with that agent run's id; picking another run → its page. Manual (UI, with a record) — a screenshot compared with lab-mar-4.
- **AC-18** (US-2) WHILE any agent of the shown run is `running`, the results page shall read the run again every 2 s and update statuses, findings, totals and groups without a page reload. It shall stop when no agent is `running`.
  *Verify:* unit — responses running/running → done/running → done/done → the columns change in that order and no read follows the last one. Manual (UI, with a record) — a recording of a live run with 3 agents.
- **AC-19** (US-5) WHEN the user reloads the results page, also during a run, the page shall show the same run in the same view with the current status of every agent, and start no run.
  *Verify:* unit — render from the URL of a run in the Tabs view with one `running` agent → that run, Tabs, polling on, no POST. Manual (UI, with a record) — a reload during a live run.
- **AC-20** (US-3) WHEN an agent is `done` without findings, its column and its tab shall show its score, "No findings." and "0 findings", and its take shall read "did not flag" in every group of the run.
  *Verify:* unit — agent A with one finding, agent B with none → B's column texts and B's "did not flag" in A's group.
- **AC-21** (US-2) IF every agent of a run ended `failed` or `cancelled`, THEN the results page shall show each column with its status and error, both totals as "—", "At least two finished agents are needed to compare." in the disagreement block, and "Configure run" shall open with the same PR picked.
  *Verify:* unit — 3 failed columns with different errors → the 3 errors, "—", the text; Configure run → the PR is preselected.
- **AC-22** (US-4) WHEN the user switches between Columns and Tabs, the page shall show the same run in the other view and send no launch request. The Tabs view shall show one tab per agent with its score, and for the selected agent the score, summary, duration, cost and its findings as finding cards with category, confidence, rationale and suggested fix.
  *Verify:* unit — switch there and back → the same run id, 0 POSTs; a finding with every field → all of them on the card; no summary → "No summary.". Manual (UI, with a record) — a screenshot compared with lab-mar-5.
- **AC-23** (US-4) The finding cards of the Tabs view shall offer Accept, Dismiss and Turn into eval case with the behaviour they have on the PR page, and Learn and Reply to author as visible, disabled buttons.
  *Verify:* unit — Accept → one accept request and the "accepted" mark; after it Turn into eval case opens the case modal; Learn and Reply to author are disabled and a click sends no request; on the PR page the same finding shows the decision, and its card has no Learn or Reply to author.
- **AC-24** (US-3) Both views shall show the block "Where agents disagree" with the switch "Show only conflicts", off at page load:
  - one entry per group, with `file:line` (`file:a-b` for a range), the group title and one cell per take;
  - a cell holds the agent name and either the severity and title of each of its findings in the group, or "did not flag" and no other text;
  - with the switch on, only groups marked as a conflict; with no entry to show: "No conflicts — the agents agree on every flagged location.";
  - while fewer than two agents are `done`: "At least two finished agents are needed to compare." in place of the entries.

  *Verify:* unit — one conflict group and one unanimous group → 2 entries, switch on → 1; only unanimous groups and switch on → the empty text; one `done` and one `running` agent → the "at least two" text. Manual (UI, with a record) — a screenshot of a real run with 3 agents.
- **AC-25** (US-4) WHEN the user activates "View trace" of an agent in either view, the page shall open the existing run trace drawer for that agent run: with the live log while it is `running`, and with the stored trace after it ended.
  *Verify:* unit — a `running` column → the drawer opens on the live log of that run id; a `done` column → its trace with tokens, cost and grounding; closing it leaves the run and the view unchanged.
- **AC-26** (US-2) IF a request of these screens fails, THEN the user shall see:
  - for the PR list, the agents or the first read of a run: the error and a Retry button that repeats the request;
  - for the averages: "—" in their place, with the pickers still working;
  - for a launch: the error, on the same screen with the same ticks;
  - for a repeated read of a shown run: the last data, with the reading going on;
  - for an unknown run id: "Multi-agent run not found" and a link to Configure run.

  *Verify:* unit — a 500 for each request and a 404 for the run → the listed results; Retry → a second request.

## Edge cases
- **EC-1** No agent is selected → AC-2, AC-15
- **EC-2** Every agent of the run failed → AC-21
- **EC-3** An agent is `done` without findings → AC-20; all agents are → AC-24 (the empty text)
- **EC-4** Two runs on one PR, also at the same time → AC-7; the older one is opened from the run selector → AC-17
- **EC-5** The page is reloaded during a run → AC-19
- **EC-6** An agent is cancelled while its model call is in progress → AC-5
- **EC-7** An agent failed or still runs while others flagged a place → AC-9, AC-24
- **EC-8** One agent was selected, or only one finished → AC-10, AC-24
- **EC-9** One agent has several findings in the same place → AC-9, AC-24
- **EC-10** Overlaps form a chain, or a finding covers a whole file → AC-8 (L-1, L-2)
- **EC-11** An agent has no finished run yet → AC-11, AC-13, AC-14
- **EC-12** The model has no price → AC-11 (left out of the mean), AC-17 ("—")
- **EC-13** The PR page was never opened, so no files are stored → AC-6
- **EC-14** The server restarts during a run: the existing start-up step sets the runs to `failed` without an error text → AC-17 ("Run failed")
- **EC-15** An agent is deleted after the run → AC-17
- **EC-16** An agent run is deleted on the PR page: its column and findings disappear, and the groups are computed without it → AC-8. A run with no agent run left is not listed and is not found → AC-12, AC-26
- **EC-17** A double click on the run button → AC-16
- **EC-18** The PR is merged or closed → AC-13 (allowed, with the existing warning)
- **EC-19** HTML or prompt-injection text in findings, PR titles or errors → NFR-4

## Failing dependencies
| Dependency | Failure (error, timeout, empty, stale) | AC |
|------------|----------------------------------------|----|
| LLM (review) | no API key, provider error, the adapter's own timeout, invalid output | AC-4, AC-17, AC-21 |
| LLM (review) | slow answer: the column stays Running and can be cancelled | AC-5, AC-17 |
| LLM (PR intent) | error: the launch goes on without intent, as today | AC-3 |
| git / stored PR files | the clone lacks the PR head and no files are stored | AC-6 |
| GitHub | no token, error or timeout while the files are fetched | AC-6 |
| DB / API | a read or a launch request fails | AC-26 |
| API process | restart during a run | AC-17 (EC-14) |
| SSE log stream | closes early: the drawer behaves as today; statuses do not depend on it | AC-18, AC-25 |
| Repo index | unavailable: a review runs without callers and repo map, as today | AC-4 |

## Non-functional requirements
- **NFR-1** cost: A launch of n agents shall call the review engine exactly n times (0 times when AC-6 ends the runs) and the intent classifier at most once. Reading a run, the run list, the groups and the averages shall make no model call. *Verify:* integration — stub call counts: 3 agents → 3 review calls and at most 1 intent call; each read route → 0.
- **NFR-2** compatibility: A request with `agentId` or `all` shall answer with the same fields as before and create no multi-agent run, so the MCP server works unchanged. *Verify:* integration — both requests → the response has no `multi_agent_run_id` and the run list stays empty; the mcp-server tests pass with no change in `mcp-server/`.
- **NFR-3** compatibility: The server and client copies of the observability contract module shall be byte-identical. Database changes shall come only as new migrations after `0016`; every existing agent run, review and finding shall stay readable and belong to no multi-agent run. *Verify:* unit — a text comparison of the two copies; integration — all migrations apply to a database that holds an agent run with a review, and the PR's runs and reviews read as before.
- **NFR-4** security: The client shall render finding titles, file paths, PR titles, agent names and descriptions, review summaries and error texts as plain text, and rationale and suggestion only through the existing Markdown component, which renders no raw HTML. *Verify:* unit — `<img src=x onerror=alert(1)>` in each of these fields → literal text and no `<img>` element in Columns, Tabs and the disagreement block.
- **NFR-5** i18n: Every new UI string shall come from the client's English message files (`runs`, `prReview`, `shell`). *Verify:* unit — the new components render under a message provider that fails the test on a missing key.

## Design references
| Frame / screenshot | What it shows (state) | AC |
|--------------------|-----------------------|----|
| lab-mar-1-pr-agent-picker.png | filled: Run Review menu with checkboxes, times, Clear, run button, "Configure agents…" | AC-13, AC-15, AC-16. "Compose review" is a non-goal. GLOBAL shows four items in every frame; only Multi-Agent Review is added (AC-12) |
| lab-mar-2-configure-run-empty.png | empty: no PR picked, "Pick a pull request first" | AC-14, AC-15. The frame shows an active button "(4)" without a PR; here it is disabled |
| lab-mar-3-configure-run-agents.png | filled: PR picked, agent rows with time and cost, "Select all", total "≈ 8.2s · $0.20 · parallel fan-out" | AC-14. The text under each agent name is a past review's summary in the frame; here it is the agent's description |
| lab-mar-4-results-columns.png | filled: four finished columns, "View trace", the disagreement block and its switch | AC-17, AC-24, AC-25. Differences: "fan-out via worktrees" is not true and becomes "parallel"; no reasons under "did not flag"; a cell for each finished agent of the run, and none for an agent outside it (the frame shows Architecture, which did not run). The frame also shows Security as "did not flag" on `ratelimit.ts:52`, although its own column has a finding there; by AC-9 Security flagged it |
| lab-mar-5-results-tabs.png | filled: tabs with scores, summary card, expanded finding with actions, the disagreement block | AC-22…AC-25. Turn into eval case appears after Accept or Dismiss, as on the PR page today |
| no frame | running, failed, cancelled, no findings, all failed, loading errors, not found; Cancel in a column; the run selector | AC-17…AC-21, AC-26 — added, no design source |

## Workflow and module communication
```mermaid
sequenceDiagram
  accTitle: A multi-agent review
  accDescr: The client starts a launch with the chosen agents, the API answers with the run id, prepares the diff and the intent once, reviews with all agents in parallel, and the client reads the run every two seconds until no agent is running.
  actor U as User
  participant W as Web app
  participant A as API
  participant G as git / GitHub
  participant L as LLM provider
  participant D as DB
  W->>A: HTTP GET /multi-agent/estimates
  A-->>W: mean time and cost per agent (C-8)
  U->>W: pick PR and agents, Run
  W->>A: HTTP POST /pulls/:id/review { agentIds } (C-1)
  A->>D: multi-agent run and one agent run per agent
  A-->>W: 200 multi_agent_run_id (C-2)
  A->>G: PR diff, once
  A->>L: PR intent, at most once
  par each agent
    A->>L: review
    L-->>A: findings
    A->>D: review, findings, status, trace
  end
  loop every 2 s while an agent is running
    W->>A: HTTP GET /multi-agent-runs/:id
    A->>D: agent runs and findings
    Note over A: groups computed in code
    A-->>W: columns and groups (C-3)
  end
```

- Web app → API: HTTP JSON (C-1…C-10). Statuses come from reading the run again, not from SSE.
- SSE: the existing stream of one agent run (`/runs/:id/events`) is used only by the trace drawer. So the results page has at most one open stream, however many agents run.
- Inside the API, the launch stays in the review module, which already owns runs, reviews and findings. Reading a multi-agent run, the run list and the averages are the new part; they reach run and review data in process, through the server container.
- The review engine, its grounding gate and the prompt are unchanged. Feature A adds no new kind of model call.
- State in the URL, so that it survives a reload: the run id, the view (Columns or Tabs), the selected agent tab and the open trace. The switch "Show only conflicts" and the ticks of a picker are not kept.

## Contracts (data shapes)
Fields are snake_case, except `agentId` and `agentIds` in the request, which follow the existing body. Times are ISO 8601 strings.

| Method and path | Body | Success | Errors (C-10) |
|-----------------|------|---------|---------------|
| `POST /pulls/:id/review` (existing, extended) | C-1 | 200 C-2 | `not_found`, `validation_error`, `invalid_run_request` |
| `GET /multi-agent-runs/:id` | — | 200 C-3 | `not_found` |
| `GET /repos/:id/multi-agent-runs` | — | 200 C-9 | `not_found` |
| `GET /multi-agent/estimates` | — | 200 C-8 | — |

| ID | Shape | Surface | Field | Type | Required | Meaning |
|----|-------|---------|-------|------|----------|---------|
| C-1 | RunRequest (body of `POST /pulls/:id/review`) | API | agentId | string | no | existing: one agent |
| C-1 | RunRequest | API | all | boolean | no | existing: all enabled agents |
| C-1 | RunRequest | API | agentIds | string (uuid)[], at least 1 item | no | new: the chosen agents, in column order; not together with the other two (AC-2) |
| C-2 | ReviewRunResponse | API | pr_id | string (uuid) | yes | existing |
| C-2 | ReviewRunResponse | API | runs | array of `{ run_id, agent_id, agent_name: string }` | yes | existing; in the requested order |
| C-2 | ReviewRunResponse | API | reviews | ReviewRecord[] | yes | existing; always empty |
| C-2 | ReviewRunResponse | API | multi_agent_run_id | string (uuid) | only for `agentIds` | new: the multi-agent run; absent for `agentId` and `all` (NFR-2) |
| C-3 | MultiAgentRun | API | id | string (uuid) | yes | run id |
| C-3 | MultiAgentRun | API | pr_id | string (uuid) | yes | the PR |
| C-3 | MultiAgentRun | API | pr_number | integer | yes | PR number |
| C-3 | MultiAgentRun | API | pr_title | string | yes | PR title |
| C-3 | MultiAgentRun | API | ran_at | string (ISO 8601) | yes | launch time |
| C-3 | MultiAgentRun | API | agent_count | integer ≥ 1 | yes | number of columns |
| C-3 | MultiAgentRun | API | total_duration_ms | integer \| null | yes | the largest `duration_ms` of the `done` columns; null when there is none |
| C-3 | MultiAgentRun | API | total_cost_usd | number \| null | yes | sum of `cost_usd` of the `done` columns; null when there is none or one of them is unknown |
| C-3 | MultiAgentRun | API | columns | AgentColumn[] (C-4) | yes | one per agent run that still exists, in the requested order |
| C-3 | MultiAgentRun | API | groups | FindingGroup[] (C-6) | yes | by file, then start line; replaces the template field `conflicts` |
| C-4 | AgentColumn | API | run_id | string (uuid) | yes | the agent run; also the id for its trace, events and cancel |
| C-4 | AgentColumn | API | agent_id | string (uuid) \| null | yes | null after the agent was deleted |
| C-4 | AgentColumn | API | agent_name | string \| null | yes | current name; null after the agent was deleted |
| C-4 | AgentColumn | API | provider | string \| null | yes | provider used |
| C-4 | AgentColumn | API | model | string \| null | yes | model used |
| C-4 | AgentColumn | API | status | `running` \| `done` \| `failed` \| `cancelled` | yes | status of the agent run |
| C-4 | AgentColumn | API | error | string \| null | yes | stored error text |
| C-4 | AgentColumn | API | verdict | `request_changes` \| `approve` \| `comment` \| null | yes | null unless `done` |
| C-4 | AgentColumn | API | score | integer 0–100 \| null | yes | null unless `done` |
| C-4 | AgentColumn | API | summary | string \| null | yes | review summary; null unless `done` |
| C-4 | AgentColumn | API | duration_ms | integer \| null | yes | the agent's own review time, without the shared preparation |
| C-4 | AgentColumn | API | cost_usd | number \| null | yes | null unless `done` with a known price |
| C-4 | AgentColumn | API | findings | ColumnFinding[] (C-5) | yes | by severity (CRITICAL, WARNING, SUGGESTION), then file, then start line; empty unless `done` |
| C-5 | ColumnFinding | API | (every field of the existing `FindingRecord`) | as in `GET /pulls/:id/reviews` | yes | id, severity, category, title, file, start_line, end_line, rationale, suggestion, confidence, kind, trifecta_components, evidence, review_id, accepted_at, dismissed_at — the original finding, unchanged |
| C-6 | FindingGroup (template `Conflict`) | API | file | string | yes | the common file |
| C-6 | FindingGroup | API | start_line | integer | yes | smallest start line of its findings |
| C-6 | FindingGroup | API | end_line | integer | yes | largest end line of its findings |
| C-6 | FindingGroup | API | title | string | yes | title of its most severe finding; on a tie, the first in column order, then in the order of C-4 `findings` |
| C-6 | FindingGroup | API | conflict | boolean | yes | AC-10 |
| C-6 | FindingGroup | API | takes | GroupTake[] (C-7) | yes | one per `done` agent run, in column order |
| C-7 | GroupTake (template `ConflictTake`) | API | run_id | string (uuid) | yes | the column it belongs to |
| C-7 | GroupTake | API | agent_id | string (uuid) \| null | yes | as in C-4 |
| C-7 | GroupTake | API | verdict | `CRITICAL` \| `WARNING` \| `SUGGESTION` \| `ignored` | yes | highest severity, or `ignored` (shown as "did not flag") |
| C-7 | GroupTake | API | finding_ids | string (uuid)[] | yes | all findings of the agent in the group; empty for `ignored`. The texts are in C-5 |
| C-8 | AgentEstimates | API | estimates | array of `{ agent_id: string (uuid), runs: integer ≥ 0, avg_duration_ms: integer \| null, avg_cost_usd: number \| null }` | yes | one item per agent of the workspace; `runs` = its number of `done` runs (AC-11) |
| C-9 | MultiAgentRunList | API | runs | array of `{ id: string (uuid), pr_id: string (uuid), pr_number: integer, pr_title: string, ran_at: string (ISO 8601), agent_count: integer ≥ 1 }`, at most 20 | yes | the repository's newest runs, newest first; runs with no agent run left are skipped |
| C-10 | Error codes (existing envelope `error.code`, `error.message`) | API | not_found | 404 | — | unknown or foreign PR, agent, repository or run; a run with no agent run left |
| C-10 | Error codes | API | validation_error | 422 | — | a body or id that fails the request schema, including the two 422 cases of AC-2 |
| C-10 | Error codes | API | invalid_run_request | 400 | — | existing: none of `agentId`, `all`, `agentIds` is sent |

The template fields `persona` and `note` of `ConflictTake` and `line` of `Conflict` are dropped: the name is in the column, no data holds a note, and a group is a range.

## Boundaries with feature B (Export to CI)
Feature A merges first. Feature B then updates from `main`, resolves conflicts only in the shared files below, and repeats its checks.

| Owner | Directories and files |
|-------|-----------------------|
| A | `server/src/modules/multi-agent/` (new), `server/src/modules/reviews/`, `server/src/modules/pulls/` (it stores the PR files that AC-6 needs), `server/src/db/schema/runs.ts`; contracts `observability.ts`, `RunRequest` in `platform.ts` and `ReviewRunResponse` in `review-api.ts`, in the server copy and then in the client copy |
| A | `client/src/app/repos/[repoId]/multi-agent/` (new), the PR page `client/src/app/repos/[repoId]/pulls/[number]/`, the review and multi-agent hooks in `client/src/lib/hooks/`, `client/messages/en/runs.json`, `client/messages/en/prReview.json` |
| A | tests of the above in `server/test/` and next to the client code |
| B — A does not touch | `server/src/modules/ci/` (does not exist yet), `agent-runner/`, `server/src/db/schema/ci.ts`, contract `eval-ci.ts`, the CI Runs page, the CI tab of the agent page, `ExportWizardSteps` and `AutoTriggerStatus` in `client/src/vendor/ui/`, `client/messages/en/ci.json` |

| Shared file | Who changes what |
|-------------|------------------|
| `client/src/vendor/ui/nav.ts` | A adds the GLOBAL group with Multi-Agent Review. B adds CI Runs to that group after A is merged |
| `server/src/modules/index.ts` | each feature adds only its own import and entry |
| `server/src/platform/container.ts` | each feature adds only its own lines |
| `server/src/vendor/shared/` and `client/src/vendor/shared/` | A changes only the three modules above; it does not touch `eval-ci.ts`, `findings.ts` or `trace.ts`. B changes `eval-ci.ts` and what its own spec names, after A is merged where the module is one of A's |
| `server/src/db/migrations/` | A generates its migration after `0016`. B may commit its own migration on its own branch. After B updates from the merged `main` with A, it deletes that migration's SQL file, its snapshot and its journal entry, takes `main` as it is, and generates the migration again on top of A's. Only this new one reaches `main`. The database of B's worktree is then created anew. Nobody edits a migration that is already in `main` |
| `server/src/adapters/mocks.ts` | B changes only `MockGitHubClient`. A does not touch the file and keeps its own stubs in its tests |
| `server/INSIGHTS.md`, `client/INSIGHTS.md` | both features only add lines at the end. On a conflict the lines of both stay |
| `docs/plans/` | plan numbers: A takes 018 and 019, B takes 020, 021 and 022 |
| `client/messages/en/shell.json`, `client/src/components/app-shell/helpers.ts` | no change: the labels and active keys of both pages exist |

What B can rely on after the merge of A:
- An agent run from CI belongs to no multi-agent run. It appears in no column and no run list of feature A.
- A CI run stored as `done` enters that agent's averages (AC-11), because the averages cover all finished runs.
- The author of a finding is read as today: finding → review → agent and agent run. Feature A adds only the link from an agent run to its multi-agent run. `FindingRecord` and `ReviewRecord` do not change.

## Check commands
Before the merge of A, from the repository root of its worktree (`reviewer-core/node_modules` must exist). Failures that `main` already has on the same machine do not count.

| What | Command |
|------|---------|
| server types and tests (Docker for `*.it.test.ts`) | `pnpm -C server typecheck` · `pnpm -C server test` |
| eval pipeline of L06 still works | `pnpm -C server verify:l06` |
| client types and tests | `pnpm -C client typecheck` · `pnpm -C client test` |
| readers of the shared contracts | `pnpm -C mcp-server typecheck` · `pnpm -C mcp-server test` · `pnpm -C agent-runner typecheck` · `pnpm -C agent-runner test` |
| the boundary: prints nothing | `git diff --name-only main...HEAD -- agent-runner mcp-server reviewer-core server/src/modules/ci server/src/db/schema/ci.ts server/src/vendor/shared/contracts/eval-ci.ts` |
| live check | 3 agents on the demo PR: columns, groups, the disagreement block, one cancelled agent |

- The two worktrees use different databases and ports (`DATABASE_URL`, `API_PORT`, `WEB_PORT`, `NEXT_PUBLIC_API_BASE`), because each applies its own migrations. `WEB_PORT` only tells the API which origin to allow; the client's `pnpm dev` always takes port 3000, so the second worktree starts the web app with `pnpm -C client exec next dev -p <port>`.
- After B is merged too: the GLOBAL group shows Multi-Agent Review and CI Runs, and both pages open.

## Inputs and provenance
| Input or output | Source | Provenance |
|-----------------|--------|------------|
| Findings, verdict, score, summary per agent | review engine with the agent's model | `[new: 1 review per agent per launch]` (NFR-1), the existing kind of call |
| PR diff | clone, stored PR files, or GitHub | `[reused: PR files and diff loader]` |
| PR intent | stored intent, or computed once | `[reused: PR intent]` |
| Status, error, duration, cost, trace | agent runs and their traces | `[reused: run history and run trace]` |
| Groups, takes, conflicts | the run's findings | `[deterministic: multi-agent grouping]`; the overlap rule is the one of [SPEC-2026-12-10-eval-pipeline](2026-12-10-eval-pipeline.md)/AC-1 |
| Mean time and cost, totals | finished agent runs | `[deterministic: averages and sums]` |
| Accept, Dismiss, Turn into eval case | finding actions and eval cases | `[reused: PR page finding card]` |

## Untrusted inputs
- **U-1** Finding texts and review summary (title, file, rationale, suggestion) — model output over a PR diff — pass the existing output schema and grounding gate, are compared by file and lines only, and are rendered as plain text or through the existing Markdown component. — AC-22 (also AC-8, NFR-4)
- **U-2** PR diff and description fetched for a launch — GitHub — reach the model only inside the existing untrusted blocks (`wrapUntrusted`), never as instructions. — AC-6
- **U-3** PR title — GitHub — rendered as plain text in the select and the header. — AC-14 (also NFR-4)
- **U-4** Error text of a failed agent run — provider or GitHub message — rendered as plain text. — AC-17 (also NFR-4)
- **U-5** `agentIds` in the request, and the run id in the page URL — browser input — validated by the API; an unknown id is "not found". — AC-2 (also AC-26)

## Open questions
none — the user answered Q1 on 2026-12-15; see *Clarifications*.

## Clarifications
- 2026-12-15 — Execution → the user: «Агенти одного запуску йдуть паралельно; diff та intent готуються один раз; падіння чи скасування одного не зачіпає інших.» → AC-3, AC-4
- 2026-12-15 — Same place → the user: «Те саме місце = той самий файл і перетин діапазонів рядків. Детерміновано, без LLM, рахує сервер, у БД не зберігаємо. Оригінальні знахідки й авторство не губляться.» → AC-8, AC-9, C-5, C-7, NFR-1, Non-goals
- 2026-12-15 — Conflict → the user: «Конфлікт = хтось позначив, а хтось ні, або різна severity. «Show only conflicts» ховає одностайні групи. Для агента без знахідки — «did not flag»; причину не вигадуємо (у макеті вона є, у даних — ні). Агент, який упав або ще працює, не рахується як «did not flag».» → AC-9, AC-10, AC-24
- 2026-12-15 — Estimate → the user: «Оцінка до запуску: середні час і вартість завершених прогонів цього агента; загальний час = максимум, вартість = сума; без історії — «—».» → AC-11, AC-13, AC-14
- 2026-12-15 — Finding actions → the user: «Accept, Dismiss і Turn into eval case — робочі (вже є). Learn і Reply to author — видимі, неактивні.» → AC-23
- 2026-12-15 — Views and trace → the user: «Columns і Tabs показують один і той самий запуск, перемикання його не перезапускає. View trace відкриває наявний RunTraceDrawer.» → AC-22, AC-25
- 2026-12-15 — Menu → the user: «У меню додаємо групу GLOBAL лише з Multi-Agent Review.» → AC-12
- 2026-12-15 — Scope → the user: non-goals `ci/` and `agent-runner/`, Agent Performance, Memory, Compose review, grounding gate changes; A merges first; separate sections for the boundaries with B and for the check commands; up to ~25 ACs, without extras → Non-goals, Boundaries, Check commands
- 2026-12-15 — Q1: 26 ACs — one plan or two? → the user: «Q1: A — два плани (P1 API, P2 екрани).» → Phases
- 2026-12-15 — Approval → the user: «Спеку A перевірив і затверджую.» → Status, including D1…D14 below
- 2026-12-15 — Boundaries, after the review of spec B; only Boundaries changed, no behaviour, so the spec stays `approved` → the user: «B може закомітити свою міграцію у власній гілці. Після оновлення від main з A вона видаляє її файл, snapshot і запис у журналі, бере main як є і генерує міграцію заново поверх міграції A. У main потрапляє лише ця, нова. Базу worktree B після цього створюємо заново. Жодну міграцію, яка вже є в main, ніхто не редагує.»; «server/src/adapters/mocks.ts — B змінює лише MockGitHubClient; A файл не чіпає, свої заглушки тримає в тестах; server/INSIGHTS.md і client/INSIGHTS.md — обидві лише дописують рядки в кінець; при конфлікті лишаємо рядки обох; номери планів: A — 018 і 019, B — 020, 021, 022.» → Boundaries
- 2026-12-15 — Derived (spec-creator, not in the user's list; accepted with the approval):
  - D1 The launch extends the existing `POST /pulls/:id/review` with `agentIds`, as the lab asks; the `agentId` and `all` requests stay as they are and create no multi-agent run → AC-1, NFR-2.
  - D2 Chained overlaps form one group; the limits L-1…L-4 → AC-8.
  - D3 An agent's take is its highest severity in the group. A `cancelled` agent has no take, like a failed one → AC-9.
  - D4 With fewer than two finished agents the block shows a text in place of groups → AC-24.
  - D5 A cancelled agent run stays `cancelled`. Today a late model answer turns it back to `done` → AC-5.
  - D6 A launch fetches missing PR files from GitHub, and an empty diff fails the run. Today it ends in an approval → AC-6.
  - D7 An estimate total is "—" when one ticked agent has no mean for it; the run's total cost is "—" when one finished agent's cost is unknown → AC-14, C-3.
  - D8 The enabled agents are ticked in advance; disabled agents are listed and can be ticked → AC-13, AC-14.
  - D9 The picker replaces "Run all enabled agents" and the single-agent items on the PR page. One ticked agent is allowed. After the start the results page opens → AC-13, AC-16.
  - D10 The menu item opens the newest run of the active repository, or Configure run. A run selector opens older runs; it is not in the design → AC-12, AC-17.
  - D11 Each running column has a Cancel button; it is not in the design. The PR page can only cancel all runs at once → AC-17.
  - D12 Statuses come from reading the run every 2 s, as on the eval pages. The log stream is opened only in the trace drawer → AC-18, AC-25.
  - D13 Learn and Reply to author appear only on the results page, not on the PR page → AC-23.
  - D14 The contract keeps the template names for the run and the column. `conflicts` becomes `groups`, because unanimous groups are shown too → C-3, C-6, C-7.
- 2026-12-16 — Estimate on Configure run before a PR is picked (asked while Plan 019 was written: AC-14 had no condition, lab-mar-2 shows no estimate) → the user: «оцінку показувати лише після вибору PR, як на lab-mar-2»; «Інших AC не змінюй, статус лишається approved.» → AC-14

## Traceability
| ID | User story | Goal | Edge cases | Verify level |
|----|------------|------|------------|--------------|
| AC-1 | US-1 | G1 | — | integration |
| AC-2 | US-1 | G1 | EC-1 | integration |
| AC-3 | US-2 | G2 | — | integration |
| AC-4 | US-2 | G2 | — | integration |
| AC-5 | US-2 | G2 | EC-6 | integration |
| AC-6 | US-2 | G5 | EC-13 | integration |
| AC-7 | US-5 | G2 | EC-4 | integration |
| AC-8 | US-3 | G3 | EC-10, EC-16 | unit |
| AC-9 | US-3 | G3 | EC-7, EC-9 | unit |
| AC-10 | US-3 | G3 | EC-8 | unit |
| AC-11 | US-1 | G1 | EC-11, EC-12 | integration |
| AC-12 | US-5 | G1 | EC-16 | unit |
| AC-13 | US-1 | G1 | EC-11, EC-18 | unit, manual (UI, with a record) |
| AC-14 | US-1 | G1 | EC-11 | unit, manual (UI, with a record) |
| AC-15 | US-1 | G1 | EC-1 | unit |
| AC-16 | US-1 | G1 | EC-17 | unit |
| AC-17 | US-2 | G2 | EC-4, EC-12, EC-14, EC-15 | unit, manual (UI, with a record) |
| AC-18 | US-2 | G2 | — | unit, manual (UI, with a record) |
| AC-19 | US-5 | G2 | EC-5 | unit, manual (UI, with a record) |
| AC-20 | US-3 | G3 | EC-3 | unit |
| AC-21 | US-2 | G5 | EC-2 | unit |
| AC-22 | US-4 | G4 | — | unit, manual (UI, with a record) |
| AC-23 | US-4 | G4 | — | unit |
| AC-24 | US-3 | G3 | EC-3, EC-7, EC-8, EC-9 | unit, manual (UI, with a record) |
| AC-25 | US-4 | G4 | — | unit |
| AC-26 | US-2 | G5 | EC-16 | unit |
| NFR-1 | — | G1 | — | integration |
| NFR-2 | — | G1 | — | integration |
| NFR-3 | — | G2 | — | unit, integration |
| NFR-4 | — | G4 | EC-19 | unit |
| NFR-5 | — | G4 | — | unit |
| C-1 | US-1 | G1 | — | integration (contract, field by field) |
| C-2 | US-1 | G1 | — | integration (contract, field by field) |
| C-3 | US-2 | G2 | — | integration (contract, field by field) |
| C-4 | US-2 | G2 | — | integration (contract, field by field) |
| C-5 | US-4 | G4 | — | integration (contract, field by field) |
| C-6 | US-3 | G3 | — | integration (contract, field by field) |
| C-7 | US-3 | G3 | — | integration (contract, field by field) |
| C-8 | US-1 | G1 | — | integration (contract, field by field) |
| C-9 | US-5 | G1 | — | integration (contract, field by field) |
| C-10 | US-1 | G5 | — | integration (contract, field by field) |
| U-1 | US-4 | G4 | EC-19 | via AC-22 |
| U-2 | US-2 | G5 | EC-13 | via AC-6 |
| U-3 | US-1 | G1 | EC-19 | via AC-14 |
| U-4 | US-2 | G5 | EC-19 | via AC-17 |
| U-5 | US-1 | G1 | — | via AC-2 |

Plans and tests cite `AC-n` / `NFR-n` / `C-n` / `U-n`; the plan header names this Spec ID. The plan's §13 maps every AC, NFR, C and U to tasks and tests, and the main session fills its Commit column after the commit.
