import { describe, it, expect } from "vitest";
import { focusHref } from "./helpers";

// Plan 011 H14 (AC-45): the Files changed deep link of a focus item.
describe("focusHref", () => {
  it("builds ?tab=diff&file=<path>&line=<line> on the current path", () => {
    expect(focusHref("/repos/r1/pulls/42", new URLSearchParams(), { file: "src/config.ts", line: 12, reason: "r" })).toBe(
      "/repos/r1/pulls/42?tab=diff&file=src%2Fconfig.ts&line=12",
    );
    expect(focusHref("/repos/r1/pulls/42", new URLSearchParams(), { file: "src/old.ts", line: 0, reason: "r" })).toBe(
      "/repos/r1/pulls/42?tab=diff&file=src%2Fold.ts&line=0",
    );
  });

  it("keeps unrelated parameters and replaces tab, file and line", () => {
    const href = focusHref("/p", new URLSearchParams("trace=run-9&tab=overview&file=x.ts&line=1"), {
      file: "src/a b.ts",
      line: 7,
      reason: "r",
    });
    const params = new URL(href, "http://x.test").searchParams;
    expect(params.get("trace")).toBe("run-9");
    expect(params.get("tab")).toBe("diff");
    expect(params.get("file")).toBe("src/a b.ts");
    expect(params.get("line")).toBe("7");
    expect(params.getAll("tab")).toHaveLength(1);
    expect(params.getAll("file")).toHaveLength(1);
    expect(params.getAll("line")).toHaveLength(1);
  });
});
