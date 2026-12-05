import React from "react";
import { describe, it, expect, afterEach, beforeEach, vi } from "vitest";
import { render, screen, cleanup, act } from "@testing-library/react";
import type { PrFile } from "@devdigest/shared";
import shell from "../../../../messages/en/shell.json";
import brief from "../../../../messages/en/brief.json";
import { StrictIntl } from "@/test/strict-intl";
import { FileCard } from "./FileCard";

// Plan 012 H12, H13, H14, H17 (FileCard part): the deep-link `focusLine` of a file card — opens the
// card, scrolls to the card or to the line, highlights the line for 2 s, notes a line that is not rendered.
// jsdom has no scrollIntoView: it is stubbed on the prototype, and the element it was called on is read
// from `mock.contexts`.

const scroll = vi.fn();

beforeEach(() => {
  scroll.mockReset();
  Object.defineProperty(Element.prototype, "scrollIntoView", { configurable: true, writable: true, value: scroll });
  vi.useFakeTimers();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  Reflect.deleteProperty(Element.prototype, "scrollIntoView");
});

/** A hunk whose new side covers lines `from..to`: every third row is an addition, the rest is context. */
function hunk(from: number, to: number): string {
  const n = to - from + 1;
  const rows = Array.from({ length: n }, (_, i) => `${i % 3 === 1 ? "+" : " "}row ${from + i}`);
  const context = rows.filter((r) => r.startsWith(" ")).length;
  return [`@@ -${from},${context} +${from},${n} @@`, ...rows].join("\n");
}

const PATH = "pnpm-lock.yaml";
// More than AUTO_EXPAND_MAX_LINES (200) changed lines: the card starts closed.
const big = (patch: string | null): PrFile => ({ path: PATH, additions: 250, deletions: 0, patch });
const WIDE = big([hunk(10, 15), hunk(40, 52), hunk(58, 66)].join("\n"));

function renderCard(file: PrFile, focusLine?: number | null, messages: Record<string, unknown> = { shell, brief }) {
  return render(
    <StrictIntl messages={messages as never}>
      <FileCard file={file} focusLine={focusLine} />
    </StrictIntl>,
  );
}

/** A line row's text is gutter number + sign + code; its name is the code (`row 61`). */
const rowName = (el: Element) => /row \d+/.exec(el.textContent ?? "")?.[0] ?? "";

/** Elements scrollIntoView was called on, named by what they hold: the whole card or one line row. */
function scrolledTo(): string[] {
  const pathEl = screen.queryByText(PATH);
  return (scroll.mock.contexts as Element[]).map((el) => (pathEl && el.contains(pathEl) ? "card" : rowName(el)));
}

/** Text of the line rows that carry the focus outline. */
function highlightedRows(container: HTMLElement): string[] {
  return Array.from(container.querySelectorAll<HTMLElement>("div"))
    .filter((d) => d.style.outline !== "")
    .map(rowName);
}

const outsideNote = () => screen.queryByText(/is outside the changed lines/);

