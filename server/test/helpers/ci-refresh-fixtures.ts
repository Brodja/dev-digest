import { strToU8, zipSync } from 'fflate';
import { eq } from 'drizzle-orm';
import type { ArtifactDownload, CiResultItem, CiRunList, WorkflowRun } from '@devdigest/shared';
import type { PrMeta, RepoRef } from '@devdigest/shared';
import { MockGitHubClient } from '../../src/adapters/mocks.js';
import * as t from '../../src/db/schema.js';
import { uniq, type CiApp } from './ci-fixtures.js';
import type { PgFixture } from './pg.js';

/** Test doubles and builders for the refresh tests (Plan 021). */

export const WORKFLOW = '.github/workflows/devdigest-review.yml';
export const shaOf = (n: number) => n.toString(16).padStart(40, '0');

export const wfRun = (id: number, over: Partial<WorkflowRun> = {}): WorkflowRun => ({
  id,
  attempt: 1,
  finished: true,
  conclusion: 'success',
  event: 'pull_request',
  path: WORKFLOW,
  repo: 'acme/widgets',
  headRepo: 'acme/widgets',
  headSha: shaOf(id),
  startedAt: new Date(Date.UTC(2026, 11, 1, 0, 0, 0) + id * 60_000).toISOString(),
  url: `https://github.com/acme/widgets/actions/runs/${id}`,
  pullRequests: [{ number: 7, headSha: shaOf(id) }],
  ...over,
});

export const resultItem = (id: number, over: Partial<CiResultItem> = {}): CiResultItem => ({
  slug: 'general',
  agent: 'General Reviewer',
  agent_version: 3,
  status: 'done',
  model: 'vendor/model-x',
  verdict: 'request_changes',
  findings_count: 2,
  critical: 1,
  warning: 1,
  suggestion: 0,
  cost_usd: 0.0123,
  duration_ms: 4200,
  pr_number: 7,
  commit_sha: shaOf(id),
  runner_version: '1.0.0',
  ...over,
});

export const zipOf = (text: string) => zipSync({ 'devdigest-result.json': strToU8(text) });

export const http = (status: number, headers: Record<string, string> = {}, message = `GitHub ${status}`) =>
  Object.assign(new Error(message), { status, response: { status, headers } });

type Method = 'hasWorkflow' | 'listWorkflowRuns' | 'findRunArtifact' | 'downloadArtifact';

interface RepoState {
  workflow: boolean;
  runs: WorkflowRun[];
  artifacts: Record<string, { id: number; sizeBytes: number; expired: boolean }>;
  downloads: Record<number, ArtifactDownload>;
}

interface Failure {
  method: Method;
  repo?: string;
  when?: (arg: unknown) => boolean;
  error: Error;
}

interface Gate {
  method: Method;
  /** called on arrival; resolves when the gate lets the call go on */
  enter: () => Promise<void>;
}

/** MockGitHubClient with per-repository state, a call log, failures, and gates that hold a call after its answer is read. */
export class RefreshGitHub extends MockGitHubClient {
  repos = new Map<string, RepoState>();
  log: { method: Method; repo: string; arg: unknown }[] = [];
  failures: Failure[] = [];
  private gates: Gate[] = [];

  state(full: string): RepoState {
    let s = this.repos.get(full);
    if (!s) {
      s = { workflow: true, runs: [], artifacts: {}, downloads: {} };
      this.repos.set(full, s);
    }
    return s;
  }

  /** A finished run with its artifact (the zip of `items`, or `zip` bytes as they are). */
  finished(
    full: string,
    id: number,
    items: Array<Partial<CiResultItem>> | null,
    over: Partial<WorkflowRun> = {},
    zip?: Uint8Array,
  ): WorkflowRun {
    const run = wfRun(id, { repo: full, headRepo: full, url: `https://github.com/${full}/actions/runs/${id}`, ...over });
    const s = this.state(full);
    s.runs = [run, ...s.runs.filter((r) => r.id !== id)].sort((a, b) => b.id - a.id);
    if (items !== null || zip) {
      const bytes = zip ?? zipOf(JSON.stringify(items!.map((i) => resultItem(id, i))));
      const artifactId = id * 10 + run.attempt;
      s.artifacts[`${id}:devdigest-result-${run.attempt}`] = { id: artifactId, sizeBytes: bytes.length, expired: false };
      s.downloads[artifactId] = { ok: true, bytes };
    }
    return run;
  }

