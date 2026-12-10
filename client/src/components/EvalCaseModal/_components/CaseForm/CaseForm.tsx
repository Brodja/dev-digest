/* CaseForm — the loaded case modal (create from a draft, or edit a saved case).
   State starts from the data it is mounted with; the modal remounts it per opening. */
"use client";

import React from "react";
import { useTranslations } from "next-intl";
import { Button, Checkbox, Modal } from "@devdigest/ui";
import type { EvalCaseDraft, EvalCaseRecord } from "@devdigest/shared";
import { ApiError } from "@/lib/api";
import { useAgents } from "@/lib/hooks/agents";
import { useCreateEvalCase, useUpdateEvalCase } from "@/lib/hooks/eval";
import { useToast } from "@/lib/toast";
import { appendSkeleton, checkExpected, lineLabel, parseCaseDiff } from "../../helpers";
import { InputPane } from "../InputPane";
import { ExpectedPane } from "../ExpectedPane";
import { s } from "./styles";

export type CaseFormProps =
  | { mode: "create"; draft: EvalCaseDraft; onClose: () => void }
  | { mode: "edit"; evalCase: EvalCaseRecord; agentName: string; onClose: () => void };

export function CaseForm(props: CaseFormProps) {
  const t = useTranslations("eval");
  const toast = useToast();
  const agents = useAgents();
  const create = useCreateEvalCase();
  const update = useUpdateEvalCase();

  const source = props.mode === "create" ? props.draft : props.evalCase;
  const [name, setName] = React.useState(source.name);
  const [text, setText] = React.useState(JSON.stringify(source.expected_output, null, 2));
  const [agentId, setAgentId] = React.useState(props.mode === "create" ? (props.draft.agent_id ?? "") : "");
  const [confirmed, setConfirmed] = React.useState(false);
  const [saveError, setSaveError] = React.useState<string | null>(null);

  const files = React.useMemo(() => parseCaseDiff(source.input_diff), [source.input_diff]);
  const check = checkExpected(text, files);
  const sortedAgents = [...(agents.data ?? [])].sort((a, b) => a.name.localeCompare(b.name));
  const picked = sortedAgents.find((a) => a.id === agentId);
  const existing =
    props.mode === "create" ? (props.draft.existing_cases.find((c) => c.owner_id === agentId) ?? null) : null;
  const mustNotFlag = source.kind === "must_not_flag";
  const pending = create.isPending || update.isPending;

  const first = source.expected_output[0];
  const banner =
    props.mode === "create" && first
      ? {
          positive: !mustNotFlag,
          title: first.title ?? "",
          file: first.file,
          lines: lineLabel(first.start_line, first.end_line),
        }
      : null;

  const canSave =
    check.ok &&
    !pending &&
    (props.mode === "edit" || (!!picked && !existing && (!mustNotFlag || confirmed)));

  const save = () => {
    if (!check.ok) return;
    setSaveError(null);
    if (props.mode === "create") {
      if (!picked) return;
      create.mutate(
        { agentId: picked.id, body: { source_finding_id: props.draft.source_finding_id, name, expected_output: check.ranges } },
        {
          onSuccess: (res) => {
            toast.success(t("caseModal.saved", { name: res.name, agent: picked.name }));
            props.onClose();
          },
          onError: (err) =>
            setSaveError(
              err instanceof ApiError && err.code === "eval_case_name_taken"
                ? t("caseModal.nameTaken", { name: name.trim() })
                : err.message,
            ),
        },
      );
    } else {
      update.mutate(
        { id: props.evalCase.id, agentId: props.evalCase.owner_id, body: { name, expected_output: check.ranges } },
        { onSuccess: () => props.onClose() },
      );
    }
  };

  const subtitle =
    props.mode === "edit"
      ? t("caseModal.subtitleEdit", { agent: props.agentName })
      : t(props.draft.kind === "must_find" ? "caseModal.subtitleAccepted" : "caseModal.subtitleDismissed");

  return (
    <Modal
      width={920}
      title={t("caseModal.title", { name: source.name })}
      subtitle={subtitle}
      onClose={props.onClose}
      footer={
        <div style={s.footer}>
          {props.mode === "create" && mustNotFlag && (
            <Checkbox
              checked={confirmed}
              onChange={setConfirmed}
              label={t("caseModal.confirmNegative")}
              ariaLabel={t("caseModal.confirmNegative")}
            />
          )}
          <span style={s.grow} />
          <Button kind="secondary" onClick={props.onClose}>
            {t("caseModal.cancel")}
          </Button>
          <Button kind="primary" disabled={!canSave} onClick={save}>
            {t("caseModal.save")}
          </Button>
        </div>
      }
    >
      <div style={s.body}>
        <InputPane
          banner={banner}
          agents={props.mode === "create" ? sortedAgents : null}
          agentId={agentId}
          onAgent={setAgentId}
          name={name}
          onName={setName}
          diff={source.input_diff}
          meta={source.input_meta}
        />
        <ExpectedPane
          text={text}
          onText={setText}
          check={check}
          mustNotFlag={mustNotFlag}
          onSkeleton={() => setText(appendSkeleton(text, files))}
          lastResult={props.mode === "edit" ? props.evalCase.last_result : null}
          existing={existing}
        />
      </div>
      {saveError && (
        <div role="alert" style={s.error}>
          {saveError}
        </div>
      )}
    </Modal>
  );
}
