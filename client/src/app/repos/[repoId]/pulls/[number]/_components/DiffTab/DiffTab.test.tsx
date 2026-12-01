import React from "react";
import { describe, it, expect, afterEach, vi } from "vitest";
import { render, screen, cleanup, fireEvent } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import type { PrFile } from "@devdigest/shared";
import shell from "../../../../../../../../messages/en/shell.json";
import prReview from "../../../../../../../../messages/en/prReview.json";

const hooks = vi.hoisted(() => ({
  usePrComments: vi.fn(),
  useCreatePrComment: vi.fn(),
  usePrReviews: vi.fn(),
  useFindingAction: vi.fn(),
}));
vi.mock("@/lib/hooks/reviews", () => hooks);
vi.mock("@/lib/hooks/smart-diff", () => ({
  useSmartDiff: () => ({ data: { groups: [] }, isLoading: false, isError: false, refetch: vi.fn() }),
}));

import { DiffTab } from "./DiffTab";

afterEach(cleanup);

hooks.usePrComments.mockReturnValue({ data: [] });
hooks.usePrReviews.mockReturnValue({ data: [] });
hooks.useCreatePrComment.mockReturnValue({ isPending: false, mutateAsync: vi.fn() });
hooks.useFindingAction.mockReturnValue({ isPending: false, mutate: vi.fn(), variables: undefined });

const files: PrFile[] = [{ path: "src/a.ts", additions: 1, deletions: 0, patch: null }];

function renderTab() {
  return render(
    <NextIntlClientProvider locale="en" messages={{ shell, prReview }}>
      <DiffTab prId="pr1" filesCount={1} files={files} />
    </NextIntlClientProvider>,
  );
}

describe("DiffTab", () => {
  it("order buttons expose aria-pressed and clicking Original flips it", () => {
    renderTab();
    const smart = screen.getByRole("button", { name: "Smart order" });
    const original = screen.getByRole("button", { name: "Original order" });
    expect(smart).toHaveAttribute("aria-pressed", "true");
    expect(original).toHaveAttribute("aria-pressed", "false");
    fireEvent.click(original);
    expect(smart).toHaveAttribute("aria-pressed", "false");
    expect(original).toHaveAttribute("aria-pressed", "true");
  });

  it("tells the user a review hasn't run yet", () => {
    renderTab();
    expect(
      screen.getByText("Review hasn't been run yet — run agents to see findings here."),
    ).toBeInTheDocument();
  });

  it("header uses the singular for a one-file PR", () => {
    renderTab();
    expect(screen.getByText("1 file · +1 −0")).toBeInTheDocument();
  });
});
