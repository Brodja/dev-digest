import { describe, it, expect, afterEach } from "vitest";
import { render, screen, cleanup, fireEvent } from "@testing-library/react";
import { StrictRunsIntl } from "@/test/strict-intl";
import { ProjectContextBlock } from "./ProjectContextBlock";

/**
 * Plan 008 H13 (AC-48, EC-11), H20 (NFR-7) — the "Project context — attached specs
 * (untrusted)" block of Prompt assembly. Rendered under a provider that throws on any
 * i18n error, so a missing message key fails the test.
 */
const FULL_TEXT = [
  "## Project context",
  '<untrusted source="specs/auth.md">',
  "Tokens must expire in 15 minutes.",
  "</untrusted>",
  '<untrusted source="docs/guide/setup.md">',
  "Run `pnpm install` first.",
  "</untrusted>",
].join("\n");

afterEach(cleanup);

function mount(props: { tokens?: number | null; calls: number }) {
  return render(
    <StrictRunsIntl>
      <ProjectContextBlock text={FULL_TEXT} {...props} />
    </StrictRunsIntl>,
  );
}

const sentText = () =>
  screen.queryByText((_content, el) => el?.tagName === "PRE" && el.textContent === FULL_TEXT);

describe("ProjectContextBlock", () => {
  it("AC-48 / EC-11: label, total tokens, per-call note for 3 calls; full text only after expand", () => {
    mount({ tokens: 1325, calls: 3 });

    expect(screen.getByText("Project context — attached specs (untrusted)")).toBeInTheDocument();
    expect(screen.getByText("1,325 tokens")).toBeInTheDocument();
    expect(screen.getByText("sent with each of 3 calls")).toBeInTheDocument();

    // collapsed: the text sent is not on screen yet
    expect(sentText()).not.toBeInTheDocument();
    fireEvent.click(screen.getByText("Project context — attached specs (untrusted)"));
    expect(sentText()).toBeInTheDocument();
  });

  it("AC-48: a single-call run shows the tokens but no per-call note", () => {
    mount({ tokens: 400, calls: 1 });
    expect(screen.getByText("400 tokens")).toBeInTheDocument();
    expect(screen.queryByText(/sent with each of/)).not.toBeInTheDocument();
  });

  it("AC-48: a run with no recorded tokens (old trace) shows the block without a number", () => {
    mount({ calls: 1 });
    expect(screen.getByText("Project context — attached specs (untrusted)")).toBeInTheDocument();
    expect(screen.queryByText(/tokens$/)).not.toBeInTheDocument();
    cleanup();
    mount({ tokens: null, calls: 1 });
    expect(screen.getByText("Project context — attached specs (untrusted)")).toBeInTheDocument();
    expect(screen.queryByText(/tokens$/)).not.toBeInTheDocument();
  });
});
