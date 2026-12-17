import type { CiFailOn } from "@devdigest/shared";

/** "Fail CI on" levels, in the order of the select (labels: `ciTab.failOn.*`). */
export const CI_FAIL_ON_VALUES: readonly CiFailOn[] = ["never", "critical", "warning", "any"];

/** The history shows this many newest rows of the agent. */
export const HISTORY_LIMIT = 10;
