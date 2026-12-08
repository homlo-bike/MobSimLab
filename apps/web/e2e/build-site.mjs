#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Build the site the screenshot tests photograph (apps/web/e2e/README.md): the static viewer
 * (docs/user/static-viewer.md) built with `--mode visual`, which shows every tab, with the example projects of
 * examples/projects. The WebAssembly engines must be built first (tools/wasm/build-*.sh), as for `pnpm build`.
 *
 *   pnpm --filter @mobsimlab/web build:visual
 *
 * Output: apps/web/dist-visual/.
 */
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, readdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const web = join(root, "apps", "web");
const site = join(web, "dist-visual");
const examples = join(root, "examples", "projects");

execFileSync(
  "pnpm",
  ["exec", "vite", "build", "--mode", "visual", "--outDir", "dist-visual", "--emptyOutDir"],
  {
    cwd: web,
    stdio: "inherit",
  },
);
const projects = join(site, "projects");
mkdirSync(projects, { recursive: true });
for (const n of readdirSync(examples))
  if (n.endsWith(".mslab")) copyFileSync(join(examples, n), join(projects, n));
execFileSync(process.execPath, [join(root, "tools", "static-site", "add-projects.mjs"), "--site", site], {
  stdio: "inherit",
});
