import { Octokit } from 'octokit';
import type {
  GitHubClient,
  RepoRef,
  PrMeta,
  PrDetail,
  PrStatus,
  GitHubReviewPayload,
  CreateReviewCommentInput,
  PrReviewComment,
  OpenPrPayload,
  CommitFilesPayload,
  IssueMeta,
  WorkflowRun,
  ArtifactDownload,
} from '@devdigest/shared';
import { withRetry, withTimeout, TimeoutError } from '../../platform/resilience.js';

const TIMEOUT = 30_000;
const WORKFLOWS_DIR = '.github/workflows/';

function mapStatus(state: string, merged: boolean | undefined): PrStatus {
  if (merged) return 'merged';
  if (state === 'closed') return 'closed';
  return 'open';
}

/**
 * GitHubClient over Octokit REST — thin. PAT auth (fine-grained).
 * Reads PR list/detail/files/commits/issue; posts reviews; opens PRs.
 */
export class OctokitGitHubClient implements GitHubClient {
  private octokit: Octokit;
  /**
   * For the Actions reads only: it neither waits for a rate limit nor repeats a
   * request, so a limit comes back with GitHub's status. `withRetry` is the only repeat.
   */
  private actions: Octokit;

  constructor(token: string) {
    this.octokit = new Octokit({ auth: token });
    this.actions = new Octokit({
      auth: token,
      retry: { enabled: false },
      throttle: { onRateLimit: () => false, onSecondaryRateLimit: () => false },
    });
  }

  async listPullRequests(repo: RepoRef): Promise<PrMeta[]> {
    return withRetry(() =>
      withTimeout(
        (async () => {
          // Fetch open + recently merged/closed (most-recently-updated first) so
          // the list shows which PRs are merged vs still open — not just open.
          const res = await this.octokit.rest.pulls.list({
            owner: repo.owner,
            repo: repo.name,
            state: 'all',
            sort: 'updated',
            direction: 'desc',
            per_page: 50,
          });
          return res.data.map((pr) => ({
            number: pr.number,
            title: pr.title,
            author: pr.user?.login ?? 'unknown',
            branch: pr.head.ref,
            base: pr.base.ref,
            head_sha: pr.head.sha,
            additions: 0,
            deletions: 0,
            files_count: 0, // not present on the list payload; populated by getPullRequest
            status: mapStatus(pr.state, Boolean(pr.merged_at)) as PrStatus,
            opened_at: pr.created_at,
            updated_at: pr.updated_at,
          }));
        })(),
        TIMEOUT,
      ),
    );
  }

  async getPullRequest(repo: RepoRef, n: number): Promise<PrDetail> {
    return withRetry(() =>
      withTimeout(
        (async () => {
          const { data: pr } = await this.octokit.rest.pulls.get({
            owner: repo.owner,
            repo: repo.name,
            pull_number: n,
          });
          const { data: files } = await this.octokit.rest.pulls.listFiles({
            owner: repo.owner,
            repo: repo.name,
            pull_number: n,
            per_page: 100,
          });
          const { data: commits } = await this.octokit.rest.pulls.listCommits({
            owner: repo.owner,
            repo: repo.name,
            pull_number: n,
            per_page: 100,
          });
          const linkedIssue = await this.resolveLinkedIssue(repo, pr.body ?? '');
          return {
            number: pr.number,
            title: pr.title,
            author: pr.user?.login ?? 'unknown',
            branch: pr.head.ref,
            base: pr.base.ref,
            head_sha: pr.head.sha,
            additions: pr.additions,
            deletions: pr.deletions,
            files_count: pr.changed_files,
            status: mapStatus(pr.state, Boolean(pr.merged_at)) as PrStatus,
            opened_at: pr.created_at,
            updated_at: pr.updated_at,
            body: pr.body,
            files: files.map((f) => ({
              path: f.filename,
              additions: f.additions,
              deletions: f.deletions,
              patch: f.patch,
            })),
            commits: commits.map((c) => ({
              sha: c.sha,
              message: c.commit.message,
              author: c.commit.author?.name ?? c.author?.login ?? 'unknown',
              committed_at: c.commit.author?.date,
            })),
            linked_issue: linkedIssue,
          };
        })(),
        TIMEOUT,
      ),
    );
  }

