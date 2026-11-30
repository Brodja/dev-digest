/* InlineFinding — the FindingCard shown under a diff line (the DiffFindingsApi.Card
   slot). Starts expanded; a click on its header collapses it to one line. */
"use client";

import React from "react";
import type { FindingActionKind, FindingRecord } from "@devdigest/shared";
import { FindingCard } from "@/app/repos/[repoId]/pulls/[number]/_components/FindingCard";

export function InlineFinding({
  finding,
  onAction,
  pending,
}: {
  finding: FindingRecord;
  onAction(a: FindingActionKind): void;
  pending: boolean;
}) {
  return <FindingCard f={finding} defaultExpanded pending={pending} onAction={(a) => onAction(a)} />;
}
