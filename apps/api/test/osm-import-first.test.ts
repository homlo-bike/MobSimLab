import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";

/**
 * Map data for a project comes from the project's own OpenStreetMap import first, and from Overpass only for what
 * the import does not hold. The street network service does this when it is given the project; every time a
 * caller left the project out, the import was ignored and the feature failed whenever Overpass was busy or out of
 * reach:
 * - "Save as .mslab with map data" asked Overpass for every tile (Beirut bug 2);
 * - the demand run fetched its street tiles from Overpass, 24 of 209 tiles in 17 minutes, then failed (Damascus
 *   instance N1 and N7).
 *
 * The check reads the code: every call to a street network service method that takes a project must pass one,
 * and every address the web app builds for a street-network route that takes `?project=` must add it
 * (`withProject(…)` or `project=` in the address).
 */

const REPO = join(__dirname, "..", "..", "..");
const API = join(REPO, "apps/api/src");
const WEB = join(REPO, "apps/web/src");

/** The street network service methods that take a project, and the position of that argument. */
const PROJECT_ARG: Record<string, number> = {
  tile: 2,
  walkTile: 2,
  railTile: 2,
  buildingTile: 2,
  placeTile: 2,
  water: 1,
  railOverview: 1,
  streetOverview: 1,
};

/**
 * Calls known to leave the project out today, with the reason. Each one is an open bug: when it is fixed the
 * test fails until the entry is removed, so the fix stays guarded.
 */
const KNOWN_OPEN: Record<string, string> = {
  "agents/network.service.ts tiles.walkTile":
    "The AI agents' street analyses (coverage, walk catchment, stop spacing) read every tile from Overpass, " +
    "never from the project's import (Syria test M005; TileSource has no project).",
  "agents/network.service.ts tiles.tile":
    "The AI agents' line routing reads every street tile from Overpass, never from the project's import.",
};

/** Purpose: every .ts/.tsx file under `dir`, without generated WebAssembly bindings. */
function sources(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) {
      if (name !== "wasm" && name !== "node_modules") out.push(...sources(p));
    } else if (/\.tsx?$/.test(name) && !name.endsWith(".d.ts")) out.push(p);
  }
  return out;
}

const parse = (p: string) => ts.createSourceFile(p, readFileSync(p, "utf8"), ts.ScriptTarget.Latest, true);

/** Purpose: the API calls to the street network service that leave the project out, as `file receiver.method`. */
function apiCallsWithoutProject(): { checked: number; missing: Map<string, string> } {
  const missing = new Map<string, string>();
  let checked = 0;
  for (const p of sources(API)) {
    const file = relative(API, p);
    if (file.startsWith("street-network/street-network.service")) continue;
    const sf = parse(p);
    const visit = (n: ts.Node) => {
      if (ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression)) {
        const method = n.expression.name.text;
        const recv = n.expression.expression;
        // `this.streets.x(…)` (StreetNetworkService) or `this.tiles.x(…)` (the agents' TileSource).
        const name =
          ts.isPropertyAccessExpression(recv) && recv.expression.kind === ts.SyntaxKind.ThisKeyword
            ? recv.name.text
            : null;
        if ((name === "streets" || name === "tiles") && method in PROJECT_ARG) {
          checked++;
          const arg = n.arguments[PROJECT_ARG[method]!];
          if (!arg || (ts.isIdentifier(arg) && arg.text === "undefined")) {
            const line = sf.getLineAndCharacterOfPosition(n.getStart()).line + 1;
            missing.set(`${file} ${name}.${method}`, `${file}:${line}`);
          }
        }
      }
      ts.forEachChild(n, visit);
    };
    visit(sf);
  }
  return { checked, missing };
}

/** Purpose: the street-network routes that take `?project=`, as their first path segment. */
function routesTakingProject(): Set<string> {
  const sf = parse(join(API, "street-network/street-network.controller.ts"));
  const out = new Set<string>();
  sf.forEachChild((cls) => {
    if (!ts.isClassDeclaration(cls)) return;
    for (const m of cls.members) {
      if (!ts.isMethodDeclaration(m)) continue;
      const takesProject = m.parameters.some((prm) =>
        (ts.getDecorators(prm) ?? []).some(
          (d) => ts.isCallExpression(d.expression) && d.expression.arguments[0]?.getText(sf) === '"project"',
        ),
      );
      if (!takesProject) continue;
      for (const d of ts.getDecorators(m) ?? []) {
        if (!ts.isCallExpression(d.expression) || !ts.isIdentifier(d.expression.expression)) continue;
        if (!["Get", "Post"].includes(d.expression.expression.text)) continue;
        const a = d.expression.arguments[0];
        if (a && (ts.isStringLiteralLike(a) || ts.isTemplateExpression(a))) {
          out.add(
            a
              .getText(sf)
              .replace(/^[`"]/, "")
              .split(/[/?`"$]/)[0]!,
          );
        }
      }
    }
  });
  return out;
}

/** Purpose: the web app's addresses of those routes that leave the project out. */
function webAddressesWithoutProject(routes: Set<string>): { checked: number; missing: string[] } {
  const missing: string[] = [];
  let checked = 0;
  for (const p of sources(WEB)) {
    const file = relative(WEB, p);
    // The static viewer's stand-in for the server answers these addresses; it does not build them.
    if (file === "static/shim.ts") continue;
    const sf = parse(p);
    const visit = (n: ts.Node) => {
      if (ts.isStringLiteralLike(n) || ts.isTemplateExpression(n)) {
        const text = n.getText(sf).slice(1, -1);
        const m = /^\/api\/street-network\/([a-z-]+)/.exec(text);
        if (m && routes.has(m[1]!)) {
          checked++;
          const wrapped =
            ts.isCallExpression(n.parent) &&
            ts.isIdentifier(n.parent.expression) &&
            /^withProject/.test(n.parent.expression.text);
          if (!wrapped && !/[?&]project=/.test(text)) {
            missing.push(`${file}:${sf.getLineAndCharacterOfPosition(n.getStart()).line + 1} ${m[0]}`);
          }
        }
        return;
      }
      ts.forEachChild(n, visit);
    };
    visit(sf);
  }
  return { checked, missing };
}

describe("the project's OpenStreetMap import comes before Overpass", () => {
  const api = apiCallsWithoutProject();
  const routes = routesTakingProject();
  const web = webAddressesWithoutProject(routes);

  it("finds the calls and addresses (the scan works)", () => {
    // map-data.ts (Beirut bug 2) and runs.service.ts (instance N1) call the service; the web app loads tiles.
    expect(api.checked).toBeGreaterThanOrEqual(8);
    for (const r of ["tiles", "walk-tiles", "rail-tiles", "building-tiles", "water"])
      expect(routes).toContain(r);
    expect(web.checked).toBeGreaterThanOrEqual(10);
  });

  it("every API call to the street network service passes the project", () => {
    const open = [...api.missing].filter(([k]) => !KNOWN_OPEN[k]).map(([, where]) => where);
    expect(open, "calls without the project, so the import is ignored").toEqual([]);
  });

  it("every web address of a route that takes the project adds it", () => {
    expect(web.missing).toEqual([]);
  });

  it("every call listed as a known open bug still leaves the project out", () => {
    for (const k of Object.keys(KNOWN_OPEN)) expect([...api.missing.keys()], k).toContain(k);
  });
});
