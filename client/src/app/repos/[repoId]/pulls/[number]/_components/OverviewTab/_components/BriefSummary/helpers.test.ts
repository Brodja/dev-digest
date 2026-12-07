import { describe, it, expect } from "vitest";
import { droppedTotal, formatKTokens } from "./helpers";

// Plan 011 H4 / H10: the pure helpers behind the summary block's token and dropped-items lines.
describe("formatKTokens", () => {
  it("reads 8200 as 8.2K, drops a trailing .0 and leaves counts below 1 000 as they are", () => {
    expect(formatKTokens(8200)).toBe("8.2K");
    expect(formatKTokens(1300)).toBe("1.3K");
    expect(formatKTokens(1000)).toBe("1K");
    expect(formatKTokens(999)).toBe("999");
    expect(formatKTokens(0)).toBe("0");
  });
});

describe("droppedTotal", () => {
  it("sums the two dropped counts", () => {
    expect(droppedTotal({ risks: 1, review_focus: 2 })).toBe(3);
    expect(droppedTotal({ risks: 0, review_focus: 0 })).toBe(0);
  });
});
