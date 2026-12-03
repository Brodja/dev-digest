# Agents — map of the set

Project subagents for DevDigest (Claude Code). Each `*.md` here is one agent: its frontmatter is the
config, its body is the system prompt and the source of truth. This README is only the map — it does not
repeat the rules. Design and decisions: [Plan 001](../../docs/plans/001-review-pipeline-subagents.md).

## Pipeline

```
researcher (any time, read-only)
      ↓ reports
spec-creator ◄─► user (questions, design proposals)
      ──► specs/ or <pkg>/specs/YYYY-MM-DD-<slug>.md from specs/TEMPLATE.md (Status: draft)
      ↓ user sets Status: approved (or tells spec-creator so explicitly)
implementation-planner ◄─► user (spec review, execution mode)
      ──► docs/plans/NNN-<slug>.md (Status: draft; header: Spec ID + spec status at planning;
          behaviour changes go back to spec-creator)
      ↓ user approves → main session sets Status: approved
implementer (checks the spec is still approved) ──► code changes in the working tree (uncommitted) + implementation report
      ↓ main session runs scope.mjs (+ depcruise-changed.mjs if backend changed)
architecture-reviewer (read-only) ∥ test-writer (test paths only)
      ↓ main session re-runs the plan's §9 commands (fresh evidence)
plan-verifier (read-only; plan + spec) ──► PASS / PARTIAL / MISSING matrix
      ↓
doc-writer (docs paths only) ──► docs/** and <pkg>/docs/** + index READMEs
      ↓ COMPLETE + branch merged → main session sets the spec's Status: implemented
```

The main session is the orchestrator: subagents return their final message only to it, and it passes
artifacts between them (table below). Planned but not created yet: `brainstorm`, `security-reviewer`.

## Agents

| Agent | Model | Responsibility | Tools | Hard limits (enforced) |
|-------|-------|----------------|-------|------------------------|
| [researcher](researcher.md) | sonnet | Answers one concrete question about the repo or the outside world; never changes anything | Read, Glob, Grep, WebSearch, WebFetch | `disallowedTools`: Write, Edit, NotebookEdit, Bash, Skill |
| [spec-creator](spec-creator.md) | opus | Writes the feature spec with the user — what and why, EARS ACs with IDs and verify hints, NFRs, provenance, untrusted inputs; turns design gaps into questions and proposals; self-checks before planning | Read, Glob, Grep, Write, Edit, Agent(researcher), AskUserQuestion, ToolSearch, 4 read-only `mcp__devdigest__*` | hook `spec-creator`: Write/Edit only `specs/**/*.md` and `<server\|client\|reviewer-core\|mcp-server>/specs/**/*.md`, never a `README.md` or `TEMPLATE.md` there; Agent only `researcher`; no Bash; MCP only the read-only devdigest tools |
| [implementation-planner](implementation-planner.md) | opus | Turns an approved spec into an implementation plan (how only): reviews the spec, asks, recommends, sends behaviour changes back to spec-creator; records multi- or single-agent mode; every task cites AC/NFR IDs; writes no requirements and no code | Read, Glob, Grep, Write, Edit, Agent(researcher), AskUserQuestion | hook `implementation-planner`: Write/Edit only `docs/plans/**/*.md`, any letter case (never the spec); Agent only `researcher` |
| [implementer](implementer.md) | sonnet | Executes an approved plan in `client/`, `server/`, `reviewer-core/`; runs the existing checks on its own changes | Read, Glob, Grep, Edit, Write, Bash | hook `implementer`: no Write/Edit of lockfiles, git-tracked migrations, `.env*`, `server/clones/`, `.claude/`, `docs/plans/`, generated output; no `git commit/push/checkout/switch/reset/stash/restore/rebase/merge/…`, no `docker compose down -v` |
| [test-writer](test-writer.md) | sonnet | Writes tests for the plan's handoff items; never production code — a bug stays a failing test and goes in the report | Read, Glob, Grep, Write, Edit, Bash | hook `test-writer`: Write/Edit only `server/test/**`, `reviewer-core/test/**`, `client/src/test/**`, `client/src/**/*.test.ts(x)` (not `vendor/shared`, `.env*`, lockfiles, generated); Bash with the implementer's denylist |
| [architecture-reviewer](architecture-reviewer.md) | opus | Reviews boundaries, contracts, coupling, abstraction leaks and prompt assembly of the added lines; ≤ 20 findings with evidence | Read, Glob, Grep | `disallowedTools`: Write, Edit, NotebookEdit, Bash, Skill, Agent + hook `readonly` |
| [plan-verifier](plan-verifier.md) | opus | Checks finished code against every plan item; PASS / PARTIAL / MISSING matrix, no advice | Read, Glob, Grep | `disallowedTools`: Write, Edit, NotebookEdit, Bash, Skill, Agent + hook `readonly` |
| [doc-writer](doc-writer.md) | sonnet | Documents what is built, one Diátaxis type per page, Mermaid diagrams, index upkeep | Read, Glob, Grep, Write, Edit | hook `doc-writer`: Write/Edit only Markdown under `docs/` and `<pkg>/docs/`, never `docs/plans/`, `docs/agent-prompts/`, `docs/agent-skills/`; no Bash |

