// Covers (integration, real Postgres, GitHub and the runner folder are doubles):
// - AC-7/C-4/C-1: preview files in order (manifest, skills in order, memory.jsonl empty, workflow, runner files
//   with null contents), no GitHub call; the manifest parsed with `yaml` and the runner's AgentManifest schema
// - AC-8/C-10: provider_not_supported / runner_not_built (the command is named) on preview, export and zip;
//   0 GitHub calls, no installation
// - AC-9/U-4/C-5/C-6: one commit on devdigest/ci with every previewed path and the edited workflow, one PR to the
//   base GitHub reports (develop), never a write to it, the installation saved; unknown repo 404; 65537 chars 422
// - AC-10/EC-9: open PR -> updated; closed PR -> rebuilt + created; no change -> unchanged (pr_url null without a PR);
//   the slug of a name without Latin letters is `agent`; re-export keeps slug, installed_at and the PR link
// - AC-10/EC-9: a renamed agent keeps the manifest path, the slug and the preview path; the manifest name is new
// - AC-10/EC-9: two exports of two agents with one name at the same time -> both manifests on the branch, two slugs,
//   one PR; a failed export does not stop the one that waits for it
// - AC-13/C-10: no token in the studio (real github() getter, empty secrets) -> 409 github_token_missing, no row; zip 200
// - AC-11/C-3: settings of the newest export, the edited text, workflow_edited; one field sent -> generated text
// - AC-12: the zip equals the commit byte for byte (empty file included); no GitHub call; no installation
// - AC-13: every step x 401, 403, 404, 422, 429, 500, timeout (+ rate-limit 403, workflow 403): code, status, text;
//   the stored rows are equal before and after, on a first export and a re-export, also when only the PR step fails
// - NFR-1: 0 LLM calls on the four routes
// - NFR-2: neither fake secret in the preview, the zip, the committed files, the answer and any app.log call
// - C-3..C-7, C-10: field-by-field contracts and the seven error codes with their HTTP status
import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import { parse } from 'yaml';
import { unzipSync, strFromU8 } from 'fflate';
import { AgentManifest } from '@devdigest/shared';
import { startPg, dockerAvailable, type PgFixture } from './helpers/pg.js';
import * as t from '../src/db/schema.js';
import { MockSecretsProvider } from '../src/adapters/mocks.js';
import { TimeoutError } from '../src/platform/resilience.js';
import { renderWorkflow } from '../src/modules/ci/workflow.js';
import {
  RUNNER_FILES,
  StatefulGitHub,
  TestGitHub,
  countingLlm,
  exportTo,
  installations,
  linkSkills,
  makeCiApp,
  memoryCloneFiles,
  newAgent,
  newRepo,
  newSkill,
  preview,
  workspaceIdOf,
  zipOf,
  type CiApp,
  type GhMethod,
} from './helpers/ci-fixtures.js';

const hasDocker = await dockerAvailable();
const d = hasDocker ? describe : describe.skip;

const TOKEN = 'ghp_FAKE_TOKEN_for_ci_export_123456';
const KEY = 'sk-or-FAKE-KEY-for-ci-export-654321';

