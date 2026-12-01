import type { SmartDiff } from '@devdigest/shared';
import type { PullRow } from '../../db/rows.js';
import { NotFoundError } from '../../platform/errors.js';
import { buildSmartDiff, type CountableReview, type PrFileSlice } from './helpers.js';

/** The slice of the review repository this service uses (structural; no module import). */
interface SmartDiffRepo {
  getPull(workspaceId: string, prId: string): Promise<PullRow | undefined>;
  getPrFiles(prId: string): Promise<PrFileSlice[]>;
  reviewsForPull(prId: string): Promise<CountableReview[]>;
}

/** Structural deps: the composition root passes itself; no `Container` import. */
export interface SmartDiffDeps {
  readonly reviewRepo: SmartDiffRepo;
}

/** Smart Diff (plan 003): files grouped by role + counted findings. No model call. */
export class SmartDiffService {
  constructor(private readonly deps: SmartDiffDeps) {}

  async get(workspaceId: string, prId: string): Promise<SmartDiff> {
    const repo = this.deps.reviewRepo;
    const pull = await repo.getPull(workspaceId, prId);
    if (!pull) throw new NotFoundError('Pull request not found');
    const [files, rows] = await Promise.all([repo.getPrFiles(prId), repo.reviewsForPull(prId)]);
    return buildSmartDiff(files, rows);
  }
}
