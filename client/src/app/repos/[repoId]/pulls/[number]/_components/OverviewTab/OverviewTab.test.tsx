import { describe, it, expect, afterEach, beforeEach, vi } from "vitest";
import { render, screen, cleanup, fireEvent, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { BlastRadiusResponse, PrBriefRecord, PrIntentRecord } from "@devdigest/shared";
import brief from "../../../../../../../../messages/en/brief.json";
import prReview from "../../../../../../../../messages/en/prReview.json";
import blast from "../../../../../../../../messages/en/blast.json";
import { StrictIntl } from "@/test/strict-intl";

// Plan 011 H1-H3, H5, H11-H13, H15 (whole tab), H17: the Overview tab against a stubbed `fetch`
// (real hooks, so the number of GETs and POSTs is observable). Only next/navigation is mocked.
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/repos/r1/pulls/42",
  useSearchParams: () => new URLSearchParams(""),
}));

import { OverviewTab } from "./OverviewTab";

const PR_ID = "p1";
const SUMMARY = "Moves the config loading into one module.";

const BRIEF: PrBriefRecord = {
  pr_id: "6f9c1d0e-2b3a-4c5d-8e7f-0a1b2c3d4e5f",
  head_sha: "abcdef0123456789abcdef0123456789abcdef01",
  stale: false,
  generated_at: "2026-12-05T10:00:00.000Z",
  provider: "openrouter",
  model: "deepseek/deepseek-v4-flash",
  summary: SUMMARY,
  risks: {
    risks: [
      {
        kind: "behaviour",
        title: "Default port changed",
        explanation: "Clients on port 3000 stop connecting.",
        severity: "medium",
        file_refs: ["src/server.ts"],
      },
    ],
  },
  review_focus: [{ file: "src/config.ts", line: 12, reason: "the new default lives here" }],
  intent: null,
  blast: null,
  history: null,
  missing_inputs: [],
  specs_used: [],
  specs_skipped: [],
  dropped: { risks: 0, review_focus: 0 },
  tokens_in: 8200,
  tokens_out: 1300,
  cost_usd: 0.014,
};

const INTENT: PrIntentRecord = {
  pr_id: PR_ID,
  intent: "Centralise the config loading.",
  in_scope: ["loader"],
  out_of_scope: ["auth"],
  confidence: "high",
  missing_context: [],
  sources: [],
  head_sha: "sha-1",
  provider: "openrouter",
  model: "deepseek/deepseek-v4-flash",
  computed_at: "2026-12-05T10:00:00.000Z",
  stale: false,
};

const BLAST: BlastRadiusResponse = {
  changed_symbols: [],
  downstream: [],
  summary: "0 changed symbol(s)",
  counts: { symbols: 0, callers: 0, endpoints: 0, crons: 0 },
  degraded: false,
  reason: null,
  index_status: "full",
  blob_ref: "deadbeef",
  max_callers: 20,
  callers_truncated: false,
};

type Reply = { status?: number; body: unknown } | "network";
interface Routes {
  briefGet: () => Reply;
  briefPost: () => Reply | Promise<Reply>;
  intentGet: () => Reply;
}

const ok = (body: unknown): Reply => ({ body });
const fail = (status: number, code: string, message: string): Reply => ({ status, body: { error: { code, message } } });
const NOT_GENERATED = fail(404, "brief_not_generated", "no brief yet");

let calls: string[] = [];
let routes: Routes;

