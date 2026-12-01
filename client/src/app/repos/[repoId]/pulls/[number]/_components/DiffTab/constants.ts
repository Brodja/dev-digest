import type { SmartDiffRole } from "@devdigest/shared";

/** Display order of the role groups (matches the server's group order). */
export const ROLE_ORDER = ["core", "tests", "wiring", "docs", "boilerplate"] as const satisfies readonly SmartDiffRole[];

/** Role → colour of the square in the group header. */
export const ROLE_COLOR: Record<SmartDiffRole, string> = {
  core: "var(--accent)",
  tests: "var(--role-tests)",
  wiring: "var(--warn)",
  docs: "var(--role-docs)",
  boilerplate: "var(--text-muted)",
};

/** Role → prReview label key. */
export const ROLE_LABEL_KEY = {
  core: "smartDiff.coreLabel",
  tests: "smartDiff.testsLabel",
  wiring: "smartDiff.wiringLabel",
  docs: "smartDiff.docsLabel",
  boilerplate: "smartDiff.boilerplateLabel",
} as const satisfies Record<SmartDiffRole, string>;

/** Role → prReview description key. */
export const ROLE_DESC_KEY = {
  core: "smartDiff.coreDesc",
  tests: "smartDiff.testsDesc",
  wiring: "smartDiff.wiringDesc",
  docs: "smartDiff.docsDesc",
  boilerplate: "smartDiff.boilerplateDesc",
} as const satisfies Record<SmartDiffRole, string>;

/** Groups that start collapsed; the others open. */
export const COLLAPSED_ROLES: readonly SmartDiffRole[] = ["docs", "boilerplate"];
