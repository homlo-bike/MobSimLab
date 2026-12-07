/**
 * Every request the web app sends that can change something (POST, PUT, PATCH, DELETE) carries the session's
 * CSRF token. The API refuses such a request without it, with 403 "missing or invalid CSRF token", and the
 * feature behind it fails quietly: in the Damascus test every terrain height request was refused for days, so no
 * tram line had gradients or station heights (Damascus bug 2; the same was found in the population grid and the
 * benefit tables' population requests, and on the self-hosted instance).
 *
 * The check reads the source: every `fetch` options object (an object with `method` set to a write method, or to
 * a variable, next to `credentials`, `headers` or `body`) must have `headers` with an `X-CSRF-Token` entry or a
 * `...csrfHeader()` spread.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";

const SRC = join(__dirname, "..", "src");
const WRITES = new Set(["POST", "PUT", "PATCH", "DELETE"]);

/**
 * Write requests that rightly go without a token, with the reason. A new entry needs a reason that the API
 * route does not check the token.
 */
const NO_TOKEN_NEEDED: Record<string, string> = {
  "session/api.ts:/api/auth/local":
    "Signs in the desktop app's local Owner before there is a session, so there is no token yet; the route is public.",
};

/** Purpose: every .ts and .tsx file under `dir`, without the generated WebAssembly bindings. */
function sources(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) {
      if (name !== "wasm") out.push(...sources(p));
    } else if (/\.tsx?$/.test(name) && !name.endsWith(".d.ts")) out.push(p);
  }
  return out;
}

/** A `fetch` options object for a write request. */
interface WriteRequest {
  file: string;
  line: number;
  /** The address, when the object is passed straight to `fetch` with a string address. */
  url: string | null;
  hasToken: boolean;
}

/** Purpose: the property of an object literal with this name, if any. */
function prop(o: ts.ObjectLiteralExpression, name: string): ts.ObjectLiteralElementLike | undefined {
  return o.properties.find(
    (p) => p.name && (ts.isIdentifier(p.name) || ts.isStringLiteral(p.name)) && p.name.text === name,
  );
}

/** Purpose: whether a `headers` value sends the CSRF token. */
function sendsToken(headers: ts.Expression | undefined): boolean {
  if (!headers || !ts.isObjectLiteralExpression(headers)) return false;
  return headers.properties.some((h) => {
    if (ts.isSpreadAssignment(h)) {
      const e = h.expression;
      return ts.isCallExpression(e) && ts.isIdentifier(e.expression) && e.expression.text === "csrfHeader";
    }
    return (
      !!h.name &&
      (ts.isStringLiteral(h.name) || ts.isIdentifier(h.name)) &&
      h.name.text.toLowerCase() === "x-csrf-token"
    );
  });
}

/** Purpose: the write requests in one file. */
function writeRequests(path: string): WriteRequest[] {
  const text = readFileSync(path, "utf8");
  const sf = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true);
  const out: WriteRequest[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isObjectLiteralExpression(node)) {
      const method = prop(node, "method");
      const looksLikeFetch = ["credentials", "headers", "body"].some((n) => prop(node, n));
      let write = false;
      if (method && ts.isPropertyAssignment(method)) {
        const v = method.initializer;
        if (ts.isStringLiteralLike(v)) write = WRITES.has(v.text.toUpperCase());
        else write = looksLikeFetch; // a method passed in, as in `send(method, …)`
      } else if (method && ts.isShorthandPropertyAssignment(method)) write = looksLikeFetch;
      if (write) {
        const headers = prop(node, "headers");
        const call = node.parent;
        const first = ts.isCallExpression(call) && call.arguments[1] === node ? call.arguments[0] : undefined;
        const url = first && ts.isStringLiteralLike(first) ? first.text : null;
        out.push({
          file: relative(SRC, path),
          line: sf.getLineAndCharacterOfPosition(node.getStart()).line + 1,
          url,
          hasToken: !!headers && ts.isPropertyAssignment(headers) && sendsToken(headers.initializer),
        });
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return out;
}

describe("CSRF token on every write request", () => {
  const all = sources(SRC).flatMap(writeRequests);

  it("finds the write requests (the scan works)", () => {
    const files = new Set(all.map((r) => r.file));
    // Requests that have long been there; the terrain one is where bug 2 was.
    for (const f of [
      "terrain/terrain.ts",
      "session/api.ts",
      "projects/drawings.ts",
      "features/noise/population.ts",
    ]) {
      expect(files, f).toContain(f);
    }
  });

  it("every write request sends the session's CSRF token", () => {
    const missing = all
      .filter((r) => !r.hasToken && !(r.url && NO_TOKEN_NEEDED[`${r.file}:${r.url}`]))
      .map((r) => `${r.file}:${r.line}${r.url ? ` (${r.url})` : ""}`);
    expect(missing, "write requests without X-CSRF-Token").toEqual([]);
  });

  it("every request listed as needing no token is still there", () => {
    const found = new Set(all.filter((r) => r.url).map((r) => `${r.file}:${r.url}`));
    for (const key of Object.keys(NO_TOKEN_NEEDED)) expect(found, key).toContain(key);
  });
});
