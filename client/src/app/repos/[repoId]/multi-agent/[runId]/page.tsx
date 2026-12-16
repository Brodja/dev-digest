/* Multi-Agent results — /repos/:repoId/multi-agent/:runId (?view=tabs&agent=<run_id>&trace=<run_id>). */
"use client";

import { useParams } from "next/navigation";
import { RunResultsView } from "./_components/RunResultsView";

export default function MultiAgentResultsPage() {
  const { repoId, runId } = useParams<{ repoId: string; runId: string }>();
  return <RunResultsView repoId={repoId} runId={runId} />;
}
