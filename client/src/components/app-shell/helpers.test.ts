// Covers:
// - AC-90: activeKeyFor marks "eval" for /eval and for /eval/<agentId>
// - AC-90 (NFR-5): shell.json holds nav.eval
// - AC-27: activeKeyFor marks "ci-runs" for /ci-runs, and the NAV GLOBAL item "ci-runs" has href /ci-runs
import { describe, it, expect } from "vitest";
import { activeKeyFor } from "./helpers";
import { NAV } from "@/vendor/ui/nav";
import shell from "../../../messages/en/shell.json";

describe("activeKeyFor eval", () => {
  it.each(["/eval", "/eval/00000000-0000-4000-8000-000000000001"])("%s -> eval", (p) => {
    expect(activeKeyFor(p)).toBe("eval");
  });

  it("the shell messages hold nav.eval", () => {
    expect(shell.nav.eval).toBe("Eval Dashboard");
  });
});

describe("activeKeyFor ci-runs", () => {
  it("/ci-runs -> ci-runs", () => {
    expect(activeKeyFor("/ci-runs")).toBe("ci-runs");
  });

  it("the GLOBAL nav group holds the ci-runs item with href /ci-runs", () => {
    const global = NAV.find((g) => g.section === "GLOBAL");
    const item = global?.items.find((i) => i.key === "ci-runs");
    expect(item?.href).toBe("/ci-runs");
    expect(activeKeyFor(item!.href)).toBe(item!.key);
  });
});
