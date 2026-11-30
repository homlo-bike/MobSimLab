/**
 * The version and build the About dialog shows, worked out when the app is built (apps/web/vite.config.ts), and
 * that the API reports from build-info.json (config/build-info.ts).
 *
 * A release passes its tag (`MOBSIMLAB_VERSION`, or a version tag such as v2026.11.3-alpha in
 * `MOBSIMLAB_BUILD`) and its commit. A build from a checkout passes `git describe --tags` in `MOBSIMLAB_BUILD`
 * (the image build cannot see the checkout's history), or the build asks git itself when it runs in the
 * checkout: v2026.11.3-alpha-5-g9dc600e shows as 2026.11.3-alpha+5, build 9dc600e, five commits after that
 * release. Without any of these the package's version shows, with build "dev".
 */

const RELEASE = String.raw`v(\d+\.\d+\.\d+(?:-[0-9A-Za-z.]+)?)`;
/** A release tag, or `git describe` some commits after one (…-5-g9dc600e), either maybe with -dirty. */
const DESCRIBED = new RegExp(`^${RELEASE}(?:-(\\d+)-g([0-9a-f]{4,40}))?(-dirty)?$`);

/**
 * Purpose: the version and build to show.
 * Inputs: `MOBSIMLAB_VERSION` and `MOBSIMLAB_BUILD` (either may be unset or empty), the package's version, and
 * a function that answers `git describe --tags --always --dirty` in the checkout (null when there is none).
 */
export function buildVersion(
  env: { version?: string; build?: string },
  pkgVersion: string,
  describe: () => string | null,
): { version: string; build: string } {
  const given = env.version?.trim().replace(/^v/, "") || null;
  const build = env.build?.trim() || describe()?.trim() || "dev";
  const m = DESCRIBED.exec(build);
  if (!m) return { version: given ?? pkgVersion, build };
  const [, release, ahead, sha, dirty] = m;
  // A release's own tag stays the build, as the release workflows pass it.
  if (!ahead) return { version: given ?? release!, build };
  return { version: given ?? `${release}+${ahead}`, build: `${sha}${dirty ?? ""}` };
}