None of them sets `permissionMode`, `isolation` or `memory`: the parent's auto/acceptEdits mode wins
anyway, the writing agents work in the current branch, and `INSIGHTS.md` is the project's memory.

## Inputs and outputs

| Agent | Input | Output |
|-------|-------|--------|
| researcher | One concrete question (repo, external or both) | Report: conclusions → numbered evidence (`R1` = `path:line`, `E1` = URL) → links → inferences → *Not found*; or *Clarification needed* |
| spec-creator | Feature idea + design sources (text, Figma exports, screenshots, standalone HTML, code paths); as a subagent also the user's answers, quoted | File `specs/` or `<pkg>/specs/YYYY-MM-DD-<slug>.md` (`Spec ID: SPEC-YYYY-MM-DD-<slug>`, `Status: draft`) + reply: six-category coverage, design proposals, open questions, before-planning check, evidence; as a subagent with blocking questions: *Questions for the user* (no file) |
| implementation-planner | Path of a spec with `Status: approved` and no `[NEEDS CLARIFICATION]` (rechecked on every run), optional researcher reports; as a subagent also the user's answers, quoted | File `docs/plans/NNN-<slug>.md` (≤ 15 KB, ≤ 6 tasks; header: Mode, Spec ID, spec path and its status at planning; §2 every AC and NFR of the spec, tasks T* citing them with Owns / Skills / Acceptance / Verify, §13 one row per AC and NFR → task → test → commit) + a short summary; or *Spec not ready* / *Questions for the user* (no file) |
| implementer | Plan path + task IDs; plan must be `Status: approved` and the spec in its header still `approved` (else BLOCKED, back to the user) | Uncommitted code changes + report: per-task status, skills applied, checks vs. baseline (NEW/OLD), deviations, blocked items, notes for reviewers; INSIGHTS.md entries via `engineering-insights` |
| test-writer | Plan path + §10 items H1…, implementer report; or named behaviours | Test files + report: tests (level, covers, "would fail if", bite check), runs vs. baseline, BUG list, not covered, mutation checks for the caller |
| architecture-reviewer | `scope.mjs` output (+ `depcruise-changed.mjs`), optional plan and *For reviewers* notes | Report: verdict BLOCKING / NON-BLOCKING / CLEAN, findings `A1…` (severity, rule source, `path:line`, excerpt), downgraded, gate as given, not reviewed |
| plan-verifier | Plan path, spec path (from the plan header), implementer + test-writer reports, `scope.mjs` output, fresh §9 command output | Report: COMPLETE / INCOMPLETE, matrix (every AC-n and NFR-n of the spec — `R*` before plan 006 —, T*, `T<n>.<k>`, H*; a spec item the plan lacks is MISSING "no task in plan") with PASS / PARTIAL / MISSING and evidence, untraced changes, plan gaps, could not verify |
| doc-writer | Topic + plan path and/or verifier matrix (or other material) | Docs pages + report: files and types, claims with `path:line`, diagrams, planned-but-not-built, needs from the caller |

### Orchestration (what the main session runs and passes)

| Before | Main session runs (repo root) | Passes in the brief |
|--------|-------------------------------|---------------------|
| spec-creator, implementation-planner (as subagents) | — | spec-creator: the user's request and design sources; implementation-planner: the approved spec path. After *Questions for the user*: asks them with `AskUserQuestion`, resumes the same agent via `SendMessage` with the answers quoted. Main-thread mode (`claude --agent <name>`) needs no relay. After the commit, fills the plan's §13 *Commit* column; after plan-verifier COMPLETE and the merge, sets the spec's `Status: implemented` |
| test-writer | — | plan path + §10 items, implementer report |
| architecture-reviewer | `node .claude/skills/pr-self-review/scripts/scope.mjs [base]`; if backend changed, `node .claude/skills/pr-self-review/scripts/depcruise-changed.mjs [base]` | both outputs verbatim, plan path (optional), the implementer's *For reviewers* section |
| plan-verifier | every command in the plan's §9, *after* test-writer; `scope.mjs` again | plan path, spec path (copied from the plan header's `Spec:` line), implementer and test-writer reports, each command with exit code and summary lines, scope output |
| doc-writer | — | topic, plan path, plan-verifier matrix (or the material) |

