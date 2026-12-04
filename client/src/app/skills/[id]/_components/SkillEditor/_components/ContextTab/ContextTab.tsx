/* ContextTab — the skill's Project Context documents (specs/2026-12-03-project-context.md): the
   shared checklist over the skill's own list, and the "Serializes as" box showing the block the
   prompt gets. Every tick, untick or move PUTs the whole list at once; a failed save is undone
   with a toast. Paths are shown as text only — the box is a <pre>, never HTML. */
"use client";

import React from "react";
import { useTranslations } from "next-intl";
import { ErrorState, Skeleton } from "@devdigest/ui";
import { ContextChecklist, useContextRows } from "@/components/ContextChecklist";
import { useSetSkillContext, useSkillContext } from "@/lib/hooks/context";
import { useToast } from "@/lib/toast";
import { serializeContext } from "./helpers";
import { s } from "./styles";

export function ContextTab({ skillId }: { skillId: string }) {
  const t = useTranslations("skills");
  const toast = useToast();
  const list = useSkillContext(skillId);
  const setList = useSetSkillContext();
  const paths = React.useMemo(() => list.data?.paths ?? [], [list.data]);
  const state = useContextRows(paths);

  const commit = (next: string[]) =>
    setList.mutate(
      { skillId, paths: next },
      { onError: (err) => toast.error(t("skill.context.saveFailed", { message: (err as Error).message })) },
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
    return <ErrorState body={t("skill.context.loadError")} onRetry={() => void list.refetch()} />;
  }

  return (
    <div style={s.wrap}>
      <ContextChecklist
        state={state}
        paths={paths}
        onSave={commit}
        title={t("skill.context.title")}
        badge={t("skill.context.attached", { count: paths.length })}
        hint={t("skill.context.hint")}
      />
      <div style={s.serial}>
        <p style={s.serialLabel}>{t("skill.context.serializesAs")}</p>
        <pre className="mono" style={s.pre} aria-label={t("skill.context.serializesAs")}>
          {serializeContext(paths)}
        </pre>
      </div>
    </div>
  );
}
