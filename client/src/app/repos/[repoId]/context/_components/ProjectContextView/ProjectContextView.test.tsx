import { describe, it, expect, afterEach, beforeEach, vi } from "vitest";
import { render, screen, cleanup, fireEvent, waitFor, within } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ContextDocument, ContextListing } from "@devdigest/shared";
import messages from "../../../../../../../messages/en/context.json";

// Boundaries only: `fetch`, the shell and the repo context. Hooks, list, preview and Markdown are real.
// `get(path)` answers like the API: a body, or `fail(status, message)` for an error envelope.
const { get } = vi.hoisted(() => ({ get: vi.fn() }));
class Fail {
  constructor(public status: number, public message: string) {}
}
const fail = (status: number, message: string) => new Fail(status, message);
const fetchStub = async (url: string) => {
  const r = await get(String(url).replace(/^https?:\/\/[^/]+/, ""));
  if (r instanceof Fail) {
    return new Response(JSON.stringify({ error: { code: "x", message: r.message } }), { status: r.status });
  }
  return new Response(JSON.stringify(r), { status: 200 });
};
vi.mock("@/components/app-shell", () => ({
  AppShell: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));
vi.mock("@/components/repo-not-found", () => ({ RepoNotFound: () => <div>repo-not-found</div> }));
vi.mock("@/lib/repo-context", () => ({
  useActiveRepo: () => ({ activeRepo: { id: "r1", full_name: "acme/web" } }),
  useRepoNotFound: () => false,
}));

import { ProjectContextView } from "./ProjectContextView";

beforeEach(() => {
  get.mockReset();
  vi.stubGlobal("fetch", fetchStub);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const doc = (path: string, type: ContextDocument["type"], tokens = 10): ContextDocument => ({
  path,
  type,
  tokens,
  size_bytes: 5,
  used_by: [],
});

const listing = (over: Partial<ContextListing> = {}): ContextListing => ({
  repo_id: "11111111-1111-4111-8111-111111111111",
  roots: ["**/{specs,docs,insights}/**/*.md", "**/INSIGHTS.md"],
  clone_available: true,
  synced_at: "2026-12-01T10:00:00.000Z",
  total_files: 0,
  total_tokens: 0,
  truncated: false,
  documents: [],
  ...over,
});

const MIXED = [
  doc("pkg/INSIGHTS.md", "insights", 30),
  doc("adr/0001-x.md", "other", 40),
  doc("docs/guide/b.md", "docs", 20),
  doc("specs/z.md", "specs", 11),
  doc("specs/a.md", "specs", 12),
];

function mount() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <NextIntlClientProvider
        locale="en"
        timeZone="UTC"
        messages={{ context: messages }}
        // NFR-7: a missing key (or any i18n error) fails the test.
        onError={(e) => {
          throw e;
        }}
      >
        <ProjectContextView repoId="r1" />
      </NextIntlClientProvider>
    </QueryClientProvider>,
  );
}

describe("ProjectContextView", () => {
  it("AC-15: pending listing → loading state, no rows", () => {
    get.mockReturnValue(new Promise(() => {}));
    mount();
    expect(screen.getByRole("status", { name: "Loading project context…" })).toBeInTheDocument();
    expect(screen.queryAllByRole("button", { pressed: false })).toHaveLength(0);
  });

  it("AC-16: failed listing → message + Retry, click repeats the request", async () => {
    get.mockImplementation(async () => fail(500, "Boom 500"));
    mount();
    expect(await screen.findByText("Boom 500")).toBeInTheDocument();
    expect(get).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(get).toHaveBeenCalledTimes(2));
    expect(await screen.findByText("Boom 500")).toBeInTheDocument();
  });

  it("AC-13: clone not available → not-cloned text, no list", async () => {
    get.mockResolvedValue(listing({ clone_available: false }));
    mount();
    expect(await screen.findByText("Repository not cloned yet")).toBeInTheDocument();
    expect(screen.queryByRole("region")).not.toBeInTheDocument();
  });

  it("AC-14: empty clone → empty state naming both active roots", async () => {
    get.mockResolvedValue(listing());
    mount();
    const body = await screen.findByText(/No file in the clone matches the discovery roots/);
    expect(body.textContent).toContain("**/{specs,docs,insights}/**/*.md");
    expect(body.textContent).toContain("**/INSIGHTS.md");
  });

  it("AC-9 / AC-6: groups in order specs, docs, insights, other; sorted by path; four row parts", async () => {
    get.mockResolvedValue(listing({ documents: MIXED, total_files: 5, total_tokens: 113 }));
    mount();
    await screen.findByRole("region", { name: "Specs" });
    const regions = screen.getAllByRole("region").map((r) => r.getAttribute("aria-label"));
    expect(regions).toEqual(["Specs", "Docs", "Insights", "Other"]);

    const specsRows = within(screen.getByRole("region", { name: "Specs" })).getAllByRole("button");
    expect(specsRows.map((b) => b.textContent)).toEqual([
      expect.stringContaining("a.md"),
      expect.stringContaining("z.md"),
    ]);
    const row = within(screen.getByRole("region", { name: "Docs" })).getByRole("button");
    expect(row).toHaveTextContent("b.md");
    expect(row).toHaveTextContent("docs/guide");
    expect(row).toHaveTextContent("docs"); // badge
    expect(row).toHaveTextContent("20 tokens");
    const other = within(screen.getByRole("region", { name: "Other" })).getByRole("button");
    expect(other).toHaveTextContent("0001-x.md");
    expect(other).toHaveTextContent("other");
  });

  it("AC-6: type `other` badge is neutral (no tone colours), typed badges are toned", async () => {
    get.mockResolvedValue(listing({ documents: MIXED, total_files: 5, total_tokens: 113 }));
    mount();
    const otherRow = await within(await screen.findByRole("region", { name: "Other" })).findByRole("button");
    const docsRow = within(screen.getByRole("region", { name: "Docs" })).getByRole("button");
    const badgeStyle = (row: HTMLElement) =>
      (within(row).getByText(/^(other|docs)$/) as HTMLElement).getAttribute("style") ?? "";
    expect(badgeStyle(docsRow)).not.toEqual(badgeStyle(otherRow));
  });

  it("AC-8: truncated → 'Showing 500 of 731'", async () => {
    get.mockResolvedValue(
      listing({
        documents: Array.from({ length: 500 }, (_, i) => doc(`specs/f${String(i).padStart(3, "0")}.md`, "specs", 1)),
        total_files: 731,
        total_tokens: 500,
        truncated: true,
      }),
    );
    mount();
    expect(await screen.findByText("Showing 500 of 731")).toBeInTheDocument();
  });

  it("AC-8: not truncated → no notice", async () => {
    get.mockResolvedValue(listing({ documents: MIXED, total_files: 5, total_tokens: 113 }));
    mount();
    await screen.findByRole("region", { name: "Specs" });
    expect(screen.queryByText(/Showing/)).not.toBeInTheDocument();
  });

  it("AC-11: footer shows files, tokens total and synced time; no 'chunks'", async () => {
    get.mockResolvedValue(
      listing({ documents: [doc("specs/a.md", "specs", 100), doc("docs/b.md", "docs", 200), doc("docs/c.md", "docs", 300)], total_files: 3, total_tokens: 600 }),
    );
    const { container } = mount();
    await screen.findByRole("region", { name: "Specs" });
    expect(screen.getByText("3 files · ≈600 tokens total")).toBeInTheDocument();
    expect(screen.getByText(/^Last synced /)).toBeInTheDocument();
    expect(container.textContent).not.toMatch(/chunk/i);
  });

  it("AC-11: synced_at null → 'Never synced'", async () => {
    get.mockResolvedValue(listing({ documents: [doc("specs/a.md", "specs")], total_files: 1, total_tokens: 10, synced_at: null }));
    mount();
    expect(await screen.findByText("Never synced")).toBeInTheDocument();
  });

  it("AC-10: preview renders Markdown with path/type/tokens; no script, img or javascript: link", async () => {
    get.mockImplementation(async (url: string) =>
      url.includes("/document")
        ? {
            path: "specs/a.md",
            type: "specs",
            tokens: 77,
            content:
              "# Title\n\n<script>alert(1)</script>\n\n![x](http://e.test/x.png)\n\n[a](javascript:alert(1))\n\n[ok](https://e.test/p)\n",
          }
        : listing({ documents: [doc("specs/a.md", "specs", 77)], total_files: 1, total_tokens: 77 }),
    );
    const { container } = mount();
    fireEvent.click(await screen.findByRole("button", { name: /a\.md/ }));
    expect(await screen.findByRole("heading", { name: "Title" })).toBeInTheDocument();
    expect(get).toHaveBeenCalledWith("/repos/r1/context/document?path=specs%2Fa.md");
    expect(container.querySelector("script")).toBeNull();
    expect(container.querySelector("img")).toBeNull();
    expect(container.textContent).toContain("http://e.test/x.png");
    expect(container.querySelector('a[href^="javascript:"]')).toBeNull();
    expect(container.querySelector('a[href="https://e.test/p"]')).not.toBeNull();
    expect(screen.getAllByText("specs/a.md").length).toBeGreaterThan(0);
    expect(screen.getAllByText("77 tokens").length).toBeGreaterThan(1); // row + preview head
  });

  it("token counts use thousands separators in the row, the preview head and the footer", async () => {
    get.mockImplementation(async (url: string) =>
      url.includes("/document")
        ? { path: "specs/a.md", type: "specs", tokens: 10398, content: "text" }
        : listing({ documents: [doc("specs/a.md", "specs", 10398)], total_files: 1, total_tokens: 100328 }),
    );
    mount();
    expect(await screen.findByText("1 file · ≈100,328 tokens total")).toBeInTheDocument();
    expect(screen.getByText("10,398 tokens")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /a\.md/ }));
    await waitFor(() => expect(screen.getAllByText("10,398 tokens")).toHaveLength(2)); // row + preview head
  });

  it("preview styles headings and lists inside its own wrapper (shared Markdown untouched)", async () => {
    get.mockImplementation(async (url: string) =>
      url.includes("/document")
        ? { path: "specs/a.md", type: "specs", tokens: 5, content: "# Title\n\n## Part\n\n- one\n- two\n\n1. first\n" }
        : listing({ documents: [doc("specs/a.md", "specs", 5)], total_files: 1, total_tokens: 5 }),
    );
    const { container } = mount();
    fireEvent.click(await screen.findByRole("button", { name: /a\.md/ }));
    const h1 = await screen.findByRole("heading", { level: 1, name: "Title" });
    expect(h1.closest(".dd-context-md")).not.toBeNull();
    expect(screen.getByRole("heading", { level: 2, name: "Part" }).closest(".dd-context-md")).not.toBeNull();
    expect(container.querySelector(".dd-context-md ul")).not.toBeNull();
    const css = Array.from(document.querySelectorAll("style"))
      .map((el) => el.textContent ?? "")
      .join("\n");
    expect(css).toMatch(/\.dd-context-md h1 \{[^}]*font-weight: 700/);
    expect(css).toMatch(/\.dd-context-md h2 \{[^}]*font-weight: 650/);
    expect(css).toMatch(/\.dd-context-md ul \{[^}]*list-style: disc/);
    expect(css).toMatch(/\.dd-context-md ol \{[^}]*list-style: decimal/);
  });

  it("AC-17: document removed → 404 → not-found text + Refresh that re-reads the listing", async () => {
    get.mockImplementation(async (url: string) => {
      if (url.includes("/document")) return fail(404, "Document not found");
      return listing({ documents: [doc("specs/a.md", "specs", 5)], total_files: 1, total_tokens: 5 });
    });
    mount();
    fireEvent.click(await screen.findByRole("button", { name: /a\.md/ }));
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("This document was not found in the clone");
    const listingCalls = () => get.mock.calls.filter(([u]) => !String(u).includes("/document")).length;
    expect(listingCalls()).toBe(1);
    fireEvent.click(within(alert).getByRole("button", { name: "Refresh" }));
    await waitFor(() => expect(listingCalls()).toBe(2));
  });
});