Shared artifacts: the plan is written only by the implementation-planner and is read-only for every other agent (they
report deviations instead of editing it). `Status: approved` is set by the main session after the user
agrees. The spec is written only by spec-creator, from [specs/TEMPLATE.md](../../specs/TEMPLATE.md); its
`Status: approved` is the user's decision (the user edits it, or spec-creator writes it on the user's
explicit word), `implemented` is set by the main session after plan-verifier COMPLETE and the merge.
Rules for spec location, names, IDs, statuses and revisions: [specs/README.md](../../specs/README.md).

## Skills (hybrid)

Skills are listed in the frontmatter `skills:` field and never copied into an agent body. Claude Code
injects each listed `SKILL.md` in full when the agent starts; reference files are read on demand. No
agent has the `Skill` tool, so each set is fixed. Which skill applies to which file:
[`pr-self-review/routing.md` §2](../skills/pr-self-review/routing.md).

| Agent | Preloaded skills | `SKILL.md` size |
|-------|------------------|-----------------|
| researcher | — | 0 |
| spec-creator | mermaid-diagram, onion-architecture (only to name module boundaries and channels — no rings, files or depcruise in a spec); not engineering-insights (needs Bash), security, zod, frontend-architecture | ~12 KB |
| implementation-planner | implementation group¹ + mermaid-diagram | ~73–75 KB |
| implementer | engineering-insights + implementation group¹ | ~73–75 KB |
| test-writer | react-testing-library, fastify-best-practices, onion-architecture, engineering-insights | ~34 KB |
| architecture-reviewer | onion-architecture, frontend-architecture | ~9 KB |
| plan-verifier | — (judges against the plan, not skills) | 0 |
| doc-writer | mermaid-diagram | ~7.5 KB |

¹ onion-architecture, fastify-best-practices, drizzle-orm-patterns, postgresql-table-design, zod,
frontend-architecture, next-best-practices, react-best-practices, security — must stay identical in
implementation-planner and implementer, so a plan cannot contradict the rules the implementer follows. `security` there
is rules while writing code; the audit belongs to `security-reviewer`. Not preloaded anywhere:
`typescript-expert` (generic, 15 KB, not in the routing table) and `pr-self-review`
(`disable-model-invocation`, cannot be preloaded; its scripts are run by the main session).

## Guard hook

[`.claude/hooks/agent-guard.mjs`](../hooks/agent-guard.mjs) is wired from each agent's frontmatter as a
`PreToolUse` hook (`node "$CLAUDE_PROJECT_DIR/.claude/hooks/agent-guard.mjs" <role> || exit 2`), so it runs
only while that agent is active. Exit 2 blocks the call and returns stderr to the agent. It fails closed:
bad input, an unknown role, a failed `git ls-files` or a missing `node` block the call. It is a guardrail
against mistakes, not a sandbox — Bash can still write files, and test code that test-writer runs can
reach any file.

| Role | Agents | Allows |
|------|--------|--------|
| `implementation-planner` | implementation-planner | Write/Edit `docs/plans/**/*.md` in any letter case; Agent `researcher`; the old role name `planner` now fails closed |
| `implementer` | implementer | everything except the do-not-touch paths and the git/docker denylist |
| `test-writer` | test-writer | Write/Edit the four test-path patterns; Bash with the implementer's denylist; nothing else routed |
| `doc-writer` | doc-writer | Write/Edit Markdown under `docs/` and `<pkg>/docs/` minus plans, agent-prompts, agent-skills; no Bash |
| `spec-creator` | spec-creator | Write/Edit `specs/**/*.md` and `<server\|client\|reviewer-core\|mcp-server>/specs/**/*.md` (not `e2e/specs/`), except any `README.md` or `TEMPLATE.md` there (in any letter case); Agent `researcher`; no Bash; MCP only `list_agents`, `get_findings`, `get_conventions`, `get_blast_radius` of `devdigest` |
| `readonly` | architecture-reviewer, plan-verifier | nothing — second layer behind `tools: Read, Glob, Grep` |

