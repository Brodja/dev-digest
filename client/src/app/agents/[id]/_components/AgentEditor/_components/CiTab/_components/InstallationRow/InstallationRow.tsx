/* One installation: repository, outdated mark, GitHub Actions, version, PR link, last run. */
"use client";

import { useFormatter, useTranslations } from "next-intl";
import { Badge, Icon } from "@devdigest/ui";
import type { CiInstallation } from "@devdigest/shared";
import { CiRunStatusBadge } from "@/components/CiRunStatusBadge";
import { GithubLink } from "@/components/GithubLink";
import { ranAtText } from "@/lib/eval-format";
import { s } from "./styles";

export function InstallationRow({ installation: i, now }: { installation: CiInstallation; now: Date }) {
  const t = useTranslations("ci");
  const format = useFormatter();
  const last = i.last_run;

  return (
    <div style={s.row}>
      <span style={s.icon}>
        <Icon.GitBranch size={16} />
      </span>
      <div style={s.repoBox}>
        <div className="mono" style={s.repo}>
          {i.repo}
        </div>
        {i.outdated && <div style={s.outdated}>{t("ciTab.outdated")}</div>}
      </div>
      <div style={s.right}>
        <Badge icon="Workflow">{t("exportWizard.targets.gha")}</Badge>
        <span>{t("ciTab.version", { version: i.agent_version })}</span>
        <GithubLink href={i.pr_url}>{t("ciTab.viewPr")}</GithubLink>
        {last ? (
          <>
            <CiRunStatusBadge status={last.status} />
            <span style={s.time} title={ranAtText(last.ran_at)}>
              {format.relativeTime(new Date(last.ran_at), { now, style: "narrow" })}
            </span>
            <GithubLink href={last.github_url}>{t("runs.viewJob")}</GithubLink>
          </>
        ) : (
          <span>{t("ciTab.noRuns")}</span>
        )}
      </div>
    </div>
  );
}
