import React from "react";
import { describe, it, expect, afterEach, beforeEach, vi } from "vitest";
import { render, screen, cleanup, fireEvent } from "@testing-library/react";
import type { PrFile, Risk, SmartDiff } from "@devdigest/shared";
import shell from "../../../../../../../../messages/en/shell.json";
import prReview from "../../../../../../../../messages/en/prReview.json";
import brief from "../../../../../../../../messages/en/brief.json";
import { StrictIntl } from "@/test/strict-intl";

// Plan 013 H4 (AC-54, EC-26, EC-22): a click on a risk's file reference, followed through the URL it pushes into
// Files changed. The page passes the `file` / `line` URL parameters to DiffTab as they are, so the test reads
// them from the pushed URL and renders DiffTab with them. A blast-radius-only file is no changed file: AC-49.
const push = vi.fn();
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push }),
  usePathname: () => "/repos/r1/pulls/42",
  useSearchParams: () => new URLSearchParams("line=12"),
}));
const hooks = vi.hoisted(() => ({
  usePrComments: vi.fn(),
  useCreatePrComment: vi.fn(),
  usePrReviews: vi.fn(),
  useFindingAction: vi.fn(),
}));
vi.mock("@/lib/hooks/reviews", () => hooks);
vi.mock("@/lib/hooks/smart-diff", () => ({
  useSmartDiff: () => ({ data: SMART, isLoading: false, isError: false, refetch: vi.fn() }),
}));

import { RiskAreas } from "../OverviewTab/_components/RiskAreas";
import { DiffTab } from "./DiffTab";

const scroll = vi.fn();

beforeEach(() => {
  push.mockReset();
  scroll.mockReset();
  Object.defineProperty(Element.prototype, "scrollIntoView", { configurable: true, writable: true, value: scroll });
  hooks.usePrComments.mockReturnValue({ data: [] });
  hooks.usePrReviews.mockReturnValue({ data: [] });
  hooks.useCreatePrComment.mockReturnValue({ isPending: false, mutateAsync: vi.fn() });
  hooks.useFindingAction.mockReturnValue({ isPending: false, mutate: vi.fn(), variables: undefined });
});
afterEach(() => {
  cleanup();
  Reflect.deleteProperty(Element.prototype, "scrollIntoView");
});

const CORE = "src/core.ts";
const BLAST_ONLY = "src/api/public/index.ts";
const FILES: PrFile[] = [{ path: CORE, additions: 2, deletions: 0, patch: "@@ -1,1 +1,3 @@\n core 1\n+core 2\n+core 3" }];
const SMART = {
  groups: [{ role: "core", files: [{ path: CORE, pseudocode_summary: null, additions: 2, deletions: 0, finding_lines: [] }] }],
  split_suggestion: { too_big: false, total_lines: 2, proposed_splits: [] },
} as unknown as SmartDiff;

const risk = (file_refs: string[]): Risk[] => [{ kind: "behaviour", title: "Public API moved", explanation: "Callers break.", severity: "high", file_refs }];

/** Click the reference in RiskAreas, then open Files changed with the `file` / `line` of the URL it pushed. */
function followRef(path: string, refs: string[] = [CORE, BLAST_ONLY]) {
  const risks = render(
    <StrictIntl messages={{ brief }}>
      <RiskAreas risks={risk(refs)} pending={false} />
    </StrictIntl>,
  );
  fireEvent.click(screen.getByRole("button", { name: path }));
  expect(push).toHaveBeenCalledTimes(1);
  const url = new URL(String(push.mock.calls[0]![0]), "http://x.test");
  risks.unmount();
  const focusFile = url.searchParams.get("file");
  const focusLine = url.searchParams.get("line");
  const view = render(
    <StrictIntl messages={{ shell, prReview, brief }}>
      <DiffTab prId="pr1" filesCount={FILES.length} files={FILES} focusFile={focusFile} focusLine={focusLine} />
    </StrictIntl>,
  );
  return { url, focusFile, focusLine, ...view };
}

describe("a risk's file reference opens Files changed (AC-54)", () => {
  it("a file that is only in the blast radius: tab=diff, file=<path>, no line even from line=12, and the AC-49 notice above the diff", () => {
    const { url, focusLine } = followRef(BLAST_ONLY);
    expect(url.searchParams.get("tab")).toBe("diff");
    expect(url.searchParams.get("file")).toBe(BLAST_ONLY);
    expect(focusLine).toBeNull();
    expect(url.search).not.toContain("line");

    const notice = screen.getByText(`File not in this PR's diff: ${BLAST_ONLY}`);
    // the diff is shown as usual below it
    expect(notice.compareDocumentPosition(screen.getByText(CORE)) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getByText("core 1")).toBeInTheDocument();
    expect(scroll).not.toHaveBeenCalled();
  });

  it("a changed file: no notice, and Files changed scrolls to the file's card (AC-46)", () => {
    const { url, focusLine } = followRef(CORE);
    expect(url.searchParams.get("file")).toBe(CORE);
    expect(focusLine).toBeNull();
    expect(screen.queryByText(/File not in this PR's diff/)).not.toBeInTheDocument();
    expect(screen.getByText("core 1")).toBeInTheDocument();
    expect(scroll).toHaveBeenCalled();
    expect((scroll.mock.contexts as Element[]).some((el) => el.contains(screen.getByText(CORE)))).toBe(true);
  });

  it("a blast-only path with markup travels through the URL and shows as plain text in the notice (EC-22)", () => {
    const payload = "src/<b>bold</b><img src=x onerror=alert(1)>.ts";
    const { container } = followRef(payload, [payload]);
    expect(screen.getByText(`File not in this PR's diff: ${payload}`)).toBeInTheDocument();
    expect(container.querySelector("b")).toBeNull();
    expect(container.querySelector("img")).toBeNull();
    expect(container.querySelector("[onerror]")).toBeNull();
  });
});
