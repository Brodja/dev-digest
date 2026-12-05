import type { ReviewFocusItem } from "@devdigest/shared";

/**
 * The Files changed deep link of a focus item: the current query with `tab=diff`, `file` and `line`
 * merged in (other parameters stay, as `setParam` on the PR page does). Line 0 = the whole file.
 */
export function focusHref(pathname: string, current: { toString(): string }, item: ReviewFocusItem): string {
  const sp = new URLSearchParams(current.toString());
  sp.set("tab", "diff");
  sp.set("file", item.file);
  sp.set("line", String(item.line));
  return `${pathname}?${sp.toString()}`;
}
