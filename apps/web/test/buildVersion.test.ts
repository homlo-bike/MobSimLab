import { describe, expect, it } from "vitest";
import { buildVersion } from "../src/shell/buildVersion";

const none = () => null;

describe("the version the About dialog shows", () => {
  it("takes a release's version and commit as the release workflows pass them", () => {
    expect(buildVersion({ version: "v2026.11.3-alpha", build: "9dc600e6abc" }, "0.1.0", none)).toEqual({
      version: "2026.11.3-alpha",
      build: "9dc600e6abc",
    });
    // The static viewer passes the tag as the build.
    expect(buildVersion({ build: "v2026.11.3-alpha" }, "0.1.0", none)).toEqual({
      version: "2026.11.3-alpha",
      build: "v2026.11.3-alpha",
    });
  });

  it("names the release a checkout was built after, and how many commits after it", () => {
    // Passed to the image build, or asked of git in the checkout.
    const after = { version: "2026.11.3-alpha+5", build: "9dc600e" };
    expect(buildVersion({ build: "v2026.11.3-alpha-5-g9dc600e" }, "0.1.0", none)).toEqual(after);
    expect(buildVersion({}, "0.1.0", () => "v2026.11.3-alpha-5-g9dc600e\n")).toEqual(after);
    expect(buildVersion({}, "0.1.0", () => "v2026.11.3-alpha-5-g9dc600e-dirty")).toEqual({
      version: "2026.11.3-alpha+5",
      build: "9dc600e-dirty",
    });
    expect(buildVersion({}, "0.1.0", () => "v2026.11.3-alpha")).toEqual({
      version: "2026.11.3-alpha",
      build: "v2026.11.3-alpha",
    });
  });

  it("falls back to the package's version without a tag", () => {
    expect(buildVersion({}, "0.1.0", none)).toEqual({ version: "0.1.0", build: "dev" });
    expect(buildVersion({ build: "dev" }, "0.1.0", () => "v2026.11.3-alpha")).toEqual({
      version: "0.1.0",
      build: "dev",
    });
    // A clone without tags: the commit only.
    expect(buildVersion({}, "0.1.0", () => "9dc600e")).toEqual({ version: "0.1.0", build: "9dc600e" });
  });
});
