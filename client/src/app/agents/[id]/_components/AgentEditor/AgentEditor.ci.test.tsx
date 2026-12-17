// Covers:
// - AC-25: the editor has a "CI" tab that opens the CiTab; another agent is a new opening with one more refresh
// - AC-26: the Config tab shows no "CI gate" field
// - AC-26: a Config save sends no `ci_fail_on`
// - AC-26: a new "Fail CI on" level updates the agent the page reads (["agent", id]); an unsaved Config name survives it, and a later Config save sends that name and no `ci_fail_on`
// - NFR-6: renders under a provider that throws on a missing key
import React from "react";
import { describe, it, expect, afterEach, vi } from "vitest";
import { screen, cleanup, fireEvent, waitFor } from "@testing-library/react";
import type { Agent } from "@devdigest/shared";
import { renderCi, stubCi, makeAgent, makeRunList, makeInstallation, uid, calls_, type Router } from "@/test/ci-fixtures";
import { useAgent } from "@/lib/hooks/agents";

vi.mock("@/lib/repo-context", () => ({ useActiveRepo: () => ({ repoId: uid(11) }) }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));

import { AgentEditor } from "./AgentEditor";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const AGENT_PATH = (id: string) => `/agents/${id}`;

/** A page as the real one: the agent comes from ["agent", id], the tab is page state. */
function Page({ id }: { id: string }) {
  const { data } = useAgent(id);
  const [tab, setTab] = React.useState("config");
  return data ? <AgentEditor agent={data} tab={tab} onTab={setTab} /> : null;
}

function api(agents: Record<string, Agent>): Router {
  return (req) => {
    const m = req.path.match(/^\/agents\/([^/?]+)(\/ci-installations)?$/);
    if (req.path.startsWith("/providers/")) return { body: [] };
    if (m && m[2]) return { body: { installations: [makeInstallation(1)] } };
    if (m && req.method === "GET") return { body: agents[m[1]!] };
    if (m && req.method === "PUT") {
      const next = { ...agents[m[1]!]!, ...(req.body as object) } as Agent;
      agents[m[1]!] = next;
      return { body: next };
    }
    if (req.path === "/ci-runs/refresh" || req.path.startsWith("/ci-runs")) return { body: makeRunList([]) };
    return undefined;
  };
}

describe("AgentEditor CI tab", () => {
  it("AC-26: Config has no CI gate; a new level keeps an unsaved Config name; the Config save sends no ci_fail_on", async () => {
    const agents = { [uid(1)]: makeAgent() };
    const calls = stubCi(api(agents));
    renderCi(<Page id={uid(1)} />);
    const name = await screen.findByDisplayValue("Agent One");
    expect(screen.queryByText(/CI gate/i)).not.toBeInTheDocument();
    fireEvent.change(name, { target: { value: "Renamed, not saved" } });

    fireEvent.click(screen.getByRole("button", { name: "CI" }));
    const select = await screen.findByRole("combobox", { name: "Fail CI on" });
    fireEvent.change(select, { target: { value: "warning" } });
    await waitFor(() => expect(screen.getByRole("combobox", { name: "Fail CI on" })).toHaveValue("warning"));
    expect(calls_(calls, "PUT", AGENT_PATH(uid(1)))[0]!.body).toEqual({ ci_fail_on: "warning" });

    fireEvent.click(screen.getByRole("button", { name: "Config" }));
    expect(screen.getByDisplayValue("Renamed, not saved")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Save agent" }));
    await waitFor(() => expect(calls_(calls, "PUT", AGENT_PATH(uid(1)))).toHaveLength(2));
    const save = calls_(calls, "PUT", AGENT_PATH(uid(1)))[1]!.body as Record<string, unknown>;
    expect(save.name).toBe("Renamed, not saved");
    expect(Object.keys(save)).not.toContain("ci_fail_on");
    expect(agents[uid(1)]!.ci_fail_on).toBe("warning");
  });

  it("AC-25: another agent is a new opening with one more refresh", async () => {
    const calls = stubCi(api({}));
    const a = makeAgent();
    const b = makeAgent({ id: uid(2), name: "Agent Two" });
    const view = renderCi(<AgentEditor agent={a} tab="ci" onTab={() => {}} />);
    await screen.findByText("CI deployment");
    await waitFor(() => expect(calls_(calls, "POST", "/ci-runs/refresh")).toHaveLength(1));
    view.rerenderCi(<AgentEditor agent={a} tab="ci" onTab={() => {}} />);
    expect(calls_(calls, "POST", "/ci-runs/refresh")).toHaveLength(1);
    view.rerenderCi(<AgentEditor agent={b} tab="ci" onTab={() => {}} />);
    await waitFor(() => expect(calls_(calls, "POST", "/ci-runs/refresh")).toHaveLength(2));
  });
});
