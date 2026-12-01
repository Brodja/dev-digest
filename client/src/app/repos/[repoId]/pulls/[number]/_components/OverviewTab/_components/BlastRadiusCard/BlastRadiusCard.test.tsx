import { describe, it, expect, afterEach, beforeEach, vi } from "vitest";
import { render, screen, cleanup, fireEvent, waitFor, within } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { BlastRadiusResponse } from "@devdigest/shared";
import messages from "../../../../../../../../../../messages/en/blast.json";
import { notify } from "@/lib/toast";
import { BlastRadiusCard } from "./BlastRadiusCard";

// Plan 005 §10 (client): the card against a mocked fetch (no hook mocks, so the
// Resync POST → GET order is observable).
const BLAST: BlastRadiusResponse = {
  changed_symbols: [
    { name: "loadConfig", file: "src/config.ts", kind: "function" },
    { name: "parseEnv", file: "src/env.ts", kind: "function" },
  ],
  downstream: [
    {
      symbol: "loadConfig",
      callers: [
        { name: "listUsers", file: "src/api/users.ts", line: 12 },
        { name: "boot", file: "src/server.ts", line: 3 },
      ],
      endpoints_affected: ["GET /users"],
      crons_affected: ["0 3 * * *"],
    },
    {
      symbol: "parseEnv",
      callers: [{ name: "readEnv", file: "src/lib/read env.ts", line: 40 }],
      endpoints_affected: [],
      crons_affected: [],
    },
  ],
  summary: "2 changed symbol(s), 3 caller(s), 1 endpoint(s), 1 cron(s)",
  counts: { symbols: 2, callers: 3, endpoints: 1, crons: 1 },
  degraded: false,
  reason: null,
  index_status: "full",
  blob_ref: "deadbeef",
  max_callers: 20,
  callers_truncated: false,
};

type Handler = (url: string, method: string) => { status?: number; body: unknown };
let calls: string[] = [];

function setFetch(handler: Handler) {
  calls = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string, init?: RequestInit) => {
      const url = String(input).replace(/^https?:\/\/[^/]+/, "");
      const method = init?.method ?? "GET";
      calls.push(`${method} ${url}`);
      const r = handler(url, method);
      return new Response(JSON.stringify(r.body), {
        status: r.status ?? 200,
        headers: { "content-type": "application/json" },
      });
    }),
  );
}

beforeEach(() => {
  vi.spyOn(notify, "success").mockImplementation(() => {});
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function renderCard(props: Partial<React.ComponentProps<typeof BlastRadiusCard>> = {}) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <NextIntlClientProvider locale="en" messages={{ blast: messages }}>
        <BlastRadiusCard prId="pr1" repoId="repo1" repoFullName="acme/shop" {...props} />
      </NextIntlClientProvider>
    </QueryClientProvider>,
  );
}

const stat = (k: string) => screen.getByTestId(`blast-stat-${k}`);

