/* CompareModal — two eval runs side by side: metric deltas and a word diff of
   the system prompts. Rendered in a portal; every value is plain text (NFR-4, U-6). */
"use client";

import React from "react";
import { createPortal } from "react-dom";
import { useTranslations } from "next-intl";
import { Button, ErrorState, Modal, Skeleton } from "@devdigest/ui";
import type { EvalRunDetail } from "@devdigest/shared";
import { costDelta, costText, pct, pctDelta } from "@/lib/eval-format";
import { useEvalRunDetails } from "@/lib/hooks/eval";
import { orderRuns, wordDiff } from "./helpers";
import { s } from "./styles";

export interface CompareModalProps {
  runIds: [string, string];
  onClose: () => void;
}

type Translate = ReturnType<typeof useTranslations>;

const PCT_METRICS = [
  { key: "recall", field: "recall" },
  { key: "precision", field: "precision" },
  { key: "grounding", field: "grounding_pass_rate" },
] as const;

function Card({ label, value, delta, color }: { label: string; value: string; delta: string | null; color: string }) {
  return (
    <div style={s.card}>
      <div style={s.cardLabel}>{label}</div>
      <div className="tnum" style={s.cardValue}>
        {value}
      </div>
      {delta && <div style={s.delta(color)}>{delta}</div>}
    </div>
  );
}

function pctCard(t: Translate, key: string, oldV: number | null, newV: number | null) {
  const na = t("format.na");
  const fmt = (v: number | null) => (v === null ? na : t("format.pct", { value: pct(v) as number }));
  const d = pctDelta(newV, oldV);
  return (
    <Card
      key={key}
      label={t(`compare.${key}`)}
      value={t("compare.pair", { old: fmt(oldV), new: fmt(newV) })}
      delta={d ? t(d.dir === "up" ? "compare.deltaUpPt" : "compare.deltaDownPt", { n: d.n }) : null}
      color={d?.dir === "up" ? "var(--ok)" : "var(--crit)"}
    />
  );
}

function Loaded({ a, b, onClose }: { a: EvalRunDetail; b: EvalRunDetail; onClose: () => void }) {
  const t = useTranslations("eval");
  const [oldRun, newRun] = orderRuns(a, b);
  const na = t("format.na");
  const money = (v: number | null) => {
    const c = costText(v);
    return c === null ? na : c;
  };
  const cd = costDelta(newRun.cost_usd, oldRun.cost_usd);
  const sameDataset = oldRun.dataset_version === newRun.dataset_version;
  const unchanged = oldRun.system_prompt === newRun.system_prompt;
  // O(n·m) over the prompts' tokens: recompute only when a prompt changes, not on every poll render.
  const promptDiff = React.useMemo(
    () => (unchanged ? [] : wordDiff(oldRun.system_prompt, newRun.system_prompt)),
    [unchanged, oldRun.system_prompt, newRun.system_prompt],
  );
  const partials = [oldRun, newRun].filter((r) => r.status === "partial");

  return (
    <Modal
      width={960}
      title={t("compare.title", { old: oldRun.agent_version, new: newRun.agent_version })}
      subtitle={
        sameDataset
          ? t("compare.subtitleSame", { d: oldRun.dataset_version })
          : t("compare.subtitleDiff", { a: oldRun.dataset_version, b: newRun.dataset_version })
      }
      onClose={onClose}
      footer={
        <div style={s.footer}>
          <Button kind="secondary" onClick={onClose}>
            {t("compare.close")}
          </Button>
        </div>
      }
    >
      <div style={s.body}>
        {!sameDataset && (
          <div style={s.warning}>
            {t("compare.datasetWarning", { a: oldRun.dataset_version, b: newRun.dataset_version })}
          </div>
        )}
        {partials.map((r) => (
          <div key={r.id} style={s.warning}>
            {t("compare.partialWarning", {
              version: r.agent_version,
              errored: r.cases_errored,
              completed: r.cases_passed + r.cases_failed,
              total: r.cases_total,
            })}
          </div>
        ))}
        <div style={s.cards}>
          {PCT_METRICS.map((m) => pctCard(t, m.key, oldRun[m.field], newRun[m.field]))}
          <Card
            label={t("compare.cost")}
            value={t("compare.pair", { old: money(oldRun.cost_usd), new: money(newRun.cost_usd) })}
            delta={cd ? t(cd.dir === "up" ? "compare.deltaUpCost" : "compare.deltaDownCost", { n: cd.text }) : null}
            color={cd?.dir === "up" ? "var(--crit)" : "var(--ok)"}
          />
        </div>
        <div style={s.promptHead}>
          <span style={s.promptLabel}>{t("compare.promptDiff")}</span>
          <span style={s.legend}>
            <span style={s.swatch("var(--code-del)")} />
            {t("compare.legendOld", { version: oldRun.agent_version })}
          </span>
          <span style={s.legend}>
            <span style={s.swatch("var(--code-add)")} />
            {t("compare.legendNew", { version: newRun.agent_version })}
          </span>
        </div>
        <div>
          {unchanged && <div style={s.unchanged}>{t("compare.promptUnchanged")}</div>}
          {unchanged ? (
            <pre className="mono" style={s.prompt}>
              {newRun.system_prompt}
            </pre>
          ) : (
            <pre className="mono" style={s.prompt}>
              {promptDiff.map((r, i) =>
                r.kind === "same" ? (
                  <React.Fragment key={i}>{r.text}</React.Fragment>
                ) : (
                  <span key={i} data-diff={r.kind} style={r.kind === "del" ? s.del : s.add}>
                    {r.text}
                  </span>
                ),
              )}
            </pre>
          )}
        </div>
      </div>
    </Modal>
  );
}

export function CompareModal({ runIds, onClose }: CompareModalProps) {
  const t = useTranslations("eval");
  const results = useEvalRunDetails(runIds);
  const wrapRef = React.useRef<HTMLDivElement>(null);
  React.useEffect(() => wrapRef.current?.focus(), []);

  let body: React.ReactNode;
  // Only a query with nothing to show is an error state; a failed refetch keeps its data on screen.
  const failed = results.find((r) => r.isError && !r.data);
  const a = results[0]?.data;
  const b = results[1]?.data;
  if (failed) {
    body = (
      <Modal width={960} title={t("compare.loadError")} onClose={onClose}>
        <ErrorState
          title={t("compare.loadError")}
          body={(failed.error as Error).message}
          onRetry={() => void failed.refetch()}
        />
      </Modal>
    );
  } else if (a && b) {
    body = <Loaded a={a} b={b} onClose={onClose} />;
  } else {
    body = (
      <Modal width={960} onClose={onClose}>
        <div style={s.body}>
          <Skeleton height={20} width={260} />
          <Skeleton height={80} />
          <Skeleton height={160} />
        </div>
      </Modal>
    );
  }
  return createPortal(
    <div
      ref={wrapRef}
      tabIndex={-1}
      style={s.focusWrap}
      onKeyDown={(e) => {
        // Nothing behind the modal may see a key; Escape closes it.
        e.stopPropagation();
        if (e.key === "Escape") onClose();
      }}
    >
      {body}
    </div>,
    document.body,
  );
}
