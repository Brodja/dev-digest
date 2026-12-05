import { describe, it, expect } from "vitest";
import { riskFileHref } from "./helpers";

// Plan 013 H4 (pure part, AC-54): the Files changed link of a risk's file reference.
const PATH = "/repos/r1/pulls/42";

describe("riskFileHref", () => {
  it("adds tab=diff and the encoded file to a URL with no query", () => {
    expect(riskFileHref(PATH, new URLSearchParams(""), "src/server.ts")).toBe(`${PATH}?tab=diff&file=src%2Fserver.ts`);
  });

  it("never carries a line: a line left by a Review focus click is removed", () => {
    expect(riskFileHref(PATH, new URLSearchParams("line=12"), "src/server.ts")).toBe(`${PATH}?tab=diff&file=src%2Fserver.ts`);
    expect(riskFileHref(PATH, new URLSearchParams("tab=diff&file=src/a.ts&line=0"), "src/server.ts")).not.toContain("line");
  });

  it("keeps the other parameters and replaces tab and file instead of repeating them", () => {
    const url = new URL(riskFileHref(PATH, new URLSearchParams("trace=run-9&tab=overview&file=old.ts&line=3"), "src/server.ts"), "http://x.test");
    expect(url.pathname).toBe(PATH);
    expect([...url.searchParams.entries()].sort()).toEqual([
      ["file", "src/server.ts"],
      ["tab", "diff"],
      ["trace", "run-9"],
    ]);
  });

  it("a path with characters that mean something in a URL comes back unchanged from the parameter and adds no parameter", () => {
    for (const file of ["src/a b&c=d#e?f.ts", "src/[id]/page.tsx", "src/ünï/ключ.ts", "<img src=x onerror=alert(1)>"]) {
      const url = new URL(riskFileHref(PATH, new URLSearchParams(""), file), "http://x.test");
      expect(url.searchParams.get("file")).toBe(file);
      expect([...url.searchParams.keys()].sort()).toEqual(["file", "tab"]);
      expect(url.hash).toBe("");
    }
  });
});
