import { describe, it, expect, afterEach } from "vitest";
import { render, screen, cleanup, within } from "@testing-library/react";
import prReview from "../../../../../../../../messages/en/prReview.json";
import { StrictIntl } from "@/test/strict-intl";
import { VerdictBanner } from "./VerdictBanner";

// Plan 013 H1 / H2 (banner part): the VerdictBanner as the brief's banner (AC-51) and as it stays on the Agent runs tab.
afterEach(cleanup);

function renderBanner(props: Partial<React.ComponentProps<typeof VerdictBanner>> = {}) {
  return render(
    <StrictIntl messages={{ prReview }}>
      <VerdictBanner verdict="request_changes" summary="A summary." score={61} findingsCount={3} blockers={1} {...props} />
    </StrictIntl>,
  );
}

describe("VerdictBanner — blockers count", () => {
  it("by default a banner with 0 blockers names only the findings: the Agent runs tab is unchanged", () => {
    renderBanner({ findingsCount: 2, blockers: 0 });
    expect(screen.getByText("2 findings")).toBeInTheDocument();
    expect(screen.queryByText(/blockers/)).not.toBeInTheDocument();
  });

  it("with blockers it names both counts, with or without showZeroBlockers", () => {
    renderBanner({ findingsCount: 3, blockers: 1 });
    expect(screen.getByText("3 findings · 1 blockers")).toBeInTheDocument();
    cleanup();
    renderBanner({ findingsCount: 3, blockers: 1, showZeroBlockers: true });
    expect(screen.getByText("3 findings · 1 blockers")).toBeInTheDocument();
  });

  it("showZeroBlockers writes '· 0 blockers' too (the brief banner always shows both counts)", () => {
    renderBanner({ findingsCount: 3, blockers: 0, showZeroBlockers: true });
    expect(screen.getByText("3 findings · 0 blockers")).toBeInTheDocument();
    cleanup();
    renderBanner({ verdict: "approve", findingsCount: 0, blockers: 0, showZeroBlockers: true });
    expect(screen.getByText("0 findings · 0 blockers")).toBeInTheDocument();
  });
});

describe("VerdictBanner — slots and score", () => {
  it("shows the verdict, the score and its label; a null score shows neither the ring nor PR SCORE", () => {
    renderBanner();
    expect(screen.getByText("Request changes")).toBeInTheDocument();
    expect(screen.getByText("61")).toBeInTheDocument();
    expect(screen.getByText("PR SCORE")).toBeInTheDocument();
    cleanup();
    renderBanner({ score: null });
    expect(screen.getByText("Request changes")).toBeInTheDocument();
    expect(screen.queryByText("PR SCORE")).not.toBeInTheDocument();
    expect(screen.queryByText("61")).not.toBeInTheDocument();
  });

  it("the summary is the text under the title, a null summary leaves no text, and children and actions render inside the banner", () => {
    const { container } = renderBanner({
      actions: <button type="button">Do it</button>,
      children: <span>Details below the summary</span>,
    });
    const banner = within(container);
    const summary = banner.getByText("A summary.");
    expect(banner.getByRole("button", { name: "Do it" })).toBeInTheDocument();
    const details = banner.getByText("Details below the summary");
    expect(summary.compareDocumentPosition(details) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // the score column holds neither of them
    expect(screen.getByText("PR SCORE").parentElement?.contains(details)).toBe(false);
    cleanup();

    renderBanner({ summary: null });
    expect(screen.queryByText("A summary.")).not.toBeInTheDocument();
    expect(screen.getByText("Request changes")).toBeInTheDocument();
  });

  it("a summary with HTML or Markdown is plain text (NFR-4)", () => {
    const injected = "<img src=x onerror=alert(1)> **bold**";
    const { container } = renderBanner({ summary: injected });
    expect(screen.getByText(injected)).toBeInTheDocument();
    expect(container.querySelector("img")).toBeNull();
    expect(container.querySelector("strong")).toBeNull();
  });
});
