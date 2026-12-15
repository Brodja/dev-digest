import { readFileSync } from 'node:fs';
import path from 'node:path';
import type { SkillBlock } from '@devdigest/reviewer-core';
import { RunnerError } from './errors.js';

/**
 * Loads the checked-in `.devdigest/skills/<slug>.md` bodies referenced by the
 * manifest's `skills` slugs, in order, as the resolved `SkillBlock`s that
 * `reviewPullRequest` (reviewer-core) takes — the studio resolves DB rows to
 * the same shape before calling the same engine (AC-36 parity).
 *
 * `trusted` is always false: the manifest carries slugs only, not the skill's
 * source, and the files come from the checked-out tree, which the PR author can
 * edit. reviewer-core then wraps each skill as `<untrusted source="skill:…">`
 * and tells the model to apply its criteria but never let it waive findings.
 */
export function loadSkills(
  devdigestDir: string,
  slugs: readonly string[],
  readFile: typeof readFileSync = readFileSync,
): SkillBlock[] {
  return slugs.map((slug) => {
    const skillPath = path.join(devdigestDir, 'skills', `${slug}.md`);
    try {
      const body = readFile(skillPath, 'utf8') as unknown as string;
      return { name: slug, description: '', body, trusted: false };
    } catch (err) {
      throw new RunnerError(
        `Skill file for slug '${slug}' not found at ${skillPath}: ${(err as Error).message}`,
      );
    }
  });
}
