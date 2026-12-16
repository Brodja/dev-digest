/* IntentBlock — the PR-intent segment of Prompt assembly: the rendered block
   (copy / fullscreen via PromptBlock) plus the tokens it added. Traces stored
   before the intent layer have no block and no count, so it is not rendered. */
"use client";

import React from "react";
import { useTranslations } from "next-intl";
import { Badge } from "@devdigest/ui";
import { PROMPT_COLORS } from "../../constants";
import { PromptBlock } from "../PromptBlock";

export function IntentBlock({
  text,
  tokens,
}: {
  /** prompt_assembly.intent — the block as sent. */
  text: string;
  /** prompt_assembly.intent_tokens. */
  tokens?: number | null;
}) {
  const t = useTranslations("runs");
  const meta =
    tokens != null ? (
      <Badge color="var(--accent)" bg="var(--accent-bg)" mono>
        {t("trace.prompt.intentTokens", { count: tokens })}
      </Badge>
    ) : undefined;

  return <PromptBlock label={t("trace.prompt.intent")} text={text} color={PROMPT_COLORS.intent} meta={meta} />;
}
