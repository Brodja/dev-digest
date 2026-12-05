import { describe, it, expect, afterEach, beforeEach, vi } from "vitest";
import { render, screen, cleanup, fireEvent, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { BlastRadiusResponse, FindingRecord, PrBriefRecord, PrIntentRecord, ReviewRecord } from "@devdigest/shared";
import brief from "../../../../../../../../messages/en/brief.json";
import prReview from "../../../../../../../../messages/en/prReview.json";
import blast from "../../../../../../../../messages/en/blast.json";
import { StrictIntl } from "@/test/strict-intl";
import { sentinel, sentinelMessages, unlocalizedText } from "@/test/sentinel-intl";

// Plan 013 H1, H2, H5, H6, H7 (AC-51, AC-52, NFR-4, NFR-7, NFR-8): the top of the PR Brief section with the PR's
// latest review, against a stubbed `fetch` (real hooks) that also answers GET /pulls/p1/reviews.
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/repos/r1/pulls/42",
  useSearchParams: () => new URLSearchParams(""),
}));

import { OverviewTab } from "./OverviewTab";

const PR_ID = "p1";
const SUMMARY = "Moves the config loading into one module.";
const REVIEW_SUMMARY = "The review's own summary.";

const BRIEF: PrBriefRecord = {
  pr_id: "6f9c1d0e-2b3a-4c5d-8e7f-0a1b2c3d4e5f",
  head_sha: "abcdef0123456789abcdef0123456789abcdef01",
  stale: true,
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
  missing_inputs: [{ input: "intent", reason: "not_computed" }],
  specs_used: [{ path: "specs/a.md", tokens: 1200 }],
  specs_skipped: [{ path: "specs/b.md", reason: "over_budget" }],
  dropped: { risks: 1, review_focus: 2 },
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

const finding = (id: string, severity: FindingRecord["severity"], dismissed_at: string | null = null): FindingRecord => ({
  id,
  severity,
  category: "bug",
  title: `Finding ${id}`,
  file: "src/a.ts",
  start_line: 1,
  end_line: 2,
  rationale: "why",
  suggestion: null,
  confidence: 0.9,
  kind: "finding",
  review_id: "rev-1",
  accepted_at: null,
  dismissed_at,
});

/** request_changes, 61, 3 findings of which 1 is an undismissed CRITICAL (a dismissed CRITICAL is no blocker). */
const review = (patch: Partial<ReviewRecord> = {}): ReviewRecord => ({
  id: "rev-1",
  pr_id: PR_ID,
  agent_id: "agent-1",
  run_id: "run-1",
  agent_name: "General Reviewer",
  kind: "review",
  verdict: "request_changes",
  summary: REVIEW_SUMMARY,
  score: 61,
  model: "m",
  grounding: null,
  created_at: "2026-12-05T11:00:00.000Z",
  findings: [finding("f1", "CRITICAL"), finding("f2", "CRITICAL", "2026-12-05T11:30:00.000Z"), finding("f3", "WARNING")],
  ...patch,
});

type Reply = { status?: number; body: unknown } | "network";
interface Routes {
  briefGet: () => Reply;
  briefPost: () => Reply | Promise<Reply>;
  reviewsGet: () => Reply | Promise<Reply>;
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
    reviewsGet: () => ok([]),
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
      else if (url === `/pulls/${PR_ID}/reviews`) reply = routes.reviewsGet();
      else if (url === `/pulls/${PR_ID}/intent`) reply = ok(INTENT);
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
const POST_BRIEF = `POST /pulls/${PR_ID}/brief`;

function renderTab(messages: Record<string, unknown> = { brief, prReview, blast }) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <StrictIntl messages={messages as never}>
        <div data-theme="dark">
          <OverviewTab prId={PR_ID} prBody="The PR description." repoId="r1" repoFullName="acme/api" />
        </div>
      </StrictIntl>
    </QueryClientProvider>,
  );
}

/** The block that holds both the verdict label and the PR SCORE label: the banner. */
function bannerOf(label: HTMLElement, marker: HTMLElement): HTMLElement {
  let el: HTMLElement | null = label;
  while (el && !el.contains(marker)) el = el.parentElement;
  if (!el) throw new Error("the verdict label and the score label share no ancestor");
  return el;
}

async function findBanner() {
  const label = await screen.findByText("Request changes");
  return within(bannerOf(label, screen.getByText("PR SCORE")));
}

const VERDICT_LABELS = ["Request changes", "Approve", "Comment"];

