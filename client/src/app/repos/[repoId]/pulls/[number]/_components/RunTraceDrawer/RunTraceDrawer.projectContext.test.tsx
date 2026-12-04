import { describe, it, expect, afterEach, vi } from "vitest";
import { render, screen, cleanup, fireEvent, within } from "@testing-library/react";
import { useTranslations } from "next-intl";
import type { RunTrace } from "@devdigest/shared";
import { StrictIntl, StrictRunsIntl } from "@/test/strict-intl";

/**
 * Plan 008 — project-context documents in the run trace drawer:
 *   H12 (AC-47) the "Specs read" row, H13 (AC-48, EC-11) the Prompt assembly block,
 *   H18 (NFR-3, EC-24) a trace stored before the feature, H20 (NFR-7) every string
 *   comes from the English message files (the provider throws on a missing key).
 */

// A trace stored BEFORE the feature: specs_read: [], no specs_skipped, no specs_tokens.
// Typed as RunTrace, so `pnpm typecheck` also proves the client contract keeps both optional.
const PRE_FEATURE_TRACE: RunTrace = {
  config: { agent: "Security", version: "1", provider: "openai", model: "gpt-4.1", pr: 482, source: "local" },
  stats: { duration_ms: 8200, tokens_in: 12000, tokens_out: 1500, findings: 2, grounding: "2/2 passed" },
  prompt_assembly: { system: "You are a reviewer.", skills: null, memory: null, specs: null, user: "Review PR #482" },
  tool_calls: [{ tool: "review_file", args: "src/config.ts", meta: "single-pass", ms: 1200 }],
  raw_output: "{}",
  memory_pulled: [],
  specs_read: [],
  log: [{ t: "00.10", kind: "info", msg: "Starting review with agent Security" }],
};

const SPECS_TEXT = [
  "## Project context",
  '<untrusted source="specs/auth.md">',
  "Tokens must expire in 15 minutes.",
  "</untrusted>",
].join("\n");

const WITH_CONTEXT: RunTrace = {
  ...PRE_FEATURE_TRACE,
  tool_calls: [
    { tool: "review_file", args: "a.ts", meta: "map-reduce", ms: 1 },
    { tool: "review_file", args: "b.ts", meta: "map-reduce", ms: 1 },
    { tool: "review_file", args: "c.ts", meta: "map-reduce", ms: 1 },
  ],
  prompt_assembly: { ...PRE_FEATURE_TRACE.prompt_assembly, specs: SPECS_TEXT, specs_tokens: 1325 },
  specs_read: [
    { path: "specs/auth.md", type: "specs", tokens: 1240, via: "agent" },
    { path: "docs/guide/setup.md", type: "docs", tokens: 85, via: "skill:repo-conventions" },
  ],
  specs_skipped: [{ path: "docs/huge.md", reason: "over_budget" }],
};

let currentTrace: RunTrace = PRE_FEATURE_TRACE;
vi.mock("../../../../../../../lib/hooks/trace", () => ({
  useRunTrace: () => ({ data: currentTrace, isLoading: false }),
}));
vi.mock("../../../../../../../lib/hooks/reviews", () => ({
  useRunEvents: () => ({ events: [], running: false }),
}));

import RunTraceDrawer from "./RunTraceDrawer";

afterEach(() => {
  cleanup();
  currentTrace = PRE_FEATURE_TRACE;
});

function open() {
  return render(
    <StrictRunsIntl>
      <div data-theme="dark">
        <RunTraceDrawer runId="r1" agentName="Security" prNumber={482} onClose={() => {}} />
      </div>
    </StrictRunsIntl>,
  );
}

const specsRow = () => screen.getByText("Specs read").parentElement!;
const openPromptAssembly = () => fireEvent.click(screen.getByText("Prompt assembly"));
const BLOCK_LABEL = "Project context — attached specs (untrusted)";

describe("Run Trace drawer — Specs read", () => {
  it("AC-47: 2 sent documents with tokens and 1 skipped with its reason badge", () => {
    currentTrace = WITH_CONTEXT;
    open();
    const row = specsRow();
    const sent = within(row).getAllByTestId("trace-spec-read");
    expect(sent.map((el) => el.textContent)).toEqual([
      expect.stringContaining("specs/auth.md"),
      expect.stringContaining("docs/guide/setup.md"),
    ]);
    expect(sent[0]).toHaveTextContent(/1,240/);
    expect(sent[1]).toHaveTextContent(/85/);
    const skipped = within(row).getAllByTestId("trace-spec-skipped");
    expect(skipped).toHaveLength(1);
    expect(skipped[0]).toHaveTextContent("docs/huge.md");
    expect(skipped[0]).toHaveTextContent("over budget");
    expect(row).not.toHaveTextContent("none");
  });

  it("NFR-3 / EC-24: a trace stored before the feature opens with \"none\" and no error", () => {
    open();
    expect(specsRow()).toHaveTextContent("none");
    expect(screen.queryAllByTestId("trace-spec-read")).toHaveLength(0);
    expect(screen.queryAllByTestId("trace-spec-skipped")).toHaveLength(0);
    // the rest of the drawer still renders
    expect(screen.getByText("2/2 passed")).toBeInTheDocument();
    openPromptAssembly();
    expect(screen.queryByText(BLOCK_LABEL)).not.toBeInTheDocument();
  });

  it("EC-24: a run that failed before the engine started (empty specs_read, specs_skipped null) says none", () => {
    currentTrace = { ...PRE_FEATURE_TRACE, specs_skipped: null };
    open();
    expect(specsRow()).toHaveTextContent("none");
  });
});

describe("Run Trace drawer — Project context block in Prompt assembly", () => {
  it("AC-48 / EC-11: label, total tokens, per-call note for 3 calls, full text after expand", () => {
    currentTrace = WITH_CONTEXT;
    open();
    openPromptAssembly();
    expect(screen.getByText(BLOCK_LABEL)).toBeInTheDocument();
    expect(screen.getByText("1,325 tokens")).toBeInTheDocument();
    expect(screen.getByText("sent with each of 3 calls")).toBeInTheDocument();

    const sentText = () =>
      screen.queryByText((_c, el) => el?.tagName === "PRE" && el.textContent === SPECS_TEXT);
    expect(sentText()).not.toBeInTheDocument();
    fireEvent.click(screen.getByText(BLOCK_LABEL));
    expect(sentText()).toBeInTheDocument();
  });

  it("AC-48: a single-call run has no per-call note; a trace without specs_tokens shows the block without a number", () => {
    currentTrace = {
      ...WITH_CONTEXT,
      tool_calls: [WITH_CONTEXT.tool_calls[0]!],
      prompt_assembly: { ...WITH_CONTEXT.prompt_assembly, specs_tokens: undefined },
    };
    open();
    openPromptAssembly();
    expect(screen.getByText(BLOCK_LABEL)).toBeInTheDocument();
    expect(screen.queryByText(/sent with each of/)).not.toBeInTheDocument();
    expect(screen.queryByText(/^[\d,]+ tokens$/)).not.toBeInTheDocument();
  });
});

describe("NFR-7 harness", () => {
  it("the strict provider fails a test on a missing message key", () => {
    const errorLog = vi.spyOn(console, "error").mockImplementation(() => {});
    function Probe() {
      const t = useTranslations("runs");
      return <span>{t("trace.config.noSuchKey")}</span>;
    }
    expect(() =>
      render(
        <StrictIntl messages={{ runs: { trace: { config: {} } } }}>
          <Probe />
        </StrictIntl>,
      ),
    ).toThrow(/noSuchKey/);
    errorLog.mockRestore();
  });
});
