import { describe, it, expect, afterEach, vi } from "vitest";
import { render, screen, cleanup, fireEvent, within } from "@testing-library/react";
import type { PrBriefRecord } from "@devdigest/shared";
import brief from "../../../../../../../../../../messages/en/brief.json";
import prReview from "../../../../../../../../../../messages/en/prReview.json";
import { StrictIntl } from "@/test/strict-intl";
import { sentinel, sentinelMessages, unlocalizedText } from "@/test/sentinel-intl";
import type { LatestVerdict } from "../../helpers";
import { BriefSummary } from "./BriefSummary";

// Plan 013 H1 (banner part), H5, H6, H7: the brief summary as the body of the PR's verdict banner (AC-51).
const RECORD: PrBriefRecord = {
  pr_id: "6f9c1d0e-2b3a-4c5d-8e7f-0a1b2c3d4e5f",
  head_sha: "abcdef0123456789abcdef0123456789abcdef01",
  stale: true,
  generated_at: "2026-12-05T10:00:00.000Z",
  provider: "openrouter",
  model: "deepseek/deepseek-v4-flash",
  summary: "Moves the config loading into one module.",
  risks: { risks: [] },
  review_focus: [],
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

const VERDICT: LatestVerdict = { verdict: "request_changes", score: 61, findingsCount: 3, blockers: 1 };

afterEach(cleanup);

function renderBanner(
  patch: Partial<PrBriefRecord> = {},
  props: { pending?: boolean; onRegenerate?: () => void; verdict?: LatestVerdict } = {},
  messages: Record<string, unknown> = { brief, prReview },
) {
  const onRegenerate = props.onRegenerate ?? vi.fn();
  const view = render(
    <StrictIntl messages={messages as never}>
      <div data-theme="dark">
        <BriefSummary
          brief={{ ...RECORD, ...patch }}
          pending={props.pending ?? false}
          onRegenerate={onRegenerate}
          verdict={props.verdict ?? VERDICT}
        />
      </div>
    </StrictIntl>,
  );
  return { onRegenerate, ...view };
}

/** The block that holds both the verdict label and the PR SCORE label: the banner. */
function bannerOf(label: HTMLElement, marker: HTMLElement): HTMLElement {
  let el: HTMLElement | null = label;
  while (el && !el.contains(marker)) el = el.parentElement;
  if (!el) throw new Error("the verdict label and the score label share no ancestor");
  return el;
}

describe("BriefSummary with a verdict (AC-51)", () => {
  it("one banner holds the verdict, the counts, the score, the brief summary, the refresh button and the AC-35 / AC-39 / AC-40 / AC-41 details", () => {
    const { onRegenerate } = renderBanner();
    const banner = within(bannerOf(screen.getByText("Request changes"), screen.getByText("PR SCORE")));

    expect(banner.getByText("3 findings · 1 blockers")).toBeInTheDocument();
    expect(banner.getByText("61")).toBeInTheDocument();
    // the brief's summary is the banner text
    expect(banner.getByText("Moves the config loading into one module.")).toBeInTheDocument();
    // AC-35: model, tokens, cost
    expect(banner.getByText(/deepseek-v4-flash/)).toBeInTheDocument();
    expect(banner.getByText("8.2K→1.3K")).toBeInTheDocument();
    expect(banner.getByText("$0.014")).toBeInTheDocument();
    // AC-40: stale badge with the first 7 characters of the head SHA
    expect(banner.getByText("Brief generated for an older commit abcdef0")).toBeInTheDocument();
    // AC-41: the sum of both dropped counts
    expect(banner.getByText("3 item(s) removed: file not in this PR or its blast radius")).toBeInTheDocument();
    // AC-39: the three input lists
    expect(banner.getByText("Missing inputs")).toBeInTheDocument();
    expect(banner.getByText(/intent.*not_computed/)).toBeInTheDocument();
    expect(banner.getByText("Specs used")).toBeInTheDocument();
    expect(banner.getByText(/specs\/a\.md/)).toHaveTextContent(/1,?200/);
    expect(banner.getByText("Specs skipped")).toBeInTheDocument();
    expect(banner.getByText(/specs\/b\.md/)).toHaveTextContent("over_budget");

    // the refresh button is part of the banner and fires once per click
    fireEvent.click(banner.getByRole("button", { name: "Regenerate brief" }));
    expect(onRegenerate).toHaveBeenCalledTimes(1);

    // not a second, plain summary card next to the banner
    expect(screen.getAllByText("Moves the config loading into one module.")).toHaveLength(1);
    expect(screen.queryByText("PR Brief")).not.toBeInTheDocument();
  });

  it("a fresh brief with nothing dropped or missing shows no stale badge, no removed note and no input lists in the banner", () => {
    renderBanner({ stale: false, dropped: { risks: 0, review_focus: 0 }, missing_inputs: [], specs_used: [], specs_skipped: [] });
    expect(screen.getByText("Request changes")).toBeInTheDocument();
    expect(screen.queryByText(/older commit/)).not.toBeInTheDocument();
    expect(screen.queryByText(/removed/)).not.toBeInTheDocument();
    expect(screen.queryByText("Missing inputs")).not.toBeInTheDocument();
    expect(screen.queryByText("Specs used")).not.toBeInTheDocument();
    expect(screen.queryByText("Specs skipped")).not.toBeInTheDocument();
  });

  it("each verdict shows its own label, and a review with no score shows no PR SCORE; 0 blockers still reads '· 0 blockers'", () => {
    renderBanner({}, { verdict: { verdict: "approve", score: 95, findingsCount: 0, blockers: 0 } });
    expect(screen.getByText("Approve")).toBeInTheDocument();
    expect(screen.getByText("0 findings · 0 blockers")).toBeInTheDocument();
    expect(screen.getByText("95")).toBeInTheDocument();
    cleanup();

    renderBanner({}, { verdict: { verdict: "comment", score: null, findingsCount: 2, blockers: 0 } });
    expect(screen.getByText("Comment")).toBeInTheDocument();
    expect(screen.getByText("2 findings · 0 blockers")).toBeInTheDocument();
    expect(screen.queryByText("PR SCORE")).not.toBeInTheDocument();
  });

  it("AC-33: while a generation is pending the summary and the details give way to a skeleton; the verdict and the score stay and the refresh button is disabled", () => {
    const { onRegenerate } = renderBanner({}, { pending: true });
    const banner = within(bannerOf(screen.getByText("Request changes"), screen.getByText("PR SCORE")));
    expect(banner.getByText("61")).toBeInTheDocument();
    expect(banner.getByLabelText("Generating the brief")).toBeInTheDocument();
    expect(screen.queryByText("Moves the config loading into one module.")).not.toBeInTheDocument();
    expect(screen.queryByText("$0.014")).not.toBeInTheDocument();
    expect(screen.queryByText("Missing inputs")).not.toBeInTheDocument();
    const button = banner.getByRole("button", { name: "Regenerate brief" });
    expect(button).toBeDisabled();
    fireEvent.click(button);
    expect(onRegenerate).not.toHaveBeenCalled();
  });

  it("NFR-4: the summary, the model id and a spec path in the banner are plain text, never HTML or Markdown", () => {
    const html = "<img src=x onerror=alert(1)>";
    renderBanner({
      summary: `${html} and **bold**`,
      model: `m-${html}`,
      specs_used: [{ path: `specs/${html}.md`, tokens: 5 }],
    });
    expect(screen.getByText(`${html} and **bold**`)).toBeInTheDocument();
    expect(screen.getByText(new RegExp(`specs/.*onerror=alert\\(1\\)`))).toBeInTheDocument();
    expect(document.querySelector("img")).toBeNull();
    expect(document.querySelector("strong")).toBeNull();
    expect(document.querySelector("[onerror]")).toBeNull();
  });

  it("NFR-8: the refresh button in the banner is a native, focusable button named 'Regenerate brief'; Enter is left to the browser and the click that follows fires once", () => {
    const { onRegenerate } = renderBanner();
    const button = screen.getByRole("button", { name: "Regenerate brief" });
    expect(button.tagName).toBe("BUTTON");
    expect(button).toBeEnabled();
    expect(button.tabIndex).toBeGreaterThanOrEqual(0);
    button.focus();
    expect(button).toHaveFocus();

    // jsdom does not turn Enter into a click; the component must not swallow it (fireEvent returns false when it did)
    // nor handle it itself (a browser would then activate twice)
    expect(fireEvent.keyDown(button, { key: "Enter", code: "Enter" })).toBe(true);
    expect(onRegenerate).not.toHaveBeenCalled();
    fireEvent.click(button);
    expect(onRegenerate).toHaveBeenCalledTimes(1);
  });
});

describe("BriefSummary banner strings (NFR-7)", () => {
  it("every text and accessible name of the banner comes from a message file, none is a literal in the JSX", () => {
    const { container } = renderBanner({}, {}, sentinelMessages({ brief, prReview }));
    // the labels are really the catalog's: the banner finds its own sentinels
    expect(screen.getByText(sentinel("prReview", "verdict.requestChanges"))).toBeInTheDocument();
    expect(screen.getByText(sentinel("prReview", "verdict.prScore"))).toBeInTheDocument();
    expect(screen.getByRole("button", { name: sentinel("brief", "summary.regenerateAria") })).toBeInTheDocument();
    expect(screen.getByText(sentinel("brief", "inputs.specsUsed"))).toBeInTheDocument();

    // what is left is model-written data: the summary, the model id, the numbers and the cost
    const literals = unlocalizedText(container, [
      RECORD.summary,
      `${RECORD.provider}/${RECORD.model}`,
      "$0.014",
      /^\d+$/,
    ]);
    expect(literals).toEqual([]);
  });

  it("the banner needs the prReview namespace as well as brief: a provider without it fails the render (strict provider)", () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      expect(() => renderBanner({}, {}, { brief })).toThrow();
      cleanup();
      expect(() => renderBanner({}, {}, { prReview })).toThrow();
    } finally {
      spy.mockRestore();
    }
  });
});
