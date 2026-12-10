import type {
  EvalCaseDraft,
  EvalCaseInput,
  EvalCaseList,
  EvalCaseRecord,
  EvalCaseUpdate,
  EvalDashboard,
  EvalOkResult,
  EvalRunDetail,
  EvalRunList,
  EvalRunRecord,
  ExpectedRange,
  LLMProvider,
  Provider,
  Severity,
  SkillSource,
  UnifiedDiff,
} from '@devdigest/shared';
import type { Db } from '../../db/client.js';
import type { AgentRow, FindingRow, PullRow } from '../../db/rows.js';
import { AppError, ConfigError, ConflictError, NotFoundError } from '../../platform/errors.js';
import { EVAL_CASE_TIMEOUT_MS, EVAL_ERROR, EVAL_RUN_ERROR } from './constants.js';
import {
  caseDiff,
  checkName,
  checkRanges,
  draftName,
  patchTooLarge,
  toRunDetail,
  toRunRecord,
} from './helpers.js';
import { EvalRepository, type EvalCaseRow, type LastResultRow } from './repository.js';
import { EvalRunner } from './runner.js';

/** The slices of other modules' repositories this service uses (structural; no module import). */
interface EvalAgentsRepo {
  getById(workspaceId: string, id: string): Promise<AgentRow | undefined>;
  activeSkillsForAgent(
    agentId: string,
    workspaceId: string,
  ): Promise<
    Array<{
      name: string;
      version: number;
      description: string;
      body: string;
      source: SkillSource;
    }>
  >;
}

/** The part of a Fastify logger the run start uses. */
export interface EvalLog {
  error(obj: unknown, msg?: string): void;
}

interface EvalReviewRepo {
  findingContext(
    findingId: string,
  ): Promise<{ finding: FindingRow; review: { agentId: string | null }; pull: PullRow } | undefined>;
  getPrFiles(prId: string): Promise<Array<{ path: string; patch: string | null }>>;
}

/** Structural deps: the composition root passes itself; no `Container` import. */
export interface EvalDeps {
  readonly db: Db;
  readonly agentsRepo: EvalAgentsRepo;
  readonly reviewRepo: EvalReviewRepo;
  readonly parseDiff: (raw: string) => UnifiedDiff;
  llm(provider: Provider): Promise<LLMProvider>;
}

interface CaseSource {
  kind: 'must_find' | 'must_not_flag';
  finding: FindingRow;
  review: { agentId: string | null };
  inputDiff: string;
  inputMeta: { title: string; body: string | null };
}

/** Eval cases (plan 014): drafts from findings, case CRUD. Makes no model call. */
export class EvalService {
  private readonly repo: EvalRepository;
  /** AC-44: time one case may take; a test can shorten it. */
  caseTimeoutMs = EVAL_CASE_TIMEOUT_MS;

  constructor(private readonly deps: EvalDeps) {
    this.repo = new EvalRepository(deps.db);
  }

  /** The finding, its decision, and the case input built from its PR now (AC-11, AC-14...AC-16). */
  private async source(workspaceId: string, findingId: string): Promise<CaseSource> {
    const ctx = await this.deps.reviewRepo.findingContext(findingId);
    if (!ctx || ctx.pull.workspaceId !== workspaceId) throw new NotFoundError('Finding not found');
    const { finding, review, pull } = ctx;
    if (!finding.acceptedAt && !finding.dismissedAt) {
      throw new ConflictError(EVAL_ERROR.findingOpen.code, 'The finding is neither accepted nor dismissed');
    }
    const files = await this.deps.reviewRepo.getPrFiles(pull.id);
    const file = files.find((f) => f.path === finding.file && f.patch);
    if (!file?.patch) {
      throw new ConflictError(EVAL_ERROR.noDiff.code, 'No patch is stored for the finding file');
    }
    if (patchTooLarge(file.patch)) {
      throw new ConflictError(EVAL_ERROR.diffTooLarge.code, 'The patch of the finding file is too large');
    }
    return {
      kind: finding.acceptedAt ? 'must_find' : 'must_not_flag',
      finding,
      review,
      inputDiff: caseDiff(finding.file, file.patch),
      inputMeta: { title: pull.title, body: pull.body ?? null },
    };
  }

