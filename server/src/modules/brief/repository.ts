import { eq } from 'drizzle-orm';
import type { PrBriefStored } from '@devdigest/shared';
import type { Db } from '../../db/client.js';
import * as t from '../../db/schema.js';

/**
 * PR brief data access: one row per PR in `pr_brief`, the whole brief as one jsonb
 * document. Workspace scoping is the caller's job (it reads the PR first).
 */
export class BriefRepository {
  constructor(private db: Db) {}

  /** The stored brief, or `undefined` when none was generated for the PR. */
  async get(prId: string): Promise<PrBriefStored | undefined> {
    const [row] = await this.db.select().from(t.prBrief).where(eq(t.prBrief.prId, prId));
    // Only this repository writes `json`, always from a PrBriefStored.
    return row ? (row.json as PrBriefStored) : undefined;
  }

  /** Store the brief, replacing the PR's previous one. */
  async upsert(prId: string, brief: PrBriefStored): Promise<void> {
    await this.db
      .insert(t.prBrief)
      .values({ prId, json: brief })
      .onConflictDoUpdate({ target: t.prBrief.prId, set: { json: brief } });
  }
}
