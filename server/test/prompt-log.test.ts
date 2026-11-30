import { describe, it, expect } from 'vitest';
import type { PromptAssembly, TraceSkill, UnifiedDiff } from '@devdigest/shared';
import { buildPromptLog, isPromptLogVerbose, type PromptLogInput } from '../src/modules/reviews/prompt-log.js';
import { loadConfig } from '../src/platform/config.js';
import { TiktokenTokenizer } from '../src/adapters/tokenizer/index.js';

/** Plan 002 F6: the `review.prompt` record is metadata only. */

const tok = new TiktokenTokenizer();
const countTokens = (t: string) => tok.count(t);

const M = {
  system: 'SYSMARKER-7f3a you are a careful reviewer',
  skills: 'SKILLMARKER-91bc skill body text',
  intent: 'INTENTMARKER-22de the intent block',
  pr: 'PRBODYMARKER-5c10 the pull request body',
  callers: 'CALLERSMARKER-aa01 callers digest',
  repoMap: 'REPOMAPMARKER-b2c3 repo map',
  memory: 'MEMMARKER-d4e5 memory',
  specs: 'SPECMARKER-f6a7 specs',
  diffLine: 'DIFFLINEMARKER-0b1c secret_token = 1',
  user: 'USERMARKER-3d4e the user message',
};
const ALL_MARKERS = Object.values(M).map((m) => m.split(' ')[0] as string);

const assembly: PromptAssembly = {
  system: M.system,
  skills: M.skills,
  intent: M.intent,
  pr_description: M.pr,
  callers: M.callers,
  repo_map: M.repoMap,
  memory: M.memory,
  specs: M.specs,
  user: M.user,
};
const diff: UnifiedDiff = {
  raw: [
    'diff --git a/src/a.ts b/src/a.ts',
    '--- a/src/a.ts',
    '+++ b/src/a.ts',
    '@@ -1,1 +1,2 @@',
    ` context`,
    `+${M.diffLine}`,
    'diff --git a/src/b.ts b/src/b.ts',
    '--- a/src/b.ts',
    '+++ b/src/b.ts',
    '@@ -1,1 +1,1 @@',
    '-old',
    '+new',
  ].join('\n'),
  files: [
    { path: 'src/a.ts', additions: 1, deletions: 0, hunks: [] },
    { path: 'src/b.ts', additions: 1, deletions: 1, hunks: [] },
  ],
};
const skills: TraceSkill[] = [{ id: 's1', name: 'sec-skill', version: 3, trusted: false, tokens: 11 }];

const base = (over: Partial<PromptLogInput> = {}): PromptLogInput => ({
  runId: 'r-1',
  prId: 'p-1',
  agent: { name: 'General', provider: 'openrouter', model: 'm-1' },
  assembly,
  diff,
  skills,
  mode: 'single',
  countTokens,
  verbose: false,
  ...over,
});

describe('F6 buildPromptLog (non-verbose)', () => {
  const rec = buildPromptLog(base());

  it('sections carry name/source/chars/exact tokens, in prompt order', () => {
    const expected = [
      ['system', 'trusted', M.system],
      ['skills', 'untrusted', M.skills],
      ['intent', 'untrusted', M.intent],
      ['pr_description', 'untrusted', M.pr],
      ['callers', 'untrusted', M.callers],
      ['repo_map', 'untrusted', M.repoMap],
      ['memory', 'trusted', M.memory],
      ['specs', 'untrusted', M.specs],
      ['diff', 'untrusted', diff.raw],
    ] as const;
    expect(rec.sections).toEqual(
      expected.map(([name, source, text]) => ({ name, source, chars: text.length, tokens: tok.count(text) })),
    );
    expect(rec.total_tokens).toBe(tok.count(M.system) + tok.count(M.user));
  });

  it('correlationId is run:<runId> and identity fields are copied', () => {
    expect(rec.correlationId).toBe('run:r-1');
    expect(rec).toMatchObject({ runId: 'r-1', prId: 'p-1', agent: 'General', provider: 'openrouter', model: 'm-1' });
    expect(rec.verbose).toBeUndefined();
  });

  it('omits absent or empty sections', () => {
    const r = buildPromptLog(base({ assembly: { system: M.system, user: M.user, skills: '', intent: null } }));
    expect(r.sections.map((s) => s.name)).toEqual(['system', 'diff']);
  });

  it('contains no prompt text', () => {
    const json = JSON.stringify(rec);
    for (const m of ALL_MARKERS) expect(json).not.toContain(m);
    expect(json).not.toContain('secret_token');
    expect(json).not.toContain('sha256');
  });
});

