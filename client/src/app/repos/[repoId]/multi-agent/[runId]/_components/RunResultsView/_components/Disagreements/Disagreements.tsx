/* Disagreements — "Where agents disagree": one entry per group, one cell per take. */
"use client";

import React from "react";
import { useTranslations } from "next-intl";
import { Icon, SectionLabel, SEV, Toggle, type Severity } from "@devdigest/ui";
import type { MultiAgentRun } from "@devdigest/shared";
import { lineLabel } from "@/lib/run-format";
import { s } from "./styles";

export function Disagreements({ run }: { run: MultiAgentRun }) {
  const t = useTranslations("runs");
  // Component state: it survives a switch between Columns and Tabs.
  const [onlyConflicts, setOnlyConflicts] = React.useState(false);
  const done = run.columns.filter((c) => c.status === "done").length;
  const groups = run.groups.filter((g) => !onlyConflicts || g.conflict);
  const byRun = new Map(run.columns.map((c) => [c.run_id, c]));
  const findings = new Map(run.columns.flatMap((c) => c.findings).map((f) => [f.id, f]));

  let body: React.ReactNode;
  if (done < 2) body = <span style={s.note}>{t("conflicts.needTwo")}</span>;
  else if (groups.length === 0) body = <span style={s.note}>{t("conflicts.empty")}</span>;
  else
    body = (
      <>
        {groups.map((g) => (
            <div key={`${g.file}:${g.start_line}:${g.end_line}`} style={s.entry}>
              <div style={s.entryHead}>
                <Icon.Code size={14} style={{ color: "var(--text-muted)", flexShrink: 0 }} />
                <span className="mono" style={s.loc}>
                  {g.file}:{lineLabel(g)}
                </span>
                <span style={s.title}>{g.title}</span>
              </div>
              <div style={s.cells(g.takes.length)}>
                {g.takes.map((tk) => {
                  const col = byRun.get(tk.run_id);
                  return (
                    <div key={tk.run_id} style={s.cell}>
                      <span style={s.agent}>{col?.agent_name ?? t("results.deletedAgent")}</span>
                      {tk.verdict === "ignored" ? (
                        <span style={s.didNot}>{t("conflicts.didNotFlag")}</span>
                      ) : (
                        tk.finding_ids.map((id) => {
                          const f = findings.get(id);
                          if (!f) return null;
                          const sev = SEV[f.severity as Severity] ?? SEV.SUGGESTION;
                          return (
                            <span key={id} style={s.take}>
                              <span style={s.sev}>
                                <span style={s.dot(sev.c)} />
                                {f.severity.toUpperCase()}
                              </span>
                              <span style={s.takeTitle}>{f.title}</span>
                            </span>
                          );
                        })
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          ))}
      </>
    );

  return (
    <section style={s.root}>
      <SectionLabel
        icon="Activity"
        right={
          <span style={s.switchRow}>
            {t("conflicts.onlyConflicts")}
            <Toggle on={onlyConflicts} onChange={setOnlyConflicts} size={16} label={t("conflicts.onlyConflicts")} />
          </span>
        }
      >
        {t("conflicts.title")}
      </SectionLabel>

      {body}
    </section>
  );
}
