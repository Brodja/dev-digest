import type { SmartDiffRole } from '@devdigest/shared';
import { CLASSIFY_RULES, DEFAULT_ROLE } from './constants.js';

/** Pure: role of a changed file by its path. First matching rule wins. */
export function classifyFile(path: string): SmartDiffRole {
  const p = path.split('\\').join('/');
  for (const rule of CLASSIFY_RULES) {
    if (rule.test.some((re) => re.test(p))) return rule.role;
  }
  return DEFAULT_ROLE;
}
