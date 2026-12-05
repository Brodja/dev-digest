# PR Brief — build and runtime cost

Retrospective of the four `/run-plan` runs that built the PR Brief feature
([spec](../../specs/2026-12-04-pr-brief.md), plans [010](../plans/010-pr-brief-api.md),
[011](../plans/011-pr-brief-overview.md), [012](../plans/012-pr-brief-input-and-deep-link.md),
[013](../plans/013-pr-brief-verdict-banner-and-risks.md)), the stages before them (spec, plans), and what one
generated brief costs at runtime. One ledger row per run is in [ledger.md](ledger.md).

**Method.** `/workflow-retro deep` (`node .claude/skills/workflow-retro/scripts/retro.mjs --session <id> --run-plan <NNN>`)
on the session journals in `~/.claude/projects/`. Cost is an **estimate at API list prices**
([prices.json](../../.claude/skills/workflow-retro/scripts/prices.json), as of 2026-12-03); a subscription is not billed
per token. Totals cover the whole session up to now (the run plus the commit and any chore the user asked for in
the same session). Nothing in the product code was touched.

| Run | `state.json` `createdAt` (UTC) | Session found (first record) |
|-----|--------------------------------|------------------------------|
| 010 | 2026-12-04 16:01:12 | `51e7316f` (16:01:04) |
| 011 | 2026-12-05 12:22:29 | `91ad6778` (12:22:21) |
| 012 | 2026-12-05 13:00:11 | `64c875c0` (13:00:04) |
| 013 | 2026-12-05 14:05:43 | `2fbd40ca` (14:05:37) |

## 1. Build cost

### Per run

| Run | Plan · package | Agents (subagents) | Tokens | Est. $ | Active (= wall) | Agents' span | Fix rounds | First-pass verifier |
|-----|----------------|--------------------|--------|--------|-----------------|--------------|------------|---------------------|
| 010 | P1a API · server | 7 | 25.70M | $7.48 | 44m30s | 29m40s | 1 | 81 PASS / 84 |
| 011 | P1b Overview card · client | 8 | 17.38M | $5.91 | 37m04s | 20m38s | 1 | 45 / 49 (2 manual) |
| 012 | P1c input + deep link · server + client, 2 parallel groups | 9 | 34.15M | $10.57 | 47m49s | 34m11s | 1 | 46 / 47 |
| 013 | P2 verdict banner + risks · client | 4 | 19.33M | $5.56 | 26m50s | 17m07s | 0 | 17 / 21 (4 manual) |
| **Total** | | **28** | **96.56M** (out 1.06M) | **$29.51** | **2h36m** | 1h41m | 3 | |

All 32 sessions and agents ran on sonnet-5-5. Cache read is 95–97% of input in every run; the price splits about
evenly: output 36% (1.06M tokens, 38–50% of it thinking), cache writes 33%, cache reads 31%. Wall equals active:
no gap over five minutes, the user answered every checkpoint quickly. About a third of the wall time is not agent
work (orchestrator checks, commits, hand-offs): the agents' span is 56–72% of wall.

Normalised: 54 spec AC delivered, so **$0.55 per AC** ($29.51 / 54); 8,710 lines added in the four feature commits
(src + tests + a little docs), so **11.1k tokens and $0.34 per 100 added lines**.

| Run | AC · all IDs the plan cites | $ / AC | $ / ID | Lines added (src · tests) | Tests share | Tokens / line | $ / 100 lines |
|-----|-----------------------------|--------|--------|---------------------------|-------------|---------------|---------------|
| 010 | 24 · 38 | 0.31 | 0.20 | 2,594 (892 · 1,698) | 66% | 9.9k | 0.29 |
| 011 | 14 · 19 | 0.42 | 0.31 | 1,825 (746 · 1,075) | 59% | 9.5k | 0.32 |
| 012 | 14 · 20 | 0.75 | 0.53 | 2,819 (691 · 2,121) | 75% | 12.1k | 0.38 |
| 013 | 4 · 8 | 1.39 | 0.70 | 1,472 (282 · 1,188) | 81% | 13.1k | 0.38 |

`$ / AC` rises only because later plans own fewer AC while the fixed part of a run does not shrink (orchestrator
$1.4–1.8, reviewer + verifier $0.8–1.2); per added line the cost grows slowly, as the share of test code grows.

