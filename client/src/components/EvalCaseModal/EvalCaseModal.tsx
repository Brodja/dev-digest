/* EvalCaseModal — create an eval case from a decided finding, or edit a saved one.
   Rendered in a portal on <body>: a decided finding card has opacity 0.6, which
   would dim a modal rendered inside it. Plain text only (NFR-4). */
"use client";

import React from "react";
import { createPortal } from "react-dom";
import { useTranslations } from "next-intl";
import { Button, ErrorState, Modal, Skeleton } from "@devdigest/ui";
import type { EvalCaseRecord } from "@devdigest/shared";
import { ApiError } from "@/lib/api";
import { useEvalCaseDraft } from "@/lib/hooks/eval";
import { CaseForm } from "./_components/CaseForm";
import { s } from "./styles";

export type EvalCaseModalProps =
  | { mode: "create"; findingId: string; onClose: () => void }
  | { mode: "edit"; evalCase: EvalCaseRecord; agentName: string; onClose: () => void };

function CreateBody({ findingId, onClose }: { findingId: string; onClose: () => void }) {
  const t = useTranslations("eval");
  const draft = useEvalCaseDraft(findingId);

  if (draft.data) return <CaseForm mode="create" draft={draft.data} onClose={onClose} />;

  if (draft.isError) {
    const code = draft.error instanceof ApiError ? draft.error.code : undefined;
    const known =
      code === "eval_case_no_diff" ? t("caseModal.noDiff") : code === "eval_case_diff_too_large" ? t("caseModal.diffTooLarge") : null;
    return (
      <Modal
        width={920}
        title={t("caseModal.titleLoading")}
        onClose={onClose}
        footer={
          known ? (
            <div style={s.closeRow}>
              <Button kind="secondary" onClick={onClose}>
                {t("caseModal.close")}
              </Button>
            </div>
          ) : undefined
        }
      >
        {known ? (
          <div style={s.message}>{known}</div>
        ) : (
          <ErrorState title={t("caseModal.draftError")} body={draft.error.message} onRetry={() => void draft.refetch()} />
        )}
      </Modal>
    );
  }

  return (
    <Modal width={920} title={t("caseModal.titleLoading")} onClose={onClose}>
      <div style={s.center}>
        <Skeleton height={20} width={240} />
        <Skeleton height={160} />
      </div>
    </Modal>
  );
}

export function EvalCaseModal(props: EvalCaseModalProps) {
  const wrapRef = React.useRef<HTMLDivElement>(null);
  React.useEffect(() => wrapRef.current?.focus(), []);

  return createPortal(
    <div
      ref={wrapRef}
      tabIndex={-1}
      style={s.focusWrap}
      onKeyDown={(e) => {
        // Nothing behind the modal (FindingsPanel shortcuts) may see a key.
        e.stopPropagation();
        if (e.key === "Escape") props.onClose();
      }}
    >
      {props.mode === "create" ? (
        <CreateBody findingId={props.findingId} onClose={props.onClose} />
      ) : (
        <CaseForm mode="edit" evalCase={props.evalCase} agentName={props.agentName} onClose={props.onClose} />
      )}
    </div>,
    document.body,
  );
}
