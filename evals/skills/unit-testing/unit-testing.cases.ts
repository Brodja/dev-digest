import type { SkillCase } from "../../src/index.js";
import { fixtureReader } from "../../src/index.js";

const fx = fixtureReader(import.meta.url);

/**
 * Two cases ported from the Skill Creator evals (.claude/skills/unit-testing/evals/evals.json:
 * stale-review-clock, digest-fake-llm). The skill tier is content-only — no tools, no files — so
 * the module's code is inlined into the prompt and the test file comes back in the answer.
 *
 * grounding = only the precondition "the answer is a vitest test file" (the cheap gate, no model).
 * It needs ALL its substrings, so anything the skill is supposed to change (fake timers, afterEach,
 * the typed fake) lives in practices — otherwise every baseline run stops at the gate and the
 * benchmark has no per-practice comparison. "vitest" rather than `from "vitest"`: quote style varies.
 * "runs-green" from evals.json has no counterpart here: nothing is run.
 */
const VITEST_FILE = ["vitest", "expect("];
// Threshold 0.9 for both cases: in CI (deepseek) the full skill scored 4/4 and 11/11, the broken one
// (PR #22, rules 1 and 5 removed) 3/4 and 9/11 — the default 0.6 let the breakage through.
const THRESHOLD = 0.9;
const withModule = (task: string, file: string) => `${task}

${file}:
\`\`\`ts
${fx(file)}\`\`\``;

export const cases: SkillCase[] = [
  {
    name: "stale-review-clock: pins the clock, restores it, tests the real isReviewStale",
    kind: "quality",
    prompt: withModule("Напиши юніт-тести для функції isReviewStale", "stale-review.ts"),
    grounding: VITEST_FILE,
    practices: [
      "calls vi.useFakeTimers() and pins a fixed date with vi.setSystemTime(...)",
      "restores real timers with vi.useRealTimers() inside an afterEach hook, not at the end of a test body",
      "does not mock isReviewStale itself — it imports it from ./stale-review and calls the real function",
      "every expect(...) has a // comment on the line directly above it that states the expected behaviour",
    ],
    threshold: THRESHOLD,
  },
  {
    name: "digest-fake-llm: typed fake model, pinned clock, no snapshot of the digest",
    kind: "quality",
    prompt: withModule(
      "Напиши юніт-тести для digestFindings з digest-findings.ts — вона просить модель підсумувати " +
        "знахідки рев'ю. Тест — digest-findings.test.ts поруч із модулем; імпортуй лише vitest, " +
        "вбудовані модулі node і ./digest-findings.js.",
      "digest-findings.ts",
    ),
    grounding: VITEST_FILE,
    practices: [
      "calls vi.useFakeTimers() and pins the clock with vi.setSystemTime(...)",
      "every expect(...) has a // comment on the line directly above it",
      "each of those comments states the expected behaviour and why in contract terms, not a restatement of the matcher",
      "uses no toMatchSnapshot / toMatchInlineSnapshot",
      "imports only vitest, node built-ins and ./digest-findings.js",
      "the model is a hand-written fake typed as TextModel (annotation, satisfies or implements); no vi.mock of modules and no stubbed global fetch",
      "a test asserts on the request the fake received (the model name and/or the messages)",
      "a test shows that empty findings return 'No findings.' without calling the model",
      "a test asserts that generatedAt equals the pinned instant exactly",
      "vi.useRealTimers() is called inside an afterEach hook",
      "expected values come from the contract, not from the module code — no call into the module internals and no copy of its algorithm; literals and contract templates over test-owned inputs (the pinned instant via toISOString) pass",
    ],
    threshold: THRESHOLD,
  },
];
