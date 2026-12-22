/**
 * Every street vehicle has a home (Homlo: vehicles never appear or disappear, and can always be found on the
 * map): the depot step (crates/depot-layout `fleet`) on the Damascus example and on lines set to "Auto". The rules
 * that must always hold: each vehicle has one home or a stated reason, no slot holds two vehicles, the same project
 * gives the same answer, adding a line moves no other line while there is room, and the answer comes fast.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import * as wasm from "../src/wasm/depot-layout/depot_layout_wasm.js";
import { depotParking } from "../src/features/capacity/parking";
import {
  type FleetHomes,
  fleetInput,
  type FleetInput,
  homeChecks,
  lineDepot,
  pickLineDepot,
  streetDeadRuns,
  vehicleHomes,
} from "../src/features/depots/fleetHomes";
import { depotGates, lineFleet } from "../src/features/depots/model";
import { designChecks } from "../src/server/designChecks";
import type { DepotEngine, DepotReports, SavedDepot } from "../src/features/depots/types";
import type { FleetDoc } from "../src/features/fleet/model";
import { readZip } from "../src/features/gtfs/zip";
import { fleetFeatures, shortName } from "../src/workspace/FleetLayer";
import { roadDepot } from "../src/features/road-sim/scenario";
import type { SavedStreetLine } from "../src/features/street-lines/saved";
import type { PreferencesDoc } from "../src/workspace/preferences";

let assign: (input: FleetInput) => FleetHomes;
let engine: DepotReports & Pick<DepotEngine, "assignFleet">;
let depots: SavedDepot[];
let lines: SavedStreetLine[];
let prefs: PreferencesDoc["values"] | undefined;

beforeAll(async () => {
  await wasm.default({
    module_or_path: readFileSync(resolve(__dirname, "../src/wasm/depot-layout/depot_layout_wasm_bg.wasm")),
  });
  assign = (input) => JSON.parse(wasm.assign_fleet(JSON.stringify(input)));
  engine = { analyse: (input) => JSON.parse(wasm.analyse_depot(JSON.stringify(input))), assignFleet: assign };
  const file = resolve(__dirname, "../../../examples/projects/damascus-tram-and-bus-network.mslab");
  const files = await readZip(new Uint8Array(readFileSync(file)), (n) => n.startsWith("data/"));
  depots = (JSON.parse(files["data/depots.json"]!) as { doc: { depots: SavedDepot[] } }).doc.depots;
  lines = (JSON.parse(files["data/street-lines.json"]!) as { doc: { lines: SavedStreetLine[] } }).doc.lines;
  prefs = (JSON.parse(files["data/preferences.json"]!) as { doc: PreferencesDoc }).doc.values;
});

/** Purpose: the rules every answer must hold; returns the answer. */
function holds(input: FleetInput) {
  const out = assign(input);
  input.groups.forEach((g, k) => {
    const h = out.groups[k]!;
    const placed = h.parts.reduce((a, p) => a + p.count, 0);
    expect(placed + h.unplaced, `${g.name}: one home or a reason each`).toBe(g.count);
    expect(h.unplaced > 0, `${g.name}: a reason exactly when some have no home`).toBe(h.layer !== null);
  });
  const slots = out.slots.map((s) => `${s.depot}|${s.slot}`);
  expect(new Set(slots).size, "no slot holds two vehicles").toBe(slots.length);
  const vehicles = out.slots.map((s) => `${s.line}|${s.vehicle}`);
  expect(new Set(vehicles).size, "no vehicle in two slots").toBe(vehicles.length);
  for (const u of out.depots) if (u.slots !== null) expect(u.vehicles).toBeLessThanOrEqual(u.slots);
  return out;
}

describe("Damascus: every bus has a home", () => {
  it("gives every line's vehicles (with spares) a home and a slot, as the road run parks them", () => {
    const input = fleetInput(depots, lines, null, prefs);
    expect(input.groups).toHaveLength(lines.length);
    const out = holds(input);
    for (const [k, g] of input.groups.entries()) {
      expect(g.count).toBe(lineFleet(lines[k]!, prefs));
      expect(out.groups[k]!.parts.map((p) => p.depot)).toEqual([lines[k]!.depotId]);
    }
    // The same slots the road run gives each vehicle of a depot's lines.
    for (const d of depots) {
      const road = roadDepot(d, lines, prefs, engine).assignments.map(
        (a) => `${a.line}|${a.vehicle}|${a.slot}`,
      );
      const step = out.slots.filter((s) => s.depot === d.id).map((s) => `${s.line}|${s.vehicle}|${s.slot}`);
      expect(step.sort()).toEqual(road.sort());
    }
  });

  it("gives the same answer every time, fast", () => {
    const input = fleetInput(depots, lines, null, prefs);
    const t0 = performance.now();
    const a = JSON.stringify(assign(input));
    const ms = performance.now() - t0;
    expect(JSON.stringify(assign(input))).toBe(a);
    expect(ms, "the step's speed budget for a city").toBeLessThan(200);
  });

  it("puts every vehicle on the map: in its slot, or with the reason at its line's end", () => {
    const input = fleetInput(depots, lines, null, prefs);
    const out = assign(input);
    const homes = vehicleHomes(input, out, depots);
    expect(homes).toHaveLength(input.groups.reduce((a, g) => a + g.count, 0));
    for (const h of homes) {
      expect(Number.isFinite(h.at[0]) && Number.isFinite(h.at[1])).toBe(true);
      if (h.depot === null) expect(h.problem, "a vehicle with no home says why").not.toBeNull();
    }
  });

  it("parks the replay's vehicles in the step's slots, numbering from the first vehicle", async () => {
    const park = await depotParking(depots, lines, null, prefs, engine);
    const out = assign(fleetInput(depots, lines, null, prefs));
    const first = out.slots.find((s) => s.line === "street:0" && s.vehicle === 1)!;
    const slot = depots
      .find((d) => d.id === first.depot)!
      .layout!.lanes.flatMap((l) => l.slots)
      .find((s) => s.id === first.slot)!;
    expect(park(0, 0)?.at).toEqual(slot.center);
  });
});

