import { describe, it, expect } from "vitest";
import { TABS, TAB_KEYS } from "./constants";

describe("skill page tabs", () => {
  it("?tab=context is a valid tab key, and TAB_KEYS is exactly the TABS keys in order", () => {
    expect(TAB_KEYS).toContain("context");
    expect(TAB_KEYS).toEqual(TABS.map((t) => t.key));
    expect(TAB_KEYS).toEqual(["config", "preview", "versions", "stats", "context"]);
  });
});
