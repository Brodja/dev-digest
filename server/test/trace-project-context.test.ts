import { describe, it, expect } from 'vitest';
import {
  ContextDocType,
  PromptAssembly,
  RunTrace,
  TraceSpecRead,
  TraceSpecSkipped,
} from '@devdigest/shared';
import { buildRunTrace } from '../src/platform/trace-builder.js';

/**
 * Plan 008 C-9, C-10, C-11 field by field, H18 (server part: a trace stored before the feature
 * parses). Spec: specs/2026-12-03-project-context.md (C-9…C-11, NFR-3).
 */

const READ = { path: 'specs/a.md', type: 'specs', tokens: 120, via: 'agent' } as const;

describe('C-9 RunTrace.specs_read[] item', () => {
  it('has exactly path, type, tokens, via', () => {
    expect(Object.keys(TraceSpecRead.shape).sort()).toEqual(['path', 'tokens', 'type', 'via']);
    expect(TraceSpecRead.parse(READ)).toEqual(READ);
  });

  it.each(['path', 'type', 'tokens', 'via'] as const)('%s is required', (field) => {
    const { [field]: _omit, ...rest } = READ;
    expect(TraceSpecRead.safeParse(rest).success).toBe(false);
  });

  it('type is one of specs | docs | insights | other (the ContextDocType of AC-6)', () => {
    expect(ContextDocType.options).toEqual(['specs', 'docs', 'insights', 'other']);
    for (const type of ContextDocType.options) expect(TraceSpecRead.safeParse({ ...READ, type }).success).toBe(true);
    expect(TraceSpecRead.safeParse({ ...READ, type: 'skill' }).success).toBe(false);
  });

  it('tokens is an integer; path and via are strings, via may be `skill:<name>`', () => {
    expect(TraceSpecRead.safeParse({ ...READ, tokens: 1.5 }).success).toBe(false);
    expect(TraceSpecRead.safeParse({ ...READ, tokens: '120' }).success).toBe(false);
    expect(TraceSpecRead.safeParse({ ...READ, path: 7 }).success).toBe(false);
    expect(TraceSpecRead.safeParse({ ...READ, via: 7 }).success).toBe(false);
    expect(TraceSpecRead.safeParse({ ...READ, via: 'skill:owasp' }).success).toBe(true);
  });

  it('the old string item no longer parses (the stored shape changed)', () => {
    expect(TraceSpecRead.safeParse('specs/security-baseline.md').success).toBe(false);
  });
});

describe('C-10 RunTrace.specs_skipped + SkippedDoc', () => {
  it('a skipped item has exactly path and reason', () => {
    expect(Object.keys(TraceSpecSkipped.shape).sort()).toEqual(['path', 'reason']);
    expect(TraceSpecSkipped.parse({ path: 'docs/x.md', reason: 'missing' })).toEqual({
      path: 'docs/x.md',
      reason: 'missing',
    });
  });

  it('reason is exactly missing | unreadable | too_large | over_budget', () => {
    expect(TraceSpecSkipped.shape.reason.options).toEqual(['missing', 'unreadable', 'too_large', 'over_budget']);
    for (const reason of ['missing', 'unreadable', 'too_large', 'over_budget']) {
      expect(TraceSpecSkipped.safeParse({ path: 'p.md', reason }).success).toBe(true);
    }
    expect(TraceSpecSkipped.safeParse({ path: 'p.md', reason: 'denied' }).success).toBe(false);
  });

  it.each(['path', 'reason'] as const)('%s is required', (field) => {
    const { [field]: _omit, ...rest } = { path: 'p.md', reason: 'missing' } as const;
    expect(TraceSpecSkipped.safeParse(rest).success).toBe(false);
  });

  it('specs_skipped on the trace is SkippedDoc[] | null and not required', () => {
    const base = traceFixture();
    const skipped = [{ path: 'docs/x.md', reason: 'over_budget' as const }];
    expect(RunTrace.parse({ ...base, specs_skipped: skipped }).specs_skipped).toEqual(skipped);
    expect(RunTrace.parse({ ...base, specs_skipped: [] }).specs_skipped).toEqual([]);
    expect(RunTrace.parse({ ...base, specs_skipped: null }).specs_skipped).toBeNull();
    expect(RunTrace.parse(base).specs_skipped).toBeUndefined();
    expect(RunTrace.safeParse({ ...base, specs_skipped: [{ path: 'x', reason: 'nope' }] }).success).toBe(false);
  });
});

describe('C-11 RunTrace.prompt_assembly.specs_tokens', () => {
  const pa = { system: 's', user: 'u' };
  it('is an integer, null, or absent', () => {
    expect(PromptAssembly.parse({ ...pa, specs_tokens: 321 }).specs_tokens).toBe(321);
    expect(PromptAssembly.parse({ ...pa, specs_tokens: 0 }).specs_tokens).toBe(0);
    expect(PromptAssembly.parse({ ...pa, specs_tokens: null }).specs_tokens).toBeNull();
    expect(PromptAssembly.parse(pa).specs_tokens).toBeUndefined();
    expect(PromptAssembly.safeParse({ ...pa, specs_tokens: 1.5 }).success).toBe(false);
    expect(PromptAssembly.safeParse({ ...pa, specs_tokens: '321' }).success).toBe(false);
  });
});

describe('H18 NFR-3 — a trace stored before the feature still parses', () => {
  it('specs_read [], no specs_skipped, no specs_tokens → parses, the new fields read as absent', () => {
    const old = traceFixture();
    expect(old).not.toHaveProperty('specs_skipped');
    expect(old.prompt_assembly).not.toHaveProperty('specs_tokens');
    const parsed = RunTrace.parse(old);
    expect(parsed.specs_read).toEqual([]);
    expect(parsed.specs_skipped ?? null).toBeNull();
    expect(parsed.prompt_assembly.specs_tokens ?? null).toBeNull();
  });

  it('a pre-feature trace written as JSON text (the jsonb document) parses', () => {
    const json = JSON.stringify(traceFixture());
    expect(() => RunTrace.parse(JSON.parse(json))).not.toThrow();
  });
});

describe('buildRunTrace keeps the C-9 items it is given', () => {
  it('specsRead objects reach the trace and validate', () => {
    const trace = buildRunTrace({
      config: { agent: 'A', model: 'm' },
      stats: { duration_ms: 1, tokens_in: 1, tokens_out: 1, findings: 0, grounding: '0/0 passed' },
      promptAssembly: { system: 's', user: 'u' },
      toolCalls: [],
      rawOutput: '{}',
      memoryPulled: [],
      specsRead: [READ, { path: 'docs/b.md', type: 'docs', tokens: 7, via: 'skill:owasp' }],
      log: [],
    });
    expect(trace.specs_read).toEqual([READ, { path: 'docs/b.md', type: 'docs', tokens: 7, via: 'skill:owasp' }]);
  });
});

function traceFixture() {
  return {
    config: { agent: 'Security Reviewer', version: '3', provider: 'openai', model: 'gpt-4.1', pr: 482, source: 'local' },
    stats: { duration_ms: 8200, tokens_in: 100, tokens_out: 10, cost_usd: null, findings: 1, grounding: '1/1 passed' },
    prompt_assembly: { system: 's', skills: null, memory: null, specs: null, user: 'u' },
    tool_calls: [],
    raw_output: '{}',
    memory_pulled: [],
    specs_read: [],
    log: [{ t: '00.00', kind: 'info', msg: 'started' }],
  };
}
