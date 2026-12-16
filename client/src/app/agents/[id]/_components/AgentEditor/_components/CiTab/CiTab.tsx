/* CiTab — where the agent is exported, "Fail CI on", and the agent's CI run history.
   One refresh from GitHub per opening; no polling here. Keyed by agent in AgentEditor. */
"use client";

import React from "react";
import { useTranslations } from "next-intl";
import { Badge, Button, ErrorState, Skeleton } from "@devdigest/ui";
import type { Agent } from "@devdigest/shared";
import { CiRefreshErrors } from "@/components/CiRefreshErrors";
import { useCiInstallations, useCiRefresh } from "@/lib/hooks/ci";
import { ExportWizard, type WizardStart } from "@/app/agents/[id]/_components/ExportWizard";
import { FailOnSelect } from "./_components/FailOnSelect";
import { InstallationRow } from "./_components/InstallationRow";
import { RunHistory } from "./_components/RunHistory";
import { addStart, errorsOfInstallations, updateStart } from "./helpers";
import { s } from "./styles";

export function CiTab({ agent }: { agent: Agent }) {
  const t = useTranslations("ci");
  const installs = useCiInstallations(agent.id);
  const { errors, failure } = useCiRefresh(false);
  const [start, setStart] = React.useState<WizardStart | null>(null);
  // One "now" per opening: the relative times of the rows do not tick.
  const now = React.useMemo(() => new Date(), []);

  const list = installs.data?.installations;
  const count = list?.length ?? 0;

  let rows: React.ReactNode;
  if (list) {
    rows =
      count === 0 ? (
        <div style={s.empty}>{t("ciTab.empty")}</div>
      ) : (
        <div style={s.rows}>
          {list.map((i) => (
            <InstallationRow key={i.id} installation={i} now={now} />
          ))}
          <Button kind="ghost" icon="Plus" style={s.addRepo} onClick={() => setStart(addStart())}>
            {t("ciTab.addRepository")}
          </Button>
        </div>
      );
  } else if (installs.isError) {
    // A failed repeated read keeps the rows; only a first read that failed lands here.
    rows = <ErrorState title={t("ciTab.loadError")} body={installs.error.message} onRetry={() => void installs.refetch()} />;
  } else {
    rows = (
      <div style={s.skeletons}>
        <Skeleton height={52} />
        <Skeleton height={52} />
      </div>
    );
  }

  return (
    <div style={s.wrap}>
      <section style={s.section}>
        <div style={s.head}>
          <h2 style={s.h2}>{t("ciTab.heading")}</h2>
          {count > 0 && (
            <Badge dot color="var(--ok)" bg="var(--ok-bg)">
              {t("ciTab.exported", { count })}
            </Badge>
          )}
          <span style={s.spacer} />
          <Button kind="secondary" icon="RefreshCw" disabled={count === 0} onClick={() => list && setStart(updateStart(list))}>
            {t("ciTab.update")}
          </Button>
          <Button kind="primary" icon="Plus" onClick={() => setStart(addStart())}>
            {t("ciTab.add")}
          </Button>
        </div>
        <CiRefreshErrors errors={errorsOfInstallations(errors, list)} failure={failure} />
        {rows}
      </section>
      <FailOnSelect agent={agent} />
      <RunHistory agentId={agent.id} />
      {start && <ExportWizard agent={agent} start={start} onClose={() => setStart(null)} />}
    </div>
  );
}
