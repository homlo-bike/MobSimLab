// Assembles desktop/runtime for this operating system (CI, .github/workflows/release-desktop.yml):
//   runtime/app      the built API (with its production node_modules and WebAssembly), web app, migrations, OSM style
//   runtime/node     this Node.js binary, which runs the API
//   runtime/python   a relocatable Python 3.12 (python-build-standalone, via uv) with the worker, SUMO and the kernels
// PostgreSQL with PostGIS and the OpenStreetMap tools (runtime/conda, and runtime/pgsql on Windows) are added by
// the workflow before this runs.
//   node scripts/assemble-runtime.mjs --app <built app folder> --wheels <folder with the mobsim-kernels wheel>
import { execFileSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { parseArgs } from "node:util";

const { values } = parseArgs({
  options: {
    app: { type: "string" },
    wheels: { type: "string" },
    out: { type: "string", default: "runtime" },
  },
});
if (!values.app || !values.wheels) throw new Error("--app and --wheels are required");
const win = process.platform === "win32";
const repo = resolve(import.meta.dirname, "..", "..");
const out = resolve(values.out);
const log = (m) => process.stdout.write(`${m}\n`);
const sh = (cmd, args, opts = {}) => execFileSync(cmd, args, { stdio: "inherit", ...opts });

mkdirSync(out, { recursive: true });

log("app: API, web app, migrations, OSM style");
rmSync(join(out, "app"), { recursive: true, force: true });
cpSync(resolve(values.app), join(out, "app"), { recursive: true, verbatimSymlinks: true });

// The app's packages are installed on Linux (release-desktop.yml, app job), so a package that ships its native
// binary as one package per platform only has Linux's there. Add this platform's from the npm registry, at the
// version the app has. @resvg/resvg-js renders agent SVG exports as PNG (apps/api/src/simulation/project-runs.ts).
const NATIVE = {
  "@resvg/resvg-js": {
    "darwin-arm64": "darwin-arm64",
    "darwin-x64": "darwin-x64",
    "linux-arm64": "linux-arm64-gnu",
    "linux-x64": "linux-x64-gnu",
    "win32-arm64": "win32-arm64-msvc",
    "win32-x64": "win32-x64-msvc",
  },
};
for (const [pkg, suffixes] of Object.entries(NATIVE)) {
  const modules = join(out, "app", "api", "node_modules");
  const suffix = suffixes[`${process.platform}-${process.arch}`];
  if (!suffix) throw new Error(`${pkg} has no native package for ${process.platform}-${process.arch}`);
  const target = `${pkg}-${suffix}`;
  if (existsSync(join(modules, target, "package.json"))) continue;
  const { version } = JSON.parse(readFileSync(join(modules, pkg, "package.json"), "utf8"));
  const tmp = mkdtempSync(join(tmpdir(), "native-"));
  log(`app: adding ${target}@${version}`);
  // Installed into an empty folder, then copied: npm never touches the app's own node_modules.
  execFileSync(
    "npm",
    [
      "install",
      "--no-save",
      "--no-package-lock",
      "--ignore-scripts",
      "--prefix",
      tmp,
      `${target}@${version}`,
    ],
    {
      stdio: "inherit",
      shell: win,
    },
  );
  cpSync(join(tmp, "node_modules", ...target.split("/")), join(modules, target), { recursive: true });
  rmSync(tmp, { recursive: true, force: true });
}

log(`node: ${process.version}`);
rmSync(join(out, "node"), { recursive: true, force: true });
const nodeTarget = win ? join(out, "node", "node.exe") : join(out, "node", "bin", "node");
mkdirSync(dirname(nodeTarget), { recursive: true });
cpSync(process.execPath, nodeTarget);

log("python: 3.12 from python-build-standalone");
sh("uv", ["python", "install", "3.12"]);
// uv may answer through its "cpython-3.12-…" link to the patch release's folder; copy the real folder, not the link.
const found = realpathSync(
  execFileSync("uv", ["python", "find", "--managed-python", "3.12"], { encoding: "utf8" }).trim(),
);
// …/cpython-3.12.x-<platform>/bin/python3.12 (or …\python.exe on Windows): copy the whole installation.
const pyRoot = win ? dirname(found) : dirname(dirname(found));
rmSync(join(out, "python"), { recursive: true, force: true });
cpSync(pyRoot, join(out, "python"), { recursive: true, verbatimSymlinks: true });
const python = win ? join(out, "python", "python.exe") : join(out, "python", "bin", "python3");

log("python: worker dependencies from worker/uv.lock (with the SUMO extra), the worker and the kernels");
const req = join(tmpdir(), `mobsimlab-worker-${process.pid}.txt`);
writeFileSync(
  req,
  execFileSync(
    "uv",
    ["export", "--frozen", "--no-dev", "--extra", "sim", "--no-emit-project", "--no-header", "--no-hashes"],
    { cwd: join(repo, "worker"), encoding: "utf8" },
  ),
);
const pip = ["pip", "install", "--python", python, "--break-system-packages", "--no-cache"];
if (lstatSync(join(out, "python")).isSymbolicLink()) throw new Error("runtime/python must be a real folder");
sh("uv", [...pip, "-r", req]);
const wheels = readdirSync(resolve(values.wheels))
  .filter((f) => f.endsWith(".whl"))
  .map((f) => join(resolve(values.wheels), f));
if (!wheels.length) throw new Error(`no wheel in ${values.wheels}`);
sh("uv", [...pip, "--no-deps", join(repo, "worker"), ...wheels]);
rmSync(req);
// C headers and manual pages are not needed to run.
for (const dir of ["include", "share/man"])
  rmSync(join(out, "python", dir), { recursive: true, force: true });

for (const p of [nodeTarget, python, join(out, "app", "api", "dist", "main.js")])
  if (!existsSync(p)) throw new Error(`missing ${p}`);
log(`runtime assembled in ${out}`);
