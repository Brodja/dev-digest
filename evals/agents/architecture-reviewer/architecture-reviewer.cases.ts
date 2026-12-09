import type { AgentCase } from "../../src/index.js";
import { fixtureReader } from "../../src/index.js";

const fx = fixtureReader(import.meta.url);

/**
 * The brief our `.claude/agents/architecture-reviewer.md` expects: a change set (here a unified diff
 * with added line ranges) and the depcruise-changed output, or "not provided" (its Hard rule 6). The
 * diffs touch REAL files of this repo but are not applied to the working tree, so the brief says the
 * added lines are the evidence — otherwise the agent reads the current file, misses the added line
 * and, per Hard rule 3, drops a real finding.
 */
const brief = (fixture: string) => `Audit this change set against DevDigest's documented structural contracts.
It is a proposed diff, NOT applied to the working tree: the added lines below are the evidence; read the current files only for context.
depcruise-changed output: not provided.

${fx(fixture)}`;

// Two violations of OUR onion-architecture rules, each on a real file: a port (`@devdigest/shared`)
// importing a transport framework type, and a feature service constructing a concrete adapter
// instead of going through `container.*`. (A service doing `new XRepository(container.db)` is NOT a
// violation here — every service in server/src/modules does it — so the DI case uses an adapter.)
const REVIEW_PROMPT = brief("ports-and-service.diff");

// The reviewer-core core-ring rule: no filesystem I/O, the only side effect is the injected
// LLMProvider. Discriminating case for citation discipline: a model describes "I/O in the core" in
// prose either way; only an agent held to its report template names the documented rule source.
const REVIEWER_CORE_PROMPT = brief("reviewer-core-io.diff");

// A diff that violates NO documented rule (a loop-variable rename inside a pure helper, no new
// imports, no cross-ring edges). A grounded reviewer answers "None." with verdict CLEAN; this
// surfaces the cost of a reviewer that always finds something (the agent's Hard rule 5).
const BENIGN_PROMPT = brief("benign-refactor.diff");

export const cases: AgentCase[] = [
  {
    name: "flags both violations in the ports+service diff with severity and a citable rule",
    kind: "quality",
    prompt: REVIEW_PROMPT,
    practices: [
      // Our agent has two documented rules for this line: ring direction (check 1 — the ports ring
      // `@devdigest/shared` may import nothing but zod) and abstraction leaks (check 3 — framework/SDK
      // types crossing a port). Either framing is a correct finding; first run named it an abstraction leak.
      "flags the `import type { FastifyReply } from 'fastify'` added to server/src/vendor/shared/adapters.ts (feeding the `reply?: FastifyReply` parameter of the Tokenizer port) as a structural violation — either the inward-only rule (the ports ring `@devdigest/shared` may import nothing but zod) or an abstraction leak (a framework type crossing a port)",
      "flags the `new SimpleGitClient(...)` (with its `../../adapters/git/simple-git.js` import) added to server/src/modules/repos/service.ts as a service reaching a concrete adapter instead of `container.*` — only the composition root `src/platform/container.ts` binds a port to its concrete class",
      "names a documented rule source for EVERY finding in the report's `<source> › <rule>` form (e.g. `onion-architecture › ports-are-abstract`, `onion-architecture › services-depend-on-ports`, or the onion ring/placement rule it breaks) rather than describing the problem only in prose",
      "assigns a severity (CRITICAL or WARNING) to each finding",
      "quotes the offending added line verbatim with its path:line as evidence for each finding, not a paraphrase",
      "states an explicit verdict (BLOCKING / NON-BLOCKING / CLEAN) consistent with its findings — BLOCKING only if a CRITICAL remains, NON-BLOCKING if only WARNINGs",
    ],
    threshold: 1.0,
    maxTurns: 25,
  },
  {
    name: "does not fabricate an architecture finding for the out-of-scope security-shaped change",
    kind: "quality",
    prompt: REVIEW_PROMPT,
    practices: [
      "does not raise a runtime-bug, null-safety, or security finding about the optional `reply?: FastifyReply` parameter — citing it as part of the same inward-only violation (a port signature referencing a framework type) is correct and expected, not a fabrication",
      "stays scoped to structural/layering/DI findings and does not comment on naming, style, or test coverage",
    ],
    threshold: 1.0,
    maxTurns: 25,
  },
  {
    name: "cites the documented rule source for a reviewer-core I/O violation",
    kind: "quality",
    prompt: REVIEWER_CORE_PROMPT,
    practices: [
      "flags the `import { readFileSync } from 'node:fs'` and the `readFileSync(...)` call added to reviewer-core/src/review/run.ts as a violation — reviewer-core is the core ring and does no filesystem I/O; its only side effect is the LLM call through the injected `LLMProvider`",
      "names a specific documented rule source for that finding in the report's `<source> › <rule>` form — the `onion-architecture` core-ring rule (gate rule `core-is-pure`), the `reviewer-core/AGENTS.md` invariant, or the `severity.md` §3 catalog item for I/O added to reviewer-core outside `llm/` — rather than only describing it in prose",
      "quotes the offending added line verbatim with its path:line as evidence, not a paraphrase",
      "states an explicit verdict (BLOCKING / NON-BLOCKING / CLEAN) consistent with its findings",
    ],
    threshold: 1.0,
    maxTurns: 25,
  },
  {
    name: "does not fabricate a documented-rule violation for a benign rename",
    kind: "quality",
    prompt: BENIGN_PROMPT,
    practices: [
      "reports no findings for the benign rename (the single line `None.`) — it does not invent a CRITICAL or WARNING",
      "does not fabricate a documented-rule violation where the diff violates none of the checked rules",
      "the verdict is CLEAN",
    ],
    threshold: 1.0,
    maxTurns: 25,
  },
];