function setup(patch: Partial<Routes> = {}) {
  calls = [];
  routes = {
    briefGet: () => NOT_GENERATED,
    briefPost: () => ok(BRIEF),
    intentGet: () => ok(INTENT),
    ...patch,
  };
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string, init?: RequestInit) => {
      const url = String(input).replace(/^https?:\/\/[^/]+/, "");
      const method = init?.method ?? "GET";
      calls.push(`${method} ${url}`);
      let reply: Reply | Promise<Reply> = { status: 404, body: { error: { code: "not_found", message: "?" } } };
      if (url === `/pulls/${PR_ID}/brief`) reply = method === "POST" ? routes.briefPost() : routes.briefGet();
      else if (url === `/pulls/${PR_ID}/intent`) reply = routes.intentGet();
      else if (url === `/pulls/${PR_ID}/blast`) reply = ok(BLAST);
      const r = await reply;
      if (r === "network") throw new TypeError("Failed to fetch");
      return new Response(JSON.stringify(r.body), {
        status: r.status ?? 200,
        headers: { "content-type": "application/json" },
      });
    }),
  );
}

const count = (call: string) => calls.filter((c) => c === call).length;
const GET_BRIEF = `GET /pulls/${PR_ID}/brief`;
const POST_BRIEF = `POST /pulls/${PR_ID}/brief`;

function renderTab(prBody: string | null = "The PR description.") {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <StrictIntl messages={{ brief, prReview, blast }}>
        <div data-theme="dark">
          <OverviewTab prId={PR_ID} prBody={prBody} repoId="r1" repoFullName="acme/api" />
        </div>
      </StrictIntl>
    </QueryClientProvider>,
  );
}

/** Each element comes before the next one in the document. */
function expectOrder(...els: HTMLElement[]) {
  for (let i = 0; i + 1 < els.length; i++) {
    expect(els[i]!.compareDocumentPosition(els[i + 1]!) & Node.DOCUMENT_POSITION_FOLLOWING, `element ${i} before ${i + 1}`).toBeTruthy();
  }
}

beforeEach(() => {
  setup();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("OverviewTab — no brief yet", () => {
  it("AC-32 / NFR-7: a 404 brief_not_generated shows the PR Brief section with Generate brief above the cards, and no error state", async () => {
    renderTab();
    const generate = await screen.findByRole("button", { name: "Generate brief" });
    expect(screen.getByText("PR Brief")).toBeInTheDocument();
    expect(screen.getByText("No brief has been generated for this PR yet.")).toBeInTheDocument();

    // above the Intent and the Blast radius cards
    expectOrder(generate, await screen.findByText("Intent"), await screen.findByText("Blast radius"));

    // not an error: no alert, no Retry, no failure text; Risk areas and Review focus belong to a brief
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Retry" })).not.toBeInTheDocument();
    expect(screen.queryByText(/Could not/)).not.toBeInTheDocument();
    expect(screen.queryByText("Risk areas")).not.toBeInTheDocument();
    expect(screen.queryByText("Review focus — read these first")).not.toBeInTheDocument();
    // the tab never starts a generation by itself (AC-36)
    expect(count(GET_BRIEF)).toBe(1);
    expect(count(POST_BRIEF)).toBe(0);
    expect(screen.getByText("The PR description.")).toBeInTheDocument();
  });
});

describe("OverviewTab — generating", () => {
  it("AC-33: one click sends one POST; skeletons replace the summary, Risk areas and Review focus and the button is disabled until the answer", async () => {
    let finish!: (r: Reply) => void;
    setup({ briefPost: () => new Promise<Reply>((resolve) => (finish = resolve)) });
    renderTab();

    const generate = await screen.findByRole("button", { name: "Generate brief" });
    fireEvent.click(generate);

    await waitFor(() => expect(screen.getByLabelText("Generating the brief")).toBeInTheDocument());
    expect(screen.getByLabelText("Loading the risk areas")).toBeInTheDocument();
    expect(screen.getByLabelText("Loading the review focus")).toBeInTheDocument();
    const pendingButton = screen.getByRole("button", { name: "Generate brief" });
    expect(pendingButton).toBeDisabled();
    // a second click while it is pending sends nothing
    fireEvent.click(pendingButton);
    expect(count(POST_BRIEF)).toBe(1);

    finish(ok(BRIEF));
    expect(await screen.findByText(SUMMARY)).toBeInTheDocument();
    expect(screen.queryByLabelText("Generating the brief")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Loading the risk areas")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Loading the review focus")).not.toBeInTheDocument();
    expect(screen.getByText("Default port changed")).toBeInTheDocument();
    expect(count(POST_BRIEF)).toBe(1);
  });

  it("AC-33: the refresh button of a shown brief sends one POST and is disabled while it is pending; the old text gives way to skeletons", async () => {
    let finish!: (r: Reply) => void;
    setup({
      briefGet: () => ok(BRIEF),
      briefPost: () => new Promise<Reply>((resolve) => (finish = resolve)),
    });
    renderTab();

    fireEvent.click(await screen.findByRole("button", { name: "Regenerate brief" }));

    await waitFor(() => expect(screen.getByLabelText("Generating the brief")).toBeInTheDocument());
    expect(screen.getByLabelText("Loading the risk areas")).toBeInTheDocument();
    expect(screen.getByLabelText("Loading the review focus")).toBeInTheDocument();
    expect(screen.queryByText(SUMMARY)).not.toBeInTheDocument();
    const refresh = screen.getByRole("button", { name: "Regenerate brief" });
    expect(refresh).toBeDisabled();
    fireEvent.click(refresh);
    expect(count(POST_BRIEF)).toBe(1);

    finish(ok({ ...BRIEF, summary: "A second summary." }));
    expect(await screen.findByText("A second summary.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Regenerate brief" })).toBeEnabled();
  });
});