### Where the money went ($ per role)

| Run | main | implementer(s) | test-writer(s) | architecture-reviewer | plan-verifier | fix round (all agents) | Total |
|-----|------|----------------|----------------|-----------------------|---------------|------------------------|-------|
| 010 | 1.41 | 1.83 | 2.81 | 0.40 | 0.48 | 0.55 | 7.48 |
| 011 | 1.49 | 1.41 | 1.20 | 0.48 | 0.51 | 0.82 | 5.91 |
| 012 | 1.75 | 2.94 | 3.61 | 0.50 | 0.67 | 1.10 | 10.57 |
| 013 | 1.72 | 0.91 | 2.13 | 0.38 | 0.42 | 0 | 5.56 |
| **Share** | 22% | 24% | **33%** | 6% | 7% | 8% | |

The test-writers are the largest line in three of four runs, and the most tool-hungry agents (161 tool calls in 010;
48 + 22 in 011; 111 + 47 in 012; 168 in 013). The 010 test-writer alone had 8 failed checks out of 18, BUG1 among
them.

### Fix rounds

| Run | What the round fixed | Cost | Found by |
|-----|----------------------|------|----------|
| 010 | `brief/service.ts`: adapter errors passed through as `external_service_error` instead of 502 `brief_bad_output`, and the model's raw answer (`details.raw`) reached the HTTP response (AC-20, U-6) | $0.55 (7%) | test-writer (BUG1), verifier, reviewer |
| 011 | A2: `BriefFailure` type in the wrong layer; H18: the Enter test written with `fireEvent.keyDown` (no `user-event` in the project). Reviewer WARNING A1 (duplicate `MODELS_SETTINGS_HREF`) left open on purpose and removed in chore `000ebd0` | $0.82 (14%) | reviewer, verifier |
| 012 | A1: `readSpecs` copied the "documents of the enabled agents" rule; one resolver `ContextService.pathsOfEnabledAgents` now | $1.10 (10%) | reviewer |
| 013 | none | — | — |

None needed round 2. After the fix, the delta reviewer and verifier passed every time.

## 2. Stages before the code

| Stage | Session | Model | Tokens | Est. $ | Wall / active | Tool calls (agent) |
|-------|---------|-------|--------|--------|---------------|--------------------|
| spec-creator (spec `5940b18`, 54 AC) | `3690352e` | opus-5-5 | 8.95M | $7.16 | 33m46s / 20m27s | 86, 3 questions to the user |
| implementation-planner, plans 010–012 (`34c2463`) | `27896b5a` | opus-5-5 | 29.24M | $12.95 | 42m26s / 32m39s | 145 |
| implementation-planner, plan 013 (`0e946a0`) | `3e3a046b` | opus-5-5 | 6.71M | $4.40 | 16m43s / 16m43s | 67, 1 question |
| **Total before code** | | | **44.90M** | **$24.51** | 1h33m / 1h10m | |

- **All-in: $54.02** ($24.51 before code + $29.51 build) — before-code is **45%**. One plan costs about $4.3–4.4 on
  opus, which is 41–79% of the build run it feeds (010: 58%, 011: 73%, 012: 41%, 013: 79%).
- What-if, same usage at sonnet-5-5 prices (opus-5-5 is exactly 2× on every rate): $12.25 instead of $24.51. A
  quality hypothesis, not a measurement; the check is whether the verifier finds plan gaps (PARTIAL rows caused by
  the plan) on the next plan.
