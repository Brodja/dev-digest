import { describe, it, expect, afterEach, beforeEach, vi } from "vitest";
import { render, screen, cleanup, fireEvent, within } from "@testing-library/react";
import type { Risk } from "@devdigest/shared";
import brief from "../../../../../../../../../../messages/en/brief.json";
import { StrictIntl } from "@/test/strict-intl";
import { sentinel, sentinelMessages, unlocalizedText } from "@/test/sentinel-intl";

// RiskAreas reads the router (a file reference opens Files changed); with no app router `useRouter` throws.
const push = vi.fn();
let currentSearch = "";
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push }),
  usePathname: () => "/repos/r1/pulls/42",
  useSearchParams: () => new URLSearchParams(currentSearch),
}));

import { RiskAreas } from "./RiskAreas";

// Plan 011 H6 (AC-37), H15 (NFR-4, risks part), H17 (NFR-7): the Risk areas block.
const RISKS: Risk[] = [
  {
    kind: "security",
    title: "Secrets read from the environment",
    explanation: "A missing variable now throws at boot.",
    severity: "high",
    file_refs: ["src/config.ts", "src/env.ts"],
  },
  {
    kind: "behaviour",
    title: "Default port changed",
    explanation: "Clients on port 3000 stop connecting.",
    severity: "medium",
    file_refs: ["src/server.ts"],
  },
  {
    kind: "style",
    title: "Naming drift",
    explanation: "Two names for one setting.",
    severity: "low",
    file_refs: ["src/old.ts"],
  },
];

beforeEach(() => {
  push.mockReset();
  currentSearch = "";
});
afterEach(cleanup);

function renderRisks(risks: Risk[], pending = false, messages: Record<string, unknown> = { brief }) {
  return render(
    <StrictIntl messages={messages as never}>
      <div data-theme="dark">
        <RiskAreas risks={risks} pending={pending} />
      </div>
    </StrictIntl>,
  );
}

describe("RiskAreas", () => {
  it("AC-37: each risk shows its title, its file references and one icon coloured by its severity, in stored order", () => {
    renderRisks(RISKS);
    expect(screen.getByText("Risk areas")).toBeInTheDocument();

    const items = screen.getAllByRole("listitem");
    expect(items).toHaveLength(3);
    const expected = [
      { title: "Secrets read from the environment", paths: ["src/config.ts", "src/env.ts"], severity: "high", color: "var(--crit)" },
      { title: "Default port changed", paths: ["src/server.ts"], severity: "medium", color: "var(--warn)" },
      { title: "Naming drift", paths: ["src/old.ts"], severity: "low", color: "var(--text-muted)" },
    ];
    expected.forEach((want, i) => {
      const item = items[i]!;
      expect(within(item).getByText(want.title)).toBeInTheDocument();
      for (const path of want.paths) expect(within(item).getByText(path)).toBeInTheDocument();
      const icons = within(item).getAllByRole("img");
      expect(icons).toHaveLength(1);
      expect(icons[0]).toHaveAttribute("data-severity", want.severity);
      expect(icons[0]!.style.color).toBe(want.color);
    });
    // the colours of the three severities are three different ones
    const colors = screen.getAllByRole("img").map((icon) => icon.style.color);
    expect(new Set(colors).size).toBe(3);
    // the icon names the severity for a screen reader
    expect(screen.getByRole("img", { name: "High severity" })).toHaveAttribute("data-severity", "high");
    expect(screen.getByRole("img", { name: "Medium severity" })).toHaveAttribute("data-severity", "medium");
    expect(screen.getByRole("img", { name: "Low severity" })).toHaveAttribute("data-severity", "low");
  });

  it("AC-37 / EC-17: no risks shows the empty text and no list", () => {
    renderRisks([]);
    expect(screen.getByText("No notable risks flagged.")).toBeInTheDocument();
    expect(screen.queryByRole("list")).not.toBeInTheDocument();
    expect(screen.queryByRole("img")).not.toBeInTheDocument();
  });

  it("AC-33: while a generation is pending a skeleton replaces the list and the empty text", () => {
    renderRisks(RISKS, true);
    expect(screen.getByLabelText("Loading the risk areas")).toBeInTheDocument();
    expect(screen.queryByText("Default port changed")).not.toBeInTheDocument();

    cleanup();
    renderRisks([], true);
    expect(screen.getByLabelText("Loading the risk areas")).toBeInTheDocument();
    expect(screen.queryByText("No notable risks flagged.")).not.toBeInTheDocument();
  });

  it("NFR-4: a title, an explanation and a path with HTML or Markdown render as literal text", () => {
    const html = "<img src=x onerror=alert(1)>";
    renderRisks([
      {
        kind: "security",
        title: html,
        explanation: "**bold** and <strong>strong</strong>",
        severity: "high",
        file_refs: [`src/${html}.ts`],
      },
    ]);
    expect(screen.getByText(html)).toBeInTheDocument();
    // the explanation stays hidden until its toggle is clicked (AC-53)
    fireEvent.click(screen.getByRole("button", { name: html }));
    expect(screen.getByText("**bold** and <strong>strong</strong>")).toBeInTheDocument();
    expect(screen.getByText(`src/${html}.ts`)).toBeInTheDocument();
    expect(document.querySelector("img")).toBeNull();
    expect(document.querySelector("strong")).toBeNull();
    expect(document.querySelector("[onerror]")).toBeNull();
  });
});

