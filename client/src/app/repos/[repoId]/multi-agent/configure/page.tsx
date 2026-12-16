/* Configure run — /repos/:repoId/multi-agent/configure?pr=<number>. */
"use client";

import { useParams } from "next/navigation";
import { ConfigureRunView } from "./_components/ConfigureRunView";

export default function ConfigureRunPage() {
  const { repoId } = useParams<{ repoId: string }>();
  return <ConfigureRunView repoId={repoId} />;
}
