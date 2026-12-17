/* The agent's 10 newest CI runs in the CI Runs table, without the agent column. */
"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";
import { ErrorState, Skeleton } from "@devdigest/ui";
import { CiRunsTable } from "@/components/CiRunsTable";
import { useCiRuns } from "@/lib/hooks/ci";
import { HISTORY_LIMIT } from "../../constants";
import { s as tab } from "../../styles";
import { s } from "./styles";

export function RunHistory({ agentId }: { agentId: string }) {
  const t = useTranslations("ci");
  const runs = useCiRuns(agentId);
  const rows = runs.data?.runs.slice(0, HISTORY_LIMIT);

  let body;
  if (rows && rows.length > 0) {
    body = <CiRunsTable runs={rows} showAgent={false} />;
  } else if (rows) {
    body = <div style={tab.empty}>{t("runs.emptyTitle")}</div>;
  } else if (runs.isError) {
    body = <ErrorState title={t("runs.loadError")} body={runs.error.message} onRetry={() => void runs.refetch()} />;
  } else {
    body = (
      <div style={tab.skeletons}>
        <Skeleton height={40} />
        <Skeleton height={40} />
      </div>
    );
  }

  return (
    <section style={tab.section}>
      <div style={tab.head}>
        <h2 style={tab.h2}>{t("ciTab.history")}</h2>
        <span style={tab.spacer} />
        <Link href="/ci-runs" style={s.link}>
          {t("ciTab.allRuns")}
        </Link>
      </div>
      {body}
    </section>
  );
}
