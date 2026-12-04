import { describe, it, expect, afterEach, beforeEach, onTestFinished, vi } from "vitest";
import { render, screen, cleanup, fireEvent, waitFor, within } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { AgentContextList, ContextDocument, ContextListing, InheritedDoc } from "@devdigest/shared";
import agentsMessages from "../../../../../../../../messages/en/agents.json";
import contextMessages from "../../../../../../../../messages/en/context.json";
import { ToastProvider } from "@/lib/toast";

// Boundaries only: `fetch` and the active repo. Hooks, rows, drawer, Markdown and toast are real.
const state = vi.hoisted(() => ({
  repo: { id: "r1", full_name: "acme/payments-api" } as { id: string; full_name: string } | null,
}));
vi.mock("@/lib/repo-context", () => ({
  useActiveRepo: () => ({ activeRepo: state.repo }),
}));

import { ContextTab } from "./ContextTab";

const AGENT_ID = "11111111-1111-4111-8111-111111111111";

interface Server {
  paths: string[];
  inherited: InheritedDoc[];
  budget: number;
  listing: ContextListing;
  docs: Record<string, { type: ContextDocument["type"]; tokens: number; content: string }>;
  putStatus: number;
  putMessage: string;
  puts: string[][];
  docFetches: string[];
}
let srv: Server;

const doc = (path: string, type: ContextDocument["type"], tokens: number): ContextDocument => ({
  path,
  type,
  tokens,
  size_bytes: 5,
  used_by: [],
});
const listingOf = (documents: ContextDocument[], over: Partial<ContextListing> = {}): ContextListing => ({
  repo_id: "22222222-2222-4222-8222-222222222222",
  roots: ["**/specs/**/*.md"],
  clone_available: true,
  synced_at: "2026-12-01T10:00:00.000Z",
  total_files: documents.length,
  total_tokens: 0,
  truncated: false,
  documents,
  ...over,
});

// 2 attached (specs/b.md, docs/a.md) + 5 others = 7 rows.
const SEVEN = [
  doc("specs/b.md", "specs", 10),
  doc("docs/a.md", "docs", 20),
  doc("specs/public-api.md", "specs", 30),
  doc("specs/a.md", "specs", 40),
  doc("docs/z.md", "docs", 50),
  doc("insights/i.md", "insights", 60),
  doc("adr/x.md", "other", 70),
];

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const err = (status: number, message: string) => json({ error: { code: "x", message } }, status);

const fetchStub = async (url: string, init?: RequestInit) => {
  const path = String(url).replace(/^https?:\/\/[^/]+/, "");
  if (path === `/agents/${AGENT_ID}/context`) {
    if (init?.method === "PUT") {
      const body = JSON.parse(String(init.body)) as { paths: string[] };
      srv.puts.push(body.paths);
      if (srv.putStatus !== 200) return err(srv.putStatus, srv.putMessage);
      srv.paths = body.paths;
    }
    const out: AgentContextList = {
      agent_id: AGENT_ID,
      paths: srv.paths,
      inherited: srv.inherited,
      budget_tokens: srv.budget,
    };
    return json(out);
  }
  if (path === "/repos/r1/context") return json(srv.listing);
  if (path.startsWith("/repos/r1/context/document?path=")) {
    const p = decodeURIComponent(path.split("path=")[1]!);
    srv.docFetches.push(p);
    const d = srv.docs[p];
    return d ? json({ path: p, ...d }) : err(404, "not found");
  }
  return err(500, `unexpected ${path}`);
};

let intlErrors: string[] = [];

function mount() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  return render(
    <NextIntlClientProvider
      locale="en"
      messages={{ agents: agentsMessages, context: contextMessages }}
      onError={(e) => intlErrors.push(e.message)}
      getMessageFallback={({ namespace, key }) => {
        intlErrors.push(`fallback ${namespace}.${key}`);
        return `MISSING:${namespace}.${key}`;
      }}
    >
      <QueryClientProvider client={qc}>
        <ToastProvider>
          <ContextTab agentId={AGENT_ID} />
        </ToastProvider>
      </QueryClientProvider>
    </NextIntlClientProvider>,
  );
}

beforeEach(() => {
  intlErrors = [];
  state.repo = { id: "r1", full_name: "acme/payments-api" };
  srv = {
    paths: ["specs/b.md", "docs/a.md"],
    inherited: [],
    budget: 100000,
    listing: listingOf(SEVEN),
    docs: {},
    putStatus: 200,
    putMessage: "",
    puts: [],
    docFetches: [],
  };
  vi.stubGlobal("fetch", fetchStub);
});
afterEach(() => {
  // NFR-7: every string resolved from the message files, nothing missing.
  expect(intlErrors).toEqual([]);
  cleanup();
  vi.unstubAllGlobals();
});

