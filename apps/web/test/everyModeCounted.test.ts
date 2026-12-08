/**
 * Every mode is counted everywhere. Each time a mode was added, some part of the app went on as if it did not
 * exist, and the planner saw a network with a line missing or a line that cost nothing:
 * - the cable car had no construction or operating cost and was missing from Tables (Damascus bugs 26, 27);
 * - the ferry was left out of Tables, timetables, service, costs and energy, but counted in fares and the
 *   appraisal, which then showed a free, profitable project (Beirut test, bugs 4 and 7);
 * - a ferry-only project had no project area, so no map data could be imported (Beirut test, bug 1).
 *
 * For every rail mode, every street mode and every mode an add-on draws as a line, the check makes a one-line
 * project and looks for the line in the Tables line facts, the cost estimate (a line summary and a cost to
 * build and to run), the schematic, the timetable the journey planner and benefits ride, and the box around
 * what is drawn (the project area). A new mode is picked up from the mode lists and the bundled add-ons by
 * itself, so a new mode left out of one of these fails here.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import * as railDesign from "../src/wasm/rail-design/rail_design_wasm.js";
import { drawnBox } from "../src/features/area/drawnBox";
import { projectTimetable } from "../src/features/benefits/timetable";
import { BASE_PRICES } from "../src/features/costs/economy";
import { estimate, isConstruction } from "../src/features/costs/model";
import { readZip } from "../src/features/gtfs/zip";
import type { PluginLineInput } from "../src/features/journey-planner/network";
import type { Timetable } from "../src/features/journey-planner/types";
import { loadRailEngine } from "../src/features/railways/engine";
import { RAIL_MODES } from "../src/features/railways/modes";
import { addLine } from "../src/features/railways/serviceLines";
import type { Network } from "../src/features/railways/types";
import { schematicNetwork } from "../src/features/schematic/lines";
import { MODE_ORDER } from "../src/features/street-lines/modes";
import type { SavedStreetLine } from "../src/features/street-lines/saved";
import { ferryLines } from "../src/features/tables/ferries";
import { lineFacts } from "../src/features/tables/lineFacts";
import { buildRailway } from "../src/features/tables/railBuild";
import { ropewayLines } from "../src/features/tables/ropeways";
import type { SavedPluginLine } from "../src/kits/saved";
import { PLUGINS, setActivePlugins } from "../src/plugins/registry";

const EXAMPLE = resolve(__dirname, "../../../examples/projects/damascus-tram-and-bus-network.mslab");
const AT: [number, number] = [36.2765, 33.5138];
const FAR: [number, number] = [36.2924, 33.5262];

/** The places a line must show up in. */
type Place =
  "tables" | "costs line" | "construction cost" | "operating cost" | "schematic" | "timetable" | "area";

/**
 * Modes missing from a place today, by `<mode> <place>`, with the reason. Each is an open bug or a part not built
 * yet; once it is there, the test fails until the entry is removed.
 */
const KNOWN: Record<string, string> = {};

/** Add-on modes drawn as a service zone, not as a line: they have no line to count. */
const ZONE_KITS = new Set(["service-zone"]);

/** A one-line project of some mode. */
interface OneLine {
  mode: string;
  railway: Network | null;
  streetLines: SavedStreetLine[];
  plugins: Record<string, SavedPluginLine>;
}

let damascusBus: SavedStreetLine;

beforeAll(async () => {
  await railDesign.default({
    module_or_path: readFileSync(resolve(__dirname, "../src/wasm/rail-design/rail_design_wasm_bg.wasm")),
  });
  setActivePlugins(PLUGINS);
  const files = await readZip(new Uint8Array(readFileSync(EXAMPLE)), (n) => n.startsWith("data/"));
  const lines = (JSON.parse(files["data/street-lines.json"]!) as { doc: { lines: SavedStreetLine[] } }).doc
    .lines;
  // A routed bus line of the example (B7 has every leg routed).
  damascusBus = lines.find(
    (l) => l.view.points.length > 2 && l.view.legs.every((g) => g.status !== "error"),
  )!;
}, 120_000);

/** Purpose: a rail line of `mode`: the engine's sample railway with one service line end to end. */
async function railOf(mode: string): Promise<Network> {
  const doc = JSON.parse(railDesign.RailDesigner.sample(mode, AT[0], AT[1])) as Network;
  const engine = await loadRailEngine();
  try {
    return addLine(doc, engine.build(doc, null).train_length_m)[0];
  } finally {
    engine.dispose();
  }
}

