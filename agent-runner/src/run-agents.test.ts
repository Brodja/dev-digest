// Covers:
// - AC-1/U-1: every manifest is reviewed in file name order; one post per agent (pr_comment -> 2 comments);
//   the result file exists before the first post; title and description reach the model only inside <untrusted>
// - AC-2: a valid, an invalid and a throwing manifest -> done, failed, failed, 1 post, exit 1; a rejected post
//   keeps its item `done` (exit 1); an unreadable diff fails every agent; no manifest -> exit 1, no file;
//   an empty OPENROUTER_API_KEY -> 0 model calls, all failed, the log names the key
// - AC-3/U-2: a change under .devdigest/ or .github/workflows/ (also a rename out of it, a quoted path) warns in
//   every post and in the log (also with post mode none); only such files -> 0 model calls, `comment`, exit 0,
//   also with an empty key; only src/a.ts -> no warning
// - NFR-1: one engine call per valid manifest, none for an empty key or for a PR with only DevDigest files
// - NFR-2: neither fake secret in the result file, the posts or the job log (model error quotes the key, fetch error
//   quotes the token); the result file holds no finding text and no error text
// - C-2: a `done` and a `failed` item field by field, no extra field; the file is an array; a clock that steps back
//   gives duration 0, not a failed review
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, existsSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { LLMProvider, StructuredResult, Review } from '@devdigest/shared';
import { CiResultFile } from '@devdigest/shared';
import { runCi, PROTECTED_FILES_WARNING, type RunCiDeps } from './run.js';
import type { FetchLike } from './github.js';

const HEAD_SHA = 'b'.repeat(40);
const TOKEN = 'ghp_FAKE_TOKEN_for_tests_123';
const KEY = 'sk-or-FAKE-KEY-for-tests-456';

const SRC_DIFF = `diff --git a/src/a.ts b/src/a.ts
--- a/src/a.ts
+++ b/src/a.ts
@@ -1,2 +1,3 @@
 const a = 1;
+const b = 2;
 export {};
`;
const MANIFEST_SECTION = `diff --git a/.devdigest/agents/a.yaml b/.devdigest/agents/a.yaml
--- a/.devdigest/agents/a.yaml
+++ b/.devdigest/agents/a.yaml
@@ -1,1 +1,2 @@
 name: "x"
+version: 2
`;
const WORKFLOW_SECTION = `diff --git a/.github/workflows/devdigest-review.yml b/.github/workflows/devdigest-review.yml
--- a/.github/workflows/devdigest-review.yml
+++ b/.github/workflows/devdigest-review.yml
@@ -1,1 +1,2 @@
 name: DevDigest Review
+# edited
`;

const manifest = (name: string, extra: Record<string, string> = {}) =>
  Object.entries({
    name: `"${name}"`,
    version: '4',
    provider: '"openrouter"',
    model: '"vendor/model-x"',
    system_prompt: `"Review as ${name}."`,
    skills: '[]',
    strategy: '"single-pass"',
    ci_fail_on: '"critical"',
    ...extra,
  })
    .map(([k, v]) => `${k}: ${v}`)
    .join('\n');

const CLEAN: Review = { verdict: 'approve', summary: 'fine', score: 95, findings: [] };
const CRITICAL: Review = {
  verdict: 'approve',
  summary: 'x',
  score: 50,
  findings: [
    {
      id: 'f1',
      severity: 'CRITICAL',
      category: 'security',
      title: 'SECRET-FINDING-TITLE',
      file: 'src/a.ts',
      start_line: 2,
      end_line: 2,
      rationale: 'SECRET-FINDING-RATIONALE',
      confidence: 0.9,
      kind: 'finding',
    },
  ],
};

