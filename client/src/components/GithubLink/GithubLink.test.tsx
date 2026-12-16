// Covers:
// - NFR-5: a link leads only to https://github.com/ - https, a github.com/ path
// - NFR-5: javascript:, http://github.com/, https://github.com.evil.com/, null and empty give no anchor, only the fallback
// - AC-23: the secrets link of a repository is https://github.com/<owner>/<repo>/settings/secrets/actions
import { describe, it, expect, afterEach } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import { GithubLink } from "./GithubLink";
import { githubSecretsUrl, safeGithubUrl } from "@/lib/github-urls";

afterEach(cleanup);

describe("GithubLink", () => {
  it("renders an anchor for a github.com https url, opened safely in a new tab", () => {
    render(<GithubLink href="https://github.com/acme/web/pull/1">PR</GithubLink>);
    const a = screen.getByRole("link", { name: "PR" });
    expect(a).toHaveAttribute("href", "https://github.com/acme/web/pull/1");
    expect(a).toHaveAttribute("target", "_blank");
    expect(a.getAttribute("rel")).toContain("noopener");
  });

  it.each([
    ["javascript:alert(1)"],
    ["http://github.com/acme/web"],
    ["https://github.com.evil.com/acme"],
    ["https://evil.com/https://github.com/"],
    [""],
    [null],
  ])("NFR-5: %s gives no link, the fallback shows", (href) => {
    render(
      <GithubLink href={href} fallback={<span>fallback</span>}>
        text
      </GithubLink>,
    );
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
    expect(screen.queryByText("text")).not.toBeInTheDocument();
    expect(screen.getByText("fallback")).toBeInTheDocument();
    expect(safeGithubUrl(href)).toBeNull();
  });

  it("AC-23: the Actions secrets page of a repository", () => {
    expect(githubSecretsUrl("acme/web")).toBe("https://github.com/acme/web/settings/secrets/actions");
  });
});
