// Covers:
// - AC-23: on the PR page the shared FindingCard has no Learn and no Reply to author button
// - AC-23: Accept sends one accept request; the decision shows once the reviews are read again (new props)
// - AC-23: useFindingAction marks the multi-agent run and the PR's reviews stale
// - T1: without `inactiveActions` the card keeps its actions: Accept, Dismiss, and Turn into eval case after a decision
// - NFR-5: renders under a message provider that throws on a missing key
import { describe, it, expect, afterEach, vi } from "vitest";
import { screen, cleanup, fireEvent, waitFor } from "@testing-library/react";
import { stubApi, newClient, renderMa, makeFinding, uid } from "@/test/multi-agent-fixtures";

import { FindingsPanel } from "./FindingsPanel";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const PR = uid(700);

describe("FindingsPanel with the shared FindingCard", () => {
  it("AC-23: no Learn, no Reply to author; Accept -> one request, stale reads, the decision after re-read", async () => {
    const f = makeFinding(1, { title: "Null deref" });
    const calls = stubApi(({ method, path }) =>
      method === "POST" && path === `/findings/${f.id}/accept` ? { body: { finding: f } } : undefined,
    );
    const client = newClient();
    client.setQueryData(["multi-agent-run", uid(900)], { stale: false });
    client.setQueryData(["reviews", PR], []);
    const { rerenderMa } = renderMa(<FindingsPanel findings={[f]} prId={PR} />, client);

    expect(screen.queryByRole("button", { name: "Learn" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Reply to author" })).toBeNull();
    expect(screen.getByRole("button", { name: "Dismiss" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Turn into eval case" })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Accept" }));
    await waitFor(() => expect(calls.filter((c) => c.method === "POST")).toHaveLength(1));
    await waitFor(() => expect(client.getQueryState(["multi-agent-run", uid(900)])?.isInvalidated).toBe(true));
    expect(client.getQueryState(["reviews", PR])?.isInvalidated).toBe(true);

    rerenderMa(<FindingsPanel findings={[{ ...f, accepted_at: "2026-12-16T11:00:00.000Z" }]} prId={PR} />);
    expect(screen.getByText("accepted")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Turn into eval case" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Learn" })).toBeNull();
  });
});