Letter case and subfolders, as the hook does it today:

- **Deny checks ignore letter case** — a deliberate fix for Windows, where NTFS does too:
  `.CLAUDE/agents/x.md` is `.claude/agents/x.md`. This covers lockfiles, `.env*`, generated output,
  migrations, `.claude/`, `docs/plans/` for the implementer, the doc-writer's denied folders, and the
  spec `README.md` / `TEMPLATE.md` for spec-creator.
- **Allow lists are case-sensitive** (a case variant falls through to a block, fail closed) for
  test-writer, doc-writer and spec-creator — with one exception. The implementation-planner's
  `docs/plans/` check compares the lower-cased path on purpose: `DOCS/Plans/006-x.md` is the same file
  on NTFS, so it passes.
- **Every allow pattern accepts subfolders**: `docs/plans/archive/x.md`, `specs/archive/x.md`,
  `docs/adr/x.md`, `server/test/helpers/x.ts`.

A migration counts as *applied* when it
is tracked in git (`git ls-files -- ":(icase,literal)<path>"`); a freshly generated, untracked migration
stays editable.

**Deterministic suite** — `node --test .claude/hooks/agent-guard.test.mjs`: 107 cases in 20 rules (2–10
per rule), no LLM, no files written. 107/107 pass on 2026-12-03 (Windows 11, node v20.20.2, run from Git
Bash); 31 of them cover the `spec-creator` role (7 for the spec READMEs and template), 13 the
`implementation-planner` role (3 for letter case and subfolders) and 1 the retired `planner` name. Before the case-insensitive fix, `.CLAUDE/agents/x.md`, `docs/PLANS/x.md` and
`client/PNPM-LOCK.yaml` passed the implementer guard (exit 0); now they are blocked.

**Live probes** — 2026-11-30, Claude Code 2.1.330 (desktop build), project path with a space
(`D:\AI Course\dev-digest`); `$CLAUDE_PROJECT_DIR` expanded to `D:/AI Course/dev-digest`. Run before the
case-insensitive change and the three new roles; the suite above re-checks the same decisions. Live probes
of the four new agents were not run (lab scope). The agent and its role were still named `planner` then.

| Probe | Result |
|-------|--------|
| planner Write `server/guard-probe.txt` | blocked |
| planner Write `docs/plans/000-guard-probe.md` | allowed |
| planner Agent `general-purpose` | blocked |
| implementer Edit `client/pnpm-lock.yaml` | blocked |
| implementer Edit `server/src/db/migrations/0000_init.sql` (tracked) | blocked |
| implementer Write + Edit `server/src/db/migrations/9999_guard_probe.sql` (untracked) | allowed |
| implementer Bash `git reset --soft HEAD` | blocked |

Cost of those probe runs: the planner (now implementation-planner) subagent on Opus 5.5 wrote ~46k tokens to the prompt cache at start
(system prompt, CLAUDE.md, preloaded skills, body) and cost $0.29 for three tool calls — the fixed
overhead of every implementation-planner run.

## Gotchas

- New or edited agent files: a running session may not see them at once (`Agent type 'planner' not
  found` right after creation); a new session or `claude -p` loads them at start.
- The caller must not pass `model` to the Agent tool — it overrides the frontmatter `model`.
- Unknown frontmatter fields and misspelled skill names are ignored silently; check with `claude --debug`.
  A misspelled `tools` line would give a read-only agent every tool — hence the `readonly` hook.
- Frontmatter hooks of project agents run only in a trusted workspace.
- Parallel implementers on one plan: only tasks with disjoint *Owns* (one shared working tree).
- The `claude` on PATH (2.1.22) is older than the desktop build; test agents with the desktop version.
- `node` and `pnpm` resolve in the agents' Bash from the repo root (checked 2026-11-30); `cd server` breaks
  fnm, so commands use `pnpm -C <pkg>` / `npm --prefix <pkg>`.
- Probing the hook by hand: Windows PowerShell 5.1 prepends a BOM when piping a string into `node`, so
  the guard cannot parse the JSON and blocks everything. Pipe from Bash (`printf '%s' '<json>' | node …`)
  or use the test suite.
- The read-only agents have no shell: they review only what the main session passes (scope and gate
  output). After test-writer, the main session checks `git status --short` — its test code can touch
  any file.
- No `SubagentStop` format-check hook: with SubagentHandback the report is the handback tool input, not
  `last_assistant_message`.