beforeEach(() => {
  setup();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("OverviewTab — a review exists, with a brief (AC-51)", () => {
  it("shows the latest review's verdict, counts and score with the brief summary as its text; the refresh button and the details are inside the banner", async () => {
    setup({ briefGet: () => ok(BRIEF), reviewsGet: () => ok([review()]) });
    renderTab();

    const banner = await findBanner();
    expect(banner.getByText("3 findings · 1 blockers")).toBeInTheDocument();
    expect(banner.getByText("61")).toBeInTheDocument();
    expect(banner.getByText(SUMMARY)).toBeInTheDocument();
    expect(banner.getByRole("button", { name: "Regenerate brief" })).toBeInTheDocument();
    // AC-35 model, tokens, cost · AC-40 stale · AC-41 dropped · AC-39 input lists
    expect(banner.getByText(/deepseek-v4-flash/)).toBeInTheDocument();
    expect(banner.getByText("8.2K→1.3K")).toBeInTheDocument();
    expect(banner.getByText("$0.014")).toBeInTheDocument();
    expect(banner.getByText("Brief generated for an older commit abcdef0")).toBeInTheDocument();
    expect(banner.getByText("3 item(s) removed: file not in this PR or its blast radius")).toBeInTheDocument();
    expect(banner.getByText(/intent.*not_computed/)).toBeInTheDocument();
    expect(banner.getByText(/specs\/a\.md/)).toHaveTextContent(/1,?200/);
    expect(banner.getByText(/specs\/b\.md/)).toHaveTextContent("over_budget");

    // the review's own summary is not the banner text; the banner sits above the Intent card and holds nothing of the cards
    expect(screen.queryByText(REVIEW_SUMMARY)).not.toBeInTheDocument();
    const intent = await screen.findByText("Intent");
    expect(banner.queryByText("Intent")).not.toBeInTheDocument();
    expect(screen.getByText("Request changes").compareDocumentPosition(intent) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // the refresh button is the only brief button: no second one outside the banner
    expect(screen.getAllByRole("button", { name: "Regenerate brief" })).toHaveLength(1);
    expect(screen.queryByRole("button", { name: "Generate brief" })).not.toBeInTheDocument();
  });

  it.each([
    ["a WARNING and a dismissed CRITICAL are no blockers", [finding("f1", "WARNING"), finding("f2", "CRITICAL", "2026-12-05T09:00:00.000Z")], "2 findings · 0 blockers"],
    ["a review with no findings", [], "0 findings · 0 blockers"],
  ] as [string, FindingRecord[], string][])("0 blockers still reads '· 0 blockers' in the brief banner — %s", async (_name, findings, text) => {
    setup({ briefGet: () => ok(BRIEF), reviewsGet: () => ok([review({ verdict: "approve", score: 95, findings })]) });
    renderTab();
    expect(await screen.findByText("Approve")).toBeInTheDocument();
    expect(screen.getByText(text)).toBeInTheDocument();
    expect(screen.getByText("95")).toBeInTheDocument();
  });

  it("the newest review wins: an older request_changes does not show next to a newer approve", async () => {
    const newest = review({ id: "rev-2", verdict: "approve", score: 95, findings: [], created_at: "2026-12-05T12:00:00.000Z" });
    const older = review({ id: "rev-1", created_at: "2026-12-05T10:00:00.000Z" });
    setup({ briefGet: () => ok(BRIEF), reviewsGet: () => ok([newest, older]) });
    renderTab();

    expect(await screen.findByText("Approve")).toBeInTheDocument();
    expect(screen.getByText("95")).toBeInTheDocument();
    expect(screen.getByText("0 findings · 0 blockers")).toBeInTheDocument();
    expect(screen.queryByText("Request changes")).not.toBeInTheDocument();
    expect(screen.queryByText("61")).not.toBeInTheDocument();
    expect(screen.queryByText(/^3 findings/)).not.toBeInTheDocument();
  });

  it("a failed generation keeps the banner with the old summary and shows the error and Retry (AC-43)", async () => {
    let posts = 0;
    setup({
      briefGet: () => ok(BRIEF),
      reviewsGet: () => ok([review()]),
      briefPost: () => (++posts === 1 ? fail(502, "brief_failed", "the model timed out") : ok({ ...BRIEF, summary: "Fresh summary." })),
    });
    renderTab();

    fireEvent.click((await findBanner()).getByRole("button", { name: "Regenerate brief" }));

    expect(await screen.findByText("Could not generate the brief.")).toBeInTheDocument();
    expect(screen.getByText("the model timed out")).toBeInTheDocument();
    expect((await findBanner()).getByText(SUMMARY)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByText("Fresh summary.")).toBeInTheDocument();
    expect(count(POST_BRIEF)).toBe(2);
    expect(screen.queryByText("Could not generate the brief.")).not.toBeInTheDocument();
    expect((await findBanner()).getByText("61")).toBeInTheDocument();
  });
});

describe("OverviewTab — a review exists, no brief yet (AC-51)", () => {
  it("shows the verdict, the score and the Generate brief button in the banner; one click sends one POST and the summary joins the banner", async () => {
    let finish!: (r: Reply) => void;
    setup({ reviewsGet: () => ok([review()]), briefPost: () => new Promise<Reply>((resolve) => (finish = resolve)) });
    renderTab();

    const banner = await findBanner();
    expect(banner.getByText("3 findings · 1 blockers")).toBeInTheDocument();
    expect(banner.getByText("61")).toBeInTheDocument();
    const generate = banner.getByRole("button", { name: "Generate brief" });
    expect(screen.queryByRole("button", { name: "Regenerate brief" })).not.toBeInTheDocument();
    expect(screen.queryByText(REVIEW_SUMMARY)).not.toBeInTheDocument();
    // no brief: Risk areas and Review focus belong to a brief and stay away
    expect(screen.queryByText("Risk areas")).not.toBeInTheDocument();

    fireEvent.click(generate);
    // pending: the verdict stays, a skeleton stands in for the text, the button is disabled and a second click sends nothing
    await waitFor(() => expect(screen.getByLabelText("Generating the brief")).toBeInTheDocument());
    const pendingBanner = await findBanner();
    expect(pendingBanner.getByText("61")).toBeInTheDocument();
    expect(pendingBanner.getByLabelText("Generating the brief")).toBeInTheDocument();
    const pendingButton = pendingBanner.getByRole("button", { name: "Generate brief" });
    expect(pendingButton).toBeDisabled();
    fireEvent.click(pendingButton);
    expect(count(POST_BRIEF)).toBe(1);

    finish(ok(BRIEF));
    expect(await screen.findByText(SUMMARY)).toBeInTheDocument();
    const filled = await findBanner();
    expect(filled.getByText(SUMMARY)).toBeInTheDocument();
    expect(filled.getByText("61")).toBeInTheDocument();
    expect(filled.getByRole("button", { name: "Regenerate brief" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Generate brief" })).not.toBeInTheDocument();
    expect(count(POST_BRIEF)).toBe(1);
  });

  it("a failed generation shows the error and Retry inside the banner, and Retry sends the POST again (AC-43)", async () => {
    let posts = 0;
    setup({
      reviewsGet: () => ok([review()]),
      briefPost: () => (++posts === 1 ? fail(502, "brief_failed", "the model timed out") : ok(BRIEF)),
    });
    renderTab();

    fireEvent.click((await findBanner()).getByRole("button", { name: "Generate brief" }));

    const banner = await findBanner();
    expect(await banner.findByText("Could not generate the brief.")).toBeInTheDocument();
    expect(banner.getByText("the model timed out")).toBeInTheDocument();
    expect(banner.getByText("61")).toBeInTheDocument();

    fireEvent.click(banner.getByRole("button", { name: "Retry" }));
    expect(await screen.findByText(SUMMARY)).toBeInTheDocument();
    expect(count(POST_BRIEF)).toBe(2);
  });

  it("a missing API key for the brief model shows its message and the settings link inside the banner (AC-42)", async () => {
    setup({ reviewsGet: () => ok([review()]), briefPost: () => fail(409, "brief_model_unconfigured", "no key") });
    renderTab();

    fireEvent.click((await findBanner()).getByRole("button", { name: "Generate brief" }));

    const banner = await findBanner();
    expect(await banner.findByText("The Risk Brief model has no API key")).toBeInTheDocument();
    expect(banner.getByRole("link", { name: "Open model settings" })).toHaveAttribute("href", "/settings/models");
  });
});

describe("OverviewTab — no review (AC-52, EC-27)", () => {
  it.each([
    ["an empty reviews list", () => ok([])],
    ["a reviews GET that fails with a 500", () => fail(500, "internal_error", "Something broke")],
    ["a reviews GET that fails with a network error", () => "network" as Reply],
  ] as [string, () => Reply][])("%s with a brief: the summary block of AC-34, with no verdict label, no PR SCORE and no extra error text", async (_name, reviewsGet) => {
    setup({ briefGet: () => ok(BRIEF), reviewsGet });
    renderTab();

    expect(await screen.findByText(SUMMARY)).toBeInTheDocument();
    expect(screen.getByText("PR Brief")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Regenerate brief" })).toBeInTheDocument();
    for (const label of VERDICT_LABELS) expect(screen.queryByText(label)).not.toBeInTheDocument();
    expect(screen.queryByText("PR SCORE")).not.toBeInTheDocument();
    expect(screen.queryByText(/findings ·|\d+ findings/)).not.toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.queryByText(/Could not/)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Retry" })).not.toBeInTheDocument();
  });

  it.each([
    ["an empty reviews list", () => ok([])],
    ["a reviews GET that fails with a 500", () => fail(500, "internal_error", "Something broke")],
  ] as [string, () => Reply][])("%s with no brief: the PR Brief card with Generate brief, no verdict, no score and no error", async (_name, reviewsGet) => {
    setup({ reviewsGet });
    renderTab();

    expect(await screen.findByRole("button", { name: "Generate brief" })).toBeInTheDocument();
    expect(screen.getByText("PR Brief")).toBeInTheDocument();
    expect(screen.getByText("No brief has been generated for this PR yet.")).toBeInTheDocument();
    for (const label of VERDICT_LABELS) expect(screen.queryByText(label)).not.toBeInTheDocument();
    expect(screen.queryByText("PR SCORE")).not.toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.queryByText(/Could not/)).not.toBeInTheDocument();
  });

  it("while the reviews are loading the top block shows the loading skeleton, not the brief; the banner comes when they arrive", async () => {
    let release!: (r: Reply) => void;
    setup({ briefGet: () => ok(BRIEF), reviewsGet: () => new Promise<Reply>((resolve) => (release = resolve)) });
    renderTab();

    expect(await screen.findByLabelText("Loading the brief")).toBeInTheDocument();
    // the brief itself is already there, but it waits for the reviews: no summary card first, no button yet
    await waitFor(() => expect(calls).toContain(`GET /pulls/${PR_ID}/brief`));
    await screen.findByText("Intent");
    expect(screen.getByLabelText("Loading the brief")).toBeInTheDocument();
    expect(screen.queryByText(SUMMARY)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Generate brief" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Regenerate brief" })).not.toBeInTheDocument();
    for (const label of VERDICT_LABELS) expect(screen.queryByText(label)).not.toBeInTheDocument();

    release(ok([review()]));
    const banner = await findBanner();
    expect(banner.getByText(SUMMARY)).toBeInTheDocument();
    expect(screen.queryByLabelText("Loading the brief")).not.toBeInTheDocument();
  });
});

describe("OverviewTab — the banner text is plain text (NFR-4)", () => {
  it("a summary of <img> and **bold** in the brief banner renders as literal text", async () => {
    const injected = "<img src=x onerror=alert(1)> and **bold**";
    setup({ briefGet: () => ok({ ...BRIEF, summary: injected }), reviewsGet: () => ok([review()]) });
    renderTab();

    expect((await findBanner()).getByText(injected)).toBeInTheDocument();
    expect(document.querySelector("img")).toBeNull();
    expect(document.querySelector("strong")).toBeNull();
    expect(document.querySelector("[onerror]")).toBeNull();
  });
});

describe("OverviewTab — the banner strings (NFR-7)", () => {
  it("the verdict banner of a PR with no brief, in its first state and after a failed generation, takes every string from the message files", async () => {
    setup({ reviewsGet: () => ok([review()]), briefPost: () => fail(502, "brief_failed", "the model timed out") });
    renderTab(sentinelMessages({ brief, prReview, blast }));

    const label = await screen.findByText(sentinel("prReview", "verdict.requestChanges"));
    const bannerEl = () => bannerOf(screen.getByText(sentinel("prReview", "verdict.requestChanges")), screen.getByText(sentinel("prReview", "verdict.prScore")));
    expect(label).toBeInTheDocument();
    expect(unlocalizedText(bannerEl(), [/^\d+$/])).toEqual([]);

    fireEvent.click(within(bannerEl()).getByRole("button", { name: sentinel("brief", "status.generate") }));
    await within(bannerEl()).findByText(sentinel("brief", "status.generateFailed"));
    expect(within(bannerEl()).getByRole("button", { name: sentinel("brief", "status.retry") })).toBeInTheDocument();
    // the only text that is not a message: the server's own error message and the score
    expect(unlocalizedText(bannerEl(), [/^\d+$/, "the model timed out"])).toEqual([]);
  });

  it("the verdict banner of a PR with a brief, with the stale, dropped and input details, takes every string from the message files", async () => {
    setup({ briefGet: () => ok(BRIEF), reviewsGet: () => ok([review()]) });
    renderTab(sentinelMessages({ brief, prReview, blast }));

    const label = await screen.findByText(sentinel("prReview", "verdict.requestChanges"));
    const banner = bannerOf(label, screen.getByText(sentinel("prReview", "verdict.prScore")));
    expect(within(banner).getByRole("button", { name: sentinel("brief", "summary.regenerateAria") })).toBeInTheDocument();
    expect(within(banner).getByText(sentinel("brief", "inputs.missing"))).toBeInTheDocument();
    expect(unlocalizedText(banner, [SUMMARY, `${BRIEF.provider}/${BRIEF.model}`, "$0.014", /^\d+$/])).toEqual([]);
  });
});