describe("FileCard deep link (focusLine)", () => {
  it("AC-46: a card that starts closed opens and scrolls into view when focused without a line or with line 0", () => {
    // control: no focus, a large file starts closed and nothing scrolls
    const { unmount } = renderCard(WIDE);
    expect(screen.getByText(PATH)).toBeInTheDocument();
    expect(screen.queryByText("row 10")).not.toBeInTheDocument();
    expect(scroll).not.toHaveBeenCalled();
    unmount();

    for (const focusLine of [null, 0]) {
      scroll.mockClear();
      const { container, unmount: done } = renderCard(WIDE, focusLine);
      expect(screen.getByText("row 10")).toBeInTheDocument();
      expect(screen.getByText("row 66")).toBeInTheDocument();
      expect(scrolledTo()).toEqual(["card"]);
      // with no line (or 0) it stops there: no outside note, no highlight
      expect(outsideNote()).not.toBeInTheDocument();
      expect(highlightedRows(container)).toEqual([]);
      done();
    }
  });

  it("EC-14: a pure deletion or a file with no patch opens on line 0 and scrolls to the card", () => {
    const deletion = big("@@ -3,2 +3,0 @@\n-gone one\n-gone two");
    const { unmount } = renderCard(deletion, 0);
    expect(screen.getByText("gone one")).toBeInTheDocument();
    expect(scrolledTo()).toEqual(["card"]);
    expect(outsideNote()).not.toBeInTheDocument();
    unmount();

    scroll.mockClear();
    renderCard(big(null), 0);
    expect(screen.getByText(/No diff text available/)).toBeInTheDocument();
    expect(scrolledTo()).toEqual(["card"]);
    expect(outsideNote()).not.toBeInTheDocument();
  });

  it("AC-47: a rendered line is scrolled to and highlighted, then the highlight clears after 2 s", () => {
    const { container } = renderCard(WIDE, 61);

    // scrolling is requested for line 61 (its row), the card opened, nothing says "outside"
    expect(screen.getByText("row 61")).toBeInTheDocument();
    expect(scrolledTo()).toContain("row 61");
    expect(outsideNote()).not.toBeInTheDocument();

    // exactly that row is highlighted
    expect(highlightedRows(container)).toEqual(["row 61"]);

    // still highlighted just before 2 s, cleared at 2 s
    act(() => {
      vi.advanceTimersByTime(1999);
    });
    expect(highlightedRows(container)).toEqual(["row 61"]);
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(highlightedRows(container)).toEqual([]);
    // the line stays shown, only the highlight went
    expect(screen.getByText("row 61")).toBeInTheDocument();
  });

  it("AC-47: the first and last rendered lines of a hunk count as rendered", () => {
    for (const [line, text] of [
      [10, "row 10"],
      [15, "row 15"],
      [40, "row 40"],
      [52, "row 52"],
    ] as const) {
      scroll.mockClear();
      const { container, unmount } = renderCard(WIDE, line);
      expect(highlightedRows(container)).toEqual([text]);
      expect(scrolledTo()).toContain(text);
      expect(outsideNote()).not.toBeInTheDocument();
      unmount();
    }
  });

  it("AC-48: a line outside the rendered hunks (10-15 and 40-52) scrolls to the card and shows the note", () => {
    for (const line of [30, 9, 16, 39, 53]) {
      scroll.mockClear();
      const { container, unmount } = renderCard(WIDE, line);
      // the card is open and in view; no line is scrolled to or highlighted
      expect(screen.getByText("row 10")).toBeInTheDocument();
      expect(scrolledTo()).toEqual(["card"]);
      expect(highlightedRows(container)).toEqual([]);
      expect(screen.getByText(`Line ${line} is outside the changed lines`)).toBeInTheDocument();
      unmount();
    }

    // the note belongs to a line that is not rendered: a file with no patch has none
    scroll.mockClear();
    renderCard(big(null), 5);
    expect(scrolledTo()).toEqual(["card"]);
    expect(screen.getByText("Line 5 is outside the changed lines")).toBeInTheDocument();
  });

  it("U-7: only the focused card reacts - a card without focusLine stays closed and silent", () => {
    renderCard(WIDE, undefined);
    expect(screen.queryByText("row 10")).not.toBeInTheDocument();
    expect(outsideNote()).not.toBeInTheDocument();
    expect(scroll).not.toHaveBeenCalled();
    act(() => {
      vi.advanceTimersByTime(5000);
    });
    expect(scroll).not.toHaveBeenCalled();
  });
});

describe("FileCard deep link strings (NFR-7)", () => {
  it("the 'outside' note comes from the brief message file: a changed catalog changes the text", () => {
    const messages = {
      shell,
      brief: { ...brief, focus: { ...brief.focus, lineOutside: "Zeile {line} liegt ausserhalb" } },
    };
    renderCard(WIDE, 30, messages);
    expect(screen.getByText("Zeile 30 liegt ausserhalb")).toBeInTheDocument();
    expect(screen.queryByText("Line 30 is outside the changed lines")).not.toBeInTheDocument();
  });

  it("the note needs the brief namespace: a provider without it fails the render (strict provider)", () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      expect(() => renderCard(WIDE, 30, { shell })).toThrow();
    } finally {
      spy.mockRestore();
    }
  });
});