describe("BlastRadiusCard", () => {
  it("shows the counters, opens the first group, links callers to blob_ref, keeps crons apart, collapses and expands", async () => {
    setFetch(() => ({ body: BLAST }));
    renderCard();

    // loading skeleton first, then counters
    expect(screen.getByLabelText("Loading the blast radius")).toBeInTheDocument();
    await waitFor(() => expect(stat("symbols")).toHaveTextContent("2"));
    expect(stat("callers")).toHaveTextContent("3");
    expect(stat("endpoints")).toHaveTextContent("1");
    expect(stat("crons")).toHaveTextContent("1");
    expect(calls).toEqual(["GET /pulls/pr1/blast"]);
    expect(screen.queryByTestId("blast-incomplete")).not.toBeInTheDocument();

    // first group open, second collapsed
    const first = screen.getByRole("button", { name: /loadConfig/ });
    const second = screen.getByRole("button", { name: /parseEnv/ });
    expect(first).toHaveAttribute("aria-expanded", "true");
    expect(second).toHaveAttribute("aria-expanded", "false");

    // caller links point at the blob_ref (indexed sha), file and line
    expect(screen.getByRole("link", { name: "src/api/users.ts:12" })).toHaveAttribute(
      "href",
      "https://github.com/acme/shop/blob/deadbeef/src/api/users.ts#L12",
    );
    expect(screen.getByRole("link", { name: "src/server.ts:3" })).toHaveAttribute(
      "href",
      "https://github.com/acme/shop/blob/deadbeef/src/server.ts#L3",
    );

    // endpoints and crons are separate chip groups
    expect(within(screen.getByLabelText("Endpoints")).getByText("GET /users")).toBeInTheDocument();
    const crons = screen.getByLabelText("Cron jobs");
    expect(within(crons).getByText("0 3 * * *")).toBeInTheDocument();
    expect(within(crons).queryByText("GET /users")).not.toBeInTheDocument();

    // expand the second group: its caller link encodes the path
    expect(screen.queryByText("readEnv")).not.toBeInTheDocument();
    fireEvent.click(second);
    expect(second).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByRole("link", { name: "src/lib/read env.ts:40" })).toHaveAttribute(
      "href",
      "https://github.com/acme/shop/blob/deadbeef/src/lib/read%20env.ts#L40",
    );
    // collapse the first
    fireEvent.click(first);
    expect(screen.queryByRole("link", { name: "src/api/users.ts:12" })).not.toBeInTheDocument();
  });

  it("without a repo name callers are plain text, not links", async () => {
    setFetch(() => ({ body: BLAST }));
    renderCard({ repoFullName: null });
    await screen.findByText("src/api/users.ts:12");
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
  });

  it("Graph toggle renders an SVG with every node; Tree toggle goes back", async () => {
    setFetch(() => ({ body: BLAST }));
    renderCard();
    await screen.findByTestId("blast-stat-symbols");
    const group = screen.getByRole("group", { name: "Blast radius view" });
    const treeBtn = within(group).getByRole("button", { name: "tree" });
    const graphBtn = within(group).getByRole("button", { name: "graph" });
    expect(treeBtn).toHaveAttribute("aria-pressed", "true");

    fireEvent.click(graphBtn);
    expect(graphBtn).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("img", { name: "Blast radius graph" })).toBeInTheDocument();
    expect(screen.getAllByTestId("blast-node-symbol")).toHaveLength(2);
    expect(screen.getAllByTestId("blast-node-caller")).toHaveLength(3);
    expect(screen.getAllByTestId("blast-node-endpoint")).toHaveLength(1);
    expect(screen.getAllByTestId("blast-node-cron")).toHaveLength(1);
    expect(screen.queryByRole("link", { name: "src/api/users.ts:12" })).not.toBeInTheDocument();

    fireEvent.click(treeBtn);
    expect(screen.queryByRole("img", { name: "Blast radius graph" })).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "src/api/users.ts:12" })).toBeInTheDocument();
  });

  it("no downstream callers: noDownstream text, no view toggle, no incomplete badge", async () => {
    setFetch(() => ({
      body: { ...BLAST, downstream: [], counts: { symbols: 2, callers: 0, endpoints: 0, crons: 0 } },
    }));
    renderCard();
    expect(await screen.findByText("2 changed symbols, no downstream callers found.")).toBeInTheDocument();
    expect(screen.queryByRole("group", { name: "Blast radius view" })).not.toBeInTheDocument();
    expect(screen.queryByTestId("blast-incomplete")).not.toBeInTheDocument();
  });

  it("degraded index: reason + emptyDegraded; Resync POSTs the repo resync and then re-reads the blast", async () => {
    let resynced = false;
    setFetch((url, method) => {
      if (method === "POST" && url === "/repos/repo1/resync") {
        resynced = true;
        return { body: { status: "queued" } };
      }
      if (url === "/pulls/pr1/blast") {
        return resynced
          ? { body: BLAST }
          : {
              body: {
                ...BLAST,
                downstream: [],
                counts: { symbols: 0, callers: 0, endpoints: 0, crons: 0 },
                degraded: true,
                reason: "no_data",
                index_status: "degraded",
                blob_ref: "main",
              },
            };
      }
      return { status: 404, body: {} };
    });
    renderCard();

    const banner = await screen.findByTestId("blast-incomplete");
    expect(within(banner).getByText("Index incomplete")).toBeInTheDocument();
    expect(within(banner).getByText("no index data for this PR")).toBeInTheDocument();
    expect(screen.getByText(/no data for these files/)).toBeInTheDocument();
    expect(screen.queryByRole("group", { name: "Blast radius view" })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Resync the repo index" }));

    await waitFor(() => expect(stat("callers")).toHaveTextContent("3"));
    expect(calls).toEqual(["GET /pulls/pr1/blast", "POST /repos/repo1/resync", "GET /pulls/pr1/blast"]);
    expect(notify.success).toHaveBeenCalledWith(messages.resyncQueued);
    expect(screen.queryByTestId("blast-incomplete")).not.toBeInTheDocument();
  });

  it("a partial (not degraded) index is flagged as index_partial", async () => {
    setFetch(() => ({ body: { ...BLAST, index_status: "partial" } }));
    renderCard();
    const banner = await screen.findByTestId("blast-incomplete");
    expect(within(banner).getByText("some files are not indexed")).toBeInTheDocument();
    expect(within(banner).getByRole("button", { name: "Resync the repo index" })).toBeInTheDocument();
  });

  it("callers_truncated shows the server's limit, not a hard-coded one", async () => {
    setFetch(() => ({ body: { ...BLAST, callers_truncated: true, max_callers: 7 } }));
    renderCard();
    expect(await screen.findByText("Showing the top 7 callers per symbol.")).toBeInTheDocument();
  });

  it("an API failure shows the error and Retry fetches again", async () => {
    let fail = true;
    setFetch(() =>
      fail ? { status: 500, body: { error: { code: "internal_error", message: "boom" } } } : { body: BLAST },
    );
    renderCard();

    expect(await screen.findByText("Couldn't load the blast radius.")).toBeInTheDocument();
    expect(screen.queryByTestId("blast-stat-symbols")).not.toBeInTheDocument();

    fail = false;
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(stat("symbols")).toHaveTextContent("2"));
    expect(calls).toEqual(["GET /pulls/pr1/blast", "GET /pulls/pr1/blast"]);
    expect(screen.queryByText("Couldn't load the blast radius.")).not.toBeInTheDocument();
  });

  it("pluralises the summary stats and the per-symbol caller count", async () => {
    setFetch(() => ({ body: BLAST }));
    renderCard();

    // BLAST: 2 symbols, 3 callers, 1 endpoint, 1 cron; groups of 2 and 1 callers.
    await waitFor(() => expect(stat("symbols")).toHaveTextContent(/^2\s*symbols$/));
    expect(stat("callers")).toHaveTextContent(/^3\s*callers$/);
    expect(stat("endpoints")).toHaveTextContent(/^1\s*endpoint$/);
    expect(stat("crons")).toHaveTextContent(/^1\s*cron\/job$/);
    expect(screen.getByText("2 callers")).toBeInTheDocument();
    expect(screen.getByText("1 caller")).toBeInTheDocument();
  });

  it("uses the singular for one changed symbol without downstream callers", async () => {
    setFetch(() => ({
      body: { ...BLAST, downstream: [], counts: { symbols: 1, callers: 0, endpoints: 0, crons: 0 } },
    }));
    renderCard();
    expect(await screen.findByText("1 changed symbol, no downstream callers found.")).toBeInTheDocument();
    expect(stat("symbols")).toHaveTextContent(/^1\s*symbol$/);
    expect(stat("callers")).toHaveTextContent(/^0\s*callers$/);
  });

  it("without a PR id nothing is fetched", async () => {
    setFetch(() => ({ body: BLAST }));
    renderCard({ prId: null });
    await Promise.resolve();
    expect(calls).toEqual([]);
  });
});