- **Not measured:** the cross-review of plans 010–012 by Qwen3.7-Plus (named in the commit message; it ran outside
  Claude's journals), the design material (`hw-design-*.png`), the user's manual checks, `/pr-self-review` and
  `doc-writer`. Session `2704fee5` (opus, two background reviewers) is a `/pr-self-review` of an earlier branch, not of
  this feature.

## 3. Runtime cost — one generated brief

Model: `deepseek/deepseek-v4-flash` via OpenRouter (Settings → Feature Models → Risk Brief). Source: the `pr_brief`
table (one row per PR, the latest generation: `tokens_in`, `tokens_out`, `cost_usd` are stored in the record).

| Generated (UTC) | After run | PR | Tokens in | Tokens out | Cost | Risks · focus items · specs used |
|-----------------|-----------|----|-----------|------------|------|----------------------------------|
| 2026-12-04 16:45:47 | 010 | `Brodja/devdigest-context-fixture` #1 | 1,093 | 1,649 | $0.000303 | 6 · 3 · 0 |
| 2026-12-05 12:56:00 | 011 | `Brodja/dev-digest` #16 | 1,403 | 1,439 | $0.000213 | 3 · 1 · 0 |
| 2026-12-05 13:45:10 | 012 | `Brodja/dev-digest` #3 | 6,607 | 1,835 | $0.000504 | 6 · 8 · 2 |
| 2026-12-05 14:27:43 | 013 | `Brodja/dev-digest` #12 | 6,398 | 821 | $0.000387 | 0 · 0 · 2 |
| **Mean of 4** | | | 3,375 | 1,436 | **$0.00035** (0.00021–0.00050) | |

- **Cost.** $0.0002–0.0005 per brief, about **$0.0004** at the shipping input size. The first two rows predate plan
  012 (before the linked issue, the spec documents and the project context joined the input; about 1.1–1.4k tokens
  in); the last two carry the full input under the 8,000-token budget (about 6.5k in). Output stays at 0.8–1.8k
  tokens. Also seen in the user's check of plan 011 (chat, PR #3, overwritten since): 1.2K→1.7K tokens, $0.000234.
  This is the same order as one review run of the General Reviewer on the same model ($0.00049, 4,949→2,452
  tokens, in [server/INSIGHTS.md](../../server/INSIGHTS.md)). A re-ask after a bad answer (AC-4, at most one) bills
  both attempts, so the ceiling is about twice, about $0.001 (arithmetic, not measured).
- **Duration — not verified.** The user's range (~9–19 s) is not in any file I could read. `duration_ms` exists only in
  the `brief.generated` log line (`server/src/modules/brief/service.ts:283-307`), which goes to the API process's
  stdout (pino, started by `./scripts/dev.sh`); no log file is written, `pr_brief` keeps no duration, and the session
  journals hold only test stubs (plus the user's note for plan 012: one `brief.generated`, `attempts 1`, and a
  `brief.prompt` total of 6,213 tokens, within 8,000). To measure it, run the stack with `./scripts/dev.sh | tee` and read
  the `duration_ms` of the next generations.
- **Sample size.** n = 4, one per run, and each PR keeps only its latest generation (`pr_brief.pr_id` is the primary
  key), so the history of earlier generations is gone.
- **Scale.** The build ($29.51) equals about 84,000 briefs, the all-in ($54.02) about 153,000: the feature's cost is
  the work to build it, not running it.

## 4. Trend against the lab runs 006–009

Same tool, same prices, whole session to date for all eight runs. The ledger rows of 006–009 were written when each
retro ran, before later work in the same session, so they are lower (ledger $ in brackets).

| Run | Feature | Agents | Tokens | Est. $ (ledger) | Active | Fix rounds | $ / AC | Lines added | Tokens / line | Runs with NEW failures | Repeated brief tokens | Main $ |
|-----|---------|--------|--------|-----------------|--------|------------|--------|-------------|---------------|------------------------|-----------------------|--------|
| 006 | project-context P1 | 7 | 22.13M | 9.04 (5.88) | 1h00m | 1 | 0.50 | 1,694 | 13.1k | 5 / 15 | ~4.8k | 6.73 (opus) |
| 007 | project-context P2a | 8 | 15.15M | 6.80 (4.70) | 29m03s | 1 | 0.38 | 5,507 | 2.8k | 2 / 11 | ~256 | 4.53 (opus) |
| 008 | project-context P2b | 9 | 38.23M | 10.6 (9.67) | 45m36s | 1 | 0.66 | 2,314 | 16.5k | 2 / 16 | ~106 | 3.07 |
| 009 | project-context P3 | 6 | 9.76M | 3.39 (3.21) | 19m54s | 0 | 0.24 | 5,664 | 1.7k | 5 / 10 | ~190 | 0.88 |
| 010 | pr-brief P1a | 7 | 25.70M | 7.48 | 44m30s | 1 | 0.31 | 2,594 | 9.9k | 5 / 11 | ~36 | 1.41 |
| 011 | pr-brief P1b | 8 | 17.38M | 5.91 | 37m04s | 1 | 0.42 | 1,825 | 9.5k | 0 / 13 | ~80 | 1.49 |
| 012 | pr-brief P1c | 9 | 34.15M | 10.57 | 47m49s | 1 | 0.75 | 2,819 | 12.1k | 0 / 15 | ~167 | 1.75 |
| 013 | pr-brief P2 | 4 | 19.33M | 5.56 | 26m50s | 0 | 1.39 | 1,472 | 13.1k | 0 / 7 | ~12 | 1.72 |
| **006–009** | | 7.5 avg | 21.3M avg | **$7.46 avg**; total $29.83 (ledger $23.46) | 38m38s avg | 0.75 avg | | | | 14 / 52 | | |
| **010–013** | | 7.0 avg | 24.1M avg | **$7.38 avg**; total $29.51 | 39m03s avg | 0.75 avg | | | | 5 / 46 | | |

Per run the cost is flat: $7.38 against $7.46, the same fix-round rate (3 of 4 runs with one round, none with two),
the same range ($3.4–10.6 and $5.6–10.6). What changed is below the total: where the money goes and how much is
wasted.

## 5. Conclusions

1. **Worked — a stable, cheap loop.** The first reviewer + verifier wave costs 11–17% of a run, and one fix round
   (7–14%) closed every finding inside the plan's Owns in all three runs that had one; the one real defect of 010 (the
   model's raw answer leaking into an HTTP response) was caught by the loop, not by the implementer. Keep the pair
   and the one-round limit. Evidence: the fix-round table.
2. **Worked — the retro actions of 006–009 are visible in the numbers.** Repeated brief tokens fell from ~4.8k (006) to
   12–167 per run; total brief size from 18.2k to 2.6–6.7k tokens; the orchestrator moved from opus ($4.5–6.7 in
   006–007) to sonnet ($0.9–3.1 since 008, $1.4–1.8 here); check runs with NEW failures went from 14 of 52 to 5 of
   46, and **0 of 35 in 011–013**. The five in 010 were one fixture broken by the tightened contract
   (`contracts.test.ts`, 3 runs) and BUG1 (`brief.it.test.ts`, 2 runs).
3. **Didn't — tests are the biggest line.** Test-writers are 33% of the build ($9.74 of $29.51, more than the
   implementers' $7.10) and tests are 59–81% of the added lines. In 013 one test-writer made 168 tool calls (101 Edits)
   for 7 H items and cost 38% of the run. Bite checks are what makes these tests worth having, so cut the repetition,
   not the checks: flip once per file, run only the files it owns, and put the known OLD failures and the exact check
   command in the brief (retro candidate S4–S6 in every run).
4. **Didn't — before-code stages are 45% of the cost.** $24.51 of $54.02, all on opus; the planner session for
   010–012 alone ($12.95, 29.2M tokens, 145 tool calls) cost more than any single build run ($5.56–10.57). Try the
   next plan on sonnet and compare plan gaps; list-price effect about $12 over a feature of this size. (Unmeasured:
   the Qwen cross-review.)
5. **Didn't — the same gaps recur because no prompt says them.** (a) None of the 5 initial implementers opened the
   `SKILL.md` of the architecture skill that every one of their tasks named (`onion-architecture` for the server,
   `frontend-architecture` for the client), while they read zod, security and react-best-practices; two of the three
   fix rounds were architecture findings in that area (011 A2 file layout, 012 A1 duplicated rule). It is a
   correlation, but it repeats the ledger's earlier "enforce SKILL.md reads" action, still open. (b) The same server
   or client files are read by 4–8 agents in every run (brief `service.ts` by 8 agents, 10×, in 012). (c) 4 hook
   blocks (a `Write` to the scratchpad by an implementer or test-writer) and 4 ripgrep regex errors (an
   architecture-reviewer using lookahead) in 010–012. Each costs little; all are one line in an agent prompt.

## INSIGHTS candidates (not written)

- server: `brief.generated` (with `duration_ms`) goes only to the API's stdout; the `pr_brief` record has tokens and
  cost but no duration, and only the latest generation per PR is kept (`server/src/modules/brief/service.ts:283-307`,
  `server/src/db/schema/reviews.ts:66`), so brief latency and cost history cannot be reconstructed afterwards.
- server: the 2026-12-05 stored briefs cost $0.00021–0.00050 (1.1–6.6k tokens in, 0.8–1.8k out) on
  `deepseek/deepseek-v4-flash` (table in section 3).