// Plan 013 H3, H4, H5, H6, H7: a risk expands on its toggle, and its file references open Files changed.
describe("RiskAreas — expand a risk (AC-53)", () => {
  it("every explanation is hidden at first; the toggle shows it with aria-expanded true, the same toggle hides it again", () => {
    renderRisks(RISKS);
    for (const risk of RISKS) {
      expect(screen.queryByText(risk.explanation)).not.toBeInTheDocument();
      expect(screen.getByRole("button", { name: risk.title })).toHaveAttribute("aria-expanded", "false");
    }

    const toggle = screen.getByRole("button", { name: "Default port changed" });
    fireEvent.click(toggle);
    expect(screen.getByText("Clients on port 3000 stop connecting.")).toBeVisible();
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    // only that risk opened
    expect(screen.queryByText("A missing variable now throws at boot.")).not.toBeInTheDocument();
    expect(screen.queryByText("Two names for one setting.")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Naming drift" })).toHaveAttribute("aria-expanded", "false");

    fireEvent.click(toggle);
    expect(screen.queryByText("Clients on port 3000 stop connecting.")).not.toBeInTheDocument();
    expect(toggle).toHaveAttribute("aria-expanded", "false");
  });

  it("two risks can be open at once, and each closes on its own toggle", () => {
    renderRisks(RISKS);
    fireEvent.click(screen.getByRole("button", { name: "Secrets read from the environment" }));
    fireEvent.click(screen.getByRole("button", { name: "Naming drift" }));
    expect(screen.getByText("A missing variable now throws at boot.")).toBeInTheDocument();
    expect(screen.getByText("Two names for one setting.")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Secrets read from the environment" }));
    expect(screen.queryByText("A missing variable now throws at boot.")).not.toBeInTheDocument();
    expect(screen.getByText("Two names for one setting.")).toBeInTheDocument();
  });

  it("an open risk stays open while the list re-renders with the same risks", () => {
    const view = renderRisks(RISKS);
    fireEvent.click(screen.getByRole("button", { name: "Default port changed" }));
    view.rerender(
      <StrictIntl messages={{ brief }}>
        <div data-theme="dark">
          <RiskAreas risks={[...RISKS]} pending={false} />
        </div>
      </StrictIntl>,
    );
    expect(screen.getByText("Clients on port 3000 stop connecting.")).toBeInTheDocument();
  });
});

describe("RiskAreas — open a file reference (AC-54)", () => {
  it("a click on a reference switches to Files changed: tab=diff and file=<path>, nothing else, pushed once", () => {
    renderRisks(RISKS);
    fireEvent.click(screen.getByRole("button", { name: "src/server.ts" }));
    expect(push).toHaveBeenCalledTimes(1);
    expect(push).toHaveBeenCalledWith("/repos/r1/pulls/42?tab=diff&file=src%2Fserver.ts");
    // opening a file does not open or close the risk's explanation
    expect(screen.getByRole("button", { name: "Default port changed" })).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByText("Clients on port 3000 stop connecting.")).not.toBeInTheDocument();
  });

  it("each of a risk's references opens its own file", () => {
    renderRisks(RISKS);
    fireEvent.click(screen.getByRole("button", { name: "src/config.ts" }));
    fireEvent.click(screen.getByRole("button", { name: "src/env.ts" }));
    expect(push.mock.calls.map((c) => c[0])).toEqual([
      "/repos/r1/pulls/42?tab=diff&file=src%2Fconfig.ts",
      "/repos/r1/pulls/42?tab=diff&file=src%2Fenv.ts",
    ]);
  });

  it("no line is sent, even when the current URL already has line=12 (a Review focus click left it)", () => {
    currentSearch = "line=12";
    renderRisks(RISKS);
    fireEvent.click(screen.getByRole("button", { name: "src/server.ts" }));
    expect(push).toHaveBeenCalledTimes(1);
    expect(push).toHaveBeenCalledWith("/repos/r1/pulls/42?tab=diff&file=src%2Fserver.ts");
    expect(String(push.mock.calls[0]![0])).not.toContain("line");
  });

  it("other parameters stay; tab and file replace their old values and line goes", () => {
    currentSearch = "trace=run-9&tab=overview&file=old.ts&line=3";
    renderRisks(RISKS);
    fireEvent.click(screen.getByRole("button", { name: "src/server.ts" }));
    expect(push).toHaveBeenCalledTimes(1);
    const url = new URL(String(push.mock.calls[0]![0]), "http://x.test");
    expect(url.pathname).toBe("/repos/r1/pulls/42");
    expect([...url.searchParams.entries()].sort()).toEqual([
      ["file", "src/server.ts"],
      ["tab", "diff"],
      ["trace", "run-9"],
    ]);
  });
});

describe("RiskAreas — keyboard and accessible names (NFR-8)", () => {
  it("every risk has a toggle named by its title and every reference a button named by its path; they are the only buttons", () => {
    renderRisks(RISKS);
    for (const risk of RISKS) {
      expect(screen.getByRole("button", { name: risk.title })).toBeInTheDocument();
      for (const path of risk.file_refs) expect(screen.getByRole("button", { name: path })).toBeInTheDocument();
    }
    const buttons = screen.getAllByRole("button");
    expect(buttons).toHaveLength(RISKS.length + RISKS.reduce((n, r) => n + r.file_refs.length, 0));
    // native buttons that Tab reaches: a browser clicks them on Enter and Space
    for (const b of buttons) {
      expect(b.tagName).toBe("BUTTON");
      expect(b).toHaveAttribute("type", "button");
      expect(b).toBeEnabled();
      expect(b.tabIndex).toBeGreaterThanOrEqual(0);
    }
  });

  // jsdom does not turn a keydown Enter on a native <button> into a click, a browser does. So the component must not
  // handle keydown itself (a browser would then act twice) and nothing may swallow it (client/INSIGHTS.md 2026-12-05).
  it("Enter on the toggle and on a reference is left to the browser: keydown is not swallowed and changes nothing, the click that follows acts once", () => {
    renderRisks(RISKS);

    const toggle = screen.getByRole("button", { name: "Default port changed" });
    toggle.focus();
    expect(toggle).toHaveFocus();
    expect(fireEvent.keyDown(toggle, { key: "Enter", code: "Enter" })).toBe(true);
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText("Clients on port 3000 stop connecting.")).toBeInTheDocument();

    const ref = screen.getByRole("button", { name: "src/server.ts" });
    ref.focus();
    expect(ref).toHaveFocus();
    expect(fireEvent.keyDown(ref, { key: "Enter", code: "Enter" })).toBe(true);
    expect(push).not.toHaveBeenCalled();
    fireEvent.click(ref);
    expect(push).toHaveBeenCalledTimes(1);
    expect(push).toHaveBeenCalledWith("/repos/r1/pulls/42?tab=diff&file=src%2Fserver.ts");
  });
});

