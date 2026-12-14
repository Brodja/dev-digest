/* useRunWatcher — remembers the agent's queued or running run and, when it ends,
   toasts the outcome and refreshes the case list. A first load that already has
   an active run only stores its id, so the toast still comes after a reload.
   `startedId` is the run the POST (202) returned: it is watched even if it ended
   before any list showed it as active. */
"use client";

import React from "react";
import { useTranslations } from "next-intl";
import { useQueryClient } from "@tanstack/react-query";
import type { EvalRunRecord } from "@devdigest/shared";
import { isActiveRun } from "@/lib/eval-format";
import { useToast } from "@/lib/toast";

export function useRunWatcher(
  agentId: string,
  runs: readonly EvalRunRecord[] | undefined,
  startedId?: string,
) {
  const t = useTranslations("eval");
  const toast = useToast();
  const qc = useQueryClient();
  const activeId = React.useRef<string | null>(null);
  const adopted = React.useRef<string | null>(null);

  React.useEffect(() => {
    if (!runs) return;
    let prev = activeId.current;
    if (startedId && startedId !== adopted.current) {
      // Adopt the started run once; the list may already show it finished.
      adopted.current = startedId;
      prev = startedId;
    }
    if (prev && !runs.some((r) => r.id === prev)) {
      // The list was read before the run existed: keep waiting for it.
      activeId.current = prev;
      return;
    }
    const next = runs.find((r) => isActiveRun(r.status))?.id ?? null;
    if (prev && prev !== next) {
      const ended = runs.find((r) => r.id === prev);
      if (ended?.status === "done" || ended?.status === "partial") {
        toast.success(t("evalsTab.runFinished", { passed: ended.cases_passed, total: ended.cases_total }));
      } else if (ended?.status === "failed") {
        toast.error(t("evalsTab.runFailed", { error: ended.error ?? "" }));
      }
      void qc.invalidateQueries({ queryKey: ["eval-cases", agentId] });
    }
    activeId.current = next;
  }, [runs, startedId, agentId, qc, t, toast]);
}
