/* Spec NFR-7 helper: render a component under messages whose every string is its own key path
   (`«brief.summary.stale»`), then list the text a user would see that did NOT come from a message
   file. A string literal written into JSX shows up in that list; model-written data and numbers are
   passed in as `allowed`. A real catalog never contains «, so a sentinel cannot be a literal. */
import type { AbstractIntlMessages } from "next-intl";

const OPEN = "«";

function walk(node: unknown, path: string): string | AbstractIntlMessages {
  if (typeof node === "string") return `${OPEN}${path}»`;
  const out: Record<string, string | AbstractIntlMessages> = {};
  for (const [key, value] of Object.entries(node as Record<string, unknown>)) {
    out[key] = walk(value, path ? `${path}.${key}` : key);
  }
  return out;
}

/** `{ brief, prReview }` -> the same tree with each leaf replaced by `«brief.x.y»`. No placeholders are kept. */
export function sentinelMessages(namespaces: Record<string, unknown>): AbstractIntlMessages {
  return walk(namespaces, "") as AbstractIntlMessages;
}

/** The sentinel a key renders as: `sentinel("prReview", "verdict.prScore")`. */
export function sentinel(namespace: string, key: string): string {
  return `${OPEN}${namespace}.${key}»`;
}

/**
 * Visible text nodes and accessible-name attributes under `root` that are not a sentinel and not
 * in `allowed` (an exact string or a pattern). Empty list = every UI string came from a message file.
 */
export function unlocalizedText(root: HTMLElement, allowed: (string | RegExp)[] = []): string[] {
  const ok = (text: string) => text.startsWith(OPEN) || allowed.some((a) => (typeof a === "string" ? a === text : a.test(text)));
  const found: string[] = [];

  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const text = (node.textContent ?? "").trim();
    if (text && !ok(text)) found.push(text);
  }
  for (const el of Array.from(root.querySelectorAll("[aria-label],[title],[alt],[placeholder]"))) {
    for (const attr of ["aria-label", "title", "alt", "placeholder"]) {
      const value = el.getAttribute(attr)?.trim();
      if (value && !ok(value)) found.push(`${attr}="${value}"`);
    }
  }
  return found;
}
