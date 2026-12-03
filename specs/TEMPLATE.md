# Spec template

Every new feature spec follows this template and these rules. The
[`spec-creator`](../.claude/agents/spec-creator.md) agent reads this file before it writes a spec; people
use it the same way. Location, name, ID and status: [README.md](README.md). Only people edit this file —
the guard hook blocks spec-creator from it.

## Rules

### Acceptance criteria — EARS, in English

One pattern per AC (combine WHILE + WHEN only when needed):

| Pattern | Form |
|---------|------|
| Ubiquitous | The system shall <response>. |
| Event-driven | WHEN <trigger>, the system shall <response>. |
| State-driven | WHILE <state>, the system shall <response>. |
| Unwanted behaviour | IF <unwanted condition>, THEN the system shall <response>. |
| Optional feature | WHERE <feature is enabled>, the system shall <response>. |

- "The system" may be the part the user meets ("the Overview card", "the API").
- **One AC = one observable behaviour** that can be tested on its own, with a clear trigger and response.
- **No vague words** in ACs and NFRs: should, may, might, could, fast, quickly, slow, soon, user-friendly,
  intuitive, easy, simple, seamless, robust, efficient, appropriate, reasonable, sufficient, as needed,
  if possible, etc. Give the number or the visible result instead.
- **Failing dependencies.** Every dependency the feature calls that can fail or be slow — LLM, GitHub,
  git, the repo index, the DB — gets an `IF … THEN` AC that says what the user sees.
- **Goals.** Each goal `G-n` names the ACs that deliver it, and every AC serves a goal.
- **IDs.** `AC-1`, `AC-2`, … in the order written; each AC names its user story (`US-n`). IDs are never
  renumbered or reused. A removed criterion stays in place as `~~AC-4~~ removed YYYY-MM-DD — <reason>`;
  plans skip it. The same rules hold for `NFR-n`, contracts `C-n` and untrusted inputs `U-n` (below).
- **Citing.** Plans and tests cite the short form `AC-n` / `NFR-n` / `C-n` / `U-n`, because the plan
  header names the Spec ID. The full form `SPEC-YYYY-MM-DD-<slug>/AC-n` is used only when one spec cites
  another.
- **Phases.** If a spec has more than about 10 ACs, split it into phases `P1`, `P2`, …: each phase is a
  shippable result with its own ACs, and each phase gets its own plan.
- **Verify** goes under every AC and NFR (for `C-n` and `U-n` see below): the level and the check a test makes or a person sees:

| Level | Use for |
|-------|---------|
| unit | pure logic inside one module |
| integration | the API against a real Postgres (`*.it.test.ts`) or several modules in one process |
| e2e | a user flow in the running app (an agent-browser flow in `e2e/specs/`) |
| manual | UI only, and only with a record a reviewer can open: a screenshot or an agent-browser flow |

### Contracts

- Fields of API JSON (snake_case, as on the wire), SSE events and MCP tools are **behaviour**. The spec
  fixes them, so changing one means revising the spec: the implementation-planner sends such a change
  back to spec-creator.
- Shapes that stay inside one package (in-process) are **examples only**; the plan may change them.
- Describe shapes with tables or JSON examples, not Zod code.
- **IDs.** Every API, SSE or MCP shape gets an ID `C-1`, `C-2`, … in the first column of each of its
  table rows, so plans, tests and the plan-verifier matrix can cite it. Internal shapes get `—`: they are
  examples, not requirements.
- **Verify** for every `C-n` is the same and is not written out: a test or check compares the contract
  and the real response, event or tool result with the table, field by field (name, type, required).

### Untrusted inputs

- Anything that does not come from DevDigest's own code is untrusted: PR text, the diff, files of a
  cloned repo, MCP output, design sources and model output. Each such input gets an ID `U-1`, `U-2`, …
  and names the AC that says how the feature handles it; that AC's *Verify* checks it.
- Untrusted text that reaches a model is passed as data inside `wrapUntrusted` (`reviewer-core/AGENTS.md`).
  It never overrides the review policy.

### Provenance tags

- `[reused: <feature or data>]` — the input exists today.
- `[deterministic: <module>]` — the input is computed without an LLM.
- `[new: <N> LLM call(s)]` — a new model call, which is a cost to name under *Non-functional*.