d('export to CI (API)', () => {
  let pg: PgFixture;
  let ws: string;
  const apps: CiApp[] = [];

  beforeAll(async () => {
    pg = await startPg();
    const { seed } = await import('../src/db/seed.js');
    await seed(pg.handle.db);
    ws = await workspaceIdOf(pg);
  });
  afterAll(async () => {
    await pg?.stop();
  });
  afterEach(async () => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
    await Promise.all(apps.splice(0).map((a) => a.close()));
  });

  async function setup(opts: { cloneFiles?: ReturnType<typeof memoryCloneFiles>; llm?: ReturnType<typeof countingLlm>['llm'] } = {}) {
    const gh = new TestGitHub();
    const app = await makeCiApp(pg, { github: gh.asClient(), cloneFiles: opts.cloneFiles, llm: opts.llm });
    apps.push(app);
    const repo = await newRepo(pg, ws);
    return { gh, app, repo };
  }
  const rowsOf = (repoId: string) =>
    pg.handle.db.select().from(t.ciInstallations).where(eq(t.ciInstallations.repoId, repoId));
  const errOf = (res: { json(): { error: { code: string; message: string } } }) => res.json().error;

  const exportBody = (repoId: string, workflow: string, over: Record<string, unknown> = {}) => ({
    repo_id: repoId,
    reopened: false,
    post_as: 'github_review',
    workflow,
    ...over,
  });
  const generated = (reopened = false, postAs: 'github_review' | 'pr_comment' | 'none' = 'github_review') =>
    renderWorkflow({ reopened, postAs });

  // ------------------------------------------------------------------ AC-7, C-1, C-3, C-4
  it('AC-7 / C-4 / C-1: the preview lists the files in order, with the manifest field by field, and calls no GitHub', async () => {
    const { app, gh, repo } = await setup();
    const agent = await newAgent(app);
    const [s1, s2] = [await newSkill(app, 'First skill.\n'), await newSkill(app, 'Second skill.\n')];
    await linkSkills(app, agent.id, [{ id: s2.id }, { id: s1.id }, { id: (await newSkill(app)).id, enabled: false }]);

    const res = await preview(app, agent.id, { repo_id: repo.id });
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toContain('application/json');
    const body = res.json();
    expect(Object.keys(body).sort()).toEqual(['files', 'post_as', 'reopened', 'workflow_edited']);
    expect(body).toMatchObject({ reopened: false, post_as: 'github_review', workflow_edited: false });

    const files = body.files as Array<{ path: string; contents: string | null; editable: boolean; size_bytes: number }>;
    for (const f of files) {
      expect(Object.keys(f).sort()).toEqual(['contents', 'editable', 'path', 'size_bytes']);
      expect(Number.isInteger(f.size_bytes)).toBe(true);
    }
    const paths = files.map((f) => f.path);
    expect(paths).toEqual([
      `.devdigest/agents/${files[0]!.path.split('/')[2]!.replace('.yaml', '')}.yaml`,
      `.devdigest/skills/${s2.name}.md`,
      `.devdigest/skills/${s1.name}.md`,
      '.devdigest/memory.jsonl',
      '.github/workflows/devdigest-review.yml',
      '.devdigest/runner/chunks/empty.txt',
      '.devdigest/runner/index.js',
      '.devdigest/runner/package.json',
    ]);
    expect(files.filter((f) => f.editable).map((f) => f.path)).toEqual(['.github/workflows/devdigest-review.yml']);
    expect(files[1]!.contents).toBe('Second skill.\n');
    expect(files[3]).toMatchObject({ contents: '', size_bytes: 0 });
    expect(files[4]!.contents).toBe(generated());
    for (const f of files.slice(5)) {
      expect(f.contents).toBeNull();
    }
    expect(files.find((f) => f.path.endsWith('runner/index.js'))!.size_bytes).toBe(
      Buffer.byteLength(RUNNER_FILES['index.js']!),
    );

    // C-1: the manifest, parsed with yaml, field by field and with the runner's schema
    const manifest = parse(files[0]!.contents!) as Record<string, unknown>;
    expect(Object.keys(manifest).sort()).toEqual(
      ['ci_fail_on', 'model', 'name', 'provider', 'skills', 'strategy', 'system_prompt', 'version'],
    );
    expect(manifest).toEqual({
      name: agent.name,
      version: agent.version,
      provider: 'openrouter',
      model: 'vendor/model-x',
      system_prompt: 'Review the diff: "quoted" and\nmulti-line.',
      skills: [s2.name, s1.name],
      strategy: 'single-pass',
      ci_fail_on: 'warning',
    });
    expect(AgentManifest.safeParse(manifest).success).toBe(true);
    const { version: _v, ...withoutVersion } = manifest;
    expect(AgentManifest.safeParse(withoutVersion).success).toBe(false);
    expect(gh.calls).toEqual([]);
  });

  it('AC-7 / EC-12: an agent without skills has an empty list in the manifest and no skill files', async () => {
    const { app, repo } = await setup();
    const agent = await newAgent(app);
    const files = (await preview(app, agent.id, { repo_id: repo.id })).json().files as Array<{
      path: string;
      contents: string;
    }>;
    expect(files.some((f) => f.path.startsWith('.devdigest/skills/'))).toBe(false);
    expect((parse(files[0]!.contents) as { skills: string[] }).skills).toEqual([]);
  });

  // ------------------------------------------------------------------ AC-8
  it.each([
    ['an openai agent', { provider: 'openai' }, undefined, 'provider_not_supported', undefined],
    ['a runner folder without index.js', {}, { 'package.json': '{}' }, 'runner_not_built', 'pnpm -C agent-runner build'],
    ['a runner folder without package.json', {}, { 'index.js': 'x' }, 'runner_not_built', 'pnpm -C agent-runner build'],
  ] as const)('AC-8: %s -> %s on preview, export and zip; 0 GitHub calls, no installation', async (_n, agentOver, runner, code, command) => {
    const { app, gh, repo } = await setup({ cloneFiles: runner ? memoryCloneFiles({ ...runner }) : undefined });
    const agent = await newAgent(app, agentOver);
    const wf = generated();

    for (const res of [
      await preview(app, agent.id, { repo_id: repo.id }),
      await exportTo(app, agent.id, exportBody(repo.id, wf)),
      await zipOf(app, agent.id, exportBody(repo.id, wf)),
    ]) {
      expect(res.statusCode).toBe(409);
      expect(errOf(res).code).toBe(code);
      if (command) expect(errOf(res).message).toContain(command);
    }
    expect(gh.calls).toEqual([]);
    expect(await rowsOf(repo.id)).toHaveLength(0);
  });

  // ------------------------------------------------------------------ AC-9, U-4, C-5, C-6
  it('AC-9 / C-5 / C-6: one commit on devdigest/ci with every previewed path and the edited workflow, one PR, the installation saved', async () => {
    const { app, gh, repo } = await setup();
    gh.defaultBranch = 'develop';
    const agent = await newAgent(app);
    const skill = await newSkill(app);
    await linkSkills(app, agent.id, [{ id: skill.id }]);
    const edited = `${generated(true, 'pr_comment')}# edited by hand\n`;

    const previewed = (await preview(app, agent.id, { repo_id: repo.id })).json().files as Array<{ path: string }>;
    const res = await exportTo(app, agent.id, exportBody(repo.id, edited, { reopened: true, post_as: 'pr_comment' }));

    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(Object.keys(body).sort()).toEqual(['installation', 'pr_url', 'result']);
    expect(body.result).toBe('created');
    expect(body.pr_url).toBe(gh.prUrl);

    expect(gh.committed).toHaveLength(1);
    const commit = gh.committed[0]!;
    expect(commit.branch).toBe('devdigest/ci');
    expect(commit.base).toBe('develop');
    expect(commit.from).toBe('base');
    expect(commit.files.map((f) => f.path)).toEqual(previewed.map((f) => f.path));
    expect(commit.files.find((f) => f.path === '.github/workflows/devdigest-review.yml')!.contents).toBe(edited);
    expect(gh.openedPrs).toHaveLength(1);
    expect(gh.openedPrs[0]).toMatchObject({ title: 'Add DevDigest CI review', head: 'devdigest/ci', base: 'develop' });
    expect(gh.committed.every((c) => c.branch !== 'develop')).toBe(true);

    const listed = (await installations(app, agent.id)).json().installations as Array<{ id: string }>;
    expect(listed.map((i) => i.id)).toEqual([body.installation.id]);
    expect(await rowsOf(repo.id)).toHaveLength(1);
  });

  it('U-4: an unknown repository and an unknown agent -> 404 not_found; a 65 537-character workflow or a bad id -> 422', async () => {
    const { app, repo } = await setup();
    const agent = await newAgent(app);
    const ghost = '00000000-0000-0000-0000-000000000000';

    for (const res of [
      await exportTo(app, agent.id, exportBody(ghost, generated())),
      await preview(app, agent.id, { repo_id: ghost }),
      await zipOf(app, agent.id, exportBody(ghost, generated())),
      await exportTo(app, ghost, exportBody(repo.id, generated())),
      await installations(app, ghost),
    ]) {
      expect(res.statusCode).toBe(404);
      expect(errOf(res).code).toBe('not_found');
    }
    const tooLong = await exportTo(app, agent.id, exportBody(repo.id, 'x'.repeat(65537)));
    expect(tooLong.statusCode).toBe(422);
    expect(errOf(tooLong).code).toBe('validation_error');
    const atLimit = await exportTo(app, agent.id, exportBody(repo.id, 'x'.repeat(65536)));
    expect(atLimit.statusCode).toBe(200);
    for (const res of [
      await exportTo(app, agent.id, exportBody('not-a-uuid', generated())),
      await exportTo(app, agent.id, { repo_id: repo.id }),
      await preview(app, agent.id, { repo_id: repo.id, post_as: 'sms' }),
      await exportTo(app, agent.id, exportBody(repo.id, '')),
    ]) {
      expect(res.statusCode).toBe(422);
      expect(errOf(res).code).toBe('validation_error');
    }
  });

  // ------------------------------------------------------------------ AC-10
  it('AC-10 / EC-9: a name without Latin letters gets the slug `agent`; two agents with one name get different slugs', async () => {
    const { app, repo } = await setup();
    const cyr = await newAgent(app, { name: 'Агент' });
    const first = (await preview(app, cyr.id, { repo_id: repo.id })).json().files[0].path;
    expect(first).toBe('.devdigest/agents/agent.yaml');

    await exportTo(app, cyr.id, exportBody(repo.id, generated()));
    const twin = await newAgent(app, { name: 'Агент' });
    const second = (await preview(app, twin.id, { repo_id: repo.id })).json().files[0].path;
    expect(second).toBe('.devdigest/agents/agent-2.yaml');
  });

  it('AC-10: with an open PR -> one commit added on top of the branch, `updated`, the PR returned; the slug, installed_at and PR link are kept', async () => {
    const { app, gh, repo } = await setup();
    const agent = await newAgent(app);
    const first = (await exportTo(app, agent.id, exportBody(repo.id, generated()))).json();
    expect(first.result).toBe('created');

    gh.openPr = 'https://github.com/acme/repo/pull/99';
    await app.inject({ method: 'PUT', url: `/agents/${agent.id}`, payload: { model: 'vendor/model-y' } });
    const again = (await exportTo(app, agent.id, exportBody(repo.id, generated()))).json();

    expect(again.result).toBe('updated');
    expect(again.pr_url).toBe('https://github.com/acme/repo/pull/99');
    expect(gh.committed.at(-1)!.from).toBe('branch');
    expect(gh.openedPrs).toHaveLength(1);
    expect(again.installation.id).toBe(first.installation.id);
    expect(again.installation.slug).toBe(first.installation.slug);
    expect(again.installation.installed_at).toBe(first.installation.installed_at);
    expect(again.installation.agent_version).toBe(2);
    expect(await rowsOf(repo.id)).toHaveLength(1);
  });

  it('AC-10 / EC-9: a renamed agent keeps the manifest path and the slug (also in the preview); the manifest name is the new one', async () => {
    const { app, gh, repo } = await setup();
    const agent = await newAgent(app);
    const first = (await exportTo(app, agent.id, exportBody(repo.id, generated()))).json();
    const firstPath = gh.committed[0]!.files.find((f) => f.path.startsWith('.devdigest/agents/'))!.path;

    gh.openPr = 'https://github.com/acme/repo/pull/99';
    const newName = `${agent.name} Renamed Totally Different`;
    const put = await app.inject({ method: 'PUT', url: `/agents/${agent.id}`, payload: { name: newName } });
    expect(put.statusCode).toBe(200);

    const pv = (await preview(app, agent.id, { repo_id: repo.id })).json();
    expect(pv.files[0].path).toBe(firstPath);

    const again = (await exportTo(app, agent.id, exportBody(repo.id, generated()))).json();
    const secondFile = gh.committed.at(-1)!.files.find((f) => f.path.startsWith('.devdigest/agents/'))!;
    expect(secondFile.path).toBe(firstPath);
    expect(again.installation.slug).toBe(first.installation.slug);
    expect(parse(secondFile.contents as string).name).toBe(newName);
    expect(await rowsOf(repo.id)).toHaveLength(1);
  });

  it('AC-13 / C-10: no GitHub token in the studio -> 409 github_token_missing from the real github() getter, no installation; the zip still answers 200', async () => {
    const app = await makeCiApp(pg, { github: null, secrets: new MockSecretsProvider({}) });
    apps.push(app);
    const repo = await newRepo(pg, ws);
    const agent = await newAgent(app);

    const res = await exportTo(app, agent.id, exportBody(repo.id, generated()));
    expect(res.statusCode).toBe(409);
    expect(errOf(res).code).toBe('github_token_missing');
    expect(await rowsOf(repo.id)).toHaveLength(0);

    const zip = await zipOf(app, agent.id, exportBody(repo.id, generated()));
    expect(zip.statusCode).toBe(200);
    expect(zip.headers['content-type']).toContain('application/zip');
  });

  it('AC-10: without an open PR (merged or closed) -> the branch is rebuilt from the default branch and a new PR is opened', async () => {
    const { app, gh, repo } = await setup();
    const agent = await newAgent(app);
    await exportTo(app, agent.id, exportBody(repo.id, generated()));
    gh.prUrl = 'https://github.com/acme/repo/pull/8';
    await app.inject({ method: 'PUT', url: `/agents/${agent.id}`, payload: { model: 'vendor/model-y' } });
    const again = (await exportTo(app, agent.id, exportBody(repo.id, generated()))).json();

    expect(again.result).toBe('created');
    expect(again.pr_url).toBe('https://github.com/acme/repo/pull/8');
    expect(gh.committed.at(-1)!.from).toBe('base');
    expect(gh.openedPrs).toHaveLength(2);
    expect(again.installation.pr_url).toBe('https://github.com/acme/repo/pull/8');
  });

  it('AC-10 / EC-9: two agents exported to one repository at the same time -> the files of both stay, two slugs, one PR', async () => {
    const gh = new StatefulGitHub();
    const app = await makeCiApp(pg, { github: gh.asClient() });
    apps.push(app);
    const repo = await newRepo(pg, ws);
    const [a, b] = [await newAgent(app, { name: 'Twin' }), await newAgent(app, { name: 'Twin' })];

    const results = await Promise.all([a, b].map((x) => exportTo(app, x.id, exportBody(repo.id, generated()))));

    // Expected: the later export starts after the earlier one, so it adds to the PR that one has opened.
    // Which of the two comes first is not fixed.
    expect(results.map((r) => `${r.statusCode} ${r.json().result}`).sort()).toEqual(['200 created', '200 updated']);
    // Expected: the branch holds the manifests of both agents, under different slugs.
    expect([...gh.branch.keys()].filter((p) => p.startsWith('.devdigest/agents/')).sort()).toEqual([
      '.devdigest/agents/twin-2.yaml',
      '.devdigest/agents/twin.yaml',
    ]);
    expect(gh.openedPrs).toHaveLength(1);
    expect((await rowsOf(repo.id)).map((r) => r.slug).sort()).toEqual(['twin', 'twin-2']);
  });

  it('AC-10: an export that fails does not stop the one that waits for it', async () => {
    const { app, gh, repo } = await setup();
    const [a, b] = [await newAgent(app), await newAgent(app)];
    gh.failAt = 'commitFiles';
    gh.failWith = Object.assign(new Error('boom'), { status: 422 });
    const commit = gh.commitFiles.bind(gh);
    vi.spyOn(gh, 'commitFiles').mockImplementation(async (r, p) => {
      try {
        return await commit(r, p);
      } finally {
        gh.failAt = null; // only the first commit fails
      }
    });

    const results = await Promise.all(
      [a, b].map(async (x) => ({ agentId: x.id, res: await exportTo(app, x.id, exportBody(repo.id, generated())) })),
    );
    const ok = results.filter((r) => r.res.statusCode === 200);
    const failed = results.filter((r) => r.res.statusCode !== 200);

    // Expected: the export that commits first fails with GitHub's 422, the waiting one is done as usual.
    expect(failed.map((r) => [r.res.statusCode, errOf(r.res).code])).toEqual([[502, 'github_unavailable']]);
    expect(ok.map((r) => r.res.json().result)).toEqual(['created']);
    expect((await rowsOf(repo.id)).map((r) => r.agentId)).toEqual(ok.map((r) => r.agentId));
  });

  it('AC-10 / C-6: no file differs -> `unchanged`, no PR opened; pr_url is null without an open PR and the open PR link with one; the earlier link is kept', async () => {
    const { app, gh, repo } = await setup();
    const agent = await newAgent(app);
    const first = (await exportTo(app, agent.id, exportBody(repo.id, generated()))).json();

    gh.committedFlag = false;
    const noPr = (await exportTo(app, agent.id, exportBody(repo.id, generated()))).json();
    expect(noPr.result).toBe('unchanged');
    expect(noPr.pr_url).toBeNull();
    expect(noPr.installation.pr_url).toBe(first.pr_url); // the earlier link stays
    expect(gh.openedPrs).toHaveLength(1);

    gh.openPr = 'https://github.com/acme/repo/pull/50';
    const withPr = (await exportTo(app, agent.id, exportBody(repo.id, generated()))).json();
    expect(withPr).toMatchObject({ result: 'unchanged', pr_url: 'https://github.com/acme/repo/pull/50' });
    expect(await rowsOf(repo.id)).toHaveLength(1);
  });

  // ------------------------------------------------------------------ AC-11, C-3
  it('AC-11: the preview without settings returns the settings and the edited text of the newest export; with settings sent, the generated text', async () => {
    const { app, repo } = await setup();
    const a = await newAgent(app);
    const b = await newAgent(app);
    const edited = `${generated(true, 'pr_comment')}# hand edit\n`;
    await exportTo(app, a.id, exportBody(repo.id, edited, { reopened: true, post_as: 'pr_comment' }));

    const inherited = (await preview(app, b.id, { repo_id: repo.id })).json();
    expect(inherited).toMatchObject({ reopened: true, post_as: 'pr_comment', workflow_edited: true });
    expect(inherited.files.find((f: { editable: boolean }) => f.editable).contents).toBe(edited);

    const sent = (await preview(app, b.id, { repo_id: repo.id, reopened: true, post_as: 'pr_comment' })).json();
    expect(sent.workflow_edited).toBe(false);
    expect(sent.files.find((f: { editable: boolean }) => f.editable).contents).toBe(generated(true, 'pr_comment'));
  });

  it('AC-11 / C-3: one field sent -> a generated text, the other field at its default; a first export defaults to false and github_review', async () => {
    const { app, repo } = await setup();
    const a = await newAgent(app);
    await exportTo(app, a.id, exportBody(repo.id, `${generated(true, 'none')}# edit\n`, { reopened: true, post_as: 'none' }));

    const onlyReopened = (await preview(app, a.id, { repo_id: repo.id, reopened: true })).json();
    expect(onlyReopened).toMatchObject({ reopened: true, post_as: 'github_review', workflow_edited: false });
    const onlyPostAs = (await preview(app, a.id, { repo_id: repo.id, post_as: 'pr_comment' })).json();
    expect(onlyPostAs).toMatchObject({ reopened: false, post_as: 'pr_comment', workflow_edited: false });

    const fresh = await newRepo(pg, ws);
    expect((await preview(app, a.id, { repo_id: fresh.id })).json()).toMatchObject({
      reopened: false,
      post_as: 'github_review',
      workflow_edited: false,
    });
  });

  // ------------------------------------------------------------------ AC-12
  it('AC-12: the zip has the same paths and bytes as the export commit (the empty file included); no GitHub call, no installation', async () => {
    const { app, gh, repo } = await setup();
    const agent = await newAgent(app);
    const skill = await newSkill(app, 'Skill with ünïcode.\n');
    await linkSkills(app, agent.id, [{ id: skill.id }]);
    const edited = `${generated()}# edited\n`;

    const res = await zipOf(app, agent.id, exportBody(repo.id, edited));
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toContain('application/zip');
    expect(gh.calls).toEqual([]);
    expect(await rowsOf(repo.id)).toHaveLength(0);
    expect((await installations(app, agent.id)).json()).toEqual({ installations: [] });
    const unpacked = unzipSync(new Uint8Array(res.rawPayload));

    await exportTo(app, agent.id, exportBody(repo.id, edited));
    const committed = gh.committed[0]!.files;
    expect(Object.keys(unpacked).sort()).toEqual(committed.map((f) => f.path).sort());
    for (const f of committed) {
      expect(strFromU8(unpacked[f.path]!)).toBe(f.contents);
    }
    expect(unpacked['.devdigest/memory.jsonl']!.byteLength).toBe(0);
    expect(unpacked['.devdigest/runner/chunks/empty.txt']!.byteLength).toBe(0);
  });

  // ------------------------------------------------------------------ AC-13, C-10
  const STEPS: Array<{ method: GhMethod; permission: string }> = [
    { method: 'getDefaultBranch', permission: 'Contents: read' },
    { method: 'findOpenPr', permission: 'Pull requests: write' },
    { method: 'commitFiles', permission: 'Contents: write' },
    { method: 'openPullRequest', permission: 'Pull requests: write' },
  ];
  const http = (status: number, headers: Record<string, string> = {}, message = `GitHub said: ${TOKEN}`) =>
    Object.assign(new Error(message), { status, response: { status, headers } });

  type Expected = { status: number; code: string; text: (permission: string) => RegExp | string };
  const FAILURES: Array<[string, unknown, Expected]> = [
    ['401', http(401), { status: 409, code: 'github_token_missing', text: () => 'The GitHub token is invalid or expired' }],
    ['403', http(403), { status: 403, code: 'github_permission_missing', text: (p) => p }],
    ['404', http(404), { status: 403, code: 'github_permission_missing', text: (p) => p }],
    ['422', http(422), { status: 502, code: 'github_unavailable', text: () => '422' }],
    ['429', http(429), { status: 502, code: 'github_unavailable', text: () => 'rate limit' }],
    ['403 with a rate limit', http(403, { 'x-ratelimit-remaining': '0' }), { status: 502, code: 'github_unavailable', text: () => 'rate limit' }],
    ['500', http(500), { status: 502, code: 'github_unavailable', text: () => '500' }],
    ['a timeout', new TimeoutError(30000), { status: 502, code: 'github_unavailable', text: () => 'timeout' }],
  ];

  for (const step of STEPS) {
    it(`AC-13 / C-10: a failure of ${step.method} -> the mapped code, status and text; the stored rows stay equal (first export and re-export)`, async () => {
      const { app, gh, repo } = await setup();
      const agent = await newAgent(app);
      const run = async (scenario: string) => {
        for (const [label, err, expected] of FAILURES) {
          const before = JSON.stringify(await rowsOf(repo.id));
          gh.failAt = step.method;
          gh.failWith = err;
          const res = await exportTo(app, agent.id, exportBody(repo.id, generated()));
          gh.failAt = null;
          const text = expected.text(step.permission);
          expect(res.statusCode, `${scenario} ${label}`).toBe(expected.status);
          expect(errOf(res).code, `${scenario} ${label}`).toBe(expected.code);
          expect(errOf(res).message, `${scenario} ${label}`).toContain(text);
          expect(res.body).not.toContain(TOKEN);
          expect(JSON.stringify(await rowsOf(repo.id)), `${scenario} ${label}`).toBe(before);
        }
      };
      await run('first export');
      expect(await rowsOf(repo.id)).toHaveLength(0);

      // a re-export: an installation exists and the agent changed, so a wrongly saved row would differ
      await exportTo(app, agent.id, exportBody(repo.id, generated()));
      await app.inject({ method: 'PUT', url: `/agents/${agent.id}`, payload: { model: 'vendor/model-z' } });
      await run('re-export');
    });
  }

  it('AC-13: a 403 of the commit step that mentions workflows names the Workflows permission', async () => {
    const { app, gh, repo } = await setup();
    const agent = await newAgent(app);
    gh.failAt = 'commitFiles';
    gh.failWith = http(403, {}, 'Resource not accessible: refusing to allow a token to update workflow');
    const res = await exportTo(app, agent.id, exportBody(repo.id, generated()));
    expect(res.statusCode).toBe(403);
    expect(errOf(res).code).toBe('github_permission_missing');
    expect(errOf(res).message).toContain('Workflows: write');
  });

  it('AC-13: when only the PR step fails after the commit, nothing is saved', async () => {
    const { app, gh, repo } = await setup();
    const agent = await newAgent(app);
    gh.failAt = 'openPullRequest';
    gh.failWith = http(422);
    const res = await exportTo(app, agent.id, exportBody(repo.id, generated()));
    expect(res.statusCode).toBe(502);
    expect(gh.committed).toHaveLength(1);
    expect(await rowsOf(repo.id)).toHaveLength(0);
  });

  // ------------------------------------------------------------------ NFR-1
  it('NFR-1: preview, export, zip and the list make no LLM call', async () => {
    const { llm, counter } = countingLlm();
    const { app, repo } = await setup({ llm });
    const agent = await newAgent(app);
    await preview(app, agent.id, { repo_id: repo.id });
    await exportTo(app, agent.id, exportBody(repo.id, generated()));
    await zipOf(app, agent.id, exportBody(repo.id, generated()));
    const list = await installations(app, agent.id);
    expect(list.statusCode).toBe(200);
    expect(counter.calls).toBe(0);
  });

  // ------------------------------------------------------------------ NFR-2
  it('NFR-2: neither fake secret is in the preview, the zip, the committed files, the answer or any app.log call, also for a failing export', async () => {
    vi.stubEnv('GITHUB_TOKEN', TOKEN);
    vi.stubEnv('OPENROUTER_API_KEY', KEY);
    const { app, gh, repo } = await setup();
    const logged: unknown[] = [];
    for (const level of ['trace', 'debug', 'info', 'warn', 'error', 'fatal'] as const) {
      vi.spyOn(app.log, level).mockImplementation(((...args: unknown[]) => {
        logged.push(args);
      }) as never);
    }
    const agent = await newAgent(app);
    const outputs: string[] = [];

    outputs.push((await preview(app, agent.id, { repo_id: repo.id })).body);
    const zip = await zipOf(app, agent.id, exportBody(repo.id, generated()));
    outputs.push(...Object.values(unzipSync(new Uint8Array(zip.rawPayload))).map((b) => strFromU8(b)));
    outputs.push((await exportTo(app, agent.id, exportBody(repo.id, generated()))).body);
    outputs.push(...gh.committed.flatMap((c) => c.files.map((f) => f.contents)));

    // an export whose error quotes the token (GitHub-style and a plain network error)
    for (const err of [http(500, {}, `Bad credentials for ${TOKEN}`), new Error(`connect failed with ${TOKEN} and ${KEY}`)]) {
      gh.failAt = 'commitFiles';
      gh.failWith = err;
      const res = await exportTo(app, agent.id, exportBody(repo.id, generated()));
      expect(res.statusCode).toBeGreaterThanOrEqual(400);
      outputs.push(res.body);
    }

    const everything = [...outputs, JSON.stringify(logged)].join('\n');
    expect(everything).not.toContain(TOKEN);
    expect(everything).not.toContain(KEY);
  });

  // ------------------------------------------------------------------ C-3 .. C-7, C-10
  it('C-5 / C-6 / C-7: the export answer and its installation, field by field', async () => {
    const { app, repo } = await setup();
    const agent = await newAgent(app);
    const body = (await exportTo(app, agent.id, exportBody(repo.id, generated()))).json();

    expect(Object.keys(body).sort()).toEqual(['installation', 'pr_url', 'result']);
    expect(['created', 'updated', 'unchanged']).toContain(body.result);
    expect(typeof body.pr_url).toBe('string');
    const inst = body.installation;
    expect(Object.keys(inst).sort()).toEqual(
      ['agent_id', 'agent_version', 'id', 'installed_at', 'last_run', 'outdated', 'pr_url', 'repo', 'repo_id', 'slug', 'updated_at'],
    );
    expect(inst.id).toMatch(/^[0-9a-f-]{36}$/);
    expect(inst).toMatchObject({
      agent_id: agent.id,
      repo_id: repo.id,
      repo: repo.fullName,
      agent_version: agent.version,
      outdated: false,
      pr_url: body.pr_url,
      last_run: null,
    });
    expect(typeof inst.slug).toBe('string');
    expect(new Date(inst.installed_at).toISOString()).toBe(inst.installed_at);
    expect(new Date(inst.updated_at).toISOString()).toBe(inst.updated_at);
  });

  it('C-5: every field is required (repo_id, reopened, post_as, workflow) -> 422 when one is missing', async () => {
    const { app, repo } = await setup();
    const agent = await newAgent(app);
    const full = exportBody(repo.id, generated());
    for (const key of Object.keys(full)) {
      const { [key]: _omitted, ...rest } = full as Record<string, unknown>;
      for (const route of [exportTo, zipOf]) {
        const res = await route(app, agent.id, rest);
        expect(res.statusCode, `${key} missing`).toBe(422);
      }
    }
  });

  it('C-10: the seven codes with their HTTP status', async () => {
    const { app, gh, repo } = await setup();
    const agent = await newAgent(app);
    const seen = new Map<string, number>();
    const note = (res: { statusCode: number; json(): { error: { code: string } } }) =>
      seen.set(res.json().error.code, res.statusCode);

    note(await preview(app, '00000000-0000-0000-0000-000000000000', { repo_id: repo.id }));
    note(await exportTo(app, agent.id, { repo_id: 'x' }));
    const openai = await newAgent(app, { provider: 'openai' });
    note(await preview(app, openai.id, { repo_id: repo.id }));
    const bare = await setup({ cloneFiles: memoryCloneFiles({}) });
    const bareAgent = await newAgent(bare.app);
    note(await preview(bare.app, bareAgent.id, { repo_id: bare.repo.id }));
    gh.failAt = 'getDefaultBranch';
    gh.failWith = http(401);
    note(await exportTo(app, agent.id, exportBody(repo.id, generated())));
    gh.failWith = http(403);
    note(await exportTo(app, agent.id, exportBody(repo.id, generated())));
    gh.failWith = http(500);
    note(await exportTo(app, agent.id, exportBody(repo.id, generated())));

    expect(Object.fromEntries(seen)).toEqual({
      not_found: 404,
      validation_error: 422,
      provider_not_supported: 409,
      runner_not_built: 409,
      github_token_missing: 409,
      github_permission_missing: 403,
      github_unavailable: 502,
    });
  });

  // ------------------------------------------------------------------ AC-7, ordering
  it('AC-7: the skill files and the manifest list the same names, in the order of the agent', async () => {
    const { app, repo } = await setup();
    const agent = await newAgent(app);
    const skills = [await newSkill(app), await newSkill(app), await newSkill(app)];
    await linkSkills(app, agent.id, skills.map((s) => ({ id: s.id })));
    const files = (await preview(app, agent.id, { repo_id: repo.id })).json().files as Array<{ path: string; contents: string }>;
    const names = files.filter((f) => f.path.startsWith('.devdigest/skills/')).map((f) => f.path.slice(18, -3));
    expect(names).toEqual(skills.map((s) => s.name));
    expect((parse(files[0]!.contents) as { skills: string[] }).skills).toEqual(names);
  });
});
