# Spec: Eval Pipeline — regression evals for a reviewer agent
Spec ID: SPEC-2026-12-10-eval-pipeline
Status: implemented — plans 014–017 built and verified (plan-verifier: no MISSING); verify:l06 34/34; 9 curated cases and live sensitivity runs; homework accepted by the mentor (2026-12-14)
Supersedes: —
Date: 2026-12-10 · Packages: server, client (reviewer-core is used as it is: review engine and grounding gate, unchanged) · Sources: L06 homework "Eval Pipeline для DevDigest" (user scenarios, "Можлива реалізація" 1–7, "Перевірка pnpm verify:l06", acceptance criteria, submission checklist); design: hw-design-1-turn-into-eval-case.png, hw-design-2-eval-dashboard.png, hw-design-3-agent-runs-trend.png, hw-design-4-compare-runs.png, hw-design-5-agent-evals-tab.png, hw-design-6-eval-case-modal.png, JSX findings.jsx, screen_agents.jsx, screen_skills.jsx, screen_cizruns.jsx, components2.jsx, chrome.jsx; code: reviews (run executor, diff loader, finding actions), agents (versions, skills), reviewer-core engine and grounding gate, template eval schema and contracts, client FindingCard, AgentEditor, sidebar. The homework names the file `specs/eval-pipeline.md`; the user chose the repo naming rule (`specs/README.md`), so this spec is `specs/2026-12-10-eval-pipeline.md`.

## Problem and user
A workspace owner changes a reviewer agent's system prompt, its model or a linked skill. Today they cannot tell whether the agent got better or worse. All they can do is run it on a live PR and read the findings by eye. The answer depends on whichever PR they pick, it costs a full review, and nothing is recorded for a later comparison. The accept and dismiss decisions on findings already say what a good review looks like, but nothing reuses them.

Today:
- Findings carry `accepted_at` / `dismissed_at`. Accept and dismiss clear each other, so a finding has at most one decision.
- The PR's changed files keep their GitHub patches once the PR page has loaded them. The seeded PR #482 has files with no patch.
- An agent edit that changes its config raises `agents.version` and stores a snapshot of the config, including the system prompt. A skill link change does not create a snapshot.
- The review engine (`reviewPullRequest` in reviewer-core) needs only a parsed diff, the agent inputs and an LLM provider. Its grounding gate drops findings whose lines do not overlap a diff hunk of their file. It reports kept and dropped findings, tokens and cost.
- The database has template tables `eval_cases` and `eval_runs`, where one `eval_runs` row is one run of one case. The shared contracts have template eval shapes: `EvalCaseInput`, `EvalRunRecord`, `EvalRunResult`, `EvalTrendPoint` and `EvalDashboard` in `eval-ci.ts`, plus `EvalRun`, `EvalCase` and `EvalOwnerKind` in `knowledge.ts`. Nothing reads or writes any of them, and the server has no eval module or route.
- The client has template strings (`messages/en/eval.json`, the shell `nav.eval` label, the agents `evals` tab label), and the shell maps `/eval` paths to the `eval` sidebar key. But the sidebar has no Eval Dashboard item, the agent editor has only the Config, Skills and Context tabs, and the finding card has only Accept and Dismiss.
- The client copies of `eval-ci.ts` and `knowledge.ts` already differ from the server's canonical copies.
- The repo's `evals/` package (`pnpm eval:*`, lab L06) evaluates Claude Code skills and agents. It is a different thing and is not part of this feature.

## Goals / Non-goals
**Goals**
- G1 The user turns an accepted or dismissed finding into an eval case, reviews and edits it before saving, and confirms a negative case explicitly → AC-11…AC-22, AC-26, AC-51…AC-64
- G2 A run is reproducible. It freezes the cases and the agent configuration at start, records agent version, model, dataset version and cost, and leaves the PR's reviews alone → AC-27, AC-29…AC-34, AC-36…AC-39
- G3 Metrics are mechanical and explained: recall, precision and grounding pass rate come from code with no model call, by the rule "same file + overlapping line range" → AC-1…AC-10, AC-35, AC-66, AC-68, AC-69, AC-98
- G4 The user can see, edit and delete the case set of an agent on its Evals tab, and start a run from it → AC-23…AC-25, AC-28, AC-65, AC-70…AC-77, AC-79
- G5 The user opens the run history and compares two configurations, with a warning whenever the comparison is not like for like → AC-67, AC-80…AC-89, AC-99, AC-100, AC-103…AC-105
- G6 One Eval Dashboard shows every agent's latest runs and their status → AC-48, AC-90…AC-97, AC-101
- G7 Failing dependencies are visible and never fail silently → AC-40…AC-45, AC-63, AC-64, AC-78, AC-96
- G8 The pipeline is checked without a model: `pnpm verify:l06` and a stub-model sensitivity test → AC-49, AC-50, AC-102

**Non-goals**
- Running a single case: "Run case", the ▶ button on a case row and the "Run on save" toggle (Q5). Every run takes the agent's whole case set.
- Creating a case by hand: the "New eval case" button, and the Case Editor extra task with a pasted diff and a chosen file and lines. A case is always made from a finding (Q5).
- "Promote vN" in Compare and "Run all agents" on the Dashboard (Q5).
- The "30 days" filter, the "Files" input tab, the linked issue in PR meta, and the Learn and Reply to author finding actions (Q5).
- Eval cases owned by a skill, and the extra task "eval of your own skill" (`evals/skills/…`).
- An LLM judge, or scoring of the explanation, severity, category or title. Matching is by location only (L-7).
- More than one trial per case, and statistical confidence over trials.
- Running a past agent version, or choosing another model for a run. A run always uses the agent's current configuration (D4).
- Intent, repo-intel (callers, repo map, rank note) and project context documents in an eval run (D4).
- Editing a saved case's diff or PR meta, or changing its kind.
- Streaming run progress over SSE (the client polls), and running cases in parallel.
- Evals in the MCP server or the CI runner; the lab `evals/` package and `pnpm eval:*`.
- Fixing the older drift between the server and client copies of `eval-ci.ts` and `knowledge.ts` (`AgentManifest`, `AgentVersionConfig`, `'openrouter'` in `ConformanceInput.provider`) (Q6).
- The extra tasks "hard gate before git push" and "Case Editor". The trend chart is the only extra task taken, and only as the optional end of P3.
- The homework's process deliverables. They are not product behaviour:
  - curating the ≥ 8 cases through the product (Q7);
  - the live three-run sensitivity experiment on deepseek-v4-flash (N1b);
  - the screenshot of a two-run comparison;
  - the video finding → case → run → metrics → prompt change → second run → comparison;
  - the PR text describing what `verify:l06` checks.

## User stories
- **US-1** As a workspace owner, I want to turn an accepted or dismissed finding into an eval case and check it before it is saved, so that the regression set is built from real review decisions.
- **US-2** As a workspace owner, I want to see, edit and delete an agent's saved cases and their expectations, so that the set stays correct.
- **US-3** As a workspace owner, I want to run the agent on a frozen set of cases, so that two runs measure the same thing.
- **US-4** As a workspace owner, I want recall, precision, grounding pass rate and the number of invalid citations for each run, so that I see what a change did.
- **US-5** As a workspace owner, I want the run history and a comparison of two runs with the metric deltas and the system prompt diff, so that I can tell which configuration is better.
- **US-6** As a workspace owner, I want each run to show its model, prompt version, dataset version and cost, so that I know what was measured and what it cost.
- **US-7** As a workspace owner, I want one dashboard with every agent's latest runs and their status, so that regressions are visible without opening each agent.
- **US-8** As the maintainer of this feature, I want `pnpm verify:l06` and a sensitivity test to check the pipeline without a model, so that it can be checked offline and in CI.

## Phases
The user set the phases (Clarifications).
- **P1** Data, API, the run engine, mechanical scoring, the eval contract module and `pnpm verify:l06` — AC-1…AC-50
- **P2** Turn into eval case, the case modal, and the Evals tab with cases, runs, history and Compare — AC-51…AC-89
- **P3** The Eval Dashboard and the sensitivity test — AC-90…AC-102. The trend chart is optional and is built last: AC-103…AC-105

## Acceptance criteria (EARS)

### P1 — Data, API, scoring, verify:l06

#### Match rule, formulas and their limits
A **labelled range** is one entry of a case's expected output: a file and an inclusive line range on the new side of the case diff. A **grounded finding** is a finding the agent returned that passed the engine's grounding gate.

Formulas, over the completed cases of a run (cases with status `error` are left out):
- `recall = must_find_matched / must_find_total`
- `precision = TP / (TP + FP)`, where TP = grounded findings labelled `must_find`, and FP = grounded findings labelled `must_not_flag` or `none`
- `grounding_pass_rate = kept / (kept + dropped)`, counting the model's findings before and after the grounding gate
- `invalid_citations = dropped`

Limits of the match rule (they apply as stated; no AC removes them):
- **L-1** *Two problems on overlapping lines.* Any grounded finding that overlaps a range counts as a match, even when it describes a different problem than the label. Recall can read too high.
- **L-2** *Line drift.* Ranges use new-side line numbers of the stored diff. Inside a case nothing drifts, because its diff is frozen. A finding made on an older head of the PR can point at lines that have since moved. Save refuses such a range (AC-20), and the user fixes it by hand.
- **L-3** *Neighbour lines.* There is no tolerance: a finding one line before or after the range is a miss.
- **L-4** *Wide findings.* A finding that spans many lines, or a whole file, overlaps every range inside it and raises recall.
- **L-5** *One finding, several ranges.* One finding marks every must_find range it overlaps as found, but counts once in TP.
- **L-6** *Renames.* Paths are compared by the new path only.
- **L-7** *Content is not judged.* Severity, category, title and explanation are ignored. A right location with a wrong explanation counts as found. A quality score would be a separate metric (non-goal).
- **L-8** *Unlabelled findings are false positives* (Q1). A real problem that nobody labelled lowers precision. A case set gives a fair precision only when it is labelled densely.
- **L-9** *Grounding pass rate ≠ hallucination accuracy.* The gate checks only that the cited lines lie inside a hunk of a file in the diff. For full-file finding kinds (`secret_leak`, `lethal_trifecta`, `phantom`, `hook`) it checks only that the file is in the diff. It never checks that the problem is real.

- **AC-1** (US-4) The scorer shall count a grounded finding as matching a labelled range when their file paths are equal (exact, case-sensitive) and the finding's lines `start_line`…`end_line` overlap the range's lines, both ends included.
  *Verify:* unit — range `src/a.ts` 10–12 → findings 12–15 and 11–11 match; 13–20 does not; `src/A.ts` 10–12 does not.
- **AC-2** (US-4) The scorer shall label each grounded finding of a case `must_find` when it matches a range of a must_find case, `must_not_flag` when it matches a range of a must_not_flag case, and `none` otherwise (C-13).
  *Verify:* unit — one finding per situation → the three labels.
- **AC-3** (US-4) The scorer shall compute recall as `must_find_matched / must_find_total`:
  - `must_find_total` is the number of ranges of the completed must_find cases;
  - `must_find_matched` is the number of those ranges matched by at least one grounded finding of the same case.

  *Verify:* unit — two must_find cases with 3 ranges in total, 2 of them matched → 2/3. One finding overlapping two ranges of its case marks both as matched (L-5).
- **AC-4** (US-4) The scorer shall compute precision as `TP / (TP + FP)` over the completed cases. TP is the number of grounded findings labelled `must_find`. FP is the number of grounded findings labelled `must_not_flag` or `none`.
  *Verify:* unit — a must_find case with 1 matching finding and 1 finding outside its ranges, plus a must_not_flag case with 1 finding in its range and 1 outside → TP 1, FP 3, precision 0.25.
- **AC-5** (US-4) The scorer shall compute `grounding_pass_rate` as `kept / (kept + dropped)` and `invalid_citations` as `dropped`. Kept and dropped are the numbers of model findings the grounding gate kept and dropped, summed over the completed cases.
  *Verify:* unit — cases with 3 kept / 1 dropped and 1 kept / 1 dropped → 4/6 and 2.
- **AC-6** (US-4) IF a metric's denominator is 0, THEN the system shall store and return that metric as null.
  *Verify:* unit — no completed must_find case → recall null; no grounded finding → precision null; no model finding → grounding pass rate null.
- **AC-7** (US-4) The scorer shall mark a must_find case `pass` when every one of its ranges is matched, and `fail` otherwise. It shall mark a must_not_flag case `pass` when no grounded finding of the case overlaps any of its ranges, and `fail` otherwise.
  *Verify:* unit — a must_find case with 2 ranges and 1 matched → fail; a must_not_flag case whose only finding lies outside its range → pass.
