/* ExpectedPane — right side of the case modal: the expected-output JSON editor with
   its validity badge, the skeleton button, the last-run box (edit) and the
   "already a case" link (create). */
"use client";

import React from "react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { Badge, Button, CodeEditor } from "@devdigest/ui";
import type { EvalCaseLastResult } from "@devdigest/shared";
import { costText } from "@/lib/eval-format";
import type { CheckResult } from "../../helpers";
import { s } from "./styles";

const MAX_RANGES = 10;

export function ExpectedPane({
  text,
  onText,
  check,
  mustNotFlag,
  onSkeleton,
  lastResult,
  existing,
}: {
  text: string;
  onText: (v: string) => void;
  check: CheckResult;
  mustNotFlag: boolean;
  onSkeleton: () => void;
  lastResult: EvalCaseLastResult | null;
  existing: { name: string; owner_id: string } | null;
}) {
  const t = useTranslations("eval");
  const canSkeleton = check.ok && check.ranges.length < MAX_RANGES;

  const lastLabel =
    lastResult &&
    (lastResult.status === "pass"
      ? t("caseModal.lastPassed")
      : lastResult.status === "fail"
        ? t("caseModal.lastFailed")
        : t("caseModal.lastError"));
  let lastDetail = "";
  if (lastResult) {
    if (lastResult.status === "error") {
      lastDetail = lastResult.error ? t("caseModal.lastErrorDetail", { message: lastResult.error }) : "";
    } else {
      const cost = costText(lastResult.cost_usd);
      lastDetail = t("caseModal.lastResult", {
        expected: lastResult.expected_count,
        got: lastResult.got_count,
        seconds: lastResult.duration_ms === null ? t("format.na") : (lastResult.duration_ms / 1000).toFixed(1),
        cost: cost === null ? t("format.na") : t("format.cost", { value: cost }),
      });
    }
  }

  return (
    <div style={s.pane}>
      <div style={s.head}>
        <span style={s.label}>{mustNotFlag ? t("caseModal.expectedNone") : t("caseModal.expectedOutput")}</span>
        {check.ok ? (
          <Badge color="var(--ok)" bg="var(--bg-hover)">
            {mustNotFlag ? t("caseModal.assertEmpty") : t("caseModal.validJson")}
          </Badge>
        ) : (
          <Badge color="var(--crit)" bg="var(--bg-hover)">
            {t("caseModal.invalidJson")}
          </Badge>
        )}
        <Button kind="ghost" size="sm" disabled={!canSkeleton} onClick={onSkeleton}>
          {t("caseModal.skeleton")}
        </Button>
      </div>
      {!check.ok && (
        <div style={s.problem}>{t(`caseModal.problems.${check.problem.key}`, check.problem.params)}</div>
      )}
      <CodeEditor
        value={text}
        onChange={onText}
        height={320}
        aria-label={t("caseModal.expectedOutput")}
        aria-invalid={!check.ok}
      />
      {lastResult && (
        <div style={s.last}>
          {lastLabel}
          {lastDetail}
        </div>
      )}
      {existing && (
        <div style={s.already}>
          <Link href={`/agents/${existing.owner_id}?tab=evals`}>
            {t("caseModal.alreadyCase", { name: existing.name })}
          </Link>
        </div>
      )}
    </div>
  );
}
