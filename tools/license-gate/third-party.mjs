#!/usr/bin/env node
// Collects the licence and NOTICE texts of the third-party packages MobSimLab ships, and writes them as one text
// file (THIRD_PARTY_LICENSES.txt), so the image, the desktop app and the static viewer carry the notices their
// MIT, BSD, Apache-2.0 and other dependencies ask for (docs/compliance/license-compliance-report.md §0).
//
//   node third-party.mjs npm <pnpm licenses list --prod --json output> <out.json>
//   node third-party.mjs cargo <cargo metadata --format-version 1 output> <out.json>
//   node third-party.mjs python <site-packages folder> <out.json>
//   node third-party.mjs render <THIRD_PARTY_LICENSES.txt> <in.json>...
//
// The first three run where the packages are installed (the texts are read from the packages' own folders) and
// write a list of { ecosystem, name, version, license, texts: [{ file, text }] }. render merges such lists and
// prints each distinct text once, under the packages that carry it.
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";

/** File names that hold a licence, notice or copyright text. */
const TEXT_FILE = /^(licen[cs]e|copying|notice|copyright|authors|unlicense)([-_.].*)?$/i;

/** Our own packages, which are under the project's licence and not third-party. */
const OWN = /^(@mobsimlab\/|mobsimlab|mobsim-|mobsim_)/;

/**
 * Purpose: read the licence and notice texts at the top of a package folder (and in its licenses/ folder).
 * Inputs: the folder. Output: [{ file, text }], sorted by file name; empty if the folder is missing.
 */
function textsIn(dir) {
  if (!dir || !existsSync(dir)) return [];
  const out = [];
  const take = (folder, prefix) => {
    for (const name of readdirSync(folder).sort()) {
      const path = join(folder, name);
      let st;
      try {
        st = statSync(path);
      } catch {
        continue;
      }
      if (st.isDirectory() && /^licen[cs]es$/i.test(name) && !prefix) take(path, `${name}/`);
      else if (st.isFile() && st.size < 512_000 && TEXT_FILE.test(name) && !/\.(js|ts|json|html?)$/i.test(name))
        out.push({ file: prefix + name, text: readFileSync(path, "utf8").replace(/\r\n/g, "\n").trim() });
    }
  };
  take(dir, "");
  return out;
}

/** Purpose: the npm packages from `pnpm licenses list --prod --json`, with their texts. */
function npm(file) {
  const data = JSON.parse(readFileSync(file, "utf8"));
  const list = [];
  for (const [license, pkgs] of Object.entries(data)) {
    for (const p of pkgs) {
      if (OWN.test(p.name)) continue;
      const versions = p.versions ?? [p.version];
      const paths = p.paths ?? (p.path ? [p.path] : []);
      versions.forEach((version, i) =>
        list.push({ ecosystem: "npm", name: p.name, version, license, texts: textsIn(paths[i] ?? paths[0]) }),
      );
    }
  }
  return list;
}

/**
 * Purpose: a crate's texts. A crate from a git repository often keeps its licence at the repository's root, so
 * when its own folder has none, the folders above it are read too, up to the checkout's root.
 */
function crateTexts(p) {
  let dir = dirname(p.manifest_path);
  let texts = textsIn(dir);
  for (let up = 0; !texts.length && p.source.startsWith("git+") && up < 4; up++) {
    if (existsSync(join(dir, ".git")) || existsSync(join(dir, ".cargo-ok"))) break;
    dir = dirname(dir);
    texts = textsIn(dir);
  }
  return texts;
}

/** Purpose: the Rust crates from `cargo metadata`, except the workspace's own, with their texts. */
function cargo(file) {
  const meta = JSON.parse(readFileSync(file, "utf8"));
  const own = new Set(meta.workspace_members);
  return meta.packages
    .filter((p) => !own.has(p.id) && p.source)
    .map((p) => ({
      ecosystem: "cargo",
      name: p.name,
      version: p.version,
      license: p.license ?? (p.license_file ? `see ${p.license_file}` : "UNKNOWN"),
      texts: crateTexts(p),
    }));
}

/** Purpose: the Python distributions installed in a site-packages folder, with the texts in their dist-info. */
function python(site) {
  const list = [];
  for (const name of readdirSync(site).sort()) {
    if (!name.endsWith(".dist-info")) continue;
    const info = join(site, name);
    const meta = existsSync(join(info, "METADATA")) ? readFileSync(join(info, "METADATA"), "utf8") : "";
    const head = meta.split(/\n\n/)[0];
    const field = (k) => head.match(new RegExp(`^${k}: (.*)$`, "m"))?.[1]?.trim();
    const dist = field("Name") ?? name.replace(/-[^-]+\.dist-info$/, "");
    if (OWN.test(dist)) continue;
    const classifiers = [...head.matchAll(/^Classifier: License :: (.*)$/gm)].map((m) => m[1].split(" :: ").pop());
    const license = field("License-Expression") ?? (field("License")?.split("\n")[0] || classifiers.join(" OR ") || "UNKNOWN");
    list.push({ ecosystem: "python", name: dist, version: field("Version") ?? "", license, texts: textsIn(info) });
  }
  return list;
}

/** Purpose: write the merged lists as one text file, each distinct text once under the packages that carry it. */
function render(out, inputs) {
  const pkgs = inputs.flatMap((f) => JSON.parse(readFileSync(f, "utf8")));
  const key = (p) => `${p.ecosystem}:${p.name}@${p.version}`;
  const seen = new Map();
  for (const p of pkgs) seen.set(key(p), p);
  const all = [...seen.values()].sort((a, b) => key(a).localeCompare(key(b)));
  const groups = new Map();
  for (const p of all) {
    const body = p.texts.map((t) => `---- ${t.file} ----\n\n${t.text}`).join("\n\n");
    const hash = createHash("sha256").update(body).digest("hex");
    if (!groups.has(hash)) groups.set(hash, { body, pkgs: [] });
    groups.get(hash).pkgs.push(p);
  }
  const line = (p) => `- ${p.name} ${p.version} (${p.ecosystem}, ${p.license})`;
  const parts = [
    "Third-party software in MobSimLab",
    "",
    "MobSimLab is licensed under the GNU Affero General Public License v3.0 or later (LICENSE). It includes the",
    `following ${all.length} third-party packages, under their own licences. Each block lists packages and then the`,
    "licence and notice texts they ship with. Packages whose files hold no such text are listed at the end with",
    "their declared licence.",
    "",
  ];
  const without = [];
  for (const g of groups.values()) {
    if (!g.body) {
      without.push(...g.pkgs);
      continue;
    }
    parts.push("=".repeat(100), "", ...g.pkgs.map(line), "", g.body, "");
  }
  if (without.length) parts.push("=".repeat(100), "", "Packages without a licence file:", "", ...without.map(line), "");
  writeFileSync(out, `${parts.join("\n")}\n`);
  process.stdout.write(`${basename(out)}: ${all.length} packages, ${groups.size} distinct texts\n`);
}

const [cmd, a, ...rest] = process.argv.slice(2);
const write = (list) => writeFileSync(rest[0], JSON.stringify(list));
if (cmd === "npm") write(npm(a));
else if (cmd === "cargo") write(cargo(a));
else if (cmd === "python") write(python(a));
else if (cmd === "render") render(a, rest);
else {
  process.stderr.write("usage: third-party.mjs npm|cargo|python <input> <out.json> | render <out.txt> <in.json>...\n");
  process.exit(2);
}
