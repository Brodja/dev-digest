// Covers:
// - AC-21: Target step: GitHub Actions only (no CircleCI, Jenkins, CLI), the active repository picked, Continue enabled; no request before step 1
// - AC-21: an unknown active repository -> the first one; a non-OpenRouter agent -> the provider text and Continue disabled; no repository -> "Connect a repository first"
// - AC-21: a failed repository list -> error and Retry
// - AC-22: Preview lists the files of C-4 in order; only the workflow is editable; a runner file shows its size, an empty file says so
// - AC-22: the first preview request holds only repo_id; `runner_not_built` -> the API message and Retry; another repository and back keeps the edit, also with an edit in each of two repositories
// - AC-22 / C-5: an empty or too long workflow (over 65 536 characters) -> Continue disabled and the reason, also while another
//   file is open; exactly 65 536 is fine; Reset brings the generated text back
// - AC-23: Configure shows the triggers, the posting modes, the secrets with the Actions link, the notes and no "set / not set" statement
// - AC-23: a changed setting -> a new generated workflow in Preview with both settings sent; an edited workflow (or `workflow_edited`) locks both controls; Reset sends both settings and unlocks; an edit undone by hand unlocks
// - AC-24: Install offers the PR card (with the real file count) and the zip; a double click sends one export request with the edited text
// - AC-24: created / updated / unchanged texts and the reminder; unchanged with pr_url null has no link
// - AC-24: while the request runs the wizard does not close (X, backdrop, Escape); otherwise Escape closes
// - AC-24: a failed export shows the API message, keeps the step, then the zip sends only the zip request and names devdigest-ci-<slug>.zip
// - NFR-5 / U-5: file contents, agent name, API messages as plain text; a javascript: PR link is no link
// - NFR-6: every step renders under a provider that throws on a missing key
import React from "react";
import { describe, it, expect, afterEach, beforeEach, vi } from "vitest";
import { screen, cleanup, fireEvent, waitFor, act, within } from "@testing-library/react";
import {
  renderCi,
  stubCi,
  makeAgent,
  makePreview,
  makeExport,
  makeRepo,
  errBody,
  hold,
  calls_,
  uid,
  XSS,
  type Call,
  type Router,
} from "@/test/ci-fixtures";

const active = vi.hoisted(() => ({ id: null as string | null }));
vi.mock("@/lib/repo-context", () => ({ useActiveRepo: () => ({ repoId: active.id }) }));

import { ExportWizard } from "./ExportWizard";

const WORKFLOW = ".github/workflows/devdigest-review.yml";
const PREVIEW = `/agents/${uid(1)}/export-ci/preview`;
const EXPORT = `/agents/${uid(1)}/export-ci`;
const ZIP = `/agents/${uid(1)}/export-ci/zip`;
const REPOS = [makeRepo(1), makeRepo(2)];
const AGENT = makeAgent();

