import type {
  ArchiveReader,
  ArchiveWriter,
  CiExport,
  CiExportInput,
  CiInstallation,
  CiPostAs,
  CiPreview,
  CiPreviewInput,
  CiResultItem,
  CiRun,
  CiRunList,
  CiRunReason,
  CiRunStatus,
  CloneFiles,
  CommitFile,
  GitHubClient,
  RepoRef,
  SkillSource as SharedSkillSource,
  Verdict,
  WorkflowRun,
} from '@devdigest/shared';
import type { Db } from '../../db/client.js';
import type { AgentRow } from '../../db/rows.js';
import { AppError, ConfigError, NotFoundError } from '../../platform/errors.js';
import {
  COMMIT_MESSAGE,
  EXPORT_BRANCH,
  MEMORY_PATH,
  PR_BODY,
  PR_TITLE,
  RUNNER_BUILD_COMMAND,
  RUNNER_DIR,
  RUNNER_DIST_DIR,
  RESULT_MAX_BYTES,
  RUNNER_REQUIRED_FILES,
  RUNS_LIMIT,
  WORKFLOW_FILE,
  WORKFLOW_PATH,
  resultArtifactName,
} from './constants.js';
import { toExportError, type ExportStep } from './errors.js';
import {
  configFiles,
  configHash,
  freeSlug,
  slugify,
  type ManifestSource,
  type SkillSource,
} from './helpers.js';
import {
  CiRepository,
  type CiRunStore,
  type InstalledRepo,
  type InstallationRow,
  type LastRunRow,
  type RepoRow,
  type StoredCiRun,
} from './repository.js';
import { isOwnRun, nextStep, parseResult, toOutcome } from './results.js';
import { renderWorkflow } from './workflow.js';

/** The slices of other modules' repositories and of the container this service uses (structural). */
interface CiAgentsRepo {
  getById(workspaceId: string, id: string): Promise<AgentRow | undefined>;
  activeSkillsForAgent(
    agentId: string,
    workspaceId: string,
  ): Promise<Array<{ name: string; body: string; source: SharedSkillSource }>>;
}

export interface CiDeps {
  db: Db;
  agentsRepo: CiAgentsRepo;
  cloneFiles: CloneFiles;
  archiveWriter: ArchiveWriter;
  archive: ArchiveReader;
  reviewRepoIn(db: Db): CiRunStore;
  github(): Promise<GitHubClient>;
}

/** Everything the three routes share: the agent, the repository and the files of the export. */
interface Prepared {
  agent: AgentRow;
  repo: RepoRow;
  slug: string;
  source: ManifestSource;
  skills: SkillSource[];
  installation: InstallationRow | undefined;
  /** Manifest and skill files, then `memory.jsonl`. */
  config: CommitFile[];
  runner: Array<{ path: string; contents: string; sizeBytes: number }>;
}

const NO_LIMIT = Number.MAX_SAFE_INTEGER;
const DEFAULT_SETTINGS = { reopened: false, postAs: 'github_review' as CiPostAs };

const size = (text: string) => Buffer.byteLength(text, 'utf8');

function toSource(agent: AgentRow): ManifestSource {
  return {
    name: agent.name,
    version: agent.version,
    model: agent.model,
    systemPrompt: agent.systemPrompt,
    strategy: agent.strategy,
    ciFailOn: agent.ciFailOn,
  };
}

/** One GitHub call of a refresh: its error becomes an `AppError` with a fixed text (AC-20). */
async function runsCall<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    throw toExportError('runs', err);
  }
}

function toCiRun(row: StoredCiRun): CiRun {
  return {
    id: row.id,
    repo: row.repo,
    pr_number: row.prNumber,
    agent_id: row.agentId,
    agent: row.agent,
    status: row.status as CiRunStatus,
    reason: row.reason as CiRunReason | null,
    verdict: row.verdict as Verdict | null,
    findings_count: row.findingsCount,
    cost_usd: row.costUsd,
    duration_ms: row.durationMs,
    ran_at: (row.ranAt ?? new Date(0)).toISOString(),
    github_url: row.githubUrl ?? '',
    commit_sha: row.commitSha ?? '',
    model: row.model,
    agent_version: row.agentVersion,
    runner_version: row.runnerVersion,
  };
}

export class CiService {
  private repo: CiRepository;
  /** The last export of each repository, by repository id; the next one starts after it. */
  private exports = new Map<string, Promise<unknown>>();

  constructor(private deps: CiDeps) {
    this.repo = new CiRepository(deps.db, (db) => deps.reviewRepoIn(db));
  }

