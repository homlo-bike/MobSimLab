import { readFileSync } from "node:fs";
import { join } from "node:path";

/** The release this API was built as: what the About dialog shows, for clients that only talk to the API. */
export interface BuildInfo {
  /** The release's version without the "v" (2026.11.3-alpha), or NOT_A_RELEASE for a build that is not one. */
  version: string;
  /** The commit the release was built from, shortened to 7 characters, or "dev". */
  build: string;
}

/** The version of a build that was not given a release version: it must not read like a release (#356). */
export const NOT_A_RELEASE = "0.0.0-dev";

/**
 * Purpose: the version and build from `build-info.json` next to the API's `package.json`, which the image build
 * writes (deploy/Dockerfile); without it, or without a version in it, NOT_A_RELEASE and "dev".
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
  const build = text(info.build) || "dev";
  // A release tag as the build (the static viewer's builds) is the version; a commit is shown short.
  const tagged = /^v\d+\.\d+\.\d+(-[0-9A-Za-z.]+)?$/.test(build) ? build.slice(1) : "";
  return {
    version: text(info.version).replace(/^v/, "") || tagged || NOT_A_RELEASE,
    build: /^[0-9a-f]{40}$/.test(build) ? build.slice(0, 7) : build,
  };
}

/** The running API's version and build, read once. */
export const BUILD_INFO = readBuildInfo();