  async draft(workspaceId: string, findingId: string): Promise<EvalCaseDraft> {
    const src = await this.source(workspaceId, findingId);
    const { finding } = src;
    const agent = src.review.agentId
      ? await this.deps.agentsRepo.getById(workspaceId, src.review.agentId)
      : undefined;
    const taken = agent ? await this.repo.caseNames(agent.id) : new Set<string>();
    const existing = await this.repo.casesFromFinding(workspaceId, findingId);
    return {
      source_finding_id: finding.id,
      agent_id: agent?.id ?? null,
      kind: src.kind,
      name: draftName(src.kind, finding.file, finding.startLine, finding.endLine, taken),
      input_diff: src.inputDiff,
      input_meta: src.inputMeta,
      expected_output: [
        {
          file: finding.file,
          start_line: finding.startLine,
          end_line: finding.endLine,
          severity: finding.severity as Severity,
          category: finding.category,
          title: finding.title,
        },
      ],
      existing_cases: existing.map((c) => ({ id: c.id, name: c.name, owner_id: c.ownerId })),
    };
  }

  async list(workspaceId: string, agentId: string): Promise<EvalCaseList> {
    await this.requireAgent(workspaceId, agentId);
    const rows = await this.repo.listCases(workspaceId, agentId);
    const [version, last] = await Promise.all([
      this.repo.datasetVersion(agentId),
      this.repo.lastResults(rows.map((r) => r.id)),
    ]);
    return {
      agent_id: agentId,
      dataset_version: version,
      cases: rows.map((r) => toRecord(r, last.get(r.id))),
    };
  }

  async create(workspaceId: string, agentId: string, input: EvalCaseInput): Promise<EvalCaseRecord> {
    await this.requireAgent(workspaceId, agentId);
    const src = await this.source(workspaceId, input.source_finding_id);
    const name = checkName(input.name);
    const ranges = checkRanges(input.expected_output, this.deps.parseDiff(src.inputDiff));
    const res = await this.repo.createCase({
      workspaceId,
      agentId,
      sourceFindingId: src.finding.id,
      name,
      kind: src.kind,
      inputDiff: src.inputDiff,
      inputMeta: src.inputMeta,
      expectedOutput: ranges,
    });
    if (!res.ok) throw conflict(res.code);
    return toRecord(res.row, undefined);
  }

  async update(workspaceId: string, caseId: string, input: EvalCaseUpdate): Promise<EvalCaseRecord> {
    const current = await this.requireCase(workspaceId, caseId);
    const patch: { name?: string; expectedOutput?: ExpectedRange[] } = {};
    if (input.name !== undefined) patch.name = checkName(input.name);
    if (input.expected_output !== undefined) {
      patch.expectedOutput = checkRanges(
        input.expected_output,
        this.deps.parseDiff(current.inputDiff ?? ''),
      );
    }
    const res = await this.repo.updateCase(workspaceId, caseId, patch);
    if (!res.ok) {
      if (res.code === 'not_found') throw new NotFoundError('Eval case not found');
      throw conflict(res.code);
    }
    const last = await this.repo.lastResults([caseId]);
    return toRecord(res.row, last.get(caseId));
  }

  async remove(workspaceId: string, caseId: string): Promise<EvalOkResult> {
    await this.requireCase(workspaceId, caseId);
    if (!(await this.repo.deleteCase(workspaceId, caseId))) throw new NotFoundError('Eval case not found');
    return { ok: true };
  }

