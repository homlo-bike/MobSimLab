import { describe, expect, it, vi } from "vitest";

describe("borders that cannot be read", () => {
  it("answer no country, so the callers ask Overpass", async () => {
    vi.resetModules();
    vi.doMock("@rapideditor/country-coder", () => {
      throw new Error("the package is missing");
    });
    const { borderCodesAt, borderCountryAt } = await import("../src/gateway/country-borders.js");
    expect(await borderCountryAt(36.29, 33.51)).toBeNull();
    expect(await borderCodesAt([[36.29, 33.51]])).toEqual({ codes: [], missed: true });
    vi.doUnmock("@rapideditor/country-coder");
  });
});
