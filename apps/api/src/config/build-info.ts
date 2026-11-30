import { readFileSync } from "node:fs";
import { join } from "node:path";
import { buildVersion } from "../shared/buildVersion";

/** The release this API was built as: what the About dialog shows, for clients that only talk to the API. */
export interface BuildInfo {
  /** The release's version without the "v" (2026.11.3-alpha), or the package's version in development. */
  version: string;
  /** The commit the release was built from, shortened to 7 characters, or "dev". */
  build: string;
}

/**
 * Purpose: the version and build from `build-info.json` next to the API's `package.json`, which the image build
 * writes (deploy/Dockerfile); without it, the package's version and "dev".
 * Inputs: the API's root directory (tests pass their own).
 */
export function readBuildInfo(root = join(__dirname, "..", "..")): BuildInfo {
  const json = (name: string): Record<string, unknown> => {
    try {
      const v = JSON.parse(readFileSync(join(root, name), "utf8")) as unknown;
      return v && typeof v === "object" ? (v as Record<string, unknown>) : {};
    } catch {
      return {};
    }
  };
  const info = json("build-info.json");
  const text = (v: unknown) => (typeof v === "string" && /^[0-9A-Za-z.+_-]{1,60}$/.test(v) ? v : "");
  // As the About dialog: a release tag, or `git describe` after one, names the version (shared/buildVersion.ts).
  const { version, build } = buildVersion(
    { version: text(info.version), build: text(info.build) },
    text(json("package.json").version) || "0.0.0",
    () => null,
  );
  // A commit is shown short.
  return { version, build: /^[0-9a-f]{40}$/.test(build) ? build.slice(0, 7) : build };
}

/** The running API's version and build, read once. */
export const BUILD_INFO = readBuildInfo();
