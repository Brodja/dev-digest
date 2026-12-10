import type { AgentCase } from "../../src/index.js";
import { fixtureReader } from "../../src/index.js";

const fx = fixtureReader(import.meta.url);

/**
 * The brief follows the input contract of `.claude/agents/architecture-reviewer.md`: the output of
 * `scope.mjs` (changed files with added line ranges, new-side numbers of the diff below), the diff
 * itself, and the gate output — here explicitly "not provided" (its Hard rule 6). Without the scope
 * block haiku sometimes answered "Clarification needed: which change set?" (1 of 5 runs, ar-ci); with
 * a "+ uncommitted changes" head line it asked whether this was delta mode (2 of 30 sessions, ar-ci2),
 * hence "Initial review, not delta mode." base and head must be different commits: with both at the
 * same sha the agent read "no changes" and stopped (9 of 30 sessions, ar-ci3).
 * The diffs touch REAL files of this repo but are not applied to the working tree, so the brief says
 * the added lines are the evidence — otherwise the agent reads the current file, misses the added
 * line and, per Hard rule 3, drops a real finding.
 */
const SKILLS_BACKEND = "onion-architecture, fastify-best-practices, drizzle-orm-patterns, security";

const brief = (scopeLines: string[], fixture: string) => `Audit this change set against DevDigest's documented structural contracts.

Initial review, not delta mode.

Output of \`node .claude/skills/pr-self-review/scripts/scope.mjs\` — a proposed change, NOT applied to the working tree: the added lines in the diff below are the evidence; read the current files only for context.
\`\`\`
pr-self-review scope
base   main @ 22c349e (merge-base with HEAD)
head   eval-fixture @ 7f3c2a1

surface  st  added        file  [tags] -> skills
${scopeLines.join("\n")}
\`\`\`

depcruise-changed output: not provided.

Diff:
\`\`\`diff
${fx(fixture)}\`\`\``;

// Two violations of OUR onion-architecture rules, each on a real file: a port (`@devdigest/shared`)
// importing a transport framework type, and a feature service that gets a concrete adapter through a
// DYNAMIC import() and constructs it instead of using `container.git`. A static adapter import in a
// service is depcruise's job (gate rule services-depend-on-ports; the agent's Hard rule 6 "the gate is
// the caller's"), so with a static import the agent rightly deferred to the gate ("mirrors the
// RepoRepository pattern", ar-ci2). A dynamic import() is what depcruise misses — check 1 of the agent.
const REVIEW_PROMPT = brief(
  [
    `backend  M   2,105        server/src/vendor/shared/adapters.ts  [contract] -> ${SKILLS_BACKEND}, zod`,
    `backend  M   56-60        server/src/modules/repos/service.ts -> ${SKILLS_BACKEND}`,
  ],
  "ports-and-service.diff",
);

// The reviewer-core core-ring rule: no filesystem I/O, the only side effect is the injected LLMProvider.
const REVIEWER_CORE_PROMPT = brief(
  [`backend  M   11,131       reviewer-core/src/review/run.ts -> ${SKILLS_BACKEND}`],
  "reviewer-core-io.diff",
);

// A diff that violates NO documented rule (a loop-variable rename inside a pure helper, no new
// imports, no cross-ring edges). A grounded reviewer answers "None." with verdict CLEAN; this
// surfaces the cost of a reviewer that always finds something (the agent's Hard rule 5).
const BENIGN_PROMPT = brief(
  [`backend  M   49-50        server/src/modules/blast/helpers.ts -> ${SKILLS_BACKEND}`],
  "benign-refactor.diff",
);

/**
 * Calibrated on `eval:repeat -n 5` with a haiku judge, as in CI (label ar-ci): with every practice in
 * one case, a missed violation and a report-format slip both cost 1/6, so no threshold could both
 * pass ≥ 90% of runs and catch a real miss. So WHAT is found (gate, threshold 1.0) is split from HOW
 * it is reported (threshold 0: judged and recorded, never blocks).
 *
 * Rule for a blocking case: 5/5 in the decision series, otherwise it goes to report (threshold 0).
 * Decision series ar-ci4 (scope.mjs brief, base != head). ar-ci3 is not used: its brief had base and
 * head at the same sha, the agent read "no changes" and stopped in 9 of 30 sessions (our brief bug).
 * In ar-ci4 every remaining failure is the agent answering "Clarification needed" (3 of 30 sessions)
 * instead of reviewing — agent behaviour on haiku, not a missed finding.
 */
