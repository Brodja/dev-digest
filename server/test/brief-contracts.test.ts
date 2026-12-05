import { describe, it, expect } from 'vitest';
import {
  Dropped,
  MissingInput,
  PrBriefRecord,
  ReviewFocusItem,
  Risk,
  SpecSkipped,
  SpecUsed,
} from '@devdigest/shared';

/**
 * Plan 010 H27-H33 (schema level): the Zod contracts of the PR brief against the
 * field tables C-1...C-7 of the spec — type, required, range. The integration test
 * (brief.it.test.ts) compares the real API bodies with the same tables.
 */

const RISK = { kind: 'security', title: 't', explanation: 'e', severity: 'high', file_refs: ['src/a.ts'] };
const RECORD = {
  pr_id: '7d444840-9dc0-4e9f-8e8a-5d4b5f1f3c11',
  head_sha: 'sha-1',
  stale: false,
  generated_at: '2026-12-04T10:00:00.000Z',
  provider: 'openrouter',
  model: 'deepseek/deepseek-v4-flash',
  summary: 'Adds a limiter.',
  risks: { risks: [RISK] },
  review_focus: [{ file: 'src/a.ts', line: 12, reason: 'start here' }],
  intent: { intent: 'x', in_scope: ['a'], out_of_scope: [] },
  blast: { changed_symbols: [], downstream: [], summary: 's' },
  history: null,
  missing_inputs: [{ input: 'intent', reason: 'not_computed' }],
  specs_used: [{ path: 'docs/spec.md', tokens: 120 }],
  specs_skipped: [{ path: 'docs/old.md', reason: 'missing' }],
  dropped: { risks: 1, review_focus: 2 },
  tokens_in: 100,
  tokens_out: 50,
  cost_usd: 0.002,
};

const without = (obj: Record<string, unknown>, key: string) => {
  const { [key]: _gone, ...rest } = obj;
  return rest;
};

describe('C-1 PrBriefRecord', () => {
  it('accepts a full record', () => {
    expect(PrBriefRecord.safeParse(RECORD).success).toBe(true);
  });

  it('nullable fields: intent, blast and cost_usd may be null; history is always null', () => {
    expect(PrBriefRecord.safeParse({ ...RECORD, intent: null, blast: null, cost_usd: null }).success).toBe(true);
    expect(PrBriefRecord.safeParse({ ...RECORD, history: { history: [] } }).success).toBe(false);
    expect(PrBriefRecord.safeParse(without(RECORD, 'history')).success).toBe(false);
  });

  it.each(Object.keys(RECORD))('%s is required', (field) => {
    expect(PrBriefRecord.safeParse(without(RECORD, field)).success).toBe(false);
  });

  it.each([
    ['pr_id', 'not-a-uuid'],
    ['pr_id', 7],
    ['head_sha', 42],
    ['stale', 'false'],
    ['generated_at', 'yesterday'],
    ['generated_at', 1700000000],
    ['provider', 'gemini'],
    ['model', 7],
    ['summary', ''],
    ['risks', [RISK]],
    ['review_focus', {}],
    ['intent', 'x'],
    ['blast', { changed_symbols: [] }],
    ['missing_inputs', {}],
    ['specs_used', 'none'],
    ['specs_skipped', null],
    ['dropped', { risks: 1 }],
    ['tokens_in', 1.5],
    ['tokens_in', '100'],
    ['tokens_out', 0.5],
    ['cost_usd', '0.002'],
  ])('rejects %s = %j', (field, value) => {
    expect(PrBriefRecord.safeParse({ ...RECORD, [field]: value }).success).toBe(false);
  });

  it('summary takes 1 to 600 characters', () => {
    expect(PrBriefRecord.safeParse({ ...RECORD, summary: 'x' }).success).toBe(true);
    expect(PrBriefRecord.safeParse({ ...RECORD, summary: 'x'.repeat(600) }).success).toBe(true);
    expect(PrBriefRecord.safeParse({ ...RECORD, summary: 'x'.repeat(601) }).success).toBe(false);
  });

  it.each(['openai', 'anthropic', 'openrouter'])('provider %s is accepted', (provider) => {
    expect(PrBriefRecord.safeParse({ ...RECORD, provider }).success).toBe(true);
  });
});

