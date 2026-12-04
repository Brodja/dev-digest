import { describe, it, expect, afterEach } from "vitest";
import { render, screen, cleanup, within } from "@testing-library/react";
import type { TraceSpecRead, TraceSpecSkipped } from "@devdigest/shared";
import { StrictRunsIntl } from "@/test/strict-intl";
import { SpecsRead } from "./SpecsRead";

/**
 * Plan 008 H12 (AC-47), H18 (NFR-3, EC-24), H20 (NFR-7) — the "Specs read" row of the
 * trace drawer's Configuration section. Rendered under a provider that throws on any
 * i18n error, so a missing message key fails the test.
 */
const READ: TraceSpecRead[] = [
  { path: "specs/auth.md", type: "specs", tokens: 1240, via: "agent" },
  { path: "docs/guide/setup.md", type: "docs", tokens: 85, via: "skill:repo-conventions" },
];

afterEach(cleanup);

function mount(read: TraceSpecRead[], skipped?: TraceSpecSkipped[] | null) {
  return render(
    <StrictRunsIntl>
      <SpecsRead read={read} skipped={skipped} />
    </StrictRunsIntl>,
  );
}

describe("SpecsRead", () => {
  it("AC-47: 2 sent + 1 over_budget → both paths with tokens, in prompt order, and 1 reason badge", () => {
    mount(READ, [{ path: "docs/huge.md", reason: "over_budget" }]);

    const sent = screen.getAllByTestId("trace-spec-read");
    expect(sent).toHaveLength(2);
    expect(within(sent[0]!).getByText("specs/auth.md")).toBeInTheDocument();
    expect(sent[0]).toHaveTextContent(/1,240/);
    expect(within(sent[1]!).getByText("docs/guide/setup.md")).toBeInTheDocument();
    expect(sent[1]).toHaveTextContent(/85/);

    const skipped = screen.getAllByTestId("trace-spec-skipped");
    expect(skipped).toHaveLength(1);
    expect(within(skipped[0]!).getByText("docs/huge.md")).toBeInTheDocument();
    expect(skipped[0]).toHaveTextContent("over budget");
    // a skipped document carries no token count
    expect(skipped[0]).not.toHaveTextContent(/\d/);

    expect(screen.queryByText("none")).not.toBeInTheDocument();
  });

  it.each([
    ["missing", "missing"],
    ["unreadable", "unreadable"],
    ["too_large", "too large"],
    ["over_budget", "over budget"],
  ] as const)("AC-47: a %s document gets a badge naming its reason", (reason, badge) => {
    mount([], [{ path: "docs/x.md", reason }]);
    const row = screen.getByTestId("trace-spec-skipped");
    expect(within(row).getByText("docs/x.md")).toBeInTheDocument();
    expect(within(row).getByText(badge)).toBeInTheDocument();
    // only skipped documents → still a list, not "none"
    expect(screen.queryByText("none")).not.toBeInTheDocument();
    expect(screen.queryAllByTestId("trace-spec-read")).toHaveLength(0);
  });

  it("AC-47: only sent documents → paths with tokens, no badge", () => {
    mount(READ);
    expect(screen.getAllByTestId("trace-spec-read")).toHaveLength(2);
    expect(screen.queryAllByTestId("trace-spec-skipped")).toHaveLength(0);
    expect(screen.queryByText("none")).not.toBeInTheDocument();
  });

  const NOTHING_SKIPPED: [string, TraceSpecSkipped[] | null | undefined][] = [
    ["no specs_skipped key (pre-feature trace)", undefined],
    ["specs_skipped null", null],
    ["specs_skipped empty", []],
  ];
  it.each(NOTHING_SKIPPED)("AC-47 / NFR-3: nothing sent and %s → \"none\"", (_name, skipped) => {
    mount([], skipped);
    expect(screen.getByText("none")).toBeInTheDocument();
    expect(screen.queryAllByTestId("trace-spec-read")).toHaveLength(0);
    expect(screen.queryAllByTestId("trace-spec-skipped")).toHaveLength(0);
  });
});
