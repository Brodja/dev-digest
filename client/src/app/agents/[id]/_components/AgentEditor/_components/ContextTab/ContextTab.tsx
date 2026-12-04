/* ContextTab — the agent's Project Context documents (specs/2026-12-03-project-context.md):
   the shared checklist over the agent's own list, a row for the documents its skills add, and
   the token footer. Every tick, untick or move PUTs the whole list at once; a failed save is
   undone with a toast. */
"use client";

import React from "react";
import { useFormatter, useTranslations } from "next-intl";
import { ErrorState, Skeleton } from "@devdigest/ui";
import { ContextChecklist, useContextRows } from "@/components/ContextChecklist";
import { formatTokens } from "@/lib/context-docs";
import { useAgentContext, useSetAgentContext } from "@/lib/hooks/context";
import { useToast } from "@/lib/toast";
import { footerTokens, inheritedSummary } from "./helpers";
import { s } from "./styles";

export function ContextTab({ agentId }: { agentId: string }) {
  const t = useTranslations("agents");
  const format = useFormatter();
  const toast = useToast();
  const list = useAgentContext(agentId);
  const setList = useSetAgentContext();

  const paths = React.useMemo(() => list.data?.paths ?? [], [list.data]);
  const inherited = React.useMemo(() => list.data?.inherited ?? [], [list.data]);
  const state = useContextRows(
    paths,
    inherited.map((i) => i.path),
  );

  const commit = (next: string[]) =>
    setList.mutate(
      { agentId, paths: next },
      { onError: (err) => toast.error(t("context.saveFailed", { message: (err as Error).message })) },
    );

  if (list.isLoading || state.isLoading) {
    return (
      <div style={s.wrap}>
        <Skeleton height={22} width={200} />
        <Skeleton height={44} style={{ marginTop: 16 }} />
        <Skeleton height={44} style={{ marginTop: 6 }} />
      </div>
    );
  }
  if (list.isError || !list.data) {
    return <ErrorState body={t("context.loadError")} onRetry={() => void list.refetch()} />;
  }

  const summary = inheritedSummary(paths, inherited, state.documents, state.checks);
  const total = footerTokens(paths, inherited, state.documents, state.checks);
  const overBudget = total > list.data.budget_tokens;

  return (
    <div style={s.wrap}>
      <ContextChecklist
        state={state}
        paths={paths}
        onSave={commit}
        title={t("context.title")}
        badge={t("context.attachedCount", { attached: paths.length, total: state.rows.length })}
        hint={t("context.orderHint")}
      >
        <p className="tnum" style={s.inherited}>
          {t("context.inheritedSummary", { count: summary.count, tokens: formatTokens(summary.tokens) })}
        </p>
      </ContextChecklist>

      <div style={s.footer}>
        <span className="tnum" style={s.total}>
          {t("context.footerTotal", { tokens: formatTokens(total) })}
        </span>
        <span style={s.note}>{t("context.footerNote")}</span>
        {overBudget && (
          <p role="alert" style={s.warn}>
            {t("context.budgetWarning", { budget: format.number(list.data.budget_tokens) })}
          </p>
        )}
      </div>
    </div>
  );
}
