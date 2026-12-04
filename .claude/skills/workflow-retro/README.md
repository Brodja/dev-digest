# workflow-retro — data, metrics, decisions, limits

`/workflow-retro` looks back at a multi-agent run (`/run-plan`, `spec-creator`, `implementation-planner`,
any session with subagents): what it cost, where agents struggled, what context was repeated, and 3–5
actions for the next run. Manual only (`disable-model-invocation`). The procedure is
[SKILL.md](SKILL.md); the trend across runs is [docs/retros/ledger.md](../../../docs/retros/ledger.md).

## Files

| File | Role |
|------|------|
| `SKILL.md` | the procedure, arguments, report template |
| `scripts/lib.mjs` | pure: transcript → metrics (incl. bite-check detection), agent tree, waves, brief duplication, shared reads, `.run-plan` state (spec IDs, plan §13 IDs), suggestion rules, report and ledger formatting |
| `scripts/retro.mjs` | CLI: finds the journals and the run folder, reads them, prints the report or `--json`; writes nothing |
| `scripts/prices.json` | USD per 1M tokens per model, with its source and date |
| `scripts/lib.test.mjs`, `scripts/fixtures/` | deterministic tests on a synthetic session (see the test file's header) |

Reused: `run-plan/scripts/results.mjs` (`parseVitestJson`, `parseTsc`) to key the failures in
`.run-plan/<NNN>/logs/` the way `checks.mjs` keyed `baseline.json`.

## Data sources

**Default mode — the context.** A background agent's completion notice carries
`<usage><subagent_tokens>…<tool_uses>…<duration_ms>…</usage>`. `subagent_tokens` is **not** the agent's
spend: it equals input + cache read + cache write + output of the agent's **last** request — the size of
its context at the end. Checked 2026-12-03 on 6 agents in 3 sessions, exact to the token (planner:
211 243 + 1 227 = 212 470); the summed usage of 10 agents' transcripts in those sessions was 1.6–22×
their notice (planner: 4.0M over 31 requests). `tool_uses` leaves out the final `SubagentHandback` call; after a resume
(`SendMessage`) the notice covers only the last leg. The main session's own usage is not in the context
at all. So the default mode can show durations, order, waves, statuses and context sizes, but no spend.

**`deep` — the journals** (Claude Code 2.1.33x, checked 2026-12-03):

| Where | What is used |
|-------|--------------|
| `~/.claude/projects/<slug>/<session>.jsonl` (`<slug>` = repo path with every non-alphanumeric character → `-`; `CLAUDE_CONFIG_DIR` overrides `~/.claude`) | `assistant` records: `message.id`, `message.model`, `message.usage`, `tool_use` blocks (Agent `subagent_type`, `model`, `run_in_background`, `prompt`); `user` records: `tool_result` (`is_error`), `toolUseResult.agentId`; `<task-notification>` in `user` and `queue-operation` records; `system/compact_boundary`; `cwd`; `timestamp` |
| `<session>/subagents/agent-<agentId>.jsonl` (searched recursively) | the subagent's own records — the same fields, all `isSidechain: true` |
| `<session>/subagents/agent-<agentId>.meta.json` (not always written) | `agentType`, `toolUseId` (the parent's Agent call), `spawnDepth`, `model` |

Not used: `agent-name` and `custom-title` (session titles), `last-prompt`, `api-request*`,
`file-history-*`, `attachment` bodies, `.prefix.json`.

**Why `deep` exists:** the parent's `usage` covers only the parent's own requests. A subagent's tokens —
and its children's — are only in its own transcript (or, as one total, in the notice).

## How the numbers are made

- **Usage** is counted once per `message.id`: one API response is written as one record per content block,
  each repeating the same `usage` (a real session: 160 assistant records, 52 responses). `<synthetic>`
  records and sidechain records inlined in the main file are skipped.
- **Tokens** = input + output + cache read + cache write. Cache writes are split by TTL from
  `usage.cache_creation` (5m / 1h); without the split they count as 5m.
- **Cost** = per-model usage × `prices.json` (input, output, cache read, cache write 5m = 1.25× input,
  1h = 2× input). An estimate of API list prices: a subscription is not billed per token. A model without
  a price is listed, not guessed. Haiku 5.5 is priced at its ≤ 100K-token prompt tier; the cache-read
  prices of Haiku 5.5, Opus 5 and Sonnet 5 assume the usual 0.1× of input.
- **Agent tree:** a subagent's parent is the transcript that holds the Agent call whose id is in its
  `meta.toolUseId`, in a `toolUseResult.agentId` or in a notice's `<tool-use-id>`. A transcript with no link
  is shown with `?` (`unlinked`). An Agent call whose agent left no transcript keeps the notice's
  duration and tool count; its `subagent_tokens` is shown as `ctx …` and left out of every total.
  The type comes from the Agent call first (a resumed agent's meta can say `general-purpose`), then meta.
- **Time:** wall = first to last record of all transcripts; active = the sum of gaps ≤ 5 min between
  records (longer gaps are waiting for the user); per agent, first to last record. Agents *span* = union of
  their intervals, *summed* = sum of their durations.
- **Waves** = two or more Agent calls in one assistant message. **Max concurrency** = most agent
  intervals open at once. **Fix-round waves** = messages with Agent calls whose brief says `fix round` or
  `fix mode`; with a run folder, fix rounds = files in `snapshots/`.
- **Signals per agent:** `Err` = `tool_result` with `is_error` (hook = its text names a hook and a
  block/denial); `Rep` = tool calls identical to an earlier call of the same agent; `Chk ✗` = shell calls
  that look like checks (`vitest`, `tsc`, `typecheck`, `test`, `checks.mjs`, `depcruise…`, `lint`) and
  failed (`is_error` or `N failed` / `N errors` / `NEW N` with N > 0) / all such calls. A failed check
  that is a **bite check** — the test-writer's deliberate assertion flip — is shown as `+n bite` and not
  counted as `Chk ✗`. Recognised: (a) a failed run between an `Edit` of a file and the exact reverse `Edit`
  of the same file (old ↔ new swapped; only hashes are compared); (b) a shell command that holds a `sed`
  substitution and its reversal (flip, run, restore in one call), or the word `flip` / `bite` (a `flip.py`
  script, a `# flip checks` comment). It is a text heuristic: a flip restored through `Write`, or a flip
  command that fails for another reason (a wrong path), is misread (checked on plan 007's session with `deep`: the server test-writer went from 2 failed
  checks to 1 failed + 1 bite; the client test-writer's flips ran through a `flip.py` whose output has no
  `N failed`, so they were never counted); *Report* = the
  agent's final report — its last text message or, for a background agent, the `message` of its
  `SubagentHandback` call: the status word (from a `Status` / `Result` / `Verdict` line, else BLOCKED in
  its first 3 lines), its lines (`!` over 30) and counts of BLOCKED, PARTIAL, MISSING, CRITICAL, WARNING —
  the number after the word when the report labels one (`CRITICAL 0 · WARNING 3`), else the bare mentions.
- **Repeated brief lines:** brief lines are trimmed, whitespace-collapsed and hashed; lines of ≥ 40
  characters found in two or more briefs are repeats, tokens ≈ characters / 4 for every copy after the
  first. Only hashes are kept — the text never leaves `analyzeTranscript`.
- **Shared reads / commands:** the same repo file read, or the same shell command run, by ≥ 2 agents.
  Paths outside the repo are counted, never named; a command is shown by its first 3 tokens.
- **Per-AC cost** divides tokens and $ by the IDs the **plan's §13 Traceability table** cites (first
  column, counted once each), not by every AC of the spec: a plan may cover only part of a shared spec
  (plan 007 cites 18 AC, the spec text mentions 58; dividing by all of them understated the cost per AC). No plan or no
  §13 → the whole spec, and the report says `from spec`.
- **`.run-plan/<NNN>/`:** `state.json` (groups, parallel, packages, start time), the spec it names (unique
  AC / NFR / C / U IDs) and the plan it names (§13 IDs), `summary.md`'s *Result* line, `logs/` (one check run per timestamp; NEW =
  failures not in `baseline.json`), `snapshots/` (fix rounds).

## Metrics beyond the brief (recommendations)

Computed now: estimated **$** by model and TTL; **cache-read share** of input (below ~60% means the
prompt prefix keeps changing); **thinking share** of output; **tokens and $ per AC** (and per
AC/NFR/C/U); **waiting share** of wall time; **parallel speed-up** (agents summed vs span); **brief
tokens** vs repeated tokens; **report-cap breaches**; **hook blocks**; **compactions**.

Worth adding when the ledger has a few rows:

- **First-pass yield** — the share of requirements PASS before any fix round (plan-verifier's first
  matrix vs the final one); the clearest quality-per-token number for `/run-plan`.
- **Findings per round** and **re-opened findings** — whether fix rounds converge.
- **Tokens per changed line** (`git diff --numstat <startSha>`) — comparable across features of different size.
- **Time to first edit** of an implementer — how long it reads before it writes (brief quality).
- **Reads before the first relevant write** and **files read but never cited** in the report.
- **Model-routing what-if** — the same usage priced on the next cheaper model, per agent.
- **Spec churn** — spec or plan edited after approval during the run (`git log` on both files).

## Ledger

`docs/retros/ledger.md` — one row per retro, newest last:

```markdown
| Date | Feature / plan | Session | Agents | Tokens (in · out · cache r · cache w) | Est. $ | Wall / active | Fix rounds | Top-3 actions |
|------|----------------|---------|--------|----------------------------------------|--------|---------------|------------|---------------|
```

## Known limits

- Journal formats are Claude Code internals, not an API; a new version may rename fields. The tests pin
  the format this was written against; re-check on a real session after an upgrade.
- Where a nested subagent's transcript lives was inferred: all `agent-*.jsonl` under the session folder
  are read at any depth and linked by ids. No real nested transcript was in the logs when this was written
  (the only nested call there had been blocked by the agent guard).
- Default mode has no split and no cost; the main session's tokens only come from `deep`.
- Durations of background agents include time they spent waiting on their own children.
- Check detection is by command text; a check run through a script with another name is not counted.
- `summary.md`'s *Result* counts are read as numbers from the line (`PASS 28`); a count the line does not
  give (`PASS all (…)`) is counted from the requirement table's `Status` column (PASS, PARTIAL, MISSING,
  MANUAL; `COMPLETE (manual pending)` = only MANUAL rows left), else shown as `—` (retro of /run-plan 009:
  the report printed `PASS NaN · PARTIAL NaN`).
