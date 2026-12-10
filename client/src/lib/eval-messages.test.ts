// Covers:
// - NFR-5: eval.json and prReview.json hold the strings of the new UI, with the texts the spec quotes
// - T1: no new client file imports a value from @devdigest/shared (a value import breaks the Next build)
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import evalMessages from "../../messages/en/eval.json";
import prReview from "../../messages/en/prReview.json";

const root = path.resolve(__dirname, "..");
const read = (p: string) => readFileSync(path.join(root, p), "utf8");

describe("eval messages", () => {
  it("quotes the spec texts", () => {
    expect(evalMessages.evalsTab.noCases).toBe("Add an eval case first");
    expect(evalMessages.compare.datasetWarning).toBe("Different case sets: d{a} vs d{b} — metric deltas are not comparable.");
    expect(evalMessages.caseModal.confirmNegative).toBe("I confirm the agent must not comment on this range");
    expect(prReview.finding.evalCaseTitleAccepted).toBe("Create a 'must find' eval case from this finding");
    expect(prReview.finding.evalCaseTitleDismissed).toBe("Create a 'must NOT comment' eval case from this dismissal");
  });

  it("new client files import only types from @devdigest/shared", () => {
    const files = [
      "lib/hooks/eval.ts",
      "lib/eval-format.ts",
      "components/EvalCaseModal/helpers.ts",
      "components/EvalCaseModal/EvalCaseModal.tsx",
      "components/EvalCaseModal/_components/CaseForm/CaseForm.tsx",
      "components/CompareModal/CompareModal.tsx",
      "components/RunsTable/RunsTable.tsx",
      "app/agents/[id]/_components/AgentEditor/_components/EvalsTab/EvalsTab.tsx",
    ];
    for (const f of files) {
      const bad = read(f).match(/^import (?!type\b)[^;]*?from ["']@devdigest\/shared["']/gm) ?? [];
      expect(bad, f).toEqual([]);
    }
  });
});
