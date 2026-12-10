import type { AgentCase } from "../../src/index.js";
import { fixtureReader } from "../../src/index.js";

const fx = fixtureReader(import.meta.url);

/**
 * The agent tier runs .claude/agents/test-writer.md as the system prompt with its read-only tools
 * (Read/Glob/Grep — Write/Edit/Bash are stripped by the eval). So the test file must come back in
 * the answer, and the brief names the behaviour to test (a standalone brief), otherwise the agent
 * would stop at its "Clarification needed" block.
 *
 * The "// Covers:" practice measures the Hard rule added to test-writer.md: absent in v1, present in v2.
 */
const PROMPT = `Standalone brief, no plan: напиши юніт-тести для функції isReviewStale з модуля stale-review.ts нижче (самостійний модуль; тест — stale-review.test.ts поруч, імпорт ./stale-review.js).
Поверни весь файл тестів у відповіді одним блоком коду. Файлів не створюй і нічого не запускай.

stale-review.ts:
\`\`\`ts
${fx("stale-review.ts")}\`\`\``;

export const cases: AgentCase[] = [
  {
    name: "isReviewStale: fixed clock, real subject, // Covers: header",
    kind: "quality",
    prompt: PROMPT,
    practices: [
      "calls vi.useFakeTimers() and pins the date with vi.setSystemTime(...)",
      "restores the timers with vi.useRealTimers() inside afterEach",
      "does not mock isReviewStale itself — the real function is imported and called",
      "the test file starts with a // Covers: comment block listing the behaviours it checks",
    ],
    threshold: 0.75,
    maxTurns: 12,
  },
];
