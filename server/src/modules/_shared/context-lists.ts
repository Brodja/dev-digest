import type { InheritedDoc } from '@devdigest/shared';

/**
 * Project Context list rules shared by the agents and context modules
 * (specs/2026-12-03-project-context.md AC-54, AC-56, C-6). Pure: no I/O.
 *
 * Order everywhere: link `order` ASC, then `skill_id` ASC; inside a skill, its own order.
 */

/** An enabled agent→skill link. */
export interface SkillLink {
  skillId: string;
  order: number;
}

/** A document of an active skill, in that skill's own order. */
export interface SkillDoc {
  skillId: string;
  skillName: string;
  path: string;
}

/** `via` of a document an agent receives through a skill. */
export const skillVia = (skillName: string): string => `skill:${skillName}`;

/** Link order, ties broken by skill id (a copy; the input is not changed). */
export function sortLinks<T extends SkillLink>(links: readonly T[]): T[] {
  return [...links].sort(
    (a, b) => a.order - b.order || (a.skillId < b.skillId ? -1 : a.skillId > b.skillId ? 1 : 0),
  );
}

/**
 * The documents an agent inherits: for each link in order, that skill's documents in order,
 * minus the agent's own paths and any path an earlier skill already passes. A link whose
 * skill has no entry in `docs` (disabled or foreign skill) passes nothing.
 */
export function inheritedDocs(
  own: readonly string[],
  links: readonly SkillLink[],
  docs: readonly SkillDoc[],
): InheritedDoc[] {
  const seen = new Set(own);
  const bySkill = new Map<string, SkillDoc[]>();
  for (const d of docs) {
    const list = bySkill.get(d.skillId) ?? [];
    list.push(d);
    bySkill.set(d.skillId, list);
  }
  const out: InheritedDoc[] = [];
  for (const link of sortLinks(links)) {
    for (const d of bySkill.get(link.skillId) ?? []) {
      if (seen.has(d.path)) continue;
      seen.add(d.path);
      out.push({ path: d.path, skill_id: d.skillId, skill_name: d.skillName });
    }
  }
  return out;
}