  /** AC-7: the files of the export, built from the agent's current config. No GitHub call. */
  async preview(workspaceId: string, agentId: string, input: CiPreviewInput): Promise<CiPreview> {
    const p = await this.prepare(workspaceId, agentId, input.repo_id);
    const settings = await this.settingsFor(p.repo.id, input);
    const workflow = settings.workflowText ?? renderWorkflow(settings);
    const runnerPaths = new Set(p.runner.map((f) => f.path));
    return {
      files: this.allFiles(p, workflow).map((f) => ({
        path: f.path,
        // Runner files are listed with their size only.
        contents: runnerPaths.has(f.path) ? null : f.contents,
        editable: f.path === WORKFLOW_PATH,
        size_bytes: size(f.contents),
      })),
      reopened: settings.reopened,
      post_as: settings.postAs,
      workflow_edited: settings.workflowText !== null,
    };
  }

  /**
   * AC-9, AC-10, AC-13: one commit on `devdigest/ci`, a PR, one saved installation — saved last.
   * Exports to one repository run one after another: two at a time would both rebuild the branch
   * from the default one (the later commit drops the files of the earlier) and could take one slug.
   */
  exportToRepo(workspaceId: string, agentId: string, input: CiExportInput): Promise<CiExport> {
    return this.inTurn(input.repo_id, () => this.runExport(workspaceId, agentId, input));
  }

  private async runExport(
    workspaceId: string,
    agentId: string,
    input: CiExportInput,
  ): Promise<CiExport> {
    const p = await this.prepare(workspaceId, agentId, input.repo_id);
    let github: GitHubClient;
    try {
      github = await this.deps.github();
    } catch (err) {
      if (err instanceof ConfigError) {
        throw new AppError('github_token_missing', 'The GitHub token is not configured', 409);
      }
      throw err;
    }
    const ref: RepoRef = { owner: p.repo.owner, name: p.repo.name };
    const call = async <T>(step: ExportStep, fn: () => Promise<T>): Promise<T> => {
      try {
        return await fn();
      } catch (err) {
        throw toExportError(step, err);
      }
    };

    const base = await call('read', () => github.getDefaultBranch(ref));
    const openPr = await call('pr', () => github.findOpenPr(ref, EXPORT_BRANCH));
    const commit = await call('commit', () =>
      github.commitFiles(ref, {
        branch: EXPORT_BRANCH,
        base,
        from: openPr ? 'branch' : 'base',
        message: COMMIT_MESSAGE,
        files: this.allFiles(p, input.workflow),
      }),
    );

    let result: CiExport['result'];
    let prUrl: string | null;
    if (!commit.committed) {
      result = 'unchanged';
      prUrl = openPr?.url ?? null;
    } else if (openPr) {
      result = 'updated';
      prUrl = openPr.url;
    } else {
      const pr = await call('pr', () =>
        github.openPullRequest(ref, { title: PR_TITLE, head: EXPORT_BRANCH, base, body: PR_BODY }),
      );
      result = 'created';
      prUrl = pr.url;
    }

    // Everything GitHub had to do has succeeded: only now is anything stored.
    const generated = renderWorkflow({ reopened: input.reopened, postAs: input.post_as });
    const hash = configHash(p.source, p.skills);
    const row = await this.repo.save({
      agentId: p.agent.id,
      repoId: p.repo.id,
      repo: p.repo.fullName,
      slug: p.slug,
      agentVersion: p.agent.version,
      reopened: input.reopened,
      postAs: input.post_as,
      configHash: hash,
      workflow: input.workflow === generated ? null : input.workflow,
      prUrl,
    });
    return {
      result,
      pr_url: prUrl,
      installation: this.toInstallation(row, false, await this.repo.lastRun(row.repoId, p.agent.id)),
    };
  }

  /** AC-12: the same paths and contents as the export commit, in one zip. Nothing stored, no GitHub call. */
  async zip(
    workspaceId: string,
    agentId: string,
    input: CiExportInput,
  ): Promise<{ filename: string; bytes: Uint8Array }> {
    const p = await this.prepare(workspaceId, agentId, input.repo_id);
    return {
      filename: `devdigest-ci-${p.slug}.zip`,
      bytes: this.deps.archiveWriter.zip(this.allFiles(p, input.workflow)),
    };
  }

  /** AC-14: the agent's installations; `outdated` when the config generated now differs from the export. */
  async list(workspaceId: string, agentId: string): Promise<{ installations: CiInstallation[] }> {
    const agent = await this.requireAgent(workspaceId, agentId);
    const skills = await this.activeSkills(workspaceId, agent.id);
    const current = configHash(toSource(agent), skills);
    const rows = await this.repo.list(agent.id);
    return {
      installations: rows.map(({ row, lastRun }) =>
        this.toInstallation(row, agent.provider !== 'openrouter' || row.configHash !== current, lastRun),
      ),
    };
  }

