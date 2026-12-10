/* InputPane — left side of the case modal: banner and agent picker (create only),
   name, and the read-only input (Diff / PR meta tabs). Everything is plain text. */
"use client";

import React from "react";
import { useTranslations } from "next-intl";
import { SelectInput, Tabs, TextInput } from "@devdigest/ui";
import { lineKind } from "../../helpers";
import { s } from "./styles";

export interface Banner {
  positive: boolean;
  title: string;
  file: string;
  lines: string;
}

export function InputPane({
  banner,
  agents,
  agentId,
  onAgent,
  name,
  onName,
  diff,
  meta,
}: {
  banner: Banner | null;
  /** Picker options; null hides the picker (edit mode). */
  agents: { id: string; name: string }[] | null;
  agentId: string;
  onAgent: (id: string) => void;
  name: string;
  onName: (v: string) => void;
  diff: string;
  meta: { title: string; body: string | null };
}) {
  const t = useTranslations("eval");
  const [tab, setTab] = React.useState("diff");
  const tabs = [
    { key: "diff", label: t("caseModal.tabDiff") },
    { key: "meta", label: t("caseModal.tabPrMeta") },
  ];
  const lineBg = { add: "var(--code-add)", del: "var(--code-del)", hunk: undefined, plain: undefined } as const;

  return (
    <div style={s.pane}>
      {banner && (
        <div style={s.banner}>
          {banner.positive
            ? t("caseModal.bannerPositive", { title: banner.title, file: banner.file, lines: banner.lines })
            : t("caseModal.bannerNegative", { title: banner.title, file: banner.file, lines: banner.lines })}
        </div>
      )}
      {agents && (
        <div>
          <div style={s.label}>{t("caseModal.agent")}</div>
          <SelectInput
            mono={false}
            ariaLabel={t("caseModal.agent")}
            value={agentId}
            onChange={onAgent}
            options={[
              { value: "", label: t("caseModal.agentNone") },
              ...agents.map((a) => ({ value: a.id, label: a.name })),
            ]}
          />
        </div>
      )}
      <div>
        <div style={s.label}>{t("caseModal.name")}</div>
        <TextInput value={name} onChange={onName} aria-label={t("caseModal.name")} />
      </div>
      <div>
        <div style={s.label}>{t("caseModal.input")}</div>
        <Tabs tabs={tabs} value={tab} onChange={setTab} pad="0" />
        <div style={{ marginTop: 10 }}>
          {tab === "diff" ? (
            <pre className="mono" style={s.diff}>
              {diff.split("\n").map((line, i) => {
                const kind = lineKind(line);
                return (
                  <span
                    key={i}
                    data-kind={kind}
                    style={{
                      ...s.line,
                      background: lineBg[kind],
                      color: kind === "hunk" ? "var(--accent-text)" : undefined,
                    }}
                  >
                    {line === "" ? " " : line}
                  </span>
                );
              })}
            </pre>
          ) : (
            <div style={s.meta}>
              <div>
                <div style={s.metaLabel}>{t("caseModal.prTitle")}</div>
                <div style={s.metaBody}>{meta.title}</div>
              </div>
              <div>
                <div style={s.metaLabel}>{t("caseModal.prBody")}</div>
                <div style={s.metaBody}>
                  {meta.body && meta.body.trim() !== "" ? meta.body : t("caseModal.noDescription")}
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