  /**
   * AC-29, AC-40...AC-42: checks in the order not_found, eval_model_unconfigured, eval_no_cases,
   * eval_run_in_progress; the run starts in the background and the record is returned at once.
   */
  async startRun(workspaceId: string, agentId: string, log: EvalLog): Promise<EvalRunRecord> {
    const agent = await this.deps.agentsRepo.getById(workspaceId, agentId);
    if (!agent) throw new NotFoundError('Agent not found');
    try {
      await this.deps.llm(agent.provider);
    } catch (err) {
      if (err instanceof ConfigError) {
        throw new ConflictError(
          EVAL_RUN_ERROR.unconfigured.code,
          `No API key is configured for ${agent.provider}`,
        );
      }
      throw err;
    }
    const skills = await this.deps.agentsRepo.activeSkillsForAgent(agentId, workspaceId);
    const res = await this.repo.createRun({ workspaceId, agentId, agent, skills });
    if (!res.ok) {
      throw new ConflictError(
        res.code,
        res.code === 'eval_no_cases' ? 'The agent has no eval case' : 'A run of this agent is already queued or running',
      );
    }
    const runner = new EvalRunner({
      store: this.repo,
      llm: (p) => this.deps.llm(p),
      parseDiff: (raw) => this.deps.parseDiff(raw),
      caseTimeoutMs: this.caseTimeoutMs,
      onError: (message, err) => log.error({ err: (err as Error).message }, message),
    });
    void runner.execute(res.run.id).catch((err: unknown) => log.error({ err: (err as Error).message }, 'eval run failed'));
    return toRunRecord(res.run);
  }

  async listRuns(workspaceId: string, agentId: string): Promise<EvalRunList> {
    await this.requireAgent(workspaceId, agentId);
    const rows = await this.repo.listRuns(agentId);
    return { agent_id: agentId, runs: rows.map(toRunRecord) };
  }

  async getRun(workspaceId: string, runId: string): Promise<EvalRunDetail> {
    const found = await this.repo.getRun(workspaceId, runId);
    if (!found) throw new NotFoundError('Eval run not found');
    return toRunDetail(found.run, found.results);
  }

  async dashboard(workspaceId: string): Promise<EvalDashboard> {
    const d = await this.repo.dashboard(workspaceId);
    return {
      agents: d.agents.map((a) => ({
        agent_id: a.id,
        name: a.name,
        provider: a.provider,
        model: a.model,
        cases_total: a.casesTotal,
        latest_run: a.latest ? toRunRecord(a.latest) : null,
        active_run: a.active ? toRunRecord(a.active) : null,
        recall_series: a.recallSeries,
      })),
      recent_runs: d.recent.map(toRunRecord),
    };
  }

  /** AC-45: called once at start-up. */
  async reapInterrupted(): Promise<number> {
    return this.repo.reapInterrupted();
  }

  /**
   * eval_cases.owner_id has no FK, so a deleted agent leaves its cases behind; such a case answers
   * like an unknown one (404) instead of reaching withDataset, whose dataset insert would hit the
   * agents FK and give a 500.
   */
  private async requireCase(workspaceId: string, caseId: string): Promise<EvalCaseRow> {
    const current = await this.repo.getCase(workspaceId, caseId);
    if (!current || !(await this.deps.agentsRepo.getById(workspaceId, current.ownerId))) {
      throw new NotFoundError('Eval case not found');
    }
    return current;
  }

  private async requireAgent(workspaceId: string, agentId: string): Promise<void> {
    if (!(await this.deps.agentsRepo.getById(workspaceId, agentId))) {
      throw new NotFoundError('Agent not found');
    }
  }
}

function conflict(code: 'eval_case_exists' | 'eval_case_name_taken' | 'eval_case_limit'): AppError {
  const messages = {
    eval_case_exists: 'The agent already has a case made from this finding',
    eval_case_name_taken: 'Another case of the agent has this name',
    eval_case_limit: 'The agent already has 50 cases',
  } as const;
  return new ConflictError(code, messages[code]);
}

function toRecord(row: EvalCaseRow, last: LastResultRow | undefined): EvalCaseRecord {
  return {
    id: row.id,
    owner_kind: 'agent',
    owner_id: row.ownerId,
    name: row.name,
    kind: row.kind,
    input_diff: row.inputDiff ?? '',
    input_meta: row.inputMeta as EvalCaseRecord['input_meta'],
    expected_output: row.expectedOutput as ExpectedRange[],
    source_finding_id: row.sourceFindingId,
    last_result:
      last && last.status !== 'pending'
        ? {
            run_id: last.runId,
            ran_at: last.ranAt.toISOString(),
            status: last.status,
            expected_count: last.expectedCount,
            got_count: last.gotCount,
            duration_ms: last.durationMs,
            cost_usd: last.costUsd,
            error: last.error,
          }
        : null,
    created_at: row.createdAt.toISOString(),
    updated_at: row.updatedAt.toISOString(),
  };
}
