import { describe, it, expect, afterEach } from "vitest";
import { render, screen, cleanup, fireEvent, within } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import type { ContextUsedBy } from "@devdigest/shared";
import messages from "../../../../../../../../../messages/en/context.json";
import { UsedByMenu } from "./UsedByMenu";

const errors: string[] = [];
afterEach(() => {
  // NFR-7: no message key missing.
  expect(errors.splice(0)).toEqual([]);
  cleanup();
});

const usedBy = (name: string, id: string): ContextUsedBy => ({ agent_id: id, agent_name: name, via: "agent" });

function mount(list: ContextUsedBy[]) {
  return render(
    <NextIntlClientProvider
      locale="en"
      messages={{ context: messages }}
      onError={(e) => errors.push(e.message)}
      getMessageFallback={({ namespace, key }) => {
        errors.push(`fallback ${namespace}.${key}`);
        return "MISSING";
      }}
    >
      <UsedByMenu usedBy={list} />
    </NextIntlClientProvider>,
  );
}

describe("UsedByMenu", () => {
  it("shows 'Used by 2 agents' and on click lists each agent linking to its Context tab", () => {
    mount([usedBy("Security Reviewer", "a1111111-1111-4111-8111-111111111111"), usedBy("General", "b2222222-2222-4222-8222-222222222222")]);
    const button = screen.getByRole("button", { name: "Used by 2 agents" });
    expect(screen.queryByRole("list")).toBeNull();
    fireEvent.click(button);
    const menu = screen.getByRole("list", { name: "Agents using this document" });
    const links = within(menu).getAllByRole("link");
    expect(links.map((l) => l.textContent)).toEqual(["Security Reviewer", "General"]);
    expect(links[0]).toHaveAttribute("href", "/agents/a1111111-1111-4111-8111-111111111111?tab=context");
    expect(links[1]).toHaveAttribute("href", "/agents/b2222222-2222-4222-8222-222222222222?tab=context");
  });

  it("is disabled with 'Used by 0 agents' when no agent uses the document", () => {
    mount([]);
    expect(screen.getByRole("button", { name: "Used by 0 agents" })).toBeDisabled();
  });
});
