/* CompareModal/helpers.ts — pure: the word diff of two system prompts and the old/new order of two runs. */
import type { EvalRunRecord } from "@devdigest/shared";

export interface WordRun {
  text: string;
  kind: "same" | "add" | "del";
}

/** Word-by-word diff. Tokens keep their whitespace (split on /(\s+)/); the common prefix and suffix are cut, the middle goes through an LCS. */
export function wordDiff(oldText: string, newText: string): WordRun[] {
  const a = oldText.split(/(\s+)/).filter((x) => x !== "");
  const b = newText.split(/(\s+)/).filter((x) => x !== "");

  let pre = 0;
  while (pre < a.length && pre < b.length && a[pre] === b[pre]) pre++;
  let suf = 0;
  while (suf < a.length - pre && suf < b.length - pre && a[a.length - 1 - suf] === b[b.length - 1 - suf]) suf++;

  const am = a.slice(pre, a.length - suf);
  const bm = b.slice(pre, b.length - suf);
  const n = am.length;
  const m = bm.length;
  const w = m + 1;

  // dp[i][j] = LCS length of am[i..] and bm[j..], one Int32Array row per i.
  const dp: Int32Array[] = [];
  for (let i = 0; i <= n; i++) dp.push(new Int32Array(w));
  for (let i = n - 1; i >= 0; i--) {
    const row = dp[i] as Int32Array;
    const below = dp[i + 1] as Int32Array;
    for (let j = m - 1; j >= 0; j--) {
      row[j] = am[i] === bm[j] ? (below[j + 1] as number) + 1 : Math.max(below[j] as number, row[j + 1] as number);
    }
  }

  const out: WordRun[] = [];
  const push = (text: string, kind: WordRun["kind"]) => {
    const last = out[out.length - 1];
    if (last && last.kind === kind) last.text += text;
    else out.push({ text, kind });
  };

  for (const t of a.slice(0, pre)) push(t, "same");
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (am[i] === bm[j]) {
      push(am[i] as string, "same");
      i++;
      j++;
    } else if (((dp[i + 1] as Int32Array)[j] as number) >= ((dp[i] as Int32Array)[j + 1] as number)) {
      push(am[i++] as string, "del");
    } else {
      push(bm[j++] as string, "add");
    }
  }
  while (i < n) push(am[i++] as string, "del");
  while (j < m) push(bm[j++] as string, "add");
  for (const t of a.slice(a.length - suf)) push(t, "same");
  return out;
}

/** [old, new] by `ran_at`. */
export function orderRuns<R extends Pick<EvalRunRecord, "ran_at">>(a: R, b: R): [R, R] {
  return Date.parse(a.ran_at) <= Date.parse(b.ran_at) ? [a, b] : [b, a];
}