const rowPaths = () =>
  screen.getAllByTestId(/^context-row-/).map((el) => el.getAttribute("data-testid")!.replace("context-row-", ""));
const row = (p: string) => screen.getByTestId(`context-row-${p}`);
const ready = () => screen.findByText("2 of 7 attached");

describe("ContextTab", () => {
  it("lists attached rows first in order, then the rest grouped by type and sorted; names carry the path", async () => {
    mount();
    await ready(); // H6
    // H1: attached in list order, then specs, docs, insights, other — each sorted by path.
    expect(rowPaths()).toEqual([
      "specs/b.md",
      "docs/a.md",
      "specs/a.md",
      "specs/public-api.md",
      "docs/z.md",
      "insights/i.md",
      "adr/x.md",
    ]);
    // Attached rows have a drag handle and move buttons; others do not.
    expect(within(row("specs/b.md")).getByRole("button", { name: /Reorder specs\/b\.md/ })).toBeInTheDocument();
    expect(within(row("specs/a.md")).queryByRole("button", { name: /Reorder/ })).toBeNull();
    // H19: every control is named with the path.
    for (const p of rowPaths()) {
      expect(screen.getByRole("checkbox", { name: p })).toBeInTheDocument();
      expect(screen.getByRole("button", { name: `Preview ${p}` })).toBeInTheDocument();
    }
    expect(screen.getByRole("button", { name: "Move up specs/b.md" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Move down specs/b.md" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Move down docs/a.md" })).toBeDisabled();
    expect(screen.getByRole("checkbox", { name: "specs/b.md" })).toBeChecked();
    expect(screen.getByRole("checkbox", { name: "specs/a.md" })).not.toBeChecked();
  });

  it("one PUT per tick (path last), per untick (path gone), per Move down and per drop", async () => {
    mount();
    await ready();
    // H2
    fireEvent.click(screen.getByRole("checkbox", { name: "docs/z.md" }));
    await waitFor(() => expect(srv.puts).toEqual([["specs/b.md", "docs/a.md", "docs/z.md"]]));
    await screen.findByText("3 of 7 attached");
    // H3
    fireEvent.click(screen.getByRole("checkbox", { name: "specs/b.md" }));
    await waitFor(() => expect(srv.puts).toHaveLength(2));
    expect(srv.puts[1]).toEqual(["docs/a.md", "docs/z.md"]);
    await screen.findByText("2 of 7 attached");
    // H4: Move down on row 1.
    fireEvent.click(screen.getByRole("button", { name: "Move down docs/a.md" }));
    await waitFor(() => expect(srv.puts).toHaveLength(3));
    expect(srv.puts[2]).toEqual(["docs/z.md", "docs/a.md"]);
    await waitFor(() => expect(rowPaths().slice(0, 2)).toEqual(["docs/z.md", "docs/a.md"]));
    // H4: dispatched drag and drop swaps back.
    fireEvent.dragStart(row("docs/z.md"));
    fireEvent.dragOver(row("docs/a.md"));
    fireEvent.drop(row("docs/a.md"));
    await waitFor(() => expect(srv.puts).toHaveLength(4));
    expect(srv.puts[3]).toEqual(["docs/a.md", "docs/z.md"]);
  });

  it("reorders from the keyboard alone: ArrowDown / ArrowUp on the handle save the new order (NFR-6)", async () => {
    mount();
    await ready();
    const grip = within(row("specs/b.md")).getByRole("button", { name: /Reorder specs\/b\.md/ });
    grip.focus();
    fireEvent.keyDown(grip, { key: "ArrowDown" });
    await waitFor(() => expect(srv.puts).toEqual([["docs/a.md", "specs/b.md"]]));
    await waitFor(() => expect(rowPaths().slice(0, 2)).toEqual(["docs/a.md", "specs/b.md"]));
    fireEvent.keyDown(
      within(row("specs/b.md")).getByRole("button", { name: /Reorder specs\/b\.md/ }),
      { key: "ArrowUp" },
    );
    await waitFor(() => expect(srv.puts).toHaveLength(2));
    expect(srv.puts[1]).toEqual(["specs/b.md", "docs/a.md"]);
  });

  it("keeps focus on the moved row's handle, so ArrowDown twice moves it two places (NFR-6)", async () => {
    // A browser drops focus to <body> when a focused node is moved in the DOM (HTML focus fixup);
    // jsdom keeps it. Emulate the browser on the two calls React uses to move a keyed row, so the
    // test relies on what really keeps focus there: rows keyed by path are moved, not remounted,
    // and ReactDOM puts focus back on the element that had it before the commit.
    const realInsertBefore = Node.prototype.insertBefore;
    const realAppendChild = Node.prototype.appendChild;
    const blurIfMoving = (node: Node) => {
      const active = document.activeElement;
      if (node.isConnected && active instanceof HTMLElement && node.contains(active)) active.blur();
    };
    const insertSpy = vi.spyOn(Node.prototype, "insertBefore").mockImplementation(function <T extends Node>(
      this: Node,
      node: T,
      child: Node | null,
    ) {
      blurIfMoving(node);
      return realInsertBefore.call(this, node, child) as T;
    });
    const appendSpy = vi.spyOn(Node.prototype, "appendChild").mockImplementation(function <T extends Node>(
      this: Node,
      node: T,
    ) {
      blurIfMoving(node);
      return realAppendChild.call(this, node) as T;
    });
    onTestFinished(() => {
      insertSpy.mockRestore();
      appendSpy.mockRestore();
    });
    srv.paths = ["specs/b.md", "docs/a.md", "docs/z.md"];
    mount();
    await screen.findByText("3 of 7 attached");
    const grip = () => within(row("specs/b.md")).getByRole("button", { name: /Reorder specs\/b\.md/ });
    grip().focus();
    // Each key goes to whatever holds focus now, as a real keyboard would.
    fireEvent.keyDown(document.activeElement!, { key: "ArrowDown" });
    await waitFor(() => expect(rowPaths().slice(0, 3)).toEqual(["docs/a.md", "specs/b.md", "docs/z.md"]));
    expect(grip()).toHaveFocus();
    fireEvent.keyDown(document.activeElement!, { key: "ArrowDown" });
    await waitFor(() => expect(srv.puts).toHaveLength(2));
    expect(srv.puts).toEqual([
      ["docs/a.md", "specs/b.md", "docs/z.md"],
      ["docs/a.md", "docs/z.md", "specs/b.md"],
    ]);
    await waitFor(() => expect(rowPaths().slice(0, 3)).toEqual(["docs/a.md", "docs/z.md", "specs/b.md"]));
    expect(grip()).toHaveFocus();
  });

  it("restores the rows and toasts the server message when a save fails (422)", async () => {
    srv.putStatus = 422;
    srv.putMessage = "paths must be unique";
    mount();
    await ready();
    fireEvent.click(screen.getByRole("checkbox", { name: "docs/z.md" }));
    expect(await screen.findByText(/your change was undone\. paths must be unique/)).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole("checkbox", { name: "docs/z.md" })).not.toBeChecked());
    expect(rowPaths().slice(0, 2)).toEqual(["specs/b.md", "docs/a.md"]);
    expect(screen.getByText("2 of 7 attached")).toBeInTheDocument();
  });

  it("filters case-insensitively, keeps the badge, and shows an empty list for no match", async () => {
    mount();
    await ready();
    const filter = screen.getByRole("textbox", { name: "Filter documents…" });
    fireEvent.change(filter, { target: { value: "API" } });
    expect(rowPaths()).toEqual(["specs/public-api.md"]);
    expect(screen.getByText("2 of 7 attached")).toBeInTheDocument();
    fireEvent.change(filter, { target: { value: "zzz-nothing" } });
    expect(screen.queryAllByTestId(/^context-row-/)).toHaveLength(0);
    expect(screen.getByText(/No documents match/)).toBeInTheDocument();
    expect(screen.getByText("2 of 7 attached")).toBeInTheDocument();
  });

  it("Preview opens a drawer with the document and tokens; HTML, images and javascript: links are inert (U-3)", async () => {
    srv.docs["specs/a.md"] = {
      type: "specs",
      tokens: 40,
      content:
        "# Title\n\n<script>window.__pwn = 1</script>\n\n![x](http://e.test/x.png)\n\n[a](javascript:alert(1)) and [ok](https://e.test/ok)",
    };
    mount();
    await ready();
    fireEvent.click(screen.getByRole("button", { name: "Preview specs/a.md" }));
    const dialog = await screen.findByRole("dialog");
    expect(await within(dialog).findByRole("heading", { name: "Title" })).toBeInTheDocument();
    expect(within(dialog).getByText("40 tokens")).toBeInTheDocument();
    expect(dialog.querySelector("script")).toBeNull();
    expect(dialog.querySelector("img")).toBeNull();
    expect(dialog.querySelector('a[href^="javascript:"]')).toBeNull();
    expect(within(dialog).getByText(/http:\/\/e\.test\/x\.png/)).toBeInTheDocument();
    expect(dialog.querySelector('a[href="https://e.test/ok"]')).not.toBeNull();
  });

  it("keeps an attached path missing from the clone ticked as 'not in <repo>' with the hover explanation", async () => {
    srv.paths = ["specs/gone.md", "specs/b.md"];
    mount();
    await screen.findByText("2 of 8 attached");
    expect(screen.getByRole("checkbox", { name: "specs/gone.md" })).toBeChecked();
    const gone = within(row("specs/gone.md")).getByText("not in acme/payments-api");
    expect(gone).toHaveAttribute("title", expect.stringMatching(/skip this document/));
    expect(within(row("specs/gone.md")).queryByText(/tokens/)).toBeNull();
    expect(screen.getByRole("button", { name: "Preview specs/gone.md" })).toBeDisabled();
    expect(srv.docFetches).toEqual([]); // listing not truncated: no per-path checks
  });

  it("types a 'not in <repo>' row by its path with the discovery rule, not as 'other'", async () => {
    srv.paths = ["client/INSIGHTS.md", "server/specs/gone.md", "README.md"];
    mount();
    await screen.findByText("3 of 10 attached");
    const insights = row("client/INSIGHTS.md");
    expect(within(insights).getByText("not in acme/payments-api")).toBeInTheDocument();
    expect(within(insights).getByText("insights")).toBeInTheDocument();
    expect(within(insights).queryByText("other")).toBeNull();
    const specs = row("server/specs/gone.md");
    expect(within(specs).getByText("not in acme/payments-api")).toBeInTheDocument();
    expect(within(specs).getByText("specs")).toBeInTheDocument();
    expect(within(specs).queryByText("other")).toBeNull();
    expect(within(row("README.md")).getByText("other")).toBeInTheDocument();
  });

  it("truncated listing: a path found by C-4 shows its row with tokens; a 404 shows 'not in'", async () => {
    srv.paths = ["specs/cut.md", "specs/gone.md"];
    srv.listing = listingOf([doc("specs/a.md", "specs", 40)], { truncated: true });
    srv.docs["specs/cut.md"] = { type: "docs", tokens: 77, content: "x" };
    mount();
    await screen.findByText("2 of 3 attached");
    await waitFor(() => expect(within(row("specs/cut.md")).getByText("77 tokens")).toBeInTheDocument());
    await waitFor(() =>
      expect(within(row("specs/gone.md")).getByText("not in acme/payments-api")).toBeInTheDocument(),
    );
    expect(within(row("specs/cut.md")).queryByText(/not in/)).toBeNull();
    expect([...srv.docFetches].sort()).toEqual(["specs/cut.md", "specs/gone.md"]);
  });

  it("no clone or no repo: attached rows in the 'not in repo' state plus the add/clone message", async () => {
    srv.listing = listingOf([], { clone_available: false });
    mount();
    await screen.findByText("2 of 2 attached");
    expect(screen.getByText(/Add or clone a repository/)).toBeInTheDocument();
    expect(rowPaths()).toEqual(["specs/b.md", "docs/a.md"]);
    expect(within(row("specs/b.md")).getByText("not in acme/payments-api")).toBeInTheDocument();
    cleanup();

    state.repo = null; // workspace without a repo
    mount();
    await screen.findByText("2 of 2 attached");
    expect(screen.getByText(/Add or clone a repository/)).toBeInTheDocument();
    expect(rowPaths()).toEqual(["specs/b.md", "docs/a.md"]);
  });

  it("counts a path shared by the agent and a skill once in the footer, with the untrusted-block note", async () => {
    srv.paths = ["specs/a.md"]; // 40
    srv.inherited = [
      { path: "specs/a.md", skill_id: "33333333-3333-4333-8333-333333333333", skill_name: "sk" },
      { path: "docs/z.md", skill_id: "33333333-3333-4333-8333-333333333333", skill_name: "sk" }, // 50
    ];
    mount();
    await screen.findByText("1 of 7 attached");
    expect(screen.getByText("≈ 90 tokens")).toBeInTheDocument();
    expect(screen.getByText(/Injected as an untrusted block \(## Project context\) into every run/)).toBeInTheDocument();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("warns with the budget when the total exceeds it", async () => {
    srv.budget = 100;
    srv.paths = ["specs/a.md", "docs/z.md"]; // 40 + 50
    srv.inherited = [{ path: "adr/x.md", skill_id: "33333333-3333-4333-8333-333333333333", skill_name: "sk" }]; // +70 = 160
    mount();
    await screen.findByText("2 of 7 attached");
    expect(screen.getByText("≈ 160 tokens")).toBeInTheDocument();
    const warn = screen.getByRole("alert");
    expect(warn).toHaveTextContent("100");
    expect(warn).toHaveTextContent(/skipped at run time/);
  });
});