- **AC-8** (US-4) The scorer shall report `expected_count` and `got_count` per case:
  - for must_find: the number of its ranges, and the number of them matched;
  - for must_not_flag: 0, and the number of grounded findings that overlap its ranges.

  *Verify:* unit — a missed must_find → 1 / 0; a flagged must_not_flag → 0 / 1.
- **AC-9** (US-4) The scorer shall leave every case with status `error` out of the metrics and counts of AC-3…AC-5 and out of `cases_passed` and `cases_failed`.
  *Verify:* unit — the same run plus one errored case → identical metrics and pass/fail counts; `cases_errored` 1.
- **AC-10** (US-4) The system shall compute every metric and every case status from the stored expectations and the engine's findings alone, with no model call.
  *Verify:* unit — the scorer runs with an LLM stub that throws on any call as the only provider → no throw, the stub records 0 calls.

#### Cases
- **AC-11** (US-1) WHEN `GET /findings/:id/eval-case-draft` is called for an accepted finding, the API shall return a draft (C-5) with:
  - `kind` `must_find`;
  - `input_diff`: the three header lines `diff --git a/<file> b/<file>`, `--- a/<file>`, `+++ b/<file>` followed by the stored patch of the finding's file, all its hunks, and no other file;
  - `input_meta`: the PR title and description;
  - `expected_output`: one range with the finding's file, start line, end line, severity, category and title;
  - `agent_id`: the agent of the finding's review, or null when the review has no agent or that agent was deleted;
  - `existing_cases`: the cases already made from this finding.

  *Verify:* integration — accepted finding in a PR with 3 patched files → the draft diff holds only that file's hunks, and every field is as listed. A seeded review with no agent → `agent_id` null.
- **AC-12** (US-1) WHEN the draft is requested for a dismissed finding, the API shall return the draft of AC-11 with `kind` `must_not_flag`.
  *Verify:* integration — dismissed finding → `must_not_flag`, the other fields as in AC-11.
- **AC-13** (US-1) The draft's `name` shall be a slug of the finding's file name and lines, prefixed `must-find-` or `no-` by kind (e.g. `must-find-config-ts-12`, `no-ratelimit-ts-52-54`), with a suffix `-2`, `-3`, … when the draft's agent already has a case of that name, and with the file-name part cut from its end so that the whole name, suffix included, is at most 80 characters.
  *Verify:* unit — accepted finding at `src/config.ts:12` → `must-find-config-ts-12`; dismissed finding at `src/middleware/ratelimit.ts:52-54` → `no-ratelimit-ts-52-54`; the agent already has `must-find-config-ts-12` → `must-find-config-ts-12-2`. A finding at `src/components/<a 120-character file name>.tsx:12-14` → a name of at most 80 characters that starts `must-find-` and ends `-12-14`, and with that name taken → at most 80 characters ending `-12-14-2`; the create request accepts both (AC-18).
- **AC-14** (US-1) IF the finding is neither accepted nor dismissed, THEN the draft and the create request shall answer 409 `eval_case_finding_open` (C-17).
  *Verify:* integration — open finding → 409 on both routes; no case row.
- **AC-15** (US-1) IF no patch is stored for the finding's file in its PR, THEN the draft and the create request shall answer 409 `eval_case_no_diff`.
  *Verify:* integration — a finding of the seeded PR #482 (files without patches) → 409 on both routes.
- **AC-16** (US-1) IF the stored patch of the finding's file is larger than 65 536 bytes (UTF-8), THEN the draft and the create request shall answer 409 `eval_case_diff_too_large`.
  *Verify:* integration — a 70 000-byte patch → 409; a 65 000-byte patch → 200.
- **AC-17** (US-1) WHEN `POST /agents/:id/eval-cases` is called with a valid body (C-6), the API shall create the case for the agent in the path and answer 201 with the case (C-1). The case takes its kind, `input_diff` and `input_meta` from the source finding and its PR at that moment, by the rules of AC-11 and AC-12.
  *Verify:* integration — create for a dismissed finding → 201, kind `must_not_flag`, and the stored diff equals the three header lines of AC-11 followed by the file's stored patch. The same finding for a second agent → also 201.
- **AC-18** (US-2) The API shall accept a case name of 1–80 characters after trimming, and answer 400 `eval_case_invalid` for any other name, on create and update.
  *Verify:* integration — `"  "` and an 81-character name → 400; `" a "` → saved as `"a"`.
- **AC-19** (US-2) IF another case of the same agent already has the name, THEN create and update shall answer 409 `eval_case_name_taken`.
  *Verify:* integration — a second case named like the first → 409. The same name on another agent → 201.
- **AC-20** (US-1) The API shall accept `expected_output` only when it holds 1–10 ranges and each range has:
  - a `start_line` of 1 or more;
  - an `end_line` not before `start_line` (an absent `end_line` means `start_line`);
  - a `file` that is a file of the case diff;
  - lines that overlap at least one new-side hunk of that file.

  Otherwise it shall answer 400 `eval_case_invalid` with a message `expected_output[<index>]: <problem>` about the first failing range. `<problem>` is one of:
  - `file is not in the case diff`
  - `lines <a>-<b> are outside the diff hunks of <file>`
  - `end_line is before start_line`
  - `start_line must be 1 or more`

  A wrong count gives the message `expected_output: 1 to 10 ranges`.

  *Verify:* unit and integration — 0 and 11 ranges, `end_line` < `start_line`, an unknown file, a range outside the hunks, and a range in a deleted file's patch (no new-side lines) → 400 with the matching message. A range without `end_line` is stored with `end_line` = `start_line`.
- **AC-21** (US-1) IF the agent already has a case made from the same finding, THEN the create request shall answer 409 `eval_case_exists`.
  *Verify:* integration — the same finding twice for one agent → 201, then 409.
- **AC-22** (US-1) IF the agent already has 50 cases, THEN the create request shall answer 409 `eval_case_limit`.
  *Verify:* integration — 50 cases present → the 51st gets 409.
- **AC-23** (US-2) WHEN `GET /agents/:id/eval-cases` is called, the API shall return the agent's cases in creation order with the agent's dataset version (C-4). Each case carries `last_result` (C-3): its result in the newest `done`, `partial` or `failed` run that holds it with a status other than `pending`, or null.
  *Verify:* integration — 3 cases, one of them in a finished run → only that case has `last_result`. After the case is edited, the same result is still returned (EC-31).
- **AC-24** (US-2) WHEN `PUT /eval-cases/:id` is called with `name` and/or `expected_output` (C-7), the API shall check them by AC-18…AC-20, save them and answer 200 with the case (C-1). No request shall change a case's kind, diff or PR meta.
  *Verify:* integration — a valid new range → 200 with it. A body that also carries `kind` and `input_diff` → those stay unchanged.
- **AC-25** (US-2) WHEN `DELETE /eval-cases/:id` is called, the API shall delete the case and answer `{ ok: true }` (C-16), and the results of runs that held the case shall stay unchanged.
  *Verify:* integration — delete a case that was in a finished run → `GET /eval-runs/:id` returns the same result for it as before.
- **AC-26** (US-2) IF the source finding of a case is deleted (with its review), THEN the case shall stay, and its `source_finding_id` shall become null.
  *Verify:* integration — delete the review → the case is still listed with `source_finding_id` null and is part of the next run.
- **AC-27** (US-6) The system shall keep one dataset version per agent. It starts at 0 and grows by 1 on every case create, every case update that changes a stored value, and every case delete of that agent. An update that changes nothing shall leave it unchanged.
  *Verify:* integration — create, a PUT with the same values, a rename, a delete → 1, 1, 2, 3.
- **AC-28** (US-2) IF a well-formed (uuid) agent, case, run or finding id is unknown or belongs to another workspace, THEN every eval route shall answer 404 `not_found`.
  *Verify:* integration — an unknown id and an id of another workspace on each route → 404.

#### Runs
- **AC-29** (US-3) WHEN `POST /agents/:id/eval-runs` is called for an agent that has at least one case, the API shall create a run with status `queued` and answer 202 with it (C-8). The run records:
  - the agent version, provider, model, system prompt and strategy;
  - the agent's active skills with their versions (C-11);
  - the agent's dataset version at that moment.

  This holds for enabled and disabled agents alike.
  *Verify:* integration — 202 and the C-10 detail of the run show these values; a disabled agent gets a run too.
- **AC-30** (US-3) WHEN a run is created, the system shall copy every case of the agent into the run: name, kind, diff, PR meta and expected ranges. It shall execute and score the run only from that copy and the recorded configuration.
  *Verify:* integration — `cases_total` equals the agent's case count; the C-12 results carry the copied names and ranges.
- **AC-31** (US-3) IF any of these changes happens after a run was created, THEN that run's cases, expectations, configuration and results shall be the same as without the change:
  - a case is created, edited or deleted;
  - the agent's prompt, model or skills are changed.

  *Verify:* unit — a run over a fake case store with a held stub LLM; during the run a case is edited and another deleted, and the agent's system prompt is changed → the results and the C-10 configuration equal the originals. Integration — the same through the API on Postgres.
- **AC-32** (US-3) WHILE a run executes, the system shall review its cases one at a time in snapshot order. It shall call the review engine once per case, with:
  - the recorded system prompt, model, strategy and active skills;
  - the case diff;
  - a fixed task line that holds no PR text.

  It shall send no intent, callers, repo map, rank note or project-context input.
  *Verify:* integration — a stub provider captures the messages of a 2-case run: 2 calls, each with the system prompt, the skill block and its case diff, and no intent, callers, repo-skeleton or project-context section. The intent classifier is not called.
- **AC-33** (US-3) The system shall pass the case's PR title and description to the engine only as the untrusted PR-description data (title on the first line, then the description), and the case diff only as the untrusted diff data.
  *Verify:* integration — marker strings in the title, the description and a diff line appear in the captured messages only between the `pr-description` and `diff` untrusted delimiters.
- **AC-34** (US-3) The system shall move the run through these statuses:
  - from `queued` to `running` when its first case starts;
  - while running, raise `cases_done` by 1 when each case ends (pass, fail or error);
  - when the last case ends, set the final status, `finished_at` and `duration_ms`: `done` when no case errored, `partial` when at least one case errored and at least one completed, and `failed` when no case completed.

  *Verify:* integration — a held stub shows `running` with `cases_done` 1 of 3. Endings with 0, 1 and 3 errored cases → `done`, `partial`, `failed`.
- **AC-35** (US-4) WHEN a run reaches `done` or `partial`, the system shall store its metrics and counts computed by AC-1…AC-10 over its completed cases (C-8).
  *Verify:* integration — stub findings chosen per case → the stored recall, precision, grounding pass rate, TP, FP and invalid citations equal hand-computed values.
- **AC-36** (US-5) WHEN `GET /eval-runs/:id` is called, the API shall return the run with its recorded configuration and one result per snapshot case, in snapshot order (C-10, C-12, C-13). A case not run yet has status `pending`.
  *Verify:* integration — during a held run, finished cases show their status and the others `pending`.
- **AC-37** (US-5) WHEN `GET /agents/:id/eval-runs` is called, the API shall return the agent's 50 newest runs, newest first (C-9).
  *Verify:* integration — 52 runs → 50, ordered by `ran_at` descending.
- **AC-38** (US-6) The system shall record, per case, the engine's tokens in and out, cost and duration. Per run it shall record the sums over the completed cases. The run's `cost_usd` shall be null when the cost of any completed case is null.
  *Verify:* integration — stub costs 0.001 and 0.002 → 0.003. A model missing from the price table → `cost_usd` null for the case and the run.
- **AC-39** (US-3) An eval run shall create no review, finding, agent run or run trace, and shall change no PR's review status.
  *Verify:* integration — the row counts of reviews, findings, agent runs and run traces and the PR's last-reviewed SHA are equal before and after a run.
- **AC-40** (US-3) IF the agent has no case, THEN `POST /agents/:id/eval-runs` shall answer 409 `eval_no_cases` and create no run.
  *Verify:* integration — an agent without cases → 409; the runs list is empty.
- **AC-41** (US-3) IF a run of the same agent is `queued` or `running`, THEN `POST /agents/:id/eval-runs` shall answer 409 `eval_run_in_progress` and create no run.
  *Verify:* integration — two parallel POSTs with a held stub → one 202 and one 409. A run of another agent is still accepted.
- **AC-42** (US-3) IF no API key is configured for the agent's provider, THEN `POST /agents/:id/eval-runs` shall answer 409 `eval_model_unconfigured`, create no run and make no model call.
  *Verify:* integration — provider without a key → 409; the stub records 0 calls; no run row.
- **AC-43** (US-3) IF the engine call for a case fails, THEN the system shall set that case to `error` with the error message and go on with the next case. "Fails" covers a provider error, an answer still invalid after the engine's own retries, and a key removed during the run.
  *Verify:* integration — the stub throws for case 2 of 3 → case 2 `error` with the message, cases 1 and 3 scored, run `partial`.
