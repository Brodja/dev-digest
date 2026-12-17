import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { ACTIVATION_TIMEOUT_MS, TEST_TIMEOUT_MS } from "../config.js";

/** The fake session of one test: it gets the abort signal the runner gave to the SDK. No model is called. */
const sdk = vi.hoisted(() => ({
  session: undefined as undefined | ((signal: AbortSignal | undefined) => AsyncGenerator<unknown>),
}));
vi.mock("@anthropic-ai/claude-agent-sdk", () => ({
  query: ({ options }: { options: { abortController?: AbortController } }) => sdk.session!(options.abortController?.signal),
}));
// The run log and results/ are not under test.
vi.mock("../logging/log.js", () => ({ logTrace: vi.fn(), logVerdict: vi.fn() }));
vi.mock("../records/record.js", () => ({ record: vi.fn() }));

import { record } from "../records/record.js";
import { runActivationCase } from "./case.js";

const SKILL = "engineering-insights";
const activation = (over: { shouldActivate?: boolean; indicative?: boolean } = {}) => ({
  kind: "activation" as const,
  name: "case",
  prompt: "hi",
  skill: SKILL,
  shouldActivate: true,
  ...over,
});
const use = (name: string, input: Record<string, string>) => ({
  type: "assistant",
  message: { content: [{ type: "tool_use", name, input }] },
});

/** As the SDK does on abort: the pending step rejects. Without an abort it hangs for ever. */
const stuckUntilAborted = (signal: AbortSignal | undefined) =>
  new Promise<never>((_, reject) => {
    signal?.addEventListener("abort", () => reject(new Error("Claude Code process aborted by user")));
  });

// Fails fast instead of waiting for the limit of a real eval.
const FAST = 2_000;

let warn: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  vi.useFakeTimers();
  warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.mocked(record).mockClear();
  sdk.session = undefined;
});

describe("activation case: early stop", () => {
  it.each([
    ["the Skill tool", use("Skill", { skill: SKILL })],
    ["the Skill tool with a plugin prefix", use("Skill", { skill: `plugin:${SKILL}` })],
    ["reading its SKILL.md", use("Read", { file_path: `D:\\repo\\.claude\\skills\\${SKILL}\\SKILL.md` })],
  ])(
    "ends the session once the skill is engaged by %s",
    async (_label, engaged) => {
      const seen: string[] = [];
      sdk.session = async function* () {
        try {
          yield use("Read", { file_path: "/repo/AGENTS.md" });
          seen.push("after an ordinary read");
          yield engaged;
          seen.push("after the skill");
          yield use("Read", { file_path: "/repo/server/INSIGHTS.md" });
        } finally {
          seen.push("closed");
        }
      };
      await runActivationCase(activation());
      // Expected: an ordinary read does not stop it, the skill does, and the session is closed right there.
      expect(seen).toEqual(["after an ordinary read", "closed"]);
      // Expected: no timer is left, or the process would wait for it.
      expect(vi.getTimerCount()).toBe(0);
    },
    FAST,
  );

  it("a near-miss case fails as soon as the skill is engaged", async () => {
    sdk.session = async function* () {
      yield use("Skill", { skill: SKILL });
      yield use("Read", { file_path: "/repo/README.md" });
    };
    // Expected: the ordinary assertion — the skill must stay off here.
    await expect(runActivationCase(activation({ shouldActivate: false }))).rejects.toThrow(/expected true to be false/);
  }, FAST);
});

describe("activation case: time limit", () => {
  /** Reads one file, then gets stuck: the skill is never engaged. */
  const stuck = () => {
    const state: { signal?: AbortSignal } = {};
    sdk.session = async function* (signal) {
      state.signal = signal;
      yield use("Read", { file_path: "/repo/AGENTS.md" });
      await stuckUntilAborted(signal);
    };
    return state;
  };

  it("is below the limit of the test, so the case is judged before vitest gives up", () => {
    // Expected: room to end the session and write the record after the limit.
    expect(ACTIVATION_TIMEOUT_MS).toBeLessThan(TEST_TIMEOUT_MS - 30_000);
  });

  it("aborts at the limit, not before; an indicative miss is a warning", async () => {
    const state = stuck();
    const done = runActivationCase(activation({ indicative: true }));
    await vi.advanceTimersByTimeAsync(ACTIVATION_TIMEOUT_MS - 1);
    // Expected: the session may use its whole limit.
    expect(state.signal?.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    await done;
    // Expected: the miss is reported with what the session did until then, and nothing is thrown.
    expect(warn).toHaveBeenCalledWith(expect.stringMatching(/expected true, got false.*\/repo\/AGENTS\.md/));
    // Expected: the record keeps the trace, and the cut session counts as an error, as after max-turns.
    expect(vi.mocked(record).mock.calls[0]![1].result).toMatchObject({
      filesRead: ["/repo/AGENTS.md"],
      isError: true,
      metrics: { durationMs: ACTIVATION_TIMEOUT_MS },
    });
  }, FAST);

  it("a miss that is not indicative fails the case", async () => {
    stuck();
    const done = expect(runActivationCase(activation())).rejects.toThrow(/expected false to be true/);
    await vi.advanceTimersByTimeAsync(ACTIVATION_TIMEOUT_MS);
    // Expected: the ordinary assertion error, not the abort error of the SDK.
    await done;
  }, FAST);

  it("a near-miss case that never engaged the skill passes, also with nothing collected", async () => {
    sdk.session = async function* (signal) {
      await stuckUntilAborted(signal);
    };
    const done = runActivationCase(activation({ shouldActivate: false }));
    await vi.advanceTimersByTimeAsync(ACTIVATION_TIMEOUT_MS);
    // Expected: resolved — the skill stayed off, and the abort itself is not a failure.
    await expect(done).resolves.toBeUndefined();
  }, FAST);
});

describe("activation case: a session that fails by itself", () => {
  it("with nothing collected still fails the case", async () => {
    sdk.session = async function* () {
      throw new Error("no credit");
    };
    // Expected: only our own limit is forgiven; a broken session must not pass as "the skill stayed off".
    await expect(runActivationCase(activation({ shouldActivate: false }))).rejects.toThrow("no credit");
  }, FAST);
});
