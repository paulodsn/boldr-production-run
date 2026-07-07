import { describe, it, expect } from "vitest";
import { normalizeBound } from "#root/server";

describe("normalizeBound", () => {
  it("anchors a bare `from` date to the start of the day", () => {
    expect(normalizeBound("2026-06-01", "start")).toBe("2026-06-01T00:00:00.000");
  });

  it("anchors a bare `to` date to the end of the day (inclusive range)", () => {
    expect(normalizeBound("2026-06-30", "end")).toBe("2026-06-30T23:59:59.999");
  });

  it("passes a full ISO datetime through unchanged", () => {
    expect(normalizeBound("2026-06-15T12:34:56", "start")).toBe(
      "2026-06-15T12:34:56",
    );
  });

  it("rejects missing / blank input", () => {
    expect(normalizeBound(undefined, "start")).toBeNull();
    expect(normalizeBound("", "start")).toBeNull();
    expect(normalizeBound("   ", "start")).toBeNull();
  });

  it("rejects non-string input", () => {
    expect(normalizeBound(12345, "start")).toBeNull();
    expect(normalizeBound(["2026-01-01"], "start")).toBeNull();
  });

  it("rejects an impossible calendar date that the regex alone would accept", () => {
    expect(normalizeBound("2026-13-40", "start")).toBeNull();
  });

  it("rejects garbage", () => {
    expect(normalizeBound("not-a-date", "start")).toBeNull();
  });
});
