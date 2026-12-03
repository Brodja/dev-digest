import { and, eq } from 'drizzle-orm';
import type { Db } from '../../db/client.js';
import * as t from '../../db/schema.js';

/** Project Context data access: reads `repos` only. Workspace-scoped. */
export class ContextRepository {
  constructor(private db: Db) {}

  async getRepoClone(
    workspaceId: string,
    repoId: string,
  ): Promise<{ id: string; clonePath: string | null } | undefined> {
    const [row] = await this.db
      .select({ id: t.repos.id, clonePath: t.repos.clonePath })
      .from(t.repos)
      .where(and(eq(t.repos.workspaceId, workspaceId), eq(t.repos.id, repoId)));
    return row;
  }
}
