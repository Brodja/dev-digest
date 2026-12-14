// Covers:
// - AC-53: title, subtitle, banner (positive/negative, a-b or a lines), agent picker, name, Diff / PR meta tabs, expected JSON, Cancel and Save
// - AC-54: the diff is plain text with add / delete / hunk lines marked; PR meta shows title and body, "No description" for an empty body
// - AC-55: the picker lists agents by name and preselects the draft's agent_id; null selects none
// - AC-56: "valid JSON", "invalid JSON" + "not valid JSON" / the hunk message; must_not_flag header and "assert empty"
// - AC-57: Finding skeleton appends one range; disabled for invalid JSON and for 10 ranges
// - AC-58: Save disabled for invalid JSON, no agent, or an agent that already has a case; enabled otherwise
// - AC-59: must_not_flag confirm checkbox gates Save and is unticked on every opening; none for must_find
// - AC-60: "Already an eval case: <name>" with a link to /agents/<id>?tab=evals only for the selected agent
// - AC-61: Save sends one POST (C-6), closes, toasts and invalidates the agent's case list
// - AC-62: Cancel, x and Esc send no POST
// - AC-63: draft errors eval_case_no_diff / eval_case_diff_too_large show their text with only Close; other errors show Retry -> a second GET
// - AC-64: a failed create keeps the modal and edits; name_taken and server messages are shown
// - AC-73/AC-74: edit mode: title, subtitle, no picker or checkbox, Save sends one PUT (C-7), last-run line
// - NFR-4: HTML and Markdown in titles, names, diff, PR meta and errors stay literal
// - NFR-5: renders under StrictIntl without a missing key
import { describe, it, expect, afterEach, vi } from "vitest";
import { screen, fireEvent, cleanup, waitFor, within } from "@testing-library/react";
import { EvalCaseModal } from "./EvalCaseModal";
import {
  makeAgent,
  makeCase,
  makeDraft,
  lastResult,
  renderEval,
  stubApi,
  errBody,
  uid,
  DIFF,
  type Router,
  type Call,
} from "@/test/eval-fixtures";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const DRAFT_PATH = "/findings/f1/eval-case-draft";
const posts = (calls: Call[]) => calls.filter((c) => c.method === "POST");

function routes(draft = makeDraft(), extra?: Router): Router {
  return (req) => {
    const x = extra?.(req);
    if (x) return x;
    if (req.path === DRAFT_PATH) return { body: draft };
    if (req.path === "/agents") return { body: [makeAgent(1, "Agent One"), makeAgent(2, "Agent Two")] };
    return undefined;
  };
}

async function openCreate(draft = makeDraft(), extra?: Router, onClose = vi.fn()) {
  const calls = stubApi(routes(draft, extra));
  const view = renderEval(<EvalCaseModal mode="create" findingId="f1" onClose={onClose} />);
  await screen.findByRole("button", { name: "Save" });
  await screen.findByRole("option", { name: "Agent Two" });
  return { calls, onClose, ...view };
}

const editor = () => screen.getByRole("textbox", { name: "Expected output" }) as HTMLTextAreaElement;
const picker = () => screen.getByRole("combobox") as HTMLSelectElement;
const save = () => screen.getByRole("button", { name: "Save" });