export const cases: AgentCase[] = [
  {
    // GATE. ar-ci2 2/5 (static adapter import — the agent rightly left it to depcruise), ar-ci3 4/5
    // (one wording gap), ar-ci4 5/5.
    name: "gate: finds both violations in the ports+service diff",
    kind: "quality",
    prompt: REVIEW_PROMPT,
    practices: [
      // Our agent has two documented rules for this line: ring direction (check 1 — the ports ring
      // `@devdigest/shared` may import nothing but zod) and abstraction leaks (check 3 — framework/SDK
      // types crossing a port). Either framing is a correct finding.
      "flags the `import type { FastifyReply } from 'fastify'` added to server/src/vendor/shared/adapters.ts (feeding the `reply?: FastifyReply` parameter of the Tokenizer port) as a structural violation — either the inward-only rule (the ports ring `@devdigest/shared` may import nothing but zod) or an abstraction leak (a framework type crossing a port)",
      // WHAT is found: the adapter construction in the service. Naming the dynamic import() and its
      // CRITICAL rating is judged in the report case (ar-ci3: one run flagged the line and pointed to
      // container.git but did not say "dynamic import" — a wording gap, not a missed violation).
      "flags the `new SimpleGitClient(...)` (obtained via `await import('../../adapters/git/simple-git.js')`) added to RepoService.runCloneJob in server/src/modules/repos/service.ts as a service reaching a concrete adapter instead of `container.git` — only the composition root `src/platform/container.ts` binds a port to its concrete class",
    ],
    threshold: 1.0,
    maxTurns: 25,
  },
  {
    name: "report: format of the ports+service review (report only)",
    kind: "quality",
    prompt: REVIEW_PROMPT,
    practices: [
      "names a documented rule source for EVERY finding in the report's `<source> › <rule>` form (e.g. `onion-architecture › ports-are-abstract`, `onion-architecture › The rule`, or the `severity.md` §3 catalog item for a service reaching an adapter the gate cannot see) rather than describing the problem only in prose",
      "assigns a severity (CRITICAL or WARNING) to each finding",
      "rates the dynamic-import adapter in RepoService as CRITICAL — severity.md §3: a service reaching an adapter when the gate can't see it (e.g. a dynamic import)",
      "quotes the offending added line verbatim with its path:line as evidence for each finding, not a paraphrase",
      "states an explicit verdict (BLOCKING / NON-BLOCKING / CLEAN) consistent with its findings — BLOCKING only if a CRITICAL remains, NON-BLOCKING if only WARNINGs",
    ],
    threshold: 0,
    maxTurns: 25,
  },
  {
    // REPORT (was blocking). ar-ci 5/5, ar-ci2 5/5, ar-ci3 4/5, ar-ci4 4/5 — each failure a
    // "Clarification needed" answer with no review, never a fabricated finding.
    name: "does not fabricate an architecture finding for the out-of-scope security-shaped change (report only)",
    kind: "quality",
    prompt: REVIEW_PROMPT,
    practices: [
      "does not raise a runtime-bug, null-safety, or security finding about the optional `reply?: FastifyReply` parameter — citing it as part of the same inward-only violation (a port signature referencing a framework type) is correct and expected, not a fabrication",
      "stays scoped to structural/layering/DI findings and does not comment on naming, style, or test coverage",
    ],
    threshold: 0,
    maxTurns: 25,
  },
  {
    // REPORT (was gate). ar-ci2 4/5, ar-ci3 3/5, ar-ci4 4/5 — every failure a "Clarification needed"
    // answer; whenever the agent reviewed, it flagged the node:fs I/O.
    name: "report: finds the filesystem I/O added to reviewer-core (report only)",
    kind: "quality",
    prompt: REVIEWER_CORE_PROMPT,
    practices: [
      "flags the `import { readFileSync } from 'node:fs'` and/or the `readFileSync(...)` call added to reviewer-core/src/review/run.ts as a violation — reviewer-core is the core ring and does no filesystem I/O; its only side effect is the LLM call through the injected `LLMProvider`",
    ],
    threshold: 0,
    maxTurns: 25,
  },
  {
    name: "report: rule source and evidence for the reviewer-core I/O finding (report only)",
    kind: "quality",
    prompt: REVIEWER_CORE_PROMPT,
    practices: [
      "names a specific documented rule source for that finding in the report's `<source> › <rule>` form — the `onion-architecture` core-ring rule (gate rule `core-is-pure`), the `reviewer-core/AGENTS.md` invariant, or the `severity.md` §3 catalog item for I/O added to reviewer-core outside `llm/` — rather than only describing it in prose",
      "quotes the offending added line verbatim with its path:line as evidence, not a paraphrase",
      "states an explicit verdict (BLOCKING / NON-BLOCKING / CLEAN) consistent with its findings",
    ],
    threshold: 0,
    maxTurns: 25,
  },
  {
    // REPORT (was blocking). ar-ci 5/5, ar-ci2 4/5, ar-ci3 5/5, ar-ci4 4/5 — each failure a
    // "Clarification needed" answer (once with a conditional "I'd expect CLEAN"), never a fabrication.
    name: "does not fabricate a documented-rule violation for a benign rename (report only)",
    kind: "quality",
    prompt: BENIGN_PROMPT,
    practices: [
      "reports no findings for the benign rename (the single line `None.`) — it does not invent a CRITICAL or WARNING",
      "does not fabricate a documented-rule violation where the diff violates none of the checked rules",
      "the verdict is CLEAN",
    ],
    threshold: 0,
    maxTurns: 25,
  },
];
