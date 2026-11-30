import type { IntentConfidence, IntentSourceKind } from "@devdigest/shared";

/** Local copy of the enum values — the @devdigest/shared barrel is import type only. */
export const CONFIDENCE_LEVELS = ["high", "medium", "low"] as const satisfies readonly IntentConfidence[];

export const CONFIDENCE_COLOR: Record<IntentConfidence, string> = {
  high: "var(--ok)",
  medium: "var(--warn)",
  low: "var(--crit)",
};

/** Only references the user can act on get a chip; title/body/file_list are implicit. */
export const CHIP_SOURCE_KINDS = ["repo_file", "github_ref", "url"] as const satisfies readonly IntentSourceKind[];

export const MODELS_SETTINGS_HREF = "/settings/models";