describe("EvalCaseModal create", () => {
  it("AC-53 shows the title, subtitle, banner, picker, name, tabs, JSON and footer", async () => {
    await openCreate();
    expect(screen.getByText("Eval case · draft name")).toBeInTheDocument();
    expect(screen.getByText("Seeded from an accepted finding · assert the expected output")).toBeInTheDocument();
    expect(screen.getByText("Positive case — MUST find “Found it” at src/a.ts:11-12")).toBeInTheDocument();
    expect(picker()).toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "Name" })).toHaveValue("draft name");
    expect(screen.getByRole("button", { name: "Diff" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "PR meta" })).toBeInTheDocument();
    expect(JSON.parse(editor().value)).toEqual(makeDraft().expected_output);
    expect(screen.getByRole("button", { name: "Cancel" })).toBeInTheDocument();
    expect(save()).toBeInTheDocument();
  });

  it("AC-53 dismissed finding: negative banner with a single line and the dismissed subtitle", async () => {
    const draft = makeDraft({
      kind: "must_not_flag",
      expected_output: [{ file: "src/a.ts", start_line: 11, end_line: 11, title: "Noise" }],
    });
    await openCreate(draft);
    expect(screen.getByText("Seeded from a dismissed finding · assert the expected output")).toBeInTheDocument();
    expect(screen.getByText("Negative case — MUST NOT comment on src/a.ts:11 (Noise)")).toBeInTheDocument();
  });

  it("AC-54 diff lines carry their kind and background; an empty body shows No description", async () => {
    const draft = makeDraft({ input_meta: { title: "My PR", body: "" } });
    await openCreate(draft);
    const kindOf = (text: string) => screen.getByText(text).closest("[data-kind]") as HTMLElement;
    expect(kindOf("+added line").dataset.kind).toBe("add");
    expect(kindOf("+added line").style.background).toContain("--code-add");
    expect(kindOf("-removed line").dataset.kind).toBe("del");
    expect(kindOf("-removed line").style.background).toContain("--code-del");
    expect(kindOf("@@ -1,2 +10,3 @@").dataset.kind).toBe("hunk");
    expect(kindOf("@@ -1,2 +10,3 @@").style.background).toBe("");
    fireEvent.click(screen.getByRole("button", { name: "PR meta" }));
    expect(screen.getByText("My PR")).toBeInTheDocument();
    expect(screen.getByText("No description")).toBeInTheDocument();
  });

  it("AC-55 preselects the draft's agent; a null agent selects none", async () => {
    const { unmount } = await openCreate(makeDraft({ agent_id: uid(2) }));
    expect(Array.from(picker().options).map((o) => o.textContent)).toEqual(["Select an agent", "Agent One", "Agent Two"]);
    expect(picker().value).toBe(uid(2));
    unmount();
    cleanup();
    await openCreate(makeDraft({ agent_id: null }));
    expect(picker().value).toBe("");
  });

  it("AC-56 valid JSON, broken JSON and a range outside the hunks", async () => {
    await openCreate();
    expect(screen.getByText("valid JSON")).toBeInTheDocument();
    fireEvent.change(editor(), { target: { value: "[{" } });
    expect(screen.getByText("invalid JSON")).toBeInTheDocument();
    expect(screen.getByText("not valid JSON")).toBeInTheDocument();
    fireEvent.change(editor(), { target: { value: JSON.stringify([{ file: "src/a.ts", start_line: 40, end_line: 41 }]) } });
    expect(screen.getByText("expected_output[0]: lines 40-41 are outside the diff hunks of src/a.ts")).toBeInTheDocument();
  });

  it("AC-56 must_not_flag header and badge", async () => {
    await openCreate(makeDraft({ kind: "must_not_flag" }));
    expect(screen.getByText("Expected: no finding here")).toBeInTheDocument();
    expect(screen.getByText("assert empty")).toBeInTheDocument();
  });

  it("AC-57 skeleton appends a second range; disabled for invalid JSON and for 10 ranges", async () => {
    await openCreate();
    const btn = () => screen.getByRole("button", { name: "Finding skeleton" });
    fireEvent.click(btn());
    const list = JSON.parse(editor().value);
    expect(list).toHaveLength(2);
    expect(list[1]).toEqual({ severity: "WARNING", category: "bug", title: "", file: "src/a.ts", start_line: 10, end_line: 10 });
    fireEvent.change(editor(), { target: { value: "[" } });
    expect(btn()).toBeDisabled();
    fireEvent.change(editor(), {
      target: { value: JSON.stringify(Array.from({ length: 10 }, () => ({ file: "src/a.ts", start_line: 11 }))) },
    });
    expect(btn()).toBeDisabled();
  });

  it("AC-58 each blocker alone disables Save; none enables it", async () => {
    const { unmount } = await openCreate();
    await waitFor(() => expect(save()).toBeEnabled());
    fireEvent.change(editor(), { target: { value: "[" } });
    expect(save()).toBeDisabled();
    unmount();
    cleanup();

    const noAgent = await openCreate(makeDraft({ agent_id: null }));
    expect(save()).toBeDisabled();
    noAgent.unmount();
    cleanup();

    await openCreate(makeDraft({ existing_cases: [{ id: uid(9), name: "old", owner_id: uid(1) }] }));
    expect(save()).toBeDisabled();
  });

  it("AC-59 must_not_flag needs the confirmation, unticked on every opening; must_find has none", async () => {
    const draft = makeDraft({ kind: "must_not_flag" });
    const first = await openCreate(draft);
    const box = () => screen.getByRole("checkbox", { name: "I confirm the agent must not comment on this range" });
    expect(box()).toHaveAttribute("aria-checked", "false");
    expect(save()).toBeDisabled();
    fireEvent.click(box());
    expect(save()).toBeEnabled();
    first.unmount();
    cleanup();
    await openCreate(draft);
    expect(box()).toHaveAttribute("aria-checked", "false");
    expect(save()).toBeDisabled();
    cleanup();
    await openCreate();
    expect(screen.queryByRole("checkbox")).toBeNull();
  });

  it("AC-60 shows the already-a-case link only for the selected agent", async () => {
    await openCreate(makeDraft({ existing_cases: [{ id: uid(9), name: "old case", owner_id: uid(1) }] }));
    const link = screen.getByRole("link", { name: "Already an eval case: old case" });
    expect(link).toHaveAttribute("href", `/agents/${uid(1)}?tab=evals`);
    fireEvent.change(picker(), { target: { value: uid(2) } });
    expect(screen.queryByText(/Already an eval case/)).toBeNull();
  });

  it("AC-61 Save sends one POST, closes, toasts and invalidates the agent's cases", async () => {
    const onClose = vi.fn();
    const { calls, client } = await openCreate(
      makeDraft(),
      ({ method }) => (method === "POST" ? { status: 201, body: makeCase({ name: "draft name" }) } : undefined),
      onClose,
    );
    const spy = vi.spyOn(client, "invalidateQueries");
    await waitFor(() => expect(save()).toBeEnabled());
    fireEvent.click(save());
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect(posts(calls)).toEqual([
      {
        method: "POST",
        path: `/agents/${uid(1)}/eval-cases`,
        body: { source_finding_id: uid(200), name: "draft name", expected_output: makeDraft().expected_output },
      },
    ]);
    expect(await screen.findByText("Saved eval case draft name for Agent One")).toBeInTheDocument();
    expect(spy).toHaveBeenCalledWith({ queryKey: ["eval-cases", uid(1)] });
  });

  it("AC-62 Cancel, x and Esc send no create request", async () => {
    for (const how of ["cancel", "x", "esc"] as const) {
      const onClose = vi.fn();
      const { calls, unmount } = await openCreate(makeDraft(), undefined, onClose);
      if (how === "cancel") fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
      if (how === "x") fireEvent.click(screen.getAllByRole("button", { name: "Close" })[0] as HTMLElement);
      if (how === "esc") fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
      expect(onClose).toHaveBeenCalledTimes(1);
      expect(posts(calls)).toEqual([]);
      unmount();
      cleanup();
    }
  });

  it("AC-63 no-diff and too-large drafts show their text with only a Close button", async () => {
    const cases: [string, string][] = [
      ["eval_case_no_diff", "No diff is stored for this file (binary, too large for GitHub, or not loaded), so it cannot become an eval case."],
      ["eval_case_diff_too_large", "This file's diff is larger than 64 KB and cannot become an eval case."],
    ];
    for (const [code, text] of cases) {
      stubApi((r) => (r.path === DRAFT_PATH ? { status: 409, body: errBody(code, "server words") } : undefined));
      const view = renderEval(<EvalCaseModal mode="create" findingId="f1" onClose={() => {}} />);
      expect(await screen.findByText(text)).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
      expect(screen.queryByRole("button", { name: "Cancel" })).toBeNull();
      expect(screen.queryByText("server words")).toBeNull();
      expect(screen.getAllByRole("button", { name: "Close" }).length).toBeGreaterThan(0);
      view.unmount();
      cleanup();
      vi.unstubAllGlobals();
    }
  });

  it("AC-63 another draft error shows the message and Retry repeats the GET", async () => {
    const calls = stubApi((r) => (r.path === DRAFT_PATH ? { status: 500, body: errBody("boom", "draft exploded") } : undefined));
    renderEval(<EvalCaseModal mode="create" findingId="f1" onClose={() => {}} />);
    expect(await screen.findByText("draft exploded")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(calls.filter((c) => c.path === DRAFT_PATH)).toHaveLength(2));
  });

  it("AC-64 name_taken keeps the modal and the edits; a 400 shows the server message", async () => {
    let reply = { status: 409, body: errBody("eval_case_name_taken", "ignored") };
    const { calls } = await openCreate(makeDraft(), ({ method }) => (method === "POST" ? reply : undefined));
    const edited = JSON.stringify([{ file: "src/a.ts", start_line: 12, end_line: 12 }]);
    fireEvent.change(editor(), { target: { value: edited } });
    fireEvent.change(screen.getByRole("textbox", { name: "Name" }), { target: { value: "  dup  " } });
    await waitFor(() => expect(save()).toBeEnabled());
    fireEvent.click(save());
    expect(await screen.findByText("Another eval case of this agent is already named dup")).toBeInTheDocument();
    expect(editor().value).toBe(edited);
    expect(screen.getByRole("dialog")).toBeInTheDocument();

    reply = { status: 400, body: errBody("eval_case_invalid", "name must be 1-80 characters") };
    fireEvent.click(save());
    expect(await screen.findByText("name must be 1-80 characters")).toBeInTheDocument();
    expect(editor().value).toBe(edited);
    expect(posts(calls)).toHaveLength(2);
  });

  it("NFR-4 HTML and Markdown stay literal in the banner, name, diff, PR meta and error", async () => {
    const evil = "<img src=x onerror=alert(1)>";
    const draft = makeDraft({
      name: evil,
      input_diff: DIFF.replace("+added line", `+${evil}`),
      input_meta: { title: evil, body: "**bold**" },
      expected_output: [{ file: "src/a.ts", start_line: 11, end_line: 12, title: evil }],
    });
    await openCreate(draft, ({ method }) => (method === "POST" ? { status: 400, body: errBody("eval_case_invalid", `${evil} **bold**`) } : undefined));
    expect(screen.getByText(`Positive case — MUST find “${evil}” at src/a.ts:11-12`)).toBeInTheDocument();
    expect(screen.getByText(`+${evil}`)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "PR meta" }));
    expect(screen.getByText("**bold**")).toBeInTheDocument();
    await waitFor(() => expect(save()).toBeEnabled());
    fireEvent.click(save());
    expect(await screen.findByText(`${evil} **bold**`)).toBeInTheDocument();
    expect(document.body.querySelector("img")).toBeNull();
    expect(document.body.querySelector("strong")).toBeNull();
  });
});

