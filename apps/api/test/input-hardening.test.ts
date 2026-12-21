import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { jsonHasNul, valueHasNul } from "../src/http/nul-guard";
import { DRAWING_KINDS } from "../src/projects/drawings";
import { svgToPng, withoutOutsideImages } from "../src/simulation/project-runs";

/** Input that is never typed by a person, but could be sent to the API on purpose. */
describe("input hardening", () => {
  it("finds an escaped NUL in JSON text, but not the escaped text \\u0000", () => {
    expect(jsonHasNul(JSON.stringify({ name: "A\u0000B" }))).toBe(true);
    expect(jsonHasNul(JSON.stringify({ ["k\u0000"]: 1 }))).toBe(true);
    expect(jsonHasNul(JSON.stringify({ name: "\\\u0000" }))).toBe(true);
    expect(jsonHasNul(JSON.stringify({ name: "\\u0000" }))).toBe(false);
    expect(jsonHasNul(JSON.stringify({ name: "\\\\u0000" }))).toBe(false);
    expect(jsonHasNul(JSON.stringify({ name: "Riverside \u00e9" }))).toBe(false);
  });

  const schematic = DRAWING_KINDS.schematic.schema;
  const png =
    "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

  it("keeps a logo the page made, and refuses a logo that names a file or a web address", () => {
    const doc = (src: string) => ({ pins: {}, labels: {}, logo: { src, w: 120, h: 40 } });
    expect(schematic.safeParse(doc(png)).success).toBe(true);
    expect(schematic.safeParse({ pins: {}, labels: {} }).success).toBe(true);
    for (const src of [
      "/run/secrets/db_app_password",
      "file:///etc/passwd",
      "https://tracker.example/pixel.png",
      "data:image/svg+xml;base64,PHN2Zy8+",
      `${png}" onload="x`,
    ])
      expect(schematic.safeParse(doc(src)).success, src).toBe(false);
  });

  it("empties links to pictures outside the drawing before resvg reads it", () => {
    const svg =
      `<svg xmlns="http://www.w3.org/2000/svg"><use href="#a"/><image href="/etc/x.png"/>` +
      `<image xlink:href='file:///etc/x.png'/><image href="${png}"/>` +
      `<image href="data:image/svg+xml;base64,PHN2Zy8+"/></svg>`;
    expect(withoutOutsideImages(svg)).toBe(
      `<svg xmlns="http://www.w3.org/2000/svg"><use href="#a"/><image href=""/>` +
        `<image xlink:href=""/><image href="${png}"/>` +
        `<image href=""/></svg>`,
    );
  });

  it("empties a link under another prefix bound to xlink, and refuses a document type", () => {
    expect(
      withoutOutsideImages(
        `<svg xmlns="http://www.w3.org/2000/svg"><image xmlns:l="http://www.w3.org/1999/xlink" l:href="/etc/x.png"/></svg>`,
      ),
    ).toBe(
      `<svg xmlns="http://www.w3.org/2000/svg"><image xmlns:l="http://www.w3.org/1999/xlink" l:href=""/></svg>`,
    );
    expect(() =>
      withoutOutsideImages(`<!DOCTYPE svg [<!ENTITY p "/etc/x.png">]><svg><image href="&p;"/></svg>`),
    ).toThrow(/document type/);
  });

  it("finds a NUL in any string or key of a parsed body", () => {
    expect(valueHasNul({ a: [1, { b: "x\u0000" }] })).toBe(true);
    expect(valueHasNul({ ["k\u0000"]: 1 })).toBe(true);
    expect(valueHasNul({ a: [1, { b: "x" }], c: null })).toBe(false);
    expect(valueHasNul(Array.from({ length: 300_000 }, (_, i) => i))).toBe(false);
  });

  it("never draws a picture from the server's disk into a PNG", async () => {
    const dir = mkdtempSync(join(tmpdir(), "msl-png-"));
    const red = await svgToPng(
      `<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"><rect width="8" height="8" fill="red"/></svg>`,
      1,
    );
    const file = join(dir, "secret.png");
    writeFileSync(file, red);
    const blank = await svgToPng(`<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"></svg>`, 1);
    const withFile = await svgToPng(
      `<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"><image href="${file}" width="8" height="8"/></svg>`,
      1,
    );
    expect(Buffer.from(withFile).equals(Buffer.from(blank))).toBe(true);
    expect(Buffer.from(withFile).equals(Buffer.from(red))).toBe(false);
  }, 60_000);
});
