/* Shared fixtures and a fetch router for the eval UI tests (Plan 016).
   Every fixture is parsed with the client contract (C-1...C-10) when it is built,
   so a test cannot run on a shape the API would never send. */
import React from "react";
import { vi } from "vitest";
import { render } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { AbstractIntlMessages } from "next-intl";
import type {
  EvalCaseDraft,
  EvalCaseRecord,
  EvalDashboard,
  EvalDashboardAgent,
  EvalRunDetail,
  EvalRunRecord,
  AgentListItem,
} from "@devdigest/shared";
import {
  EvalCaseDraft as DraftSchema,
  EvalCaseRecord as CaseSchema,
  EvalRunDetail as DetailSchema,
  EvalDashboard as DashboardSchema,
  EvalDashboardAgent as DashAgentSchema,
  EvalRunRecord as RunSchema,
} from "@/vendor/shared/contracts/eval";
import evalMessages from "../../messages/en/eval.json";
import prReviewMessages from "../../messages/en/prReview.json";
import agentsMessages from "../../messages/en/agents.json";
import commonMessages from "../../messages/en/common.json";
import { ToastProvider } from "@/lib/toast";
import { StrictIntl } from "./strict-intl";

export const uid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const TS = "2026-12-10T10:00:00.000Z";

export const DIFF = [
  "diff --git a/src/a.ts b/src/a.ts",
  "--- a/src/a.ts",
  "+++ b/src/a.ts",
  "@@ -1,2 +10,3 @@",
  " ctx",
  "-removed line",
  "+added line",
  "+second added",
].join("\n");

export function makeCase(over: Partial<EvalCaseRecord> = {}): EvalCaseRecord {
  return CaseSchema.parse({
    id: uid(100),
    owner_kind: "agent",
    owner_id: uid(1),
    name: "case one",
    kind: "must_find",
    input_diff: DIFF,
    input_meta: { title: "PR title", body: "PR body" },
    expected_output: [
      { file: "src/a.ts", start_line: 11, end_line: 12, severity: "WARNING", category: "bug", title: "T" },
    ],
    source_finding_id: uid(200),
    last_result: null,
    created_at: TS,
    updated_at: TS,
    ...over,
  });
}

export function lastResult(over: Partial<NonNullable<EvalCaseRecord["last_result"]>> = {}) {
  return {
    run_id: uid(300),
    ran_at: TS,
    status: "pass" as const,
    expected_count: 1,
    got_count: 1,
    duration_ms: 1500,
    cost_usd: 0.0123,
    error: null,
    ...over,
  };
}

export function makeDraft(over: Partial<EvalCaseDraft> = {}): EvalCaseDraft {
  return DraftSchema.parse({
    source_finding_id: uid(200),
    agent_id: uid(1),
    kind: "must_find",
    name: "draft name",
    input_diff: DIFF,
    input_meta: { title: "PR title", body: "PR body" },
    expected_output: [
      { file: "src/a.ts", start_line: 11, end_line: 12, severity: "WARNING", category: "bug", title: "Found it" },
    ],
    existing_cases: [],
    ...over,
  });
}

export function makeRun(over: Partial<EvalRunRecord> = {}): EvalRunRecord {
  return RunSchema.parse({
    id: uid(400),
    agent_id: uid(1),
    agent_name: "Agent One",
    status: "done",
    ran_at: TS,
    finished_at: TS,
    agent_version: 1,
    provider: "openrouter",
    model: "m1",
    dataset_version: 1,
    cases_total: 5,
    cases_done: 5,
    cases_passed: 3,
    cases_failed: 2,
    cases_errored: 0,
    recall: 0.5,
    precision: 0.5,
    grounding_pass_rate: 1,
    must_find_total: 4,
    must_find_matched: 2,
    true_positives: 2,
    false_positives: 2,
    candidate_findings: 4,
    invalid_citations: 0,
    tokens_in: 1,
    tokens_out: 1,
    cost_usd: 0.23,
    duration_ms: 1000,
    error: null,
    ...over,
  });
}

export function makeDetail(over: Partial<EvalRunDetail> = {}): EvalRunDetail {
  return DetailSchema.parse({
    ...makeRun(),
    system_prompt: "You are a reviewer.",
    strategy: "single-pass",
    skills: [],
    results: [],
    ...over,
  });
}

/** C-15, parsed with the client contract. */
export function makeDashAgent(n: number, name: string, over: Partial<EvalDashboardAgent> = {}): EvalDashboardAgent {
  return DashAgentSchema.parse({
    agent_id: uid(n),
    name,
    provider: "openrouter",
    model: "m1",
    cases_total: 3,
    latest_run: null,
    active_run: null,
    recall_series: [],
    ...over,
  });
}

/** C-14, parsed with the client contract. */
export function makeDashboard(over: Partial<EvalDashboard> = {}): EvalDashboard {
  return DashboardSchema.parse({ agents: [], recent_runs: [], ...over });
}

export function makeAgent(n: number, name: string): AgentListItem {
  return {
    id: uid(n),
    name,
    description: "d",
    provider: "openrouter",
    model: "m1",
    system_prompt: "p",
    output_schema: null,
    strategy: "single-pass",
    ci_fail_on: "critical",
    repo_intel: true,
    enabled: true,
    version: 1,
    skill_count: 0,
  } as AgentListItem;
}

export interface Reply {
  status?: number;
  body?: unknown;
  /** Never settles: the request stays pending. */
  pending?: boolean;
}
export type Router = (req: { method: string; path: string; body: unknown }) => Reply | undefined;

export interface Call {
  method: string;
  path: string;
  body: unknown;
}

/** Stub global fetch with a router; returns the recorded calls. Undo with vi.unstubAllGlobals() in afterEach. */
export function stubApi(router: Router): Call[] {
  const calls: Call[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const path = String(url).replace(/^https?:\/\/[^/]+/, "");
      const method = init?.method ?? "GET";
      const body = init?.body ? JSON.parse(String(init.body)) : undefined;
      calls.push({ method, path, body });
      const reply = router({ method, path, body });
      if (!reply) return new Response(JSON.stringify({ error: { code: "x", message: `no route ${method} ${path}` } }), { status: 404 });
      if (reply.pending) return new Promise<Response>(() => {});
      return new Response(JSON.stringify(reply.body ?? {}), { status: reply.status ?? 200 });
    }),
  );
  return calls;
}

export const errBody = (code: string, message: string) => ({ error: { code, message } });

export const ALL_MESSAGES: AbstractIntlMessages = {
  eval: evalMessages,
  prReview: prReviewMessages,
  agents: agentsMessages,
  common: commonMessages,
} as AbstractIntlMessages;

export function newClient() {
  return new QueryClient({ defaultOptions: { queries: { retry: false } } });
}

/** Render under QueryClient + StrictIntl (a missing key throws, NFR-5) + ToastProvider. */
export function renderEval(ui: React.ReactElement, client: QueryClient = newClient()) {
  const wrap = (node: React.ReactElement) => (
    <QueryClientProvider client={client}>
      <StrictIntl messages={ALL_MESSAGES}>
        <ToastProvider>{node}</ToastProvider>
      </StrictIntl>
    </QueryClientProvider>
  );
  const view = render(wrap(ui));
  return { ...view, client, rerenderEval: (n: React.ReactElement) => view.rerender(wrap(n)) };
}

export function queryWrapper(client: QueryClient = newClient()) {
  return function W({ children }: { children: React.ReactNode }) {
    return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  };
}