  /** linked issue via regex on PR body (#123 / closes #123). */
  private async resolveLinkedIssue(repo: RepoRef, body: string): Promise<IssueMeta | undefined> {
    const m = body.match(/(?:closes|fixes|resolves)?\s*#(\d+)/i);
    if (!m?.[1]) return undefined;
    try {
      return await this.getIssue(repo, Number(m[1]));
    } catch {
      return undefined;
    }
  }

  async postReview(
    repo: RepoRef,
    n: number,
    review: GitHubReviewPayload,
  ): Promise<{ id: string }> {
    return withRetry(() =>
      withTimeout(
        (async () => {
          const res = await this.octokit.rest.pulls.createReview({
            owner: repo.owner,
            repo: repo.name,
            pull_number: n,
            body: review.body,
            event: review.event,
            comments: review.comments?.map((c) => ({
              path: c.path,
              line: c.line,
              body: c.body,
            })),
          });
          return { id: String(res.data.id) };
        })(),
        TIMEOUT,
      ),
    );
  }

  /** Shape an Octokit review-comment payload into our DTO. */
  private mapReviewComment(c: {
    id: number;
    path: string;
    line?: number | null;
    original_line?: number | null;
    side?: string | null;
    body: string;
    user: { login: string } | null;
    created_at: string;
    html_url: string;
    in_reply_to_id?: number;
  }): PrReviewComment {
    return {
      id: c.id,
      path: c.path,
      line: c.line ?? null,
      original_line: c.original_line ?? null,
      side: c.side === 'LEFT' ? 'LEFT' : 'RIGHT',
      body: c.body,
      user: c.user?.login ?? 'unknown',
      created_at: c.created_at,
      html_url: c.html_url,
      in_reply_to_id: c.in_reply_to_id ?? null,
      // GitHub drops `line` when the comment can no longer be placed on the diff.
      is_outdated: c.line == null,
    };
  }

  async listReviewComments(repo: RepoRef, n: number): Promise<PrReviewComment[]> {
    return withRetry(() =>
      withTimeout(
        (async () => {
          const res = await this.octokit.rest.pulls.listReviewComments({
            owner: repo.owner,
            repo: repo.name,
            pull_number: n,
            per_page: 100,
          });
          return res.data.map((c) => this.mapReviewComment(c));
        })(),
        TIMEOUT,
      ),
    );
  }

  async createReviewComment(
    repo: RepoRef,
    n: number,
    input: CreateReviewCommentInput,
  ): Promise<PrReviewComment> {
    return withRetry(() =>
      withTimeout(
        (async () => {
          if (input.inReplyTo != null) {
            const res = await this.octokit.rest.pulls.createReplyForReviewComment({
              owner: repo.owner,
              repo: repo.name,
              pull_number: n,
              comment_id: input.inReplyTo,
              body: input.body,
            });
            return this.mapReviewComment(res.data);
          }
          const res = await this.octokit.rest.pulls.createReviewComment({
            owner: repo.owner,
            repo: repo.name,
            pull_number: n,
            commit_id: input.commitId,
            path: input.path,
            line: input.line,
            side: input.side ?? 'RIGHT',
            body: input.body,
          });
          return this.mapReviewComment(res.data);
        })(),
        TIMEOUT,
      ),
    );
  }

  async openPullRequest(repo: RepoRef, payload: OpenPrPayload): Promise<{ url: string }> {
    return withRetry(() =>
      withTimeout(
        (async () => {
          const res = await this.octokit.rest.pulls.create({
            owner: repo.owner,
            repo: repo.name,
            title: payload.title,
            head: payload.head,
            base: payload.base,
            body: payload.body,
          });
          return { url: res.data.html_url };
        })(),
        TIMEOUT,
      ),
    );
  }

  async getDefaultBranch(repo: RepoRef): Promise<string> {
    return withRetry(() =>
      withTimeout(
        (async () => {
          const res = await this.octokit.rest.repos.get({ owner: repo.owner, repo: repo.name });
          return res.data.default_branch;
        })(),
        TIMEOUT,
      ),
    );
  }

  async commitFiles(
    repo: RepoRef,
    payload: CommitFilesPayload,
  ): Promise<{ branch: string; committed: boolean }> {
    // Never write to the base branch: refuse before any request.
    if (payload.branch === payload.base) {
      throw new Error('commitFiles: the target branch must differ from the base branch');
    }
    return withRetry(() =>
      withTimeout(
        (async () => {
          const owner = repo.owner;
          const name = repo.name;
          const g = this.octokit.rest.git;
          const branchRef = `heads/${payload.branch}`;

          const headOf = async (ref: string): Promise<string> => {
            const res = await g.getRef({ owner, repo: name, ref });
            return res.data.object.sha;
          };

          // Only a 404 of `branch` means "no such branch"; any other error is rethrown.
          const branchHead = await headOf(branchRef).catch((err: unknown) => {
            if ((err as { status?: number }).status === 404) return null;
            throw err;
          });
          // The parent is the head of `branch` or of `base`. `base` is only read, and its
          // 404 goes out as it is: GitHub answers so when the token cannot see the repository.
          const parentSha =
            payload.from === 'branch' ? branchHead : await headOf(`heads/${payload.base}`);
          if (!parentSha) throw new Error('commitFiles: the branch does not exist');

          // New tree layered on the parent's tree (so unrelated files are kept).
          // An empty file goes in as a blob: the tree API rejects empty inline content.
          const parentCommit = await g.getCommit({ owner, repo: name, commit_sha: parentSha });
          const entries = [];
          for (const f of payload.files) {
            if (f.contents === '') {
              const blob = await g.createBlob({ owner, repo: name, content: '', encoding: 'utf-8' });
              entries.push({ path: f.path, mode: '100644' as const, type: 'blob' as const, sha: blob.data.sha });
            } else {
              entries.push({
                path: f.path,
                mode: '100644' as const,
                type: 'blob' as const,
                content: f.contents,
              });
            }
          }
          const tree = await g.createTree({
            owner,
            repo: name,
            base_tree: parentCommit.data.tree.sha,
            tree: entries,
          });

          // Same tree as the parent: nothing to commit, no ref is touched.
          if (tree.data.sha === parentCommit.data.tree.sha) {
            return { branch: payload.branch, committed: false };
          }

          const commit = await g.createCommit({
            owner,
            repo: name,
            message: payload.message,
            tree: tree.data.sha,
            parents: [parentSha],
          });

          if (payload.from === 'branch') {
            await g.updateRef({ owner, repo: name, ref: branchRef, sha: commit.data.sha, force: false });
          } else if (branchHead) {
            await g.updateRef({ owner, repo: name, ref: branchRef, sha: commit.data.sha, force: true });
          } else {
            await g.createRef({
              owner,
              repo: name,
              ref: `refs/${branchRef}`,
              sha: commit.data.sha,
            });
          }
          return { branch: payload.branch, committed: true };
        })(),
        TIMEOUT,
      ),
    );
  }

  async findOpenPr(repo: RepoRef, branch: string): Promise<{ url: string } | null> {
    return withRetry(() =>
      withTimeout(
        (async () => {
          const res = await this.octokit.rest.pulls.list({
            owner: repo.owner,
            repo: repo.name,
            state: 'open',
            head: `${repo.owner}:${branch}`,
            per_page: 1,
          });
          const pr = res.data[0];
          return pr ? { url: pr.html_url } : null;
        })(),
        TIMEOUT,
      ),
    );
  }

  async getIssue(repo: RepoRef, n: number): Promise<IssueMeta> {
    const res = await withRetry(() =>
      withTimeout(
        this.octokit.rest.issues.get({ owner: repo.owner, repo: repo.name, issue_number: n }),
        TIMEOUT,
      ),
    );
    return {
      number: res.data.number,
      title: res.data.title,
      body: res.data.body,
      state: res.data.state,
    };
  }

  async getFileContent(
    repo: RepoRef,
    path: string,
    ref: string,
    maxBytes: number,
  ): Promise<string | null> {
    try {
      const res = await withRetry(() =>
        withTimeout(
          this.octokit.rest.repos.getContent({
            owner: repo.owner,
            repo: repo.name,
            path,
            ref,
          }),
          TIMEOUT,
        ),
      );
      const data = res.data;
      // A directory, symlink or submodule comes back as an array / non-file object.
      if (Array.isArray(data) || data.type !== 'file' || !('content' in data)) return null;
      if (data.size > maxBytes) return null;
      return Buffer.from(data.content, 'base64').toString('utf8');
    } catch (err) {
      if ((err as { status?: number }).status === 404) return null;
      throw err;
    }
  }

  async currentLogin(): Promise<string> {
    const res = await withRetry(() =>
      withTimeout(this.octokit.rest.users.getAuthenticated(), TIMEOUT),
    );
    return res.data.login;
  }

  async hasWorkflow(repo: RepoRef, path: string): Promise<boolean> {
    return withRetry(() =>
      withTimeout(
        (async () => {
          let seen = 0;
          for (let page = 1; ; page++) {
            const res = await this.actions.rest.actions.listRepoWorkflows({
              owner: repo.owner,
              repo: repo.name,
              per_page: 100,
              page,
            });
            if (res.data.workflows.some((w) => w.path === path)) return true;
            seen += res.data.workflows.length;
            // A next page only when GitHub says there are more.
            if (res.data.workflows.length === 0 || seen >= res.data.total_count) return false;
          }
        })(),
        TIMEOUT,
      ),
    );
  }

  async listWorkflowRuns(repo: RepoRef, file: string, limit: number): Promise<WorkflowRun[]> {
    return withRetry(() =>
      withTimeout(
        (async () => {
          const res = await this.actions.rest.actions.listWorkflowRuns({
            owner: repo.owner,
            repo: repo.name,
            workflow_id: file,
            per_page: limit,
          });
          return res.data.workflow_runs.map((r) => {
            // `owner/repo/.github/workflows/x.yml@main` -> `.github/workflows/x.yml`
            const noRef = (r.path ?? '').split('@')[0] ?? '';
            const at = noRef.indexOf(WORKFLOWS_DIR);
            return {
              id: r.id,
              attempt: r.run_attempt ?? 1,
              finished: r.status === 'completed',
              conclusion: r.conclusion ?? null,
              event: r.event,
              path: at >= 0 ? noRef.slice(at) : noRef,
              repo: r.repository.full_name,
              headRepo: r.head_repository?.full_name ?? null,
              headSha: r.head_sha,
              startedAt: r.run_started_at ?? r.created_at,
              url: r.html_url,
              pullRequests: (r.pull_requests ?? []).map((p) => ({
                number: p.number,
                headSha: p.head.sha,
              })),
            };
          });
        })(),
        TIMEOUT,
      ),
    );
  }

  async findRunArtifact(
    repo: RepoRef,
    runId: number,
    name: string,
  ): Promise<{ id: number; sizeBytes: number; expired: boolean } | null> {
    return withRetry(() =>
      withTimeout(
        (async () => {
          const res = await this.actions.rest.actions.listWorkflowRunArtifacts({
            owner: repo.owner,
            repo: repo.name,
            run_id: runId,
            name,
            per_page: 100,
          });
          // The name filter is not confirmed to be exact: compare it here too.
          const a = res.data.artifacts.find((x) => x.name === name);
          return a ? { id: a.id, sizeBytes: a.size_in_bytes, expired: a.expired } : null;
        })(),
        TIMEOUT,
      ),
    );
  }

  async downloadArtifact(repo: RepoRef, id: number, maxBytes: number): Promise<ArtifactDownload> {
    return withRetry(async () => {
      let location: string;
      try {
        // `manual`: Octokit hands back the 302 itself instead of following it, so
        // the signed address never reaches an Octokit error.
        const res = await withTimeout(
          this.actions.rest.actions.downloadArtifact({
            owner: repo.owner,
            repo: repo.name,
            artifact_id: id,
            archive_format: 'zip',
            request: { redirect: 'manual' },
          }),
          TIMEOUT,
        );
        const loc = (res.headers as Record<string, string | undefined>).location;
        if (res.status !== 302 || !loc || new URL(loc).protocol !== 'https:') {
          throw new Error('artifact download: GitHub gave no storage address');
        }
        location = loc;
      } catch (err) {
        if ((err as { status?: number }).status === 410) return { ok: false, reason: 'expired' } as const;
        throw err;
      }
      return this.fetchStorage(location, maxBytes);
    });
  }

  /**
   * The storage address is signed and short-lived: a plain `fetch` with none of
   * our headers, and no redirect is followed. Every failure becomes an error
   * with a fixed text, without the address, a status or a cause.
   */
  private async fetchStorage(location: string, maxBytes: number): Promise<ArtifactDownload> {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), TIMEOUT);
    try {
      const res = await fetch(location, { signal: ctrl.signal, redirect: 'error' });
      if (!res.ok || !res.body) {
        await res.body?.cancel().catch(() => undefined);
        throw new Error('artifact storage request failed');
      }
      const declared = Number(res.headers.get('content-length'));
      if (Number.isFinite(declared) && declared > maxBytes) {
        await res.body.cancel().catch(() => undefined);
        return { ok: false, reason: 'too_large' };
      }
      const reader = res.body.getReader();
      const chunks: Uint8Array[] = [];
      let total = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        total += value.length;
        if (total > maxBytes) {
          await reader.cancel().catch(() => undefined);
          return { ok: false, reason: 'too_large' };
        }
        chunks.push(value);
      }
      const bytes = new Uint8Array(total);
      let at = 0;
      for (const c of chunks) {
        bytes.set(c, at);
        at += c.length;
      }
      return { ok: true, bytes };
    } catch {
      if (ctrl.signal.aborted) throw new TimeoutError(TIMEOUT);
      throw new Error('artifact storage request failed');
    } finally {
      clearTimeout(timer);
    }
  }
}
