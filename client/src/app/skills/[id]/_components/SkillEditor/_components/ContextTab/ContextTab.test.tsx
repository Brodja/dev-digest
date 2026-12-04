import { describe, it, expect, afterEach, beforeEach, vi } from "vitest";
import { render, screen, cleanup, fireEvent, waitFor, within } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ContextDocument, ContextListing, SkillContextList } from "@devdigest/shared";
import skillsMessages from "../../../../../../../../messages/en/skills.json";
import contextMessages from "../../../../../../../../messages/en/context.json";
import { ToastProvider } from "@/lib/toast";

const state = vi.hoisted(() => ({
  repo: { id: "r1", full_name: "acme/payments-api" } as { id: string; full_name: string } | null,
}));
vi.mock("@/lib/repo-context", () => ({ useActiveRepo: () => ({ activeRepo: state.repo }) }));

import { ContextTab } from "./ContextTab";

const SKILL_ID = "44444444-4444-4444-8444-444444444444";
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
  synced_at: null,
  total_files: documents.length,
  total_tokens: 0,
  truncated: false,
  documents,
  ...over,
});
// 2 attached (specs/b.md, docs/a.md) + 5 others.
const SEVEN = [
  doc("specs/b.md", "specs", 10),
  doc("docs/a.md", "docs", 20),
  doc("specs/public-api.md", "specs", 30),
  doc("specs/a.md", "specs", 40),
  doc("docs/z.md", "docs", 50),
  doc("insights/i.md", "insights", 60),
  doc("adr/x.md", "other", 70),
];

let srv: { paths: string[]; listing: ContextListing; puts: string[][]; putStatus: number };
let intlErrors: string[] = [];

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

const fetchStub = async (url: string, init?: RequestInit) => {
  const path = String(url).replace(/^https?:\/\/[^/]+/, "");
  if (path === `/skills/${SKILL_ID}/context`) {
    if (init?.method === "PUT") {
      const body = JSON.parse(String(init.body)) as { paths: string[] };
      srv.puts.push(body.paths);
      if (srv.putStatus !== 200) return json({ error: { code: "x", message: "nope" } }, srv.putStatus);
      srv.paths = body.paths;
    }
    return json({ skill_id: SKILL_ID, paths: srv.paths, budget_tokens: 100000 } satisfies SkillContextList);
  }
  if (path === "/repos/r1/context") return json(srv.listing);
  return json({ error: { code: "x", message: `unexpected ${path}` } }, 500);
};

function mount() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  return render(
    <NextIntlClientProvider
      locale="en"
      messages={{ skills: skillsMessages, context: contextMessages }}
      onError={(e) => intlErrors.push(e.message)}
      getMessageFallback={({ namespace, key }) => {
        intlErrors.push(`fallback ${namespace}.${key}`);
        return `MISSING:${namespace}.${key}`;
      }}
    >
      <QueryClientProvider client={qc}>
        <ToastProvider>
          <ContextTab skillId={SKILL_ID} />
        </ToastProvider>
      </QueryClientProvider>
    </NextIntlClientProvider>,
  );
}

beforeEach(() => {
  intlErrors = [];
  state.repo = { id: "r1", full_name: "acme/payments-api" };
  srv = { paths: ["specs/b.md", "docs/a.md"], listing: listingOf(SEVEN), puts: [], putStatus: 200 };
  vi.stubGlobal("fetch", fetchStub);
});
afterEach(() => {
  // NFR-7: no missing message key anywhere in the tab.
  expect(intlErrors).toEqual([]);
  cleanup();
  vi.unstubAllGlobals();
});

const rowPaths = () =>
  screen.getAllByTestId(/^context-row-/).map((el) => el.getAttribute("data-testid")!.replace("context-row-", ""));
const row = (p: string) => screen.getByTestId(`context-row-${p}`);
const box = () => screen.getByLabelText("Serializes as");

