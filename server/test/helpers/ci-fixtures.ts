import type { CloneFiles, GitHubClient, LLMProvider, SecretsProvider } from '@devdigest/shared';
import { buildApp } from '../../src/app.js';
import { loadConfig } from '../../src/platform/config.js';
import { MockGitClient, MockGitHubClient } from '../../src/adapters/mocks.js';
import * as t from '../../src/db/schema.js';
import type { PgFixture } from './pg.js';

/** The built runner folder as an in-memory CloneFiles (CI has no `agent-runner/dist`). */
export const RUNNER_FILES: Record<string, string> = {
  'index.js': 'console.log("runner");\n',
  'package.json': '{"type":"module"}\n',
  'chunks/empty.txt': '',
};

export function memoryCloneFiles(files: Record<string, string> | null = RUNNER_FILES): CloneFiles {
  return {
    async list() {
      return files ? Object.keys(files) : null;
    },
    async stat(_root, rel) {
      const text = files?.[rel];
      return text === undefined
        ? ({ ok: false, reason: 'not_found' } as never)
        : { ok: true, sizeBytes: Buffer.byteLength(text) };
    },
    async readText(_root, rel) {
      const text = files?.[rel];
      return text === undefined
        ? ({ ok: false, reason: 'not_found' } as never)
        : { ok: true, text, sizeBytes: Buffer.byteLength(text) };
    },
  };
}

export type GhMethod = 'getDefaultBranch' | 'findOpenPr' | 'commitFiles' | 'openPullRequest';

/** MockGitHubClient with a call log, a switchable failure and a switchable "open PR". */
export class TestGitHub extends MockGitHubClient {
  calls: string[] = [];
  failAt: GhMethod | null = null;
  failWith: unknown = null;
  /** `null`: no open PR (default); a string: the URL of an open PR on the branch. */
  openPr: string | null = null;
  prUrl = 'https://github.com/acme/repo/pull/7';
  defaultBranch = 'main';
  committedFlag = true;

  private enter(method: GhMethod) {
    this.calls.push(method);
    if (this.failAt === method) throw this.failWith;
  }
  async getDefaultBranch() {
    this.enter('getDefaultBranch');
    return this.defaultBranch;
  }
  async findOpenPr(_r: never, _b: string) {
    this.enter('findOpenPr');
    return this.openPr ? { url: this.openPr } : null;
  }
  async commitFiles(r: never, p: never) {
    this.enter('commitFiles');
    await super.commitFiles(r, p);
    return { branch: (p as { branch: string }).branch, committed: this.committedFlag };
  }
  async openPullRequest(r: never, p: never) {
    this.enter('openPullRequest');
    await super.openPullRequest(r, p);
    return { url: this.prUrl };
  }
  /** Every call of any method of the client, including those that are not CI steps. */
  asClient(): GitHubClient {
    return new Proxy(this, {
      get: (target, prop, receiver) => {
        const v = Reflect.get(target, prop, receiver);
        if (typeof v !== 'function' || typeof prop !== 'string') return v;
        return (...args: unknown[]) => {
          if (!['getDefaultBranch', 'findOpenPr', 'commitFiles', 'openPullRequest'].includes(prop)) {
            this.calls.push(prop);
          }
          return (v as (...a: unknown[]) => unknown).apply(target, args);
        };
      },
    }) as unknown as GitHubClient;
  }
}

/**
 * A GitHub repository with a state: the files of `devdigest/ci` and its open PR, as GitHub keeps them.
 * The first export to arrive waits for a second one (at most `waitMs`), so two exports that are not
 * kept apart read the same state.
 */
export class StatefulGitHub extends TestGitHub {
  /** Path -> contents on `devdigest/ci`; the default branch is empty. */
  branch = new Map<string, string>();
  private arrived = 0;
  private release!: () => void;
  private second = new Promise<void>((resolve) => (this.release = resolve));

  constructor(private waitMs = 300) {
    super();
  }

  override async findOpenPr(r: never, b: string) {
    const found = await super.findOpenPr(r, b);
    this.arrived += 1;
    if (this.arrived === 2) this.release();
    if (this.arrived === 1) await Promise.race([this.second, new Promise((resolve) => setTimeout(resolve, this.waitMs))]);
    return found;
  }
  override async commitFiles(r: never, p: never) {
    const done = await super.commitFiles(r, p);
    const { from, files } = p as { from: 'branch' | 'base'; files: Array<{ path: string; contents: string }> };
    if (from === 'base') this.branch = new Map();
    for (const f of files) this.branch.set(f.path, f.contents);
    return done;
  }
  override async openPullRequest(r: never, p: never) {
    const pr = await super.openPullRequest(r, p);
    this.openPr = pr.url;
    return pr;
  }
}

