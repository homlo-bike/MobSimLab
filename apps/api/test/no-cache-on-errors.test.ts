import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { Controller, Get, Header, HttpException, Module, UseInterceptors } from "@nestjs/common";
import { HttpAdapterHost, NestFactory } from "@nestjs/core";
import request from "supertest";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import { ApiMessageFilter } from "../src/i18n/api-message.filter";
import { NoStoreOnError } from "../src/street-network/no-store-on-error";

/**
 * An error answer is never kept by the browser and always says it is JSON. A route that declares
 * `Cache-Control: max-age` (or a non-JSON content type) with Nest's `@Header` sends that header on its error
 * answers too, unless the route or its controller uses the `NoStoreOnError` interceptor. Without it a 502 while
 * OpenStreetMap was unreachable was served from the browser's cache for a day after the data came back
 * (Damascus bug 11), and the JSON error body went out as XML ("Content-Type doesn't match Reply body" in the
 * API log).
 *
 * The same holds for handlers that set the header themselves (`res.setHeader("Cache-Control", …max-age…)`):
 * nothing may throw or wait after the header is set, or an error goes out with it.
 */

const SRC = join(__dirname, "..", "src");

/**
 * Routes whose cached answer can't be an error, with the reason. A new entry needs a reason that the handler
 * cannot fail.
 */
const CANNOT_FAIL: Record<string, string> = {
  "agents/oauth.controller.ts OAuthController.resourceMetadata":
    "Builds a fixed JSON document from the configuration read at start-up; it does not throw.",
  "agents/oauth.controller.ts OAuthController.serverMetadata":
    "Builds a fixed JSON document from the configuration read at start-up; it does not throw.",
};

/** Purpose: every .ts file under `dir`. */
function sources(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...sources(p));
    else if (name.endsWith(".ts")) out.push(p);
  }
  return out;
}

/** Purpose: the decorator calls on a node, as `[name, string arguments]`. */
function decorators(node: ts.Node): [string, ts.NodeArray<ts.Expression>][] {
  const list = ts.canHaveDecorators(node) ? (ts.getDecorators(node) ?? []) : [];
  return list.flatMap((d) =>
    ts.isCallExpression(d.expression) && ts.isIdentifier(d.expression.expression)
      ? [[d.expression.expression.text, d.expression.arguments] as [string, ts.NodeArray<ts.Expression>]]
      : [],
  );
}

/** Purpose: whether `@UseInterceptors(…)` on the node names `NoStoreOnError`. */
function noStoreOnError(node: ts.Node): boolean {
  return decorators(node).some(
    ([name, args]) =>
      name === "UseInterceptors" && args.some((a) => ts.isIdentifier(a) && a.text === "NoStoreOnError"),
  );
}

/** Purpose: whether a header value lets the answer be cached, or labels it as something other than JSON. */
function needsNoStore(header: string, value: string): boolean {
  const h = header.toLowerCase();
  if (h === "cache-control") return /max-age=[1-9]|immutable/.test(value) && !/no-store/.test(value);
  if (h === "content-type") return !value.startsWith("application/json");
  return false;
}

/** A finding: a route whose error answer would carry its success headers. */
interface Finding {
  key: string;
  where: string;
  why: string;
}

