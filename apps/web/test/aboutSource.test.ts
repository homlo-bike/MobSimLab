import { describe, expect, it } from "vitest";
import { GITHUB_URL, sourceUrl } from "../src/shell/about";

describe("sourceUrl", () => {
  it("links a commit build to that commit", () => {
    expect(sourceUrl("2026.12.28", "abc1234")).toBe(`${GITHUB_URL}/tree/abc1234`);
  });
  it("links a git describe build to its commit, also when changed locally", () => {
    expect(sourceUrl("2026.12.28", "v2026.12.28-3-gabc1234")).toBe(`${GITHUB_URL}/tree/abc1234`);
    expect(sourceUrl("2026.12.28", "v2026.12.28-3-gabc1234-dirty")).toBe(`${GITHUB_URL}/tree/abc1234`);
  });
  it("links a tag build to its tag", () => {
    expect(sourceUrl("", "v2026.12.28")).toBe(`${GITHUB_URL}/tree/v2026.12.28`);
    expect(sourceUrl("", "v2026.11.1-alpha")).toBe(`${GITHUB_URL}/tree/v2026.11.1-alpha`);
    expect(sourceUrl("", "v2026.12.28-dirty")).toBe(`${GITHUB_URL}/tree/v2026.12.28`);
    expect(sourceUrl("", "v2026.11.1-alpha-dirty")).toBe(`${GITHUB_URL}/tree/v2026.11.1-alpha`);
  });
  it("falls back to the release tag, then to the repository", () => {
    expect(sourceUrl("2026.12.28", "dev")).toBe(`${GITHUB_URL}/tree/v2026.12.28`);
    expect(sourceUrl("0.0.0-dev", "dev")).toBe(GITHUB_URL);
    expect(sourceUrl("dev", "dev")).toBe(GITHUB_URL);
  });
});