describe('C-2 Risk', () => {
  it('accepts the five fields', () => {
    expect(Risk.safeParse(RISK).success).toBe(true);
  });

  it.each(Object.keys(RISK))('%s is required', (field) => {
    expect(Risk.safeParse(without(RISK, field)).success).toBe(false);
  });

  it('file_refs has at least one path', () => {
    expect(Risk.safeParse({ ...RISK, file_refs: [] }).success).toBe(false);
    expect(Risk.safeParse({ ...RISK, file_refs: ['a.ts', 'b.ts'] }).success).toBe(true);
    expect(Risk.safeParse({ ...RISK, file_refs: [7] }).success).toBe(false);
  });

  it('a record with a risk without a reference is rejected', () => {
    expect(PrBriefRecord.safeParse({ ...RECORD, risks: { risks: [{ ...RISK, file_refs: [] }] } }).success).toBe(false);
  });

  it('severity is high, medium or low', () => {
    for (const severity of ['high', 'medium', 'low']) expect(Risk.safeParse({ ...RISK, severity }).success).toBe(true);
    for (const severity of ['critical', 'HIGH', '']) expect(Risk.safeParse({ ...RISK, severity }).success).toBe(false);
  });

  it('kind is free text (any string)', () => {
    expect(Risk.safeParse({ ...RISK, kind: 'anything the model says' }).success).toBe(true);
  });
});

describe('C-3 ReviewFocusItem', () => {
  const item = { file: 'src/a.ts', line: 12, reason: 'r' };

  it('accepts file, line and reason', () => {
    expect(ReviewFocusItem.safeParse(item).success).toBe(true);
  });

  it.each(Object.keys(item))('%s is required', (field) => {
    expect(ReviewFocusItem.safeParse(without(item, field)).success).toBe(false);
  });

  it('line is an integer from 0 up (0 = the whole file)', () => {
    expect(ReviewFocusItem.safeParse({ ...item, line: 0 }).success).toBe(true);
    expect(ReviewFocusItem.safeParse({ ...item, line: -1 }).success).toBe(false);
    expect(ReviewFocusItem.safeParse({ ...item, line: 1.5 }).success).toBe(false);
    expect(ReviewFocusItem.safeParse({ ...item, line: '3' }).success).toBe(false);
  });
});

describe('C-4 MissingInput', () => {
  const INPUTS = ['intent', 'blast', 'diff', 'pr_description', 'linked_issue', 'specs'];
  const REASONS = [
    'not_computed',
    'stale',
    'flag_off',
    'index_failed',
    'index_partial',
    'repo_too_large',
    'no_data',
    'failed',
    'not_loaded',
    'empty',
    'not_referenced',
    'github_unavailable',
    'not_found',
    'truncated',
    'none_attached',
  ];

  it('input is one of the six inputs', () => {
    expect([...MissingInput.shape.input.options].sort()).toEqual([...INPUTS].sort());
    expect(MissingInput.safeParse({ input: 'history', reason: 'empty' }).success).toBe(false);
  });

  it('reason is one of the fifteen values of the table', () => {
    expect([...MissingInput.shape.reason.options].sort()).toEqual([...REASONS].sort());
    expect(MissingInput.safeParse({ input: 'intent', reason: 'because' }).success).toBe(false);
  });

  it('both fields are required', () => {
    expect(MissingInput.safeParse({ input: 'intent' }).success).toBe(false);
    expect(MissingInput.safeParse({ reason: 'stale' }).success).toBe(false);
    expect(MissingInput.safeParse({ input: 'intent', reason: 'stale' }).success).toBe(true);
  });
});

describe('C-5 SpecUsed / C-6 SpecSkipped', () => {
  it('SpecUsed: path string, tokens integer, both required', () => {
    expect(SpecUsed.safeParse({ path: 'docs/a.md', tokens: 10 }).success).toBe(true);
    expect(SpecUsed.safeParse({ path: 'docs/a.md', tokens: 1.5 }).success).toBe(false);
    expect(SpecUsed.safeParse({ path: 'docs/a.md' }).success).toBe(false);
    expect(SpecUsed.safeParse({ tokens: 1 }).success).toBe(false);
  });

  it('SpecSkipped: path string, reason missing | unreadable | too_large | over_budget', () => {
    expect([...SpecSkipped.shape.reason.options].sort()).toEqual(['missing', 'over_budget', 'too_large', 'unreadable']);
    expect(SpecSkipped.safeParse({ path: 'docs/a.md', reason: 'missing' }).success).toBe(true);
    expect(SpecSkipped.safeParse({ path: 'docs/a.md', reason: 'truncated' }).success).toBe(false);
    expect(SpecSkipped.safeParse({ reason: 'missing' }).success).toBe(false);
    expect(SpecSkipped.safeParse({ path: 'docs/a.md' }).success).toBe(false);
  });
});

describe('C-7 Dropped', () => {
  it('risks and review_focus are integers from 0 up, both required', () => {
    expect(Dropped.safeParse({ risks: 0, review_focus: 0 }).success).toBe(true);
    expect(Dropped.safeParse({ risks: -1, review_focus: 0 }).success).toBe(false);
    expect(Dropped.safeParse({ risks: 0, review_focus: -1 }).success).toBe(false);
    expect(Dropped.safeParse({ risks: 0.5, review_focus: 0 }).success).toBe(false);
    expect(Dropped.safeParse({ risks: 0 }).success).toBe(false);
    expect(Dropped.safeParse({ review_focus: 0 }).success).toBe(false);
  });
});
