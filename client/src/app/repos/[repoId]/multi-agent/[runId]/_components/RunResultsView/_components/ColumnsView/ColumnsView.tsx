/* ColumnsView — one card per agent run, in the API's order. */
"use client";

import type { AgentColumn } from "@devdigest/shared";
import { AgentColumnCard } from "./_components/AgentColumnCard";
import { s } from "./styles";

export function ColumnsView({
  columns,
  onTrace,
}: {
  columns: AgentColumn[];
  onTrace: (runId: string) => void;
}) {
  return (
    <div style={s.strip}>
      <div style={s.grid(columns.length)}>
        {columns.map((c) => (
          <AgentColumnCard key={c.run_id} column={c} onTrace={() => onTrace(c.run_id)} />
        ))}
      </div>
    </div>
  );
}
