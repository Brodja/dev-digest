import React from "react";
import { describe, it, expect, afterEach, beforeEach, vi } from "vitest";
import { render, screen, cleanup, fireEvent } from "@testing-library/react";
import type { PrFile, SmartDiff } from "@devdigest/shared";
import shell from "../../../../../../../../messages/en/shell.json";
import prReview from "../../../../../../../../messages/en/prReview.json";
import brief from "../../../../../../../../messages/en/brief.json";
import { StrictIntl } from "@/test/strict-intl";

// Plan 012 H12 (also after a reload), H13, H14, H15 (U-7), H16, H17 (DiffTab part): Files changed opened
// with the `file` / `line` URL parameters, from the DiffTab down to the file card. jsdom has no
// scrollIntoView: it is stubbed on the prototype and the element it was called on is read from `mock.contexts`.
const hooks = vi.hoisted(() => ({
  usePrComments: vi.fn(),
  useCreatePrComment: vi.fn(),
  usePrReviews: vi.fn(),
  useFindingAction: vi.fn(),
}));
vi.mock("@/lib/hooks/reviews", () => hooks);
const smartState = vi.hoisted(() => ({ data: undefined as unknown }));
vi.mock("@/lib/hooks/smart-diff", () => ({
  useSmartDiff: () => ({ data: smartState.data, isLoading: false, isError: false, refetch: vi.fn() }),
}));

import { DiffTab } from "./DiffTab";

const scroll = vi.fn();

beforeEach(() => {
  scroll.mockReset();
  Object.defineProperty(Element.prototype, "scrollIntoView", { configurable: true, writable: true, value: scroll });
  hooks.usePrComments.mockReturnValue({ data: [] });
  hooks.usePrReviews.mockReturnValue({ data: [] });
  hooks.useCreatePrComment.mockReturnValue({ isPending: false, mutateAsync: vi.fn() });
  hooks.useFindingAction.mockReturnValue({ isPending: false, mutate: vi.fn(), variables: undefined });
  smartState.data = SMART;
});
afterEach(() => {
  cleanup();
  Reflect.deleteProperty(Element.prototype, "scrollIntoView");
});

/** A hunk whose new side covers lines `from..to`: every third row is an addition, the rest is context. */
function hunk(label: string, from: number, to: number): string {
  const n = to - from + 1;
  const rows = Array.from({ length: n }, (_, i) => `${i % 3 === 1 ? "+" : " "}${label} ${from + i}`);
  const context = rows.filter((r) => r.startsWith(" ")).length;
  return [`@@ -${from},${context} +${from},${n} @@`, ...rows].join("\n");
}

const LOCK = "pnpm-lock.yaml";
const CORE = "src/core.ts";
const FILES: PrFile[] = [
  { path: CORE, additions: 3, deletions: 0, patch: hunk("core", 1, 3) },
  // in the collapsed boilerplate group; 250 changed lines, so its card starts closed; hunks show 10-15, 40-52, 58-66
  { path: LOCK, additions: 250, deletions: 0, patch: [hunk("lock", 10, 15), hunk("lock", 40, 52), hunk("lock", 58, 66)].join("\n") },
];
const sf = (path: string) => ({ path, pseudocode_summary: null, additions: 1, deletions: 0, finding_lines: [] });
const SMART = {
  groups: [
    { role: "core", files: [sf(CORE)] },
    { role: "boilerplate", files: [sf(LOCK)] },
  ],
  split_suggestion: { too_big: false, total_lines: 253, proposed_splits: [] },
} as unknown as SmartDiff;

function renderTab(focusFile?: string | null, focusLine?: string | null, messages: Record<string, unknown> = { shell, prReview, brief }) {
  return render(
    <StrictIntl messages={messages as never}>
      <DiffTab prId="pr1" filesCount={FILES.length} files={FILES} focusFile={focusFile} focusLine={focusLine} />
    </StrictIntl>,
  );
}

/** A line row's text is gutter number + sign + code; its name is the code (`lock 61`). */
const rowName = (el: Element) => /lock \d+/.exec(el.textContent ?? "")?.[0] ?? "";

/** Elements scrollIntoView was called on: the lock file's whole card, or one of its line rows. */
function scrolledTo(): string[] {
  const pathEl = screen.queryByText(LOCK);
  return (scroll.mock.contexts as Element[]).map((el) => (pathEl && el.contains(pathEl) ? "card" : rowName(el)));
}

function highlightedRows(container: HTMLElement): string[] {
  return Array.from(container.querySelectorAll<HTMLElement>("div"))
    .filter((d) => d.style.outline !== "")
    .map(rowName);
}

