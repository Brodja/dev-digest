/* CiRunsTable — CI runs as a fixed-layout table (CI Runs page and the CI tab of an agent).
   Every API text is a JSX child; every link goes through GithubLink (NFR-5, U-5). */
"use client";

import React from "react";
import { useTranslations } from "next-intl";
import type { CiRun } from "@devdigest/shared";
import { CiRunStatusBadge } from "@/components/CiRunStatusBadge";
import { GithubLink } from "@/components/GithubLink";
import { formatCost } from "@/components/RunCostBadge";
import { ranAtText } from "@/lib/eval-format";
import { githubPrUrl } from "@/lib/github-urls";
import { formatSeconds } from "@/lib/run-format";
import { VERDICT_COLORS, WIDTHS } from "./constants";
import { isKnownReason, isKnownVerdict, shortSha, splitTime } from "./helpers";
import { s } from "./styles";

export function CiRunsTable({ runs, showAgent = true }: { runs: CiRun[]; showAgent?: boolean }) {
  const t = useTranslations("ci");
  const w = showAgent ? WIDTHS.page : WIDTHS.tab;
  const unknown = t("runs.unknown");

  const columns: { key: string; width?: number }[] = [
    { key: "time", width: w.time },
    { key: "repository" },
    { key: "pr", width: w.pr },
    ...(showAgent ? [{ key: "agent" }] : []),
    { key: "verdict", width: w.verdict },
    { key: "findings", width: w.findings },
    { key: "cost", width: w.cost },
    { key: "duration", width: w.duration },
    { key: "status", width: w.status },
    { key: "job", width: w.job },
  ];

  return (
    <div style={s.scroll}>
      <table style={{ ...s.table, minWidth: w.min }}>
        <colgroup>
          {columns.map((c) => (
            <col key={c.key} style={c.width ? { width: c.width } : undefined} />
          ))}
        </colgroup>
        <thead>
          <tr>
            {columns.map((c) => (
              <th key={c.key} style={s.th}>
                {t(`runs.table.${c.key}`)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {runs.map((r) => {
            const [date, clock] = splitTime(ranAtText(r.ran_at));
            const sha = shortSha(r.commit_sha);
            return (
              <tr key={r.id}>
                <td style={s.td}>
                  <span style={s.part}>{date}</span>
                  <span style={s.part}>{clock}</span>
                </td>
                <td style={s.tdWrap}>{r.repo}</td>
                <td style={s.td}>
                  {r.pr_number === null ? (
                    unknown
                  ) : (
                    <GithubLink href={githubPrUrl(r.repo, r.pr_number)} fallback={t("runs.prNumber", { number: r.pr_number })}>
                      {t("runs.prNumber", { number: r.pr_number })}
                    </GithubLink>
                  )}
                  <div className="mono" style={s.sub}>
                    {sha ?? unknown}
                  </div>
                </td>
                {showAgent && <td style={s.tdWrap}>{r.agent ?? unknown}</td>}
                <td style={s.tdNoWrap}>
                  {r.verdict === null ? (
                    unknown
                  ) : (
                    <span style={{ ...s.verdict, color: isKnownVerdict(r.verdict) ? VERDICT_COLORS[r.verdict] : undefined }}>
                      {isKnownVerdict(r.verdict) ? t(`runs.verdict.${r.verdict}`) : r.verdict}
                    </span>
                  )}
                </td>
                <td style={s.tdNoWrap}>{r.findings_count === null ? unknown : r.findings_count}</td>
                <td style={s.tdNoWrap}>{formatCost(r.cost_usd)}</td>
                <td style={s.tdNoWrap}>{formatSeconds(r.duration_ms)}</td>
                <td style={s.td}>
                  <CiRunStatusBadge status={r.status} />
                  {r.status === "failed" && r.reason !== null && (
                    <div style={s.reason}>{isKnownReason(r.reason) ? t(`runs.reason.${r.reason}`) : r.reason}</div>
                  )}
                  {r.status === "skipped" && <div style={s.reason}>{t("runs.skippedNote")}</div>}
                </td>
                <td style={s.tdNoWrap}>
                  <GithubLink href={r.github_url} fallback={unknown}>
                    {t("runs.viewJob")}
                  </GithubLink>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