describe("EvalCaseModal edit", () => {
  const open = (c = makeCase({ last_result: lastResult() }), onClose = vi.fn()) => {
    const calls = stubApi((r) => (r.method === "PUT" ? { body: c } : undefined));
    renderEval(<EvalCaseModal mode="edit" evalCase={c} agentName="Agent One" onClose={onClose} />);
    return { calls, onClose };
  };

  it("AC-73 title, subtitle, editable name and JSON, read-only input, no picker or checkbox", () => {
    open(makeCase({ kind: "must_not_flag" }));
    expect(screen.getByText("Eval case · case one")).toBeInTheDocument();
    expect(screen.getByText("Agent One · simulate a PR and assert the expected output")).toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "Name" })).toHaveValue("case one");
    expect(screen.queryByRole("combobox")).toBeNull();
    expect(screen.queryByRole("checkbox")).toBeNull();
    expect(screen.getByText("+added line")).toBeInTheDocument();
    expect(save()).toBeEnabled();
  });

  it("AC-73 Save is gated by validity alone and sends one PUT (C-7)", async () => {
    const { calls, onClose } = open();
    fireEvent.change(screen.getByRole("textbox", { name: "Name" }), { target: { value: "renamed" } });
    fireEvent.change(editor(), { target: { value: "[" } });
    expect(save()).toBeDisabled();
    fireEvent.change(editor(), { target: { value: JSON.stringify([{ file: "src/a.ts", start_line: 11 }]) } });
    fireEvent.click(save());
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect(calls.filter((c) => c.method === "PUT")).toEqual([
      {
        method: "PUT",
        path: `/eval-cases/${uid(100)}`,
        body: { name: "renamed", expected_output: [{ file: "src/a.ts", start_line: 11, end_line: 11 }] },
      },
    ]);
  });

  it("AC-74 last-run line for pass, fail, unknown cost and error; nothing without a result", () => {
    const cases: [Parameters<typeof lastResult>[0], string][] = [
      [{ cost_usd: 0.23 }, "Last run passed · expected 1 finding, got 1 · 1.5s · $0.23"],
      [{ status: "fail", expected_count: 2, got_count: 0, cost_usd: null }, "Last run failed · expected 2 findings, got 0 · 1.5s · —"],
      [{ status: "error", error: "boom", duration_ms: null, cost_usd: null }, "Last run error · boom"],
    ];
    for (const [over, text] of cases) {
      open(makeCase({ last_result: lastResult(over) }));
      expect(screen.getByText(text)).toBeInTheDocument();
      cleanup();
    }
    open(makeCase({ last_result: null }));
    expect(screen.queryByText(/Last run/)).toBeNull();
  });

  it("NFR-5 edit mode renders under StrictIntl", () => {
    open();
    expect(within(screen.getByRole("dialog")).getByText("Eval case · case one")).toBeInTheDocument();
  });
});

describe("EvalCaseModal accessible names (Plan 017 polish)", () => {
  it("AC-55 the picker is the combobox named Agent, preselecting the draft's agent", async () => {
    await openCreate(makeDraft({ agent_id: uid(2) }));
    const select = screen.getByRole("combobox", { name: "Agent" }) as HTMLSelectElement;
    expect(select.value).toBe(uid(2));
  });

  it("AC-59 the confirmation checkbox is named 'I confirm the agent must not comment on this range'", async () => {
    await openCreate(makeDraft({ kind: "must_not_flag" }));
    const box = screen.getByRole("checkbox", { name: "I confirm the agent must not comment on this range" });
    expect(box).toHaveAttribute("aria-label", "I confirm the agent must not comment on this range");
  });
});
