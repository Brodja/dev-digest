/* DocumentPreview — the selected document as Markdown (U-3): raw HTML shows as text,
   images are inert text with their URL, only http(s), mailto and relative links stay.
   A 404 (removed since the listing) says so and offers Refresh. */
"use client";

import type { ReactNode } from "react";
import { useTranslations } from "next-intl";
import { Badge, Button, Markdown, SEV } from "@devdigest/ui";
import { ApiError } from "@/lib/api";
import { useContextDocument } from "@/lib/hooks/context";
import { badgeTone, formatTokens } from "@/lib/context-docs";
import { MD_CLASS, MD_CSS, MD_STYLE_ID, s } from "./styles";

export function DocumentPreview({
  repoId,
  path,
  onRefresh,
  headerExtra,
}: {
  repoId: string;
  path: string | null;
  onRefresh: () => void;
  /** Rendered in the header row after the tokens (e.g. the "Used by" menu). */
  headerExtra?: ReactNode;
}) {
  const t = useTranslations("context");
  const doc = useContextDocument(repoId, path);

  if (!path) return <div style={s.pane}><p style={s.muted}>{t("preview.hint")}</p></div>;
  if (doc.isLoading) return <div style={s.pane} role="status"><p style={s.muted}>{t("preview.loading")}</p></div>;
  if (doc.isError) {
    const gone = doc.error instanceof ApiError && doc.error.status === 404;
    return (
      <div style={s.pane}>
        <div style={s.notFound} role="alert">
          <span>{gone ? t("preview.notFound") : t("preview.loadError")}</span>
          <Button kind="secondary" size="sm" icon="RefreshCw" onClick={onRefresh}>
            {t("refresh")}
          </Button>
        </div>
      </div>
    );
  }
  if (!doc.data) return null;
  return (
    <div style={s.pane}>
      <div style={s.head}>
        <span className="mono" style={s.path}>{doc.data.path}</span>
        <Badge {...badgeTone(doc.data.type, SEV)}>{t(`types.${doc.data.type}`)}</Badge>
        <span className="tnum" style={s.tokens}>{t("tokens", { count: formatTokens(doc.data.tokens) })}</span>
        {headerExtra}
      </div>
      <div className={MD_CLASS}>
        <style href={MD_STYLE_ID} precedence="default">{MD_CSS}</style>
        <Markdown>{doc.data.content}</Markdown>
      </div>
    </div>
  );
}
