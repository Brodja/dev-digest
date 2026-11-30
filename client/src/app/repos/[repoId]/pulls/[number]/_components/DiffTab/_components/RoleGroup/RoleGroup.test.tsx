import React from "react";
import { describe, it, expect, afterEach, vi } from "vitest";
import { render, screen, cleanup, fireEvent } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import type { PrFile, SmartDiffRole } from "@devdigest/shared";
import shell from "../../../../../../../../../../messages/en/shell.json";
import prReview from "../../../../../../../../../../messages/en/prReview.json";
import type { DiffCommentApi, DiffFindingsApi } from "@/components/diff-viewer";
import { RoleGroup } from "./RoleGroup";

afterEach(cleanup);

const file = (path: string): PrFile => ({ path, additions: 1, deletions: 0, patch: null });
const commenting = { comments: [], showComments: false, canComment: false } as unknown as DiffCommentApi;
const findings: DiffFindingsApi = {
  byPath: new Map(),
  show: false,
  pendingId: null,
  Card: () => null,
  onAction: vi.fn(),
};

function renderGroup(role: SmartDiffRole, files: PrFile[], reviewRan = false, findingFiles = 0) {
  return render(
    <NextIntlClientProvider locale="en" messages={{ shell, prReview }}>
      <RoleGroup
        role={role}
        files={files}
        reviewRan={reviewRan}
        findingFiles={findingFiles}
        commenting={commenting}
        findings={findings}
      />
    </NextIntlClientProvider>,
  );
}

describe("RoleGroup", () => {
  it("core starts open; docs and boilerplate start collapsed and expand on header click", () => {
    renderGroup("core", [file("src/a.ts")]);
    expect(screen.getByText("src/a.ts")).toBeInTheDocument();
    expect(screen.getByText("1 file")).toBeInTheDocument();
    cleanup();

    for (const [role, label, path] of [
      ["docs", "Docs", "README.md"],
      ["boilerplate", "Boilerplate", "pnpm-lock.yaml"],
    ] as const) {
      renderGroup(role, [file(path)]);
      expect(screen.queryByText(path)).not.toBeInTheDocument();
      fireEvent.click(screen.getByText(label));
      expect(screen.getByText(path)).toBeInTheDocument();
      fireEvent.click(screen.getByText(label));
      expect(screen.queryByText(path)).not.toBeInTheDocument();
      cleanup();
    }
  });

  it("an empty group shows `0 files` and is not expandable", () => {
    renderGroup("tests", []);
    expect(screen.getByText("0 files")).toBeInTheDocument();
    const header = screen.getByText("Tests").closest("div")!;
    expect(header).not.toHaveAttribute("aria-expanded");
    fireEvent.click(screen.getByText("Tests"));
    expect(screen.queryByText("No changed files.")).not.toBeInTheDocument();
  });

  it("an empty docs group stays closed and unexpandable too", () => {
    renderGroup("docs", []);
    expect(screen.getByText("0 files")).toBeInTheDocument();
    fireEvent.click(screen.getByText("Docs"));
    expect(screen.getByText("Docs").closest("div")).not.toHaveAttribute("aria-expanded");
  });

  it("shows `● N` only once a review ran", () => {
    renderGroup("core", [file("a.ts"), file("b.ts")], true, 2);
    expect(screen.getByText("● 2")).toBeInTheDocument();
    cleanup();
    renderGroup("core", [file("a.ts"), file("b.ts")], false, 2);
    expect(screen.queryByText(/●/)).not.toBeInTheDocument();
  });

  it("pluralises the file count and the findings tooltip", () => {
    renderGroup("core", [file("a.ts"), file("b.ts")], true, 1);
    expect(screen.getByText("2 files")).toBeInTheDocument();
    expect(screen.getByText("● 1")).toHaveAttribute("title", "1 file with findings");
    cleanup();
    renderGroup("core", [file("a.ts"), file("b.ts")], true, 2);
    expect(screen.getByText("● 2")).toHaveAttribute("title", "2 files with findings");
  });

  it("shows no `●` marker when a review ran but no file has findings", () => {
    renderGroup("core", [file("a.ts"), file("b.ts")], true, 0);
    expect(screen.queryByText(/●/)).not.toBeInTheDocument();
  });
});
