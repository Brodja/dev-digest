import { describe, it, expect, afterEach } from "vitest";
import { render, screen, cleanup, within } from "@testing-library/react";
import type { Risk } from "@devdigest/shared";
import brief from "../../../../../../../../../../messages/en/brief.json";
import { StrictIntl } from "@/test/strict-intl";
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

afterEach(cleanup);

function renderRisks(risks: Risk[], pending = false) {
  return render(
    <StrictIntl messages={{ brief }}>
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
    expect(screen.getByText("**bold** and <strong>strong</strong>")).toBeInTheDocument();
    expect(screen.getByText(`src/${html}.ts`)).toBeInTheDocument();
    expect(document.querySelector("img")).toBeNull();
    expect(document.querySelector("strong")).toBeNull();
    expect(document.querySelector("[onerror]")).toBeNull();
  });
});
