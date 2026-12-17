// Covers:
// - AC-25: 2 installations (one outdated, no runs) -> badge "Exported to 2 repos", repository, GitHub Actions, v5, PR link, last run status + relative time + job link or "No runs yet", one "outdated" mark
// - AC-25: without installations -> "Not deployed to CI yet", "Add to CI" enabled, "Update CI config" disabled, no "Add repository"
// - AC-25: "Update CI config" opens the wizard with only the exported repositories, the first outdated one picked; "Add to CI" and "Add repository" offer every imported repository
// - AC-25: opening requests one refresh (also under StrictMode), then reads the installations and the history again
// - AC-25 / AC-24: a successful export from the wizard -> the installations are read again and the new one shows
// - AC-25: 12 runs of the agent -> the 10 newest, no agent column, "All CI runs" -> /ci-runs; no runs -> "No CI runs yet" (EC-18: the row shows the status of a skipped run)
// - AC-25: a 500 for either part -> its error and Retry in its place, the other part still shown, Retry sends a second request
// - AC-25: refresh `errors` of this agent's repository and of another one -> only the first, the rows stay; a failed refresh request -> its message above the installations
// - AC-26: "Fail CI on" Warning -> one PUT with only ci_fail_on and the installations read again; a 500 -> the stored level and the error
// - NFR-5 / U-5: repository, error texts as plain text; javascript: and http://github.com/ links are no links
// - NFR-6: renders under a provider that throws on a missing key
import { describe, it, expect, afterEach, beforeEach, vi } from "vitest";
import { screen, cleanup, fireEvent, waitFor, within } from "@testing-library/react";
import { createFormatter } from "next-intl";
import {
  renderCi,
  stubCi,
  makeAgent,
  makeExport,
  makeInstallation,
  makePreview,
  makeRunList,
  makeRepo,
  errBody,
  newClient,
  calls_,
  uid,
  TS,
  XSS,
  type Call,
  type Router,
} from "@/test/ci-fixtures";
import { ranAtText } from "@/lib/eval-format";

vi.mock("@/lib/repo-context", () => ({ useActiveRepo: () => ({ repoId: uid(13) }) }));

import { CiTab } from "./CiTab";

const AGENT = makeAgent();
const INST = `/agents/${uid(1)}/ci-installations`;
const HIST = `/ci-runs?agent_id=${uid(1)}`;
const REFRESH = "/ci-runs/refresh";
const EXPORT = `/agents/${uid(1)}/export-ci`;

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

interface Opts {
  installations?: ReturnType<typeof makeInstallation>[];
  history?: ReturnType<typeof makeRunList>;
  refresh?: Router;
  inst?: Router;
  hist?: Router;
  put?: Router;
}
function serve(o: Opts): Router {
  return (req) => {
    if (req.path === INST) return o.inst?.(req) ?? { body: { installations: o.installations ?? [] } };
    if (req.path === HIST) return o.hist?.(req) ?? { body: o.history ?? makeRunList([]) };
    if (req.path === REFRESH) return o.refresh?.(req) ?? { body: makeRunList([]) };
    if (req.path === `${EXPORT}/preview`) return { body: makePreview() };
    if (req.path === EXPORT) return { body: makeExport({ installation: makeInstallation(3) }) };
    if (req.path === "/repos") return { body: [makeRepo(1), makeRepo(2), makeRepo(3)] };
    if (req.method === "PUT") return o.put?.(req) ?? { body: makeAgent({ ci_fail_on: "warning" }) };
    return undefined;
  };
}
function mount(o: Opts = {}, strict = false) {
  const calls = stubCi(serve(o));
  return { calls, ...renderCi(<CiTab agent={AGENT} />, newClient(), { strict }) };
}
const count = (calls: Call[], method: string, path: string) => calls_(calls, method, path).length;

const TWO = [
  makeInstallation(1, { outdated: true }),
  makeInstallation(2, {
    last_run: { status: "succeeded", ran_at: TS, github_url: "https://github.com/acme/repo-2/actions/runs/7" },
  }),
];

