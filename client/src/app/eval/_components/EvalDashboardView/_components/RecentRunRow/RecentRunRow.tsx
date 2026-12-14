/* RecentRunRow — one of the newest runs of the workspace; a link to its agent's eval page. */
"use client";

import React from "react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import type { EvalRunRecord } from "@devdigest/shared";
import { EvalMetricBar } from "@/components/EvalMetricBar";
import { EvalRunStatus } from "@/components/EvalRunStatus";
import { ranAtText } from "@/lib/eval-format";
import { s } from "./styles";

export function RecentRunRow({ run }: { run: EvalRunRecord }) {
  const t = useTranslations("eval");
  return (
    <Link href={`/eval/${run.agent_id}`} style={s.row}>
      <span style={s.name}>{run.agent_name}</span>
      <span className="mono" style={s.ranAt}>
        {ranAtText(run.ran_at)}
      </span>
      <span>{t("format.version", { n: run.agent_version })}</span>
      <EvalMetricBar value={run.recall} color="var(--accent)" />
      <EvalMetricBar value={run.precision} color="var(--ok)" />
      <EvalMetricBar value={run.grounding_pass_rate} color="var(--warn)" />
      <span className="tnum">{t("format.ratio", { passed: run.cases_passed, total: run.cases_total })}</span>
      <EvalRunStatus run={run} />
    </Link>
  );
}
