import type {
  AgentListItem,
  BlastRadiusResponse,
  ConventionsState,
  PrDetail,
  PrMeta,
  Repo,
  ReviewRecord,
  ReviewRunResponse,
  RunSummary,
} from '@devdigest/shared';

/** Per-request limits; `timeoutMs` can only shorten the adapter default. */
export interface RequestOptions {
  timeoutMs?: number;
}

/** Everything the MCP tools need from the DevDigest API; implemented over HTTP in http.ts. */
export interface DevDigestApi {
  listRepos(opts?: RequestOptions): Promise<Repo[]>;
  listPulls(repoId: string, opts?: RequestOptions): Promise<PrMeta[]>;
  getPull(prId: string, opts?: RequestOptions): Promise<PrDetail>;
  listAgents(opts?: RequestOptions): Promise<AgentListItem[]>;
  listRuns(prId: string, opts?: RequestOptions): Promise<RunSummary[]>;
  listReviews(prId: string, opts?: RequestOptions): Promise<ReviewRecord[]>;
  getConventions(repoId: string, opts?: RequestOptions): Promise<ConventionsState>;
  startReview(prId: string, agentId: string, opts?: RequestOptions): Promise<ReviewRunResponse>;
  getBlast(prId: string, opts?: RequestOptions): Promise<BlastRadiusResponse>;
}

/** The API answered with a non-2xx status. */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

/** The API did not answer at all (down, refused, timed out). */
export class ApiUnreachableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ApiUnreachableError';
  }
}