describe("CiTab installations (AC-25)", () => {
  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date(Date.parse(TS) + 4 * 60_000));
  });

  it("shows two installations with one outdated mark, last run and 'No runs yet'", async () => {
    mount({ installations: TWO });
    await screen.findByText("acme/repo-1");
    expect(screen.getByText("Exported to 2 repos")).toBeInTheDocument();
    expect(screen.getAllByText("GitHub Actions")).toHaveLength(2);
    expect(screen.getAllByText("v5")).toHaveLength(2);
    expect(screen.getAllByRole("link", { name: "View PR" })).toHaveLength(2);
    expect(screen.getAllByText("Config in the repo is outdated")).toHaveLength(1);
    expect(screen.getByText("No runs yet")).toBeInTheDocument();
    expect(screen.getByText("succeeded")).toBeInTheDocument();
    const rel = createFormatter({ locale: "en", timeZone: "UTC" }).relativeTime(new Date(TS), {
      now: new Date(Date.parse(TS) + 4 * 60_000),
      style: "narrow",
    });
    const time = screen.getByText(rel);
    expect(time).toHaveAttribute("title", ranAtText(TS));
    expect(screen.getByRole("link", { name: "View job" })).toHaveAttribute("href", "https://github.com/acme/repo-2/actions/runs/7");
    expect(screen.getByRole("button", { name: "Add repository" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Update CI config" })).toBeEnabled();
  });

  it("EC-18: the row shows the newest workflow run's status while the history is empty", async () => {
    mount({
      installations: [makeInstallation(1, { last_run: { status: "skipped", ran_at: TS, github_url: "https://github.com/acme/repo-1/actions/runs/3" } })],
    });
    await screen.findByText("skipped");
    expect(await screen.findByText("No CI runs yet")).toBeInTheDocument();
  });

  it("one installation says 'Exported to 1 repo'; none says 'Not deployed to CI yet'", async () => {
    const one = mount({ installations: [makeInstallation(1)] });
    expect(await screen.findByText("Exported to 1 repo")).toBeInTheDocument();
    one.unmount();
    mount({ installations: [] });
    expect(await screen.findByText("Not deployed to CI yet")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Update CI config" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Add to CI" })).toBeEnabled();
    expect(screen.queryByRole("button", { name: "Add repository" })).not.toBeInTheDocument();
    expect(screen.queryByText(/^Exported to/)).not.toBeInTheDocument();
  });

  it("Update CI config opens the wizard with the exported repositories, the outdated one picked; Add offers all", async () => {
    mount({ installations: [makeInstallation(1), makeInstallation(2, { outdated: true })] });
    await screen.findByText("acme/repo-2");
    fireEvent.click(screen.getByRole("button", { name: "Update CI config" }));
    const select = await screen.findByRole("combobox", { name: "Target repository" });
    expect(within(select).getAllByRole("option").map((o) => o.textContent)).toEqual(["acme/repo-1", "acme/repo-2"]);
    expect(select).toHaveValue(uid(12));
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Add repository" }));
    const all = await screen.findByRole("combobox", { name: "Target repository" });
    await waitFor(() => expect(within(all).getAllByRole("option")).toHaveLength(3));
    expect(all).toHaveValue(uid(13));
    fireEvent.click(screen.getByRole("button", { name: "Close" }));

    fireEvent.click(screen.getByRole("button", { name: "Add to CI" }));
    const third = await screen.findByRole("combobox", { name: "Target repository" });
    await waitFor(() => expect(within(third).getAllByRole("option")).toHaveLength(3));
  });
});

