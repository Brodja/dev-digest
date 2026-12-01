import type { BlastRadiusResponse } from '@devdigest/shared';
import type { PullRow } from '../../db/rows.js';
import { NotFoundError } from '../../platform/errors.js';
import { mapBlast, type BlastInput, type BlastMeta } from './helpers.js';

/** The slice of the review repository this service uses (structural; no module import). */
interface BlastReviewRepo {
  getPull(workspaceId: string, prId: string): Promise<PullRow | undefined>;
  getRepo(repoId: string): Promise<{ defaultBranch: string } | undefined>;
  getPrFiles(prId: string): Promise<Array<{ path: string }>>;
}

/** The slice of the repo-intel facade this service uses (reached through `container.repoIntel`). */
interface BlastRepoIntel {
  getBlastRadius(repoId: string, changedFiles: string[]): Promise<BlastInput>;
  getIndexState(
    repoId: string,
  ): Promise<{ status: BlastMeta['indexStatus']; lastIndexedSha: string }>;
}

/** Structural deps: the composition root passes itself; no `Container` import. */
export interface BlastDeps {
  readonly reviewRepo: BlastReviewRepo;
  readonly repoIntel: BlastRepoIntel;
  readonly blastLimits: { readonly maxCallers: number };
}

export interface BlastLog {
  info(obj: Record<string, unknown>, msg: string): void;
}

/** Blast radius (plan 005): changed symbols, callers, endpoints, crons from the prebuilt index. No model call. */
export class BlastService {
  constructor(private readonly deps: BlastDeps) {}

  async get(workspaceId: string, prId: string, log?: BlastLog): Promise<BlastRadiusResponse> {
    const started = Date.now();
    const { reviewRepo, repoIntel, blastLimits } = this.deps;

    const pull = await reviewRepo.getPull(workspaceId, prId);
    if (!pull) throw new NotFoundError('Pull request not found');
    const repo = await reviewRepo.getRepo(pull.repoId);
    if (!repo) throw new NotFoundError('Repository not found');

    const changedFiles = (await reviewRepo.getPrFiles(prId)).map((f) => f.path);
    const [result, state] = await Promise.all([
      repoIntel.getBlastRadius(pull.repoId, changedFiles),
      repoIntel.getIndexState(pull.repoId),
    ]);

    const body = mapBlast(result, {
      indexStatus: state.status,
      lastIndexedSha: state.lastIndexedSha,
      defaultBranch: repo.defaultBranch,
      maxCallers: blastLimits.maxCallers,
    });

    log?.info(
      {
        prId,
        changedFiles: changedFiles.length,
        symbols: body.counts.symbols,
        callers: body.counts.callers,
        durationMs: Date.now() - started,
        source: body.degraded ? 'fallback' : 'index',
        degraded: body.degraded,
        reason: body.reason,
      },
      'blast.computed',
    );
    return body;
  }
}