- **AC-44** (US-3) IF the engine call for a case does not end within 120 s, THEN the system shall set that case to `error` with the message `timed out after 120 s` and go on with the next case.
  *Verify:* integration — with the limit shortened for the test, a stub that never answers → `error` with that message; the next case runs.
- **AC-45** (US-3) WHEN the API starts, the system shall set every run still `queued` or `running` to `failed` with the error `interrupted by server restart`, and every `pending` case of those runs to `error`.
  *Verify:* integration — insert a `running` run with pending cases, build the app → `failed` with that error; the cases are `error`.
- ~~**AC-46**~~ (removed) — agent deleted while its run executes; removed in review (Clarifications, 2026-12-10).
- ~~**AC-47**~~ (removed) — database write failure while a run executes; removed in review (Clarifications, 2026-12-10).
- **AC-48** (US-7) WHEN `GET /eval/dashboard` is called, the API shall return (C-14, C-15):
  - every agent of the workspace, by name, with its case count, its newest `done` or `partial` run, its `queued` or `running` run, and `recall_series`: the recall values of its 10 newest `done` or `partial` runs, oldest first, with null recalls left out (0–10 values);
  - the 20 newest runs of the workspace, newest first.

  *Verify:* integration — 2 agents, one with 12 finished runs and one running run → series of 10, `active_run` set; the agent without runs has nulls and an empty series; `recent_runs` holds at most 20.

#### verify:l06
- **AC-49** (US-8) WHEN `pnpm verify:l06` runs in `server/`, it shall run the scoring tests (AC-1…AC-10), the unit snapshot test (AC-31), the contract-copy test (NFR-2), the stub-model sensitivity test (AC-102) and the eval integration test, and exit 0 when they all pass. The eval integration test checks that the migrations apply and that the eval routes answer.
  *Verify:* integration (repository check) — run the command with no provider keys set → exit 0; the reporter lists those test files.
- **AC-50** (US-8) IF Docker is not available, THEN `pnpm verify:l06` shall report the tests that need Postgres (the eval integration test and the sensitivity test of AC-102) as skipped and exit 0 when the other tests pass.
  *Verify:* integration (repository check) — run with Docker stopped → those test files are skipped and the command exits 0.

### P2 — Turn into eval case, case modal, Evals tab

#### Turn into eval case
- **AC-51** (US-1) WHILE a finding is accepted or dismissed, its expanded card shall show a "Turn into eval case" button after Dismiss, with a title that depends on the decision:
  - accepted: "Create a 'must find' eval case from this finding";
  - dismissed: "Create a 'must NOT comment' eval case from this dismissal".

  An open finding shall not show the button.
  *Verify:* unit — accepted, dismissed and open fixtures → the button with each title, and no button for the open one. Manual (UI, with a record) — a screenshot compared with hw-design-1.
- **AC-52** (US-1) WHEN the user activates "Turn into eval case", the client shall send one draft request and open the case modal, with a loading state until the draft arrives.
  *Verify:* unit — click → exactly one GET of the draft; the loading state shows while it is pending.
- **AC-53** (US-1) WHEN the draft arrives, the modal shall show:
  - the title "Eval case · <name>";
  - the subtitle "Seeded from an accepted finding · assert the expected output" or "Seeded from a dismissed finding · assert the expected output";
  - a banner "Positive case — MUST find “<title>” at <file>:<lines>" or "Negative case — MUST NOT comment on <file>:<lines> (<title>)", where `<lines>` is `a` or `a-b`;
  - the Agent picker and the Name field;
  - the Input tabs Diff and PR meta;
  - the Expected output editor holding the ranges as JSON;
  - Cancel and Save in the footer.

  *Verify:* unit — the accepted and dismissed fixtures → the texts above. Manual (UI, with a record) — a screenshot compared with hw-design-6.
- **AC-54** (US-1) The Diff tab shall show the case diff read-only as plain text: added lines on the add background, removed lines on the delete background, and `@@` lines in the accent colour. The PR meta tab shall show the PR title and description read-only, or "No description" when the description is empty.
  *Verify:* unit — a diff fixture → the line backgrounds by prefix; an empty body → "No description".
- **AC-55** (US-1) The Agent picker shall list the workspace's agents by name and preselect the draft's `agent_id`. When `agent_id` is null, it shall select none.
  *Verify:* unit — `agent_id` of the second agent → it is selected; null → no selection.
- **AC-56** (US-1) The Expected output header shall show "valid JSON" while the editor holds a valid array by the rules of AC-20 (checked against the case diff in the browser). Otherwise it shall show "invalid JSON" with the first problem, using AC-20's messages and `not valid JSON` for text that does not parse. For a must_not_flag case, the header text shall be "Expected: no finding here" and the valid badge "assert empty".
  *Verify:* unit — valid ranges, broken JSON and a range outside the hunks → "valid JSON", "not valid JSON", the AC-20 hunk message. The must_not_flag fixture → "Expected: no finding here" and "assert empty".
- **AC-57** (US-1) WHEN the user clicks "Finding skeleton" while the editor holds a valid array with fewer than 10 ranges, the editor shall append `{ "severity": "WARNING", "category": "bug", "title": "", "file": <first file of the diff>, "start_line": <first new-side line of its first hunk>, "end_line": <the same line> }`. While the JSON is invalid or holds 10 ranges, the button shall be disabled.
  *Verify:* unit — click on a 1-range array → 2 ranges, the second as described; with invalid JSON → disabled.
- **AC-58** (US-1) WHILE the expected output is invalid by AC-56, no agent is selected, or the selected agent already has a case from this finding, the Save button shall be disabled.
  *Verify:* unit — each of the three conditions alone → Save disabled; none of them → enabled.
- **AC-59** (US-1) WHILE the case is must_not_flag, the footer shall show the checkbox "I confirm the agent must not comment on this range", unticked when the modal opens, and Save shall stay disabled until it is ticked.
  *Verify:* unit — the must_not_flag fixture → unticked box and Save disabled; tick → Save enabled; reopen → unticked again. The must_find fixture → no checkbox.
- **AC-60** (US-1) WHEN the selected agent already has a case from this finding (`existing_cases`), the modal shall show "Already an eval case: <name>" with a link to that agent's Evals tab.
  *Verify:* unit — `existing_cases` holding the selected agent → the text and a link to `/agents/<id>?tab=evals`; another agent selected → no text.
- **AC-61** (US-1) WHEN the user clicks Save, the client shall send one create request (C-6). On success it shall close the modal, show "Saved eval case <name> for <agent>", and refresh that agent's case list.
  *Verify:* unit — Save → one POST with `source_finding_id`, `name`, `expected_output`; 201 → the modal closes, the toast shows, the case-list query of that agent is invalidated.
- **AC-62** (US-1) WHEN the user closes the modal with Cancel, × or Esc, the client shall send no create request and store nothing.
  *Verify:* unit — each of the three → no POST.
- **AC-63** (US-1) IF the draft request fails, THEN the modal shall show, with only a Close button:
  - for `eval_case_no_diff`: "No diff is stored for this file (binary, too large for GitHub, or not loaded), so it cannot become an eval case.";
  - for `eval_case_diff_too_large`: "This file's diff is larger than 64 KB and cannot become an eval case.".

  For any other failure it shall show the error and a Retry button that repeats the request.
  *Verify:* unit — the two codes → their texts and Close only; a 500 → the error and Retry; Retry → a second GET.
- **AC-64** (US-1) IF the create request fails, THEN the modal shall stay open with the user's edits and show the error message. For `eval_case_name_taken` the message shall be "Another eval case of this agent is already named <name>".
  *Verify:* unit — 409 `eval_case_name_taken` → the text, the edited JSON kept; a 400 → the server message.

#### Evals tab
- **AC-65** (US-2) The agent editor shall show an "Evals" tab after Context, opened by `?tab=evals`.
  *Verify:* unit — the tabs in order Config, Skills, Context, Evals; `?tab=evals` renders the Evals tab.
- **AC-66** (US-4) The Evals tab shall show a metric strip of the agent's newest `done` or `partial` run, with the cards RECALL, PRECISION, GROUNDING and CASES PASSED (`<passed>/<total>`).
  - Each percentage is rounded to a whole number, or shows "—" when null.
  - Each card shows a delta against the previous `done` or `partial` run, as "▲ <n>pt" or "▼ <n>pt", where n = round(|new − old| × 100). There is no delta when n is 0 or either value is null.
  - The GROUNDING card shows "<N> invalid citation(s)" below its value.

  *Verify:* unit — runs with recall 0.78 then 0.82 → "82%" and "▲ 4pt"; null precision → "—" without delta; invalid citations 3 → "3 invalid citations".
- **AC-67** (US-5) IF the newest and the previous `done` or `partial` runs have different dataset versions, THEN the strip shall show "dataset changed" in place of every delta.
  *Verify:* unit — d3 then d4 → "dataset changed" on each card, no ▲/▼.
- **AC-68** (US-4) WHILE the agent has no `done` or `partial` run, the strip shall show "—" in every card and no delta.
  *Verify:* unit — empty runs list → four "—".
- **AC-69** (US-4) The Evals tab shall show the line "Scoring is mechanical — a finding counts when file matches and line ranges overlap. No model call in the scorer." and a link "View full dashboard →" to `/eval/<agentId>`.
  *Verify:* unit — the text, and the link's href.
- **AC-70** (US-2) The Evals tab shall list the agent's cases in C-4 order. Each row shows:
  - a status icon: pass, fail, error or never run;
  - the name;
  - a "must find" or "must not flag" tag;
  - the text "expected <n> finding(s), got <m>", "error: <message>" or "never run";
  - a chip with "<SEVERITY> · <category>" of the first range for must_find, or "assert empty" for must_not_flag;
  - an Edit button and a Delete button.

  *Verify:* unit — a fixture with pass, fail, error and never-run cases → those icons and texts. Manual (UI, with a record) — a screenshot compared with hw-design-5.
