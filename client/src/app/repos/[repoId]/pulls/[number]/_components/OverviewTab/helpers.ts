import { ApiError } from "@/lib/api";

/** Error codes of the brief endpoints — the server's BRIEF_ERR (server/src/modules/brief/constants.ts); change both together. */
const BRIEF_NOT_GENERATED = "brief_not_generated";
const BRIEF_MODEL_UNCONFIGURED = "brief_model_unconfigured";

export type BriefErrorKind = "none" | "unconfigured" | "error";

/** `none`: no brief yet (not an error); `unconfigured`: the Risk Brief model has no API key; `error`: anything else. */
export function briefErrorKind(err: unknown): BriefErrorKind {
  if (err instanceof ApiError) {
    if (err.code === BRIEF_NOT_GENERATED) return "none";
    if (err.code === BRIEF_MODEL_UNCONFIGURED) return "unconfigured";
  }
  return "error";
}

/** What went wrong with the brief, ready to show: which request failed, how to treat it, and its own message. */
export interface BriefFailure {
  /** `load`: the GET; `generate`: the POST. Retry repeats the request that failed. */
  source: "load" | "generate";
  kind: "unconfigured" | "error";
  /** The error's message, shown as text; empty when the error carries none. */
  message: string;
}

function failureOf(source: BriefFailure["source"], err: unknown): BriefFailure | null {
  const kind = briefErrorKind(err);
  // A read answering "no brief yet" is the empty state; a generation never answers it, so it counts as an error.
  if (kind === "none" && source === "load") return null;
  return { source, kind: kind === "unconfigured" ? "unconfigured" : "error", message: err instanceof Error ? err.message : "" };
}

/** The failure to show: a failed generation first, else a failed read; "no brief yet" is not a failure. */
export function briefFailure(generateError: unknown, loadError: unknown): BriefFailure | null {
  return (generateError ? failureOf("generate", generateError) : null) ?? (loadError ? failureOf("load", loadError) : null);
}