function makeLlm(review: Review = CLEAN, opts: { throwOn?: string; throwMessage?: string } = {}) {
  const prompts: string[] = [];
  const llm: LLMProvider = {
    id: 'openrouter',
    async listModels() {
      return [];
    },
    async complete() {
      throw new Error('unused');
    },
    async completeStructured<T>(req: { messages: { role: string; content: string }[] }): Promise<StructuredResult<T>> {
      const all = req.messages.map((m) => m.content).join('\n');
      prompts.push(all);
      if (opts.throwOn && all.includes(opts.throwOn)) throw new Error(opts.throwMessage ?? 'model failed');
      return {
        data: review as unknown as T,
        model: 'vendor/model-x',
        tokensIn: 1,
        tokensOut: 1,
        costUsd: 0.002,
        raw: '{}',
        attempts: 1,
      };
    },
    async embed() {
      return [];
    },
  };
  return { llm, prompts };
}

function makeFetch(opts: { reject?: boolean; onCall?: () => void } = {}) {
  const calls: { url: string; body: { body: string; event?: string } }[] = [];
  const fetchImpl = (async (input: unknown, init?: RequestInit) => {
    opts.onCall?.();
    calls.push({ url: String(input), body: JSON.parse(String(init?.body ?? '{}')) });
    return new Response('{}', { status: opts.reject ? 500 : 200 });
  }) as unknown as FetchLike;
  return { fetchImpl, calls };
}