- **AC-71** (US-2) The case list header shall show "Eval cases", a badge "<passed> / <all cases of the agent> passing" (passed counted from the cases' last results; cases without a result count in the total, as in hw-design-5), a badge "<n> cases", and the dataset version as "d<n>".
  *Verify:* unit — 5 cases, of which 3 passed, 1 failed and 1 never ran → "3 / 5 passing", "5 cases", "d7".
- **AC-72** (US-2) WHILE the agent has no case, the Evals tab shall show "No eval cases yet. Turn an accepted or dismissed finding into an eval case from a pull request's Agent runs tab." and disable "Run all evals".
  *Verify:* unit — empty list → the text, and the button disabled.
- **AC-73** (US-2) WHEN the user activates a case row or its Edit button, the client shall open the case modal in edit mode:
  - title "Eval case · <name>", subtitle "<agent name> · simulate a PR and assert the expected output";
  - the name and the expected output editable, Diff and PR meta read-only;
  - no Agent picker and no confirmation checkbox;
  - Save, gated by AC-56 alone, sends one update request (C-7).

  *Verify:* unit — edit a must_not_flag case → no checkbox, Save enabled with valid JSON; Save → one PUT.
- **AC-74** (US-2) WHILE the edited case has a last result, the modal shall show "Last run passed", "Last run failed" or "Last run error", followed by:
  - for pass and fail: " · expected <n> finding(s), got <m> · <seconds, 1 decimal>s · $<cost>", with "—" for an unknown cost;
  - for error: " · <message>".

  *Verify:* unit — a pass result of 1 800 ms and $0.02 → "Last run passed · expected 1 finding, got 1 · 1.8s · $0.02"; a null cost → "… · 1.8s · —"; an error result → "Last run error · timed out after 120 s"; never run → no box.
- **AC-75** (US-2) WHEN the user activates Delete on a case, the client shall ask "Delete eval case <name>? Past runs keep their results." and send one delete request only after confirmation.
  *Verify:* unit — confirm → one DELETE and the row disappears after the refetch; cancel → no request.
- **AC-76** (US-3) WHEN the user clicks "Run all evals", the client shall send one run request. While the agent's run is `queued` or `running`, the client shall disable the button and show "Running <cases_done> / <cases_total> cases…".
  *Verify:* unit — click → one POST; a running run with 2 of 5 cases done → the disabled button and "Running 2 / 5 cases…".
- **AC-77** (US-3) WHILE a run of the agent is `queued` or `running`, the client shall read the agent's runs again every 2 s. WHEN the run ends, the client shall refresh the case list and the strip and show a toast:
  - for `done` or `partial`: "Eval run finished — <passed>/<total> cases passed";
  - for `failed`: "Eval run failed: <error>".

  *Verify:* unit — fake timers: a running → done sequence → GETs every 2 000 ms, polling stops, the toast shows, the cases query is invalidated. A reload during the run resumes polling from the first GET.
- **AC-78** (US-3) IF the run request answers `eval_model_unconfigured`, `eval_run_in_progress` or `eval_no_cases`, THEN the Evals tab shall show the matching text:
  - `eval_model_unconfigured`: "No API key for <provider> — add one in Settings", with a link to the API keys settings page;
  - `eval_run_in_progress`: "A run of this agent is already in progress";
  - `eval_no_cases`: "Add an eval case first".

  *Verify:* unit — each 409 code → its text; the first one has the link to `/settings/api-keys`.
- **AC-79** (US-2) IF loading the agent's cases or runs fails, THEN the Evals tab shall show the error and a Retry button that repeats the failed request.
  *Verify:* unit — a 500 on the cases GET → error and Retry; Retry → a second GET.

#### Run history and Compare
- **AC-80** (US-5, US-6) The Evals tab shall show a runs table, newest first, with these columns:
  - a select box;
  - Ran at (local time, `YYYY-MM-DD HH:mm`);
  - Version `v<agent_version>`;
  - Model;
  - Dataset `d<n>`;
  - Status;
  - Recall, Precision and Grounding, each a bar with a whole percentage, or "—" when null;
  - Pass `<cases_passed>/<cases_total>`;
  - Cost `$` with 2 decimals, or 4 decimals below $0.01, or "—" when null.

  *Verify:* unit — a fixture of 3 runs → the cells as listed, including "$0.23", "$0.0012" and "—". Manual (UI, with a record) — a screenshot compared with hw-design-3's table.
- **AC-81** (US-5) The Status column shall show "Queued", "Running <cases_done>/<cases_total>", "Partial · <n> errored", or "Failed" with the run's error as its tooltip, and nothing for `done`.
  *Verify:* unit — one run of each status → those labels; the failed run's title attribute holds the error.
- **AC-82** (US-5) The table shall offer a select box only on `done` and `partial` runs. WHEN the user ticks a run while two runs are ticked, the table shall untick the one ticked first.
  *Verify:* unit — tick A, B, C → B and C ticked; queued, running and failed rows have no select box.
- **AC-83** (US-5) The table header shall show "Select two runs to compare" while none is ticked and "<n> selected" otherwise, and the Compare button shall be enabled only while exactly two runs are ticked.
  *Verify:* unit — 0, 1 and 2 ticked → the texts; Compare disabled, disabled, enabled.
- **AC-84** (US-5) WHEN the user clicks Compare, the client shall load both runs' details and open the Compare modal, with the older run (by `ran_at`) as old:
  - title "Compare runs · v<old> → v<new>";
  - subtitle "Old prompt vs new — metric deltas and prompt diff on dataset d<n>", or "… on datasets d<a> / d<b>" when they differ;
  - cards Recall, Precision and Grounding as "<old>% → <new>%" with "▲ <n>pt" or "▼ <n>pt";
  - a Cost card as "<old> → <new>" with "▲" or "▼" and the absolute difference in 2 decimals (4 below 0.01);
  - "—" and no delta for a null value;
  - a Close button.

  Deltas are coloured by meaning: for Recall, Precision and Grounding a rise is `--ok` and a fall `--crit`; for Cost a rise is `--crit` and a fall `--ok`.
  *Verify:* unit — v6 (0.78 / 0.93 / 0.94 / 0.21) and v7 (0.82 / 0.91 / 0.95 / 0.23) → "78% → 82% ▲ 4pt" in `--ok`, "93% → 91% ▼ 2pt" in `--crit`, "94% → 95% ▲ 1pt" in `--ok`, "0.21 → 0.23 ▲ 0.02" in `--crit`; a cost fall → `--ok`. Manual (UI, with a record) — the homework's comparison screenshot, compared with hw-design-4.
- **AC-85** (US-5) The Compare modal shall show "System prompt diff", a legend "v<old> (old)" and "v<new> (new)", and the two system prompts compared word by word:
  - removed words struck through on the delete background;
  - added words on the add background;
  - unchanged words plain.

  WHEN the two prompts are equal, the modal shall show "System prompt unchanged" above the prompt.
  *Verify:* unit — prompts that differ by one added sentence → only its words on the add background; equal prompts → the text.
- ~~**AC-86**~~ (removed) — configuration-difference lines (model, skills) in Compare; removed in review (Clarifications, 2026-12-10).
- **AC-87** (US-5) IF the two runs have different dataset versions, THEN the Compare modal shall show the warning "Different case sets: d<a> vs d<b> — metric deltas are not comparable." above the cards.
  *Verify:* unit — d3 and d4 → the warning; d4 and d4 → none.
- **AC-88** (US-5) IF either run is `partial`, THEN the Compare modal shall show "Run v<n> finished with <k> errored case(s) — its metrics cover <m> of <total> cases." above the cards, one line per partial run.
  *Verify:* unit — a partial run with 1 of 5 cases errored → "… 1 errored case(s) — its metrics cover 4 of 5 cases."
- **AC-89** (US-5) IF loading a run's details for Compare fails, THEN the modal shall show the error and a Retry button that repeats the failed request.
  *Verify:* unit — a 500 on one detail GET → error and Retry; Retry → that GET again.

### P3 — Eval Dashboard and sensitivity

#### Dashboard
- **AC-90** (US-7) The sidebar shall show "Eval Dashboard" with the Gauge icon in the SKILLS LAB group after Conventions, linking to `/eval`, and marked active on every `/eval` page.
  *Verify:* unit — the nav renders the item after Conventions; pathname `/eval/<id>` → the item is active.
- **AC-91** (US-7) The `/eval` page shall show:
  - the breadcrumb "Skills Lab › Eval Dashboard";
  - the title "Eval Dashboard";
  - the subtitle "Regression harness across all reviewer agents · pick an agent to see its runs";
  - an AGENTS section with one row per agent of C-14.

  *Verify:* unit — a fixture with 3 agents → 3 rows in name order. Manual (UI, with a record) — a screenshot compared with hw-design-2.
- **AC-92** (US-7) Each agent row shall show:
  - the agent name and a model chip;
  - "Last run v<version> · <ran at> · <passed>/<total> pass", or "No eval runs yet";
  - "Running <cases_done>/<cases_total>" while it has an active run;
  - a recall sparkline when its series has at least 2 points;
  - RECALL, PREC and GROUND as whole percentages, or "—".

  Activating the row shall open `/eval/<agentId>`.
  *Verify:* unit — an agent with runs, one without runs and one with an active run → the texts; a series of 1 point → no sparkline; click → navigation.
- **AC-93** (US-7) The `/eval` page shall show "Recent eval runs · all agents" with the 20 newest runs of C-14. Each row shows:
  - the agent name, ran at and version;
  - recall, precision and grounding bars with whole percentages ("—" when null);
  - pass `<passed>/<total>`;
  - the AC-81 status label for runs that are not `done`.

  Activating a row shall open `/eval/<agentId>`.
  *Verify:* unit — a fixture with a done, a running and a failed run → the cells and the two labels; click → navigation.
- **AC-94** (US-7) WHILE the workspace has no eval run, the recent runs section shall show "No eval runs yet. Turn findings into eval cases and run them from an agent's Evals tab."
  *Verify:* unit — empty `recent_runs` → the text.
- **AC-95** (US-7) WHILE any run on the `/eval` page is `queued` or `running`, the page shall read the dashboard again every 2 s, and shall stop when none is.
  *Verify:* unit — fake timers: an active run → GETs every 2 000 ms; after it ends → no further GET.
- **AC-96** (US-7) IF loading the dashboard fails, THEN the page shall show the error and a Retry button that repeats the request.
  *Verify:* unit — a 500 → error and Retry; Retry → a second GET.
- **AC-97** (US-7) The `/eval/<agentId>` page shall show:
  - an "All agents" link to `/eval`;
  - the breadcrumb "Skills Lab › Eval Dashboard › <agent>";
  - the agent name with a model chip;
  - "Regression harness · <n> runs on the <k>-case set · d<v>";
  - an agent selector that opens another agent's page;
  - a "Run eval" button that behaves as AC-76…AC-78.

  *Verify:* unit — the texts; choosing another agent → navigation to its page; Run eval → one POST. Manual (UI, with a record) — a screenshot compared with hw-design-3.
- **AC-98** (US-4) The agent page shall show the cards RECALL, PRECISION and GROUNDING PASS RATE, each with:
  - the newest `done` or `partial` run's whole percentage, or "—";
  - a delta against the previous `done` or `partial` run as "↑ 0.04" or "↓ 0.02", or "dataset changed" when their dataset versions differ;
  - a sparkline of that metric over the last 10 `done` or `partial` runs.

  The GROUNDING PASS RATE card shall also show "<N> invalid citation(s)".
  *Verify:* unit — recall 0.78 → 0.82 → "82%" and "↑ 0.04"; d3 → d4 → "dataset changed"; invalid citations 2 → "2 invalid citations".
- **AC-99** (US-5) WHEN the newest `done` or `partial` run is at least 1 point lower (after rounding to whole percent) in recall, precision or grounding pass rate than the previous `done` or `partial` run with the same dataset version, the agent page shall show a warning banner. It holds one sentence "<Metric> dipped <n> pts on v<version>" per lower metric, joined by " · ".
  *Verify:* unit — precision 0.93 → 0.91 on v7 → "Precision dipped 2 pts on v7"; a drop on a different dataset version, or a 0.4-point drop → no banner.
- **AC-100** (US-5) The agent page shall show the runs table and the Compare flow of AC-80…AC-89 for that agent.
  *Verify:* unit — the page renders the same table; ticking two runs and Compare opens the modal.
- **AC-101** (US-7) IF the agent id in the URL is unknown, THEN the agent page shall show "Agent not found" and a link to `/eval`.
  *Verify:* unit — a 404 for the runs GET → the text and the link.

#### Sensitivity
- **AC-102** (US-8) WHEN three runs are made on the same dataset version with a baseline, a changed and a deliberately bad system prompt, and a stub model answers each prompt with fixed findings, the system shall report precision(changed) < precision(baseline) and recall(bad) < recall(baseline), with the same dataset version on all three runs. The stub answers:
  - baseline: one finding on every must_find range;
  - changed: the baseline findings plus one finding outside every range;
  - bad: one finding outside every range per case.

  *Verify:* integration — a run on the baseline prompt, then two agent edits (changed, bad) each followed by a run, through the API with the stub keyed by prompt text → the two inequalities hold, all three runs have the same `dataset_version`, and the stub records one call per case per run.

#### Trend chart (optional, built last)
- **AC-103** (US-5) WHERE the optional trend chart is built, the agent page shall show "Metric trend" with Recall, Precision and Grounding lines over the `done` and `partial` runs, oldest left, with a legend. With fewer than 2 such runs it shall show "Run at least two evals to see a trend" instead.
  *Verify:* unit — 5 runs → 3 series of 5 points; 1 run → the text. Manual (UI, with a record) — a screenshot compared with hw-design-3's chart.
- **AC-104** (US-5) WHERE the optional trend chart is built, hovering or focusing a point shall show a tooltip with the run's ran at, model, `v<agent_version>`, `d<dataset_version>`, cost ("—" when null) and "1 trial".
  *Verify:* unit — focus the third point → those values of the third run.
- **AC-105** (US-5) WHERE the optional trend chart is built, a point whose dataset version differs from the previous point's shall carry a marker, and its tooltip shall add "Case set changed (d<a> → d<b>) — not comparable with the previous point".
  *Verify:* unit — runs on d3, d3, d4 → a marker on the third point only, with that line.

## Edge cases
- **EC-1** The finding is still open → AC-51, AC-14
- **EC-2** No patch is stored for the finding's file (a binary file, a file too large for GitHub, or the seeded PR) → AC-15, AC-63
- **EC-3** The file's patch is over 64 KB → AC-16, AC-63
- **EC-4** The PR moved after the review, so the finding's lines lie outside the stored hunks (L-2) → AC-20, AC-56, AC-58
- **EC-5** A deleted file or a pure-deletion patch has no new-side line → AC-20
- **EC-6** The finding's review has no agent (seed) or its agent was deleted → AC-11, AC-55, AC-58
- **EC-7** The same finding is turned into a case twice: for the same agent → AC-21, AC-60; for another agent it is allowed → AC-17
- **EC-8** Two cases of one agent get the same name → AC-19, AC-64
- **EC-9** The 51st case of an agent → AC-22
- **EC-10** The PR's files change between the draft and Save → AC-17 (save rebuilds the input from the finding), AC-20
- **EC-11** The source finding is deleted later → AC-26
- **EC-12** A case or the agent changes while a run executes → AC-31
- ~~**EC-13**~~ (removed with AC-46) — the agent is deleted while its run executes; behaviour left unspecified
- **EC-14** Double click on Run, or two tabs starting a run → AC-41
- **EC-15** No API key, or the key removed during a run → AC-42, AC-43, AC-78
- **EC-16** The provider fails, answers with invalid output, or hangs → AC-43, AC-44
- **EC-17** The server restarts during a run → AC-45
- ~~**EC-18**~~ (removed with AC-47) — a database write fails during a run; behaviour left unspecified
- **EC-19** Every case of a run errors → AC-34 (`failed`), AC-6
- **EC-20** The agent returns no finding → AC-6 (precision null), AC-7
- **EC-21** One finding overlaps two ranges; two findings overlap one range → AC-1, AC-3, AC-4 (L-5)
- **EC-22** Two different problems on the same line → AC-1 (L-1)
- **EC-23** The agent cites the line next to the labelled one → AC-1 (L-3)
- **EC-24** A finding spans the whole file → AC-1 (L-4)
- **EC-25** A full-file finding kind passes the gate without a hunk check → AC-1, AC-5 (L-9)
- **EC-26** The model cites a file or lines outside the diff → AC-5 (counted as an invalid citation)
- **EC-27** The model has no price → AC-38, AC-80
- **EC-28** Runs with different dataset versions are compared or charted → AC-67, AC-87, AC-98, AC-99, AC-105
- **EC-29** A partial run is compared → AC-88
- **EC-30** Two runs with identical system prompts are compared → AC-85
- **EC-31** A case is edited after its last run; its row keeps that run's result until the next run (D3) → AC-23, AC-70
- **EC-32** A disabled agent is evaluated → AC-29
- **EC-33** The user reloads or leaves the page during a run → AC-77, AC-95
- **EC-34** Prompt-injection text in the diff, the PR title or the PR description → AC-33
- **EC-35** HTML or Markdown in titles, names, the diff, error messages or system prompts → NFR-4
- **EC-36** An unknown agent id in the dashboard URL → AC-101
- **EC-37** An agent without runs → AC-68, AC-92
- **EC-38** An agent with more than 50 runs → AC-37

## Failing dependencies
| Dependency | Failure (error, timeout, empty, stale) | AC |
|------------|----------------------------------------|----|
| LLM | no API key for the agent's provider | AC-42, AC-78 |
| LLM | provider error, invalid output after the engine's retries, key removed during a run | AC-43 |
| LLM | no answer within 120 s | AC-44 |
| LLM | model missing from the price table | AC-38 |
| DB | a read fails (cases, runs, run details, dashboard) | AC-79, AC-89, AC-96 |
| DB | a draft or save request fails | AC-63, AC-64 |
| API process | restart during a run | AC-45 |
| GitHub / git | not called: the draft reads the PR's stored files; a missing patch is | AC-15 |
| Stale data | finding lines outside the stored hunks (PR moved) | AC-20, AC-58 |
| Stale data | case changed after its last result | AC-23 (EC-31) |
| Stale data | dataset changed between runs | AC-67, AC-87, AC-98 |

## Non-functional requirements
- **NFR-1** cost: A run of n cases shall make exactly n review-engine calls, each one structured model call. Each case diff holds one file, so the engine takes one pass; the engine's re-asks and the adapter's transport retries happen inside that call. The run shall make no other model call. Drafts, case create / update / delete, scoring, run listing, run details, the dashboard and `pnpm verify:l06` shall make none. *Verify:* integration — stub provider call counts: a run of 3 cases → 3; each other route → 0.
- **NFR-2** compatibility: The eval API shapes C-1…C-16 shall be defined in one shared contract module of their own. It starts from the template shapes `EvalCaseInput`, `EvalRunRecord`, `EvalRunResult`, `EvalTrendPoint` and `EvalDashboard`, which no other contract module exports any longer. The rules:
  - the server and client copies of that module shall be byte-identical;
  - the rest of `eval-ci.ts` and all of `knowledge.ts` shall stay as they are in both copies (Q6).

  *Verify:* unit — a test in `pnpm verify:l06` reads both copies of the module as text and compares them byte for byte; the server and client typechecks pass, each barrel exporting each name once.
- **NFR-3** compatibility: The feature shall add database migrations only after `0015`, and shall change no existing migration file and no existing review, finding or agent row. *Verify:* integration (repository check) — the branch diff against `main` adds migration files numbered from `0016` and changes none before it; the eval integration test applies all migrations to an empty database.
- **NFR-4** security: The client shall render as plain text, never as HTML or Markdown:
  - finding titles copied into a case, case names and ranges;
  - the case diff and the PR title and description;
  - agent finding titles in run results;
  - error messages;
  - both system prompts in Compare.

  *Verify:* unit — a title `<img src=x onerror=alert(1)>` and a description `**bold**` render as literal text, with no `<img>` and no `<strong>`, in the modal, the case row and Compare.
- **NFR-5** i18n: Every new UI string shall come from the client's English message files: the `eval` namespace, `prReview` for the finding button, `shell` for the sidebar item, and `agents` for the tab label. *Verify:* unit — the new components render under a message provider that fails the test on a missing key.
- ~~**NFR-6**~~ (removed) — accessible names of the new controls; removed in review (Clarifications, 2026-12-10).
- **NFR-7** compatibility: `pnpm verify:l06` shall pass with no provider API key set and no network access to a model provider. *Verify:* integration (repository check) — run it with every provider key unset → exit 0; the hermetic test setup is active (no live call).

## Design references
| Frame / screenshot | What it shows (state) | AC |
|--------------------|-----------------------|----|
| hw-design-1-turn-into-eval-case.png | filled: expanded finding with Accept, Dismiss, Learn, "Turn into eval case", Reply to author | AC-51; Learn and Reply to author are not added (Non-goals) |
| hw-design-2-eval-dashboard.png | filled: agent rows with sparkline and RECALL / PREC / CITE; recent runs of all agents | AC-91…AC-93; "CITE" becomes "GROUND" (D2); the "Run all agents" button is not built (Q5); status labels added |
| hw-design-3-agent-runs-trend.png | filled: agent view with selector, "30 days", "Run eval", regression banner, metric cards, Metric trend, Recent runs with 2 selected, Compare | AC-97…AC-100, AC-103…AC-105 (optional); "30 days" is not built (Q5); the table adds Model, Dataset and Status (US-6); the banner has no cause sentence (D8); "Citation accuracy" becomes "Grounding pass rate" (D2); "20-trace gold set" becomes "<k>-case set · d<v>" |
| hw-design-4-compare-runs.png | filled: Compare v6 → v7, four delta cards, word-level system prompt diff, Close, Promote v7 | AC-84, AC-85; "Promote v7" is not built (Q5); "Citation" becomes "Grounding"; the warnings (AC-87, AC-88) are added, with no design source; delta colours are semantic, so a rising cost is red and a falling one green (AC-84) |
| hw-design-5-agent-evals-tab.png | filled: Evals tab metric strip with "TRACES PASSED", case rows with status icon and chip, "Run all evals", "New eval case", per-case ▶ / edit / delete | AC-65, AC-66, AC-70…AC-72, AC-76; "TRACES PASSED" becomes "CASES PASSED" (D3); the "x / y passing" badge counts every case of the agent in y, as in the design (AC-71); "New eval case" and the ▶ button are not built (Q5); the runs history table is added (homework: "історія й порівняння двох run") |
| hw-design-6-eval-case-modal.png | filled: case modal with Name, Input tabs Diff / Files / PR meta, Expected output JSON with "valid JSON", "Finding skeleton", last-run box, "Run on save", Cancel / Run case / Save | AC-53…AC-61, AC-73, AC-74; the Files tab, the linked issue, "Run on save" and "Run case" are not built (Q5); the Agent picker and the must_not_flag confirmation are added (Q2) |
| findings.jsx `findingToSeed`, `ActionRow` | seed name, assertion banner texts, button tooltips; negative case as `[]` | AC-13, AC-51, AC-53; AC-13 names the case from the finding's file and lines, not from its title as `findingToSeed` does (review); a negative case shows its ranges as JSON with "assert empty" (N5) |
| components2.jsx `EvalCaseRow`, data2.jsx `EVAL_CASES` | case row: icon, name, must find / must not flag tag, result line, chip, run / edit / delete | AC-70; no run button (Q5) |
| screen_agents.jsx `EvalsTab`, `EvalMetricStrip` | strip, scoring note text, "View full dashboard →", "<n> cases" badge | AC-66, AC-69, AC-71 |
| screen_skills.jsx `RunCompare`, `ScreenEval`, `AgentEvalOverview` | word diff, run selection (third tick drops the first), regression alert, landing texts | AC-82…AC-85, AC-91, AC-99 |
| chrome.jsx | sidebar item "Eval Dashboard", Gauge icon, SKILLS LAB after Conventions | AC-90 |
| no frame | loading, empty, error, running, stale and warning states | AC-52, AC-63, AC-64, AC-68, AC-72, AC-76…AC-79, AC-81, AC-87…AC-89, AC-94…AC-96, AC-101 — added, no design source |

## Workflow and module communication
```mermaid
sequenceDiagram
  accTitle: Turning a finding into an eval case
  accDescr: The user opens a draft that the API builds from the stored finding and PR files, reviews and edits it, confirms a negative case, and saves; the API rebuilds the input from the finding, validates the ranges and raises the dataset version.
  actor U as User
  participant W as Web app
  participant A as API (eval)
  participant D as DB
  U->>W: Turn into eval case (accepted or dismissed finding)
  W->>A: HTTP GET /findings/:id/eval-case-draft
  A->>D: finding, its review's agent, PR title and description, file patch, cases from this finding
  A-->>W: 200 draft (C-5) or 409 code (C-17)
  U->>W: edit name and ranges, pick agent, tick confirmation (must_not_flag), Save
  W->>A: HTTP POST /agents/:id/eval-cases (C-6)
  A->>D: rebuild input from the finding, validate, insert case, dataset version +1
  A-->>W: 201 case (C-1) or 400 / 409 code
```

```mermaid
sequenceDiagram
  accTitle: An eval run
  accDescr: The API freezes the cases and the agent configuration, answers 202, then reviews each case with the agent's model through the review engine, scores it in code and stores the result, while the web app polls the run list every two seconds.
  actor U as User
  participant W as Web app
  participant A as API (eval)
  participant D as DB
  participant E as Review engine
  participant L as LLM provider
  U->>W: Run all evals / Run eval
  W->>A: HTTP POST /agents/:id/eval-runs
  A->>D: snapshot cases, config, dataset version; status queued
  A-->>W: 202 run (C-8)
  loop each case, in snapshot order
    A->>E: review the case diff (in process)
    E->>L: one structured call
    L-->>E: findings
    E-->>A: grounded findings, dropped count, tokens, cost
    Note over A: score the case in code, no model call
    A->>D: case result, cases_done + 1
  end
  A->>D: metrics and final status
  loop every 2 s while queued or running
    W->>A: HTTP GET /agents/:id/eval-runs
  end
```

```mermaid
stateDiagram-v2
  accTitle: Eval run status
  accDescr: A run is queued, runs its cases one by one, and ends done, partial or failed; a restart or no completed case ends it failed.
  [*] --> queued: POST eval-runs
  queued --> running: first case starts
  running --> done: no case errored
  running --> partial: some cases errored
  running --> failed: no case completed
  queued --> failed: server restart
  running --> failed: server restart
  done --> [*]
  partial --> [*]
  failed --> [*]
```

- Web app → API: HTTP JSON (C-1…C-17). The web app polls; there is no SSE for eval runs. It never calls the model or GitHub. On errors it shows the states of AC-63, AC-64, AC-78, AC-79, AC-89 and AC-96.
- The API answers `POST /agents/:id/eval-runs` before any case runs. The run executes in the background of the API process, one case at a time.
- The eval module reaches other features in process through the server container, never through another module's files:
  - the agent configuration, version and active skills (the same resolution a review uses), through the agents repository;
  - the finding, its review's agent, and the PR title, description and stored file patches, through the review data;
  - the LLM provider of the agent, through the container's provider factory (which also reports a missing key);
  - the review engine (`reviewPullRequest` and its grounding gate) from reviewer-core, called in process.
- Scoring is pure code inside the server. It reads only the case snapshot and the engine's findings (AC-10).
- An eval run writes only eval data. It creates no reviews, findings, agent runs or traces (AC-39).

## Contracts (data shapes)
All fields are snake_case on the wire. Metric values are fractions from 0 to 1. Times are ISO 8601 strings.

Routes:

| Method and path | Body | Success | Error codes (C-17) |
|-----------------|------|---------|--------------------|
| `GET /findings/:id/eval-case-draft` | — | 200 C-5 | `not_found`, `eval_case_finding_open`, `eval_case_no_diff`, `eval_case_diff_too_large` |
| `GET /agents/:id/eval-cases` | — | 200 C-4 | `not_found` |
| `POST /agents/:id/eval-cases` | C-6 | 201 C-1 | `not_found`, `eval_case_invalid`, `eval_case_finding_open`, `eval_case_no_diff`, `eval_case_diff_too_large`, `eval_case_exists`, `eval_case_name_taken`, `eval_case_limit` |
| `PUT /eval-cases/:id` | C-7 | 200 C-1 | `not_found`, `eval_case_invalid`, `eval_case_name_taken` |
| `DELETE /eval-cases/:id` | — | 200 C-16 | `not_found` |
| `POST /agents/:id/eval-runs` | — | 202 C-8 | `not_found`, `eval_no_cases`, `eval_run_in_progress`, `eval_model_unconfigured` |
| `GET /agents/:id/eval-runs` | — | 200 C-9 | `not_found` |
| `GET /eval-runs/:id` | — | 200 C-10 | `not_found` |
| `GET /eval/dashboard` | — | 200 C-14 | — |

| ID | Shape | Surface | Field | Type | Required | Meaning |
|----|-------|---------|-------|------|----------|---------|
| C-1 | EvalCase (record; `POST` 201, `PUT` 200, items of C-4) | API | id | string (uuid) | yes | case id |
| C-1 | EvalCase | API | owner_kind | `agent` | yes | template field; always `agent` in this spec |
| C-1 | EvalCase | API | owner_id | string (uuid) | yes | the agent that owns the case |
| C-1 | EvalCase | API | name | string, 1–80 characters | yes | unique within the agent (AC-18, AC-19) |
| C-1 | EvalCase | API | kind | `must_find` \| `must_not_flag` | yes | from the source finding's decision (AC-11, AC-12) |
| C-1 | EvalCase | API | input_diff | string | yes | the three header lines (`diff --git`, `---`, `+++`) of the source finding's file followed by its stored patch (AC-11). The 65 536-byte limit applies to the patch (AC-16), so the value can be longer by its header |
| C-1 | EvalCase | API | input_meta | object `{ title: string, body: string \| null }` | yes | PR title and description when the case was saved |
| C-1 | EvalCase | API | expected_output | ExpectedRange[] (C-2), 1–10 items | yes | labelled ranges (AC-20) |
| C-1 | EvalCase | API | source_finding_id | string (uuid) \| null | yes | the finding it was made from; null after that finding is deleted (AC-26) |
| C-1 | EvalCase | API | last_result | CaseLastResult (C-3) \| null | yes | AC-23; null = never run |
| C-1 | EvalCase | API | created_at | string (ISO 8601) | yes | creation time; list order |
| C-1 | EvalCase | API | updated_at | string (ISO 8601) | yes | time of the last change |
| C-2 | ExpectedRange | API | file | string | yes | repo-relative path, a file of `input_diff` |
| C-2 | ExpectedRange | API | start_line | integer ≥ 1 | yes | first new-side line |
| C-2 | ExpectedRange | API | end_line | integer ≥ start_line | yes in records; optional in requests | last new-side line; absent in a request = `start_line` |
| C-2 | ExpectedRange | API | severity | `CRITICAL` \| `WARNING` \| `SUGGESTION` | no | shown only; ignored by scoring (L-7) |
| C-2 | ExpectedRange | API | category | string | no | shown only |
| C-2 | ExpectedRange | API | title | string | no | shown only |
| C-3 | CaseLastResult | API | run_id | string (uuid) | yes | the run the result comes from |
| C-3 | CaseLastResult | API | ran_at | string (ISO 8601) | yes | that run's `ran_at` |
| C-3 | CaseLastResult | API | status | `pass` \| `fail` \| `error` | yes | AC-7, AC-43, AC-44 |
| C-3 | CaseLastResult | API | expected_count | integer ≥ 0 | yes | AC-8 |
| C-3 | CaseLastResult | API | got_count | integer ≥ 0 | yes | AC-8 |
| C-3 | CaseLastResult | API | duration_ms | integer \| null | yes | null for an error before the engine answered |
| C-3 | CaseLastResult | API | cost_usd | number \| null | yes | null when unknown |
| C-3 | CaseLastResult | API | error | string \| null | yes | message when status is `error` |
| C-4 | EvalCaseList (`GET /agents/:id/eval-cases`) | API | agent_id | string (uuid) | yes | the agent |
| C-4 | EvalCaseList | API | dataset_version | integer ≥ 0 | yes | AC-27 |
| C-4 | EvalCaseList | API | cases | EvalCase[] (C-1) | yes | creation order |
| C-5 | EvalCaseDraft (`GET /findings/:id/eval-case-draft`) | API | source_finding_id | string (uuid) | yes | the finding |
| C-5 | EvalCaseDraft | API | agent_id | string (uuid) \| null | yes | the agent of the finding's review; null when none (AC-11) |
| C-5 | EvalCaseDraft | API | kind | `must_find` \| `must_not_flag` | yes | AC-11, AC-12 |
| C-5 | EvalCaseDraft | API | name | string | yes | suggested name (AC-13) |
| C-5 | EvalCaseDraft | API | input_diff | string | yes | as in C-1 |
| C-5 | EvalCaseDraft | API | input_meta | object `{ title: string, body: string \| null }` | yes | as in C-1 |
| C-5 | EvalCaseDraft | API | expected_output | ExpectedRange[] (C-2), 1 item | yes | the finding's file, lines, severity, category, title |
| C-5 | EvalCaseDraft | API | existing_cases | array of `{ id: string (uuid), name: string, owner_id: string (uuid) }` | yes | cases already made from this finding, any agent (AC-60) |
| C-6 | EvalCaseInput (body of `POST /agents/:id/eval-cases`) | API | source_finding_id | string (uuid) | yes | the finding to make the case from; the input comes from it (AC-17) |
| C-6 | EvalCaseInput | API | name | string | yes | AC-18, AC-19 |
| C-6 | EvalCaseInput | API | expected_output | ExpectedRange[] (C-2) | yes | AC-20 |
| C-7 | EvalCaseUpdate (body of `PUT /eval-cases/:id`) | API | name | string | no | AC-18, AC-19; at least one of the two fields, else 422 `validation_error` (C-17) |
| C-7 | EvalCaseUpdate | API | expected_output | ExpectedRange[] (C-2) | no | AC-20 |
| C-8 | EvalRunRecord (`POST` 202; items of C-9 and C-14) | API | id | string (uuid) | yes | run id |
| C-8 | EvalRunRecord | API | agent_id | string (uuid) | yes | the agent |
| C-8 | EvalRunRecord | API | agent_name | string | yes | agent name at run start |
| C-8 | EvalRunRecord | API | status | `queued` \| `running` \| `done` \| `partial` \| `failed` | yes | AC-34, AC-45 |
| C-8 | EvalRunRecord | API | ran_at | string (ISO 8601) | yes | time the run was created |
| C-8 | EvalRunRecord | API | finished_at | string (ISO 8601) \| null | yes | null until the run ends |
| C-8 | EvalRunRecord | API | agent_version | integer ≥ 1 | yes | prompt version: the agent version used |
| C-8 | EvalRunRecord | API | provider | `openai` \| `anthropic` \| `openrouter` | yes | provider used |
| C-8 | EvalRunRecord | API | model | string | yes | model used |
| C-8 | EvalRunRecord | API | dataset_version | integer ≥ 1 | yes | the agent's dataset version at start (AC-29) |
| C-8 | EvalRunRecord | API | cases_total | integer, 1–50 | yes | cases in the snapshot |
| C-8 | EvalRunRecord | API | cases_done | integer ≥ 0 | yes | cases ended so far (AC-34) |
| C-8 | EvalRunRecord | API | cases_passed | integer ≥ 0 | yes | cases with status `pass` so far |
| C-8 | EvalRunRecord | API | cases_failed | integer ≥ 0 | yes | cases with status `fail` so far |
| C-8 | EvalRunRecord | API | cases_errored | integer ≥ 0 | yes | cases with status `error` so far |
| C-8 | EvalRunRecord | API | recall | number \| null | yes | AC-3; null until `done` / `partial`, and for `failed` |
| C-8 | EvalRunRecord | API | precision | number \| null | yes | AC-4; null as for recall |
| C-8 | EvalRunRecord | API | grounding_pass_rate | number \| null | yes | AC-5; null as for recall |
| C-8 | EvalRunRecord | API | must_find_total | integer ≥ 0 | yes | AC-3 |
| C-8 | EvalRunRecord | API | must_find_matched | integer ≥ 0 | yes | AC-3 |
| C-8 | EvalRunRecord | API | true_positives | integer ≥ 0 | yes | AC-4 |
| C-8 | EvalRunRecord | API | false_positives | integer ≥ 0 | yes | AC-4 |
| C-8 | EvalRunRecord | API | candidate_findings | integer ≥ 0 | yes | model findings before the gate (kept + dropped) |
| C-8 | EvalRunRecord | API | invalid_citations | integer ≥ 0 | yes | findings the gate dropped (AC-5) |
| C-8 | EvalRunRecord | API | tokens_in | integer ≥ 0 | yes | sum over completed cases (AC-38) |
| C-8 | EvalRunRecord | API | tokens_out | integer ≥ 0 | yes | sum over completed cases |
| C-8 | EvalRunRecord | API | cost_usd | number \| null | yes | sum over completed cases; null when any is unknown (AC-38) |
| C-8 | EvalRunRecord | API | duration_ms | integer \| null | yes | null until the run ends |
| C-8 | EvalRunRecord | API | error | string \| null | yes | run-level reason for `failed` (AC-45) |
| C-9 | EvalRunList (`GET /agents/:id/eval-runs`) | API | agent_id | string (uuid) | yes | the agent |
| C-9 | EvalRunList | API | runs | EvalRunRecord[] (C-8), ≤ 50 | yes | newest first (AC-37) |
| C-10 | EvalRunDetail (`GET /eval-runs/:id`) | API | (every field of C-8) | as in C-8 | yes | the run |
| C-10 | EvalRunDetail | API | system_prompt | string | yes | system prompt used (AC-29, AC-85) |
| C-10 | EvalRunDetail | API | strategy | `single-pass` \| `map-reduce` \| `auto` | yes | strategy used |
| C-10 | EvalRunDetail | API | skills | RunSkill[] (C-11) | yes | active skills used, in link order (AC-29) |
| C-10 | EvalRunDetail | API | results | EvalRunResult[] (C-12) | yes | one per snapshot case, snapshot order (AC-36) |
| C-11 | RunSkill | API | name | string | yes | skill name at run start |
| C-11 | RunSkill | API | version | integer ≥ 1 | yes | skill version at run start |
| C-12 | EvalRunResult | API | case_id | string (uuid) | yes | the case (it can be deleted later) |
| C-12 | EvalRunResult | API | case_name | string | yes | name in the snapshot |
| C-12 | EvalRunResult | API | kind | `must_find` \| `must_not_flag` | yes | kind in the snapshot |
| C-12 | EvalRunResult | API | status | `pending` \| `pass` \| `fail` \| `error` | yes | AC-7, AC-36, AC-43…AC-45 |
| C-12 | EvalRunResult | API | expected_output | ExpectedRange[] (C-2) | yes | ranges in the snapshot |
| C-12 | EvalRunResult | API | expected_count | integer ≥ 0 | yes | AC-8 |
| C-12 | EvalRunResult | API | got_count | integer ≥ 0 | yes | AC-8; 0 while pending or on error |
| C-12 | EvalRunResult | API | findings | EvalRunFinding[] (C-13) | yes | grounded findings, engine order; empty while pending or on error |
| C-12 | EvalRunResult | API | candidate_findings | integer ≥ 0 | yes | model findings before the gate |
| C-12 | EvalRunResult | API | invalid_citations | integer ≥ 0 | yes | findings the gate dropped |
| C-12 | EvalRunResult | API | tokens_in | integer ≥ 0 | yes | engine-reported, 0 on error |
| C-12 | EvalRunResult | API | tokens_out | integer ≥ 0 | yes | engine-reported, 0 on error |
| C-12 | EvalRunResult | API | cost_usd | number \| null | yes | null when unknown or on error |
| C-12 | EvalRunResult | API | duration_ms | integer \| null | yes | null while pending |
| C-12 | EvalRunResult | API | error | string \| null | yes | message when status is `error` |
| C-13 | EvalRunFinding | API | file | string | yes | cited file |
| C-13 | EvalRunFinding | API | start_line | integer | yes | cited first line |
| C-13 | EvalRunFinding | API | end_line | integer | yes | cited last line |
| C-13 | EvalRunFinding | API | severity | `CRITICAL` \| `WARNING` \| `SUGGESTION` | yes | as returned |
| C-13 | EvalRunFinding | API | category | string | yes | as returned |
| C-13 | EvalRunFinding | API | title | string | yes | as returned; plain text (NFR-4) |
| C-13 | EvalRunFinding | API | match | `must_find` \| `must_not_flag` \| `none` | yes | AC-2; TP only when `must_find` |
| C-14 | EvalDashboard (`GET /eval/dashboard`) | API | agents | EvalDashboardAgent[] (C-15) | yes | every agent of the workspace, by name |
| C-14 | EvalDashboard | API | recent_runs | EvalRunRecord[] (C-8), ≤ 20 | yes | newest runs of the workspace, newest first |
| C-15 | EvalDashboardAgent | API | agent_id | string (uuid) | yes | the agent |
| C-15 | EvalDashboardAgent | API | name | string | yes | current name |
| C-15 | EvalDashboardAgent | API | provider | `openai` \| `anthropic` \| `openrouter` | yes | current provider |
| C-15 | EvalDashboardAgent | API | model | string | yes | current model (the row's chip) |
| C-15 | EvalDashboardAgent | API | cases_total | integer ≥ 0 | yes | the agent's case count |
| C-15 | EvalDashboardAgent | API | latest_run | EvalRunRecord (C-8) \| null | yes | newest `done` or `partial` run |
| C-15 | EvalDashboardAgent | API | active_run | EvalRunRecord (C-8) \| null | yes | the `queued` or `running` run |
| C-15 | EvalDashboardAgent | API | recall_series | number[], 0–10 items | yes | the recall values of its 10 newest `done` or `partial` runs, oldest first, with null recalls left out (0–10 values) (AC-48) |
| C-16 | OkResult (`DELETE /eval-cases/:id`) | API | ok | `true` | yes | the case was deleted |
| C-17 | Error codes (existing envelope `error.code`, `error.message`) | API | eval_case_finding_open | 409 | — | the finding is neither accepted nor dismissed (AC-14) |
| C-17 | Error codes | API | eval_case_no_diff | 409 | — | no stored patch for the finding's file (AC-15) |
| C-17 | Error codes | API | eval_case_diff_too_large | 409 | — | patch over 65 536 bytes (AC-16) |
| C-17 | Error codes | API | eval_case_invalid | 400 | — | name or expected output invalid; message as in AC-18 / AC-20 |
| C-17 | Error codes | API | eval_case_exists | 409 | — | a case from this finding exists for the agent (AC-21) |
| C-17 | Error codes | API | eval_case_name_taken | 409 | — | name used by another case of the agent (AC-19) |
| C-17 | Error codes | API | eval_case_limit | 409 | — | the agent has 50 cases (AC-22) |
| C-17 | Error codes | API | eval_no_cases | 409 | — | the agent has no case (AC-40) |
| C-17 | Error codes | API | eval_run_in_progress | 409 | — | a run of the agent is queued or running (AC-41) |
| C-17 | Error codes | API | eval_model_unconfigured | 409 | — | no API key for the agent's provider (AC-42) |
| C-17 | Error codes | API | not_found / validation_error | 404 / 422 | — | existing codes of the shared error handler, unchanged: an unknown or foreign id → 404 `not_found` (AC-28); a body or parameter that fails the request schema (wrong type, missing field, non-uuid id, empty `PUT` body) → 422 `validation_error`. The rules of AC-18 and AC-20 stay 400 `eval_case_invalid` |
| — | EvalTrendPoint (template shape, client-side) | internal | ran_at, recall, precision, grounding_pass_rate, model, agent_version, dataset_version, cost_usd | — | — | example only: one chart point built from a C-8 row (AC-103…AC-105) |
| — | Run case snapshot | internal | name, kind, input_diff, input_meta, expected_output | — | — | example only: the frozen copy of AC-30 |
| — | Scorer input / output | internal | expectations and grounded / dropped findings per case → AC-1…AC-9 values | — | — | example only |

The template shapes `EvalCaseInput`, `EvalRunRecord`, `EvalRunResult` and `EvalDashboard` become C-6, C-8, C-12 and C-14 above. They move into the eval contract module and are extended there (NFR-2, Q6). Two template fields are not used: `input_files` (the Files tab is out, Q5) and `notes` (no UI). The template field `citation_accuracy` becomes `grounding_pass_rate` (D2).

## Inputs and provenance
| Input or output | Source | Provenance |
|-----------------|--------|------------|
| Finding: file, lines, severity, category, title, decision | stored review findings with accept / dismiss | `[reused: review findings and finding actions]` |
| File patch, PR title, PR description | the PR's stored files and detail (GitHub import) | `[reused: PR files]` |
| Agent version, provider, model, system prompt, strategy | agents and agent versions | `[reused: agent versions]` |
| Active skills with versions | the agent's enabled skill links | `[reused: skills (server/specs/002-skills.md)]` — [link](../server/specs/002-skills.md) |
| Agent findings per case | review engine with the agent's model | `[new: 1 LLM call per case per run]` (NFR-1) |
| Kept and dropped findings | reviewer-core grounding gate | `[reused: grounding gate]`, `[deterministic: reviewer-core]` |
| Match labels, recall, precision, grounding pass rate, case pass / fail, counts | eval scorer | `[deterministic: eval scoring]` |
| Tokens and cost | engine usage and the server price table | `[reused: run cost]` |
| Dataset version | the agent's case changes | `[deterministic: eval cases]` |
| Word-level prompt diff, config differences, warnings | Compare modal | `[deterministic: client compare]` |

## Untrusted inputs
- **U-1** Case diff — the PR patch from GitHub, after three header lines — the patch kept to 65 536 bytes. It reaches the model only as the engine's untrusted diff data and is rendered as plain text. — AC-33 (also AC-16, AC-54, NFR-4)
- **U-2** PR title and description — PR text from GitHub — reach the model only inside the engine's untrusted PR-description block, never in the task line, and are rendered as plain text. — AC-33 (also NFR-4)
- **U-3** Finding fields copied into a draft (file, lines, severity, category, title) — output of an earlier model review — ranges validated against the case diff before saving; titles shown as plain text; ignored by scoring. — AC-20 (also AC-13, NFR-4)
- **U-4** Case name and expected-output JSON typed by the user — browser input — validated in the browser and again by the API (length, count, lines, file, hunk overlap) and rendered as plain text. — AC-20 (also AC-18, AC-56, NFR-4)
- **U-5** Agent findings during an eval run — model output — the engine's output schema and grounding gate first, then scored only by file and line numbers. Titles are rendered as plain text. Invalid output becomes a case error. — AC-5 (also AC-1, AC-43, NFR-4)
- **U-6** System prompts shown in Compare — user-written agent configuration — compared as plain words and rendered as plain text, never as Markdown or HTML. — AC-85 (also NFR-4)
- **U-7** The agent id in `/eval/<agentId>` — browser URL — used only as an id in API requests; unknown ids show "Agent not found". — AC-101

## Open questions
none — the user answered every question of round 1 on 2026-12-10; see *Clarifications*.

## Clarifications
- 2026-12-10 — File name: the homework asks for `specs/eval-pipeline.md` → the user chose the repo rule (`specs/README.md`) → this file and Spec ID.
- 2026-12-10 — Phases: user's instruction «Розбий на фази (P1 дані+API+скоринг+verify:l06, P2 UI кейсів і вкладка Evals, P3 Eval Dashboard + sensitivity)» → P1, P2, P3; the optional trend chart is the end of P3 (AC-103…AC-105).
- 2026-12-10 — Q1: Precision — what happens to agent findings outside every labelled range? → A: «Рахувати як FP» (option B) → AC-4, L-8. Derived: in a must_not_flag case, every grounded finding is a FP, whether it is in the range or not. A finding is a TP only when it matches a must_find range of its case (AC-2, AC-4).
- 2026-12-10 — Q2: How is a case from a finding reviewed and saved? → A: «Модалка, Save (Recommended)». Nothing is stored before Save. For must_not_flag, Save is enabled only after the confirmation checkbox. Name and ranges are editable; Cancel saves nothing. → AC-53…AC-62; Non-goal: draft rows in the DB.
- 2026-12-10 — Q3: Which diff becomes the case input? → A: «Patch файлу (Recommended)». Only the finding file's patch, all its hunks, plus PR title and description; over 64 KB it is not saved. → AC-11, AC-16, AC-17. Derived: Save rebuilds the input from the finding, so the create request carries no diff (C-6, EC-10).
- 2026-12-10 — Q4: What is the dataset version? → A: «Лічильник d1, d2… (Recommended)». A per-agent counter, +1 on each create, edit or delete of that agent's cases. → AC-27, AC-29, AC-67, AC-87, AC-99, AC-105.
- 2026-12-10 — Q5: Which design extras are in scope? → A: «Лише мінімум (Recommended)» → Non-goals: Run all agents, Promote vN, Run case / ▶ / Run on save, manual New eval case, 30 days, Files tab, Learn, Reply to author. Derived: the create request requires `source_finding_id` (C-6), so cases are always made from findings.
- 2026-12-10 — Q6: Scope of the contract-copy identity test → A (the user's own answer, quoted): «Новий файл eval, але на основі template: перенеси eval-форми з eval-ci.ts (EvalCaseInput, EvalRunRecord, EvalRunResult, EvalTrendPoint, EvalDashboard) у новий контрактний файл і розшир їх там під спеку — ДЗ вимагає брати Zod contracts із template. В eval-ci.ts (обидві копії) прибери лише ці перенесені блоки, щоб не було двох однакових імен в index.ts; решту eval-ci.ts і knowledge.ts (старий дрейф: AgentManifest, AgentVersionConfig, 'openrouter') не чіпаємо. Тест verify:l06 порівнює побайтово лише новий файл server ↔ client, читаючи серверну копію як текст (як brief.ts — у CI клієнтський job не має server/node_modules).» → NFR-2, AC-49, Contracts note; Non-goal: fixing the older drift.
- 2026-12-10 — Q7: How are the ≥ 8 curated cases made? → A: «Через продукт (Recommended)». Real findings on Brodja/devdigest-context-fixture PR #1, plus another PR if needed; accept / dismiss, then Turn into eval case; ≥ 2 of each kind. A manual homework result, not an AC. → Non-goals (deliverables); the product path is AC-11…AC-22, AC-51…AC-62.
- 2026-12-10 — Q8: Defaults D1–D4 → A: «Приймаю всі (Recommended)», with D1 and D2 adjusted to Q1 = B by the coordinator.
  - D1 match rule and its limits → AC-1, L-1…L-9.
  - D2 metric formulas, null for a zero denominator, "Grounding" label, grounding ≠ hallucination accuracy → AC-3…AC-6, L-9. `citation_accuracy` becomes `grounding_pass_rate` (C-8).
  - D3 passing case, "CASES PASSED", "x / y passing" from the last run that held each case, "expected N, got M" → AC-7, AC-8, AC-23, AC-66, AC-70, AC-71.
  - D4 the agent's current prompt, provider, model, strategy and active skills plus the case diff and PR text; no intent, repo-intel or project context; the run records version, model, prompt, skills, dataset version, cost; no past-version runs → AC-29, AC-32, AC-38, Non-goals.
- 2026-12-10 — Q9: Defaults D5–D9 → A: «Приймаю всі (Recommended)».
  - D5 202 with `queued`; cases one by one; `done` / `partial` / `failed`; 2 s polling; one run per agent; no key → 409; restart → `failed` → AC-29, AC-34, AC-41, AC-42, AC-45, AC-76, AC-77.
  - D6 snapshot at start, unaffected by later changes; deleting a case keeps past runs → AC-30, AC-31, AC-25.
  - D7 owner from the finding, agent picker, 1–80 unique name, JSON ranges 1–10, Finding skeleton, hunk overlap, one case per (finding, agent), button only on decided findings, edit name and ranges only, delete with confirmation → AC-11, AC-18…AC-22, AC-24, AC-51, AC-55…AC-60, AC-73, AC-75.
  - D8 Evals tab with history and Compare; Dashboard and agent page; warnings for dataset or partial; deterministic regression banner → AC-65…AC-89, AC-90…AC-101.
  - D9 `verify:l06` content, the integration test skipped without Docker, no model call → AC-49, AC-50, NFR-7.
- 2026-12-10 — N1–N5 → A: «Приймаю всі (Recommended)».
  - N1 (a) the stub-LLM sensitivity test is an AC → AC-102; (b) the live three-run experiment on deepseek-v4-flash is a manual result → Non-goals.
  - N2 ≤ 50 cases per run and ≤ 10 ranges per case, cost NFR → AC-22 (the 50-case cap per agent bounds every run), AC-20, NFR-1.
  - N3 the screenshot and the video → Non-goals.
  - N4 the optional trend chart with model, version, dataset, cost and "1 trial" in the tooltip, and a dataset-change marker → AC-103…AC-105.
  - N5 a must_not_flag case shows its ranges as JSON with "assert empty" and "Expected: no finding here" → AC-56.
- 2026-12-10 — Derived (spec-creator, from accepted answers; flag in review if unwanted):
  - The PR title goes into the untrusted PR-description block, not the task line, so no PR text reaches the model unwrapped (AC-33). Real reviews put the title in the task line; an eval prompt therefore differs from a review prompt in that line only.
  - A case's engine call is limited to 120 s, because the failing-dependency rule needs a timeout and a hung call would block the agent's run (AC-44).
  - ~~An agent deleted mid-run, and a database write failure, end the run (AC-46, AC-47).~~ Removed in review, see below.
  - ~~Compare lists model and skill differences (AC-86).~~ Removed in review, see below. The run still records its skills (AC-29, C-10, C-11).
  - The grounding cards show the invalid-citation count, because the homework story asks for it (AC-66, AC-98).
  - The template fields `input_files` and `notes` are not in the API shapes.
- 2026-12-10 — Review edits by the user before approval («Правки перед затвердженням»):
  1. Trimmed: AC-46 (agent deleted mid-run), AC-47 (DB write failure mid-run), AC-86 (configuration-difference lines in Compare) and NFR-6 (accessible names) are removed; their IDs stay struck out, with EC-13 and EC-18 removed with them. AC-44 (120 s timeout) and AC-45 (restart → failed) stay. AC-13 is simplified to one sentence: the name is a slug of the finding's file name and lines, unique within the agent.
  2. AC-71: the badge is «<passed> / <усі кейси агента> passing», as in hw-design-5 (3 / 5).
  3. AC-84: delta colours are semantic — a rise is green for recall, precision and grounding; for cost a rise is red and a fall green.
  4. AC-49: `pnpm verify:l06` also runs the stub-model sensitivity test (AC-102), a homework acceptance criterion; AC-50 skips it with the other Postgres tests when Docker is absent.
  5. Status set to approved on the user's instruction («Постав Status: approved»).
- 2026-12-10 — Plans 014/015 §12, difference 1 (case diff size) → the user: «C-1: ліміт 65 536 байт рахується на збережений patch файлу (як AC-16); input_diff = заголовок (diff --git, ---, +++) + patch.» → AC-11 (`input_diff` bullet), AC-17 (Verify), C-1 `input_diff`, U-1; AC-16 unchanged. Status back to draft until the user approves.
- 2026-12-10 — Plans 014/015 §12, difference 2 (validation status) → the user: «C-17: тіло чи параметри, невалідні за Zod-схемою (не той тип, відсутнє поле, не-uuid) → 422 validation_error спільного обробника (server/src/app.ts); 400 eval_case_invalid лишається для правил AC-18/AC-20.» → C-17 (`not_found / validation_error` row), C-7 (empty `PUT` body → 422), AC-28 (404 is for a well-formed uuid).
- 2026-12-10 — Plans 014/015 §12, difference 3 (draft name length) → the user: «AC-13: автоматичне ім'я кейсу обрізається до 80 символів, тож AC-18 ніколи не відхиляє згенероване ім'я.» → AC-13 (the file-name part is cut so the name with its suffix is ≤ 80 characters; Verify with a long file name).
- 2026-12-10 — Plans 014/015 §12, difference 4 (`recall_series`) → the user: «AC-48 і C-15: одне визначення recall_series — те, що потрібне для sparkline на Dashboard (вибери одне й узгодь обидва місця).» → AC-48 and C-15 now read the same: the recall values of the agent's 10 newest `done` or `partial` runs, oldest first, with null recalls left out (0–10 values). Chosen because it is the same 10-run window as the recall sparkline on the agent page (AC-98), so the two pages show the same trend; it is also what plan 015 implements.

## Traceability
| ID | User story | Goal | Edge cases | Verify level |
|----|------------|------|------------|--------------|
| AC-1 | US-4 | G3 | EC-21…EC-25 | unit |
| AC-2 | US-4 | G3 | — | unit |
| AC-3 | US-4 | G3 | EC-21 | unit |
| AC-4 | US-4 | G3 | EC-21 | unit |
| AC-5 | US-4 | G3 | EC-25, EC-26 | unit |
| AC-6 | US-4 | G3 | EC-19, EC-20 | unit |
| AC-7 | US-4 | G3 | EC-20 | unit |
| AC-8 | US-4 | G3 | — | unit |
| AC-9 | US-4 | G3 | — | unit |
| AC-10 | US-4 | G3 | — | unit |
| AC-11 | US-1 | G1 | EC-6 | integration |
| AC-12 | US-1 | G1 | — | integration |
| AC-13 | US-1 | G1 | — | unit |
| AC-14 | US-1 | G1 | EC-1 | integration |
| AC-15 | US-1 | G1 | EC-2 | integration |
| AC-16 | US-1 | G1 | EC-3 | integration |
| AC-17 | US-1 | G1 | EC-7, EC-10 | integration |
| AC-18 | US-2 | G1 | — | integration |
| AC-19 | US-2 | G1 | EC-8 | integration |
| AC-20 | US-1 | G1 | EC-4, EC-5, EC-10 | unit, integration |
| AC-21 | US-1 | G1 | EC-7 | integration |
| AC-22 | US-1 | G1 | EC-9 | integration |
| AC-23 | US-2 | G4 | EC-31 | integration |
| AC-24 | US-2 | G4 | — | integration |
| AC-25 | US-2 | G4 | — | integration |
| AC-26 | US-2 | G1 | EC-11 | integration |
| AC-27 | US-6 | G2 | — | integration |
| AC-28 | US-2 | G4 | — | integration |
| AC-29 | US-3 | G2 | EC-32 | integration |
| AC-30 | US-3 | G2 | — | integration |
| AC-31 | US-3 | G2 | EC-12 | unit, integration |
| AC-32 | US-3 | G2 | — | integration |
| AC-33 | US-3 | G2 | EC-34 | integration |
| AC-34 | US-3 | G2 | EC-19 | integration |
| AC-35 | US-4 | G3 | — | integration |
| AC-36 | US-5 | G2 | — | integration |
| AC-37 | US-5 | G2 | EC-38 | integration |
| AC-38 | US-6 | G2 | EC-27 | integration |
| AC-39 | US-3 | G2 | — | integration |
| AC-40 | US-3 | G7 | — | integration |
| AC-41 | US-3 | G7 | EC-14 | integration |
| AC-42 | US-3 | G7 | EC-15 | integration |
| AC-43 | US-3 | G7 | EC-15, EC-16 | integration |
| AC-44 | US-3 | G7 | EC-16 | integration |
| AC-45 | US-3 | G7 | EC-17 | integration |
| ~~AC-46~~ | removed | — | ~~EC-13~~ | — |
| ~~AC-47~~ | removed | — | ~~EC-18~~ | — |
| AC-48 | US-7 | G6 | EC-37 | integration |
| AC-49 | US-8 | G8 | — | integration (repository check) |
| AC-50 | US-8 | G8 | — | integration (repository check) |
| AC-51 | US-1 | G1 | EC-1 | unit, manual (UI, with a record) |
| AC-52 | US-1 | G1 | — | unit |
| AC-53 | US-1 | G1 | — | unit, manual (UI, with a record) |
| AC-54 | US-1 | G1 | — | unit |
| AC-55 | US-1 | G1 | EC-6 | unit |
| AC-56 | US-1 | G1 | EC-4 | unit |
| AC-57 | US-1 | G1 | — | unit |
| AC-58 | US-1 | G1 | EC-4, EC-6 | unit |
| AC-59 | US-1 | G1 | — | unit |
| AC-60 | US-1 | G1 | EC-7 | unit |
| AC-61 | US-1 | G1 | — | unit |
| AC-62 | US-1 | G1 | — | unit |
| AC-63 | US-1 | G7 | EC-2, EC-3 | unit |
| AC-64 | US-1 | G7 | EC-8 | unit |
| AC-65 | US-2 | G4 | — | unit |
| AC-66 | US-4 | G3 | — | unit |
| AC-67 | US-5 | G5 | EC-28 | unit |
| AC-68 | US-4 | G3 | EC-37 | unit |
| AC-69 | US-4 | G3 | — | unit |
| AC-70 | US-2 | G4 | EC-31 | unit, manual (UI, with a record) |
| AC-71 | US-2 | G4 | — | unit |
| AC-72 | US-2 | G4 | — | unit |
| AC-73 | US-2 | G4 | — | unit |
| AC-74 | US-2 | G4 | — | unit |
| AC-75 | US-2 | G4 | — | unit |
| AC-76 | US-3 | G4 | — | unit |
| AC-77 | US-3 | G4 | EC-33 | unit |
| AC-78 | US-3 | G7 | EC-15 | unit |
| AC-79 | US-2 | G4 | — | unit |
| AC-80 | US-5, US-6 | G5 | EC-27 | unit, manual (UI, with a record) |
| AC-81 | US-5 | G5 | — | unit |
| AC-82 | US-5 | G5 | — | unit |
| AC-83 | US-5 | G5 | — | unit |
| AC-84 | US-5 | G5 | — | unit, manual (UI, with a record) |
| AC-85 | US-5 | G5 | EC-30 | unit |
| ~~AC-86~~ | removed | — | — | — |
| AC-87 | US-5 | G5 | EC-28 | unit |
| AC-88 | US-5 | G5 | EC-29 | unit |
| AC-89 | US-5 | G5 | — | unit |
| AC-90 | US-7 | G6 | — | unit |
| AC-91 | US-7 | G6 | — | unit, manual (UI, with a record) |
| AC-92 | US-7 | G6 | EC-37 | unit |
| AC-93 | US-7 | G6 | — | unit |
| AC-94 | US-7 | G6 | — | unit |
| AC-95 | US-7 | G6 | EC-33 | unit |
| AC-96 | US-7 | G7 | — | unit |
| AC-97 | US-7 | G6 | — | unit, manual (UI, with a record) |
| AC-98 | US-4 | G3 | EC-28 | unit |
| AC-99 | US-5 | G5 | EC-28 | unit |
| AC-100 | US-5 | G5 | — | unit |
| AC-101 | US-7 | G6 | EC-36 | unit |
| AC-102 | US-8 | G8 | — | integration (in `pnpm verify:l06`, AC-49) |
| AC-103 | US-5 | G5 | — | unit, manual (UI, with a record) |
| AC-104 | US-5 | G5 | — | unit |
| AC-105 | US-5 | G5 | EC-28 | unit |
| NFR-1 | — | G2 | — | integration |
| NFR-2 | — | G8 | — | unit |
| NFR-3 | — | G2 | — | integration (repository check) |
| NFR-4 | — | G1 | EC-35 | unit |
| NFR-5 | — | G4 | — | unit |
| ~~NFR-6~~ | removed | — | — | — |
| NFR-7 | — | G8 | — | integration (repository check) |
| C-1 | US-2 | G4 | — | integration (contract, field by field) |
| C-2 | US-1 | G1 | — | integration (contract, field by field) |
| C-3 | US-2 | G4 | — | integration (contract, field by field) |
| C-4 | US-2 | G4 | — | integration (contract, field by field) |
| C-5 | US-1 | G1 | — | integration (contract, field by field) |
| C-6 | US-1 | G1 | — | integration (contract, field by field) |
| C-7 | US-2 | G4 | — | integration (contract, field by field) |
| C-8 | US-6 | G2 | — | integration (contract, field by field) |
| C-9 | US-5 | G5 | — | integration (contract, field by field) |
| C-10 | US-5 | G5 | — | integration (contract, field by field) |
| C-11 | US-5 | G5 | — | integration (contract, field by field) |
| C-12 | US-4 | G3 | — | integration (contract, field by field) |
| C-13 | US-4 | G3 | — | integration (contract, field by field) |
| C-14 | US-7 | G6 | — | integration (contract, field by field) |
| C-15 | US-7 | G6 | — | integration (contract, field by field) |
| C-16 | US-2 | G4 | — | integration (contract, field by field) |
| C-17 | US-3 | G7 | — | integration (contract, field by field) |
| U-1 | US-3 | G2 | EC-34 | via AC-33 |
| U-2 | US-3 | G2 | EC-34 | via AC-33 |
| U-3 | US-1 | G1 | EC-4 | via AC-20 |
| U-4 | US-1 | G1 | EC-35 | via AC-20 |
| U-5 | US-4 | G3 | EC-26 | via AC-5 |
| U-6 | US-5 | G5 | EC-35 | via AC-85 |
| U-7 | US-7 | G6 | EC-36 | via AC-101 |

Plans and tests cite `AC-n` / `NFR-n` / `C-n` / `U-n`; the plan header names this Spec ID. Each phase gets its own plan, and its §13 maps every AC, NFR, C and U of that phase to tasks and tests; the main session fills its Commit column after the commit.