- Keyword counts in final reports are counts, not verdicts: without a labelled number, a report that says
  "no CRITICAL" counts 1 (a labelled `CRITICAL 0` counts 0 since 2026-12-03, retro of /run-plan 006).

## Tests

```sh
node --test .claude/skills/workflow-retro/scripts/lib.test.mjs
```

## Verification log

- 2026-12-03, Windows 11, Node 20.20, Git Bash, from the repo root: `node --test` — 21 passed, 0.3 s.
- 2026-12-03, after the retro 007 actions (per-plan AC from §13, bite checks): `node --test` on this
  skill's `lib.test.mjs` — 28 passed; with run-plan's three script tests and `agent-guard.test.mjs` —
  190 passed. `deep` on session `f232b5ce` (plan 007): per-AC cost over 18 AC (plan §13) instead of 58.
- `deep` on session `2f5eb01e` (L03: 5 researchers in one wave, then planner): 6 agents, 7.86M tokens
  (cache read 91% of input), ~$7.48 (main $2.10, subagents $5.38), wall 23m39s, max concurrency 5; the
  per-agent split matched an independent count from the raw transcripts; planner = 51% of the tokens in 87
  tool calls; all 6 reports over 30 lines; `agent-guard.mjs` read by 3 agents. 0.2 s. The output held no
  prompt text, session title or path outside the repo (grep on the markdown and `--json`).
- Also run on `15fcaf4e`, `17dc08c5`, `79f938b1` (hook blocks ×2 and a BLOCKED planner),
  `ce1a91c6`, `d5c78961`, `f6349a7a` (138M tokens, 1 h, 99% cache read) and the current session.
