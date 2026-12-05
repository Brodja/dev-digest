import type { BlastRadius, ChatMessage, MissingInput, SpecSkipped } from '@devdigest/shared';
import { INPUT_BUDGET_TOKENS } from './constants.js';
import type { BriefPromptInput } from './prompt.js';

/**
 * The input budget of the PR brief (AC-16, AC-17, NFR-2). Pure: no I/O, no clock, no
 * tokenizer of its own. Every size is asked from a `size` function the caller gives, which
 * must count the exact system and user strings that `completeStructured` receives.
 */

/** The tokens of an input as the model gets it: its messages, counted one by one and added. */
export type SizeOf = (input: BriefPromptInput) => number;

/** Tokens of the messages of one call: the sum over the system and the user message (NFR-2). */
export function messagesTokens(messages: readonly ChatMessage[], count: (text: string) => number): number {
  return messages.reduce((n, m) => n + count(m.content), 0);
}

/** The order of AC-18; entries added by the budget keep it. */
const INPUT_ORDER: readonly MissingInput['input'][] = [
  'intent',
  'blast',
  'diff',
  'pr_description',
  'linked_issue',
  'specs',
];

/** `missing` plus `input` / `truncated`, in the order of AC-18; as is when the entry is already there. */
export function withTruncated(missing: readonly MissingInput[], input: MissingInput['input']): MissingInput[] {
  const out = [...missing];
  if (out.some((m) => m.input === input && m.reason === 'truncated')) return out;
  const rank = (i: MissingInput['input']): number => INPUT_ORDER.indexOf(i);
  let at = out.length;
  while (at > 0 && rank(out[at - 1]!.input) > rank(input)) at -= 1;
  out.splice(at, 0, { input, reason: 'truncated' });
  return out;
}

/** The first `keep` UTF-16 units of `text`, without half of a surrogate pair at the end. */
function head(text: string, keep: number): string {
  if (keep >= text.length) return text;
  if (keep <= 0) return '';
  const end = /[\uD800-\uDBFF]/.test(text.charAt(keep - 1)) ? keep - 1 : keep;
  return text.slice(0, end);
}

/**
 * The smallest cut `k` in `1..max` that `fits`, by binary search, or `max` when even the whole
 * cut does not fit. Cut 0 is not asked: the caller only searches while the input is over the
 * budget. A bigger cut never makes the input bigger, so the first fit is the smallest cut.
 */
function smallestCut(max: number, fits: (k: number) => boolean): number {
  if (!fits(max)) return max;
  let lo = 0; // does not fit
  let hi = max; // fits
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (fits(mid)) hi = mid;
    else lo = mid;
  }
  return hi;
}

type Step = (input: BriefPromptInput, size: SizeOf, budget: number) => BriefPromptInput;

/** Step 1 of AC-16: the linked issue text cut from its end, down to removing the issue. */
const cutIssue: Step = (input, size, budget) => {
  const issue = input.issue;
  if (!issue || issue.text === '') return input;
  const length = issue.text.length;
  const build = (cut: number): BriefPromptInput => {
    const text = head(issue.text, length - cut);
    return {
      ...input,
      issue: text === '' ? null : { ...issue, text },
      missing: withTruncated(input.missing, 'linked_issue'),
    };
  };
  return build(smallestCut(length, (cut) => size(build(cut)) <= budget));
};

/** Step 2 of AC-16: the PR description cut from its end, down to removing it. */
const cutDescription: Step = (input, size, budget) => {
  const body = (input.body ?? '').trim();
  if (body === '') return input;
  const build = (cut: number): BriefPromptInput => ({
    ...input,
    body: head(body, body.length - cut),
    missing: withTruncated(input.missing, 'pr_description'),
  });
  return build(smallestCut(body.length, (cut) => size(build(cut)) <= budget));
};

/** The blast radius without its last `cut` callers (symbols in order, callers in order). */
function withoutLastCallers(blast: BlastRadius, cut: number): BlastRadius {
  const total = blast.downstream.reduce((n, d) => n + d.callers.length, 0);
  let keep = total - cut;
  const downstream = blast.downstream.map((d) => {
    const callers = d.callers.slice(0, Math.max(0, keep));
    keep -= d.callers.length;
    return { ...d, callers };
  });
  return { ...blast, downstream };
}

/** Step 3 of AC-16: whole blast callers removed from the end of their list. */
const cutCallers: Step = (input, size, budget) => {
  const blast = input.blast;
  const total = blast?.downstream.reduce((n, d) => n + d.callers.length, 0) ?? 0;
  if (!blast || total === 0) return input;
  const build = (cut: number): BriefPromptInput => ({
    ...input,
    blast: withoutLastCallers(blast, cut),
    missing: withTruncated(input.missing, 'blast'),
  });
  return build(smallestCut(total, (cut) => size(build(cut)) <= budget));
};

/**
 * Step 4 of AC-16: whole files removed from the end of the Smart order (never cut inside a
 * file); one "+K more files" line takes their place.
 */
const cutFiles: Step = (input, size, budget) => {
  const total = input.files.length;
  if (total === 0) return input;
  const build = (cut: number): BriefPromptInput => ({
    ...input,
    files: input.files.slice(0, total - cut),
    moreFiles: (input.moreFiles ?? 0) + cut,
    missing: withTruncated(input.missing, 'diff'),
  });
  return build(smallestCut(total, (cut) => size(build(cut)) <= budget));
};

const STEPS: readonly Step[] = [cutIssue, cutDescription, cutCallers, cutFiles];

/**
 * AC-16: the input without spec documents, shortened step by step, each step only while the
 * input still exceeds the budget (issue, description, blast callers, files). A step that cuts
 * adds its `truncated` entry to the missing list before the size is counted again. The
 * instructions, title, intent, blast summary, totals and the missing entries stay as they are.
 * The cut of each step is found by binary search, so a PR of 1 000 files costs about ten counts.
 */
export function fitFacts(
  input: BriefPromptInput,
  size: SizeOf,
  budget: number = INPUT_BUDGET_TOKENS,
): BriefPromptInput {
  let current = input;
  for (const step of STEPS) {
    if (size(current) <= budget) return current;
    current = step(current, size, budget);
  }
  return current;
}

/**
 * AC-17: spec documents added in the given order (the order of AC-14), each one only while the
 * input with it still fits the budget; one that does not fit is left out whole and the next one
 * is tried. `size` counts the input with exactly the documents it gets. A document whose own
 * block is above the whole budget is left out without a count.
 */
export function fitSpecs<T extends { tokens: number }>(
  specs: readonly T[],
  size: (kept: readonly T[]) => number,
  budget: number = INPUT_BUDGET_TOKENS,
): { kept: T[]; overBudget: T[] } {
  const kept: T[] = [];
  const overBudget: T[] = [];
  for (const spec of specs) {
    if (spec.tokens <= budget && size([...kept, spec]) <= budget) kept.push(spec);
    else overBudget.push(spec);
  }
  return { kept, overBudget };
}

/**
 * C-6: every document left out, in the order of AC-14: the ones `forRun` could not read, and
 * the ones the budget left out.
 */
export function specsSkipped(
  paths: readonly string[],
  unreadable: readonly SpecSkipped[],
  overBudget: readonly { path: string }[],
): SpecSkipped[] {
  const reasons = new Map<string, SpecSkipped['reason']>(unreadable.map((s) => [s.path, s.reason]));
  for (const o of overBudget) reasons.set(o.path, 'over_budget');
  return paths.flatMap((path) => {
    const reason = reasons.get(path);
    return reason ? [{ path, reason }] : [];
  });
}
