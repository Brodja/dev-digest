import { describe, it, expect, afterEach, beforeEach, vi } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { AgentContextList, ContextDocument, ContextListing, InheritedDoc } from "@devdigest/shared";
import agentsMessages from "../../../../../../../../messages/en/agents.json";
import contextMessages from "../../../../../../../../messages/en/context.json";
import { ToastProvider } from "@/lib/toast";

vi.mock("@/lib/repo-context", () => ({
  useActiveRepo: () => ({ activeRepo: { id: "r1", full_name: "acme/payments-api" } }),
}));

import { ContextTab } from "./ContextTab";

const AGENT_ID = "11111111-1111-4111-8111-111111111111";
const SKILL_ID = "33333333-3333-4333-8333-333333333333";
const doc = (path: string, tokens: number): ContextDocument => ({
  path,
  type: "specs",
  tokens,
  size_bytes: 5,
  used_by: [],
});
const listing: ContextListing = {
  repo_id: "22222222-2222-4222-8222-222222222222",
  roots: ["**/specs/**/*.md"],
  clone_available: true,
  synced_at: null,
  total_files: 3,
  total_tokens: 0,
  truncated: false,
  documents: [doc("specs/a.md", 40), doc("specs/b.md", 50), doc("specs/c.md", 60)],
};
const inh = (path: string): InheritedDoc => ({ path, skill_id: SKILL_ID, skill_name: "sk" });

let ctx: { paths: string[]; inherited: InheritedDoc[] };
let intlErrors: string[] = [];

const fetchStub = async (url: string) => {
  const path = String(url).replace(/^https?:\/\/[^/]+/, "");
  const body: unknown =
    path === `/agents/${AGENT_ID}/context`
      ? ({ agent_id: AGENT_ID, ...ctx, budget_tokens: 100000 } satisfies AgentContextList)
      : path === "/repos/r1/context"
        ? listing
        : { error: { code: "x", message: `unexpected ${path}` } };
  return new Response(JSON.stringify(body), { status: path === "/repos/r1/context" || path.endsWith("/context") ? 200 : 500 });
};

function mount() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  return render(
    <NextIntlClientProvider
      locale="en"
      messages={{ agents: agentsMessages, context: contextMessages }}
      onError={(e) => intlErrors.push(e.message)}
      getMessageFallback={({ namespace, key }) => {
        intlErrors.push(`fallback ${namespace}.${key}`);
        return `MISSING:${namespace}.${key}`;
      }}
    >
      <QueryClientProvider client={qc}>
        <ToastProvider>
          <ContextTab agentId={AGENT_ID} />
        </ToastProvider>
      </QueryClientProvider>
    </NextIntlClientProvider>,
  );
}

beforeEach(() => {
  intlErrors = [];
  vi.stubGlobal("fetch", fetchStub);
});
afterEach(() => {
  expect(intlErrors).toEqual([]);
  cleanup();
  vi.unstubAllGlobals();
});

describe("agent ContextTab inherited row (AC-56, AC-29)", () => {
  it("3 inherited (1 own, 1 not in repo) -> '+1 document from skills' with its tokens; footer counts it", async () => {
    ctx = { paths: ["specs/a.md"], inherited: [inh("specs/a.md"), inh("specs/b.md"), inh("specs/gone.md")] };
    mount();
    expect(await screen.findByText("+1 document from skills · 50 tokens")).toBeInTheDocument();
    expect(screen.getByText("≈ 90 tokens")).toBeInTheDocument();
  });

  it("K = 0 still renders '+0 documents from skills · 0 tokens'", async () => {
    ctx = { paths: ["specs/a.md"], inherited: [] };
    mount();
    expect(await screen.findByText("+0 documents from skills · 0 tokens")).toBeInTheDocument();
    expect(screen.getByText("≈ 40 tokens")).toBeInTheDocument();
  });
});
