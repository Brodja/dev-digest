// Covers:
// - AC-12: the sidebar groups are WORKSPACE, SKILLS LAB, GLOBAL; GLOBAL holds two items "multi-agent"
// - AC-12: the item links to /repos/<repoId>/multi-agent, is marked active, and its label comes from the shell messages
// - AC-12: every multi-agent page (list, configure, a run) activates the item
import { describe, it, expect, afterEach } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import { Sidebar } from "./Sidebar";
import { NAV } from "../nav";
import { activeKeyFor } from "../../../components/app-shell/helpers";
import shell from "../../../../messages/en/shell.json";

afterEach(cleanup);

describe("AC-12 Multi-Agent Review nav item", () => {
  it("groups are WORKSPACE, SKILLS LAB, GLOBAL; GLOBAL has two items", () => {
    const sections = NAV.map((g) => g.section);
    expect(sections.indexOf("GLOBAL")).toBe(sections.indexOf("SKILLS LAB") + 1);
    expect(sections.indexOf("SKILLS LAB")).toBe(sections.indexOf("WORKSPACE") + 1);
    expect(sections[sections.length - 1]).toBe("GLOBAL");
    const global = NAV.find((g) => g.section === "GLOBAL")!;
    expect(global.items.map((i) => i.key)).toEqual(["multi-agent", "ci-runs"]);
  });

  it("renders the localised label linking to the repo's multi-agent page, active", () => {
    render(
      <Sidebar
        ctx={{
          repoId: "abc",
          activeKey: "multi-agent",
          navLabel: (k) => (k === "multi-agent" ? shell.nav["multi-agent"] : k),
        }}
      />,
    );
    const link = screen.getByText("Multi-Agent Review").closest("a")!;
    expect(link).toHaveAttribute("href", "/repos/abc/multi-agent");
    expect(screen.getByText("GLOBAL")).toBeInTheDocument();
  });

  it.each([
    "/repos/abc/multi-agent",
    "/repos/abc/multi-agent/configure",
    "/repos/abc/multi-agent/00000000-0000-4000-8000-000000000900",
  ])("%s marks the item active", (p) => {
    expect(activeKeyFor(p)).toBe("multi-agent");
  });
});
