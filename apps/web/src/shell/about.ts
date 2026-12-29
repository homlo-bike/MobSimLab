/** Where the source, documentation and policies live (shown in the About dialog and on the sign-in page). */
export const GITHUB_URL = "https://github.com/homlo-bike/MobSimLab";
export const DOCS_URL = `${GITHUB_URL}/tree/main/docs`;
export const ISSUES_URL = `${GITHUB_URL}/issues`;
export const SECURITY_URL = `${GITHUB_URL}/blob/main/SECURITY.md`;
export const LICENCE_URL = `${GITHUB_URL}/blob/main/LICENSE`;

/** Version and build, set by Vite at build time (`MOBSIMLAB_BUILD` names the build, for example a commit). */
export const APP_VERSION: string = __APP_VERSION__;
export const APP_BUILD: string = __APP_BUILD__;

/**
 * Purpose: where the source code of the running version is, as the AGPL asks (section 13): the commit or tag the
 * build names, else the release's tag, else the main branch.
 * Inputs: the version and build the About dialog shows (a commit, or `git describe` such as
 * `v2026.12.28-3-gabc1234` or `v2026.12.28-dirty`). Output: a GitHub URL. Side effects: none.
 */
export function sourceUrl(version: string, build: string): string {
  build = build.replace(/-dirty$/, "");
  const described = build.match(/-g([0-9a-f]{7,40})$/);
  if (described) return `${GITHUB_URL}/tree/${described[1]}`;
  if (/^[0-9a-f]{7,40}$/.test(build)) return `${GITHUB_URL}/tree/${build}`;
  const tag = build.match(/^(v\d+\.\d+\.\d+(?:-[0-9A-Za-z.]+)?)$/);
  if (tag) return `${GITHUB_URL}/tree/${tag[1]}`;
  if (/^v?20\d\d\.\d+\.\d+(-[0-9A-Za-z.]+)?$/.test(version))
    return `${GITHUB_URL}/tree/v${version.replace(/^v/, "")}`;
  return GITHUB_URL;
}

/** The source code of this build. */
export const SOURCE_URL = sourceUrl(APP_VERSION, APP_BUILD);

/** The licence and notice texts of every third-party package, served next to the web app (deploy/Dockerfile). */
export const THIRD_PARTY_URL = "/third-party-licenses.txt";

/** Main open-source components and their licences; the rest are in THIRD_PARTY_URL. */
export const COMPONENTS = [
  ["MapLibre GL JS", "BSD-3-Clause"],
  ["React", "MIT"],
  ["NestJS", "MIT"],
  ["PostgreSQL", "PostgreSQL"],
  ["PostGIS", "GPL-2.0-or-later"],
  ["Eclipse SUMO", "EPL-2.0 OR GPL-2.0-or-later"],
  ["AequilibraE", "MIT with attribution"],
  ["OpenStreetMap data", "ODbL"],
] as const;
