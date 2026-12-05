import { describe, it, expect, afterEach, vi } from "vitest";
import { render, screen, cleanup, fireEvent } from "@testing-library/react";
import type { PrBriefRecord } from "@devdigest/shared";
import brief from "../../../../../../../../../../messages/en/brief.json";
import { StrictIntl } from "@/test/strict-intl";
import { BriefSummary } from "./BriefSummary";

// Plan 011 H4, H8, H9, H10, H15 (summary part), H17, H18 (refresh button): the summary block of a brief.
const RECORD: PrBriefRecord = {
  pr_id: "6f9c1d0e-2b3a-4c5d-8e7f-0a1b2c3d4e5f",
  head_sha: "abcdef0123456789abcdef0123456789abcdef01",
  stale: false,
  generated_at: "2026-12-05T10:00:00.000Z",
  provider: "openrouter",
  model: "deepseek/deepseek-v4-flash",
  summary: "Moves the config loading into one module.",
  risks: { risks: [] },
  review_focus: [],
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

afterEach(cleanup);

function renderSummary(patch: Partial<PrBriefRecord> = {}, props: { pending?: boolean; onRegenerate?: () => void } = {}) {
  const onRegenerate = props.onRegenerate ?? vi.fn();
  render(
    <StrictIntl messages={{ brief }}>
      <div data-theme="dark">
        <BriefSummary brief={{ ...RECORD, ...patch }} pending={props.pending ?? false} onRegenerate={onRegenerate} />
      </div>
    </StrictIntl>,
  );
  return onRegenerate;
}

describe("BriefSummary", () => {
  it("AC-35: shows the model, the tokens in→out and the cost; an unknown cost reads —", () => {
    renderSummary();
    expect(screen.getByText("Moves the config loading into one module.")).toBeInTheDocument();
    expect(screen.getByText(/deepseek-v4-flash/)).toBeInTheDocument();
    expect(screen.getByText("8.2K→1.3K")).toBeInTheDocument();
    expect(screen.getByText("$0.014")).toBeInTheDocument();
    expect(screen.queryByText("—")).not.toBeInTheDocument();

    cleanup();
    renderSummary({ cost_usd: null });
    expect(screen.getByText("—")).toBeInTheDocument();
    expect(screen.queryByText("$0.014")).not.toBeInTheDocument();
    expect(screen.getByText("8.2K→1.3K")).toBeInTheDocument();
  });

  it("AC-39: lists the missing inputs with their reasons, the specs used with tokens and the specs skipped with reasons", () => {
    renderSummary({
      missing_inputs: [
        { input: "intent", reason: "not_computed" },
        { input: "blast", reason: "flag_off" },
      ],
      specs_used: [{ path: "specs/a.md", tokens: 1200 }],
      specs_skipped: [{ path: "specs/b.md", reason: "over_budget" }],
    });
    expect(screen.getByText(/intent.*not_computed/)).toBeInTheDocument();
    expect(screen.getByText(/blast.*flag_off/)).toBeInTheDocument();
    expect(screen.getByText(/specs\/a\.md/)).toHaveTextContent(/1,?200/);
    expect(screen.getByText(/specs\/b\.md/)).toHaveTextContent("over_budget");
    // the three lists have their own labels
    expect(screen.getByText("Missing inputs")).toBeInTheDocument();
    expect(screen.getByText("Specs used")).toBeInTheDocument();
    expect(screen.getByText("Specs skipped")).toBeInTheDocument();

    // nothing missing, used or skipped: no list at all
    cleanup();
    renderSummary();
    expect(screen.queryByText("Missing inputs")).not.toBeInTheDocument();
    expect(screen.queryByText("Specs used")).not.toBeInTheDocument();
    expect(screen.queryByText("Specs skipped")).not.toBeInTheDocument();
  });

  it("AC-40: a stale brief names the first 7 characters of its head SHA; a fresh one shows no such text", () => {
    renderSummary({ stale: true });
    expect(screen.getByText("Brief generated for an older commit abcdef0")).toBeInTheDocument();

    cleanup();
    renderSummary({ stale: false });
    expect(screen.queryByText(/older commit/)).not.toBeInTheDocument();
  });

  it("AC-41: dropped {1, 2} shows the sum of both counts; {0, 0} shows no note", () => {
    renderSummary({ dropped: { risks: 1, review_focus: 2 } });
    expect(screen.getByText("3 item(s) removed: file not in this PR or its blast radius")).toBeInTheDocument();

    cleanup();
    renderSummary({ dropped: { risks: 0, review_focus: 0 } });
    expect(screen.queryByText(/removed/)).not.toBeInTheDocument();

    // EC-17: everything dropped still reports the sum
    cleanup();
    renderSummary({ dropped: { risks: 6, review_focus: 8 } });
    expect(screen.getByText("14 item(s) removed: file not in this PR or its blast radius")).toBeInTheDocument();
  });

  it("NFR-4: the summary, the model id and a spec path are plain text, never HTML or Markdown", () => {
    const html = "<img src=x onerror=alert(1)>";
    renderSummary({
      summary: `${html} and **bold**`,
      specs_used: [{ path: `specs/${html}.md`, tokens: 5 }],
    });
    expect(screen.getByText(`${html} and **bold**`)).toBeInTheDocument();
    expect(screen.getByText(new RegExp(`specs/.*onerror=alert\\(1\\)`))).toBeInTheDocument();
    expect(document.querySelector("img")).toBeNull();
    expect(document.querySelector("strong")).toBeNull();
    expect(document.querySelector("[onerror]")).toBeNull();
  });

  it("AC-33: while a generation is pending the summary is replaced by a skeleton and the refresh button is disabled", () => {
    const onRegenerate = renderSummary({ stale: true }, { pending: true });
    expect(screen.getByLabelText("Generating the brief")).toBeInTheDocument();
    expect(screen.queryByText("Moves the config loading into one module.")).not.toBeInTheDocument();
    expect(screen.queryByText("$0.014")).not.toBeInTheDocument();
    const button = screen.getByRole("button", { name: "Regenerate brief" });
    expect(button).toBeDisabled();
    fireEvent.click(button);
    expect(onRegenerate).not.toHaveBeenCalled();
  });

  it("NFR-8: the refresh button is a native, focusable button named \"Regenerate brief\" that fires once per click", () => {
    const onRegenerate = renderSummary();
    const button = screen.getByRole("button", { name: "Regenerate brief" });
    // a native <button> is what makes Enter and Space activate it in a browser (jsdom does not turn a key into a click)
    expect(button.tagName).toBe("BUTTON");
    expect(button).toBeEnabled();
    button.focus();
    expect(button).toHaveFocus();
    fireEvent.click(button);
    expect(onRegenerate).toHaveBeenCalledTimes(1);
  });
});
