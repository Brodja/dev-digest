/* EvalsTab/helpers.ts — pure: counts and chip parts of the case list. */
import type { EvalCaseRecord } from "@devdigest/shared";

/** Cases whose last result passed; cases without a result count only in the total. */
export function passingCount(cases: readonly EvalCaseRecord[]): number {
  return cases.filter((c) => c.last_result?.status === "pass").length;
}

/** Severity and category of a case's first range; null for a missing part. */
export function chipParts(c: EvalCaseRecord): { severity: string | null; category: string | null } {
  const first = c.expected_output[0];
  return { severity: first?.severity ?? null, category: first?.category || null };
}
