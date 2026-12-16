import { describe, it, expect, afterEach, vi } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import messages from "../../../../../../../../messages/en/prReview.json";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));
vi.mock("@/lib/hooks/multi-agent", () => ({
  useLaunchMultiAgent: () => ({ launch: vi.fn(), busy: false, error: null }),
  useAgentPicker: () => ({
    agents: { isLoading: false, isError: false, data: [] },
    rows: [],
    tickedIds: [],
    toggle: vi.fn(),
    selectAll: vi.fn(),
    clear: vi.fn(),
  }),
}));

import { RunReviewDropdown } from "./RunReviewDropdown";

afterEach(cleanup);

function renderWithIntl(ui: React.ReactElement) {
  return render(
    <NextIntlClientProvider locale="en" messages={{ prReview: messages }}>
      {ui}
    </NextIntlClientProvider>,
  );
}

describe("RunReviewDropdown (smoke)", () => {
  it("renders the trigger label", () => {
    renderWithIntl(<RunReviewDropdown repoId="r1" prId="pr1" />);
    expect(screen.getByText("Run Review")).toBeInTheDocument();
  });
});
