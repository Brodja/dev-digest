// Covers:
// - AC-84: title v<old> -> v<new> (older by ran_at is old), subtitle for one or two datasets, % -> % cards with ▲/▼ n pt, cost card, "—" without delta, Close
// - AC-85: "System prompt diff", legend, removed words struck on the delete background, added words on the add background, unchanged plain
// - EC-30: equal prompts render one plain <pre> with no add/del span
// - AC-87: different datasets -> the warning above the cards; equal -> none
// - AC-88: one line per partial run: "... 1 errored case(s) — its metrics cover 4 of 5 cases."
// - AC-89: a failed detail GET shows the error and Retry repeats that GET; a failed background read keeps the comparison
// - NFR-4: both system prompts render as plain text
// - NFR-5: renders under StrictIntl without a missing key
import { describe, it, expect, afterEach, vi } from "vitest";
import { screen, fireEvent, cleanup, waitFor } from "@testing-library/react";
import type { EvalRunDetail } from "@devdigest/shared";
import { CompareModal } from "./CompareModal";
import { wordDiff, orderRuns } from "./helpers";
import { makeDetail, renderEval, stubApi, errBody, uid, type Router } from "@/test/eval-fixtures";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const V6 = makeDetail({
  id: uid(1), agent_version: 6, ran_at: "2026-12-01T10:00:00.000Z", dataset_version: 3,
  recall: 0.5, precision: 0.8, grounding_pass_rate: null, cost_usd: 0.31,
  system_prompt: "You review code. Be strict.",
});
const V7 = makeDetail({
  id: uid(2), agent_version: 7, ran_at: "2026-12-02T10:00:00.000Z", dataset_version: 3,
  recall: 0.75, precision: 0.6, grounding_pass_rate: null, cost_usd: 0.12,
  system_prompt: "You review code. Be very strict.",
});

const serve = (...d: EvalRunDetail[]): Router => ({ path }) => {
  const hit = d.find((x) => path === `/eval-runs/${x.id}`);
  return hit ? { body: hit } : undefined;
};

function open(a: EvalRunDetail, b: EvalRunDetail, extra?: Router) {
  stubApi((r) => extra?.(r) ?? serve(a, b)(r));
  return renderEval(<CompareModal runIds={[a.id, b.id]} onClose={() => {}} />);
}