  /**
   * AC-15…AC-20: read the workflow runs of every repository with an installation
   * and store what they hold. No model call. A repository GitHub cannot be read
   * for goes to `errors` and the others go on.
   */
  async refresh(workspaceId: string): Promise<CiRunList> {
    const repos = await this.repo.installedRepos(workspaceId);
    const errors: CiRunList['errors'] = [];
    if (repos.length > 0) {
      let github: GitHubClient | null = null;
      try {
        github = await this.deps.github();
      } catch (err) {
        if (!(err instanceof ConfigError)) throw err;
        for (const r of repos) {
          errors.push({
            repo: r.fullName,
            code: 'github_token_missing',
            message: 'The GitHub token is not configured',
          });
        }
      }
      if (github) {
        const client = github;
        const results = await Promise.all(repos.map((r) => this.refreshRepo(client, workspaceId, r)));
        results.forEach((err, i) => {
          if (err) errors.push({ repo: repos[i]!.fullName, code: err.code, message: err.message });
        });
      }
    }
    return { runs: await this.storedRuns(workspaceId), errors };
  }

  /** C-9: the stored rows, newest first; with `agentId` only that agent's. No GitHub call. */
  async runs(workspaceId: string, agentId?: string): Promise<CiRunList> {
    if (agentId) await this.requireAgent(workspaceId, agentId);
    return { runs: await this.storedRuns(workspaceId, agentId), errors: [] };
  }

  // ------------------------------------------------------------------ internals

  /** Run `job` after the earlier exports of this repository, also after a failed one (this process only). */
  private inTurn<T>(repoId: string, job: () => Promise<T>): Promise<T> {
    const earlier = this.exports.get(repoId) ?? Promise.resolve();
    const run = earlier.then(job, job);
    this.exports.set(repoId, run);
    const forget = () => {
      if (this.exports.get(repoId) === run) this.exports.delete(repoId);
    };
    run.then(forget, forget);
    return run;
  }

  private async storedRuns(workspaceId: string, agentId?: string): Promise<CiRun[]> {
    return (await this.repo.listRuns(workspaceId, agentId)).map(toCiRun);
  }

  /**
   * One repository (section 7 of the plan). Returns the error to report, or null.
   * A failed list ends the repository without a write; a failed artifact only
   * leaves its run as it was.
   */
  private async refreshRepo(
    github: GitHubClient,
    workspaceId: string,
    repo: InstalledRepo,
  ): Promise<AppError | null> {
    const ref: RepoRef = { owner: repo.owner, name: repo.name };
    try {
      if (!repo.workflowSeen) {
        if (!(await runsCall(() => github.hasWorkflow(ref, WORKFLOW_PATH)))) return null;
        await this.repo.markWorkflowSeen(repo.id);
      }
      const listed = await runsCall(() => github.listWorkflowRuns(ref, WORKFLOW_FILE, RUNS_LIMIT));
      await this.repo.removeStaleRuns(
        repo.id,
        listed.map((r) => r.id),
      );
      const own = listed.filter((r) => isOwnRun(r, repo.fullName));
      const stored = await this.repo.storedWorkflowRuns(
        repo.id,
        own.map((r) => r.id),
      );
      const results = await Promise.all(
        own.map((run) => this.refreshRun(github, workspaceId, repo, ref, run, stored.get(run.id))),
      );
      // One error per repository: that of the newest unread run (the list is newest first).
      return results.find((r): r is AppError => r !== null) ?? null;
    } catch (err) {
      if (err instanceof AppError) return err;
      throw err;
    }
  }

  private async refreshRun(
    github: GitHubClient,
    workspaceId: string,
    repo: InstalledRepo,
    ref: RepoRef,
    run: WorkflowRun,
    stored: { attempt: number; finished: boolean } | undefined,
  ): Promise<AppError | null> {
    const step = nextStep(stored, run);
    if (step === 'skip') return null;
    let items: CiResultItem[] | null = null;
    let hadArtifact = false;
    if (step === 'read') {
      try {
        const artifact = await runsCall(() =>
          github.findRunArtifact(ref, run.id, resultArtifactName(run.attempt)),
        );
        if (artifact && !artifact.expired) {
          hadArtifact = true;
          if (artifact.sizeBytes <= RESULT_MAX_BYTES) {
            const zip = await runsCall(() =>
              github.downloadArtifact(ref, artifact.id, RESULT_MAX_BYTES),
            );
            if (zip.ok) items = parseResult(this.deps.archive, zip.bytes, run);
            else if (zip.reason === 'expired') hadArtifact = false;
          }
        }
      } catch (err) {
        if (err instanceof AppError) return err;
        throw err;
      }
    }
    await this.repo.storeRun({
      workspaceId,
      repoId: repo.id,
      githubRunId: run.id,
      attempt: run.attempt,
      finished: run.finished,
      githubUrl: run.url,
      ranAt: new Date(run.startedAt),
      rows: toOutcome(run, items, hadArtifact),
    });
    return null;
  }

