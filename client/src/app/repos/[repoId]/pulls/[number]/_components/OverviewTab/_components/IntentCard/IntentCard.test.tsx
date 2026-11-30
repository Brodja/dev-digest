import { describe, it, expect, afterEach, beforeEach, vi } from "vitest";
import { render, screen, cleanup, fireEvent } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import type { PrIntentRecord } from "@devdigest/shared";
import messages from "../../../../../../../../../../messages/en/prReview.json";
import { ApiError } from "@/lib/api";

// Plan 002 H11/H12 (client): IntentCard states. The data hooks are mocked at the lib/hooks boundary.
interface QueryState {
  data?: PrIntentRecord;
  isLoading?: boolean;
  error?: unknown;
}
let query: QueryState = {};
const refetch = vi.fn();
const mutate = vi.fn();
let recomputePending = false;

vi.mock("@/lib/hooks/intent", () => ({
  usePrIntent: () => ({ data: query.data, isLoading: !!query.isLoading, error: query.error ?? null, refetch }),
  useRecomputeIntent: () => ({ mutate, isPending: recomputePending }),
}));

import { IntentCard } from "./IntentCard";

const RECORD: PrIntentRecord = {
  pr_id: "p1",
  intent: "Add rate limiting to the public API.",
  in_scope: ["rate limiter middleware", "429 responses"],
  out_of_scope: ["auth refactor"],
  confidence: "high",
  missing_context: [],
  sources: [
    { kind: "title", ref: "title", status: "used", reason: null, chars: 10, tokens: 3 },
    { kind: "repo_file", ref: "docs/plan.md", status: "used", reason: null, chars: 100, tokens: 20 },
    { kind: "url", ref: "https://example.com/spec", status: "unavailable", reason: "blocked_host", chars: 0, tokens: 0 },
  ],
  head_sha: "sha-1",
  provider: "openrouter",
  model: "deepseek/deepseek-v4-flash",
  computed_at: "2026-11-30T10:00:00.000Z",
  stale: false,
};

beforeEach(() => {
  query = {};
  recomputePending = false;
  refetch.mockReset();
  mutate.mockReset();
});
afterEach(cleanup);

function renderCard() {
  return render(
    <NextIntlClientProvider locale="en" messages={{ prReview: messages }}>
      <div data-theme="dark">
        <IntentCard prId="p1" />
      </div>
    </NextIntlClientProvider>,
  );
}

