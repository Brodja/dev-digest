import { KNOWN_REASONS, KNOWN_VERDICTS, SHORT_SHA } from "./constants";

/** "2026-12-17 14:05" → ["2026-12-17", "14:05"]. */
export function splitTime(text: string): [string, string] {
  const [date = "", clock = ""] = text.split(" ");
  return [date, clock];
}

/** The first 7 characters of a commit sha; null for an empty one. */
export function shortSha(sha: string): string | null {
  return sha ? sha.slice(0, SHORT_SHA) : null;
}

export const isKnownVerdict = (v: string): v is (typeof KNOWN_VERDICTS)[number] =>
  (KNOWN_VERDICTS as readonly string[]).includes(v);

export const isKnownReason = (r: string): r is (typeof KNOWN_REASONS)[number] =>
  (KNOWN_REASONS as readonly string[]).includes(r);
