import React from "react";
import { describe, it, expect, afterEach, vi } from "vitest";
import { render, screen, cleanup, fireEvent } from "@testing-library/react";
import type { PrFile, SmartDiffRole } from "@devdigest/shared";
import shell from "../../../../../../../../../../messages/en/shell.json";
import prReview from "../../../../../../../../../../messages/en/prReview.json";
import brief from "../../../../../../../../../../messages/en/brief.json";
import type { DiffCommentApi, DiffFindingsApi } from "@/components/diff-viewer";
import { StrictIntl } from "@/test/strict-intl";
import type { FocusTarget } from "../../helpers";
import { RoleGroup } from "./RoleGroup";

// Plan 012 H12 (group part): the group that holds the focused file opens, also when the page is
// loaded again with the same URL (a fresh mount).
afterEach(cleanup);

// 250 changed lines: the file card starts closed unless it is focused.
const file = (path: string): PrFile => ({ path, additions: 250, deletions: 0, patch: "@@ -1,1 +1,1 @@\n+only line" });
const commenting = { comments: [], showComments: false, canComment: false } as unknown as DiffCommentApi;
const findings: DiffFindingsApi = {
  byPath: new Map(),
  show: false,
  pendingId: null,
  Card: () => null,
  onAction: vi.fn(),
};

function tree(role: SmartDiffRole, files: PrFile[], focus?: FocusTarget) {
  return (
    <StrictIntl messages={{ shell, prReview, brief }}>
      <RoleGroup
        role={role}
        files={files}
        reviewRan={false}
        findingFiles={0}
        commenting={commenting}
        findings={findings}
        focus={focus}
      />
    </StrictIntl>
  );
}

describe("RoleGroup deep link (focus)", () => {
  it("AC-46: a collapsed group holding the focused file opens on mount, with its card open; the same on a reload", () => {
    const files = [file("pnpm-lock.yaml"), file("yarn.lock")];

    // control: no focus -> the boilerplate group is closed
    const first = render(tree("boilerplate", files));
    expect(screen.queryByText("pnpm-lock.yaml")).not.toBeInTheDocument();
    first.unmount();

    // with a focus on one of its files -> open, and the focused card is open too
    const second = render(tree("boilerplate", files, { path: "yarn.lock", line: null }));
    expect(screen.getByText("pnpm-lock.yaml")).toBeInTheDocument();
    expect(screen.getByText("yarn.lock")).toBeInTheDocument();
    expect(screen.getByText("only line")).toBeInTheDocument(); // yarn.lock's card; pnpm-lock.yaml's is still closed
    expect(screen.getAllByText("only line")).toHaveLength(1);

    // reload = a fresh mount with the same URL -> the same result
    second.unmount();
    render(tree("boilerplate", files, { path: "yarn.lock", line: null }));
    expect(screen.getByText("pnpm-lock.yaml")).toBeInTheDocument();
    expect(screen.getAllByText("only line")).toHaveLength(1);
  });

  it("a focus on a file of another group leaves this group as it was", () => {
    render(tree("boilerplate", [file("pnpm-lock.yaml")], { path: "src/core.ts", line: 3 }));
    expect(screen.queryByText("pnpm-lock.yaml")).not.toBeInTheDocument();
    cleanup();
    // an open-by-default group is not closed by a focus elsewhere
    render(tree("core", [file("src/a.ts")], { path: "src/other.ts", line: null }));
    expect(screen.getByText("src/a.ts")).toBeInTheDocument();
    expect(screen.queryByText("only line")).not.toBeInTheDocument();
  });

  it("a new focus on a file of the group opens it again after the user closed it", () => {
    const files = [file("pnpm-lock.yaml")];
    const view = render(tree("boilerplate", files, { path: "pnpm-lock.yaml", line: null }));
    expect(screen.getByText("pnpm-lock.yaml")).toBeInTheDocument();

    fireEvent.click(screen.getByText("Boilerplate"));
    expect(screen.queryByText("pnpm-lock.yaml")).not.toBeInTheDocument();

    view.rerender(tree("boilerplate", files, { path: "pnpm-lock.yaml", line: 1 }));
    expect(screen.getByText("pnpm-lock.yaml")).toBeInTheDocument();
  });
});