describe("Auto: the step chooses the depot", () => {
  it("keeps every line in the depot it has while it passes and has room (moved only without room)", () => {
    const auto = lines.map((l) => ({ ...l, depotAuto: true }));
    const out = holds(fleetInput(depots, auto, null, prefs));
    auto.forEach((l, k) => {
      expect(lineDepot(out, k)).toBe(l.depotId);
      expect(out.groups[k]!.moved).toBe(false);
    });
  });

  it("places new lines one by one without moving the lines placed before", () => {
    const fresh: SavedStreetLine[] = [];
    for (const l of lines) {
      fresh.push({ ...l, depotId: null, depotAuto: true });
      const out = holds(fleetInput(depots, fresh, null, prefs));
      fresh.forEach((f, k) => {
        if (f.depotId) expect(lineDepot(out, k), `${f.name} moved`).toBe(f.depotId);
        fresh[k] = { ...f, depotId: lineDepot(out, k) };
      });
    }
    expect(fresh.every((f) => f.depotId)).toBe(true);
  });

  it("chooses for the line being edited with the others as saved", async () => {
    const k = lines.findIndex((l) => l.name.startsWith("O4"));
    const line = { ...lines[k]!, depotId: null, depotAuto: true };
    const id = await pickLineDepot(line, k, lines, depots, null, prefs, assign);
    expect(depots.map((d) => d.id)).toContain(id);
  });

  it("chooses the depot nearest by street, as the line tool measured it, and ignores runs to moved gates", () => {
    const k = lines.findIndex((l) => l.name.startsWith("O4"));
    const fresh = lines.map((l, i) => (i === k ? { ...l, depotId: null, depotAuto: true } : l));
    const before = lineDepot(holds(fleetInput(depots, fresh, null, prefs)), k);
    const other = depots.find((d) => d.id !== before && depotGates(d).exits.length)!;
    const deadRuns = depots
      .filter((d) => depotGates(d).exits.length)
      .map((d) => ({ depot: d.id, exits: depotGates(d).exits, m: d.id === other.id ? 100 : 1_000_000 }));
    const measured = fresh.map((l, i) => (i === k ? { ...l, deadRuns } : l));
    const input = fleetInput(depots, measured, null, prefs);
    expect(input.groups[k]!.dead_runs?.[other.id]).toBe(100);
    expect(lineDepot(holds(input), k)).toBe(other.id);
    const moved = deadRuns.map((r) => ({ ...r, exits: [[0, 0] as [number, number]] }));
    expect(streetDeadRuns({ deadRuns: moved }, depots)).toEqual({});
  });

  it("says why when no depot takes a line", () => {
    const k = 0;
    const trolley = lines.map((l, i) =>
      i === k
        ? { ...l, depotId: null, depotAuto: true, profile: { ...l.profile, mode: "trolleybus" as const } }
        : l,
    );
    const noTrolley = depots.map((d) => ({ ...d, modes: d.modes.filter((m) => m !== "trolleybus") }));
    const out = holds(fleetInput(noTrolley, trolley, null, prefs));
    expect(out.groups[k]!.layer).toBe("mode");
    expect(out.groups[k]!.parts).toEqual([]);
    expect(out.groups[k]!.unplaced).toBe(lineFleet(trolley[k]!, prefs));
  });

  it("tells agents' check_design_rules when a line finds no depot, as the Checks panel does", async () => {
    const k = 0;
    const trolley = lines.map((l, i) =>
      i === k
        ? { ...l, depotId: null, depotAuto: true, profile: { ...l.profile, mode: "trolleybus" as const } }
        : l,
    );
    const noTrolley = depots.map((d) => ({ ...d, modes: d.modes.filter((m) => m !== "trolleybus") }));
    const input = fleetInput(noTrolley, trolley, null, prefs);
    const homes = assign(input);
    const checks = homeChecks(input, homes);
    expect(checks.find((c) => c.group === `street:${k}` && c.kind === "noHome")).toMatchObject({
      severity: "warning",
      layer: "mode",
    });
    const done = await designChecks(
      [],
      null,
      { modes: [], parts: ["depots"] },
      {
        railwayDoc: null,
        railway: async () => null,
        depots: async () => [],
        swept: async () => {
          throw new Error("not asked");
        },
        fleetHomes: async () => ({ input, homes }),
      },
    );
    const f = done.findings.find((x) => x.about === trolley[k]!.name)!;
    expect(f).toMatchObject({ part: "depots", severity: "warning" });
    expect(f.text).toMatch(/vehicles have no depot: mode not served/);
  });
});

