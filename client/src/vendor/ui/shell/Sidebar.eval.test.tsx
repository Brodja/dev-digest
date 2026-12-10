// Covers:
// - AC-90: the SKILLS LAB group lists "eval" after "conventions" with the Gauge icon and href /eval
// - AC-90: the sidebar renders the item with the navLabel text and links to /eval
import { describe, it, expect, afterEach } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import { Sidebar } from "./Sidebar";
import { NAV } from "../nav";

afterEach(cleanup);

describe("AC-90 Eval Dashboard nav item", () => {
  it("is in SKILLS LAB right after Conventions, Gauge icon, href /eval", () => {
    const lab = NAV.find((g) => g.section === "SKILLS LAB")!;
    const keys = lab.items.map((i) => i.key);
    expect(keys.indexOf("eval")).toBe(keys.indexOf("conventions") + 1);
    const item = lab.items.find((i) => i.key === "eval")!;
    expect(item.icon).toBe("Gauge");
    expect(item.href).toBe("/eval");
  });

  it("renders the navLabel and links to /eval", () => {
    render(<Sidebar ctx={{ repoId: "abc", navLabel: (k) => (k === "eval" ? "Localised Eval" : k) }} />);
    expect(screen.getByText("Localised Eval").closest("a")).toHaveAttribute("href", "/eval");
  });
});
