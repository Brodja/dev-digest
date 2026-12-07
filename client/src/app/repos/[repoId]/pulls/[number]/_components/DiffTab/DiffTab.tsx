/* DiffTab — Files changed. Smart order groups the files by role (5 groups, always)
   with counted findings; Original order is the flat list. Comments and findings
   share one toggle. Smart/Original is local state: Smart on every open.
   `focusFile` / `focusLine` are the raw `file` / `line` URL parameters of a deep link. */
"use client";

import React from "react";
import { useTranslations } from "next-intl";
import { SectionLabel, Button, Skeleton, ErrorState, Icon } from "@devdigest/ui";
import { DiffViewer, type DiffCommentApi, type DiffFindingsApi } from "@/components/diff-viewer";
import { usePrComments, useCreatePrComment, usePrReviews, useFindingAction } from "@/lib/hooks/reviews";
import { useSmartDiff } from "@/lib/hooks/smart-diff";
import { buildFindingsIndex, countedReviews } from "@/lib/counted-findings";
import { notify } from "@/lib/toast";
import type { FindingActionKind, FindingRecord, PrFile } from "@devdigest/shared";
import { commentsVisible, countFindings, filesWithFindings, groupFiles, parseFocus } from "./helpers";
import { RoleGroup } from "./_components/RoleGroup";
import { InlineFinding } from "./_components/InlineFinding";
import { s } from "./styles";

interface DiffTabProps {
  prId: string | null;
  filesCount: number;
  files: PrFile[];
  /** Inline commenting is offered only on open PRs (GitHub rejects otherwise). */
  canComment?: boolean;
  /** `file` URL parameter: the changed file to open (untrusted). */
  focusFile?: string | null;
  /** `line` URL parameter: the new-side line to highlight (untrusted). */
  focusLine?: string | null;
}

/** The `file` parameter names no changed file. It is URL text: shown as plain text only. */
function NotInDiffNotice({ path }: { path: string }) {
  const t = useTranslations("brief");
  return (
    <div style={s.notInDiff}>
      <Icon.Info size={14} />
      <span>{t("focus.notInDiff", { path })}</span>
    </div>
  );
}

export function DiffTab({ prId, files, canComment, focusFile, focusLine }: DiffTabProps) {
  const t = useTranslations("prReview");
  const { data: comments } = usePrComments(prId);
  const { data: reviews } = usePrReviews(prId);
  const smart = useSmartDiff(prId);
  const create = useCreatePrComment(prId);
  const findingAction = useFindingAction();
  const [smartOrder, setSmartOrder] = React.useState(true);
  // null = follow the default (open once there are counted findings).
  const [override, setOverride] = React.useState<boolean | null>(null);

  const index = React.useMemo(() => buildFindingsIndex(reviews), [reviews]);
  const reviewRan = countedReviews(reviews).length > 0;
  const countedFindings = countFindings(files, index);
  const visible = commentsVisible(override, countedFindings);
  const commentCount = comments?.length ?? 0;
  const toggleCount = commentCount + countedFindings;
  const groups = React.useMemo(() => groupFiles(files, smart.data), [files, smart.data]);
  const parsedFocus = parseFocus(focusFile, focusLine, files);
  const focus = parsedFocus && "path" in parsedFocus ? parsedFocus : undefined;
  const additions = files.reduce((n, f) => n + (f.additions ?? 0), 0);
  const deletions = files.reduce((n, f) => n + (f.deletions ?? 0), 0);

  const commenting: DiffCommentApi = {
    comments: comments ?? [],
    canComment: !!canComment && !!prId,
    showComments: visible,
    posting: create.isPending,
    onSubmit: async (input) => {
      try {
        const res = await create.mutateAsync(input);
        setOverride(true); // a just-posted comment shouldn't stay hidden
        return res;
      } catch (err) {
        notify.error(err instanceof Error ? err.message : "Couldn't post the comment to GitHub.");
        throw err;
      }
    },
  };

  const findings: DiffFindingsApi = {
    byPath: index,
    show: visible,
    pendingId: findingAction.isPending ? (findingAction.variables?.findingId ?? null) : null,
    Card: InlineFinding,
    onAction: (f: FindingRecord, action: FindingActionKind) => {
      if (prId) findingAction.mutate({ findingId: f.id, action, prId });
    },
  };

  const controls = (
    <div style={s.controls}>
      <Button
        kind={smartOrder ? "primary" : "secondary"}
        size="sm"
        aria-pressed={smartOrder}
        onClick={() => setSmartOrder(true)}
      >
        {t("smartDiff.smartOrder")}
      </Button>
      <Button
        kind={smartOrder ? "secondary" : "primary"}
        size="sm"
        aria-pressed={!smartOrder}
        onClick={() => setSmartOrder(false)}
      >
        {t("smartDiff.originalOrder")}
      </Button>
      {toggleCount > 0 && (
        <Button
          kind="ghost"
          size="sm"
          icon={visible ? "EyeOff" : "Eye"}
          onClick={() => setOverride(!visible)}
        >
          {t(visible ? "smartDiff.hideComments" : "smartDiff.showComments", { count: toggleCount })}
        </Button>
      )}
    </div>
  );

  let body: React.ReactNode;
  if (!smartOrder) {
    body = <DiffViewer files={files} commenting={commenting} findings={findings} focus={focus} />;
  } else if (smart.isError) {
    body = <ErrorState title={t("smartDiff.loadError")} onRetry={() => smart.refetch()} />;
  } else if (smart.isLoading) {
    body = <Skeleton height={160} />;
  } else {
    body = (
      <div style={s.groups}>
        {groups.map((g) => (
          <RoleGroup
            key={g.role}
            role={g.role}
            files={g.files}
            reviewRan={reviewRan}
            findingFiles={filesWithFindings(g.files, index)}
            commenting={commenting}
            findings={findings}
            focus={focus}
          />
        ))}
      </div>
    );
  }

  return (
    <section>
      <SectionLabel icon="Code" right={controls}>
        {t("smartDiff.header", { count: files.length, additions, deletions })}
      </SectionLabel>
      {!reviewRan && (
        <div style={s.notReviewed}>
          <Icon.Info size={14} />
          <span>{t("smartDiff.notReviewed")}</span>
        </div>
      )}
      {parsedFocus && "unknown" in parsedFocus && <NotInDiffNotice path={parsedFocus.unknown} />}
      {body}
    </section>
  );
}
