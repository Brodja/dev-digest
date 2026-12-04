import { describe, it, expect, afterEach } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import { Sidebar } from "./Sidebar";
import { NAV, resolveHref } from "../nav";

afterEach(cleanup);

describe("AC-18 Project Context nav item", () => {
  it("is in the WORKSPACE section after Pull Requests", () => {
    const ws = NAV.find((g) => g.section === "WORKSPACE")!;
    expect(ws.items.map((i) => i.key)).toEqual(["pulls", "context"]);
  });

  it("renders the navLabel and links to /repos/<id>/context", () => {
    render(<Sidebar ctx={{ repoId: "abc", navLabel: (k) => (k === "context" ? "Localised Context" : k) }} />);
    const link = screen.getByText("Localised Context").closest("a");
    expect(link).toHaveAttribute("href", "/repos/abc/context");
  });

  it("falls back to the item's own label without navLabel", () => {
    render(<Sidebar ctx={{ repoId: "abc" }} />);
    expect(screen.getByText("Project Context").closest("a")).toHaveAttribute("href", resolveHref("/repos/:repoId/context", "abc"));
  });
});