describe("IntentCard", () => {
  it("success: quoted summary, both scope lists, model label, source chips; no confidence/stale markers when high and fresh", () => {
    query = { data: RECORD };
    renderCard();
    expect(screen.getByText("“Add rate limiting to the public API.”")).toBeInTheDocument();
    expect(screen.getByText("In scope")).toBeInTheDocument();
    expect(screen.getByText("Out of scope")).toBeInTheDocument();
    expect(screen.getByText("rate limiter middleware")).toBeInTheDocument();
    expect(screen.getByText("429 responses")).toBeInTheDocument();
    expect(screen.getByText("auth refactor")).toBeInTheDocument();
    expect(screen.getByText("openrouter/deepseek/deepseek-v4-flash")).toBeInTheDocument();
    // chips live under the collapsed "Sources (N)" toggle
    expect(screen.queryByText("File docs/plan.md · used")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Sources/ }));
    expect(screen.getByText("File docs/plan.md · used")).toBeInTheDocument();
    expect(screen.getByText("URL https://example.com/spec · unavailable")).toBeInTheDocument();
    // title/body/file_list are implicit, not chips
    expect(screen.queryByText(/^title/)).not.toBeInTheDocument();
    expect(screen.queryByText(/confidence/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Stale/)).not.toBeInTheDocument();
    expect(screen.queryByText("Missing context:")).not.toBeInTheDocument();
  });

  it("Sources toggle: closed by default, aria-expanded false→true, aria-controls points at the panel; model, confidence and stale stay visible without opening", () => {
    query = { data: { ...RECORD, confidence: "medium", stale: true } };
    renderCard();
    const toggle = screen.getByRole("button", { name: /Sources/ });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(screen.getByText("openrouter/deepseek/deepseek-v4-flash")).toBeInTheDocument();
    expect(screen.getByText("Medium confidence")).toBeInTheDocument();
    expect(screen.getByText(/Stale — the PR changed/)).toBeInTheDocument();
    const panelId = toggle.getAttribute("aria-controls");
    expect(panelId).toBeTruthy();
    const panel = document.getElementById(panelId!)!;
    expect(panel).not.toBeVisible();

    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(document.getElementById(panelId!)).toBeVisible();
    expect(screen.getByText("File docs/plan.md · used")).toBeInTheDocument();
    // the always-visible markers did not move into the panel
    expect(screen.getByText("Medium confidence")).toBeInTheDocument();

    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByText("File docs/plan.md · used")).not.toBeInTheDocument();
  });

  it("an empty scope list shows a dash", () => {
    query = { data: { ...RECORD, out_of_scope: [] } };
    renderCard();
    expect(screen.getByText("—")).toBeInTheDocument();
  });

  it("low confidence shows the marker and the missing-context list; medium shows its own marker", () => {
    query = { data: { ...RECORD, confidence: "low", missing_context: ["No PR description", "url https://x.test/a: blocked_host"] } };
    renderCard();
    expect(screen.getByText("Low confidence")).toBeInTheDocument();
    expect(screen.queryByText("Missing context:")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Sources/ }));
    expect(screen.getByText("Missing context:")).toBeInTheDocument();
    expect(screen.getByText("No PR description")).toBeInTheDocument();
    expect(screen.getByText("url https://x.test/a: blocked_host")).toBeInTheDocument();
    cleanup();

    query = { data: { ...RECORD, confidence: "medium" } };
    renderCard();
    expect(screen.getByText("Medium confidence")).toBeInTheDocument();
  });

  it("stale intent shows the stale marker", () => {
    query = { data: { ...RECORD, stale: true } };
    renderCard();
    expect(screen.getByText(/Stale — the PR changed/)).toBeInTheDocument();
  });

  it("loading: skeleton, no content", () => {
    query = { isLoading: true };
    renderCard();
    expect(screen.getByLabelText("Loading the PR intent")).toBeInTheDocument();
    expect(screen.queryByText("In scope")).not.toBeInTheDocument();
  });

  it("not computed (404 intent_not_computed): message and a Compute button that starts the POST", () => {
    query = { error: new ApiError("nope", 404, "intent_not_computed") };
    renderCard();
    expect(screen.getByText("Not computed yet.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Compute" }));
    expect(mutate).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("button", { name: "Retry" })).not.toBeInTheDocument();
  });

  it("model unconfigured (409): inline message and a link to /settings/models", () => {
    query = { error: new ApiError("no key", 409, "intent_model_unconfigured") };
    renderCard();
    expect(screen.getByText("No API key for the intent model.")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Open model settings" })).toHaveAttribute("href", "/settings/models");
  });

  it("other error: inline message and Retry re-reads (refetch), it does not recompute", () => {
    query = { error: new ApiError("bad gateway", 502, "intent_failed") };
    renderCard();
    expect(screen.getByText("Could not load the PR intent.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(refetch).toHaveBeenCalledTimes(1);
    expect(mutate).not.toHaveBeenCalled();
  });

  it("Recompute (header button) starts the POST and is busy while pending", () => {
    query = { data: RECORD };
    renderCard();
    fireEvent.click(screen.getByRole("button", { name: "Recompute the PR intent" }));
    expect(mutate).toHaveBeenCalledTimes(1);
    cleanup();

    recomputePending = true;
    renderCard();
    const btn = screen.getByRole("button", { name: "Recompute the PR intent" });
    expect(btn).toBeDisabled();
    fireEvent.click(btn);
    // a pending request must not start another one
    expect(mutate).toHaveBeenCalledTimes(1);
  });
});
