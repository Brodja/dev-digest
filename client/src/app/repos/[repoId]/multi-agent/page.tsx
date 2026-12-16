/* Multi-Agent Review — /repos/:repoId/multi-agent: opens the newest run, or Configure run. */
"use client";

import { useParams } from "next/navigation";
import { LatestRunView } from "./_components/LatestRunView";

export default function MultiAgentPage() {
  const { repoId } = useParams<{ repoId: string }>();
  return <LatestRunView repoId={repoId} />;
}