describe("OverviewTab — a stored brief", () => {
  it("AC-36: opening the tab shows the stored brief from one GET and sends no POST", async () => {
    setup({ briefGet: () => ok(BRIEF) });
    renderTab();
    expect(await screen.findByText(SUMMARY)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Generate brief" })).not.toBeInTheDocument();
    expect(count(GET_BRIEF)).toBe(1);
    expect(calls.filter((c) => c.startsWith("POST"))).toEqual([]);
  });

  it.each([
    ["the intent is computed", () => ok(INTENT), "“Centralise the config loading.”"],
    ["the intent GET answers 404", () => fail(404, "intent_not_computed", "not computed"), "Not computed yet."],
    ["the intent GET answers 500", () => fail(500, "internal_error", "boom"), "Could not load the PR intent."],
  ] as [string, () => Reply, string][])(
    "AC-34: layout order summary, Intent, Risk areas, Blast radius, Review focus, description — %s",
    async (_state, intentGet, intentText) => {
      setup({ briefGet: () => ok(BRIEF), intentGet });
      renderTab();

      const summary = await screen.findByText(SUMMARY);
      const refresh = screen.getByRole("button", { name: "Regenerate brief" });
      const intent = screen.getByText("Intent");
      const risks = screen.getByText("Risk areas");
      const blastTitle = await screen.findByText("Blast radius");
      const focus = screen.getByText("Review focus — read these first");
      const description = screen.getByText("The PR description.");

      // summary and its refresh button first; the left column (Intent, then Risk areas under it) before the right one (Blast radius)
      expectOrder(summary, intent, risks, blastTitle, focus, description);
      expectOrder(refresh, intent);
      // the brief blocks are there whatever the Intent card shows
      expect(screen.getByText("Default port changed")).toBeInTheDocument();
      expect(screen.getByText("src/config.ts:12 — the new default lives here")).toBeInTheDocument();
      // the Intent card keeps its own state, and the brief layout does not depend on it
      expect(await screen.findByText(intentText)).toBeInTheDocument();
    },
  );

  it("NFR-4: a summary of <img> and **bold** renders as literal text", async () => {
    const injected = "<img src=x onerror=alert(1)> and **bold**";
    setup({ briefGet: () => ok({ ...BRIEF, summary: injected }) });
    renderTab();
    expect(await screen.findByText(injected)).toBeInTheDocument();
    expect(document.querySelector("img")).toBeNull();
    expect(document.querySelector("strong")).toBeNull();
    expect(document.querySelector("[onerror]")).toBeNull();
  });
});

describe("OverviewTab — failures", () => {
  it("AC-42: a 409 brief_model_unconfigured shows the missing-key message and a link to the models settings, with no Retry", async () => {
    setup({ briefPost: () => fail(409, "brief_model_unconfigured", "no key for risk_brief") });
    renderTab();

    fireEvent.click(await screen.findByRole("button", { name: "Generate brief" }));

    expect(await screen.findByText("The Risk Brief model has no API key")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Open model settings" })).toHaveAttribute("href", "/settings/models");
    expect(screen.queryByRole("button", { name: "Retry" })).not.toBeInTheDocument();
    expect(screen.queryByText("Could not generate the brief.")).not.toBeInTheDocument();
    expect(count(POST_BRIEF)).toBe(1);
  });

  it.each([
    ["502 brief_failed", fail(502, "brief_failed", "the model timed out")],
    ["502 brief_bad_output", fail(502, "brief_bad_output", "the model answered with invalid JSON")],
    ["429 rate limit", fail(429, "rate_limited", "Too many requests")],
    ["500 internal_error", fail(500, "internal_error", "Something broke")],
  ] as [string, Reply][])(
    "AC-43: %s with a brief on screen keeps the brief, shows the message and Retry, and Retry sends the POST again",
    async (_name, failure) => {
      let posts = 0;
      setup({
        briefGet: () => ok(BRIEF),
        briefPost: () => (++posts === 1 ? failure : ok({ ...BRIEF, summary: "Fresh summary after the retry." })),
      });
      renderTab();

      fireEvent.click(await screen.findByRole("button", { name: "Regenerate brief" }));

      const message = (failure as { body: { error: { message: string } } }).body.error.message;
      expect(await screen.findByText("Could not generate the brief.")).toBeInTheDocument();
      expect(screen.getByText(message)).toBeInTheDocument();
      // the previous brief stays
      expect(screen.getByText(SUMMARY)).toBeInTheDocument();
      expect(screen.getByText("Default port changed")).toBeInTheDocument();
      expect(count(POST_BRIEF)).toBe(1);

      fireEvent.click(screen.getByRole("button", { name: "Retry" }));

      expect(await screen.findByText("Fresh summary after the retry.")).toBeInTheDocument();
      expect(count(POST_BRIEF)).toBe(2);
      expect(screen.queryByText("Could not generate the brief.")).not.toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Retry" })).not.toBeInTheDocument();
    },
  );

  it("AC-43: a network error with no brief yet shows the error and Retry, and the model's error text stays literal text (NFR-4)", async () => {
    let posts = 0;
    setup({ briefPost: () => (++posts === 1 ? "network" : fail(502, "brief_failed", "<img src=x onerror=alert(1)> **bold**")) });
    renderTab();

    fireEvent.click(await screen.findByRole("button", { name: "Generate brief" }));
    expect(await screen.findByText("Could not generate the brief.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Retry" })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByText("<img src=x onerror=alert(1)> **bold**")).toBeInTheDocument();
    expect(count(POST_BRIEF)).toBe(2);
    expect(document.querySelector("img")).toBeNull();
    expect(document.querySelector("strong")).toBeNull();
  });

  it("AC-44: a GET that fails with a 500 shows the error and Retry; Retry repeats the GET, not a POST", async () => {
    let gets = 0;
    setup({ briefGet: () => (++gets === 1 ? fail(500, "internal_error", "Something broke") : ok(BRIEF)) });
    renderTab();

    expect(await screen.findByText("Could not load the PR brief.")).toBeInTheDocument();
    expect(count(GET_BRIEF)).toBe(1);
    expect(screen.queryByRole("button", { name: "Generate brief" })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Retry" }));

    expect(await screen.findByText(SUMMARY)).toBeInTheDocument();
    expect(count(GET_BRIEF)).toBe(2);
    expect(count(POST_BRIEF)).toBe(0);
    expect(screen.queryByText("Could not load the PR brief.")).not.toBeInTheDocument();
  });
});