## Template

````markdown
# Spec: <feature name>
Spec ID: SPEC-YYYY-MM-DD-<feature-slug>
Status: draft
Supersedes: — | [SPEC-…](<relative link>) — <which decision it replaces>
Date: YYYY-MM-DD · Packages: <server, client, …> · Sources: <brief; design: frames / screenshots / HTML; code>

## Problem and user
<who has the problem, what it costs them today, why now; today's behaviour when the feature exists in part>

## Goals / Non-goals
**Goals**
- G1 <outcome for the user> → AC-1, AC-3
**Non-goals**
- <explicitly out of scope; declined proposals land here>

## User stories
- **US-1** As a <role>, I want <capability>, so that <benefit>.

## Phases
<only with more than ~10 ACs; otherwise "n/a">
- **P1** <shippable outcome> — AC-1…AC-6

## Acceptance criteria (EARS)
- **AC-1** (US-1) WHEN <trigger>, the system shall <response>.
  *Verify:* <unit | integration | e2e | manual (UI, with a record)> — <observable check>
- **AC-2** (US-1) IF <dependency> fails or does not answer within <N> s, THEN the system shall <what the user sees>.
  *Verify:* <level> — <observable check>

## Edge cases
- **EC-1** <situation> → AC-n | [NEEDS CLARIFICATION: …]

## Failing dependencies
<"n/a — <reason>" when the feature calls none>
| Dependency | Failure (error, timeout, empty, stale) | AC |
|------------|----------------------------------------|----|
| <LLM · GitHub · git · repo index · DB> | <…> | AC-n |

## Non-functional requirements
- **NFR-1** <performance | cost | security | accessibility | i18n | observability | compatibility>:
  <measurable requirement>. *Verify:* <level> — <how>

## Design references
<only when design sources exist; otherwise "n/a">
| Frame / screenshot | What it shows (state) | AC |
|--------------------|-----------------------|----|
| <file or frame name> | <empty · loading · error · filled> | AC-n |

## Workflow and module communication
<only when the feature crosses modules or has more than three steps; otherwise "n/a">
```mermaid
sequenceDiagram
  accTitle: <title>
  accDescr: <one sentence>
```
- <who → whom; channel: HTTP | SSE | MCP | in-process via container | @devdigest/shared port; what each side sees on failure>

## Contracts (data shapes)
<only when data crosses a module boundary; otherwise "n/a">
| ID | Shape | Surface | Field | Type | Required | Meaning |
|----|-------|---------|-------|------|----------|---------|
| C-1 | <response or event name> | API | <field> | <type> | yes | <meaning> |
| — | <in-process shape> | internal | <field> | <type> | no | <meaning> |
<ID: C-n on every row of an API · SSE · MCP shape (behaviour, fixed by this spec); `—` for internal (example only). API fields in snake_case.>

## Inputs and provenance
| Input or output | Source | Provenance |
|-----------------|--------|------------|
| <e.g. PR intent> | <existing feature or module> | `[reused: L03 intent]` |

## Untrusted inputs
- **U-1** <input> — <origin: PR text, diff, cloned repo file, design source, MCP output, model output> —
  <how the feature treats it: data inside wrapUntrusted, never overrides review policy, never rendered as
  HTML, size-capped> — AC-n

## Open questions
- [NEEDS CLARIFICATION] Q1 <question> — options: <A / B>, proposal: <A> — blocks: AC-n | none

## Clarifications
- YYYY-MM-DD — Q: <question> → A: <the user's answer> → <AC-n | Non-goal | EC-n | P-n>

## Traceability
| ID | User story | Goal | Edge cases | Verify level |
|----|------------|------|------------|--------------|
| AC-1 | US-1 | G1 | EC-1 | unit |
| NFR-1 | — | G1 | — | integration |
| C-1 | US-1 | G1 | — | integration (contract, field by field) |
| U-1 | US-1 | G1 | — | via AC-n |
Plans and tests cite `AC-n` / `NFR-n` / `C-n` / `U-n`; the plan header names this Spec ID. The plan's §13
maps every AC, NFR, C and U to tasks and tests, and the main session fills its Commit column after the
commit.
````
