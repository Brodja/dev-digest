import { renderProjectContextBlock, type ProjectContextDoc } from '@devdigest/reviewer-core';
import type {
  CloneFiles,
  ContextDocument,
  ContextDocumentContent,
  ContextListing,
  ContextUsedBy,
  InheritedDoc,
  Tokenizer,
  TraceSpecRead,
  TraceSpecSkipped,
} from '@devdigest/shared';
import type { Db } from '../../db/client.js';
import type { AppConfig } from '../../platform/config.js';
import { NotFoundError } from '../../platform/errors.js';
import { inheritedDocs, skillVia, type SkillDoc } from '../_shared/context-lists.js';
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
  fitBudget,
  isDocumentPath,
  mapLimit,
  resolveRoots,
} from './helpers.js';

interface Candidate {
  path: string;
  sizeBytes: number;
}

/** What a run takes from the clone: the documents to send and the trace record of the rest. */
export interface ProjectContextRun {
  /** Documents to send, in list order (`ReviewInput.specs`). */
  docs: ProjectContextDoc[];
  /** One entry per sent document, same order as `docs` (C-9). */
  read: TraceSpecRead[];
  /** One entry per document left out, in list order (C-10). */
  skipped: TraceSpecSkipped[];
}

type Loaded =
  | { ok: true; path: string; via: string; text: string; tokens: number }
  | { ok: false; path: string; reason: TraceSpecSkipped['reason'] };

/**
 * What the service needs. Structural on purpose: the composition root passes
 * itself (`container.context`), and this file never imports `Container`, so the
 * container can build the service without a dependency cycle. Members are read
 * at call time, so a test override on the container still applies.
 */
export interface ContextDeps {
  readonly db: Db;
  readonly config: Pick<AppConfig, 'contextRoots' | 'contextBudgetTokens'>;
  readonly cloneFiles: CloneFiles;
  readonly tokenizer: Tokenizer;
  /** Agents whose own list holds each path (`container.agentsRepo`). */
  readonly agentsRepo: {
    contextDocUsage(workspaceId: string): Promise<{ path: string; agentId: string; agentName: string }[]>;
    enabledSkillLinksInWorkspace(
      workspaceId: string,
    ): Promise<{ agentId: string; agentName: string; skillId: string; order: number }[]>;
    /** Enabled agents of the workspace, in no set order (read by `pathsOfEnabledAgents`). */
    listEnabled(workspaceId: string): Promise<{ id: string; name: string }[]>;
    /** One agent's own document paths in prompt order (read by `pathsOfEnabledAgents`). */
    contextPaths(agentId: string): Promise<string[]>;
  };
  /** Documents of active skills (`container.skillsRepo`). */
  readonly skillsRepo: {
    activeContextDocs(workspaceId: string, skillIds?: string[]): Promise<SkillDoc[]>;
  };
  /** Last sync time of the clone (`container.repoIntel`). */
  readonly repoIntel: { getIndexState(repoId: string): Promise<{ updatedAt: Date }> };
}

/**
 * Project Context (specs/2026-12-03-project-context.md): lists a repo clone's
 * documents and serves one. Reads the clone only — no git or GitHub call.
 */
export class ContextService {
  private repo: ContextRepository;