/** Purpose: a two-stop line of an add-on mode, saved as the add-on's tool saves it. */
function pluginOf(mode: string, kit: string): Record<string, SavedPluginLine> {
  // The mode's first system in its add-on's values (a cable car: mgd; an aerial tramway: reversible).
  const defaults = PLUGINS.find((p) => p.defaults[mode])?.defaults[mode] ?? {};
  const system = Object.keys(defaults).find((k) => k !== "*") ?? "mgd";
  const line: PluginLineInput = {
    id: mode,
    mode,
    name: `Line of ${mode}`,
    color: "#7c3aed",
    stops: [
      { name: "A", lonlat: AT },
      { name: "B", lonlat: FAR },
    ],
    headwayS: 600,
    directions: [
      [
        { stop: 0, run_s: 0, dwell_s: 0 },
        { stop: 1, run_s: 300, dwell_s: 0 },
      ],
      [
        { stop: 1, run_s: 0, dwell_s: 0 },
        { stop: 0, run_s: 300, dwell_s: 0 },
      ],
    ],
  };
  const noise =
    kit === "straight-spans"
      ? {
          kit,
          mode,
          system,
          operation: "continuous",
          headway_s: 12,
          trip_time_s: 300,
          stations: [
            { lonlat: AT, kind: "intermediate" },
            { lonlat: FAR, kind: "intermediate" },
          ],
          station_height_m: 8,
          towers: [],
        }
      : {
          kit,
          mode,
          vessel: "catamaran",
          headway_s: 600,
          legs: [{ path: [AT, FAR], length_m: 2000, time_s: 300 }],
          berths: [
            { lonlat: AT, name: "A", docked_s: 300 },
            { lonlat: FAR, name: "B", docked_s: 300 },
          ],
        };
  const doc =
    kit === "straight-spans"
      ? {
          mode,
          system,
          stations: [
            { kind: "intermediate", name: "A", lonlat: AT },
            { kind: "intermediate", name: "B", lonlat: FAR },
          ],
        }
      : {
          mode,
          vessel: "catamaran",
          piers: [
            { name: "A", lonlat: AT },
            { name: "B", lonlat: FAR },
          ],
        };
  return { [mode]: { kit, doc, line, noise } as unknown as SavedPluginLine };
}

/** Every mode a planner can draw a line of: rail, street, and the line modes of the bundled add-ons. */
function modes(): { mode: string; make: () => Promise<OneLine> }[] {
  const rail = RAIL_MODES.map(({ id }) => ({
    mode: id,
    make: async () => ({ mode: id, railway: await railOf(id), streetLines: [], plugins: {} }),
  }));
  const street = MODE_ORDER.map((m) => ({
    mode: m,
    make: async () => ({
      mode: m,
      railway: null,
      streetLines: [{ ...damascusBus, profile: { ...damascusBus.profile, mode: m } }],
      plugins: {},
    }),
  }));
  const addOn = PLUGINS.flatMap((p) =>
    (p.tools ?? [])
      .filter((t) => !ZONE_KITS.has(t.kit))
      .flatMap((t) =>
        t.modes.map((m) => ({
          mode: m,
          make: async () => ({ mode: m, railway: null, streetLines: [], plugins: pluginOf(m, t.kit) }),
        })),
      ),
  );
  return [...rail, ...street, ...addOn];
}

/** Purpose: the places a one-line project's line is missing from. */
async function missingFrom(p: OneLine): Promise<Place[]> {
  const built = p.railway
    ? await buildRailway(p.railway, loadRailEngine, async (pts) => pts.map(() => 0))
    : { view: null, reports: {}, timetable: undefined };
  const ropeways = ropewayLines(p.plugins, undefined, PLUGINS, undefined);
  const ferries = ferryLines(p.plugins, undefined, PLUGINS, undefined);
  const input = {
    railway: p.railway,
    view: built.view,
    reports: built.reports,
    streetLines: p.streetLines,
    prefs: undefined,
    ropeways,
    ferries,
  };
  const facts = lineFacts(input);
  const est = estimate({ ...input, prices: BASE_PRICES });
  const pluginInputs = Object.values(p.plugins).map((x) => x.line as PluginLineInput);
  const net = schematicNetwork(p.railway, { lines: p.streetLines }, pluginInputs);
  const tt: Timetable | null = projectTimetable(
    p.streetLines,
    (built.timetable as Timetable) ?? null,
    pluginInputs,
  );
  const box = drawnBox({
    railway: p.railway ? { doc: p.railway } : undefined,
    "street-lines": p.streetLines.length ? { doc: { lines: p.streetLines } } : undefined,
    "plugin-lines": Object.keys(p.plugins).length ? { doc: { tools: p.plugins } } : undefined,
  });
  const ofMode = <T extends { mode: string }>(xs: readonly T[]) => xs.filter((x) => x.mode === p.mode);
  const missing: Place[] = [];
  if (!ofMode(facts).length) missing.push("tables");
  if (!ofMode(est.lines).length) missing.push("costs line");
  const items = ofMode(est.items);
  if (!items.some((i) => isConstruction(i.category) && i.amount[1] > 0)) missing.push("construction cost");
  if (!items.some((i) => !isConstruction(i.category) && i.amount[1] > 0)) missing.push("operating cost");
  if (!ofMode(net.lines).length) missing.push("schematic");
  if (!tt || !(tt.trips.length || tt.frequency_patterns?.length)) missing.push("timetable");
  const inBox = (pt: [number, number]) =>
    !!box && pt[0] >= box[0] && pt[0] <= box[2] && pt[1] >= box[1] && pt[1] <= box[3];
  const someStop = net.lines.flatMap((l) => l.stops).map((i) => net.stations[i]!.lonlat)[0];
  if (!someStop || !inBox(someStop)) missing.push("area");
  return missing;
}

describe("every mode is counted everywhere", () => {
  const all = modes();

  it("knows the modes (the list works)", () => {
    const ids = all.map((m) => m.mode);
    for (const m of ["tram", "metro", "bus", "trolleybus", "cable_car", "ferry"]) expect(ids).toContain(m);
  });

  it.each(all.map((m) => [m.mode, m] as const))("%s", async (mode, m) => {
    const missing = await missingFrom(await m.make());
    const open = missing.filter((place) => !KNOWN[`${mode} ${place}`]);
    expect(open, `${mode} is missing from`).toEqual([]);
    for (const k of Object.keys(KNOWN).filter((x) => x.startsWith(`${mode} `)))
      expect(missing, `${k} is listed as known but is no longer missing`).toContain(k.slice(mode.length + 1));
  });
});
