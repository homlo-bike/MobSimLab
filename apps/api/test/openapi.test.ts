import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { AppModule } from "../src/app.module";
import { buildOpenApi, controllersOf, listRoutes } from "../src/openapi/spec";
import { referenceMarkdown } from "../src/openapi/markdown";
import { testConfig } from "./support/app";

const controllers = controllersOf(AppModule.forRoot(testConfig()));
const routes = listRoutes(controllers);
const DOCS = join(__dirname, "..", "..", "..", "docs", "api");

describe("API reference", () => {
  it("finds every controller, those of feature modules too", () => {
    expect(routes.length).toBeGreaterThan(170);
    expect(routes.some((r) => r.controller === "EconomyController")).toBe(true);
  });

  it("documents every route and every controller", () => {
    const missing = routes
      .filter((r) => !r.doc?.summary || r.doc.summary === "TODO" || !r.tag)
      .map((r) => `${r.controller}.${r.handler}`);
    expect(missing).toEqual([]);
  });

  it("describes the body or query of every route that takes one whole", () => {
    const missing = routes.flatMap((r) => [
      ...(r.takesBody && !r.doc?.body && !r.doc?.request ? [`${r.controller}.${r.handler} body`] : []),
      ...(r.takesQuery && !r.doc?.query ? [`${r.controller}.${r.handler} query`] : []),
    ]);
    expect(missing).toEqual([]);
  });

  it("has unique operation IDs", () => {
    const spec = buildOpenApi(controllers, "test") as {
      paths: Record<string, Record<string, { operationId: string }>>;
    };
    const ids = Object.values(spec.paths).flatMap((p) => Object.values(p).map((o) => o.operationId));
    const dupes = ids.filter((id, i) => ids.indexOf(id) !== i);
    expect(dupes).toEqual([]);
  });

  it("matches the committed reference in docs/api (UPDATE_API_DOCS=1 rewrites it)", () => {
    const spec = buildOpenApi(controllers, "reference");
    const json = `${JSON.stringify(spec, null, 2)}\n`;
    const md = referenceMarkdown(spec);
    if (process.env.UPDATE_API_DOCS === "1") {
      writeFileSync(join(DOCS, "openapi.json"), json);
      writeFileSync(join(DOCS, "reference.md"), md);
    }
    expect(readFileSync(join(DOCS, "openapi.json"), "utf8")).toBe(json);
    expect(readFileSync(join(DOCS, "reference.md"), "utf8")).toBe(md);
  });
});