describe("skill ContextTab", () => {
  it("shows the title, '2 attached' badge and hint; attached rows first in order, then the others by type", async () => {
    mount();
    expect(await screen.findByRole("heading", { name: "Project context to use" })).toBeInTheDocument();
    expect(screen.getByText("2 attached")).toBeInTheDocument();
    expect(screen.getByText("Any agent using this skill inherits these documents")).toBeInTheDocument();
    expect(rowPaths()).toEqual([
      "specs/b.md",
      "docs/a.md",
      "specs/a.md",
      "specs/public-api.md",
      "docs/z.md",
      "insights/i.md",
      "adr/x.md",
    ]);
    expect(within(row("specs/b.md")).getByRole("button", { name: /Reorder specs\/b\.md/ })).toBeInTheDocument();
    expect(within(row("specs/a.md")).queryByRole("button", { name: /Reorder/ })).toBeNull();
  });

  it("'Serializes as' box: 2 paths -> heading plus 2 lines in order; 0 paths -> only the heading", async () => {
    mount();
    await screen.findByText("2 attached");
    expect(box().textContent).toBe("## Project context\n- specs/b.md\n- docs/a.md");
    cleanup();

    srv.paths = [];
    mount();
    await screen.findByText("0 attached");
    expect(box().textContent).toBe("## Project context");
  });

  it("names every checkbox, Move and Preview control with the path (NFR-6)", async () => {
    mount();
    await screen.findByText("2 attached");
    for (const p of rowPaths()) {
      expect(screen.getByRole("checkbox", { name: p })).toBeInTheDocument();
      expect(screen.getByRole("button", { name: `Preview ${p}` })).toBeInTheDocument();
    }
    expect(screen.getByRole("button", { name: "Move up docs/a.md" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Move down specs/b.md" })).toBeEnabled();
  });

  it("one PUT per tick, per untick and per move; the serialized box follows", async () => {
    mount();
    await screen.findByText("2 attached");
    fireEvent.click(screen.getByRole("checkbox", { name: "docs/z.md" }));
    await waitFor(() => expect(srv.puts).toEqual([["specs/b.md", "docs/a.md", "docs/z.md"]]));
    await screen.findByText("3 attached");
    expect(box().textContent).toBe("## Project context\n- specs/b.md\n- docs/a.md\n- docs/z.md");

    fireEvent.click(screen.getByRole("checkbox", { name: "specs/b.md" }));
    await waitFor(() => expect(srv.puts).toHaveLength(2));
    expect(srv.puts[1]).toEqual(["docs/a.md", "docs/z.md"]);

    await screen.findByText("2 attached");
    fireEvent.click(screen.getByRole("button", { name: "Move down docs/a.md" }));
    await waitFor(() => expect(srv.puts).toHaveLength(3));
    expect(srv.puts[2]).toEqual(["docs/z.md", "docs/a.md"]);
  });

  it("reorders from the keyboard alone: ArrowDown on the handle saves the new order (NFR-6)", async () => {
    mount();
    await screen.findByText("2 attached");
    const grip = within(row("specs/b.md")).getByRole("button", { name: /Reorder specs\/b\.md/ });
    grip.focus();
    fireEvent.keyDown(grip, { key: "ArrowDown" });
    await waitFor(() => expect(srv.puts).toEqual([["docs/a.md", "specs/b.md"]]));
  });

  it("undoes the tick and keeps the old list when the save fails", async () => {
    srv.putStatus = 422;
    mount();
    await screen.findByText("2 attached");
    fireEvent.click(screen.getByRole("checkbox", { name: "docs/z.md" }));
    expect(await screen.findByText(/your change was undone\. nope/)).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole("checkbox", { name: "docs/z.md" })).not.toBeChecked());
    expect(screen.getByText("2 attached")).toBeInTheDocument();
  });

  it("filters the rows case-insensitively", async () => {
    mount();
    await screen.findByText("2 attached");
    fireEvent.change(screen.getByRole("textbox", { name: "Filter documents…" }), { target: { value: "API" } });
    expect(rowPaths()).toEqual(["specs/public-api.md"]);
  });

  it("no clone: attached rows as 'not in <repo>' plus the add/clone message (AC-28)", async () => {
    srv.listing = listingOf([], { clone_available: false });
    mount();
    await screen.findByText("2 attached");
    expect(screen.getByText(/Add or clone a repository/)).toBeInTheDocument();
    expect(rowPaths()).toEqual(["specs/b.md", "docs/a.md"]);
    expect(within(row("specs/b.md")).getByText("not in acme/payments-api")).toBeInTheDocument();
  });
});
