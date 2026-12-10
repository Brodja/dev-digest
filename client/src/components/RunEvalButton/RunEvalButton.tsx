/* RunEvalButton — starts an eval run of all the agent's cases (AC-76…AC-78): one click,
   one POST; disabled while a run is active; shows progress and the start error inline. */
"use client";

import React from "react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { Button } from "@devdigest/ui";
import type { EvalRunRecord } from "@devdigest/shared";
import { ApiError } from "@/lib/api";
import { isActiveRun } from "@/lib/eval-format";
import { useStartEvalRun } from "@/lib/hooks/eval";
import { useRunWatcher } from "./hooks";
import { s } from "./styles";

export interface RunEvalButtonProps {
  agentId: string;
  provider: string;
  runs: readonly EvalRunRecord[];
  caseCount: number;
  label: string;
}

export function RunEvalButton({ agentId, provider, runs, caseCount, label }: RunEvalButtonProps) {
  const t = useTranslations("eval");
  const start = useStartEvalRun();
  useRunWatcher(agentId, runs, start.data?.id);
  const active = runs.find((r) => isActiveRun(r.status));

  const runError = (() => {
    const err = start.error;
    if (!err) return null;
    const code = err instanceof ApiError ? err.code : undefined;
    if (code === "eval_model_unconfigured") {
      return (
        <Link href="/settings/api-keys" style={s.link}>
          {t("evalsTab.noKey", { provider })}
        </Link>
      );
    }
    if (code === "eval_run_in_progress") return t("evalsTab.inProgress");
    if (code === "eval_no_cases") return t("evalsTab.noCases");
    return err.message;
  })();

  return (
    <div style={s.wrap}>
      <div style={s.row}>
        {active && (
          <span style={s.runStatus}>
            {t("evalsTab.running", { done: active.cases_done, total: active.cases_total })}
          </span>
        )}
        <Button
          kind="primary"
          size="sm"
          icon="Play"
          disabled={caseCount === 0 || !!active || start.isPending}
          onClick={() => start.mutate({ agentId })}
        >
          {label}
        </Button>
      </div>
      {runError && <div style={s.inlineError}>{runError}</div>}
    </div>
  );
}
