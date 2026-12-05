import { describe, it, expect, afterEach, beforeEach, vi } from "vitest";
import { render, screen, cleanup, fireEvent, within } from "@testing-library/react";
import type { ReviewFocusItem } from "@devdigest/shared";
import brief from "../../../../../../../../../../messages/en/brief.json";
import { StrictIntl } from "@/test/strict-intl";

// Plan 011 H7, H14, H15 (focus part), H17, H18 (focus items): the Review focus block with next/navigation mocked.
const push = vi.fn();
let currentSearch = "";
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push }),
  usePathname: () => "/repos/r1/pulls/42",
  useSearchParams: () => new URLSearchParams(currentSearch),
}));

import { ReviewFocus } from "./ReviewFocus";

const ITEMS: ReviewFocusItem[] = [
  { file: "src/config.ts", line: 12, reason: "the new default lives here" },
  { file: "src/old.ts", line: 0, reason: "the whole file was rewritten" },
];

beforeEach(() => {
  push.mockReset();
  currentSearch = "";
});
afterEach(cleanup);

function renderFocus(items: ReviewFocusItem[], pending = false) {
  return render(
    <StrictIntl messages={{ brief }}>
      <div data-theme="dark">
        <ReviewFocus items={items} pending={pending} />
      </div>
    </StrictIntl>,
  );
}

describe("ReviewFocus", () => {
  it("AC-38 / NFR-8: the title carries the item count; each item is a button named file:line — reason (file — reason for line 0), in stored order", () => {
    renderFocus(ITEMS);
    expect(screen.getByText("Review focus — read these first")).toBeInTheDocument();
    expect(screen.getByText("2")).toBeInTheDocument();

    const buttons = screen.getAllByRole("button");
    expect(buttons.map((b) => b.textContent)).toEqual([
      "src/config.ts:12 — the new default lives here",
      "src/old.ts — the whole file was rewritten",
    ]);
    // the accessible name holds the file, and the line only when it is not 0
    expect(screen.getByRole("button", { name: /src\/config\.ts:12/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^src\/old\.ts — / })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /src\/old\.ts:0/ })).not.toBeInTheDocument();
    // a native button is what lets Enter activate it in a browser (jsdom does not turn a key into a click)
    for (const b of buttons) {
      expect(b.tagName).toBe("BUTTON");
      expect(b).toHaveAttribute("type", "button");
    }
    buttons[0]!.focus();
    expect(buttons[0]).toHaveFocus();
  });

  it("AC-38: no items shows the empty text and a count of 0", () => {
    renderFocus([]);
    expect(screen.getByText("No review focus items remain.")).toBeInTheDocument();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
    expect(screen.getByText("0")).toBeInTheDocument();
  });

  it("AC-33: while a generation is pending a skeleton replaces the list and the empty text", () => {
    renderFocus(ITEMS, true);
    expect(screen.getByLabelText("Loading the review focus")).toBeInTheDocument();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();

    cleanup();
    renderFocus([], true);
    expect(screen.getByLabelText("Loading the review focus")).toBeInTheDocument();
    expect(screen.queryByText("No review focus items remain.")).not.toBeInTheDocument();
  });

  it("AC-45: a click pushes the Files changed URL once; line 0 is sent as line=0", () => {
    renderFocus(ITEMS);
    fireEvent.click(screen.getByRole("button", { name: /src\/config\.ts:12/ }));
    expect(push).toHaveBeenCalledTimes(1);
    expect(push).toHaveBeenCalledWith("/repos/r1/pulls/42?tab=diff&file=src%2Fconfig.ts&line=12");

    push.mockClear();
    fireEvent.click(screen.getByRole("button", { name: /^src\/old\.ts/ }));
    expect(push).toHaveBeenCalledTimes(1);
    expect(push).toHaveBeenCalledWith("/repos/r1/pulls/42?tab=diff&file=src%2Fold.ts&line=0");
  });

  it("AC-45: an existing other parameter is kept, and tab, file and line replace their old values", () => {
    currentSearch = "trace=run-9&tab=overview&file=old.ts&line=3";
    renderFocus(ITEMS);
    fireEvent.click(screen.getByRole("button", { name: /src\/config\.ts:12/ }));
    expect(push).toHaveBeenCalledTimes(1);
    const url = new URL(String(push.mock.calls[0]![0]), "http://x.test");
    expect(url.pathname).toBe("/repos/r1/pulls/42");
    expect([...url.searchParams.entries()].sort()).toEqual([
      ["file", "src/config.ts"],
      ["line", "12"],
      ["tab", "diff"],
      ["trace", "run-9"],
    ]);
    expect(url.search).toContain("file=src%2Fconfig.ts&line=12");
  });

  // H18 "Enter activates". jsdom does not turn a keydown on a native <button> into a click, a browser does. So the
  // component must NOT handle keydown itself (a browser would then push twice), and nothing may swallow it.
  // What jsdom can show: the item is a focusable native button, keydown Enter is not default-prevented and pushes
  // nothing, and the click a browser synthesizes after Enter (fireEvent.click) pushes exactly once.
  it("AC-45 / NFR-8: Enter on a focused item is left to the browser — keydown is not swallowed and pushes nothing, the click that follows pushes once", () => {
    renderFocus(ITEMS);
    const cases = [
      { name: /src\/config\.ts:12/, href: "/repos/r1/pulls/42?tab=diff&file=src%2Fconfig.ts&line=12" },
      { name: /^src\/old\.ts — /, href: "/repos/r1/pulls/42?tab=diff&file=src%2Fold.ts&line=0" },
    ];
    for (const { name, href } of cases) {
      push.mockClear();
      const button = screen.getByRole("button", { name });

      // a focusable native button: reachable by Tab, and a browser clicks it on Enter
      expect(button.tagName).toBe("BUTTON");
      expect(button).toHaveAttribute("type", "button");
      expect(button).toBeEnabled();
      expect(button.tabIndex).toBeGreaterThanOrEqual(0);
      button.focus();
      expect(button).toHaveFocus();

      // fireEvent returns false when a listener on the path (the button or any ancestor) called preventDefault
      expect(fireEvent.keyDown(button, { key: "Enter", code: "Enter" })).toBe(true);
      expect(fireEvent.keyDown(button, { key: "Enter" })).toBe(true);
      expect(push).not.toHaveBeenCalled();
      expect(button).toHaveFocus();

      // the click a browser synthesizes after Enter on the focused button: the single activation
      fireEvent.click(button);
      expect(push).toHaveBeenCalledTimes(1);
      expect(push).toHaveBeenCalledWith(href);
    }
  });

  it("NFR-4: a file and a reason with HTML or Markdown render as literal text", () => {
    const html = "<img src=x onerror=alert(1)>";
    renderFocus([{ file: `src/${html}.ts`, line: 4, reason: "**bold** <strong>x</strong>" }]);
    const button = screen.getByRole("button");
    expect(within(button).getByText(`src/${html}.ts:4 — **bold** <strong>x</strong>`)).toBeInTheDocument();
    expect(document.querySelector("img")).toBeNull();
    expect(document.querySelector("strong")).toBeNull();
    expect(document.querySelector("[onerror]")).toBeNull();
  });
});