/** Purpose: the routes of one file that can send an error with a cacheable or non-JSON header. */
function findings(path: string): { routes: number; found: Finding[] } {
  const sf = ts.createSourceFile(path, readFileSync(path, "utf8"), ts.ScriptTarget.Latest, true);
  const file = relative(SRC, path);
  const found: Finding[] = [];
  let routes = 0;
  const at = (n: ts.Node) => `${file}:${sf.getLineAndCharacterOfPosition(n.getStart()).line + 1}`;
  sf.forEachChild(function visitClass(cls) {
    if (!ts.isClassDeclaration(cls) || !cls.name) return;
    const classCovered = noStoreOnError(cls);
    for (const m of cls.members) {
      if (!ts.isMethodDeclaration(m) || !m.name || !ts.isIdentifier(m.name)) continue;
      const key = `${file} ${cls.name.text}.${m.name.text}`;
      // Headers declared with @Header.
      for (const [name, args] of decorators(m)) {
        if (name !== "Header" || args.length < 2) continue;
        const [h, v] = args;
        if (!h || !v || !ts.isStringLiteralLike(h) || !ts.isStringLiteralLike(v)) continue;
        if (!needsNoStore(h.text, v.text)) continue;
        routes++;
        if (!classCovered && !noStoreOnError(m))
          found.push({ key, where: at(m), why: `@Header("${h.text}", "${v.text}") without NoStoreOnError` });
      }
      // Headers set in the handler: nothing may wait or throw after them.
      if (!m.body) continue;
      const visit = (n: ts.Node) => {
        if (
          ts.isCallExpression(n) &&
          ts.isPropertyAccessExpression(n.expression) &&
          n.expression.name.text === "setHeader" &&
          n.arguments.length === 2 &&
          ts.isStringLiteralLike(n.arguments[0]!) &&
          n.arguments[0].text.toLowerCase() === "cache-control" &&
          /max-age/.test(n.arguments[1]!.getText(sf))
        ) {
          routes++;
          // The statements after this one, in its block and the blocks around it up to the method.
          let stmt: ts.Node = n;
          while (stmt.parent && !ts.isBlock(stmt.parent)) stmt = stmt.parent;
          let later: ts.Node[] = [];
          for (let s: ts.Node = stmt; s !== m.body; s = s.parent) {
            if (ts.isBlock(s.parent)) {
              const list = s.parent.statements;
              later = later.concat(list.slice(list.indexOf(s as ts.Statement) + 1));
            }
            if (!s.parent) break;
          }
          const risky = later.find(function risk(x: ts.Node): boolean {
            return (
              ts.isAwaitExpression(x) ||
              ts.isThrowStatement(x) ||
              !!ts.forEachChild(x, (c) => risk(c) || undefined)
            );
          });
          if (risky)
            found.push({
              key,
              where: at(n),
              why: `Cache-Control set before something that can fail (${at(risky)})`,
            });
        }
        ts.forEachChild(n, visit);
      };
      visit(m.body);
    }
  });
  return { routes, found };
}

describe("error answers are never cached", () => {
  const all = sources(SRC).map(findings);

  it("finds the cached routes (the scan works)", () => {
    // The street-network routes (where bug 11 was) and the profile pictures are cached.
    expect(all.reduce((n, f) => n + f.routes, 0)).toBeGreaterThanOrEqual(12);
  });

  it("every route that lets its answer be cached sends errors with no-store and as JSON", () => {
    const open = all
      .flatMap((f) => f.found)
      .filter((f) => !CANNOT_FAIL[f.key])
      .map((f) => `${f.where} ${f.why}`);
    expect(open).toEqual([]);
  });

  it("every route listed as unable to fail is still there", () => {
    const keys = new Set(all.flatMap((f) => f.found.map((x) => x.key)));
    for (const k of Object.keys(CANNOT_FAIL)) expect(keys, k).toContain(k);
  });
});

/** A route declared as the street tiles are: XML, kept for a day. */
@Controller("tiles")
@UseInterceptors(NoStoreOnError)
class XmlTiles {
  @Get("down")
  @Header("Content-Type", "application/xml; charset=utf-8")
  @Header("Cache-Control", "private, max-age=86400")
  down(): string {
    throw new HttpException("OpenStreetMap streets are unavailable right now", 502);
  }
}
@Module({ controllers: [XmlTiles] })
class XmlTilesModule {}

describe("an XML route's error answer", () => {
  it("goes out as JSON and is not kept (bug log API-1)", async () => {
    const app = await NestFactory.create(XmlTilesModule, { logger: false });
    app.useGlobalFilters(new ApiMessageFilter(app.get(HttpAdapterHost).httpAdapter));
    await app.init();
    try {
      const r = await request(app.getHttpServer()).get("/tiles/down");
      expect(r.status).toBe(502);
      expect(r.headers["content-type"]).toBe("application/json; charset=utf-8");
      expect(r.headers["cache-control"]).toBe("no-store");
      expect(r.body.message).toBe("OpenStreetMap streets are unavailable right now");
    } finally {
      await app.close();
    }
  });
});