  private async requireAgent(workspaceId: string, agentId: string): Promise<AgentRow> {
    const agent = await this.deps.agentsRepo.getById(workspaceId, agentId);
    if (!agent) throw new NotFoundError('Agent not found');
    return agent;
  }

  private async activeSkills(workspaceId: string, agentId: string): Promise<SkillSource[]> {
    const rows = await this.deps.agentsRepo.activeSkillsForAgent(agentId, workspaceId);
    return rows.map((s) => ({ name: s.name, body: s.body }));
  }

  /** The runner folder `agent-runner/dist`, sorted by path; any gap is `runner_not_built`. */
  private async readRunner(): Promise<Prepared['runner']> {
    const notBuilt = () =>
      new AppError('runner_not_built', `The CI runner is not built. Run: ${RUNNER_BUILD_COMMAND}`, 409);
    const listed = await this.deps.cloneFiles.list(RUNNER_DIST_DIR, { skipDirs: [] });
    if (!listed || !RUNNER_REQUIRED_FILES.every((f) => listed.includes(f))) throw notBuilt();
    const out: Prepared['runner'] = [];
    for (const rel of [...listed].sort()) {
      const read = await this.deps.cloneFiles.readText(RUNNER_DIST_DIR, rel, NO_LIMIT);
      if (!read.ok) throw notBuilt();
      out.push({ path: `${RUNNER_DIR}/${rel}`, contents: read.text, sizeBytes: read.sizeBytes });
    }
    return out;
  }

  /** One place for the three routes, in this order: agent, repository, provider, runner. */
  private async prepare(workspaceId: string, agentId: string, repoId: string): Promise<Prepared> {
    const agent = await this.requireAgent(workspaceId, agentId);
    const repo = await this.repo.getRepo(workspaceId, repoId);
    if (!repo) throw new NotFoundError('Repository not found');
    if (agent.provider !== 'openrouter') {
      throw new AppError(
        'provider_not_supported',
        'Only agents that use the openrouter provider can be exported to CI',
        409,
      );
    }
    const runner = await this.readRunner();

    const [skills, installation, taken] = await Promise.all([
      this.activeSkills(workspaceId, agent.id),
      this.repo.getInstallation(agent.id, repo.id),
      this.repo.otherSlugs(repo.id, agent.id),
    ]);
    const slug = installation?.slug ?? freeSlug(slugify(agent.name), new Set(taken));
    const source = toSource(agent);
    return {
      agent,
      repo,
      slug,
      source,
      skills,
      installation,
      config: [...configFiles(slug, source, skills), { path: MEMORY_PATH, contents: '' }],
      runner,
    };
  }

  /** AC-7 order: manifest, skills, `memory.jsonl`, workflow, runner files. */
  private allFiles(p: Prepared, workflow: string): CommitFile[] {
    return [
      ...p.config,
      { path: WORKFLOW_PATH, contents: workflow },
      ...p.runner.map((f) => ({ path: f.path, contents: f.contents })),
    ];
  }

  /** AC-11: the settings sent, else those of the newest export of the repository, else the defaults. */
  private async settingsFor(
    repoId: string,
    input: CiPreviewInput,
  ): Promise<{ reopened: boolean; postAs: CiPostAs; workflowText: string | null }> {
    if (input.reopened === undefined && input.post_as === undefined) {
      const newest = await this.repo.newestInstallation(repoId);
      if (newest) {
        return { reopened: newest.reopened, postAs: newest.postAs, workflowText: newest.workflow };
      }
    }
    return {
      reopened: input.reopened ?? DEFAULT_SETTINGS.reopened,
      postAs: input.post_as ?? DEFAULT_SETTINGS.postAs,
      workflowText: null,
    };
  }

  private toInstallation(
    row: InstallationRow,
    outdated: boolean,
    lastRun: LastRunRow | null,
  ): CiInstallation {
    return {
      id: row.id,
      agent_id: row.agentId,
      repo_id: row.repoId,
      repo: row.repo,
      slug: row.slug,
      agent_version: row.agentVersion,
      outdated,
      pr_url: row.prUrl,
      installed_at: row.installedAt.toISOString(),
      updated_at: row.updatedAt.toISOString(),
      last_run: lastRun
        ? { status: lastRun.status, ran_at: lastRun.ranAt.toISOString(), github_url: lastRun.githubUrl }
        : null,
    };
  }
}
