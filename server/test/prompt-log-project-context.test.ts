import { describe, it, expect } from 'vitest';
import { renderProjectContextBlock } from '@devdigest/reviewer-core';
import type { PromptAssembly, UnifiedDiff } from '@devdigest/shared';
import { buildPromptLog, type PromptLogInput } from '../src/modules/reviews/prompt-log.js';
import { TiktokenTokenizer } from '../src/adapters/tokenizer/index.js';

/**
 * Plan 008 H19 / NFR-4: the `review.prompt` record carries the number of documents sent and
 * skipped and the block's tokens — never document text. (Spec: specs/2026-12-03-project-context.md.)
 */

const tok = new TiktokenTokenizer();
const MARKER = 'DOCMARKER-9d41e7';
const block = renderProjectContextBlock({
  path: 'docs/architecture.md',
  text: `# Architecture\n${MARKER}\nModule api/ does not import db/ directly.`,
});

const assembly: PromptAssembly = {
  system: 'SYS',
  specs: block,
  user: `## Project context\n${block}\n\n## Diff to review`,
};
const diff: UnifiedDiff = {
  raw: 'diff --git a/a.ts b/a.ts\n--- a/a.ts\n+++ b/a.ts\n@@ -1,1 +1,2 @@\n x\n+y',
  files: [{ path: 'a.ts', additions: 1, deletions: 0, hunks: [] }],
};

const base = (over: Partial<PromptLogInput> = {}): PromptLogInput => ({
  runId: 'r-1',
  prId: 'p-1',
  agent: { name: 'General', provider: 'openai', model: 'm-1' },
  assembly,
  diff,
  skills: [],
  mode: 'single-pass',
  countTokens: (t) => tok.count(t),
  verbose: false,
  ...over,
});

describe('H19 buildPromptLog — project context counts, never text', () => {
  const projectContext = { sent: 2, skipped: 1, tokens: tok.count(block) };

  it('carries the counts of documents sent and skipped and the block tokens', () => {
    const rec = buildPromptLog(base({ projectContext }));
    expect(rec.project_context).toEqual({ sent: 2, skipped: 1, tokens: tok.count(block) });
    expect(Object.keys(rec.project_context!).sort()).toEqual(['sent', 'skipped', 'tokens']);
  });

  it.each([false, true])('never holds document text (verbose=%s)', (verbose) => {
    const json = JSON.stringify(buildPromptLog(base({ projectContext, verbose, mode: 'map-reduce' })));
    expect(json).not.toContain(MARKER);
    expect(json).not.toContain('does not import db');
    expect(json).not.toContain('# Architecture');
    // the specs section is still measured, by size only
    const rec = buildPromptLog(base({ projectContext, verbose }));
    const specs = rec.sections.find((s) => s.name === 'specs')!;
    expect(specs.source).toBe('untrusted');
    expect(specs.chars).toBe(block.length);
    expect(specs.tokens).toBe(tok.count(block));
  });

  it('an agent without a document list: no project_context key, the record is as before', () => {
    const rec = buildPromptLog(base());
    expect('project_context' in rec).toBe(false);
    expect(buildPromptLog(base({ assembly: { system: 'SYS', user: 'U' } })).sections.map((s) => s.name)).toEqual([
      'system',
      'diff',
    ]);
  });

  it('a list where every document was skipped still reports the counts (0 sent)', () => {
    const rec = buildPromptLog(base({ projectContext: { sent: 0, skipped: 3, tokens: 0 } }));
    expect(rec.project_context).toEqual({ sent: 0, skipped: 3, tokens: 0 });
  });
});