describe("RiskAreas — plain text and strings (NFR-4, NFR-7)", () => {
  it("an expanded explanation with HTML or Markdown, and a file path with HTML, render as literal text and the path still opens that file", () => {
    const html = "<img src=x onerror=alert(1)>";
    renderRisks([{ kind: "security", title: "T", explanation: `${html} **bold**`, severity: "high", file_refs: [`src/${html}.ts`] }]);
    fireEvent.click(screen.getByRole("button", { name: "T" }));
    expect(screen.getByText(`${html} **bold**`)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: `src/${html}.ts` }));
    expect(new URL(String(push.mock.calls[0]![0]), "http://x.test").searchParams.get("file")).toBe(`src/${html}.ts`);
    expect(document.querySelector("img")).toBeNull();
    expect(document.querySelector("strong")).toBeNull();
    expect(document.querySelector("[onerror]")).toBeNull();
  });

  it("every UI string and accessible name of an expanded risk comes from the message file; only the model's titles, explanations and paths are data", () => {
    const { container } = renderRisks(RISKS, false, sentinelMessages({ brief }));
    for (const risk of RISKS) fireEvent.click(screen.getByRole("button", { name: risk.title }));
    expect(screen.getByText(sentinel("brief", "risks.title"))).toBeInTheDocument();
    expect(screen.getByRole("img", { name: sentinel("brief", "risks.severity.high") })).toBeInTheDocument();

    const data = RISKS.flatMap((r) => [r.title, r.explanation, ...r.file_refs]);
    expect(unlocalizedText(container, data)).toEqual([]);

    // the empty state and the skeleton too
    cleanup();
    const empty = renderRisks([], false, sentinelMessages({ brief }));
    expect(screen.getByText(sentinel("brief", "noRisks"))).toBeInTheDocument();
    expect(unlocalizedText(empty.container)).toEqual([]);
    cleanup();
    const loading = renderRisks(RISKS, true, sentinelMessages({ brief }));
    expect(screen.getByLabelText(sentinel("brief", "risks.loading"))).toBeInTheDocument();
    expect(unlocalizedText(loading.container)).toEqual([]);
  });
});
