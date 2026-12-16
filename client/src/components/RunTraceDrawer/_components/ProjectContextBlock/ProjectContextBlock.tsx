/* ProjectContextBlock — the attached-documents segment of Prompt assembly
   (specs/2026-12-03-project-context.md): the `## Project context` block as sent
   (copy / fullscreen / expand via PromptBlock), the tokens it added, and — for a
   map-reduce run — a note that it went with every model call. */
"use client";

import React from "react";
import { useTranslations } from "next-intl";
import { Badge } from "@devdigest/ui";
import { PROMPT_COLORS } from "../../constants";
import { s } from "../../styles";
import { PromptBlock } from "../PromptBlock";

export function ProjectContextBlock({
  text,
  tokens,
  calls,
}: {
  /** prompt_assembly.specs — the block as sent. */
  text: string;
  /** prompt_assembly.specs_tokens. */
  tokens?: number | null;
  /** Number of LLM calls (tool_calls); > 1 = map-reduce, the block went with each. */
  calls: number;
}) {
  const t = useTranslations("runs");
  const meta =
    tokens != null || calls > 1 ? (
      <>
        {tokens != null && (
          <Badge color="var(--accent)" bg="var(--accent-bg)" mono>
            {t("trace.prompt.specsTokens", { count: tokens })}
          </Badge>
        )}
        {calls > 1 && <span style={s.skillPerCall}>{t("trace.prompt.specsPerCall", { count: calls })}</span>}
      </>
    ) : undefined;

  return <PromptBlock label={t("trace.prompt.specs")} text={text} color={PROMPT_COLORS.specs} meta={meta} />;
}