  constructor(private deps: ContextDeps) {
    this.repo = new ContextRepository(deps.db);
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
      const { updatedAt } = await this.deps.repoIntel.getIndexState(repoId);
      const ms = updatedAt instanceof Date ? updatedAt.getTime() : Number.NaN;
      return Number.isFinite(ms) && ms > 0 ? new Date(ms).toISOString() : null;
    } catch {
      return null;
    }
  }

  /**
   * Tokens of the block a review sends for the document. Every document is counted the
   * same way, a 0-byte one included: it is sent as its empty `<untrusted>` wrapper, so
   * its count is above 0 (EC-15, AC-7).
   */
  private tokensOf(path: string, text: string): number {
    return this.deps.tokenizer.count(renderProjectContextBlock({ path, text }));
  }

  /**
   * Agents that use each path (C-3), one entry per agent: `agent` when the path is in its own
   * list, else `skill:<name>` of the first active skill passing it (own wins).
   */
  private async usedByPath(workspaceId: string): Promise<Map<string, ContextUsedBy[]>> {
    const { agentsRepo, skillsRepo } = this.deps;
    const [own, links, docs] = await Promise.all([
      agentsRepo.contextDocUsage(workspaceId),
      agentsRepo.enabledSkillLinksInWorkspace(workspaceId),
      skillsRepo.activeContextDocs(workspaceId),
    ]);
    const byPathMap = new Map<string, ContextUsedBy[]>();
    const add = (path: string, u: ContextUsedBy) => {
      const list = byPathMap.get(path) ?? [];
      list.push(u);
      byPathMap.set(path, list);
    };
    const ownByAgent = new Map<string, string[]>();
    for (const r of own) {
      const paths = ownByAgent.get(r.agentId) ?? [];
      if (paths.includes(r.path)) continue;
      paths.push(r.path);
      ownByAgent.set(r.agentId, paths);
      add(r.path, { agent_id: r.agentId, agent_name: r.agentName, via: 'agent' });
    }
    const linksByAgent = new Map<string, { name: string; links: { skillId: string; order: number }[] }>();
    for (const l of links) {
      const e = linksByAgent.get(l.agentId) ?? { name: l.agentName, links: [] };
      e.links.push({ skillId: l.skillId, order: l.order });
      linksByAgent.set(l.agentId, e);
    }
    for (const [agentId, { name, links: agentLinks }] of linksByAgent) {
      for (const d of inheritedDocs(ownByAgent.get(agentId) ?? [], agentLinks, docs)) {
        add(d.path, { agent_id: agentId, agent_name: name, via: skillVia(d.skill_name) });
      }
    }
    for (const list of byPathMap.values()) {
      list.sort((a, b) => a.agent_name.localeCompare(b.agent_name) || a.agent_id.localeCompare(b.agent_id));
    }
    return byPathMap;
  }

  async listing(workspaceId: string, repoId: string): Promise<ContextListing> {
    const repo = await this.cloneOf(workspaceId, repoId);
    const roots = resolveRoots(this.deps.config.contextRoots);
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
    const files = this.deps.cloneFiles;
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

  /**
   * The documents of one run (AC-36…AC-40): each path of the agent's list, in order,
   * from the clone as last synced. A path that cannot be read, or that would pass the
   * token budget, is left out and recorded with its reason — never an error. No clone
   * (`clonePath` null) → every path is `missing`. Reads only through `cloneFiles` (inside
   * the clone, 2 MiB per file); never touches git or GitHub, never logs document text.
   * `budgetTokens` is the review's `CONTEXT_BUDGET_TOKENS` unless the caller sets its own
   * (the PR brief passes `Infinity` and fits the documents itself, plan 012).
   */
  async forRun(
    clonePath: string | null,
    paths: readonly string[],
    inherited: readonly InheritedDoc[] = [],
    budgetTokens: number = this.deps.config.contextBudgetTokens,
  ): Promise<ProjectContextRun> {
    const files = this.deps.cloneFiles;
    const items = [
      ...paths.map((path) => ({ path, via: 'agent' })),
      ...inherited.map((d) => ({ path: d.path, via: skillVia(d.skill_name) })),
    ];
    const loaded = await mapLimit(items, IO_CONCURRENCY, async ({ path, via }): Promise<Loaded> => {
      if (!clonePath) return { ok: false, path, reason: 'missing' };
      const r = await files.readText(clonePath, path, MAX_CHECKOUT_FILE_BYTES);
      return r.ok
        ? { ok: true, path, via, text: r.text, tokens: this.tokensOf(path, r.text) }
        : { ok: false, path, reason: r.reason };
    });

    const readable = loaded.filter((l): l is Extract<Loaded, { ok: true }> => l.ok);
    const { overBudget } = fitBudget(readable, budgetTokens);
    const over = new Set(overBudget);

    const run: ProjectContextRun = { docs: [], read: [], skipped: [] };
    for (const l of loaded) {
      if (!l.ok) {
        run.skipped.push({ path: l.path, reason: l.reason });
      } else if (over.has(l)) {
        run.skipped.push({ path: l.path, reason: 'over_budget' });
      } else {
        run.docs.push({ path: l.path, text: l.text });
        run.read.push({ path: l.path, type: docTypeOf(l.path), tokens: l.tokens, via: l.via });
      }
    }
    return run;
  }

  /**
   * The documents of every enabled agent of the workspace and of their active skills, each path
   * once, in the order the PR brief sends them (plan 012, AC-14): agents by name, ties by id; an
   * agent's own list first, then its skills' documents in the order a review uses; the first
   * occurrence of a path wins. Empty when no enabled agent has a document. Reads the lists only,
   * never the clone.
   */
  async pathsOfEnabledAgents(workspaceId: string): Promise<string[]> {
    const { agentsRepo, skillsRepo } = this.deps;
    const [enabled, links, docs] = await Promise.all([
      agentsRepo.listEnabled(workspaceId),
      agentsRepo.enabledSkillLinksInWorkspace(workspaceId),
      skillsRepo.activeContextDocs(workspaceId),
    ]);
    const agents = [...enabled].sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
    const linksByAgent = new Map<string, { skillId: string; order: number }[]>();
    for (const l of links) {
      const list = linksByAgent.get(l.agentId) ?? [];
      list.push({ skillId: l.skillId, order: l.order });
      linksByAgent.set(l.agentId, list);
    }
    const ownLists = await Promise.all(agents.map((a) => agentsRepo.contextPaths(a.id)));
    const seen = new Set<string>();
    const paths: string[] = [];
    agents.forEach((agent, i) => {
      const own = ownLists[i] ?? [];
      const inherited = inheritedDocs(own, linksByAgent.get(agent.id) ?? [], docs).map((d) => d.path);
      for (const path of [...own, ...inherited]) {
        if (seen.has(path)) continue;
        seen.add(path);
        paths.push(path);
      }
    });
    return paths;
  }

  async document(workspaceId: string, repoId: string, path: string): Promise<ContextDocumentContent> {
    const repo = await this.cloneOf(workspaceId, repoId);
    const notFound = () => new NotFoundError('Document not found');
    if (!repo.clonePath) throw notFound();
    const matchers = this.matchers(resolveRoots(this.deps.config.contextRoots));
    if (!isDocumentPath(path, matchers)) throw notFound();
    const r = await this.deps.cloneFiles.readText(repo.clonePath, path, MAX_CHECKOUT_FILE_BYTES);
    if (!r.ok) throw notFound();
    return { path, type: docTypeOf(path), tokens: this.tokensOf(path, r.text), content: r.text };
  }
}
