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
import { ApiError, ApiUnreachableError, type DevDigestApi, type RequestOptions } from './port.js';

export interface HttpApiOptions {
  baseUrl: string;
  timeoutMs: number;
}

/** The only place in the package that calls fetch. */
export class HttpDevDigestApi implements DevDigestApi {
  constructor(private readonly opts: HttpApiOptions) {}

  private async request<T>(method: 'GET' | 'POST', path: string, body?: unknown, opts?: RequestOptions): Promise<T> {
    const timeoutMs = Math.max(1, Math.min(opts?.timeoutMs ?? this.opts.timeoutMs, this.opts.timeoutMs));
    const url = `${this.opts.baseUrl}${path}`;
    let res: Response;
    try {
      res = await fetch(url, {
        method,
        // Content-Type only with a body: Fastify answers 400 to an empty JSON body.
        ...(body !== undefined
          ? { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }
          : {}),
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      throw new ApiUnreachableError(`DevDigest API at ${this.opts.baseUrl} is not reachable (${reason})`);
    }

    const text = await res.text();
    let json: unknown;
    try {
      json = text ? JSON.parse(text) : undefined;
    } catch {
      json = undefined;
    }

    if (!res.ok) {
      const err = (json as { error?: { code?: unknown; message?: unknown } } | undefined)?.error;
      const code = typeof err?.code === 'string' ? err.code : `http_${res.status}`;
      const message = typeof err?.message === 'string' ? err.message : `HTTP ${res.status}`;
      throw new ApiError(res.status, code, message);
    }
    return json as T;
  }

  private id(value: string): string {
    return encodeURIComponent(value);
  }

  listRepos(opts?: RequestOptions): Promise<Repo[]> {
    return this.request('GET', '/repos', undefined, opts);
  }
  listPulls(repoId: string, opts?: RequestOptions): Promise<PrMeta[]> {
    return this.request('GET', `/repos/${this.id(repoId)}/pulls`, undefined, opts);
  }
  getPull(prId: string, opts?: RequestOptions): Promise<PrDetail> {
    return this.request('GET', `/pulls/${this.id(prId)}`, undefined, opts);
  }
  listAgents(opts?: RequestOptions): Promise<AgentListItem[]> {
    return this.request('GET', '/agents', undefined, opts);
  }
  listRuns(prId: string, opts?: RequestOptions): Promise<RunSummary[]> {
    return this.request('GET', `/pulls/${this.id(prId)}/runs`, undefined, opts);
  }
  listReviews(prId: string, opts?: RequestOptions): Promise<ReviewRecord[]> {
    return this.request('GET', `/pulls/${this.id(prId)}/reviews`, undefined, opts);
  }
  getConventions(repoId: string, opts?: RequestOptions): Promise<ConventionsState> {
    return this.request('GET', `/repos/${this.id(repoId)}/conventions`, undefined, opts);
  }
  startReview(prId: string, agentId: string, opts?: RequestOptions): Promise<ReviewRunResponse> {
    return this.request('POST', `/pulls/${this.id(prId)}/review`, { agentId }, opts);
  }
  getBlast(prId: string, opts?: RequestOptions): Promise<BlastRadiusResponse> {
    return this.request('GET', `/pulls/${this.id(prId)}/blast`, undefined, opts);
  }
}