describe("CompareModal", () => {
  it("AC-84 cards, deltas and header with the older run as old (ids passed newest first)", async () => {
    open(V7, V6);
    expect(await screen.findByText("Compare runs · v6 → v7")).toBeInTheDocument();
    expect(screen.getByText("Old prompt vs new — metric deltas and prompt diff on dataset d3")).toBeInTheDocument();
    expect(screen.getByText("50% → 75%")).toBeInTheDocument();
    expect(screen.getByText("▲ 25pt")).toBeInTheDocument();
    expect(screen.getByText("80% → 60%")).toBeInTheDocument();
    expect(screen.getByText("▼ 20pt")).toBeInTheDocument();
    expect(screen.getByText("— → —")).toBeInTheDocument(); // grounding null: no delta
    expect(screen.getByText("0.31 → 0.12")).toBeInTheDocument();
    const fall = screen.getByText("▼ 0.19");
    expect(fall.style.color).toContain("--ok");
    expect(screen.getAllByRole("button", { name: "Close" }).length).toBeGreaterThan(0);
  });

  it("AC-84 two datasets in the subtitle", async () => {
    open(V6, makeDetail({ ...V7, dataset_version: 4 }));
    expect(await screen.findByText("Old prompt vs new — metric deltas and prompt diff on datasets d3 / d4")).toBeInTheDocument();
  });

  it("AC-85 added words on the add background, unchanged plain, legend", async () => {
    open(V6, V7);
    await screen.findByText("System prompt diff");
    expect(screen.getByText("v6 (old)")).toBeInTheDocument();
    expect(screen.getByText("v7 (new)")).toBeInTheDocument();
    const added = document.querySelector("[data-diff='add']") as HTMLElement;
    expect(added.textContent?.trim()).toBe("very");
    expect(added.style.background).toContain("--code-add");
    expect(document.querySelector("[data-diff='del']")).toBeNull();
    expect(document.querySelector("pre")?.textContent).toBe("You review code. Be very strict.");
  });

  it("AC-85 removed words struck through on the delete background", async () => {
    open(V7, makeDetail({ ...V6, id: uid(3), ran_at: "2026-12-03T10:00:00.000Z", agent_version: 8 }));
    await screen.findByText("System prompt diff");
    const del = document.querySelector("[data-diff='del']") as HTMLElement;
    expect(del.textContent?.trim()).toBe("very");
    expect(del.style.background).toContain("--code-del");
    expect(del.style.textDecoration).toContain("line-through");
  });

  it("EC-30 equal prompts: one plain pre, no add/del span", async () => {
    open(V6, makeDetail({ ...V7, system_prompt: V6.system_prompt }));
    await screen.findByText("System prompt diff");
    expect(document.querySelectorAll("pre")).toHaveLength(1);
    expect(document.querySelector("[data-diff]")).toBeNull();
    expect(document.querySelector("pre")?.textContent).toBe(V6.system_prompt);
  });

  it("AC-87 warns on different datasets, not on equal ones", async () => {
    const view = open(V6, makeDetail({ ...V7, dataset_version: 4 }));
    expect(await screen.findByText("Different case sets: d3 vs d4 — metric deltas are not comparable.")).toBeInTheDocument();
    view.unmount();
    cleanup();
    open(V6, V7);
    await screen.findByText("System prompt diff");
    expect(screen.queryByText(/Different case sets/)).toBeNull();
  });

  it("AC-88 a partial run: errored and covered counts, one line per partial run", async () => {
    const p6 = makeDetail({ ...V6, status: "partial", cases_total: 5, cases_errored: 1, cases_passed: 3, cases_failed: 1 });
    const p7 = makeDetail({ ...V7, status: "partial", cases_total: 5, cases_errored: 2, cases_passed: 2, cases_failed: 1 });
    open(p6, p7);
    expect(await screen.findByText("Run v6 finished with 1 errored case(s) — its metrics cover 4 of 5 cases.")).toBeInTheDocument();
    expect(screen.getByText("Run v7 finished with 2 errored case(s) — its metrics cover 3 of 5 cases.")).toBeInTheDocument();
  });

  it("AC-89 a failed detail GET shows the error; Retry repeats that GET", async () => {
    let fail = true;
    const calls = stubApi((r) => {
      if (r.path === `/eval-runs/${V7.id}` && fail) return { status: 500, body: errBody("boom", "detail exploded") };
      return serve(V6, V7)(r);
    });
    renderEval(<CompareModal runIds={[V6.id, V7.id]} onClose={() => {}} />);
    expect(await screen.findByText("detail exploded")).toBeInTheDocument();
    fail = false;
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(calls.filter((c) => c.path === `/eval-runs/${V7.id}`)).toHaveLength(2));
    expect(calls.filter((c) => c.path === `/eval-runs/${V6.id}`)).toHaveLength(1);
    expect(await screen.findByText("Compare runs · v6 → v7")).toBeInTheDocument();
  });

  it("AC-89 a failed background read of a detail keeps the comparison", async () => {
    let fail = false;
    stubApi((r) => (fail ? { status: 500, body: errBody("boom", "detail exploded") } : serve(V6, V7)(r)));
    const { client } = renderEval(<CompareModal runIds={[V6.id, V7.id]} onClose={() => {}} />);
    await screen.findByText("Compare runs · v6 → v7");
    fail = true;
    await client.refetchQueries({ queryKey: ["eval-run", V7.id] });
    await waitFor(() => expect(client.getQueryState(["eval-run", V7.id])?.status).toBe("error"));
    expect(screen.queryByText("detail exploded")).toBeNull();
    expect(screen.queryByText("Could not load the run details.")).toBeNull();
    expect(screen.getByText("Compare runs · v6 → v7")).toBeInTheDocument();
    expect(screen.getByText("50% → 75%")).toBeInTheDocument();
  });

  it("NFR-4 prompts with HTML and Markdown stay literal", async () => {
    const evil = "<img src=x onerror=alert(1)> **bold**";
    open(makeDetail({ ...V6, system_prompt: evil }), makeDetail({ ...V7, system_prompt: `${evil} <b>x</b>` }));
    await screen.findByText("System prompt diff");
    expect(document.querySelector("pre")?.textContent).toBe(`${evil} <b>x</b>`);
    expect(document.body.querySelector("img, strong, b")).toBeNull();
  });
});

describe("CompareModal helpers", () => {
  it("wordDiff marks only the changed words; orderRuns sorts by ran_at", () => {
    expect(wordDiff("a b c", "a x c")).toEqual([
      { text: "a ", kind: "same" },
      { text: "b", kind: "del" },
      { text: "x", kind: "add" },
      { text: " c", kind: "same" },
    ]);
    expect(orderRuns(V7, V6)).toEqual([V6, V7]);
  });
});

describe("CompareModal polish (Plan 017 AC-84)", () => {
  it("v6/v7: '0.21 → 0.23' and '▲ 0.02' in --crit (cost rose)", async () => {
    open(makeDetail({ ...V6, cost_usd: 0.21 }), makeDetail({ ...V7, cost_usd: 0.23 }));
    expect(await screen.findByText("0.21 → 0.23")).toBeInTheDocument();
    expect(screen.getByText("▲ 0.02").style.color).toContain("--crit");
  });

  it("Escape calls onClose once and the keydown does not reach a window listener", async () => {
    const onClose = vi.fn();
    const onWindowKey = vi.fn();
    window.addEventListener("keydown", onWindowKey);
    try {
      stubApi(serve(V6, V7));
      renderEval(<CompareModal runIds={[V6.id, V7.id]} onClose={onClose} />);
      const title = await screen.findByText("Compare runs · v6 → v7");
      fireEvent.keyDown(title, { key: "Escape" });
      expect(onClose).toHaveBeenCalledTimes(1);
      expect(onWindowKey).not.toHaveBeenCalled();
    } finally {
      window.removeEventListener("keydown", onWindowKey);
    }
  });
});
