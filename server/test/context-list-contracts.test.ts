import { describe, it, expect } from 'vitest';
import { AgentContextList, ContextListReplace, InheritedDoc } from '@devdigest/shared';

const uuid = '11111111-1111-4111-8111-111111111111';

describe('C-6 InheritedDoc', () => {
  it('requires path, skill_id (uuid), skill_name', () => {
    expect(InheritedDoc.safeParse({ path: 'a.md', skill_id: uuid, skill_name: 's' }).success).toBe(true);
    expect(InheritedDoc.safeParse({ path: 'a.md', skill_id: 'x', skill_name: 's' }).success).toBe(false);
    expect(InheritedDoc.safeParse({ path: 'a.md', skill_id: uuid }).success).toBe(false);
    expect(InheritedDoc.safeParse({ skill_id: uuid, skill_name: 's' }).success).toBe(false);
  });
});

describe('C-5 AgentContextList', () => {
  it('requires agent_id uuid, paths, inherited, integer budget_tokens', () => {
    const ok = { agent_id: uuid, paths: ['a.md'], inherited: [], budget_tokens: 16000 };
    expect(AgentContextList.safeParse(ok).success).toBe(true);
    expect(AgentContextList.safeParse({ ...ok, agent_id: 'x' }).success).toBe(false);
    expect(AgentContextList.safeParse({ ...ok, budget_tokens: 1.5 }).success).toBe(false);
    const { inherited: _i, ...noInherited } = ok;
    expect(AgentContextList.safeParse(noInherited).success).toBe(false);
  });
});

describe('C-8 ContextListReplace', () => {
  it('accepts 0 and 100 paths, rejects 101, duplicates and AC-32 cases', () => {
    expect(ContextListReplace.safeParse({ paths: [] }).success).toBe(true);
    const n = (k: number) => Array.from({ length: k }, (_, i) => `d/${i}.md`);
    expect(ContextListReplace.safeParse({ paths: n(100) }).success).toBe(true);
    expect(ContextListReplace.safeParse({ paths: n(101) }).success).toBe(false);
    expect(ContextListReplace.safeParse({}).success).toBe(false);
    for (const bad of ['/a.md', '../a.md', 'a/../b.md', 'a\\b.md', 'a\0.md', 'a.txt', `${'a'.repeat(498)}.md`]) {
      expect(ContextListReplace.safeParse({ paths: [bad] }).success, bad).toBe(false);
    }
    expect(ContextListReplace.safeParse({ paths: ['a.md', 'a.md'] }).success).toBe(false);
    expect(ContextListReplace.safeParse({ paths: [`${'a'.repeat(497)}.md`] }).success).toBe(true);
  });
});