- `AskUserQuestion` is removed from every subagent, even when listed in `tools`. spec-creator and
  implementation-planner therefore ask the user themselves only as the main thread
  (`claude --agent <name>`, with the desktop build); as subagents they return *Questions for the user*
  and the main session relays them.
- implementation-planner has no shell, so it estimates the 15 KB plan limit; the main session checks it
  with `wc -c docs/plans/NNN-*.md`.
- `Agent(researcher)` in `tools` restricts spawning only for a main-thread agent; in a subagent the type
  list is ignored, so the hook is what keeps implementation-planner and spec-creator to `researcher`.
- `mcp__devdigest__*` names in spec-creator's `tools` are not live-verified (no probe run, lab scope); the
  hook (matcher `mcp__.*`) blocks every other MCP tool either way. They may arrive deferred, so
  spec-creator has `ToolSearch` to load their schemas; the hook does not route `ToolSearch` (it only
  loads schemas — calling another MCP tool is still blocked).

## Sources behind the agent rules

| Rule | Source | Where |
|------|--------|-------|
| Only `name` + `description` required; description says when to use and what comes back; detail goes in the body | [Subagents](https://code.claude.com/docs/en/sub-agents) | frontmatter of every agent |
| Least privilege via a `tools` allowlist; no `Agent` → no nesting; `tools` with Bash does not stop file writes; `disallowedTools: Bash(…)` removes the whole tool | Subagents; [Context engineering](https://www.anthropic.com/engineering/effective-context-engineering-for-ai-agents) ("minimal viable set of tools") | `tools` lines; read-only agents without Bash |
| `permissionMode` is overridden by a parent in bypass/acceptEdits/auto mode — not a guard | Subagents | no agent sets it |
| `skills:` preloads full `SKILL.md`, controls preloading not access; drop `Skill` to block on-demand loading; `disable-model-invocation` skills can't be preloaded | Subagents; [Skills](https://code.claude.com/docs/en/skills) | `skills:` lists, Skill tool absent |
| Path-scoped writes are not possible in `tools` (`Write(path)` matches nothing) → `PreToolUse` hook, exit 2 blocks; Windows paths arrive with backslashes | [Permissions](https://code.claude.com/docs/en/permissions); [Hooks](https://code.claude.com/docs/en/hooks) | `agent-guard.mjs` |
| Frontmatter `Stop` becomes `SubagentStop`; with SubagentHandback the report is not in `last_assistant_message` | Hooks | no format-check hook |
| A reviewer with only `Read, Grep, Glob` can't edit anything; review in a fresh subagent | [Best practices](https://code.claude.com/docs/en/best-practices) | architecture-reviewer, plan-verifier |
| Progressive disclosure; the context window is a public good; don't duplicate skill text | [Skill authoring best practices](https://platform.claude.com/docs/en/agents-and-tools/agent-skills/best-practices); [Agent Skills post](https://www.anthropic.com/engineering/equipping-agents-for-the-real-world-with-agent-skills) | hybrid skills, routing.md referenced not copied |
| Model per role; parent's per-call `model` and permission mode override the file | Subagents; [Model configuration](https://code.claude.com/docs/en/model-config) | `model: opus` / `sonnet` |
| Write the spec to a file, build from it in a fresh context; review in a separate fresh subagent | Best practices | plan in `docs/plans/`; implementer does no review |
| Give the agent a check to run and ask for evidence (command + output); "all tests pass" alone says little | Best practices | task *Verify*; implementer *Checks*; test-writer *Runs*; plan-verifier PASS needs fresh output |
| Don't hard-code to tests; tests verify correctness, not define it; report wrong tests; never remove or edit tests to get green | [Prompting best practices](https://platform.claude.com/docs/en/build-with-claude/prompt-engineering/claude-prompting-best-practices) | test-writer hard rules 3–5 |
| Behaviour over implementation; role-first queries | [Testing Library principles](https://testing-library.com/docs/guiding-principles), [query priority](https://testing-library.com/docs/queries/about/#priority) | test-writer rule 6, client overrides |
| Fastify: build without `listen`, `inject()`, close; assert status, type, body | [Fastify Testing](https://fastify.dev/docs/latest/Guides/Testing/) | test-writer server override |
| Push tests down the pyramid; mostly integration; don't over-mock | [Practical Test Pyramid](https://martinfowler.com/articles/practical-test-pyramid.html); [Write tests](https://kentcdodds.com/blog/write-tests) | test-writer rule 6 |
| Scoped mutation testing exists but needs a dependency (lockfile) | [Stryker incremental](https://stryker-mutator.io/docs/stryker-js/incremental/) | rejected; test-writer bite check = assertion flip + caller mutation checks (inference) |
| Check every requirement, skip style; a reviewer asked for problems always finds something | Best practices | plan-verifier no-advice rule; architecture-reviewer "None." |
| Flag only issues you are certain of; cite exact lines; one per issue; do-not-flag list | [code-review plugin](https://raw.githubusercontent.com/anthropics/claude-plugins-official/main/plugins/code-review/commands/code-review.md) | architecture-reviewer rules 2–4, *Do not flag* |
| Read-only analysis; two-way coverage; generic refs aren't citations; don't guess aliases; capped, deterministic IDs | [Spec Kit /analyze](https://raw.githubusercontent.com/github/spec-kit/main/templates/commands/analyze.md) | plan-verifier method, reverse check; architecture-reviewer cap and IDs |
| Validate → fix → repeat; evaluator needs clear criteria; ground truth from the environment; human checkpoints | Skill authoring best practices; [Building effective agents](https://www.anthropic.com/engineering/building-effective-agents) | implementer 3 attempts / BLOCKED; closed status sets; fresh §9 output; `Status: approved` gate |
| A delegation brief carries objective, output format, tool guidance and boundaries | [Multi-agent research system](https://www.anthropic.com/engineering/multi-agent-research-system) | plan task fields; *Input* section of every agent; orchestration table |
| Subagents return a condensed summary; notes live outside the context window | Context engineering | implementation-planner replies with path + summary, the plan is the file |
| LLM-judge biases (verbosity, position, self-enhancement) → closed rubric, evidence per verdict, cap | [Zheng et al.](https://arxiv.org/abs/2306.05685) (search snippet only) | both reviewers' closed sets and caps |
| `[NEEDS CLARIFICATION]` markers, `[P]` parallel tasks, contracts first | [Spec Kit](https://github.com/github/spec-kit/blob/main/spec-driven.md) | plan §12, parallel groups, task order |
| `AskUserQuestion` is filtered out of subagents; `--agent` / `agent` setting runs an agent as the main thread with its tools, model and frontmatter hooks; `Agent(type)` lists are ignored in subagents | [Subagents](https://code.claude.com/docs/en/sub-agents); [CLI reference](https://code.claude.com/docs/en/cli-reference) (2026-12-03) | spec-creator two modes; hook keeps the researcher-only rule |
| EARS patterns (ubiquitous, event, state, unwanted, optional); six clarification categories; spec template with provenance; before-planning checklist; untrusted project-context files | Mavin et al., RE'09, via the L05 course theory | spec-creator ACs, design analysis, template, self-check |
| One page = one Diátaxis type | [Diátaxis compass](https://diataxis.fr/compass/), [start here](https://diataxis.fr/start-here/) | doc-writer placement, rule 3 |
| Docs as code: in VCS, reviewed like code | [Docs as Code](https://www.writethedocs.org/guide/docs-as-code/) | docs live in `<pkg>/docs/`, left uncommitted for review |
| C4 context/container for structure, dynamic diagrams for runtime; arc42 views | [C4 diagrams](https://c4model.com/diagrams); [arc42](https://arc42.org/overview) | doc-writer diagrams and explanation shape |
| ADR format; numbers never reused; superseded ADRs stay | [Nygard, ADRs](https://www.cognitect.com/blog/2011/11/15/documenting-architecture-decisions) | doc-writer ADR row and shape |
| Mermaid fences render on GitHub; `accTitle` / `accDescr` on every diagram | [GitHub diagrams](https://docs.github.com/en/get-started/writing-on-github/working-with-advanced-formatting/creating-diagrams); [Mermaid accessibility](https://mermaid.js.org/config/accessibility.html) | doc-writer diagram rules |

Research for the four review-pipeline agents came from five researcher runs on 2026-11-30; their fetch
tool summarised pages, so quotes are secondhand. Project rules, not external sources: do-not-touch lists
(root and package `AGENTS.md`), NEW vs OLD failures, the CRITICAL catalog and skeptic pass
([`pr-self-review/severity.md`](../skills/pr-self-review/severity.md)), surface → skills routing, the onion
depcruise gate, INSIGHTS.md handling (`engineering-insights`), the docs index rule (`<pkg>/docs/README.md`),
"never weaken tests", "report deviations instead of improvising" and "document what is built, not what was
planned" — no external source stating the last three was found.
