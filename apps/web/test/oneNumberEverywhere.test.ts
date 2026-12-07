/**
 * One number everywhere: a line's length, its stops and its vehicles in service are the same wherever the app
 * shows them. When two places work a figure out each in their own way, one of them goes stale or measures
 * something else, and planners get two answers:
 * - Tables used a route snapshot taken with half-loaded streets: O2 7.23 km against about 28 km in the editor
 *   (Damascus bug 12; bug 32);
 * - a rail line measured 19.1 km in the agent tools and 13.7 km in the cost table (Syria test B078, B077);
 * - a bus line had a fleet of 55 in its vehicle blocks and 6 in the cost table (Damascus instance B7);
 * - the strip map measured a ferry in straight lines between piers (Beirut test, bug 8).
 *
 * For every line of the Damascus example project (trams, buses, cable car) the check compares the Tables line
 * facts, the cost estimate, the infrastructure quantities, the street line editor's own summary and the
 * schematic and strip map. A figure that differs today because of a known bug is listed in `KNOWN` with the
 * reason and runs as an expected failure: once fixed, the test fails until the entry is removed.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import * as railDesign from "../src/wasm/rail-design/rail_design_wasm.js";
import { BASE_PRICES } from "../src/features/costs/economy";
import { estimate } from "../src/features/costs/model";
import { readZip } from "../src/features/gtfs/zip";
import type { PluginLineInput } from "../src/features/journey-planner/network";
import { loadRailEngine } from "../src/features/railways/engine";
import type { LineReport, Network, RailView } from "../src/features/railways/types";
import { schematicNetwork } from "../src/features/schematic/lines";
import type { SavedStreetLine } from "../src/features/street-lines/saved";
import { lineStats } from "../src/features/street-lines/summary";
import { buildRailway } from "../src/features/tables/railBuild";
import { ferryLines } from "../src/features/tables/ferries";
import { lineFacts } from "../src/features/tables/lineFacts";
import { quantities } from "../src/features/tables/quantities";
import { ropewayLines } from "../src/features/tables/ropeways";
import type { SavedPluginLine } from "../src/kits/saved";
import { PLUGINS, setActivePlugins } from "../src/plugins/registry";

const EXAMPLE = resolve(__dirname, "../../../examples/projects/damascus-tram-and-bus-network.mslab");

/** Figures may differ by rounding: this share of the larger one, or 50 m. */
const TOLERANCE = 0.02;
const close = (a: number, b: number, abs = 0.05) =>
  Math.abs(a - b) <= Math.max(abs, TOLERANCE * Math.max(a, b));

/**
 * Figures that differ today from the Tables figure, by `<kind of line> <figure> <place>`, with the reason. Each is
 * an open bug found by this check.
 */
const KNOWN: Record<string, string> = {
  "rail lengthKm strip map":
    "The strip map's Length measures a rail line in straight lines between its stations (3 to 9 % short on " +
    "the Damascus trams); Tables, costs and the railway editor measure along the track.",
  "street inService editor":
    "The street line editor's vehicle count is the circuit time over the headway; Tables and costs count the " +
    "vehicles of the day's service (one more on five Damascus bus lines).",
  "plugin inService strip map":
    "The strip map counts a cable car's vehicles as its round trip over the headway (5 for C1); Tables and costs " +
    "count the cabins on the rope (22).",
  "street inService strip map":
    "The strip map's \"Vehicles in service\" is the street line editor's count, not the Tables one.",
};

let railway: Network;
let view: RailView;
let reports: Record<string, LineReport>;
let streetLines: SavedStreetLine[];
let plugins: Record<string, SavedPluginLine>;
let prefs: Record<string, number> | undefined;

beforeAll(async () => {
  await railDesign.default({
    module_or_path: readFileSync(resolve(__dirname, "../src/wasm/rail-design/rail_design_wasm_bg.wasm")),
  });
  setActivePlugins(PLUGINS);
  const files = await readZip(new Uint8Array(readFileSync(EXAMPLE)), (n) => n.startsWith("data/"));
  const doc = <T>(kind: string) => (JSON.parse(files[`data/${kind}.json`]!) as { doc: T }).doc;
  railway = doc<Network>("railway");
  streetLines = doc<{ lines: SavedStreetLine[] }>("street-lines").lines;
  plugins = doc<{ tools: Record<string, SavedPluginLine> }>("plugin-lines").tools;
  prefs = doc<{ values?: Record<string, number> }>("preferences").values;
  // Flat ground: the figures compared here do not depend on gradients.
  const built = await buildRailway(railway, loadRailEngine, async (points) => points.map(() => 0));
  view = built.view;
  reports = built.reports;
}, 300_000);

/** Every figure of every line, from each place that shows it. */
interface Figures {
  /** One direction, km, by where it is shown. */
  lengthKm: Record<string, number>;
  stops: Record<string, number>;
  inService: Record<string, number>;
}

