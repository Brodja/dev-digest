import type { CSSProperties } from "react";

export const s = {
  pane: {
    border: "1px solid var(--border-strong)",
    borderRadius: 9,
    padding: 16,
    minHeight: 200,
    minWidth: 0,
    overflow: "auto",
  } satisfies CSSProperties,
  muted: { fontSize: 13, color: "var(--text-muted)" } satisfies CSSProperties,
  head: { display: "flex", alignItems: "center", gap: 10, marginBottom: 12, flexWrap: "wrap" } satisfies CSSProperties,
  path: { fontSize: 13, fontWeight: 600, flex: 1, minWidth: 0, wordBreak: "break-all" } satisfies CSSProperties,
  tokens: { fontSize: 11, color: "var(--text-muted)" } satisfies CSSProperties,
  notFound: { display: "flex", flexDirection: "column", gap: 10, alignItems: "flex-start", fontSize: 13 } satisfies CSSProperties,
} as const;

/* Document typography for the preview only. The shared `Markdown` (also used by finding
   cards) leaves headings and lists to the Tailwind preflight reset (inherited size and
   weight, no list markers), and inline styles can't reach its children — so the preview
   wraps it in MD_CLASS and ships these rules once through a React 19 hoisted <style>. */
export const MD_CLASS = "dd-context-md";
export const MD_STYLE_ID = "dd-context-md";
export const MD_CSS = [
  `.${MD_CLASS} h1 { font-size: 22px; font-weight: 700; line-height: 1.3; margin: 0 0 12px; color: var(--text-primary); }`,
  `.${MD_CLASS} h2 { font-size: 17px; font-weight: 650; line-height: 1.35; margin: 20px 0 8px; color: var(--text-primary); }`,
  `.${MD_CLASS} h3 { font-size: 15px; font-weight: 650; line-height: 1.4; margin: 16px 0 6px; color: var(--text-primary); }`,
  `.${MD_CLASS} h4, .${MD_CLASS} h5, .${MD_CLASS} h6 { font-size: 13px; font-weight: 650; margin: 14px 0 6px; color: var(--text-primary); }`,
  `.${MD_CLASS} h1:first-child, .${MD_CLASS} h2:first-child, .${MD_CLASS} h3:first-child { margin-top: 0; }`,
  `.${MD_CLASS} ul { list-style: disc; padding-left: 22px; margin: 0 0 10px; }`,
  `.${MD_CLASS} ol { list-style: decimal; padding-left: 22px; margin: 0 0 10px; }`,
  `.${MD_CLASS} ul ul { list-style: circle; margin-bottom: 0; }`,
  `.${MD_CLASS} li { margin: 3px 0; }`,
].join("\n");
