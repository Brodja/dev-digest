// Covers:
// - AC-90: activeKeyFor marks "eval" for /eval and for /eval/<agentId>
// - AC-90 (NFR-5): shell.json holds nav.eval
import { describe, it, expect } from "vitest";
import { activeKeyFor } from "./helpers";
import shell from "../../../messages/en/shell.json";

describe("activeKeyFor eval", () => {
  it.each(["/eval", "/eval/00000000-0000-4000-8000-000000000001"])("%s -> eval", (p) => {
    expect(activeKeyFor(p)).toBe("eval");
  });

  it("the shell messages hold nav.eval", () => {
    expect(shell.nav.eval).toBe("Eval Dashboard");
  });
});
