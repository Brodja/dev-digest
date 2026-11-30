import { describe, it, expect } from 'vitest';
import type { IntentSource } from '@devdigest/shared';
import { buildMissingContext } from '../src/modules/intent/helpers.js';
import { buildIntentMessages } from '../src/modules/intent/prompt.js';

/** Plan 002 F7 / F8: missing-context de-duplication and the classifier scope rule. */

const src = (kind: IntentSource['kind'], ref: string, status: IntentSource['status'], reason: string | null = null): IntentSource => ({
  kind, ref, status, reason, chars: 0, tokens: 0,
});
const ok = { bodyEmpty: false, filesEmpty: false };
const system = (): string => {
  const m = buildIntentMessages({ title: 't', body: 'b', files: [], refs: [], unavailable: [] })[0];
  return m?.content ?? '';
};

describe('F7 buildMissingContext drops model lines that retell an unavailable ref', () => {
  const unavailable = [src('url', 'https://Example.com/Spec', 'unavailable', 'blocked_host')];

  it('drops a model entry that mentions the ref, case-insensitively; keeps unrelated ones', () => {
    const out = buildMissingContext(unavailable, ok, [
      'Could not read HTTPS://EXAMPLE.COM/SPEC for the design',
      'Rollout plan is not described',
    ]);
    expect(out).toEqual(['url https://Example.com/Spec: blocked_host', 'Rollout plan is not described']);
  });

  it('does not treat a used (readable) ref as a known gap', () => {
    const out = buildMissingContext([src('repo_file', 'docs/plan.md', 'used')], ok, ['docs/plan.md is vague']);
    expect(out).toEqual(['docs/plan.md is vague']);
  });

  it('still dedupes and caps at 8 after filtering', () => {
    const out = buildMissingContext(unavailable, { bodyEmpty: true, filesEmpty: true }, [
      'mentions https://example.com/spec here',
      'Gap A', 'gap a', ...Array.from({ length: 12 }, (_, i) => `extra ${i}`),
    ]);
    expect(out).toHaveLength(8);
    expect(out.some((l) => l.includes('mentions'))).toBe(false);
    expect(out.filter((l) => l.toLowerCase() === 'gap a')).toHaveLength(1);
  });
});

describe('F7/F8 classifier system prompt', () => {
  it('tells the model not to repeat unavailable references in missing_context (F7)', () => {
    const sys = system();
    expect(sys).toMatch(/unavailable references are reported separately/i);
    expect(sys).toMatch(/do not repeat them in missing_context/i);
  });

  it('says linked issues/PRs/documents are context and enter in_scope only when title, description or files show the work (F8)', () => {
    const sys = system();
    expect(sys).toMatch(/Linked issues, pull requests and documents are context, not scope/);
    expect(sys).toMatch(/in_scope only when\s+the PR title, the description or the changed files show/);
    expect(sys).toMatch(/a mention alone is not enough/);
  });
});
