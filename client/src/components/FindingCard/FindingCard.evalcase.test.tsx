// Covers:
// - AC-51: an accepted or dismissed expanded card shows "Turn into eval case" with the decision's title; an open card has no button
// - AC-52: a click sends exactly one GET of the draft and opens the modal with a loading state until the draft arrives
// - NFR-5: the card and the modal render under StrictIntl without a missing key
import { describe, it, expect, afterEach, vi } from "vitest";
import { screen, fireEvent, cleanup } from "@testing-library/react";
import type { FindingRecord } from "@devdigest/shared";
import { FindingCard } from "./FindingCard";
import { renderEval, stubApi } from "@/test/eval-fixtures";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const FINDING: FindingRecord = {
  id: "f1",
  severity: "CRITICAL",
  category: "security",
  title: "Hardcoded Stripe secret key",
  file: "src/config.ts",
  start_line: 11,
  end_line: 11,
  rationale: "A key is committed.",
  suggestion: null,
  confidence: 0.95,
  kind: "finding",
  trifecta_components: null,
  evidence: null,
  review_id: "r1",
  accepted_at: null,
  dismissed_at: null,
};

const NAME = { name: "Turn into eval case" };

describe("FindingCard turn into eval case", () => {
  it("AC-51 accepted finding: button titled for a must-find case", () => {
    renderEval(<FindingCard f={{ ...FINDING, accepted_at: "2026-12-10T10:00:00Z" }} defaultExpanded />);
    expect(screen.getByRole("button", NAME)).toHaveAttribute("title", "Create a 'must find' eval case from this finding");
  });

  it("AC-51 dismissed finding: button titled for a must-NOT-comment case", () => {
    renderEval(<FindingCard f={{ ...FINDING, dismissed_at: "2026-12-10T10:00:00Z" }} defaultExpanded />);
    expect(screen.getByRole("button", NAME)).toHaveAttribute(
      "title",
      "Create a 'must NOT comment' eval case from this dismissal",
    );
  });

  it("AC-51 open finding: no button", () => {
    renderEval(<FindingCard f={FINDING} defaultExpanded />);
    expect(screen.getByRole("button", { name: "Dismiss" })).toBeInTheDocument();
    expect(screen.queryByRole("button", NAME)).toBeNull();
  });

  it("AC-52 click -> one draft GET and a modal in its loading state", async () => {
    const calls = stubApi(() => ({ pending: true }));
    renderEval(<FindingCard f={{ ...FINDING, accepted_at: "2026-12-10T10:00:00Z" }} defaultExpanded />);
    fireEvent.click(screen.getByRole("button", NAME));
    expect(await screen.findByRole("dialog")).toBeInTheDocument();
    expect(screen.getByText("Eval case")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
    expect(calls).toEqual([{ method: "GET", path: "/findings/f1/eval-case-draft", body: undefined }]);
  });
});
