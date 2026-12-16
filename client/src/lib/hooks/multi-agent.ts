/* hooks/multi-agent.ts — reads and the launch of the Multi-Agent Review screens.
   Not re-exported by hooks/index.ts (feature B adds its own line there). Every
   read: retry false, staleTime 0 — a run is always read fresh when a page opens. */
"use client";

import React from "react";
import { useRouter } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { api } from "../api";
import { useAgents } from "./agents";
import { MULTI_AGENT_RUN_KEY, MULTI_AGENT_RUNS_KEY, useRunReview } from "./reviews";
import type { AgentEstimates, MultiAgentRun, MultiAgentRunList } from "@devdigest/shared";

const POLL_MS = 2000;

/** One run with its columns and groups. Polls while a column is `running`. */
export function useMultiAgentRun(id: string) {
  return useQuery({
    queryKey: [...MULTI_AGENT_RUN_KEY, id],
    queryFn: () => api.get<MultiAgentRun>(`/multi-agent-runs/${encodeURIComponent(id)}`),
    enabled: !!id,
    retry: false,
    staleTime: 0,
    // A failed repeated read keeps `data`, so the reading goes on by itself;
    // a failed first read has no data and is not repeated.
    refetchInterval: (query) =>
      query.state.data?.columns.some((c) => c.status === "running") ? POLL_MS : false,
  });
}

/** The newest multi-agent runs of a repository (at most 20). */
export function useMultiAgentRuns(repoId: string) {
  return useQuery({
    queryKey: [...MULTI_AGENT_RUNS_KEY, repoId],
    queryFn: () => api.get<MultiAgentRunList>(`/repos/${encodeURIComponent(repoId)}/multi-agent-runs`),
    enabled: !!repoId,
    retry: false,
    staleTime: 0,
  });
}

/** Mean duration and cost of each agent's `done` runs. */
export function useAgentEstimates() {
  return useQuery({
    queryKey: ["agent-estimates"],
    queryFn: () => api.get<AgentEstimates>("/multi-agent/estimates"),
    retry: false,
    staleTime: 0,
  });
}

export interface PickerRow {
  id: string;
  name: string;
  description: string;
  enabled: boolean;
  ticked: boolean;
  avgDurationMs: number | null;
  avgCostUsd: number | null;
}

/** Agent rows (by name, then id) with their means and the ticks. */
export function useAgentPicker() {
  const agents = useAgents();
  const estimates = useAgentEstimates();
  // null = untouched: the enabled agents are ticked.
  const [ticks, setTicks] = React.useState<ReadonlySet<string> | null>(null);

  const rows = React.useMemo<PickerRow[]>(() => {
    const byAgent = new Map((estimates.data?.estimates ?? []).map((e) => [e.agent_id, e]));
    return [...(agents.data ?? [])]
      .sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id))
      .map((a) => {
        const e = byAgent.get(a.id);
        return {
          id: a.id,
          name: a.name,
          description: a.description,
          enabled: a.enabled,
          ticked: ticks ? ticks.has(a.id) : a.enabled,
          avgDurationMs: e?.avg_duration_ms ?? null,
          avgCostUsd: e?.avg_cost_usd ?? null,
        };
      });
  }, [agents.data, estimates.data, ticks]);

  const tickedIds = React.useMemo(() => rows.filter((r) => r.ticked).map((r) => r.id), [rows]);

  const toggle = React.useCallback(
    (id: string) =>
      setTicks((prev) => {
        const next = new Set(prev ?? rows.filter((r) => r.ticked).map((r) => r.id));
        if (next.has(id)) next.delete(id);
        else next.add(id);
        return next;
      }),
    [rows],
  );
  const selectAll = React.useCallback(() => setTicks(new Set(rows.map((r) => r.id))), [rows]);
  const clear = React.useCallback(() => setTicks(new Set()), []);

  return { agents, rows, tickedIds, toggle, selectAll, clear };
}

/** Launch one multi-agent review and open its results page; a second call is ignored. */
export function useLaunchMultiAgent(repoId: string, prId: string | null) {
  const router = useRouter();
  const run = useRunReview();
  const lock = React.useRef(false);

  const launch = (agentIds: string[]) => {
    if (lock.current || !prId || agentIds.length === 0) return;
    lock.current = true;
    run.mutate(
      { prId, agentIds },
      {
        onSuccess: (data) => {
          if (data.multi_agent_run_id) {
            router.push(`/repos/${repoId}/multi-agent/${encodeURIComponent(data.multi_agent_run_id)}`);
          } else {
            lock.current = false;
          }
        },
        onError: () => {
          lock.current = false;
        },
      },
    );
  };

  return { launch, busy: run.isPending || run.isSuccess, error: run.error };
}
