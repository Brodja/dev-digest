/* Shared fixtures for the Multi-Agent Review screens (Plan 019).
   Run, column, group, estimate and list fixtures are parsed with the client contract
   (C-3...C-9) when built, so a test cannot run on a shape the API would never send.
   Reuses `stubApi` / `newClient` of eval-fixtures. */
import React from "react";
import { render } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { AbstractIntlMessages } from "next-intl";
import type {
  AgentColumn,
  AgentEstimates,
  AgentListItem,
  FindingGroup,
  FindingRecord,
  MultiAgentRun,
  MultiAgentRunList,
  PrMeta,
} from "@devdigest/shared";
import {
  AgentColumn as ColumnSchema,
  AgentEstimates as EstimatesSchema,
  FindingGroup as GroupSchema,
  MultiAgentRun as RunSchema,
  MultiAgentRunList as ListSchema,
} from "@/vendor/shared/contracts/observability";
import { FindingRecord as FindingSchema } from "@/vendor/shared/contracts/review-api";
import { PrMeta as PrSchema } from "@/vendor/shared/contracts/platform";
import runsMessages from "../../messages/en/runs.json";
import prReviewMessages from "../../messages/en/prReview.json";
import evalMessages from "../../messages/en/eval.json";
import commonMessages from "../../messages/en/common.json";
import { ToastProvider } from "@/lib/toast";
import { StrictIntl } from "./strict-intl";
import { makeAgent, newClient, uid } from "./eval-fixtures";

export { stubApi, newClient, uid, errBody } from "./eval-fixtures";
export type { Call } from "./eval-fixtures";

export const XSS = "<img src=x onerror=alert(1)>";

export function makeFinding(n: number, over: Partial<FindingRecord> = {}): FindingRecord {
  return FindingSchema.parse({
    id: uid(1000 + n),
    severity: "WARNING",
    category: "bug",
    title: `Finding ${n}`,
    file: "src/a.ts",
    start_line: 10,
    end_line: 10,
    rationale: `Rationale ${n}`,
    suggestion: `Fix ${n}`,
    confidence: 0.8,
    kind: "finding",
    trifecta_components: null,
    evidence: null,
    review_id: uid(2000),
    accepted_at: null,
    dismissed_at: null,
    ...over,
  });
}

export function makeColumn(n: number, over: Partial<AgentColumn> = {}): AgentColumn {
  return ColumnSchema.parse({
    run_id: uid(500 + n),
    agent_id: uid(n),
    agent_name: `Agent ${n}`,
    provider: "openrouter",
    model: "m1",
    status: "done",
    error: null,
    verdict: "comment",
    score: 80,
    summary: `Summary ${n}`,
    duration_ms: 8200,
    cost_usd: 0.05,
    findings: [],
    ...over,
  });
}

export function makeGroup(over: Partial<FindingGroup> = {}): FindingGroup {
  return GroupSchema.parse({
    file: "src/a.ts",
    start_line: 10,
    end_line: 10,
    title: "Group title",
    conflict: false,
    takes: [],
    ...over,
  });
}

export function makeRun(over: Partial<MultiAgentRun> = {}): MultiAgentRun {
  const columns = over.columns ?? [makeColumn(1), makeColumn(2)];
  return RunSchema.parse({
    id: uid(900),
    pr_id: uid(700),
    pr_number: 482,
    pr_title: "Add rate limiter",
    ran_at: "2026-12-16T10:00:00.000Z",
    agent_count: columns.length,
    total_duration_ms: 8200,
    total_cost_usd: 0.1,
    columns,
    groups: [],
    ...over,
  });
}

export function makeRunList(runs: Array<Partial<MultiAgentRunList["runs"][number]>> = []): MultiAgentRunList {
  return ListSchema.parse({
    runs: runs.map((r, i) => ({
      id: uid(900 + i),
      pr_id: uid(700 + i),
      pr_number: 482 - i,
      pr_title: `PR ${482 - i}`,
      ran_at: "2026-12-16T10:00:00.000Z",
      agent_count: 2,
      ...r,
    })),
  });
}

export function makeEstimates(
  list: Array<{ n: number; ms: number | null; cost: number | null; runs?: number }>,
): AgentEstimates {
  return EstimatesSchema.parse({
    estimates: list.map((e) => ({
      agent_id: uid(e.n),
      runs: e.runs ?? 3,
      avg_duration_ms: e.ms,
      avg_cost_usd: e.cost,
    })),
  });
}

export function makePr(number: number, title: string, over: Partial<PrMeta> = {}): PrMeta {
  return PrSchema.parse({
    id: uid(700 + (number % 100)),
    number,
    title,
    author: "dev",
    branch: "feat",
    base: "main",
    head_sha: "abc123",
    additions: 1,
    deletions: 1,
    files_count: 1,
    status: "open",
    ...over,
  });
}

export function agentItem(n: number, name: string, over: Partial<AgentListItem> = {}): AgentListItem {
  return { ...makeAgent(n, name), ...over } as AgentListItem;
}

export const MA_MESSAGES: AbstractIntlMessages = {
  runs: runsMessages,
  prReview: prReviewMessages,
  eval: evalMessages,
  common: commonMessages,
} as AbstractIntlMessages;

/** Render under QueryClient + StrictIntl (a missing key throws, NFR-5) + ToastProvider. */
export function renderMa(ui: React.ReactElement, client: QueryClient = newClient()) {
  const wrap = (node: React.ReactElement) => (
    <QueryClientProvider client={client}>
      <StrictIntl messages={MA_MESSAGES}>
        <ToastProvider>{node}</ToastProvider>
      </StrictIntl>
    </QueryClientProvider>
  );
  const view = render(wrap(ui));
  return { ...view, client, rerenderMa: (n: React.ReactElement) => view.rerender(wrap(n)) };
}

/** URL query state for a mocked `next/navigation`: `nav.set("view=tabs")` re-renders readers. */
export const nav = {
  search: "",
  listeners: new Set<() => void>(),
  set(q: string) {
    nav.search = q;
    nav.listeners.forEach((l) => l());
  },
};
/** Mock `useSearchParams`: re-renders when `nav.set` is called. */
export function useNavSearchParams(): URLSearchParams {
  const s = React.useSyncExternalStore(
    (cb) => {
      nav.listeners.add(cb);
      return () => nav.listeners.delete(cb);
    },
    () => nav.search,
    () => nav.search,
  );
  return React.useMemo(() => new URLSearchParams(s), [s]);
}

/** A minimal EventSource stand-in (jsdom has none): never emits, records closes. */
export class FakeEventSource {
  static instances: FakeEventSource[] = [];
  onmessage: unknown = null;
  onerror: unknown = null;
  closed = false;
  constructor(public url: string) {
    FakeEventSource.instances.push(this);
  }
  addEventListener() {}
  close() {
    this.closed = true;
  }
}
