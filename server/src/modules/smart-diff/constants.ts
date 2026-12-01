import type { SmartDiffRole } from '@devdigest/shared';

/**
 * Ordered classification rules (plan 003 §6.2): the first rule with a matching
 * pattern wins; a path no rule matches is `core`. Patterns run against the
 * repo-relative path with `/` separators.
 */
export const CLASSIFY_RULES: readonly { role: SmartDiffRole; test: readonly RegExp[] }[] = [
  {
    role: 'boilerplate',
    test: [
      /\.lock$/,
      /(^|\/)(pnpm-lock\.yaml|package-lock\.json|yarn\.lock)$/,
      /\.snap$/,
      /\.generated\./,
      /\.min\.js$/,
      /(^|\/)(dist|build|__snapshots__)\//,
      /(^|\/)migrations\/meta\//,
    ],
  },
  {
    role: 'tests',
    test: [
      /\.(test|spec)\.tsx?$/,
      /(^|\/)(test|tests|__tests__)\//,
      /(^|\/)e2e\//,
    ],
  },
  {
    role: 'wiring',
    test: [
      /(^|\/)index\.(ts|js)$/,
      /\.config\.[^/]+$/,
      /(^|\/)tsconfig[^/]*\.json$/,
      /(^|\/)\.eslintrc[^/]*$/,
      /(^|\/)\.env[^/]*$/,
      /(^|\/)docker-compose[^/]*\.yml$/,
      /(^|\/)package\.json$/,
      /(^|\/)\.(github|claude)\//,
    ],
  },
  {
    role: 'docs',
    test: [
      /\.md$/,
      /(^|\/)README[^/]*$/,
      /(^|\/)CHANGELOG[^/]*$/,
      /(^|\/)LICENSE$/,
      /(^|\/)docs\//,
    ],
  },
];

/** Role for a path no rule matches. */
export const DEFAULT_ROLE: SmartDiffRole = 'core';

/** Display order of the groups in the response (differs from the rule order). */
export const DISPLAY_ORDER = ['core', 'tests', 'wiring', 'docs', 'boilerplate'] as const satisfies readonly SmartDiffRole[];