describe('F6 buildPromptLog (verbose)', () => {
  const rec = buildPromptLog(base({ verbose: true, mode: 'map-reduce' }));

  it('adds only metadata: sha256 prefix, files, skills, chunks', () => {
    for (const s of rec.sections) expect(s.sha256).toMatch(/^[0-9a-f]{12}$/);
    expect(rec.verbose?.mode).toBe('map-reduce');
    expect(rec.verbose?.files.map((f) => [f.path, f.additions, f.deletions])).toEqual([
      ['src/a.ts', 1, 0],
      ['src/b.ts', 1, 1],
    ]);
    expect(rec.verbose?.files.every((f) => f.tokens > 0)).toBe(true);
    expect(rec.verbose?.skills).toEqual([{ name: 'sec-skill', version: 3, tokens: 11 }]);
    expect(rec.verbose?.chunks?.map((c) => c.label)).toEqual(['src/a.ts', 'src/b.ts']);
  });

  it('chunks appear only in map-reduce mode', () => {
    expect(buildPromptLog(base({ verbose: true, mode: 'single' })).verbose?.chunks).toBeUndefined();
  });

  it('still contains no prompt text', () => {
    const json = JSON.stringify(rec);
    for (const m of ALL_MARKERS) expect(json).not.toContain(m);
    expect(json).not.toContain('secret_token');
  });

  it('sha256 is the 12-char prefix of the real digest', async () => {
    const { createHash } = await import('node:crypto');
    const want = createHash('sha256').update(M.system).digest('hex').slice(0, 12);
    expect(rec.sections[0]?.sha256).toBe(want);
  });
});

describe('F6 verbose gating', () => {
  it('isPromptLogVerbose is true only for development with the flag on', () => {
    expect(isPromptLogVerbose('development', true)).toBe(true);
    expect(isPromptLogVerbose('development', false)).toBe(false);
    expect(isPromptLogVerbose('test', true)).toBe(false);
    expect(isPromptLogVerbose('production', true)).toBe(false);
  });

  it.each(['test', 'production'])('flag on under NODE_ENV=%s yields the non-verbose record', (nodeEnv) => {
    const cfg = loadConfig({ NODE_ENV: nodeEnv, PROMPT_LOG_VERBOSE: 'true', DATABASE_URL: 'postgres://x/y' } as NodeJS.ProcessEnv);
    expect(cfg.promptLogVerbose).toBe(false);
    const verbose = isPromptLogVerbose(cfg.nodeEnv, cfg.promptLogVerbose);
    expect(buildPromptLog(base({ verbose }))).toEqual(buildPromptLog(base({ verbose: false })));
    // even if the raw flag were true, the NODE_ENV gate alone blocks it
    expect(buildPromptLog(base({ verbose: isPromptLogVerbose(nodeEnv, true) }))).toEqual(buildPromptLog(base()));
  });

  it('development + flag turns it on in config', () => {
    const cfg = loadConfig({ NODE_ENV: 'development', PROMPT_LOG_VERBOSE: 'true', DATABASE_URL: 'postgres://x/y' } as NodeJS.ProcessEnv);
    expect(cfg.promptLogVerbose).toBe(true);
    expect(isPromptLogVerbose(cfg.nodeEnv, cfg.promptLogVerbose)).toBe(true);
  });
});