describe('runCi — several agents, failures, protected files', () => {
  let dir: string;
  let resultPath: string;
  let logs: string[];

  beforeEach(() => {
    dir = mkdtempSync(path.join(tmpdir(), 'devdigest-runner-agents-'));
    mkdirSync(path.join(dir, 'agents'), { recursive: true });
    mkdirSync(path.join(dir, 'skills'), { recursive: true });
    writeFileSync(
      path.join(dir, 'event.json'),
      JSON.stringify({
        pull_request: {
          number: 7,
          title: 'TITLE-OF-THE-PR',
          body: 'BODY-OF-THE-PR',
          head: { sha: HEAD_SHA, repo: { fork: false } },
        },
      }),
    );
    resultPath = path.join(dir, 'devdigest-result.json');
    logs = [];
  });
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  const put = (file: string, text: string) => writeFileSync(path.join(dir, 'agents', file), text);

  function deps(over: Partial<RunCiDeps> = {}): RunCiDeps {
    return {
      devdigestDir: dir,
      env: {
        GITHUB_REPOSITORY: 'acme/widgets',
        GITHUB_EVENT_PATH: path.join(dir, 'event.json'),
        GITHUB_TOKEN: TOKEN,
        OPENROUTER_API_KEY: KEY,
      },
      llm: makeLlm().llm,
      postAs: 'pr_comment',
      resultPath,
      fetchImpl: makeFetch().fetchImpl,
      fetchDiff: async () => SRC_DIFF,
      log: (l) => logs.push(l),
      ...over,
    };
  }
  const readItems = () => JSON.parse(readFileSync(resultPath, 'utf8')) as Array<Record<string, unknown>>;

  it('AC-1: reviews b.yaml and a.yaml in file name order; two comments; the file exists at the first post', async () => {
    put('b.yaml', manifest('Agent B'));
    put('a.yaml', manifest('Agent A'));
    const stub = makeLlm();
    let existedAtFirstPost: boolean | null = null;
    const { fetchImpl, calls } = makeFetch({
      onCall: () => {
        existedAtFirstPost ??= existsSync(resultPath);
      },
    });
    const result = await runCi(deps({ llm: stub.llm, fetchImpl }));

    expect(result.exitCode).toBe(0);
    expect(readItems().map((i) => i.slug)).toEqual(['a', 'b']);
    expect(calls).toHaveLength(2);
    expect(calls.every((c) => c.url.endsWith('/issues/7/comments'))).toBe(true);
    expect(calls[0]!.body.body).toContain('Agent A');
    expect(calls[1]!.body.body).toContain('Agent B');
    expect(existedAtFirstPost).toBe(true);
    // NFR-1: one engine call per valid manifest
    expect(stub.prompts).toHaveLength(2);
    // U-1: title and description only inside an untrusted block
    const prompt = stub.prompts[0]!;
    const block = prompt.match(/<untrusted source="pr-description">[\s\S]*?<\/untrusted>/)![0];
    expect(block).toContain('TITLE-OF-THE-PR');
    expect(block).toContain('BODY-OF-THE-PR');
    expect(prompt.replace(block, '')).not.toContain('TITLE-OF-THE-PR');
  });

  it('AC-2: valid + invalid + throwing manifest -> done, failed, failed; one post; exit 1; the file is written', async () => {
    put('a.yaml', manifest('Good'));
    put('b.yaml', 'name: "bad"\nci_fail_on: "sometimes"\n');
    put('c.yaml', manifest('Boom', { system_prompt: '"BOOM-PROMPT"' }));
    const stub = makeLlm(CLEAN, { throwOn: 'BOOM-PROMPT' });
    const { fetchImpl, calls } = makeFetch();
    const result = await runCi(deps({ llm: stub.llm, fetchImpl }));

    expect(readItems().map((i) => [i.slug, i.status])).toEqual([
      ['a', 'done'],
      ['b', 'failed'],
      ['c', 'failed'],
    ]);
    expect(readItems()[1]!.agent).toBe('b'); // invalid manifest -> the slug
    expect(readItems()[2]!.agent).toBe('Boom');
    expect(calls).toHaveLength(1);
    expect(result.exitCode).toBe(1);
  });

  it('AC-2: a rejected post keeps its item done, and the exit is 1', async () => {
    put('a.yaml', manifest('Good'));
    const { fetchImpl } = makeFetch({ reject: true });
    const result = await runCi(deps({ fetchImpl }));

    expect(readItems()[0]!.status).toBe('done');
    expect(result.exitCode).toBe(1);
  });

  it('AC-2: an unreadable diff fails every agent, no model call, exit 1', async () => {
    put('a.yaml', manifest('A'));
    put('b.yaml', manifest('B'));
    const stub = makeLlm();
    const result = await runCi(
      deps({
        llm: stub.llm,
        fetchDiff: async () => {
          throw new Error('diff unavailable');
        },
      }),
    );

    expect(readItems().map((i) => i.status)).toEqual(['failed', 'failed']);
    expect(stub.prompts).toHaveLength(0);
    expect(result.exitCode).toBe(1);
  });

  it('AC-2: no manifest at all -> exit 1, no file, a FAILED outcome (never an empty array)', async () => {
    const stub = makeLlm();
    const result = await runCi(deps({ llm: stub.llm }));

    expect(result.exitCode).toBe(1);
    expect(result.items).toBeNull();
    expect(result.error).toBeTruthy();
    expect(existsSync(resultPath)).toBe(false);
    expect(stub.prompts).toHaveLength(0);
  });

  it('AC-2 / NFR-1: an empty OPENROUTER_API_KEY -> 0 model calls, all failed, the log names the key', async () => {
    put('a.yaml', manifest('A'));
    put('b.yaml', manifest('B'));
    const stub = makeLlm();
    const result = await runCi(
      deps({ llm: stub.llm, env: { ...deps().env, OPENROUTER_API_KEY: '' } }),
    );

    expect(stub.prompts).toHaveLength(0);
    expect(readItems().map((i) => i.status)).toEqual(['failed', 'failed']);
    expect(logs.join('\n')).toContain('OPENROUTER_API_KEY');
    expect(result.exitCode).toBe(1);
  });

  it('AC-3: a diff with .devdigest/agents/a.yaml and src/a.ts -> the post starts with the warning; the prompt holds only src/a.ts', async () => {
    put('a.yaml', manifest('A'));
    const stub = makeLlm();
    const { fetchImpl, calls } = makeFetch();
    await runCi(deps({ llm: stub.llm, fetchImpl, fetchDiff: async () => MANIFEST_SECTION + SRC_DIFF }));

    expect(calls[0]!.body.body.startsWith(PROTECTED_FILES_WARNING)).toBe(true);
    expect(PROTECTED_FILES_WARNING).toBe(
      'This PR changes DevDigest files or a workflow. The reviewer came from the base branch and did not read these changes. Check them by hand.',
    );
    expect(stub.prompts).toHaveLength(1);
    expect(stub.prompts[0]).toContain('src/a.ts');
    expect(stub.prompts[0]).not.toContain('.devdigest/agents/a.yaml');
    expect(logs.join('\n')).toContain(PROTECTED_FILES_WARNING);
  });

  it('AC-3 / NFR-1: only a workflow file -> the warning, 0 model calls, verdict comment, 0 findings, exit 0', async () => {
    put('a.yaml', manifest('A'));
    put('b.yaml', manifest('B'));
    const stub = makeLlm();
    const { fetchImpl, calls } = makeFetch();
    const result = await runCi(deps({ llm: stub.llm, fetchImpl, fetchDiff: async () => WORKFLOW_SECTION }));

    expect(stub.prompts).toHaveLength(0);
    expect(result.exitCode).toBe(0);
    const items = readItems();
    expect(items.map((i) => [i.status, i.verdict, i.findings_count])).toEqual([
      ['done', 'comment', 0],
      ['done', 'comment', 0],
    ]);
    expect(calls).toHaveLength(2);
    expect(calls.every((c) => c.body.body.startsWith(PROTECTED_FILES_WARNING))).toBe(true);
  });

  it('AC-3: only workflow files with an empty key (and an invalid manifest) -> still comment, exit 0', async () => {
    put('a.yaml', 'not: [valid');
    const stub = makeLlm();
    const result = await runCi(
      deps({
        llm: stub.llm,
        env: { ...deps().env, OPENROUTER_API_KEY: '' },
        fetchDiff: async () => WORKFLOW_SECTION,
      }),
    );

    expect(result.exitCode).toBe(0);
    expect(readItems()[0]).toMatchObject({ slug: 'a', agent: 'a', verdict: 'comment', findings_count: 0 });
    expect(stub.prompts).toHaveLength(0);
  });

  it('AC-3: a rename out of .devdigest/ warns; the log has the warning also with post mode none', async () => {
    put('a.yaml', manifest('A'));
    const rename = `diff --git a/.devdigest/agents/old.yaml b/src/moved.ts
similarity index 90%
rename from .devdigest/agents/old.yaml
rename to src/moved.ts
`;
    const stub = makeLlm();
    const { fetchImpl, calls } = makeFetch();
    await runCi(deps({ llm: stub.llm, fetchImpl, postAs: 'none', fetchDiff: async () => rename + SRC_DIFF }));

    expect(logs.join('\n')).toContain(PROTECTED_FILES_WARNING);
    expect(calls).toHaveLength(0);
    expect(stub.prompts).toHaveLength(1);
  });

  it('AC-3: a rename from `a b/…` into .devdigest/ -> the warning starts the post, the prompt lacks the section', async () => {
    put('a.yaml', manifest('A'));
    const rename = `diff --git a/a b/x.yaml b/.devdigest/agents/x.yaml
similarity index 90%
rename from a b/x.yaml
rename to .devdigest/agents/x.yaml
`;
    const stub = makeLlm();
    const { fetchImpl, calls } = makeFetch();
    await runCi(deps({ llm: stub.llm, fetchImpl, fetchDiff: async () => rename + SRC_DIFF }));

    expect(calls[0]!.body.body.startsWith(PROTECTED_FILES_WARNING)).toBe(true);
    expect(stub.prompts).toHaveLength(1);
    expect(stub.prompts[0]).toContain('src/a.ts');
    expect(stub.prompts[0]).not.toContain('.devdigest/agents/x.yaml');
    expect(stub.prompts[0]).not.toContain('rename from');
  });

  it('AC-3: a quoted path under .devdigest/ is protected (no model call)', async () => {
    put('a.yaml', manifest('A'));
    const quoted = `diff --git "a/.devdigest/agents/caf\\303\\251.yaml" "b/.devdigest/agents/caf\\303\\251.yaml"
--- "a/.devdigest/agents/caf\\303\\251.yaml"
+++ "b/.devdigest/agents/caf\\303\\251.yaml"
@@ -1,1 +1,2 @@
 x
+y
`;
    const stub = makeLlm();
    await runCi(deps({ llm: stub.llm, fetchDiff: async () => quoted }));

    expect(stub.prompts).toHaveLength(0);
    expect(logs.join('\n')).toContain(PROTECTED_FILES_WARNING);
  });

  it('AC-3: only src/a.ts -> no warning anywhere', async () => {
    put('a.yaml', manifest('A'));
    const { fetchImpl, calls } = makeFetch();
    await runCi(deps({ fetchImpl }));

    expect(calls[0]!.body.body).not.toContain('This PR changes DevDigest files');
    expect(logs.join('\n')).not.toContain('This PR changes DevDigest files');
  });

  it('C-2: a clock that steps back during a review gives duration 0, the review stays done', async () => {
    put('a.yaml', manifest('Good'));
    const ticks = [5_000, 4_000];
    await runCi(deps({ now: () => ticks.shift() ?? 4_000 }));
    // Expected: C-2 takes no negative duration, and the finished review must not become `failed` for it.
    expect(readItems()[0]).toMatchObject({ status: 'done', duration_ms: 0 });
  });

  it('C-2: a done and a failed item, field by field, no extra field; the file is an array', async () => {
    put('a.yaml', manifest('Good', { ci_fail_on: '"critical"' }));
    put('b.yaml', 'name: "bad"\n');
    const stub = makeLlm(CRITICAL);
    await runCi(deps({ llm: stub.llm }));

    const file = readItems();
    expect(CiResultFile.safeParse(file).success).toBe(true);
    expect(file[0]).toEqual({
      slug: 'a',
      agent: 'Good',
      agent_version: 4,
      status: 'done',
      model: 'vendor/model-x',
      verdict: 'request_changes',
      findings_count: 1,
      critical: 1,
      warning: 0,
      suggestion: 0,
      cost_usd: 0.002,
      duration_ms: expect.any(Number),
      pr_number: 7,
      commit_sha: HEAD_SHA,
      runner_version: expect.any(String),
    });
    expect(file[1]).toEqual({
      slug: 'b',
      agent: 'b',
      agent_version: null,
      status: 'failed',
      model: null,
      verdict: null,
      findings_count: null,
      critical: null,
      warning: null,
      suggestion: null,
      cost_usd: null,
      duration_ms: null,
      pr_number: 7,
      commit_sha: HEAD_SHA,
      runner_version: expect.any(String),
    });
    // NFR-2: no finding text and no error text in the file
    const text = readFileSync(resultPath, 'utf8');
    expect(text).not.toContain('SECRET-FINDING');
    expect(text).not.toMatch(/validation|failed validation|Cannot read/i);
  });

  it('NFR-2: a model error quoting the key and a fetch error quoting the token leave neither in the file, the posts or the log', async () => {
    put('a.yaml', manifest('A', { system_prompt: '"BOOM-PROMPT"' }));
    put('b.yaml', manifest('B'));
    const stub = makeLlm(CLEAN, { throwOn: 'BOOM-PROMPT', throwMessage: `401 for Bearer ${KEY}` });
    const posts: string[] = [];
    const fetchImpl = (async (_u: unknown, init?: RequestInit) => {
      posts.push(String(init?.body));
      throw new Error(`fetch failed: Authorization: Bearer ${TOKEN}`);
    }) as unknown as FetchLike;
    await runCi(deps({ llm: stub.llm, fetchImpl }));

    const everything = [readFileSync(resultPath, 'utf8'), ...posts, ...logs, ...stub.prompts].join('\n');
    expect(everything).not.toContain(KEY);
    expect(everything).not.toContain(TOKEN);
    // the cause stays readable
    expect(logs.join('\n')).toContain('401 for Bearer ***');
  });
});
