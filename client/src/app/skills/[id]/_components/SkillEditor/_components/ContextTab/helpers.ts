/** The heading the prompt puts above the project documents (spec AC-52). */
export const CONTEXT_HEADING = "## Project context";

/** AC-52: what a skill's list looks like in the prompt — the heading, then `- <path>` per path in order. */
export function serializeContext(paths: readonly string[]): string {
  return [CONTEXT_HEADING, ...paths.map((p) => `- ${p}`)].join("\n");
}
