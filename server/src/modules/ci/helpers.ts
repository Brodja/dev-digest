import { createHash } from 'node:crypto';
import type { CommitFile } from '@devdigest/shared';
import { AGENTS_DIR, SKILLS_DIR } from './constants.js';

/** What the manifest holds (C-1); the repository maps its rows to this shape. */
export interface ManifestSource {
  name: string;
  version: number;
  model: string;
  systemPrompt: string;
  strategy: string;
  ciFailOn: string;
}

/** One active skill of the agent, in its order. */
export interface SkillSource {
  name: string;
  body: string;
}

/** Lower case, anything but `a-z0-9` becomes `-`, trimmed; empty → `agent` (EC-9). */
export function slugify(name: string): string {
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return slug || 'agent';
}

/** `base`, else `base-2`, `base-3`, … until it is not taken. */
export function freeSlug(base: string, taken: ReadonlySet<string>): string {
  if (!taken.has(base)) return base;
  for (let n = 2; ; n++) {
    const candidate = `${base}-${n}`;
    if (!taken.has(candidate)) return candidate;
  }
}

/**
 * A YAML scalar: `JSON.stringify` is a valid double-quoted YAML string, so no
 * YAML library is needed at run time. The characters YAML 1.2 does not allow
 * unescaped are written as `\uXXXX`.
 */
function scalar(value: string | number): string {
  return JSON.stringify(value).replace(
    /[\u007f-\u009f\u2028\u2029\ufeff]/g,
    (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`,
  );
}

/** The manifest text (C-1): one `key: value` line per field. */
export function renderManifest(agent: ManifestSource, skillNames: readonly string[]): string {
  return (
    [
      `name: ${scalar(agent.name)}`,
      `version: ${scalar(agent.version)}`,
      `provider: ${scalar('openrouter')}`,
      `model: ${scalar(agent.model)}`,
      `system_prompt: ${scalar(agent.systemPrompt)}`,
      `skills: [${skillNames.map(scalar).join(', ')}]`,
      `strategy: ${scalar(agent.strategy)}`,
      `ci_fail_on: ${scalar(agent.ciFailOn)}`,
    ].join('\n') + '\n'
  );
}

/** The agent's files in the order of AC-7: the manifest, then one file per active skill. */
export function configFiles(
  slug: string,
  agent: ManifestSource,
  skills: readonly SkillSource[],
): CommitFile[] {
  return [
    {
      path: `${AGENTS_DIR}/${slug}.yaml`,
      contents: renderManifest(
        agent,
        skills.map((s) => s.name),
      ),
    },
    ...skills.map((s) => ({ path: `${SKILLS_DIR}/${s.name}.md`, contents: s.body })),
  ];
}

/** SHA-256 of the manifest text and the skill names and texts; the slug is not part of it (C-7). */
export function configHash(agent: ManifestSource, skills: readonly SkillSource[]): string {
  const manifest = renderManifest(
    agent,
    skills.map((s) => s.name),
  );
  return createHash('sha256')
    .update(JSON.stringify([manifest, ...skills.map((s) => [s.name, s.body])]))
    .digest('hex');
}
