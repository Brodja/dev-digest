/**
 * clone-files adapter — implements the shared `CloneFiles` port: a read-only,
 * jailed view of a repo clone (Project Context, spec U-4).
 */
import path from 'node:path';
import { open, readdir, realpath, stat as fsStat } from 'node:fs/promises';
import type { CloneFail, CloneFiles } from '@devdigest/shared';

type PathApi = Pick<typeof path, 'relative' | 'sep'>;

/** Repo-relative POSIX path of `full` under `root`; `pathApi` is injectable (win32 tests). */
export function toPosixRelative(root: string, full: string, pathApi: PathApi = path): string {
  return pathApi.relative(root, full).split(pathApi.sep).join('/');
}

const fail = (reason: CloneFail['reason']): CloneFail => ({ ok: false, reason });

function isInside(rootReal: string, fileReal: string): boolean {
  const rel = path.relative(rootReal, fileReal);
  return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel);
}

export class FsCloneFiles implements CloneFiles {
  async list(root: string, opts: { skipDirs: readonly string[] }): Promise<string[] | null> {
    try {
      if (!(await fsStat(root)).isDirectory()) return null;
    } catch {
      return null;
    }
    const skip = new Set(opts.skipDirs);
    const out: string[] = [];
    const walk = async (dir: string): Promise<void> => {
      let entries;
      try {
        entries = await readdir(dir, { withFileTypes: true });
      } catch {
        return;
      }
      for (const e of entries) {
        const full = path.join(dir, e.name);
        if (e.isDirectory()) {
          if (skip.has(e.name)) continue;
          await walk(full);
        } else if (e.isFile() || e.isSymbolicLink()) {
          // symlinked dirs are neither isDirectory() nor followed; links to files are kept
          // here and vetted by stat()/readText().
          out.push(toPosixRelative(root, full));
        }
      }
    };
    await walk(root);
    return out;
  }

  /** Resolve `rel` inside `root` or return the failure. */
  private async resolveSafe(
    root: string,
    rel: string,
    maxBytes: number,
  ): Promise<{ ok: true; real: string; sizeBytes: number } | CloneFail> {
    if (!rel || rel.includes('\0') || rel.includes('\\') || path.isAbsolute(rel) || /^[a-zA-Z]:/.test(rel)) {
      return fail('unreadable');
    }
    if (rel.split('/').includes('..')) return fail('unreadable');
    const full = path.join(root, ...rel.split('/'));
    let real: string;
    let rootReal: string;
    try {
      [real, rootReal] = await Promise.all([realpath(full), realpath(root)]);
    } catch (e) {
      return (e as NodeJS.ErrnoException).code === 'ENOENT' ? fail('missing') : fail('unreadable');
    }
    if (!isInside(rootReal, real)) return fail('unreadable');
    try {
      const st = await fsStat(real);
      if (!st.isFile()) return fail('unreadable');
      if (st.size > maxBytes) return fail('too_large');
      return { ok: true, real, sizeBytes: st.size };
    } catch (e) {
      return (e as NodeJS.ErrnoException).code === 'ENOENT' ? fail('missing') : fail('unreadable');
    }
  }

  async stat(root: string, rel: string, maxBytes: number) {
    const r = await this.resolveSafe(root, rel, maxBytes);
    return r.ok ? { ok: true as const, sizeBytes: r.sizeBytes } : r;
  }

  async readText(root: string, rel: string, maxBytes: number) {
    const r = await this.resolveSafe(root, rel, maxBytes);
    if (!r.ok) return r;
    try {
      const fh = await open(r.real, 'r');
      try {
        const buf = await fh.readFile();
        if (buf.length > maxBytes) return fail('too_large');
        const text = new TextDecoder('utf-8', { fatal: true }).decode(buf);
        return { ok: true as const, text, sizeBytes: buf.length };
      } finally {
        await fh.close();
      }
    } catch (e) {
      return (e as NodeJS.ErrnoException).code === 'ENOENT' ? fail('missing') : fail('unreadable');
    }
  }
}
