// Covers:
// - AC-65: the editor tabs in order Config, Skills, Context, Evals; tab="evals" renders the Evals tab
// - T6: the Evals tab offers no New case, per-row play or Run case control
// - NFR-5: the editor with the Evals tab renders under StrictIntl without a missing key
import { describe, it, expect, afterEach, vi } from "vitest";
import { screen, cleanup } from "@testing-library/react";
import type { Agent } from "@devdigest/shared";
import { AgentEditor } from "./AgentEditor";
import { makeAgent, makeCase, renderEval, stubApi, uid } from "@/test/eval-fixtures";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const AGENT = makeAgent(1, "Agent One") as unknown as Agent;

function mount(tab: string) {
  stubApi(({ path }) => {
    if (path === `/agents/${uid(1)}/eval-cases`) return { body: { agent_id: uid(1), dataset_version: 2, cases: [makeCase()] } };
    if (path === `/agents/${uid(1)}/eval-runs`) return { body: { agent_id: uid(1), runs: [] } };
    return { body: [] };
  });
  return renderEval(<AgentEditor agent={AGENT} tab={tab} onTab={() => {}} />);
}

describe("AgentEditor Evals tab", () => {
  it("AC-65 tab order is Config, Skills, Context, Evals", () => {
    mount("config");
    const labels = ["Config", "Skills", "Context", "Evals"];
    const buttons = labels.map((n) => screen.getByRole("button", { name: n }));
    for (let i = 1; i < buttons.length; i++) {
      const prev = buttons[i - 1] as HTMLElement;
      expect(prev.compareDocumentPosition(buttons[i] as HTMLElement) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    }
    expect(screen.queryByText("Eval cases")).toBeNull();
  });

  it("AC-65 tab=evals renders the Evals tab, without New case or Run case controls", async () => {
    mount("evals");
    expect(await screen.findByText("Eval cases")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Run all evals" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /new case|run case/i })).toBeNull();
  });
});
