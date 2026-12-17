/* Shared fixtures and a fetch router for the Export-to-CI UI tests (Plan 022).
   Every fixture is parsed with the client contract (C-4..C-9) when it is built, so a test cannot run
   on a shape the API would never send. The router answers may be a Promise (a held request) or a raw
   Response (the zip). */
import React from "react";
import { vi } from "vitest";
import { render } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { AbstractIntlMessages } from "next-intl";
import type { Agent, CiExport, CiInstallation, CiPreview, CiPreviewFile, CiRun, CiRunList } from "@devdigest/shared";
import {
  CiExport as ExportSchema,
  CiInstallation as InstallSchema,
  CiPreview as PreviewSchema,
  CiRun as RunSchema,
  CiRunList as RunListSchema,
} from "@/vendor/shared/contracts/eval-ci";
import ciMessages from "../../messages/en/ci.json";
import agentsMessages from "../../messages/en/agents.json";
import commonMessages from "../../messages/en/common.json";
import { ToastProvider } from "@/lib/toast";
import { StrictIntl } from "./strict-intl";

export const uid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
export const TS = "2026-12-17T10:05:00.000Z";
export const SHA = "0123456789abcdef0123456789abcdef01234567";

export function makeAgent(over: Partial<Agent> = {}): Agent {
  return {
    id: uid(1),
    name: "Agent One",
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
    ...over,
  } as Agent;
}

export function makeCiRun(over: Partial<CiRun> = {}): CiRun {
  return RunSchema.parse({
    id: uid(500),
    repo: "acme/web",
    pr_number: 12,
    agent_id: uid(1),
    agent: "Agent One",
    status: "succeeded",
    reason: null,
    verdict: "request_changes",
    findings_count: 3,
    cost_usd: 0.0123,
    duration_ms: 4200,
    ran_at: TS,
    github_url: "https://github.com/acme/web/actions/runs/1",
    commit_sha: SHA,
    model: "m1",
    agent_version: 5,
    runner_version: "1.0.0",
    ...over,
  });
}

export function makeRunList(runs: Partial<CiRun>[] | CiRun[] = [], errors: CiRunList["errors"] = []): CiRunList {
  return RunListSchema.parse({ runs: runs.map((r, i) => makeCiRun({ id: uid(600 + i), ...r })), errors });
}

export function makeInstallation(n: number, over: Partial<CiInstallation> = {}): CiInstallation {
  return InstallSchema.parse({
    id: uid(700 + n),
    agent_id: uid(1),
    repo_id: uid(10 + n),
    repo: `acme/repo-${n}`,
    slug: "agent-one",
    agent_version: 5,
    outdated: false,
    pr_url: `https://github.com/acme/repo-${n}/pull/${n}`,
    installed_at: TS,
    updated_at: TS,
    last_run: null,
    ...over,
  });
}

export function makeFile(over: Partial<CiPreviewFile> = {}): CiPreviewFile {
  return { path: ".github/workflows/devdigest-review.yml", contents: "name: generated\n", editable: true, size_bytes: 16, ...over };
}

/** The C-4 order: the workflow, the manifest, the runner. */
export function makePreview(over: Partial<CiPreview> = {}, workflow = "name: generated\n"): CiPreview {
  return PreviewSchema.parse({
    files: [
      makeFile({ contents: workflow }),
      makeFile({ path: ".devdigest/agents/agent-one.yaml", contents: "name: Agent One\n", editable: false, size_bytes: 16 }),
      makeFile({ path: ".devdigest/runner/index.js", contents: null, editable: false, size_bytes: 2048 }),
    ],
    reopened: false,
    post_as: "github_review",
    workflow_edited: false,
    ...over,
  });
}

export function makeExport(over: Partial<CiExport> = {}): CiExport {
  return ExportSchema.parse({
    result: "created",
    pr_url: "https://github.com/acme/repo-1/pull/9",
    installation: makeInstallation(1),
    ...over,
  });
}

export function makeRepo(n: number, name = `acme/repo-${n}`) {
  return { id: uid(10 + n), full_name: name };
}

export type Reply =
  | { status?: number; body?: unknown; pending?: boolean }
  | { raw: () => Response }
  | Promise<{ status?: number; body?: unknown }>;
export type Router = (req: { method: string; path: string; body: unknown }) => Reply | undefined;
export interface Call {
  method: string;
  path: string;
  body: unknown;
}

/** Stub global fetch with a router; returns the recorded calls. Undo with vi.unstubAllGlobals() in afterEach. */
export function stubCi(router: Router): Call[] {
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
      const r = await reply;
      if ("raw" in r) return r.raw();
      if ("pending" in r && r.pending) return new Promise<Response>(() => {});
      return new Response(JSON.stringify(r.body ?? {}), { status: r.status ?? 200 });
    }),
  );
  return calls;
}

export const errBody = (code: string, message: string) => ({ error: { code, message } });
export const calls_ = (calls: Call[], method: string, path: string) => calls.filter((c) => c.method === method && c.path === path);

/** A reply that settles when the test says so. */
export function hold() {
  let release!: (r: { status?: number; body?: unknown }) => void;
  const promise = new Promise<{ status?: number; body?: unknown }>((res) => (release = res));
  return { promise, release };
}

export const CI_MESSAGES: AbstractIntlMessages = {
  ci: ciMessages,
  agents: agentsMessages,
  common: commonMessages,
} as AbstractIntlMessages;

export function newClient() {
  return new QueryClient({ defaultOptions: { queries: { retry: false } } });
}

/** QueryClient + StrictIntl (a missing key throws, NFR-6) + ToastProvider. `strict` puts React.StrictMode at
    the root, as Next does: below the providers React 19 does not run the effects of the first mount twice. */
export function renderCi(ui: React.ReactElement, client: QueryClient = newClient(), { strict = false } = {}) {
  const wrap = (node: React.ReactElement) => {
    const tree = (
      <QueryClientProvider client={client}>
        <StrictIntl messages={CI_MESSAGES}>
          <ToastProvider>{node}</ToastProvider>
        </StrictIntl>
      </QueryClientProvider>
    );
    return strict ? <React.StrictMode>{tree}</React.StrictMode> : tree;
  };
  const view = render(wrap(ui));
  return { ...view, client, rerenderCi: (n: React.ReactElement) => view.rerender(wrap(n)) };
}

export const XSS = "<img src=x onerror=alert(1)>";
