/**
 * archive adapter — implements the shared `ArchiveReader` port with fflate
 * (pure JS, no natives). In memory only: the archive is never written to disk.
 *
 * `entries` reads the central directory with a filter that returns false for
 * every file, so nothing is inflated. `read` inflates exactly one entry and
 * only when its declared size fits the budget (zip-bomb guard); the real size
 * is checked again afterwards.
 */
import { unzipSync, zipSync, strToU8, type UnzipFileInfo } from 'fflate';
import type {
  ArchiveEntry,
  ArchiveReadResult,
  ArchiveReader,
  ArchiveWriter,
  CommitFile,
} from '@devdigest/shared';

/** Zip paths are "/"-separated; tolerate "\" from Windows tools and a leading "./". */
export function normalizeEntryPath(name: string): string {
  return name.replaceAll('\\', '/').replace(/^(\.\/)+/, '');
}

const isDirectory = (name: string) => name.endsWith('/') || name.endsWith('\\');

/** The smallest central directory entry is 46 bytes: more entries than that cannot be in the file. */
const MIN_ENTRY_BYTES = 46;

/** Wraps the filter so a forged entry count (up to 2^32) cannot keep the process busy. */
function guard(bytes: Uint8Array, filter: (file: UnzipFileInfo) => boolean) {
  const limit = bytes.length / MIN_ENTRY_BYTES;
  let calls = 0;
  return (file: UnzipFileInfo): boolean => {
    calls += 1;
    if (calls > limit) throw new Error('zip: more entries than the file can hold');
    return filter(file);
  };
}

export class FflateArchiveReader implements ArchiveReader {
  entries(bytes: Uint8Array): ArchiveEntry[] {
    const out: ArchiveEntry[] = [];
    unzipSync(bytes, {
      filter: guard(bytes, (file) => {
        if (!isDirectory(file.name)) {
          out.push({ path: normalizeEntryPath(file.name), uncompressedSize: file.originalSize });
        }
        return false; // list only — never inflate here
      }),
    });
    return out;
  }

  read(bytes: Uint8Array, path: string, maxBytes: number): ArchiveReadResult {
    let found = false;
    let tooLarge = false;
    let key: string | undefined;
    const files = unzipSync(bytes, {
      filter: guard(bytes, (file) => {
        if (isDirectory(file.name) || normalizeEntryPath(file.name) !== path) return false;
        found = true;
        key = file.name;
        if (file.originalSize > maxBytes) {
          tooLarge = true;
          return false; // refuse BEFORE inflating
        }
        return true;
      }),
    });
    if (!found) return { ok: false, reason: 'missing' };
    if (tooLarge) return { ok: false, reason: 'too_large' };
    const data = key !== undefined ? files[key] : undefined;
    if (!data) return { ok: false, reason: 'missing' };
    if (data.length > maxBytes) return { ok: false, reason: 'too_large' };
    return { ok: true, bytes: data };
  }
}

/** Implements `ArchiveWriter`: one entry per file, UTF-8 bytes of its contents. */
export class FflateArchiveWriter implements ArchiveWriter {
  zip(files: CommitFile[]): Uint8Array {
    const entries: Record<string, Uint8Array> = {};
    for (const file of files) entries[file.path] = strToU8(file.contents);
    return zipSync(entries);
  }
}