describe("CiTab refresh and history (AC-25)", () => {
  it("one refresh per opening (StrictMode), then both parts are read again", async () => {
    const { calls } = mount({ installations: TWO }, true);
    await waitFor(() => expect(count(calls, "GET", INST)).toBe(2));
    await waitFor(() => expect(count(calls, "GET", HIST)).toBe(2));
    expect(count(calls, "POST", REFRESH)).toBe(1);
  });

  it("a successful export -> the installations are read again and the new one shows", async () => {
    let exported = false;
    const { calls } = mount({ inst: () => ({ body: { installations: exported ? [makeInstallation(3)] : [] } }) });
    // The opening reads twice: at once and after the refresh. Only then is another read the export's.
    await waitFor(() => expect(count(calls, "GET", INST)).toBe(2));
    await screen.findByText("Not deployed to CI yet");

    fireEvent.click(screen.getByRole("button", { name: "Add to CI" }));
    for (const ready of ["Target repository", "FILES TO CREATE", "Post results as"]) {
      await waitFor(() => expect(screen.getAllByText(ready).length).toBeGreaterThan(0));
      await waitFor(() => expect(screen.getByRole("button", { name: "Continue" })).toBeEnabled());
      fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    }
    exported = true;
    fireEvent.click(await screen.findByRole("button", { name: "Install" }));

    expect(await screen.findByText("Exported to 1 repo")).toBeInTheDocument();
    expect(screen.queryByText("Not deployed to CI yet")).not.toBeInTheDocument();
    expect(count(calls, "GET", INST)).toBe(3);
  });

  it("12 runs -> the 10 newest, no agent column, the link to /ci-runs", async () => {
    const runs = Array.from({ length: 12 }, (_, i) => ({ pr_number: 100 + i }));
    mount({ history: makeRunList(runs) });
    await screen.findByRole("table");
    const rows = screen.getAllByRole("row").slice(1);
    expect(rows).toHaveLength(10);
    expect(within(rows[0]!).getByText("#100")).toBeInTheDocument();
    expect(within(rows[9]!).getByText("#109")).toBeInTheDocument();
    expect(screen.queryByRole("columnheader", { name: "Agent" })).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "All CI runs" })).toHaveAttribute("href", "/ci-runs");
  });

  it("no runs -> 'No CI runs yet'", async () => {
    mount({});
    expect(await screen.findByText("No CI runs yet")).toBeInTheDocument();
  });

  it("a 500 for the installations shows its error, the history stays; Retry sends a second request", async () => {
    let fail = true;
    const { calls } = mount({
      history: makeRunList([{ pr_number: 77 }]),
      inst: () => (fail ? { status: 500, body: errBody("boom", "inst down") } : { body: { installations: TWO } }),
    });
    expect(await screen.findByText("Couldn't load the installations")).toBeInTheDocument();
    expect(await screen.findByText("#77")).toBeInTheDocument();
    fail = false;
    const before = count(calls, "GET", INST);
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await screen.findByText("acme/repo-1");
    expect(count(calls, "GET", INST)).toBeGreaterThan(before);
  });

  it("a 500 for the history shows its error, the installations stay; Retry sends a second request", async () => {
    let fail = true;
    const { calls } = mount({
      installations: TWO,
      hist: () => (fail ? { status: 500, body: errBody("boom", "hist down") } : { body: makeRunList([{ pr_number: 55 }]) }),
    });
    expect(await screen.findByText("Couldn't load the CI runs")).toBeInTheDocument();
    expect(screen.getByText("acme/repo-1")).toBeInTheDocument();
    fail = false;
    const before = count(calls, "GET", HIST);
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await screen.findByText("#55");
    expect(count(calls, "GET", HIST)).toBeGreaterThan(before);
  });

  it("refresh errors: only this agent's repositories, the rows stay", async () => {
    mount({
      installations: TWO,
      refresh: () => ({
        body: makeRunList(
          [],
          [
            { repo: "acme/repo-1", code: "github_unavailable", message: "rate limited" },
            { repo: "other/elsewhere", code: "github_unavailable", message: "foreign problem" },
          ],
        ),
      }),
    });
    expect(await screen.findByText("acme/repo-1 — rate limited")).toBeInTheDocument();
    expect(screen.queryByText(/foreign problem|other\/elsewhere/)).not.toBeInTheDocument();
    expect(screen.getAllByText("v5")).toHaveLength(2);
  });

  it("a failed refresh request shows its message above the installations and keeps the content", async () => {
    mount({ installations: TWO, refresh: () => ({ status: 502, body: errBody("github_unavailable", "GitHub unreachable") }) });
    expect(await screen.findByText(/Couldn't refresh from GitHub: GitHub unreachable/)).toBeInTheDocument();
    expect(screen.getByText("acme/repo-2")).toBeInTheDocument();
  });
});

describe("CiTab Fail CI on (AC-26)", () => {
  it("Warning sends one PUT with only that field and reads the installations again", async () => {
    const { calls } = mount({ installations: TWO });
    await screen.findByText("acme/repo-1");
    const select = screen.getByRole("combobox", { name: "Fail CI on" });
    expect(select).toHaveValue("critical");
    expect(within(select).getAllByRole("option").map((o) => o.textContent)).toEqual(["Never", "Critical", "Warning", "Any"]);
    expect(screen.getByText("Takes effect in a repository after Update CI config and after its PR is merged.")).toBeInTheDocument();
    const before = count(calls, "GET", INST);
    fireEvent.change(select, { target: { value: "warning" } });
    await waitFor(() => expect(count(calls, "GET", INST)).toBeGreaterThan(before));
    const puts = calls_(calls, "PUT", `/agents/${uid(1)}`);
    expect(puts).toHaveLength(1);
    expect(puts[0]!.body).toEqual({ ci_fail_on: "warning" });
  });

  it("a failed save returns the stored level and shows the error", async () => {
    mount({ installations: TWO, put: () => ({ status: 500, body: errBody("boom", "db down") }) });
    await screen.findByText("acme/repo-1");
    const select = screen.getByRole("combobox", { name: "Fail CI on" });
    fireEvent.change(select, { target: { value: "any" } });
    expect(await screen.findByText("Couldn't save the level: db down")).toBeInTheDocument();
    expect(select).toHaveValue("critical");
  });
});

describe("CiTab plain text (NFR-5)", () => {
  it("repository and error texts are literal; unsafe links are no links", async () => {
    const { container } = mount({
      installations: [
        makeInstallation(1, {
          repo: XSS,
          pr_url: "javascript:alert(1)",
          last_run: { status: "failed", ran_at: TS, github_url: "http://github.com/acme/repo-1/actions/runs/1" },
        }),
      ],
      history: makeRunList([{ agent: XSS, github_url: "https://github.com.evil.com/x" }]),
      refresh: () => ({ body: makeRunList([], [{ repo: XSS, code: "github_unavailable", message: XSS }]) }),
    });
    await screen.findByText("failed");
    await waitFor(() => expect(screen.getAllByText(new RegExp("alert\\(1\\)")).length).toBeGreaterThan(0));
    expect(container.ownerDocument.querySelector("img")).toBeNull();
    expect(screen.queryByRole("link", { name: "View PR" })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "View job" })).not.toBeInTheDocument();
  });
});
