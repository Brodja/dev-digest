import { describe, it, expect } from 'vitest';
import { inheritedDocs, skillVia, sortLinks } from '../src/modules/_shared/context-lists.js';

/** Plan 009 T2: pure inheritance rules (AC-54, AC-56, C-6, EC-3). */
describe('context-lists', () => {
  const doc = (skillId: string, skillName: string, path: string) => ({ skillId, skillName, path });

  it('AC-54: agent [a], S1 [b, a], S2 [c] → b (S1), c (S2); own path and repeats skipped; C-6 fields', () => {
    const out = inheritedDocs(
      ['a.md'],
      [
        { skillId: 's1', order: 0 },
        { skillId: 's2', order: 1 },
      ],
      [doc('s1', 'S1', 'b.md'), doc('s1', 'S1', 'a.md'), doc('s2', 'S2', 'c.md'), doc('s2', 'S2', 'b.md')],
    );
    expect(out).toEqual([
      { path: 'b.md', skill_id: 's1', skill_name: 'S1' },
      { path: 'c.md', skill_id: 's2', skill_name: 'S2' },
    ]);
  });

  it('link order, ties by skill id ascending; a link without docs (disabled skill) passes nothing', () => {
    const links = [
      { skillId: 'z', order: 0 },
      { skillId: 'a', order: 0 },
      { skillId: 'm', order: 1 },
    ];
    expect(sortLinks(links).map((l) => l.skillId)).toEqual(['a', 'z', 'm']);
    const out = inheritedDocs([], links, [doc('z', 'Z', 'p.md'), doc('a', 'A', 'p.md'), doc('m', 'M', 'q.md')]);
    expect(out.map((o) => [o.path, o.skill_name])).toEqual([
      ['p.md', 'A'],
      ['q.md', 'M'],
    ]);
    expect(inheritedDocs([], [{ skillId: 'gone', order: 0 }], [])).toEqual([]);
  });

  it('via of an inherited document is skill:<name>', () => {
    expect(skillVia('Security')).toBe('skill:Security');
  });
});