describe("The Fleet's vehicles", () => {
  it("count instead of the timetable's where the Fleet has the type, and the rest are spares", () => {
    const k = lines.findIndex((l) => l.vehicle);
    const key = lines[k]!.vehicle!;
    const need = fleetInput(depots, lines, null, prefs)
      .groups.filter((g) => g.vehicle === key)
      .reduce((a, g) => a + g.count, 0);
    const pinned = depots[1]!.id;
    const fleet: FleetDoc = {
      vehicles: [],
      units: [
        ...Array.from({ length: need + 3 }, (_, i) => ({
          id: `u${i}`,
          vehicle: key,
          number: `${100 + i}`,
          depot: i === 0 ? pinned : null,
          year: null,
          status: "active" as const,
        })),
        { id: "old", vehicle: key, number: "99", depot: null, year: null, status: "retired" as const },
      ],
    };
    const input = fleetInput(depots, lines, fleet, prefs);
    const spares = input.groups.filter((g) => g.id.startsWith("spare:"));
    // 3 extra: the pinned one stays in its depot, the other two go near the lines of their type.
    expect(spares.map((g) => [g.count, g.fixed, g.current === pinned])).toEqual(
      expect.arrayContaining([
        [2, false, false],
        [1, true, true],
      ]),
    );
    const out = holds(input);
    const pin = out.groups[input.groups.findIndex((g) => g.fixed && g.id.startsWith("spare:"))]!;
    expect(pin.parts[0]!.depot).toBe(pinned);
  });

  it("with fewer vehicles than the timetable needs, lines get what there is", () => {
    const k = lines.findIndex((l) => l.vehicle);
    const key = lines[k]!.vehicle!;
    const fleet: FleetDoc = {
      vehicles: [],
      units: [{ id: "u", vehicle: key, number: "1", depot: null, year: null, status: "active" }],
    };
    const input = fleetInput(depots, lines, fleet, prefs);
    expect(input.groups.filter((g) => g.vehicle === key).reduce((a, g) => a + g.count, 0)).toBe(1);
  });
});

describe("The Vehicles and depots map layer", () => {
  it("draws a point per vehicle in its line's colour, labelled with the line's number, and a link per depot", () => {
    const input = fleetInput(depots, lines, null, prefs);
    const out = assign(input);
    const homes = vehicleHomes(input, out, depots);
    const f = fleetFeatures(homes, input, out, depots, lines, (h) => `${shortName(h.name)} ${h.vehicle}`);
    expect(f.points.features).toHaveLength(homes.length);
    expect(f.points.features[0]!.properties.label).toMatch(/^[A-Z]\d+ \d+$/);
    expect(new Set(f.points.features.map((x) => x.properties.color)).size).toBeGreaterThan(1);
    expect(f.links.features.length).toBe(lines.length);
  });

  it("shows a vehicle with no home in red at its line's end, with the reason", () => {
    const trolley = lines.map((l, i) =>
      i === 0
        ? { ...l, depotId: null, depotAuto: true, profile: { ...l.profile, mode: "trolleybus" as const } }
        : l,
    );
    const noTrolley = depots.map((d) => ({ ...d, modes: d.modes.filter((m) => m !== "trolleybus") }));
    const input = fleetInput(noTrolley, trolley, null, prefs);
    const homes = vehicleHomes(input, assign(input), noTrolley);
    const lost = homes.filter((h) => h.group === "street:0");
    expect(lost.length).toBe(lineFleet(trolley[0]!, prefs));
    for (const h of lost) {
      expect(h.depot).toBeNull();
      expect(h.problem).toBe("mode");
    }
    const f = fleetFeatures(homes, input, assign(input), noTrolley, trolley, (h) => h.name);
    expect(f.points.features.find((x) => x.properties.group === "street:0")!.properties.color).toBe(
      "#dc2626",
    );
  });

  it("labels with the line's number when its name starts with one", () => {
    expect(shortName("B1 Abbasiyeen-Jaramana")).toBe("B1");
    expect(shortName("Airport Express")).toBe("Airport Express");
    expect(shortName("Express")).toBe("Express");
  });
});
