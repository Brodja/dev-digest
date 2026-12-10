/* /eval/:agentId — the agent's eval page. The id is only used as an id in API requests. */
"use client";

import React from "react";
import { useParams } from "next/navigation";
import { AgentEvalView } from "./_components/AgentEvalView";

export default function AgentEvalPage() {
  const { agentId } = useParams<{ agentId: string }>();
  return <AgentEvalView agentId={agentId} />;
}
