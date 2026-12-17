// Covers:
// - AC-27: a row of every status -> verdict, findings, cost, duration, status text and the job link
// - AC-27: PR 12 -> "#12" linked to GitHub and the first 7 characters of the commit; no PR number -> "—" and the 7 characters
// - AC-27: a failed row shows the text of every reason; a skipped row shows "Not installed on the base branch"
// - AC-27 / EC-13: no agent, null findings/cost/duration/verdict, an empty commit -> "—"; 0 findings -> "0"
// - AC-27: the time column is the full local time (ranAtText), compared with the same formatter
// - AC-25: showAgent=false drops the agent column
// - NFR-5 / U-5: agent name, reason and verdict as text, `<img onerror>` stays literal; a javascript: job link is no link
// - NFR-6: renders under a provider that throws on a missing key
import { describe, it, expect, afterEach } from "vitest";
import { render, screen, cleanup, within } from "@testing-library/react";
import { CiRunsTable } from "./CiRunsTable";
import { StrictIntl } from "@/test/strict-intl";
import { CI_MESSAGES, makeCiRun, uid, SHA, XSS } from "@/test/ci-fixtures";
import { ranAtText } from "@/lib/eval-format";
import { formatCost } from "@/components/RunCostBadge";
import { formatSeconds } from "@/lib/run-format";
import type { CiRun } from "@devdigest/shared";

afterEach(cleanup);

const view = (runs: CiRun[], showAgent = true) =>
  render(
    <StrictIntl messages={CI_MESSAGES}>
      <CiRunsTable runs={runs} showAgent={showAgent} />
    </StrictIntl>,
  );
const rowsOf = () => screen.getAllByRole("row").slice(1);

describe("CiRunsTable", () => {
  it("AC-27: a succeeded row shows every field; the PR and job are GitHub links", () => {
    const run = makeCiRun();
    view([run]);
    const row = within(rowsOf()[0]!);
    expect(row.getByText(ranAtText(run.ran_at).split(" ")[0]!)).toBeInTheDocument();
    expect(row.getByText(ranAtText(run.ran_at).split(" ")[1]!)).toBeInTheDocument();
    expect(row.getByText("acme/web")).toBeInTheDocument();
    expect(row.getByRole("link", { name: "#12" })).toHaveAttribute("href", "https://github.com/acme/web/pull/12");
    expect(row.getByText(SHA.slice(0, 7))).toBeInTheDocument();
    expect(row.getByText("Agent One")).toBeInTheDocument();
    expect(row.getByText("Changes requested")).toBeInTheDocument();
    expect(row.getByText("3")).toBeInTheDocument();
    expect(row.getByText(formatCost(0.0123))).toBeInTheDocument();
    expect(row.getByText(formatSeconds(4200))).toBeInTheDocument();
    expect(row.getByText("succeeded")).toBeInTheDocument();
    expect(row.getByRole("link", { name: "View job" })).toHaveAttribute("href", run.github_url);
    expect(screen.getByRole("columnheader", { name: "Agent" })).toBeInTheDocument();
  });

  it("AC-27: running, skipped and each failed reason", () => {
    const reasons = ["agent_failed", "no_result", "invalid_result", "cancelled"] as const;
    const texts = [
      "The agent could not finish its review",
      "No result file",
      "The result file is not valid",
      "The run was cancelled",
    ];
    view([
      makeCiRun({ id: uid(1), status: "running", verdict: null }),
      makeCiRun({ id: uid(2), status: "skipped", verdict: null }),
      ...reasons.map((reason, i) => makeCiRun({ id: uid(3 + i), status: "failed", reason, verdict: null })),
    ]);
    const rows = rowsOf();
    expect(within(rows[0]!).getByText("running")).toBeInTheDocument();
    expect(within(rows[1]!).getByText("skipped")).toBeInTheDocument();
    expect(within(rows[1]!).getByText("Not installed on the base branch")).toBeInTheDocument();
    texts.forEach((text, i) => {
      expect(within(rows[2 + i]!).getByText("failed")).toBeInTheDocument();
      expect(within(rows[2 + i]!).getByText(text)).toBeInTheDocument();
    });
    expect(screen.getAllByText("Not installed on the base branch")).toHaveLength(1);
  });

  it("AC-27 / EC-13: unknown values are an em dash, zero findings is 0", () => {
    view([
      makeCiRun({
        id: uid(1),
        pr_number: null,
        agent_id: null,
        agent: null,
        commit_sha: "",
        verdict: null,
        findings_count: null,
        cost_usd: null,
        duration_ms: null,
        status: "failed",
        reason: "agent_failed",
        github_url: "javascript:alert(1)",
      }),
      makeCiRun({ id: uid(2), pr_number: null, findings_count: 0, verdict: "approve" }),
    ]);
    const [a, b] = rowsOf();
    // pr, commit, agent, verdict, findings, cost, duration and the job fallback
    expect(within(a!).getAllByText("—")).toHaveLength(8);
    expect(within(a!).queryByRole("link")).not.toBeInTheDocument();
    expect(within(b!).getByText("0")).toBeInTheDocument();
    expect(within(b!).getByText("Approved")).toBeInTheDocument();
    // no PR number, but the 7 characters of the commit
    expect(within(b!).getByText("—")).toBeInTheDocument();
    expect(within(b!).getByText(SHA.slice(0, 7))).toBeInTheDocument();
    expect(within(b!).queryByRole("link", { name: /#/ })).not.toBeInTheDocument();
  });

  it("AC-25: without the agent column", () => {
    view([makeCiRun()], false);
    expect(screen.queryByRole("columnheader", { name: "Agent" })).not.toBeInTheDocument();
    expect(screen.queryByText("Agent One")).not.toBeInTheDocument();
  });

  it("NFR-5 / U-5: API text is plain text, a javascript: job link is no link", () => {
    const { container } = view([
      // not parsed: a value the contract would refuse is what a newer API could send
      {
        ...makeCiRun({ agent: XSS, status: "failed", github_url: "javascript:alert(1)", repo: XSS }),
        verdict: XSS,
        reason: XSS,
      } as unknown as CiRun,
    ]);
    expect(container.querySelector("img")).toBeNull();
    expect(screen.getAllByText(XSS).length).toBeGreaterThanOrEqual(3);
    expect(screen.queryByRole("link", { name: "View job" })).not.toBeInTheDocument();
  });
});
