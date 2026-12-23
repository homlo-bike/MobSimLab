// Review sheets for vehicle side views (vehicles/_schematics/README.md, "Visual review").
//
// For each drawing, writes a PNG that shows it large (40 px per metre) and at the app's scale on a light and
// a dark panel, beside the catalogue facts the drawing must match. A reviewer who did not draw it compares
// the sheet with the facts and with reference photos.
//
// Usage (from the repository root, with the web app's dependencies installed):
//   node tools/vehicles/review_sheets.mjs [out-dir] [vehicle-id ...]
// Default out-dir: review-sheets/ (scratch output: do not commit it). Without ids, every drawing.

import { readdirSync, readFileSync, mkdirSync, existsSync } from "node:fs";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";

const require = createRequire(join(process.cwd(), "apps/web/package.json"));
const { chromium } = require("playwright");

const ROOT = process.cwd();
const DIR = join(ROOT, "vehicles/_schematics");
const [outArg, ...ids] = process.argv.slice(2);
const OUT = resolve(outArg ?? "review-sheets");
mkdirSync(OUT, { recursive: true });

/** Catalogue file by id (file name without .json), across the mode folders. */
const files = new Map();
for (const mode of readdirSync(join(ROOT, "vehicles"))) {
  const dir = join(ROOT, "vehicles", mode);
  if (mode.startsWith("_") || mode === "schema" || !existsSync(dir) || mode.includes(".")) continue;
  for (const f of readdirSync(dir)) if (f.endsWith(".json")) files.set(f.slice(0, -5), join(dir, f));
}

const value = (q) => (q && typeof q === "object" && "value" in q ? q.value : q);
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);

function facts(rec) {
  const c = rec.consist ?? {};
  const rows = [
    ["Vehicle", rec.name],
    ["Mode", rec.mode],
    ["Length", `${value(rec.length)} m`],
    ["Height", rec.height ? `${value(rec.height)} m` : "— (mode default)"],
    ["Cars / sections", value(c.cars) ?? "—"],
    ["Articulations", value(c.articulations) ?? "—"],
    ["Axle positions", value(c.axlePositions)?.join(", ") ?? "—"],
    ["Doors per side", value(rec.doorsPerSide) ?? "—"],
    ["Floor height", rec.floorHeight ? `${value(rec.floorHeight)} mm` : "—"],
    ["Energy", value(rec.energySource) ?? "—"],
    ...(rec.mode === "ferry"
      ? [
          ["Vessel type", value(rec.vesselType) ?? "—"],
          ["Draught", rec.draught ? `${value(rec.draught)} m (keel below the waterline)` : "—"],
          ["Air draught", rec.airDraught ? `${value(rec.airDraught)} m (above the waterline)` : "—"],
          ["Passengers", value(rec.passengerCapacity) ?? "—"],
        ]
      : []),
    ...(rec.mode === "cable_car"
      ? [
          ["Ropeway system", value(rec.ropewaySystem) ?? "—"],
          ["Places per cabin", value(rec.cabinCapacity) ?? "—"],
          ["Line speed", rec.maxLineSpeed ? `${value(rec.maxLineSpeed)} m/s (highest)` : "—"],
        ]
      : []),
    ["Supply", value(rec.supplySystems)?.join(", ") ?? "—"],
    ["Operators", (rec.operators ?? []).map((o) => o.name ?? o).join(", ") || "—"],
    ["Wikipedia", rec.wikipedia?.url ?? "—"],
    ["Assumed (note)", rec.schematic?.note ?? "—"],
    ["References", (rec.schematic?.references ?? []).join("\n") || "—"],
  ];
  return rows.map(([k, v]) => `<tr><th>${esc(k)}</th><td>${esc(v)}</td></tr>`).join("");
}

const svgs = readdirSync(DIR)
  .filter((f) => f.endsWith(".svg"))
  .map((f) => f.slice(0, -4))
  .filter((id) => !ids.length || ids.includes(id));

const browser = await chromium.launch();
const page = await browser.newPage({ deviceScaleFactor: 1 });
for (const id of svgs) {
  const file = files.get(id);
  if (!file) {
    console.warn(`${id}: no catalogue file`);
    continue;
  }
  const rec = JSON.parse(readFileSync(file, "utf8"));
  const lengthM = value(rec.length);
  const src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(readFileSync(join(DIR, `${id}.svg`), "utf8"))}`;
  // Large view: 40 px per metre, at most 2400 px wide (long trains are shown whole, smaller).
  const big = Math.min(2400, Math.round(lengthM * 40));
  const bigRuler = Math.round((big / lengthM) * 10);
  const small = Math.round(lengthM * 10);
  const panel = (bg, ink) =>
    `<div style="background:${bg};padding:8px;border-radius:4px;width:max-content">
       <img src="${src}" style="width:${small}px;display:block">
       <div style="margin-top:6px;width:100px;height:6px;border:1px solid ${ink};border-top:0"></div></div>`;
  await page.setContent(`<html><body style="margin:0;padding:16px;font:13px system-ui;background:#fff;width:${Math.max(big, small) + 40}px">
    <h2 style="margin:0 0 8px">${esc(rec.name)} <small style="color:#64748b">${esc(id)}</small></h2>
    <div style="border:1px solid #cbd5e1;padding:8px;width:${big}px"><img src="${src}" style="width:${big}px;display:block">
      <div style="margin-top:6px;width:${bigRuler}px;height:8px;border:1px solid #111;border-top:0"></div><small>10 m</small></div>
    <p style="margin:12px 0 4px;font-weight:600">At the app's scale, light and dark theme</p>
    <div style="display:flex;flex-direction:column;gap:8px">${panel("#ffffff", "#334155")}${panel("#0f1729", "#cbd5e1")}</div>
    <table style="margin-top:12px;border-collapse:collapse;max-width:900px">${facts(rec)}</table>
    <style>th{text-align:left;padding:2px 12px 2px 0;color:#475569;vertical-align:top}td{white-space:pre-wrap}</style>
  </body></html>`);
  await page.setViewportSize({ width: Math.max(big, small) + 72, height: 400 });
  await page.screenshot({ path: join(OUT, `${id}.png`), fullPage: true });
  console.log(join(OUT, `${id}.png`));
}
await browser.close();
