import { describe, it, expect } from "vitest";
import { serializeContext } from "./helpers";

describe("serializeContext (AC-52)", () => {
  it("2 paths -> heading plus one '- <path>' line each, in order", () => {
    expect(serializeContext(["specs/b.md", "docs/a.md"])).toBe("## Project context\n- specs/b.md\n- docs/a.md");
  });
  it("0 paths -> exactly the heading, no other line", () => {
    expect(serializeContext([])).toBe("## Project context");
  });
});