function figures(): Map<string, Figures> {
  const ropeways = ropewayLines(plugins, undefined, PLUGINS, prefs);
  const ferries = ferryLines(plugins, undefined, PLUGINS, prefs);
  const facts = lineFacts({ railway, view, reports, streetLines, prefs, ropeways, ferries });
  const est = estimate({
    railway,
    view,
    reports,
    streetLines,
    prefs,
    prices: BASE_PRICES,
    ropeways,
    ferries,
  });
  const qty = quantities(railway, view, streetLines);
  const pluginInputs = Object.values(plugins)
    .map((p) => p.line)
    .filter((l): l is PluginLineInput => !!l);
  const net = schematicNetwork(railway, { lines: streetLines }, pluginInputs, prefs);
  const out = new Map<string, Figures>();
  const of = (id: string) => {
    let f = out.get(id);
    if (!f) out.set(id, (f = { lengthKm: {}, stops: {}, inService: {} }));
    return f;
  };
  for (const f of facts) {
    of(f.id).lengthKm.tables = f.lengthKm;
    of(f.id).stops.tables = f.stops;
    of(f.id).inService.tables = f.inService;
  }
  for (const l of est.lines) {
    of(l.id).lengthKm.costs = l.lengthKm;
    of(l.id).inService.costs = l.inService;
  }
  for (const s of qty.street) {
    of(s.id).lengthKm.quantities = s.routeKm;
    of(s.id).stops.quantities = s.stops;
  }
  streetLines.forEach((l, i) => {
    if (l.view.points.length < 2) return;
    const st = lineStats(l.view, l.timing);
    of(`street:${i}`).lengthKm.editor = st.lengthM / 2000;
    of(`street:${i}`).stops.editor = st.stops;
    of(`street:${i}`).inService.editor = st.vehicles;
  });
  for (const l of net.lines) {
    // The schematic names plugin lines by their key; the tables by "plugin:<key>".
    const id = /^(rail|street|plugin):/.test(l.id) ? l.id : `plugin:${l.id}`;
    of(id).lengthKm["strip map"] = l.service.lengthKm;
    // The strip map's stops are stations: stops on both sides of a street are one; it shows no stop count.
    if (l.service.vehicles !== null) of(id).inService["strip map"] = l.service.vehicles;
  }
  // Rail: along the track, as the timetable planner measured the line (what the railway editor shows).
  for (const [id, r] of Object.entries(reports)) {
    const km = r.stations.map((s) => s.km);
    if (km.length >= 2) of(`rail:${id}`).lengthKm.editor = Math.max(...km) - Math.min(...km);
  }
  return out;
}

/** Purpose: where a figure differs from the Tables figure, as `<kind> <figure> <place>` with the lines and values. */
function differences(
  all: Map<string, Figures>,
  figure: keyof Figures,
  exact: boolean,
): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const [id, f] of all) {
    const ref = f[figure].tables;
    if (ref === undefined) continue;
    for (const [where, v] of Object.entries(f[figure])) {
      if (exact ? v === ref : close(v, ref)) continue;
      const key = `${id.split(":")[0]} ${figure} ${where}`;
      const show = (x: number) => (exact ? String(x) : x.toFixed(2));
      out.set(key, [...(out.get(key) ?? []), `${id}: tables ${show(ref)}, ${where} ${show(v)}`]);
    }
  }
  return out;
}

describe("one number everywhere (Damascus example)", () => {
  it("finds every line in every place (the comparison works)", () => {
    const all = figures();
    // Trams, buses and the cable car, each shown in at least two places.
    expect([...all.keys()].filter((k) => k.startsWith("rail:")).length).toBeGreaterThanOrEqual(4);
    expect([...all.keys()].filter((k) => k.startsWith("street:")).length).toBeGreaterThanOrEqual(8);
    expect([...all.keys()].some((k) => k.startsWith("plugin:"))).toBe(true);
    for (const [id, f] of all) {
      expect(f.lengthKm.tables, id).toBeGreaterThan(0);
      expect(Object.keys(f.lengthKm).length, id).toBeGreaterThanOrEqual(2);
    }
  });

  const cases: [keyof Figures, boolean][] = [
    ["lengthKm", false],
    ["stops", true],
    ["inService", true],
  ];
  it.each(cases)("%s is the same wherever it is shown", (figure, exact) => {
    const diff = differences(figures(), figure, exact);
    const open = [...diff].filter(([k]) => !KNOWN[k]).flatMap(([k, v]) => v.map((x) => `${k} (${x})`));
    expect(open).toEqual([]);
    // A known difference that is gone must leave the list, so its fix stays guarded.
    for (const k of Object.keys(KNOWN).filter((x) => x.split(" ")[1] === figure))
      expect([...diff.keys()]).toContain(k);
  });
});
