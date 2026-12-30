import { existsSync } from "node:fs";
import { join } from "node:path";

/**
 * The start of a worker thread's code (`new Worker(code, { eval: true })`) that runs one of the API's own modules:
 * defines `load(file)`, which loads it. Built, the module is JavaScript; the tests run the TypeScript source, which
 * Node reads once its types are taken out and its imports without an extension are found.
 */
export const LOAD_MODULE = `
const load = async (file) => {
  if (!file.endsWith(".ts")) return require(file);
  const { existsSync, readFileSync } = require("node:fs");
  const { fileURLToPath, pathToFileURL } = require("node:url");
  const { registerHooks, stripTypeScriptTypes } = require("node:module");
  registerHooks({
    resolve(name, context, next) {
      if (name.startsWith(".") && context.parentURL?.endsWith(".ts")) {
        const url = new URL(name + ".ts", context.parentURL);
        if (existsSync(fileURLToPath(url))) return { url: url.href, shortCircuit: true };
      }
      return next(name, context);
    },
    load(url, context, next) {
      if (!url.endsWith(".ts")) return next(url, context);
      const source = readFileSync(fileURLToPath(url), "utf8");
      return { format: "module", source: stripTypeScriptTypes(source, { mode: "transform" }), shortCircuit: true };
    },
  });
  return import(pathToFileURL(file).href);
};
`;

/** Purpose: a module of the API as a thread loads it: `dir/name.js` when built, else its source (tests). */
export function threadModule(dir: string, name: string): string {
  const js = join(dir, `${name}.js`);
  return existsSync(js) ? js : join(dir, `${name}.ts`);
}
