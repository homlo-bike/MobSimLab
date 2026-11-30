import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { serverVersion } from "../src/agents/mcp.tools";
import { readBuildInfo } from "../src/config/build-info";

const dir = (files: Record<string, string>) => {
  const d = mkdtempSync(join(tmpdir(), "msl-build-"));
  for (const [name, text] of Object.entries(files)) writeFileSync(join(d, name), text);
  return d;
};

describe("the API's version and build (#342)", () => {
  it("reads what the image build wrote, and shows the commit short", () => {
    const info = readBuildInfo(
      dir({
        "package.json": '{"version":"0.1.0"}',
        "build-info.json":
          '{"version":"v2026.11.3-alpha","build":"1dc3df1a2b3c4d5e6f708192a3b4c5d6e7f80910"}',
      }),
    );
    expect(info).toEqual({ version: "2026.11.3-alpha", build: "1dc3df1" });
    // What an MCP client reads in `initialize`.
    expect(serverVersion(info)).toBe("2026.11.3-alpha+1dc3df1");
  });

  it("falls back to the package's version and dev without the file, or with an empty or odd one", () => {
    expect(readBuildInfo(dir({ "package.json": '{"version":"0.1.0"}' }))).toEqual({
      version: "0.1.0",
      build: "dev",
    });
    const odd = dir({
      "package.json": '{"version":"0.1.0"}',
      "build-info.json": '{"version":"","build":"<script>"}',
    });
    expect(readBuildInfo(odd)).toEqual({ version: "0.1.0", build: "dev" });
    // A release tag as the build is the version.
    const tag = dir({ "package.json": "{}", "build-info.json": '{"version":"","build":"v2026.11.2-alpha"}' });
    expect(readBuildInfo(tag).version).toBe("2026.11.2-alpha");
    // A build from a checkout some commits after a release, as the About dialog shows it.
    const after = dir({
      "package.json": "{}",
      "build-info.json": '{"version":"","build":"v2026.11.3-alpha-5-g9dc600e"}',
    });
    expect(readBuildInfo(after)).toEqual({ version: "2026.11.3-alpha+5", build: "9dc600e" });
  });
});