/** An LLM provider that counts every call. */
export function countingLlm() {
  const counter = { calls: 0 };
  const llm = new Proxy({ id: 'openrouter' } as unknown as LLMProvider, {
    get: (target, prop) => {
      if (prop === 'id') return 'openrouter';
      if (prop === 'then') return undefined;
      return () => {
        counter.calls++;
        throw new Error('the LLM must not be called');
      };
    },
  });
  return { llm, counter };
}

export async function makeCiApp(
  pg: PgFixture,
  opts: {
    /** `null`: no github override, so the container's own `github()` getter runs. */
    github?: GitHubClient | null;
    cloneFiles?: CloneFiles;
    llm?: LLMProvider;
    secrets?: SecretsProvider;
  } = {},
) {
  const config = loadConfig({ ...process.env, NODE_ENV: 'test' } as NodeJS.ProcessEnv);
  const app = await buildApp({
    config,
    db: pg.handle.db,
    overrides: {
      git: new MockGitClient(),
      ...(opts.github === null ? {} : { github: opts.github ?? new MockGitHubClient() }),
      ...(opts.secrets ? { secrets: opts.secrets } : {}),
      cloneFiles: opts.cloneFiles ?? memoryCloneFiles(),
      ...(opts.llm ? { llm: { openai: opts.llm, anthropic: opts.llm, openrouter: opts.llm } } : {}),
    },
  });
  return app;
}
export type CiApp = Awaited<ReturnType<typeof makeCiApp>>;

let seq = 0;
export const uniq = (p: string) => `${p}-${Date.now().toString(36)}-${seq++}`;

export async function workspaceIdOf(pg: PgFixture): Promise<string> {
  const [ws] = await pg.handle.db.select().from(t.workspaces).limit(1);
  return ws!.id;
}

export async function newRepo(pg: PgFixture, workspaceId: string, owner = 'acme') {
  const name = uniq('repo');
  const [repo] = await pg.handle.db
    .insert(t.repos)
    .values({ workspaceId, owner, name, fullName: `${owner}/${name}` })
    .returning();
  return repo!;
}

export async function newAgent(
  app: CiApp,
  over: Record<string, unknown> = {},
): Promise<{ id: string; name: string; version: number }> {
  const res = await app.inject({
    method: 'POST',
    url: '/agents',
    payload: {
      name: uniq('Agent'),
      provider: 'openrouter',
      model: 'vendor/model-x',
      system_prompt: 'Review the diff: "quoted" and\nmulti-line.',
      strategy: 'single-pass',
      ci_fail_on: 'warning',
      ...over,
    },
  });
  if (res.statusCode >= 300) throw new Error(`agent create failed: ${res.body}`);
  return res.json();
}

export async function newSkill(app: CiApp, body = 'Skill rules.\n') {
  const res = await app.inject({
    method: 'POST',
    url: '/skills',
    payload: { name: uniq('skill'), description: 'Do X.', type: 'custom', body },
  });
  if (res.statusCode >= 300) throw new Error(`skill create failed: ${res.body}`);
  return res.json() as { id: string; name: string };
}

export async function linkSkills(app: CiApp, agentId: string, links: Array<{ id: string; enabled?: boolean }>) {
  const res = await app.inject({
    method: 'PUT',
    url: `/agents/${agentId}/skills`,
    payload: { links: links.map((l) => ({ skill_id: l.id, enabled: l.enabled ?? true })) },
  });
  if (res.statusCode >= 300) throw new Error(`link failed: ${res.body}`);
}

export const preview = (app: CiApp, agentId: string, body: Record<string, unknown>) =>
  app.inject({ method: 'POST', url: `/agents/${agentId}/export-ci/preview`, payload: body });
export const exportTo = (app: CiApp, agentId: string, body: Record<string, unknown>) =>
  app.inject({ method: 'POST', url: `/agents/${agentId}/export-ci`, payload: body });
export const zipOf = (app: CiApp, agentId: string, body: Record<string, unknown>) =>
  app.inject({ method: 'POST', url: `/agents/${agentId}/export-ci/zip`, payload: body });
export const installations = (app: CiApp, agentId: string) =>
  app.inject({ method: 'GET', url: `/agents/${agentId}/ci-installations` });

