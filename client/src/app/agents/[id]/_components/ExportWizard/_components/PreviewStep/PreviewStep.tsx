/* Step Preview: every file of the export and the text of the chosen one. Only the workflow is
   editable; a runner file shows its size. Plain text only (NFR-5). An empty or too long workflow
   blocks Continue, so the reason stands here, with the way back to the generated text. */
"use client";

import { useTranslations } from "next-intl";
import { Badge, ErrorState, Icon, Skeleton } from "@devdigest/ui";
import type { CiPreviewFile } from "@devdigest/shared";
import { WORKFLOW_MAX_LENGTH } from "../../constants";
import type { ExportWizardState } from "../../hooks/useExportWizard";
import { s } from "./styles";

const PROBLEM_ID = "ci-workflow-problem";

function FileBody({ file, wizard }: { file: CiPreviewFile; wizard: ExportWizardState }) {
  const t = useTranslations("ci");
  if (file.editable) {
    return (
      <div style={s.paneEditor}>
        <textarea
          className="mono"
          style={s.editor}
          aria-label={file.path}
          aria-invalid={wizard.workflowProblem !== null}
          aria-describedby={wizard.workflowProblem ? PROBLEM_ID : undefined}
          spellCheck={false}
          value={wizard.workflowText ?? ""}
          onChange={(e) => wizard.setWorkflowText(e.target.value)}
        />
      </div>
    );
  }
  let text: string;
  if (file.contents === null) text = t("exportWizard.fileSize", { bytes: file.size_bytes });
  else if (file.contents === "") text = t("exportWizard.emptyFile");
  else text = file.contents;
  return (
    <div style={s.pane}>
      <pre className="mono" style={s.pre}>
        {text}
      </pre>
    </div>
  );
}

export function PreviewStep({ wizard }: { wizard: ExportWizardState }) {
  const t = useTranslations("ci");
  const { preview, files, file, workflowProblem: problem } = wizard;

  let right;
  if (preview.isError) {
    right = (
      <ErrorState
        title={t("exportWizard.previewError")}
        body={preview.error.message}
        onRetry={() => void preview.refetch()}
      />
    );
  } else if (!preview.data || !file) {
    right = (
      <div style={s.center}>
        <Skeleton height={18} width={220} />
        <Skeleton height={160} />
      </div>
    );
  } else {
    right = (
      <>
        <div style={s.rightHead}>
          <span className="mono" style={s.rightPath}>
            {file.path}
          </span>
          {file.editable && (
            <Badge icon="Edit" color="var(--accent-text)" bg="var(--accent-bg)">
              {t("exportWizard.editable")}
            </Badge>
          )}
        </div>
        <FileBody key={file.path} file={file} wizard={wizard} />
      </>
    );
  }

  return (
    <div style={s.wrap}>
      <div style={s.box}>
        <div style={s.left}>
          <div style={s.leftLabel}>{t("exportWizard.filesToCreate")}</div>
          {files.map((f) => (
            <button
              key={f.path}
              type="button"
              aria-current={f.path === file?.path ? "true" : undefined}
              style={{ ...s.file, ...(f.path === file?.path ? s.fileOn : null) }}
              onClick={() => wizard.chooseFile(f.path)}
            >
              <Icon.FileText size={14} />
              <span className="mono" style={s.filePath}>
                {f.path}
              </span>
            </button>
          ))}
        </div>
        <div style={s.right}>{right}</div>
      </div>
      {problem && (
        <div role="alert" style={s.problem}>
          <span id={PROBLEM_ID}>
            {problem === "empty"
              ? t("exportWizard.workflowEmpty")
              : t("exportWizard.workflowTooLong", { count: wizard.workflowText?.length ?? 0, max: WORKFLOW_MAX_LENGTH })}
          </span>
          <button type="button" style={s.reset} onClick={wizard.reset}>
            {t("exportWizard.reset")}
          </button>
        </div>
      )}
    </div>
  );
}
