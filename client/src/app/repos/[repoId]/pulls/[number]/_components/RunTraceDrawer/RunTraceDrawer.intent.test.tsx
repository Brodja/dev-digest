import { describe, it, expect, afterEach, vi } from "vitest";
import { render, screen, cleanup, fireEvent } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import type { RunTrace } from "@devdigest/shared";
import messages from "../../../../../../../../messages/en/runs.json";
import common from "../../../../../../../../messages/en/common.json";

/**
 * Plan 002 H12 (client): the "Intent" row of Configuration and the Intent block of
 * Prompt assembly, including a trace stored BEFORE the intent layer (no intent keys).
 */
const OLD_TRACE: RunTrace = {
  config: { agent: "Security", version: "1", provider: "openai", model: "gpt-4.1", pr: 482, source: "local" },
  stats: { duration_ms: 8200, tokens_in: 12000, tokens_out: 1500, findings: 2, grounding: "2/2 passed" },
  prompt_assembly: { system: "You are a reviewer.", skills: null, memory: null, specs: null, user: "Review PR #482" },
  tool_calls: [{ tool: "review_file", args: "src/config.ts", meta: "single-pass", ms: 1200 }],
  raw_output: "{}",
  memory_pulled: [],
  specs_read: [],
  log: [{ t: "00.10", kind: "info", msg: "Starting review with agent Security" }],
};

let currentTrace: RunTrace = OLD_TRACE;
vi.mock("../../../../../../../lib/hooks/trace", () => ({
  useRunTrace: () => ({ data: currentTrace, isLoading: false }),
}));
vi.mock("../../../../../../../lib/hooks/reviews", () => ({
  useRunEvents: () => ({ events: [], running: false }),
}));

import RunTraceDrawer from "./RunTraceDrawer";

afterEach(() => {
  cleanup();
  currentTrace = OLD_TRACE;
});

function open() {
  render(
    <NextIntlClientProvider locale="en" messages={{ runs: messages, common }}>
      <div data-theme="dark">
        <RunTraceDrawer runId="r1" agentName="Security" prNumber={482} onClose={() => {}} />
      </div>
    </NextIntlClientProvider>,
  );
}

const intentRow = () => screen.getByText("Intent").parentElement!;

describe("Run Trace drawer — Intent", () => {
  it("a trace stored before the intent layer renders: row says none, no Intent block", () => {
    open();
    expect(intentRow()).toHaveTextContent("none");
    fireEvent.click(screen.getByText("Prompt assembly"));
    expect(screen.queryByText("PR intent")).not.toBeInTheDocument();
    expect(screen.getByText("2/2 passed")).toBeInTheDocument();
  });

  it("a trace with an intent shows confidence, tokens and model, and no stale chip when fresh", () => {
    currentTrace = {
      ...OLD_TRACE,
      config: {
        ...OLD_TRACE.config,
        intent: { confidence: "medium", provider: "openrouter", model: "deepseek/deepseek-v4-flash", tokens: 123, stale: false },
      },
    };
    open();
    expect(intentRow()).toHaveTextContent("medium · 123 tok · deepseek/deepseek-v4-flash");
    expect(screen.queryByText("stale")).not.toBeInTheDocument();
  });

  it("a stale intent gets the stale chip; a missing model shows a dash", () => {
    currentTrace = {
      ...OLD_TRACE,
      config: { ...OLD_TRACE.config, intent: { confidence: "high", provider: null, model: null, tokens: 7, stale: true } },
    };
    open();
    expect(intentRow()).toHaveTextContent("high · 7 tok · —");
    expect(screen.getByText("stale")).toBeInTheDocument();
  });

  it("Prompt assembly shows the Intent block with its token count when the trace has one", () => {
    currentTrace = {
      ...OLD_TRACE,
      prompt_assembly: {
        ...OLD_TRACE.prompt_assembly,
        intent: '<untrusted source="pr-intent">\nIntent: x\n</untrusted>',
        intent_tokens: 42,
      },
    };
    open();
    fireEvent.click(screen.getByText("Prompt assembly"));
    expect(screen.getByText("PR intent")).toBeInTheDocument();
    expect(screen.getByText("42 tokens")).toBeInTheDocument();
  });
});
