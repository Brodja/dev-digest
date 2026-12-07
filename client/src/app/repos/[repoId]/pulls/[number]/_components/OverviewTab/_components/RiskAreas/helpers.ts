/**
 * The Files changed deep link of a risk's file reference: the current query with `tab=diff` and `file` merged
 * in and `line` removed (a risk points at the whole file, and a `line` left by a Review focus click would
 * scroll to a stale line). Other parameters stay.
 */
export function riskFileHref(pathname: string, current: { toString(): string }, file: string): string {
  const sp = new URLSearchParams(current.toString());
  sp.set("tab", "diff");
  sp.set("file", file);
  sp.delete("line");
  return `${pathname}?${sp.toString()}`;
}