const outsideNote = () => screen.queryByText(/is outside the changed lines/);
const notInDiffNotice = () => screen.queryByText(/File not in this PR's diff/);

/** What a user sees of the lock file after Files changed opened. */
function observe(container: HTMLElement) {
  return {
    groupOpen: !!screen.queryByText(LOCK),
    cardOpen: !!screen.queryByText("lock 10"),
    scrolledTo: scrolledTo(),
    outsideNote: !!outsideNote(),
    highlighted: highlightedRows(container),
  };
}

describe("DiffTab deep link (file, line)", () => {
  it("AC-46: a file in the collapsed boilerplate group opens its group and its card and scrolls to the card - also on a reload", () => {
    // control: no parameters - the group is collapsed, nothing scrolls
    const control = renderTab();
    expect(screen.getByText("Boilerplate")).toBeInTheDocument();
    expect(observe(control.container)).toEqual({
      groupOpen: false,
      cardOpen: false,
      scrolledTo: [],
      outsideNote: false,
      highlighted: [],
    });
    control.unmount();

    // `line` absent and `line=0` both stop at the card
    for (const line of [null, "0"]) {
      scroll.mockClear();
      const view = renderTab(LOCK, line);
      const expected = { groupOpen: true, cardOpen: true, scrolledTo: ["card"], outsideNote: false, highlighted: [] };
      expect(observe(view.container)).toEqual(expected);
      view.unmount();

      // a reload with the same URL is a fresh mount: the same result
      scroll.mockClear();
      const reloaded = renderTab(LOCK, line);
      expect(observe(reloaded.container)).toEqual(expected);
      reloaded.unmount();
    }
  });

  it("AC-47 / AC-48: line=61 (rendered) scrolls to that line and highlights it; line=30 (not rendered) scrolls to the card with the note", () => {
    const rendered = renderTab(LOCK, "61");
    expect(observe(rendered.container)).toEqual({
      groupOpen: true,
      cardOpen: true,
      scrolledTo: expect.arrayContaining(["lock 61"]),
      outsideNote: false,
      highlighted: ["lock 61"],
    });
    rendered.unmount();

    scroll.mockClear();
    const outside = renderTab(LOCK, "30");
    expect(observe(outside.container)).toEqual({
      groupOpen: true,
      cardOpen: true,
      scrolledTo: ["card"],
      outsideNote: true,
      highlighted: [],
    });
    expect(screen.getByText("Line 30 is outside the changed lines")).toBeInTheDocument();
  });

  it("AC-47 / AC-48: the same holds in Original order, where the cards are not in groups", () => {
    const view = renderTab(LOCK, "61");
    fireEvent.click(screen.getByRole("button", { name: "Original order" }));
    // the cards of a fresh DiffViewer see the focus again: both files are listed, the lock card is open
    expect(screen.getByText(CORE)).toBeInTheDocument();
    expect(screen.getByText("lock 61")).toBeInTheDocument();
    expect(highlightedRows(view.container)).toEqual(["lock 61"]);
    expect(scrolledTo()).toContain("lock 61");
  });

  it("AC-50: a line that is not a whole number of 0 or more gives the same result as no line", () => {
    const absent = renderTab(LOCK, null);
    const baseline = observe(absent.container);
    // not vacuous: the baseline is the 'stop at the card' result
    expect(baseline).toEqual({ groupOpen: true, cardOpen: true, scrolledTo: ["card"], outsideNote: false, highlighted: [] });
    absent.unmount();

    for (const bad of ["abc", "-3", "1e9x"]) {
      scroll.mockClear();
      const view = renderTab(LOCK, bad);
      expect(observe(view.container), `line=${bad}`).toEqual(baseline);
      view.unmount();
    }
  });
});

describe("DiffTab notice for a file that the PR does not change (AC-49, U-7)", () => {
  it("shows 'File not in this PR's diff: <path>' above the diff, and the diff as usual", () => {
    const missing = "src/api/public/index.ts";
    renderTab(missing, "12");

    const notice = screen.getByText(`File not in this PR's diff: ${missing}`);
    // above the diff: it comes before the first file of the diff in the page
    expect(notice.compareDocumentPosition(screen.getByText(CORE)) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // the diff as usual: the open core group lists its file, the boilerplate group stays collapsed, nothing scrolls or highlights
    expect(screen.getByText("core 1")).toBeInTheDocument();
    expect(screen.queryByText(LOCK)).not.toBeInTheDocument();
    expect(scroll).not.toHaveBeenCalled();
    expect(outsideNote()).not.toBeInTheDocument();

    // it stays in Original order too
    fireEvent.click(screen.getByRole("button", { name: "Original order" }));
    expect(screen.getByText(`File not in this PR's diff: ${missing}`)).toBeInTheDocument();
    expect(screen.getByText(LOCK)).toBeInTheDocument();
  });

  it("the path is shown as plain text: markup in the parameter is not rendered", () => {
    for (const payload of ["<b>bold</b>.ts", "<img src=x onerror=alert(1)>"]) {
      const { container, unmount } = renderTab(payload, null);
      expect(screen.getByText(`File not in this PR's diff: ${payload}`)).toBeInTheDocument();
      expect(container.querySelector("b")).toBeNull();
      expect(container.querySelector("img")).toBeNull();
      unmount();
    }
  });

  it("a changed file or no file at all shows no notice; the match is on the whole path", () => {
    const known = renderTab(LOCK, null);
    expect(notInDiffNotice()).not.toBeInTheDocument();
    known.unmount();

    const none = renderTab(null, null);
    expect(notInDiffNotice()).not.toBeInTheDocument();
    none.unmount();

    // `core.ts` is only a part of the changed `src/core.ts`
    renderTab("core.ts", null);
    expect(screen.getByText("File not in this PR's diff: core.ts")).toBeInTheDocument();
  });
});

describe("DiffTab deep link strings (NFR-7)", () => {
  it("the notice and the outside note come from the brief message file: a changed catalog changes both", () => {
    const messages = {
      shell,
      prReview,
      brief: {
        ...brief,
        focus: { ...brief.focus, notInDiff: "Datei fehlt: {path}", lineOutside: "Zeile {line} liegt ausserhalb" },
      },
    };
    const notice = renderTab("nope.ts", null, messages);
    expect(screen.getByText("Datei fehlt: nope.ts")).toBeInTheDocument();
    expect(notInDiffNotice()).not.toBeInTheDocument();
    notice.unmount();

    renderTab(LOCK, "30", messages);
    expect(screen.getByText("Zeile 30 liegt ausserhalb")).toBeInTheDocument();
  });

  it("both strings need the brief namespace: a provider without it fails the render (strict provider)", () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      expect(() => renderTab("nope.ts", null, { shell, prReview })).toThrow();
      cleanup();
      expect(() => renderTab(LOCK, "30", { shell, prReview })).toThrow();
    } finally {
      spy.mockRestore();
    }
  });
});