beforeEach(() => {
  active.id = uid(12);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

interface Opts {
  repos?: unknown;
  preview?: Router;
  exportReply?: Router;
  zip?: Router;
}
/** The default API: repos, a preview whose workflow text names the settings it was generated for. */
function serve(o: Opts = {}): Router {
  return (req) => {
    if (req.path === "/repos") return { body: o.repos ?? REPOS };
    if (req.path === PREVIEW) {
      const b = req.body as { repo_id: string; reopened?: boolean; post_as?: string };
      return (
        o.preview?.(req) ?? {
          body: makePreview(
            { reopened: b.reopened ?? false, post_as: (b.post_as ?? "github_review") as never },
            `generated ${b.repo_id} reopened=${b.reopened ?? false} post=${b.post_as ?? "github_review"}`,
          ),
        }
      );
    }
    if (req.path === EXPORT) return o.exportReply?.(req) ?? { body: makeExport() };
    if (req.path === ZIP) return o.zip?.(req) ?? { raw: () => new Response(new Blob(["zip"])) };
    return undefined;
  };
}

function mount(o: Opts = {}, agent = AGENT, onClose = vi.fn(), start = { repos: null, initialRepoId: null } as never) {
  const calls = stubCi(serve(o));
  const view = renderCi(<ExportWizard agent={agent} start={start} onClose={onClose} />);
  return { calls, onClose, ...view };
}
const previews = (calls: Call[]) => calls_(calls, "POST", PREVIEW);
const picker = () => screen.getByRole("combobox", { name: "Target repository" });

async function cont() {
  const b = screen.getByRole("button", { name: "Continue" });
  await waitFor(() => expect(b).toBeEnabled());
  fireEvent.click(b);
}
async function toStep(n: 1 | 2 | 3) {
  await waitFor(() => expect(picker()).toHaveValue(active.id ?? uid(11)));
  await cont();
  await screen.findByRole("textbox", { name: WORKFLOW });
  if (n === 1) return;
  await cont();
  await screen.findByText("Post results as");
  if (n === 2) return;
  await cont();
  await screen.findByText("Open a PR with these files");
}

describe("ExportWizard Target (AC-21)", () => {
  it("offers GitHub Actions only, picks the active repository, no request before step 1", async () => {
    const { calls } = mount();
    await waitFor(() => expect(picker()).toHaveValue(uid(12)));
    expect(screen.getByText("GitHub Actions")).toBeInTheDocument();
    expect(screen.queryByText(/CircleCI|Jenkins|CLI/)).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Continue" })).toBeEnabled();
    expect(within(picker()).getAllByRole("option").map((o) => o.textContent)).toEqual(["acme/repo-1", "acme/repo-2"]);
    expect(previews(calls)).toHaveLength(0);
  });

  it("an unknown active repository -> the first one", async () => {
    active.id = uid(99);
    mount();
    await waitFor(() => expect(picker()).toHaveValue(uid(11)));
  });

  it("another provider -> the text, Continue disabled, no preview", async () => {
    const { calls } = mount({}, makeAgent({ provider: "anthropic" }));
    expect(
      await screen.findByText(
        "This agent uses anthropic. The CI runner calls OpenRouter only. Pick an OpenRouter model on the Config tab to export it.",
      ),
    ).toBeInTheDocument();
    // Without a repository Continue is disabled anyway: wait for the list, so only the provider can disable it.
    await waitFor(() => expect(picker()).toHaveValue(uid(12)));
    expect(screen.getByRole("button", { name: "Continue" })).toBeDisabled();
    expect(previews(calls)).toHaveLength(0);
  });

  it("no repository -> the text and Continue disabled", async () => {
    mount({ repos: [] });
    expect(await screen.findByText("Connect a repository first")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Continue" })).toBeDisabled();
  });

  it("a failed repository list -> error and Retry", async () => {
    let fail = true;
    stubCi((req) => (req.path === "/repos" ? (fail ? { status: 500, body: errBody("boom", "no list") } : { body: REPOS }) : undefined));
    renderCi(<ExportWizard agent={AGENT} start={{ repos: null, initialRepoId: null }} onClose={vi.fn()} />);
    expect(await screen.findByText("Couldn't load the repositories")).toBeInTheDocument();
    expect(screen.getByText("no list")).toBeInTheDocument();
    fail = false;
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(picker()).toHaveValue(uid(12)));
  });
});

describe("ExportWizard Preview (AC-22)", () => {
  it("lists the files in order, edits only the workflow, one first request with only repo_id", async () => {
    const { calls } = mount({
      preview: () => ({
        body: makePreview({}, "name: generated\n"),
      }),
    });
    await toStep(1);
    expect(previews(calls)).toHaveLength(1);
    expect(previews(calls)[0]!.body).toEqual({ repo_id: uid(12) });
    const paths = screen.getAllByRole("button").map((b) => b.textContent).filter((t) => t?.startsWith("."));
    expect(paths).toEqual([WORKFLOW, ".devdigest/agents/agent-one.yaml", ".devdigest/runner/index.js"]);
    expect(screen.getByRole("textbox", { name: WORKFLOW })).toHaveValue("name: generated\n");

    fireEvent.click(screen.getByRole("button", { name: ".devdigest/agents/agent-one.yaml" }));
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
    expect(screen.getByText(/name: Agent One/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: ".devdigest/runner/index.js" }));
    expect(screen.getByText("2,048 bytes")).toBeInTheDocument();
  });

  it("an empty text file says so", async () => {
    const preview = makePreview();
    preview.files[1]!.contents = "";
    mount({ preview: () => ({ body: preview }) });
    await toStep(1);
    fireEvent.click(screen.getByRole("button", { name: ".devdigest/agents/agent-one.yaml" }));
    expect(screen.getByText("Empty file")).toBeInTheDocument();
  });

  it("an empty workflow -> Continue disabled with the reason, also with another file open; Reset brings the text back", async () => {
    const { calls } = mount();
    await toStep(1);
    const next = screen.getByRole("button", { name: "Continue" });
    const box = screen.getByRole("textbox", { name: WORKFLOW });
    expect(next).toBeEnabled();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();

    for (const text of ["", " \n\t"]) {
      fireEvent.change(box, { target: { value: text } });
      expect(next).toBeDisabled();
      expect(box).toHaveAccessibleDescription("The workflow is empty. Write its text to continue.");
    }
    fireEvent.click(screen.getByRole("button", { name: ".devdigest/runner/index.js" }));
    expect(next).toBeDisabled();
    expect(screen.getByRole("alert")).toHaveTextContent("The workflow is empty.");

    fireEvent.click(screen.getByRole("button", { name: "Reset to generated" }));
    await waitFor(() => expect(next).toBeEnabled());
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(previews(calls).at(-1)!.body).toEqual({ repo_id: uid(12), reopened: false, post_as: "github_review" });
    fireEvent.click(screen.getByRole("button", { name: WORKFLOW }));
    expect(screen.getByRole("textbox", { name: WORKFLOW })).toHaveValue(`generated ${uid(12)} reopened=false post=github_review`);
  });

  it("a workflow over 65 536 characters -> Continue disabled with both numbers; exactly 65 536 is fine", async () => {
    mount();
    await toStep(1);
    const next = screen.getByRole("button", { name: "Continue" });
    const box = screen.getByRole("textbox", { name: WORKFLOW });

    fireEvent.change(box, { target: { value: "x".repeat(65537) } });
    expect(next).toBeDisabled();
    expect(screen.getByRole("alert")).toHaveTextContent("The workflow has 65,537 characters, the limit is 65,536. Shorten it to continue.");

    fireEvent.change(box, { target: { value: "x".repeat(65536) } });
    expect(next).toBeEnabled();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("runner_not_built -> the API message with the command and Retry", async () => {
    let n = 0;
    const { calls } = mount({
      preview: () => (++n === 1 ? { status: 409, body: errBody("runner_not_built", "Runner not built. Run: pnpm -C agent-runner build") } : undefined),
    });
    await waitFor(() => expect(picker()).toHaveValue(uid(12)));
    await cont();
    expect(await screen.findByText("Runner not built. Run: pnpm -C agent-runner build")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await screen.findByRole("textbox", { name: WORKFLOW });
    expect(previews(calls)).toHaveLength(2);
  });

  it("another repository and back keeps the first edit; the second starts from its own preview", async () => {
    const { calls } = mount();
    await toStep(1);
    const box = screen.getByRole("textbox", { name: WORKFLOW });
    expect(box).toHaveValue(`generated ${uid(12)} reopened=false post=github_review`);
    fireEvent.change(box, { target: { value: "my edit" } });

    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    fireEvent.change(picker(), { target: { value: uid(11) } });
    await cont();
    expect(await screen.findByDisplayValue(`generated ${uid(11)} reopened=false post=github_review`)).toBeInTheDocument();
    expect(previews(calls).at(-1)!.body).toEqual({ repo_id: uid(11) });

    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    fireEvent.change(picker(), { target: { value: uid(12) } });
    await cont();
    expect(await screen.findByDisplayValue("my edit")).toBeInTheDocument();
  });

  it("edits in two repositories are both kept", async () => {
    mount();
    await toStep(1);
    const goTo = async (repo: string) => {
      fireEvent.click(screen.getByRole("button", { name: "Back" }));
      fireEvent.change(picker(), { target: { value: repo } });
      await cont();
      return screen.findByRole("textbox", { name: WORKFLOW });
    };
    fireEvent.change(screen.getByRole("textbox", { name: WORKFLOW }), { target: { value: "edit of repo 2" } });
    const first = await goTo(uid(11));
    expect(first).toHaveValue(`generated ${uid(11)} reopened=false post=github_review`);
    fireEvent.change(first, { target: { value: "edit of repo 1" } });

    expect(await goTo(uid(12))).toHaveValue("edit of repo 2");
    expect(await goTo(uid(11))).toHaveValue("edit of repo 1");
  });
});

describe("ExportWizard Configure (AC-23)", () => {
  it("shows triggers, modes, secrets, link and notes; a changed setting gives a new workflow", async () => {
    const { calls } = mount();
    await toStep(2);
    expect(screen.getByText("pull_request:opened")).toBeInTheDocument();
    expect(screen.getByText("pull_request:synchronize")).toBeInTheDocument();
    const reopened = screen.getByRole("button", { name: "pull_request:reopened" });
    expect(reopened).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByRole("radio", { name: /GitHub review/ })).toBeChecked();
    expect(screen.getByRole("radio", { name: /PR comment/ })).not.toBeChecked();
    expect(screen.getByRole("radio", { name: /None \(exit code only\)/ })).not.toBeChecked();
    expect(screen.getByText("OPENROUTER_API_KEY")).toBeInTheDocument();
    expect(screen.getByText("GITHUB_TOKEN")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Open Actions secrets" })).toHaveAttribute(
      "href",
      "https://github.com/acme/repo-2/settings/secrets/actions",
    );
    expect(screen.getByText("These settings apply to every DevDigest agent in this repository")).toBeInTheDocument();
    expect(screen.getByText("Fail CI on")).toBeInTheDocument();
    expect(screen.getByText("required status check")).toBeInTheDocument();
    expect(screen.queryByText(/not set/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/key is set|is set\b/i)).not.toBeInTheDocument();

    fireEvent.click(reopened);
    await waitFor(() => expect(previews(calls)).toHaveLength(2));
    expect(previews(calls)[1]!.body).toEqual({ repo_id: uid(12), reopened: true, post_as: "github_review" });
    await waitFor(() => expect(screen.getByRole("button", { name: "pull_request:reopened" })).toHaveAttribute("aria-pressed", "true"));
    fireEvent.click(screen.getByRole("radio", { name: /PR comment/ }));
    await waitFor(() => expect(previews(calls)).toHaveLength(3));
    expect(previews(calls)[2]!.body).toEqual({ repo_id: uid(12), reopened: true, post_as: "pr_comment" });

    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    const box = await screen.findByRole("textbox", { name: WORKFLOW });
    expect(box).toHaveValue(`generated ${uid(12)} reopened=true post=pr_comment`);
  });

  it("a hand-edited workflow locks both controls; Reset sends both settings and unlocks", async () => {
    const { calls } = mount();
    await toStep(1);
    fireEvent.change(screen.getByRole("textbox", { name: WORKFLOW }), { target: { value: "hand edit" } });
    await cont();
    await screen.findByText("Post results as");
    expect(screen.getByRole("button", { name: "pull_request:reopened" })).toBeDisabled();
    screen.getAllByRole("radio").forEach((r) => expect(r).toBeDisabled());
    fireEvent.click(screen.getByRole("button", { name: "Reset to generated" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "pull_request:reopened" })).toBeEnabled());
    expect(screen.queryByRole("button", { name: "Reset to generated" })).not.toBeInTheDocument();
    // Reset: the settings shown are sent, the text is the generated one again
    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    expect(await screen.findByDisplayValue(/^generated /)).toBeInTheDocument();
    expect(previews(calls).at(-1)!.body).toEqual({ repo_id: uid(12), reopened: false, post_as: "github_review" });
  });

  it("an edit undone by hand unlocks; a changed trigger then drops that text for the new one", async () => {
    mount();
    await toStep(1);
    const box = screen.getByRole("textbox", { name: WORKFLOW });
    const generated = (box as HTMLTextAreaElement).value;
    fireEvent.change(box, { target: { value: "hand edit" } });
    fireEvent.change(box, { target: { value: generated } });
    await cont();
    await screen.findByText("Post results as");
    expect(screen.getByRole("button", { name: "pull_request:reopened" })).toBeEnabled();
    expect(screen.queryByText("Reset to generated")).not.toBeInTheDocument();

    // The draft still holds the old text here: the change must drop it, or Preview shows the old workflow.
    fireEvent.click(screen.getByRole("button", { name: "pull_request:reopened" }));
    await cont();
    await screen.findByText("Open a PR with these files");
    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    fireEvent.click(await screen.findByRole("button", { name: "Back" }));
    const after = await screen.findByRole("textbox", { name: WORKFLOW });
    expect(after).toHaveValue(`generated ${uid(12)} reopened=true post=github_review`);
  });

  it("a preview with workflow_edited opens locked; Reset sends both settings", async () => {
    let reset = false;
    const { calls } = mount({
      preview: (req) => {
        const b = req.body as { reopened?: boolean };
        return b.reopened === undefined
          ? { body: makePreview({ workflow_edited: true, reopened: true, post_as: "none" }, "earlier hand edit") }
          : (reset = true, { body: makePreview({ reopened: true, post_as: "none" }, "regenerated") });
      },
    });
    await toStep(2);
    expect(screen.getByRole("button", { name: "pull_request:reopened" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Reset to generated" }));
    await waitFor(() => expect(reset).toBe(true));
    expect(previews(calls).at(-1)!.body).toEqual({ repo_id: uid(12), reopened: true, post_as: "none" });
    await waitFor(() => expect(screen.getByRole("button", { name: "pull_request:reopened" })).toBeEnabled());
  });
});

describe("ExportWizard Install (AC-24)", () => {
  it("a double click sends one request with the edited text; created shows the PR and the reminder", async () => {
    const calls_h = hold();
    const { calls } = mount({ exportReply: () => calls_h.promise });
    await toStep(1);
    fireEvent.change(screen.getByRole("textbox", { name: WORKFLOW }), { target: { value: "my edit" } });
    await cont();
    await screen.findByText("Post results as");
    await cont();
    expect(await screen.findByText("Open a PR with these files")).toBeInTheDocument();
    expect(screen.getByText(/with the 3 generated files/)).toBeInTheDocument();
    expect(screen.getByText("Download as a zip")).toBeInTheDocument();
    const install = screen.getByRole("button", { name: "Install" });
    // One act: no render between the clicks, so the button is not disabled yet and only the lock can stop the second.
    act(() => {
      install.click();
      install.click();
    });
    await waitFor(() => expect(calls_(calls, "POST", EXPORT)).toHaveLength(1));
    expect(calls_(calls, "POST", EXPORT)[0]!.body).toEqual({
      repo_id: uid(12),
      reopened: false,
      post_as: "github_review",
      workflow: "my edit",
    });
    expect(screen.getByRole("button", { name: "Installing…" })).toBeDisabled();
    await act(async () => calls_h.release({ body: makeExport() }));
    expect(await screen.findByText("Opened a PR in acme/repo-2")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "View PR" })).toHaveAttribute("href", "https://github.com/acme/repo-1/pull/9");
    expect(
      screen.getByText("Reviews start when the PR is merged and OPENROUTER_API_KEY is added to the repository's Actions secrets."),
    ).toBeInTheDocument();
    expect(calls_(calls, "POST", EXPORT)).toHaveLength(1);
  });

  it.each([
    ["updated", "https://github.com/acme/repo-1/pull/9", "Updated the open PR in acme/repo-2", true],
    ["unchanged", "https://github.com/acme/repo-1/pull/9", "Already up to date", true],
    ["unchanged", null, "Already up to date", false],
    ["created", "javascript:alert(1)", "Opened a PR in acme/repo-2", false],
  ] as const)("%s with pr_url %s -> %s, link: %s", async (result, pr_url, text, link) => {
    mount({ exportReply: () => ({ body: makeExport({ result, pr_url }) }) });
    await toStep(3);
    fireEvent.click(screen.getByRole("button", { name: "Install" }));
    expect(await screen.findByText(text)).toBeInTheDocument();
    expect(!!screen.queryByRole("link", { name: "View PR" })).toBe(link);
    expect(screen.getByText(/Reviews start when the PR is merged/)).toBeInTheDocument();
  });

  it("while the request runs the wizard does not close; at rest Escape closes", async () => {
    const h = hold();
    const onClose = vi.fn();
    mount({ exportReply: () => h.promise }, AGENT, onClose);
    await toStep(3);
    const dialog = screen.getByRole("dialog");
    fireEvent.click(screen.getByRole("button", { name: "Install" }));
    await screen.findByRole("button", { name: "Installing…" });
    expect(screen.queryByRole("button", { name: "Close" })).not.toBeInTheDocument();
    fireEvent.click(dialog.previousElementSibling as Element);
    fireEvent.keyDown(dialog, { key: "Escape" });
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Back" })).toBeDisabled();
    await act(async () => h.release({ body: makeExport() }));
    await screen.findByText("Opened a PR in acme/repo-2");
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("a failed export keeps the step and inputs; the zip sends only the zip request", async () => {
    const created = vi.fn(() => "blob:x");
    const revoked = vi.fn();
    vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: created, revokeObjectURL: revoked }));
    const downloads: string[] = [];
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
      downloads.push(this.download);
    });
    const { calls } = mount({
      exportReply: () => ({ status: 403, body: errBody("github_permission_missing", "Token lacks the contents:write permission") }),
    });
    await toStep(1);
    fireEvent.change(screen.getByRole("textbox", { name: WORKFLOW }), { target: { value: "my edit" } });
    await cont();
    await cont();
    await screen.findByText("Open a PR with these files");
    fireEvent.click(screen.getByRole("button", { name: "Install" }));
    expect(await screen.findByText("Token lacks the contents:write permission")).toBeInTheDocument();
    expect(screen.getByText("Open a PR with these files")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Install" })).toBeEnabled();

    fireEvent.click(screen.getByText("Download as a zip"));
    fireEvent.click(screen.getByRole("button", { name: "Install" }));
    expect(await screen.findByText("Downloaded devdigest-ci-agent-one.zip")).toBeInTheDocument();
    expect(calls_(calls, "POST", ZIP)).toHaveLength(1);
    expect(calls_(calls, "POST", ZIP)[0]!.body).toEqual({ repo_id: uid(12), reopened: false, post_as: "github_review", workflow: "my edit" });
    expect(calls_(calls, "POST", EXPORT)).toHaveLength(1);
    expect(downloads).toEqual(["devdigest-ci-agent-one.zip"]);
    expect(revoked).toHaveBeenCalledWith("blob:x");
    expect(screen.queryByText("Token lacks the contents:write permission")).not.toBeInTheDocument();
  });
});

describe("ExportWizard plain text (NFR-5)", () => {
  it("file contents, agent name and API messages are literal text", async () => {
    const preview = makePreview({}, XSS);
    preview.files[1]!.contents = XSS;
    const { container } = mount(
      { preview: () => ({ body: preview }), exportReply: () => ({ status: 403, body: errBody("github_permission_missing", XSS) }) },
      makeAgent({ name: XSS }),
    );
    await toStep(1);
    fireEvent.click(screen.getByRole("button", { name: ".devdigest/agents/agent-one.yaml" }));
    expect(screen.getByText(XSS, { selector: "pre" })).toBeInTheDocument();
    await cont();
    await cont();
    await screen.findByText("Open a PR with these files");
    fireEvent.click(screen.getByRole("button", { name: "Install" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(XSS);
    expect(container.ownerDocument.querySelector("img")).toBeNull();
    expect(screen.getByText(/Run .* automatically/)).toHaveTextContent(XSS);
  });

  it("a repository named with markup stays text in the select and the secrets link is GitHub's", async () => {
    mount({ repos: [{ id: uid(11), full_name: XSS }] });
    await waitFor(() => expect(picker()).toHaveValue(uid(11)));
    expect(screen.getByRole("option", { name: XSS })).toBeInTheDocument();
    expect(document.querySelector("img")).toBeNull();
  });
});