  running(full: string, id: number, over: Partial<WorkflowRun> = {}): WorkflowRun {
    return this.finished(full, id, null, { finished: false, conclusion: null, ...over });
  }

  /** The next call of `method` is held after its answer is read, until `release()`. */
  hold(method: Method) {
    let release!: () => void;
    let reached!: () => void;
    const wait = new Promise<void>((r) => (release = r));
    const arrived = new Promise<void>((r) => (reached = r));
    let used = false;
    this.gates.push({
      method,
      enter: async () => {
        if (used) return;
        used = true;
        reached();
        await wait;
      },
    });
    return { reached: arrived, release };
  }

  /** Every call of `method` waits until `n` calls have arrived. */
  barrier(method: Method, n: number) {
    let arrived = 0;
    let open!: () => void;
    const all = new Promise<void>((r) => (open = r));
    this.gates.push({
      method,
      enter: async () => {
        arrived++;
        if (arrived >= n) open();
        await all;
      },
    });
  }

  calls(method?: Method, repo?: string) {
    return this.log.filter((c) => (!method || c.method === method) && (!repo || c.repo === repo));
  }
  resetLog() {
    this.log = [];
  }

  private async enter<T>(method: Method, ref: RepoRef, arg: unknown, answer: (s: RepoState) => T): Promise<T> {
    const full = `${ref.owner}/${ref.name}`;
    this.log.push({ method, repo: full, arg });
    const failure = this.failures.find(
      (f) => f.method === method && (!f.repo || f.repo === full) && (!f.when || f.when(arg)),
    );
    if (failure) throw failure.error;
    const result = answer(this.state(full)); // read now: a later change of the state is not seen by this call
    for (const g of this.gates.filter((x) => x.method === method)) await g.enter();
    return result;
  }

  /** The PR list route syncs from GitHub: this stub names no PR, so only the stored ones are served. */
  override async listPullRequests(_repo: RepoRef): Promise<PrMeta[]> {
    return [];
  }

  override async hasWorkflow(ref: RepoRef, _path: string): Promise<boolean> {
    return this.enter('hasWorkflow', ref, _path, (s) => s.workflow);
  }
  override async listWorkflowRuns(ref: RepoRef, file: string, limit: number): Promise<WorkflowRun[]> {
    return this.enter('listWorkflowRuns', ref, file, (s) => structuredClone(s.runs).slice(0, limit));
  }
  override async findRunArtifact(ref: RepoRef, runId: number, name: string) {
    return this.enter('findRunArtifact', ref, { runId, name }, (s) => {
      const a = s.artifacts[`${runId}:${name}`];
      return a ? { ...a } : null;
    });
  }
  override async downloadArtifact(ref: RepoRef, id: number, _maxBytes: number): Promise<ArtifactDownload> {
    return this.enter('downloadArtifact', ref, id, (s) => s.downloads[id] ?? { ok: false, reason: 'expired' as const });
  }
}

/** Empty every CI table and the agent runs of source `ci`, so a test starts clean. */
export async function cleanCi(pg: PgFixture) {
  const db = pg.handle.db;
  await db.delete(t.ciRuns);
  await db.delete(t.ciWorkflowRuns);
  await db.delete(t.ciInstallations);
  await db.delete(t.agentRuns).where(eq(t.agentRuns.source, 'ci'));
}

export async function installAgent(pg: PgFixture, agentId: string, repo: { id: string; fullName: string }, slug: string) {
  await pg.handle.db.insert(t.ciInstallations).values({
    agentId,
    repoId: repo.id,
    repo: repo.fullName,
    targetType: 'gha',
    slug,
    agentVersion: 1,
    reopened: false,
    postAs: 'github_review',
    configHash: uniq('hash'),
  });
}

export const refresh = (app: CiApp) => app.inject({ method: 'POST', url: '/ci-runs/refresh' });
export const listRuns = (app: CiApp, query = '') => app.inject({ method: 'GET', url: `/ci-runs${query}` });

export type Answer = CiRunList;
export const rowsOf = (answer: Answer, full: string) => answer.runs.filter((r) => r.repo === full);

export async function ciAgentRuns(pg: PgFixture, agentId: string) {
  return pg.handle.db.select().from(t.agentRuns).where(eq(t.agentRuns.agentId, agentId));
}
