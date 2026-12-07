import { describe, it, expect } from "vitest";
import { ApiError } from "@/lib/api";
import { briefErrorKind, briefFailure } from "./helpers";

// Plan 011 H1, H11-H13 (pure part): which brief error is "no brief yet", "no API key" or a plain failure.
// The code strings are the server's C-8 table: brief_not_generated (404 GET), brief_model_unconfigured (409 POST).
const err = (status: number, code: string, message = "msg") => new ApiError(message, status, code);

describe("briefErrorKind", () => {
  it("maps brief_not_generated to none, brief_model_unconfigured to unconfigured, anything else to error", () => {
    expect(briefErrorKind(err(404, "brief_not_generated"))).toBe("none");
    expect(briefErrorKind(err(409, "brief_model_unconfigured"))).toBe("unconfigured");
    expect(briefErrorKind(err(502, "brief_failed"))).toBe("error");
    expect(briefErrorKind(err(502, "brief_bad_output"))).toBe("error");
    expect(briefErrorKind(err(429, "rate_limited"))).toBe("error");
    expect(briefErrorKind(err(500, "internal_error"))).toBe("error");
    expect(briefErrorKind(err(404, "not_found"))).toBe("error");
    expect(briefErrorKind(new ApiError("down", 0, "network_error"))).toBe("error");
    expect(briefErrorKind(new Error("plain"))).toBe("error");
    expect(briefErrorKind(undefined)).toBe("error");
  });
});

describe("briefFailure", () => {
  it("is null with no error, and for a read that says no brief exists yet (AC-32: not an error)", () => {
    expect(briefFailure(null, null)).toBeNull();
    expect(briefFailure(undefined, undefined)).toBeNull();
    expect(briefFailure(null, err(404, "brief_not_generated"))).toBeNull();
  });

  it("a failed read is a load failure with its own message (AC-44)", () => {
    expect(briefFailure(null, err(500, "internal_error", "Something broke"))).toEqual({
      source: "load",
      kind: "error",
      message: "Something broke",
    });
  });

  it("a failed generation is a generate failure; a missing key is its own kind (AC-42, AC-43)", () => {
    expect(briefFailure(err(502, "brief_failed", "timed out"), null)).toEqual({
      source: "generate",
      kind: "error",
      message: "timed out",
    });
    expect(briefFailure(err(409, "brief_model_unconfigured", "no key"), null)).toMatchObject({
      source: "generate",
      kind: "unconfigured",
    });
    // a generation never answers "no brief yet": if it does, it is an error to show
    expect(briefFailure(err(404, "brief_not_generated"), null)).toMatchObject({ source: "generate", kind: "error" });
  });

  it("a failed generation wins over a failed read", () => {
    expect(briefFailure(err(502, "brief_failed", "timed out"), err(500, "internal_error"))).toMatchObject({
      source: "generate",
    });
  });
});
