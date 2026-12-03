import { renderProjectContextBlock } from '@devdigest/reviewer-core';
import type {
  ContextDocument,
  ContextDocumentContent,
  ContextListing,
  ContextUsedBy,
} from '@devdigest/shared';
import type { Container } from '../../platform/container.js';
import { NotFoundError } from '../../platform/errors.js';
import { ContextRepository } from './repository.js';
import {
  IO_CONCURRENCY,
  MAX_CHECKOUT_FILE_BYTES,
  MAX_LISTED_FILES,
  SKIP_DIRS,
} from './constants.js';
import {
  byPath,
  compileGlob,
  docTypeOf,
  isDocumentPath,
  mapLimit,
  resolveRoots,
} from './helpers.js';

interface Candidate {
  path: string;
  sizeBytes: number;
}

/**
 * Project Context (specs/2026-12-03-project-context.md): lists a repo clone's
 * documents and serves one. Reads the clone only — no git or GitHub call.
 */
export class ContextService {
  private repo: ContextRepository;

  constructor(private container: Container) {
    this.repo = new ContextRepository(container.db);
  }

  private async cloneOf(workspaceId: string, repoId: string) {
    const row = await this.repo.getRepoClone(workspaceId, repoId);
    if (!row) throw new NotFoundError('Repo not found');
    return row;
  }

  private matchers(roots: string[]): RegExp[] {
    return roots.map(compileGlob);
  }

  private async syncedAt(repoId: string): Promise<string | null> {
    try {
      const { updatedAt } = await this.container.repoIntel.getIndexState(repoId);
      const ms = updatedAt instanceof Date ? updatedAt.getTime() : Number.NaN;
      return Number.isFinite(ms) && ms > 0 ? new Date(ms).toISOString() : null;
    } catch {
      return null;
    }
  }

  private tokensOf(path: string, text: string): number {
    return this.container.tokenizer.count(renderProjectContextBlock({ path, text }));
  }

  /** Agents whose own list holds each path (C-3, `via: 'agent'`), one entry per agent. */
  private async usedByPath(workspaceId: string): Promise<Map<string, ContextUsedBy[]>> {
    const byPathMap = new Map<string, ContextUsedBy[]>();
    for (const r of await this.container.agentsRepo.contextDocUsage(workspaceId)) {
      const list = byPathMap.get(r.path) ?? [];
      if (list.some((u) => u.agent_id === r.agentId)) continue;
      list.push({ agent_id: r.agentId, agent_name: r.agentName, via: 'agent' });
      byPathMap.set(r.path, list);
    }
    return byPathMap;
  }

  async listing(workspaceId: string, repoId: string): Promise<ContextListing> {
    const repo = await this.cloneOf(workspaceId, repoId);
    const roots = resolveRoots(this.container.config.contextRoots);
    const synced_at = await this.syncedAt(repoId);
    const empty = (clone_available: boolean): ContextListing => ({
      repo_id: repoId,
      roots,
      clone_available,
      synced_at,
      total_files: 0,
      total_tokens: 0,
      truncated: false,
      documents: [],
    });
    if (!repo.clonePath) return empty(false);
    const files = this.container.cloneFiles;
    const all = await files.list(repo.clonePath, { skipDirs: SKIP_DIRS });
    if (all === null) return empty(false);

    const matchers = this.matchers(roots);
    const matched = all.filter((p) => isDocumentPath(p, matchers)).sort(byPath);
    const checked = await mapLimit(matched, IO_CONCURRENCY, async (path) => {
      const st = await files.stat(repo.clonePath!, path, MAX_CHECKOUT_FILE_BYTES);
      return st.ok ? ({ path, sizeBytes: st.sizeBytes } as Candidate) : null;
    });
    const candidates = checked.filter((c): c is Candidate => c !== null);
    const slice = candidates.slice(0, MAX_LISTED_FILES);

    const usage = await this.usedByPath(workspaceId);
    const read = await mapLimit(slice, IO_CONCURRENCY, async (c): Promise<ContextDocument | null> => {
      const r = await files.readText(repo.clonePath!, c.path, MAX_CHECKOUT_FILE_BYTES);
      if (!r.ok) return null;
      return {
        path: c.path,
        type: docTypeOf(c.path),
        tokens: this.tokensOf(c.path, r.text),
        size_bytes: r.sizeBytes,
        used_by: usage.get(c.path) ?? [],
      };
    });
    const documents = read.filter((d): d is ContextDocument => d !== null);
    // Files past the cap are never read; only slice files failing the UTF-8 read are subtracted.
    const total_files = candidates.length - (slice.length - documents.length);
    return {
      repo_id: repoId,
      roots,
      clone_available: true,
      synced_at,
      total_files,
      total_tokens: documents.reduce((n, d) => n + d.tokens, 0),
      truncated: candidates.length > MAX_LISTED_FILES,
      documents,
    };
  }

  async document(workspaceId: string, repoId: string, path: string): Promise<ContextDocumentContent> {
    const repo = await this.cloneOf(workspaceId, repoId);
    const notFound = () => new NotFoundError('Document not found');
    if (!repo.clonePath) throw notFound();
    const matchers = this.matchers(resolveRoots(this.container.config.contextRoots));
    if (!isDocumentPath(path, matchers)) throw notFound();
    const r = await this.container.cloneFiles.readText(repo.clonePath, path, MAX_CHECKOUT_FILE_BYTES);
    if (!r.ok) throw notFound();
    return { path, type: docTypeOf(path), tokens: this.tokensOf(path, r.text), content: r.text };
  }
}
