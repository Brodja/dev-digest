import React from "react";
import { describe, it, expect, afterEach, vi } from "vitest";
import { render, screen, cleanup, fireEvent, within } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import type { FindingActionKind, FindingRecord, PrFile } from "@devdigest/shared";
import shell from "../../../../messages/en/shell.json";
import type { DiffFindingsApi } from "../findings";
import { FileCard } from "./FileCard";

afterEach(cleanup);

const PATCH = "@@ -1,2 +1,3 @@\n context line\n+added line\n tail line";
const FILE: PrFile = { path: "src/a.ts", additions: 1, deletions: 0, patch: PATCH };

const finding = (id: string, start_line: number, severity: FindingRecord["severity"]): FindingRecord => ({
  id,
  review_id: "r",
  severity,
  category: "bug",
  title: `title-${id}`,
  file: "src/a.ts",
  start_line,
  end_line: start_line,
  rationale: "why",
  confidence: 0.9,
  accepted_at: null,
  dismissed_at: null,
});

function Card({ finding: f, onAction }: { finding: FindingRecord; onAction(a: FindingActionKind): void; pending: boolean }) {
  return (
    <div data-testid={`card-${f.id}`}>
      {f.title}
      <button onClick={() => onAction("accept")}>Accept</button>
    </div>
  );
}

function api(over: Partial<DiffFindingsApi> = {}): DiffFindingsApi {
  return {
    byPath: new Map([
      ["src/a.ts", [finding("in", 2, "CRITICAL"), finding("out", 99, "WARNING")]],
    ]),
    show: true,
    pendingId: null,
    Card,
    onAction: vi.fn(),
    ...over,
  };
}

const renderCard = (findings?: DiffFindingsApi) =>
  render(
    <NextIntlClientProvider locale="en" messages={{ shell }}>
      <FileCard file={FILE} findings={findings} />
    </NextIntlClientProvider>,
  );

describe("FileCard / CodeLine findings", () => {
  it("renders the card under its RIGHT line with the blocker label, and Accept calls the action", () => {
    const a = api();
    renderCard(a);

    const row = screen.getByText("added line").closest("div[style]")!.parentElement!;
    const card = within(row).getByTestId("card-in");
    expect(card).toHaveTextContent("title-in");
    expect(within(row).getByText("blocker")).toBeInTheDocument();
    // the other lines carry no card
    expect(screen.getAllByTestId(/^card-in$/)).toHaveLength(1);

    fireEvent.click(within(card).getByRole("button", { name: "Accept" }));
    expect(a.onAction).toHaveBeenCalledWith(expect.objectContaining({ id: "in" }), "accept");
  });

  it("puts a finding outside the patch into the out-of-patch block, with its own Accept", () => {
    const a = api();
    renderCard(a);

    expect(screen.getByText("1 finding(s) outside the changed lines")).toBeInTheDocument();
    const out = screen.getByTestId("card-out");
    expect(out).toHaveTextContent("title-out");
    fireEvent.click(within(out).getByRole("button", { name: "Accept" }));
    expect(a.onAction).toHaveBeenCalledWith(expect.objectContaining({ id: "out" }), "accept");
  });

  it("show=false keeps the severity dot but hides cards, labels and the out-of-patch block", () => {
    renderCard(api({ show: false }));
    expect(screen.getByRole("img", { name: "Has findings" })).toBeInTheDocument();
    expect(screen.queryByTestId("card-in")).not.toBeInTheDocument();
    expect(screen.queryByTestId("card-out")).not.toBeInTheDocument();
    expect(screen.queryByText("blocker")).not.toBeInTheDocument();
    expect(screen.queryByText(/outside the changed lines/)).not.toBeInTheDocument();
  });

  it("without a findings api nothing changes: no dot, no cards", () => {
    renderCard(undefined);
    expect(screen.getByText("added line")).toBeInTheDocument();
    expect(screen.queryByRole("img", { name: "Has findings" })).not.toBeInTheDocument();
    expect(screen.queryByText("blocker")).not.toBeInTheDocument();
  });

  it("labels WARNING as warning and SUGGESTION as suggestion", () => {
    const { unmount } = renderCard(
      api({ byPath: new Map([["src/a.ts", [finding("w", 1, "WARNING")]]]) }),
    );
    expect(screen.getByText("warning")).toBeInTheDocument();
    unmount();
    renderCard(api({ byPath: new Map([["src/a.ts", [finding("s", 3, "SUGGESTION")]]]) }));
    expect(screen.getByText("suggestion")).toBeInTheDocument();
  });
});
