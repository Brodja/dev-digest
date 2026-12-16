// Covers:
// - NFR-6: every leaf of messages/en/ci.json is read by some t() call in the client source (no dead text)
// - NFR-6: a key built from a variable is checked through its enumerated group (status, reason, verdict, table, steps, postAs, failOn, result)
import { describe, it, expect } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import ci from "../../messages/en/ci.json";

const SRC = join(__dirname, "..");

function sources(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) sources(p, out);
    else if (/\.(ts|tsx)$/.test(name) && !/\.test\.tsx?$/.test(name) && !p.includes(join("src", "test"))) out.push(p);
  }
  return out;
}

function leaves(node: unknown, path: string[] = []): string[] {
  if (typeof node === "string") return [path.join(".")];
  return Object.entries(node as object).flatMap(([k, v]) => leaves(v, [...path, k]));
}

/** Groups whose last segment comes from a variable: `t(`group.${x}`)`. The leaf names are compared with the enum values the code can produce. */
const DYNAMIC: Record<string, string[]> = {
  "runs.status": ["running", "succeeded", "failed", "skipped"],
  "runs.reason": ["agent_failed", "no_result", "invalid_result", "cancelled"],
  "runs.verdict": ["request_changes", "approve", "comment"],
  "runs.table": ["time", "repository", "pr", "agent", "verdict", "findings", "cost", "duration", "status", "job"],
  "exportWizard.steps": ["target", "preview", "configure", "install"],
  "exportWizard.postAs": ["githubReview", "prComment", "none"],
  "ciTab.failOn": ["never", "critical", "warning", "any"],
};
const RESULT_KEYS = ["exportWizard.created", "exportWizard.updated", "exportWizard.unchanged"];

describe("ci.json", () => {
  const code = sources(SRC).map((f) => readFileSync(f, "utf8")).join("\n");
  const all = leaves(ci);

  it("every leaf is used", () => {
    const unused = all.filter((key) => {
      if (code.includes(`"${key}"`) || code.includes(`\`${key}\``)) return false;
      const group = key.slice(0, key.lastIndexOf("."));
      if (DYNAMIC[group]?.includes(key.slice(group.length + 1))) return !code.includes(`${group}.\${`);
      if (RESULT_KEYS.includes(key)) return !code.includes("exportWizard.${result}");
      return true;
    });
    expect(unused).toEqual([]);
  });

  it("each dynamic group holds the values the code builds", () => {
    for (const [group, names] of Object.entries(DYNAMIC)) {
      const node = group.split(".").reduce((o: any, k) => o[k], ci);
      const own = Object.keys(node).filter((k) => typeof node[k] === "string");
      expect(own.filter((k) => names.includes(k)).sort()).toEqual([...names].sort());
    }
  });
});
