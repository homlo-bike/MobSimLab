import { railLineFor } from "../src/features/timetables/dayTypes";
import { paramNumber } from "../src/workspace/preferences";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { Map as MapLibreMap } from "maplibre-gl";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

afterEach(cleanup);

/** Markers the editor made, with their drag handlers, so tests can drag edit handles. */
const markers: {
  draggable: boolean;
  at: { lng: number; lat: number };
  on: Map<string, () => void>;
  removed: boolean;
  el?: HTMLElement | undefined;
}[] = [];
vi.mock("maplibre-gl", () => ({
  Marker: class {
    m = {
      draggable: false,
      at: { lng: 0, lat: 0 },
      on: new Map<string, () => void>(),
      removed: false,
      el: undefined as HTMLElement | undefined,
    };
    constructor(opts?: { draggable?: boolean; element?: HTMLElement }) {
      this.m.draggable = !!opts?.draggable;
      this.m.el = opts?.element;
      markers.push(this.m);
    }
    setLngLat(ll?: [number, number]) {
      if (ll) this.m.at = { lng: ll[0], lat: ll[1] };
      return this;
    }
    addTo() {
      return this;
    }
    on(ev: string, f: () => void) {
      this.m.on.set(ev, f);
      return this;
    }
    getLngLat() {
      return this.m.at;
    }
    setOffset() {
      return this;
    }
    getElement() {
      return this.m.el ?? document.createElement("div");
    }
    remove() {
      this.m.removed = true;
    }
  },
}));
vi.mock("../src/features/railways/mapLayers", async (orig) => ({
  ...(await orig<typeof import("../src/features/railways/mapLayers")>()),
  ensureRailLayers: vi.fn(),
  removeRailLayers: vi.fn(),
  drawRail: vi.fn(),
  showConnections: vi.fn(),
}));

import * as wasm from "../src/wasm/rail-design/rail_design_wasm.js";
import {
  addStation,
  addSwitch,
  autoLeads,
  leadRoom,
  turnoutFacingBranch,
  deleteElement,
  repairAnchors,
  resetSignals,
  emptyNetwork,
  kindOf,
  newTrack,
  nextId,
  rememberIds,
  updateSignal,
} from "../src/features/railways/doc";
import { sameAnchor } from "../src/features/railways/editorState";
import { loadRailEngine } from "../src/features/railways/engine";
import { MessageConsole, MessageConsoleProvider } from "../src/shell/messageConsole";
import { consoleText, withConsole } from "./console";
import { type CheckGroup, ChecksProvider, useCheckGroups } from "../src/shell/checks";
import { useEffect } from "react";
import { metres } from "../src/features/railways/mapLayers";
import { clearPlaces, publishPlaces } from "../src/features/naming/registry";
import { fmtM, fmtTime, shiftLevel } from "../src/features/railways/modes";
import { RailwayEditor } from "../src/features/railways/RailwayEditor";
import type { ReplayProblem } from "../src/features/capacity/replayFixes";
import {
  SimulationFindingsProvider,
  useSetSimulationFindings,
} from "../src/features/capacity/simulationFindings";
import { AlignmentExports } from "../src/features/railways/AlignmentExports";
import { TrackImport } from "../src/features/railways/TrackImport";
import { ChecksSection } from "../src/features/railways/RailNetworkSections";
import { drawingTiles } from "../src/features/railways/drawingTiles";
import { tilesFor } from "../src/features/street-lines/tiles";
import { PlannedModesProvider } from "../src/projects/plannedModes";
import {
  addLine,
  electrified,
  stopDwell,
  withStopDwell,
  withReversal,
  reversesAt,
  LINE_COLORS,
  engineLines,
  hhmm,
  insertStop,
  lineProblem,
  linesTrainLength,
  stationTrainLengths,
  withLineTrains,
  moveStop,
  parseHhmm,
  removeLine,
  suggestTrain,
  trainById,
  turnStations,
  updateLine,
} from "../src/features/railways/serviceLines";
import type {
  Network,
  RailEngine,
  RailMode,
  RailView,
  ServiceLine,
  Track,
} from "../src/features/railways/types";

beforeAll(async () => {
  // The engine module is built by tools/wasm/build-rail-design.sh; load its bytes from disk.
  const file = resolve(__dirname, "../src/wasm/rail-design/rail_design_wasm_bg.wasm");
  await wasm.default({ module_or_path: readFileSync(file) });
});

const ORIGIN: [number, number] = [7, 50.9];

/** The engine's sample drawing of a mode at the origin. */
function sample(mode: RailMode): Network {
  return JSON.parse(wasm.RailDesigner.sample(mode, ORIGIN[0], ORIGIN[1])) as Network;
}

/** One OSM street tile: a north–south street through the origin's longitude. */
function streetTile(lat0: number, lat1: number, tags: Record<string, string> = {}): string {
  const t = { highway: "secondary", name: "Station Road", bus: "designated", ...tags };
  return `<osm version="0.6">
  <node id="1" lon="${ORIGIN[0]}" lat="${lat0}"/>
  <node id="2" lon="${ORIGIN[0]}" lat="${lat1}"/>
  <way id="100"><nd ref="1"/><nd ref="2"/>${Object.entries(t)
    .map(([k, v]) => `<tag k="${k}" v="${v}"/>`)
    .join("")}</way>
</osm>`;
}

/** An OSM railway tile: a tram line from the origin 700 m east along the x axis. */
function railTile(tags: Record<string, string> = {}): string {
  const t = { railway: "tram", name: "Harbour Tram", gauge: "1435", electrified: "contact_line", ...tags };
  return `<osm version="0.6">
  <node id="11" lon="${ORIGIN[0]}" lat="${ORIGIN[1]}"/>
  <node id="12" lon="${ORIGIN[0] + 0.01}" lat="${ORIGIN[1]}"/>
  <way id="200"><nd ref="11"/><nd ref="12"/>${Object.entries(t)
    .map(([k, v]) => `<tag k="${k}" v="${v}"/>`)
    .join("")}</way>
</osm>`;
}

/** A single storage track along the x axis through the origin, 800 m long. */
function lineAcross(mode: RailMode): Network {
  const net = emptyNetwork(mode, ORIGIN);
  const t = newTrack(
    net,
    { type: "free", x: -400, y: 0 },
    { tracks: 1, level: "street", power: "auto", use: "storage" },
  );
  return { ...net, tracks: [{ ...t, end: { type: "free", x: 400, y: 0 } }] };
}

describe("railway document edits", () => {
  it("gives ids unique across element types and names stations", () => {
    let d = emptyNetwork("metro", ORIGIN);
    expect(nextId(d)).toBe(1);
    const opts = { level: "street" as const, sides: 0, islands: 1, platformLength: 120 };
    const [d1, a] = addStation(d, [0, 0], opts);
    const [d2, b] = addStation(d1, [500, 0], opts);
    d = d2;
    expect([a, b]).toEqual([1, 2]);
    expect(d.stations.map((s) => s.name)).toEqual(["Riverside", "Northgate"]);
    const t = newTrack(
      d,
      { type: "station", station: 1, end: 1, tracks: [0, 1] },
      {
        tracks: 2,
        level: "street",
        power: "auto",
        use: "running",
      },
    );
    expect(t.id).toBe(3);
    d = { ...d, tracks: [{ ...t, end: { type: "station", station: 2, end: 0, tracks: [0, 1] } }] };
    expect(kindOf(d, 3)).toBe("track");
    expect(kindOf(d, 9)).toBeNull();
  });

  it("keeps a track's shape when the station it ends at is deleted", () => {
    let d = emptyNetwork("metro", ORIGIN);
    [d] = addStation(d, [0, 0], { level: "street", sides: 0, islands: 1, platformLength: 120 });
    const t = newTrack(
      d,
      { type: "free", x: -300, y: 0 },
      { tracks: 1, level: "underground", power: "auto", use: "running" },
    );
    d = { ...d, tracks: [{ ...t, end: { type: "station", station: 1, end: 0, tracks: [0] } }] };
    const out = deleteElement(d, 1, () => [-65, 1.8]);
    expect(out.stations).toHaveLength(0);
    expect(out.tracks[0]!.end).toEqual({ type: "free", x: -65, y: 1.8, level: "underground" });
    expect(out.tracks[0]!.start).toEqual({ type: "free", x: -300, y: 0, level: "underground" });
  });

  it("never leaves a track pointing at a deleted station, also when the view cannot place its end", () => {
    let d = emptyNetwork("metro", ORIGIN);
    [d] = addStation(d, [40, 10], { level: "street", sides: 0, islands: 1, platformLength: 120 });
    const opts = {
      tracks: 1 as const,
      level: "street" as const,
      power: "auto" as const,
      use: "running" as const,
    };
    const t = newTrack(d, { type: "free", x: -300, y: 0 }, opts);
    d = { ...d, tracks: [{ ...t, end: { type: "station", station: 1, end: 0, tracks: [0] } }] };
    // The view knows no place for the end: it becomes a free end at the middle of the deleted station.
    const out = deleteElement(d, 1, () => null);
    expect(out.tracks[0]!.end).toEqual({ type: "free", x: 40, y: 10, level: "street" });
  });

  it("repairs a saved drawing whose tracks point at a station or switch that is gone", () => {
    const base = emptyNetwork("metro", ORIGIN);
    const opts = {
      tracks: 1 as const,
      level: "street" as const,
      power: "auto" as const,
      use: "running" as const,
    };
    const ghost = { type: "station" as const, station: 77, end: 0, tracks: [0] };
    const a = { ...newTrack(base, { type: "free", x: 0, y: 0 }, opts), id: 1 };
    const withCorner = {
      ...a,
      end: ghost,
      points: [
        { x: 200, y: 0 },
        { x: 400, y: 50 },
      ],
    };
    const bare = { ...a, id: 2, start: ghost, end: { type: "free" as const, x: 900, y: 0 } };
    const fromSwitch = {
      ...a,
      id: 3,
      start: { type: "switch" as const, switch: 5, leg: 2 },
      points: [{ x: 10, y: 80 }],
    };
    const sound = { ...a, id: 4, end: { type: "free" as const, x: 0, y: 500 } };
    const doc: Network = {
      ...base,
      tracks: [withCorner, bare, fromSwitch, sound],
      // A switch on the track that has to go, and one on a track that never existed.
      switches: [
        { id: 5, kind: "turnout", track: 2, s: 50, element: "x", side: 1 },
        { id: 6, kind: "turnout", track: 99, s: 50, element: "x", side: 1 },
      ] as Network["switches"],
    };
    const out = repairAnchors(doc);
    // The track with corner points ends at its last one; the one without any is removed with its switch,
    // and the track that left from that switch starts at its first corner point.
    expect(out.tracks.map((t) => t.id)).toEqual([1, 3, 4]);
    expect(out.tracks[1]!.start).toEqual({ type: "free", x: 10, y: 80, level: "street" });
    expect(out.tracks[1]!.points).toEqual([]);
    expect(out.tracks[0]!.end).toEqual({ type: "free", x: 400, y: 50, level: "street" });
    expect(out.tracks[0]!.points).toEqual([{ x: 200, y: 0 }]);
    expect(out.switches).toEqual([]);
    // A sound drawing is handed back as it is.
    expect(repairAnchors(out)).toBe(out);
    // A stabling yard keeps only tracks that are still there, and one left without any goes (Syria test, track 114).
    const yards: Network["yards"] = [
      { id: 7, name: "Yard A", tracks: [2, 4], charging: false, cleaning: false },
      { id: 8, name: "Yard B", tracks: [114], charging: false, cleaning: false },
    ];
    expect(repairAnchors({ ...doc, yards }).yards).toEqual([{ ...yards[0]!, tracks: [4] }]);
    // A yard whose tracks are all there is kept as it is.
    const kept = { ...out, yards: [{ ...yards[0]!, tracks: [4] }] };
    expect(repairAnchors(kept)).toBe(kept);
  });

  it("frees the branch of a deleted switch, so no track is left that cannot be seen", () => {
    const base = emptyNetwork("regional_rail", ORIGIN);
    const opts = {
      tracks: 2 as const,
      level: "street" as const,
      power: "auto" as const,
      use: "running" as const,
    };
    const main = { ...newTrack(base, { type: "free", x: 0, y: 0 }, opts), id: 10 };
    const branch = {
      ...newTrack(base, { type: "switch", switch: 11, leg: 0 }, opts),
      id: 12,
      end: { type: "free" as const, x: 900, y: 1500 },
    };
    let d: Network = { ...base, tracks: [{ ...main, end: { type: "free", x: 0, y: 2000 } }, branch] };
    [d] = addSwitch(
      { ...d, tracks: [d.tracks[0]!] },
      { kind: "double_junction", track: 10, s: 700, element: "x", side: 1 },
    );
    d = { ...d, tracks: [...d.tracks, branch] };
    expect(d.switches[0]!.id).toBe(11);
    // The view knows where the leg is: the branch starts free there.
    const placed = deleteElement(d, 11, () => [8, 760]);
    expect(placed.switches).toEqual([]);
    expect(placed.tracks[1]!.start).toEqual({ type: "free", x: 8, y: 760, level: "street" });
    // The view does not know it and the branch has no corner point to start at: it goes with the switch.
    expect(deleteElement(d, 11, () => null).tracks.map((t) => t.id)).toEqual([10]);
    const cornered = { ...d, tracks: [d.tracks[0]!, { ...branch, points: [{ x: 300, y: 900 }] }] };
    expect(deleteElement(cornered, 11, () => null).tracks[1]!.start).toEqual({
      type: "free",
      x: 300,
      y: 900,
      level: "street",
    });
  });

  it("never gives the id of a deleted object to the next new one", () => {
    let d = emptyNetwork("metro", ORIGIN);
    const opts = { level: "street" as const, sides: 0, islands: 1, platformLength: 120 };
    [d] = addStation(d, [0, 0], opts);
    [d] = addStation(d, [500, 0], opts);
    const fewer = rememberIds(
      d,
      deleteElement(d, 2, () => null),
    );
    expect(fewer.stations.map((s) => s.id)).toEqual([1]);
    expect(nextId(fewer)).toBe(3);
    const [again, id] = addStation(fewer, [900, 0], opts);
    expect(id).toBe(3);
    // Once a newer object holds the highest id, nothing has to be remembered any more.
    const clean = rememberIds(fewer, again);
    expect(clean.last_id).toBeUndefined();
    // Deleting an older object needs no note either: the drawing is handed back as it is.
    const older = deleteElement(clean, 1, () => null);
    expect(rememberIds(clean, older)).toBe(older);
    // The note survives further changes while it is needed.
    const moved = { ...fewer, stations: fewer.stations.map((s) => ({ ...s, x: 5 })) };
    expect(rememberIds(fewer, moved).last_id).toBe(2);
  });

  it("knows two anchors as the same connection whatever order their fields are saved in", () => {
    // As made here, as the engine writes them, and as the database hands a saved drawing back.
    expect(
      sameAnchor(
        { type: "switch", switch: 11, leg: 0 },
        JSON.parse('{"leg":0,"switch":11,"type":"switch"}') as Network["tracks"][number]["start"],
      ),
    ).toBe(true);
    expect(
      sameAnchor(
        { type: "station", station: 2, end: 0, tracks: [1, 2] },
        JSON.parse(
          '{"end":0,"type":"station","tracks":[1,2],"station":2}',
        ) as Network["tracks"][number]["start"],
      ),
    ).toBe(true);
    expect(
      sameAnchor(
        { type: "station", station: 2, end: 0, tracks: [1, 2] },
        { type: "station", station: 2, end: 0, tracks: [2, 3] },
      ),
    ).toBe(false);
    expect(sameAnchor({ type: "switch", switch: 11, leg: 0 }, { type: "switch", switch: 11, leg: 1 })).toBe(
      false,
    );
    expect(sameAnchor({ type: "free", x: 1, y: 2 }, { type: "free", x: 1, y: 2, level: null })).toBe(true);
    expect(sameAnchor({ type: "free", x: 1, y: 2 }, { type: "switch", switch: 1, leg: 0 })).toBe(false);
  });

  it("deletes the switches on a deleted track", () => {
    let d = emptyNetwork("tram", ORIGIN);
    const t = newTrack(
      d,
      { type: "free", x: 0, y: 0 },
      { tracks: 1, level: "street", power: "auto", use: "running" },
    );
    d = { ...d, tracks: [{ ...t, end: { type: "free", x: 400, y: 0 } }] };
    [d] = addSwitch(d, { kind: "turnout", track: t.id, s: 100, element: "x", side: -1 });
    expect(d.switches[0]!.side).toBe(-1);
    expect(deleteElement(d, t.id, () => null).switches).toHaveLength(0);
  });

  it("turns a new turnout to face the way its branch goes (B054)", () => {
    let d = emptyNetwork("regional_rail", ORIGIN);
    const t = newTrack(
      d,
      { type: "free", x: 0, y: 0 },
      { tracks: 1, level: "street", power: "auto", use: "running" },
    );
    d = { ...d, tracks: [{ ...t, end: { type: "free", x: 400, y: 0 } }] };
    const [withSwitch, sw] = addSwitch(d, { kind: "turnout", track: t.id, s: 200, element: "x", side: 1 });
    d = withSwitch;
    const branch = (endX: number) => ({
      ...newTrack(
        d,
        { type: "switch", switch: sw, leg: 0 },
        { tracks: 1, level: "street", power: "auto", use: "running" },
      ),
      end: { type: "free" as const, x: endX, y: 10 },
    });
    // The leg leaves towards increasing x: a branch back to x = 0 reverses the turnout, and its leg.
    const leg = { p: [233, 2] as [number, number], dir: [0.99, 0.11] as [number, number] };
    const [back, legBack] = turnoutFacingBranch(d, branch(0), leg);
    expect(back.switches[0]!.direction).toBe(-1);
    expect(legBack!.dir[0]).toBeLessThan(0);
    // Onwards: as placed.
    const [on, legOn] = turnoutFacingBranch(d, branch(400), leg);
    expect(on).toBe(d);
    expect(legOn).toBe(leg);
    // A turnout another track already uses stays as it is.
    const used = { ...d, tracks: [...d.tracks, { ...branch(400), id: 99 }] };
    expect(turnoutFacingBranch(used, branch(0), leg)[0]).toBe(used);
  });

  it("sets the straight out of a connection to a share of the distance to the next point", () => {
    const t = newTrack(
      emptyNetwork("metro", ORIGIN),
      { type: "station", station: 1, end: 1, tracks: [0] },
      {
        tracks: 1,
        level: "street",
        power: "auto",
        use: "running",
      },
    );
    const start = { p: [0, 0] as [number, number], dir: [1, 0] as [number, number] };
    expect(autoLeads(t, start, null, [400, 100], 20).lead_start_m).toBeCloseTo(120);
    expect(autoLeads(t, start, null, [30, 100], 20).lead_start_m).toBe(20);
    // Between two connections 169 m apart, the leads leave room for the curves between them: not the design's
    // 80 m each, which left a 7 m curve (B088).
    const end = { p: [165, 35] as [number, number], dir: [-1, 0] as [number, number] };
    const both = autoLeads(t, start, end, null, 80);
    expect(both.lead_start_m).toBeCloseTo(0.3 * Math.hypot(165, 35));
    expect(both.lead_end_m).toBeCloseTo(0.3 * Math.hypot(165, 35));
    // Far apart, the design's shortest lead still holds.
    expect(autoLeads(t, start, { ...end, p: [2000, 35] }, null, 80).lead_start_m).toBeGreaterThanOrEqual(80);
    // The design's shortest lead never reaches past a point drawn closer: it stops a metre short of it, or the
    // track ran out beyond the point and back (Homlo, 22 Dec 2026).
    const close = { ...t, points: [{ x: 50, y: 200 }] };
    expect(autoLeads(close, start, null, null, 80).lead_start_m).toBeCloseTo(49);
  });

  it("keeps a dragged lead grip short of the next point (Homlo, 22 Dec 2026)", () => {
    const from = { p: [0, 0] as [number, number], dir: [1, 0] as [number, number] };
    const base = newTrack(
      emptyNetwork("metro", ORIGIN),
      { type: "station", station: 1, end: 1, tracks: [0] },
      {
        tracks: 1,
        level: "street",
        power: "auto",
        use: "running",
      },
    );
    // A point 60 m ahead: the lead may run to 59 m.
    expect(leadRoom({ ...base, points: [{ x: 60, y: 300 }] }, "start", from, () => null)).toBeCloseTo(59);
    // No point between two anchors 100 m apart: less the other end's 30 m lead.
    const between = {
      ...base,
      end: { type: "switch" as const, switch: 3, leg: 0 },
      lead_end_m: 30,
    };
    expect(leadRoom(between, "start", from, () => [100, 5])).toBeCloseTo(69);
    // The other lead already reaching past this end counts as half the room, not all of it.
    expect(leadRoom({ ...between, lead_end_m: 150 }, "start", from, () => [100, 5])).toBeCloseTo(49.5);
    // A point behind the lead says nothing about its length.
    expect(leadRoom({ ...base, points: [{ x: -40, y: 10 }] }, "start", from, () => null)).toBeNull();
  });

  it("gives a storage track out of a turnout the turnout's short straight, not the line's (B088)", () => {
    // Regional rail: 120 m for the line's 1500 m radius; the 300 m turnout: 24 m.
    const rule = { min: 120, atTurnout: (a: { type: string }) => (a.type === "switch" ? 24 : null) };
    const start = { p: [0, 0] as [number, number], dir: [1, 0] as [number, number] };
    const siding = (use: "storage" | "running") => ({
      ...newTrack(
        emptyNetwork("regional_rail", ORIGIN),
        { type: "switch", switch: 7, leg: 1 },
        { tracks: 1, level: "street", power: "auto", use },
      ),
      // A siding of about 446 m along an old yard lead, its first point 214 m on.
      points: [
        { x: 214, y: 9 },
        { x: 446, y: 12 },
      ],
    });
    expect(autoLeads(siding("storage"), start, null, null, rule).lead_start_m).toBe(24);
    // A running track keeps the line's lead, and so does a storage track out of a station end.
    expect(autoLeads(siding("running"), start, null, null, rule).lead_start_m).toBeCloseTo(120);
    const fromStation = {
      ...siding("storage"),
      start: { type: "station" as const, station: 1, end: 1, tracks: [0] },
    };
    expect(autoLeads(fromStation, start, null, null, rule).lead_start_m).toBeCloseTo(120);
    // A turnout the design does not know yet: the line's lead.
    expect(autoLeads(siding("storage"), start, null, null, { min: 120 }).lead_start_m).toBeCloseTo(120);
  });
});

describe("railway helpers", () => {
  it("draws widths to scale", () => {
    const e = metres(1.435, 0) as unknown as (string | number | string[])[];
    // At zoom 20 on the equator one pixel is 78,271.5 / 2^20 = 0.0746 m.
    const at20 = e[e.indexOf(20) + 1] as number;
    expect(at20).toBeCloseTo(1.435 / (78271.517 / 2 ** 20), 3);
  });

  it("formats lengths, times and levels", () => {
    expect(fmtM(85.4)).toBe("85 m");
    expect(fmtM(1250)).toBe("1.25 km");
    expect(fmtTime(125)).toBe("2:05 min");
    expect(shiftLevel("street", 1)).toBe("elevated");
    expect(shiftLevel("underground2", -1)).toBe("underground2");
  });
});

describe("railway engine (WebAssembly)", () => {
  const modes: RailMode[] = ["tram", "metro", "regional_rail", "high_speed_rail"];
  it.each(modes)("builds the %s example without errors", async (mode) => {
    const e = await loadRailEngine();
    const doc = e.sample(mode, ORIGIN);
    const v = e.build(doc, null);
    expect(v.counts.errors).toBe(0);
    expect(v.switches.length).toBeGreaterThan(0);
    expect(v.layers.tracks.features.length).toBeGreaterThan(0);
    expect(v.connections.length).toBeGreaterThan(0);
    e.dispose();
  });

  it("offers only the switches the project uses, with its default turnout", async () => {
    const e = await loadRailEngine();
    const doc = e.sample("regional_rail", ORIGIN);
    const all = e.build(doc, null);
    const ids = all.turnouts.map((x) => x.id);
    const lib = all.params.default_turnout;
    const other = ids.find((id) => id !== lib)!;
    const slip = all.slip_elements[0]!.id;
    e.setSwitchChoice!({
      off: [ids.find((id) => id !== lib && id !== other)!, slip],
      default_turnout: { regional_rail: other },
    });
    const v = e.build(doc, null);
    expect(v.turnouts.length).toBe(ids.length - 1);
    expect(v.params.default_turnout).toBe(other);
    expect(v.modes.regional_rail?.params.default_turnout).toBe(other);
    expect(v.slip_elements.some((x) => x.id === slip)).toBe(false);
    // The tram network in the same drawing keeps its library default.
    expect(v.modes.tram?.params.default_turnout).toBe(all.modes.tram?.params.default_turnout);
    e.setSwitchChoice!({ off: [], default_turnout: {} });
    expect(e.build(doc, null).turnouts.length).toBe(ids.length);
    e.dispose();
  });

  it("crosses a tram line and a regional railway on one shared diamond", async () => {
    const e = await loadRailEngine();
    const v = e.build(e.sample("regional_rail", ORIGIN), null);
    const diamond = v.crossings.find((c) => c.kind === "diamond");
    expect(diamond?.modes).toEqual(["regional_rail", "tram"]);
    expect(diamond?.id).toMatch(/^x\d+-\d+-0$/);
    expect(v.issues.some((i) => /Only one train at a time/.test(i.text))).toBe(true);
    expect(v.counts.errors).toBe(0);
    expect(Object.keys(v.modes).sort()).toEqual(["regional_rail", "tram"]);
    // Sleepers of both systems share one layer per level, under all rails of that level.
    const modes = new Set(v.layers.tracks.features.map((f) => f.properties.mode));
    expect(modes).toEqual(new Set(["regional_rail", "tram"]));
    e.dispose();
  });

  it("exports the track topology of the last build for operations", async () => {
    const e = await loadRailEngine();
    e.build(e.sample("metro", ORIGIN), null);
    const t = e.topology() as {
      schema: string;
      valid: boolean;
      sections: { id: string }[];
      switches: { id: number; legs: string[] }[];
      platform_edges: unknown[];
    };
    expect(t.schema).toBe("mobsimlab.rail-topology/1");
    expect(t.valid).toBe(true);
    expect(t.sections.map((s) => s.id)).toContain("s1.0");
    expect(t.switches.map((s) => s.id)).toEqual([4, 5]);
    expect(t.platform_edges).toHaveLength(4);
    e.dispose();
  });

  it("finds level crossings with streets and exports them for operations", async () => {
    const e = await loadRailEngine();
    expect(e.addStreetTile(streetTile(50.899, 50.901))).toBe(1);
    const v = e.build(lineAcross("regional_rail"), null);
    expect(v.level_crossings).toHaveLength(1);
    const x = v.level_crossings[0]!;
    expect(x).toMatchObject({ street: "Station Road", protection: "barriers", standard: true, bus: true });
    expect(x.angle_deg).toBeCloseTo(90, 0);
    expect(v.issues.some((i) => /Level crossing with Station Road/.test(i.text))).toBe(true);
    const kinds = v.layers.level_crossings.features.map((f) => f.properties?.kind);
    expect(kinds).toEqual(expect.arrayContaining(["deck", "stop_line", "barrier"]));
    const t = e.topology() as {
      level_crossings: { id: string; sections: string[]; street: { way: number } }[];
    };
    expect(t.level_crossings[0]).toMatchObject({
      id: "lc1-100-0",
      sections: ["t1.0.0"],
      street: { way: 100 },
    });
    // A metro line may not cross a street on the level; a street on a bridge is no crossing.
    const m = e.build(lineAcross("metro"), null);
    expect(m.level_crossings[0]).toMatchObject({ standard: false, special_measures: ["mode", "third_rail"] });
    expect(m.issues.some((i) => i.severity === "error")).toBe(false);
    expect(
      m.issues.some((i) => i.severity === "warning" && /normally have no level crossings/.test(i.text)),
    ).toBe(true);
    e.clearStreets();
    e.addStreetTile(streetTile(50.899, 50.901, { bridge: "yes" }));
    expect(e.build(lineAcross("regional_rail"), null).level_crossings).toHaveLength(0);
    e.dispose();
  });

  it("finds footpaths and cycle paths crossing the track", async () => {
    const e = await loadRailEngine();
    e.addStreetTile(
      streetTile(50.899, 50.901, { highway: "footway", name: "Mill Path", bus: "no", bicycle: "yes" }),
    );
    const v = e.build(lineAcross("regional_rail"), null);
    expect(v.level_crossings[0]).toMatchObject({
      street: "Mill Path",
      protection: "path_gates",
      path: "foot_cycle",
    });
    expect(
      v.issues.some((i) => /Path crossing with Mill Path for people on foot and cyclists/.test(i.text)),
    ).toBe(true);
    const t = e.topology() as { level_crossings: { protection: string; street: { path: string | null } }[] };
    expect(t.level_crossings[0]).toMatchObject({ protection: "path_gates", street: { path: "foot_cycle" } });
    e.dispose();
  });

  it("gives tracks a vertical profile from the terrain and keeps stations level", async () => {
    const e = await loadRailEngine();
    const net = sample("regional_rail");
    e.build(net, null);
    // Ground rising 3 ‰ to the east (1° of longitude is about 70 km at 50.9° N).
    for (let pass = 0; pass < 3; pass++) {
      for (const [x, y] of e.missingTerrainTiles!())
        e.addTerrainTile!(
          x,
          y,
          e.terrainTilePoints!(x, y).map(([lon]) => 100 + 0.003 * (lon - ORIGIN[0]) * 70_200),
        );
      e.build(net, null);
    }
    expect(e.missingTerrainTiles!()).toEqual([]);
    const v = e.build(net, null);
    for (const st of v.stations) expect(st.height?.rail_m).toBeGreaterThan(90);
    const tv = v.tracks.find((t) => t.elevation)!;
    expect(tv.elevation!.profile.length).toBeGreaterThan(10);
    expect(Math.abs(tv.elevation!.steepest_permille)).toBeLessThanOrEqual(tv.elevation!.max_permille + 0.5);
    expect(v.issues.some((i) => /is level with its rails at/.test(i.text))).toBe(true);
    const topo = e.topology() as { sections: { gradient_permille: unknown[] }[] };
    expect(topo.sections.some((s) => s.gradient_permille.length > 0)).toBe(true);
    e.dispose();
  });

  it("ramps a track between two levels at the gentlest gradient and gives its level profile", async () => {
    const e = await loadRailEngine();
    const net = sample("metro");
    // The example's main track runs from an underground to an elevated station; take its level from
    // the underground end so it ramps straight up from the ends, at the gentlest gradient that fits.
    const main = net.tracks.find((t) => t.id === 3)!;
    const flat = e.build(net, null).tracks.find((t) => t.id === 3)!;
    main.level = "underground";
    const tv = e.build(net, null).tracks.find((t) => t.id === 3)!;
    expect(tv.ramps).toHaveLength(1);
    expect(tv.ramps[0]!.gradient_permille!).toBeLessThan(flat.ramps[0]!.gradient_permille!);
    expect(tv.ramps[0]!.length_m).toBeGreaterThan(flat.ramps[0]!.length_m);
    const prof = tv.level_profile!;
    expect(prof[0]![1]).toBeLessThan(0);
    expect(prof[prof.length - 1]![1]).toBeGreaterThan(0);
    e.dispose();
  });

  it("finds a tram running along a street, keeps it to the street's speed limit and exports it", async () => {
    const e = await loadRailEngine();
    e.addStreetTile(streetTile(50.898, 50.902, { highway: "primary", name: "High Street", lanes: "4" }));
    const net = emptyNetwork("tram", ORIGIN);
    const t = newTrack(
      net,
      { type: "free", x: 0, y: -400 },
      { tracks: 2, level: "street", power: "auto", use: "running" },
    );
    const v = e.build({ ...net, tracks: [{ ...t, end: { type: "free", x: 0, y: 400 } }] }, null);
    expect(v.street_running).toHaveLength(1);
    expect(v.street_running[0]).toMatchObject({
      street: "High Street",
      running: "reserved",
      speed_limit_kmh: 50,
    });
    expect(v.level_crossings).toHaveLength(0);
    expect(v.layers.street_running.features.length).toBe(2);
    const topo = e.topology() as { street_running: { id: string; running: string }[] };
    expect(topo.street_running[0]).toMatchObject({ id: "sr1-100-0", running: "reserved" });
    // Two lanes are too narrow for a tram lane and a road lane each way: the tram runs in traffic.
    e.clearStreets();
    e.addStreetTile(streetTile(50.898, 50.902, { highway: "primary", name: "High Street", lanes: "2" }));
    const m = e.build({ ...net, tracks: [{ ...t, end: { type: "free", x: 0, y: 400 } }] }, null);
    expect(m.street_running[0]!.running).toBe("mixed");
    expect(m.issues.some((i) => i.severity === "warning" && /held up in traffic jams/.test(i.text))).toBe(
      true,
    );
    // Set up in the GIS tab with its own lane, separated: the warning is resolved.
    e.setStreetSetups([{ way: 100, tram: "own_lane", separated: true, bike_lane: true }]);
    const s = e.build({ ...net, tracks: [{ ...t, end: { type: "free", x: 0, y: 400 } }] }, null);
    expect(s.street_running[0]).toMatchObject({
      running: "reserved",
      separated: true,
      source: "setup",
      traffic_delay_share: 0,
    });
    expect(s.issues.some((i) => i.severity === "warning" && /traffic jams|Cyclists/.test(i.text))).toBe(
      false,
    );
    e.dispose();
  });

  it("joins new track to an existing railway, checks the join and exports it", async () => {
    const e = await loadRailEngine();
    expect(e.addRailTile(railTile())).toBe(1);
    const net = emptyNetwork("tram", ORIGIN);
    const t = newTrack(
      net,
      { type: "free", x: -400, y: 0 },
      { tracks: 1, level: "street", power: "auto", use: "running" },
    );
    const doc = { ...net, tracks: [{ ...t, end: { type: "free" as const, x: 0, y: 0 } }] };
    const v = e.build(doc, null);
    expect(v.existing_count).toBe(1);
    expect(v.existing_joins).toHaveLength(1);
    expect(v.existing_joins[0]).toMatchObject({ track: t.id, end: 1, name: "Harbour Tram", continues: true });
    expect(v.issues.some((i) => /Open track end/.test(i.text))).toBe(false);
    expect(v.layers.existing.features.map((f) => f.properties.kind)).toEqual(["tram", "join"]);
    const topo = e.topology() as { existing_joins: { way: number; nodes: string[] }[] };
    expect(topo.existing_joins[0]).toMatchObject({ way: 200 });
    expect(topo.existing_joins[0]!.nodes).toHaveLength(1);
    // A click near the existing line snaps onto it.
    const snap = e.existingSnap([ORIGIN[0] + 0.005, ORIGIN[1] + 0.00002], 10);
    expect(snap).toMatchObject({ way: 200, railway: "tram" });
    expect(snap!.lonlat[1]).toBeCloseTo(ORIGIN[1], 6);
    // Metre gauge cannot take standard gauge trams.
    e.clearRails();
    e.addRailTile(railTile({ gauge: "1000" }));
    const m = e.build(doc, null);
    expect(m.issues.some((i) => i.severity === "error" && /gauge \(1435 mm\) differs/.test(i.text))).toBe(
      true,
    );
    e.dispose();
  });

  it("builds a double slip into a 1:9 diamond and exports its turning routes", async () => {
    const e = await loadRailEngine();
    const net = emptyNetwork("regional_rail", ORIGIN);
    const n = 9;
    const [c, s] = [n / Math.hypot(1, n), 1 / Math.hypot(1, n)];
    const opts = {
      tracks: 1 as const,
      level: "street" as const,
      power: "auto" as const,
      use: "storage" as const,
    };
    const t1 = newTrack(net, { type: "free", x: -300, y: 0 }, opts);
    const n1 = { ...net, tracks: [{ ...t1, end: { type: "free" as const, x: 300, y: 0 } }] };
    const t2 = newTrack(n1, { type: "free", x: -300 * c, y: -300 * s }, opts);
    const doc = {
      ...n1,
      tracks: [...n1.tracks, { ...t2, end: { type: "free" as const, x: 300 * c, y: 300 * s } }],
    };
    const v = e.build(doc, null);
    const x = v.crossings[0]!;
    expect(x.ratio_n).toBeCloseTo(9, 1);
    expect(x.single_tracks).toBe(true);
    expect(v.slip_elements.map((el) => el.element)).toEqual(
      expect.arrayContaining(["single_slip", "double_slip"]),
    );
    const dkw = v.slip_elements.find((el) => el.element === "double_slip")!;
    const w = e.build({ ...doc, slips: [{ crossing: x.id, element: dkw.id }] }, null);
    expect(w.slips[0]).toMatchObject({ kind: "double_slip", routes: 2, ok: true });
    expect(w.layers.tracks.features.filter((f) => f.properties.kind === "slip")).toHaveLength(2);
    const topo = e.topology() as { crossings: { slip: { routes: unknown[] } | null }[] };
    expect(topo.crossings[0]!.slip!.routes).toHaveLength(2);
    e.dispose();
  });

  it("generates signals from the design and keeps the planner's changes on top", async () => {
    const e = await loadRailEngine();
    const doc = e.sample("regional_rail", ORIGIN);
    const v = e.build(doc, null);
    expect(v.signals.length).toBeGreaterThan(5);
    expect(v.signals.every((s) => s.auto)).toBe(true);
    expect(v.signals_edited).toBe(false);
    expect(Math.min(...v.signals.map((s) => s.id))).toBe(nextId(doc));
    expect(v.layers.signals.features.filter((f) => f.properties.kind === "signal")).toHaveLength(
      v.signals.length,
    );
    expect((e.topology() as { signals_generated: boolean }).signals_generated).toBe(true);
    // Deleting a generated signal keeps it out, and says what is then unprotected.
    const first = v.signals.find((s) => s.kind === "main")!;
    expect(kindOf(doc, first.id, v.signals)).toBe("signal");
    const fewer = deleteElement(doc, first.id, () => null, v.signals);
    expect(fewer.signals_removed).toHaveLength(1);
    const v2 = e.build(fewer, null);
    expect(v2.signals).toHaveLength(v.signals.length - 1);
    expect(v2.signals_edited).toBe(true);
    expect(v2.issues.some((i) => /^No (signal in front of|starter signal)/.test(i.text))).toBe(true);
    // Editing a generated signal makes it the planner's, with the same id.
    const named = updateSignal(doc, first.id, (x) => ({ ...x, name: "A1" }), v.signals);
    expect(named.signals).toEqual([expect.objectContaining({ id: first.id, name: "A1" })]);
    const v3 = e.build(named, null);
    expect(v3.signals).toHaveLength(v.signals.length);
    expect(v3.signals.find((s) => s.id === first.id)).toMatchObject({ auto: false, name: "A1" });
    const t = e.topology() as { signals_generated: boolean; signals: { id: string }[] };
    expect(t.signals_generated).toBe(false);
    expect(t.signals.map((s) => s.id)).toContain(`sg${first.id}`);
    expect(resetSignals(named)).not.toHaveProperty("signals");
    // A click beside a track finds where a signal would stand.
    expect(e.signalAnchor(v.signals[0]!.lonlat, 10)).not.toBeNull();
    expect(e.signalAnchor([ORIGIN[0] + 1, ORIGIN[1]], 10)).toBeNull();
    e.dispose();
  });

  it("generates distant and speed signals on lineside lines", async () => {
    const e = await loadRailEngine();
    const v = e.build(e.sample("light_rail", ORIGIN), null);
    const speed = v.signals.filter((s) => s.kind === "speed");
    expect(speed.length).toBeGreaterThan(0);
    expect(speed.every((s) => (s.speed_kmh ?? 0) > 0)).toBe(true);
    expect(v.signals.some((s) => s.kind === "speed_warning")).toBe(true);
    const t = e.topology() as { signals: { kind: string; speed_kmh: number | null }[] };
    expect(t.signals.filter((s) => s.kind === "speed").every((s) => s.speed_kmh !== null)).toBe(true);
    const c = e.build(e.sample("commuter_rail", ORIGIN), null);
    expect(c.signals.some((s) => s.kind === "distant")).toBe(true);
    e.dispose();
  });

  it("reports a curve tighter than the minimum radius", async () => {
    const e = await loadRailEngine();
    const doc: Network = {
      ...emptyNetwork("metro", ORIGIN),
      tracks: [
        {
          ...newTrack(
            emptyNetwork("metro", ORIGIN),
            { type: "free", x: 0, y: 0 },
            {
              tracks: 1,
              level: "street",
              power: "auto",
              use: "running",
            },
          ),
          points: [{ x: 60, y: 0 }],
          end: { type: "free", x: 60, y: 60 },
        },
      ],
    };
    const v = e.build(doc, null);
    expect(v.issues.some((i) => i.severity === "error" && /below the 100 m minimum/.test(i.text))).toBe(true);
    e.dispose();
  });

  it("finds the track under a point and maps it to local metres", async () => {
    const e = await loadRailEngine();
    const doc = e.sample("metro", ORIGIN);
    const v = e.build(doc, null);
    const mid = v.tracks.find((t) => t.id === 3)!.centre;
    const at = mid[Math.floor(mid.length / 2)]!;
    const hit = e.nearestTrack(at, 5);
    expect(hit?.track).toBe(3);
    expect(hit!.distance).toBeLessThan(0.5);
    // The straight stretch around a point on a straight (B051), none on a curve.
    if (hit!.straight) {
      const [from, to] = hit!.straight_m!;
      expect(from).toBeLessThanOrEqual(hit!.s);
      expect(to).toBeGreaterThanOrEqual(hit!.s);
    } else expect(hit!.straight_m).toBeNull();
    const [x, y] = e.toLocal(ORIGIN, [ORIGIN[0] + 0.001, ORIGIN[1]]);
    expect(x).toBeCloseTo(70.4, 0);
    expect(Math.abs(y)).toBeLessThan(0.01);
    e.dispose();
  });
});

/** A map with only what the editor touches. */
function fakeMap(center: { lng: number; lat: number } = { lng: ORIGIN[0], lat: ORIGIN[1] }) {
  // One entry per event that calls every listener, so tests can fire an event the way the map does.
  const handlers = new Map<string, (ev: unknown) => void>();
  const listeners = new Map<string, ((ev: unknown) => void)[]>();
  const refresh = (t: string) => {
    const fs = listeners.get(t) ?? [];
    if (fs.length === 0) handlers.delete(t);
    else handlers.set(t, (ev) => fs.forEach((f) => f(ev)));
  };
  const canvas = { style: {} as CSSStyleDeclaration };
  const map = {
    on: (t: string, f: (ev: unknown) => void) => {
      listeners.set(t, [...(listeners.get(t) ?? []), f]);
      refresh(t);
    },
    off: (t: string, f?: (ev: unknown) => void) => {
      listeners.set(t, f ? (listeners.get(t) ?? []).filter((g) => g !== f) : []);
      refresh(t);
    },
    getZoom: () => 16,
    getBearing: () => 0,
    getCenter: () => center,
    getBounds: () => ({
      getWest: () => ORIGIN[0] - 0.01,
      getEast: () => ORIGIN[0] + 0.01,
      getSouth: () => ORIGIN[1] - 0.01,
      getNorth: () => ORIGIN[1] + 0.01,
    }),
    getSource: () => undefined,
    getLayer: () => undefined,
    setPaintProperty: () => {},
    queryRenderedFeatures: () => [],
    getCanvas: () => canvas,
    isMoving: () => false,
    doubleClickZoom: { disable: vi.fn(), enable: vi.fn() },
    dragPan: { disable: vi.fn(), enable: vi.fn() },
    boxZoom: { disable: vi.fn(), enable: vi.fn() },
    fitBounds: vi.fn(),
    easeTo: vi.fn(),
    // About a pixel a metre around the origin.
    project: ([lng, lat]: [number, number]) => ({
      x: (lng - ORIGIN[0]) * 70_000,
      y: -(lat - ORIGIN[1]) * 111_000,
    }),
  };
  return { map: map as unknown as MapLibreMap, handlers, center };
}

describe("Railway editor", () => {
  /** Open the editor, on the engine's sample drawing of `mode` when one is given. */
  async function opened({
    mode,
    fetchTile = () => Promise.reject(new Error("offline")),
    fetchRails = () => Promise.reject(new Error("offline")),
    existingRailways = false,
    onPublish,
    onDocChange,
  }: {
    onDocChange?: (doc: Network) => void;
    mode?: RailMode;
    fetchTile?: (x: number, y: number) => Promise<string>;
    fetchRails?: (x: number, y: number) => Promise<string>;
    existingRailways?: boolean;
    onPublish?: (tt: unknown) => void;
  } = {}) {
    let engine: RailEngine | null = null;
    const { map, handlers } = fakeMap();
    render(
      withConsole(
        <RailwayEditor
          map={map}
          fetchTile={fetchTile}
          fetchRails={fetchRails}
          existingRailways={existingRailways}
          initial={mode ? sample(mode) : null}
          onPublish={onPublish}
          onDocChange={onDocChange}
          loadEngine={async () => (engine = await loadRailEngine())}
        />,
      ),
    );
    await waitFor(() => expect(engine).not.toBeNull());
    if (mode) await screen.findByText(/0 errors/);
    // The tool opens with Select and move; an empty drawing starts with a station.
    else fireEvent.click(await screen.findByRole("button", { name: /^Station/ }));
    return { map, handlers, engine: () => engine! };
  }

  it("sends its hint and the engine starting to the message console instead of over the map", async () => {
    let engine: RailEngine | null = null;
    const { map } = fakeMap();
    render(
      <MessageConsoleProvider on kinds={undefined} agents={false}>
        <RailwayEditor
          map={map}
          fetchTile={() => Promise.reject(new Error("offline"))}
          fetchRails={() => Promise.reject(new Error("offline"))}
          loadEngine={async () => (engine = await loadRailEngine())}
        />
        <MessageConsole />
      </MessageConsoleProvider>,
    );
    await waitFor(() => expect(engine).not.toBeNull());
    const log = screen.getByRole("log");
    await waitFor(() => expect(within(log).getByText("Starting engine…")).toBeTruthy());
    // The tool opens with Select and move in hand.
    const hint =
      "Click a station, track, switch or signal to edit it. Drag stations and track points; drag a switch or signal along its track.";
    expect(within(log).getByText(hint)).toBeTruthy();
    // Nothing floats over the map.
    expect(screen.queryByRole("note")).toBeNull();
    expect(screen.getAllByText(hint)).toHaveLength(1);
  });

  it("sends the network check's findings to the message console", async () => {
    let engine: RailEngine | null = null;
    const { map } = fakeMap();
    const [doc] = addLine(sample("metro"), 120);
    render(
      <MessageConsoleProvider on kinds={undefined} agents={false}>
        <RailwayEditor
          map={map}
          fetchTile={() => Promise.reject(new Error("offline"))}
          fetchRails={() => Promise.reject(new Error("offline"))}
          initial={doc}
          loadEngine={async () => (engine = await loadRailEngine())}
        />
        <MessageConsole />
      </MessageConsoleProvider>,
    );
    await waitFor(() => expect(engine).not.toBeNull());
    fireEvent.click(screen.getByRole("button", { name: /Select and move/ }));
    fireEvent.click(await screen.findByRole("button", { name: "Check network" }));
    const log = screen.getByRole("log");
    // The summary is a console line too, instead of a note in the panel.
    await waitFor(() => expect(log.textContent).toMatch(/see Checks \(\d+\)/), { timeout: 10_000 });
    expect(screen.queryByTestId("network-check")).toBeNull();
    const found = /see Checks \((\d+)\)/.exec(log.textContent ?? "");
    // Each finding goes to the console with what it is about.
    // The check finds something on the metro sample's line.
    expect(found).not.toBeNull();
    const lines = within(log).queryAllByText(/^(Line operation|Capacity) · /);
    expect(lines).toHaveLength(Number(found![1]));
  });

  it("starts a new drawing in the first rail mode the project plans to use", async () => {
    const { map } = fakeMap();
    render(
      <PlannedModesProvider value={["bus", "tram"]}>
        <RailwayEditor
          map={map}
          fetchTile={() => Promise.reject(new Error("offline"))}
          loadEngine={loadRailEngine}
        />
      </PlannedModesProvider>,
    );
    const mode = (await screen.findByLabelText("New-track mode")) as HTMLSelectElement;
    expect(mode.value).toBe("tram");
  });

  it("keeps the mode chosen for new stations and tracks when undo brings an earlier drawing back", async () => {
    const { map, handlers } = fakeMap();
    const onDocChange = vi.fn();
    const editor = (generation: number, initial: Network | null) => (
      <PlannedModesProvider value={["tram", "regional_rail"]}>
        <RailwayEditor
          key={generation}
          optsKey="test.mode-kept"
          map={map}
          fetchTile={() => Promise.reject(new Error("offline"))}
          loadEngine={loadRailEngine}
          initial={initial}
          onDocChange={onDocChange}
        />
      </PlannedModesProvider>
    );
    const mode = async () => (await screen.findByLabelText("New-track mode")) as HTMLSelectElement;
    const { rerender } = render(editor(1, null));
    fireEvent.click(await screen.findByRole("button", { name: /^Station/ }));
    expect((await mode()).value).toBe("tram");
    fireEvent.change(await mode(), { target: { value: "regional_rail" } });
    await waitFor(async () => expect((await mode()).value).toBe("regional_rail"));
    // Undo back to the empty drawing: the choice stays.
    rerender(editor(2, null));
    await waitFor(async () => expect((await mode()).value).toBe("regional_rail"));
    // Undo back to a drawing saved as a tram network: the next station is still a regional one, and giving the
    // drawing the choice again is not a change of its own.
    const tram = sample("tram");
    const n = tram.stations.length;
    onDocChange.mockClear();
    rerender(editor(3, tram));
    await waitFor(async () => expect((await mode()).value).toBe("regional_rail"));
    for (const [d] of onDocChange.mock.calls) expect((d as Network).mode).toBe("tram");
    act(() =>
      handlers.get("click")!({ lngLat: { lng: ORIGIN[0], lat: ORIGIN[1] + 0.02 }, point: { x: 0, y: 900 } }),
    );
    await waitFor(() => expect((onDocChange.mock.lastCall![0] as Network).stations).toHaveLength(n + 1));
    const saved = onDocChange.mock.lastCall![0] as Network;
    expect(saved.mode).toBe("regional_rail");
    expect(saved.stations[0]!.mode).toBe("tram");
    expect(saved.stations[n]!.mode ?? saved.mode).toBe("regional_rail");
  });

  it("offers new tracks electrified like the track drawn last when nothing is remembered", async () => {
    const { map } = fakeMap();
    const drawn = sample("tram");
    const initial = { ...drawn, tracks: drawn.tracks.map((t) => ({ ...t, power: "none" as const })) };
    render(
      <RailwayEditor
        map={map}
        fetchTile={() => Promise.reject(new Error("offline"))}
        loadEngine={loadRailEngine}
        initial={initial}
      />,
    );
    await screen.findByText(/\d+ errors?/);
    // A drawing with stations opens with Select in hand (B075): its track list has "Track …" buttons too.
    fireEvent.click(screen.getByRole("button", { name: "Track" }));
    const power = (await screen.findByLabelText("Electrification")) as HTMLSelectElement;
    expect(power.value).toBe("none");
  });

  it("starts an empty drawing in the plan's rail mode when the plan changed after it was made", async () => {
    const { map } = fakeMap();
    const editor = (planned: string[]) => (
      <PlannedModesProvider value={planned}>
        <RailwayEditor
          map={map}
          fetchTile={() => Promise.reject(new Error("offline"))}
          loadEngine={loadRailEngine}
        />
      </PlannedModesProvider>
    );
    const { rerender } = render(editor(["bus", "tram"]));
    const mode = (await screen.findByLabelText("New-track mode")) as HTMLSelectElement;
    expect(mode.value).toBe("tram");
    rerender(editor(["regional_rail"]));
    await waitFor(() => expect(mode.value).toBe("regional_rail"));
  });

  it("says in the console when the railway reaches outside the project area, with the way to the area", async () => {
    const { map } = fakeMap();
    const initial = sample("tram");
    const [lon, lat] = initial.origin;
    const box = (d: number): [number, number][] => [
      [lon - d, lat - d],
      [lon + d, lat - d],
      [lon + d, lat + d],
      [lon - d, lat + d],
      [lon - d, lat - d],
    ];
    const onOpenArea = vi.fn();
    const props = {
      map,
      fetchTile: () => Promise.reject(new Error("offline")),
      loadEngine: loadRailEngine,
      initial,
      onOpenArea,
    };
    // An area of about a metre round the origin: the sample's tracks leave it.
    const { rerender } = render(withConsole(<RailwayEditor {...props} area={[{ ring: box(0.00001) }]} />));
    expect(await screen.findByText(/The railway reaches outside the project area/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Project area" }));
    expect(onOpenArea).toHaveBeenCalled();
    // A degree each way holds it all: the line stays as history, without its button.
    rerender(withConsole(<RailwayEditor {...props} area={[{ ring: box(1) }]} />));
    await waitFor(() => expect(screen.queryByRole("button", { name: "Project area" })).toBeNull());
    // Out again: the notice is back, with its button.
    rerender(withConsole(<RailwayEditor {...props} area={[{ ring: box(0.00001) }]} />));
    expect(await screen.findByRole("button", { name: "Project area" })).toBeTruthy();
  });

  it("checks the drawing against the project's design rules for its mode", async () => {
    const { map } = fakeMap();
    const props = {
      map,
      fetchTile: () => Promise.reject(new Error("offline")),
      loadEngine: loadRailEngine,
      initial: sample("tram"),
    };
    const { rerender } = render(<RailwayEditor {...props} />);
    await screen.findByText(/0 errors/);
    // A tram minimum radius far above the example's curves: they become errors. A metro value changes nothing.
    rerender(<RailwayEditor {...props} designValues={{ "metro.min_radius_m": 5000 }} />);
    await act(async () => {
      await new Promise((r) => setTimeout(r, 50));
    });
    expect(screen.getByText(/0 errors/)).toBeTruthy();
    rerender(<RailwayEditor {...props} designValues={{ "tram.min_radius_m": 5000 }} />);
    await waitFor(() => expect(screen.queryByText(/\b0 errors/)).toBeNull());
    expect(screen.getByText(/[1-9]\d* errors?/)).toBeTruthy();
    // Back to the library's values.
    rerender(<RailwayEditor {...props} designValues={{}} />);
    await screen.findByText(/0 errors/);
  });

  it("opens the drawing saved with the project and reports each change for saving", async () => {
    const [saved] = addStation(lineAcross("tram"), [0, 0], {
      level: "street",
      sides: 2,
      islands: 0,
      platformLength: 40,
      name: "Old Town",
    });
    const onDocChange = vi.fn();
    const { map } = fakeMap();
    render(
      <RailwayEditor
        map={map}
        fetchTile={() => Promise.reject(new Error("offline"))}
        loadEngine={loadRailEngine}
        initial={saved}
        onDocChange={onDocChange}
      />,
    );
    await waitFor(() => expect(map.fitBounds).toHaveBeenCalledTimes(1));
    expect(screen.getAllByText(/Old Town/).length).toBeGreaterThan(0);
    expect(onDocChange).toHaveBeenLastCalledWith(saved);
    // There is no Clear: one click of it emptied a national railway, which saved itself (Syria, 16 Dec 2026).
    expect(screen.queryByRole("button", { name: "Clear" })).toBeNull();
    fireEvent.click(await screen.findByRole("button", { name: /^Station/ }));
    fireEvent.change(await screen.findByLabelText("New-track mode"), { target: { value: "metro" } });
    await waitFor(() =>
      expect(onDocChange).toHaveBeenLastCalledWith(expect.objectContaining({ mode: "metro" })),
    );
    const sent = onDocChange.mock.lastCall![0] as Network;
    expect(sent.stations.map((s) => s.name)).toEqual(saved.stations.map((s) => s.name));
    expect(sent.tracks).toHaveLength(saved.tracks.length);
  });

  it("downloads the tracks as LandXML and IFC for civil and BIM tools from Project preferences (#291)", async () => {
    const [saved] = addStation(lineAcross("tram"), [0, 0], {
      level: "street",
      sides: 2,
      islands: 0,
      platformLength: 40,
      name: "Old Town",
    });
    const save = vi.fn();
    render(
      <AlignmentExports
        railway={saved}
        projectName="Tram plan"
        loadRail={loadRailEngine}
        fetchHeights={(pts) => Promise.resolve(pts.map(() => 50))}
        save={save}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Export LandXML" }));
    await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
    const [blob, name] = save.mock.calls[0]! as [Blob, string];
    expect(name).toBe("tram-plan-alignments.xml");
    const xml = await blob.text();
    expect(xml).toContain("<Alignment ");
    // The ground heights loaded, so the tracks have their vertical profiles.
    expect(xml).toContain("<ProfAlign");
    await waitFor(() =>
      expect((screen.getByRole("button", { name: "Export IFC 4.3" }) as HTMLButtonElement).disabled).toBe(
        false,
      ),
    );
    fireEvent.click(screen.getByRole("button", { name: "Export IFC 4.3" }));
    await waitFor(() => expect(save).toHaveBeenCalledTimes(2));
    expect(save.mock.calls[1]![1]).toBe("tram-plan-alignments.ifc");
    expect(await (save.mock.calls[1]![0] as Blob).text()).toContain("IFCALIGNMENT(");
  });

  it("offers no alignment export without tracks or stations", () => {
    const { container } = render(<AlignmentExports railway={emptyNetwork("tram", ORIGIN)} projectName="" />);
    expect(container.textContent).toBe("");
  });

  it("does not save a drawing repaired as it opens until the next change (B102)", async () => {
    const [sound] = addStation(lineAcross("tram"), [0, 0], {
      level: "street",
      sides: 2,
      islands: 0,
      platformLength: 40,
      name: "Old Town",
    });
    // A stabling yard that lists a deleted track: repaired as the drawing opens.
    const saved: Network = {
      ...sound,
      yards: [{ id: 90, name: "Yard", tracks: [114], charging: false, cleaning: false }],
    };
    const onDocChange = vi.fn();
    const { map } = fakeMap();
    render(
      <RailwayEditor
        map={map}
        fetchTile={() => Promise.reject(new Error("offline"))}
        loadEngine={loadRailEngine}
        initial={saved}
        onDocChange={onDocChange}
      />,
    );
    await waitFor(() => expect(map.fitBounds).toHaveBeenCalledTimes(1));
    expect(screen.getAllByText(/Old Town/).length).toBeGreaterThan(0);
    expect(onDocChange).not.toHaveBeenCalled();
    // The next change is saved with the repair.
    fireEvent.click(await screen.findByRole("button", { name: /^Station/ }));
    fireEvent.change(await screen.findByLabelText("New-track mode"), { target: { value: "metro" } });
    await waitFor(() => expect(onDocChange).toHaveBeenCalled());
    const sent = onDocChange.mock.lastCall![0] as Network;
    expect(sent.mode).toBe("metro");
    // The yard that listed only the deleted track went with the repair.
    expect(sent.yards ?? []).toEqual([]);
  });

  it("sends a dragged station once, when the drag ends, so the drag is one change to undo", async () => {
    const [saved] = addStation(lineAcross("tram"), [0, 0], {
      level: "street",
      sides: 2,
      islands: 0,
      platformLength: 40,
      name: "Old Town",
    });
    const id = saved.stations[0]!.id;
    const onDocChange = vi.fn();
    const { map, handlers } = fakeMap();
    // The station is under the pointer wherever it is.
    (map as unknown as { queryRenderedFeatures: () => unknown[] }).queryRenderedFeatures = () => [
      { properties: { ref: id } },
    ];
    render(
      <RailwayEditor
        map={map}
        fetchTile={() => Promise.reject(new Error("offline"))}
        loadEngine={loadRailEngine}
        initial={saved}
        onDocChange={onDocChange}
      />,
    );
    await waitFor(() => expect(onDocChange).toHaveBeenLastCalledWith(saved));
    fireEvent.click(screen.getByRole("button", { name: /Select and move/ }));
    const at = (dx: number) => ({ lngLat: { lng: ORIGIN[0] + dx, lat: ORIGIN[1] }, point: { x: 0, y: 0 } });
    act(() => handlers.get("click")!(at(0)));
    const frame = () => act(async () => await new Promise((r) => requestAnimationFrame(() => r())));
    const x = () => {
      const d = onDocChange.mock.lastCall![0] as Network;
      return d.stations.find((s) => s.id === id)!.x;
    };
    const calls = onDocChange.mock.calls.length;
    act(() => handlers.get("mousedown")!({ ...at(0), preventDefault: () => undefined }));
    for (const dx of [0.0001, 0.0002, 0.0003]) {
      act(() => handlers.get("mousemove")!(at(dx)));
      await frame();
    }
    // Nothing is sent while the station is moving.
    expect(onDocChange.mock.calls.length).toBe(calls);
    act(() => handlers.get("mouseup")!({}));
    await waitFor(() => expect(onDocChange.mock.calls.length).toBe(calls + 1));
    expect(x()).toBeGreaterThan(15);
  });

  it("says what a clicked error or warning marker is about, closes on a click elsewhere, and points at what a click picks", async () => {
    const [saved] = addStation(lineAcross("tram"), [0, 0], {
      level: "street",
      sides: 2,
      islands: 0,
      platformLength: 40,
      name: "Old Town",
    });
    const { map, handlers } = fakeMap();
    const m = map as unknown as {
      getLayer: () => unknown;
      queryRenderedFeatures: (b: unknown, o: { layers: string[] }) => unknown[];
    };
    let under: "marker" | "nothing" = "marker";
    m.getLayer = () => ({});
    m.queryRenderedFeatures = (_b, o) =>
      under === "marker" && o.layers.includes("rd-issues-error") ? [{ properties: { n: 0, ref: null } }] : [];
    render(
      <RailwayEditor
        map={map}
        fetchTile={() => Promise.reject(new Error("offline"))}
        loadEngine={loadRailEngine}
        initial={saved}
      />,
    );
    await screen.findByText(/\d+ errors?/);
    fireEvent.click(screen.getByRole("button", { name: /Select and move/ }));
    const at = { lngLat: { lng: ORIGIN[0], lat: ORIGIN[1] }, point: { x: 50, y: 50 } };
    const frame = () => act(async () => await new Promise((r) => requestAnimationFrame(() => r())));

    // The hand points over a marker (or a track, station, switch or signal), and is the map's own elsewhere.
    act(() => handlers.get("mousemove")!(at));
    await frame();
    expect(map.getCanvas().style.cursor).toBe("pointer");
    under = "nothing";
    act(() => handlers.get("mousemove")!({ ...at, point: { x: 60, y: 60 } }));
    await frame();
    expect(map.getCanvas().style.cursor).toBe("");

    under = "marker";
    act(() => handlers.get("click")!(at));
    const pop = await screen.findByRole("dialog", { name: "Checks" });
    // The same text as the first finding in the Checks list.
    expect(pop.textContent!.length).toBeGreaterThan(5);
    // Clicks inside keep it; a click anywhere else dismisses it.
    fireEvent.pointerDown(pop);
    expect(screen.getByRole("dialog", { name: "Checks" })).toBe(pop);
    fireEvent.pointerDown(document.body);
    expect(screen.queryByRole("dialog", { name: "Checks" })).toBeNull();
    // Escape and × close it too.
    act(() => handlers.get("click")!(at));
    await screen.findByRole("dialog", { name: "Checks" });
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("dialog", { name: "Checks" })).toBeNull();
    act(() => handlers.get("click")!(at));
    fireEvent.click(await screen.findByRole("button", { name: "Close" }));
    expect(screen.queryByRole("dialog", { name: "Checks" })).toBeNull();
  });

  it("changes the station tracks a track end joins in the track panel, without drawing it again (Hama)", async () => {
    let d = emptyNetwork("regional_rail", ORIGIN);
    [d] = addStation(d, [0, 0], { level: "street", sides: 0, islands: 2, platformLength: 120, name: "Hama" });
    const t = newTrack(
      d,
      { type: "station", station: 1, end: 1, tracks: [0, 1] },
      { tracks: 2, level: "street", power: "auto", use: "running" },
    );
    const saved: Network = { ...d, tracks: [{ ...t, end: { type: "free", x: 2000, y: 0 } }] };
    const onDocChange = vi.fn();
    const { map, handlers } = fakeMap();
    (map as unknown as { queryRenderedFeatures: () => unknown[] }).queryRenderedFeatures = () => [
      { properties: { ref: t.id } },
    ];
    render(
      <RailwayEditor
        map={map}
        fetchTile={() => Promise.reject(new Error("offline"))}
        loadEngine={loadRailEngine}
        initial={saved}
        onDocChange={onDocChange}
      />,
    );
    await waitFor(() => expect(onDocChange).toHaveBeenLastCalledWith(saved));
    fireEvent.click(screen.getByRole("button", { name: /Select and move/ }));
    act(() => handlers.get("click")!({ lngLat: { lng: ORIGIN[0], lat: ORIGIN[1] }, point: { x: 0, y: 0 } }));
    const joins = (await screen.findByLabelText("Start joins")) as HTMLSelectElement;
    const options = [...joins.options].map((o) => o.textContent);
    expect(options).toContain("Hama · tracks 1–2");
    expect(options).toContain("Hama · tracks 2–3");
    expect(joins.value).toBe("0,1");
    fireEvent.change(joins, { target: { value: "1,2" } });
    await waitFor(() =>
      expect((onDocChange.mock.lastCall![0] as Network).tracks[0]!.start).toMatchObject({
        type: "station",
        station: 1,
        end: 1,
        tracks: [1, 2],
      }),
    );
    // A free end has no such choice.
    expect(screen.queryByLabelText("End joins")).toBeNull();
  });

  it("adds a corner point where a selected track's line is dragged, and a click alone adds none (B071)", async () => {
    const base = lineAcross("tram");
    const saved: Network = { ...base, tracks: [{ ...base.tracks[0]!, points: [{ x: 0, y: 100 }] }] };
    const id = saved.tracks[0]!.id;
    const onDocChange = vi.fn();
    const { map, handlers } = fakeMap();
    (map as unknown as { queryRenderedFeatures: () => unknown[] }).queryRenderedFeatures = () => [
      { properties: { ref: id } },
    ];
    render(
      <RailwayEditor
        map={map}
        fetchTile={() => Promise.reject(new Error("offline"))}
        loadEngine={loadRailEngine}
        initial={saved}
        onDocChange={onDocChange}
      />,
    );
    await waitFor(() => expect(onDocChange).toHaveBeenLastCalledWith(saved));
    fireEvent.click(screen.getByRole("button", { name: /Select and move/ }));
    // About a metre a pixel; local (x, y) is (lng offset * 70 000, lat offset * 111 000).
    const at = (x: number, y: number, px: number) => ({
      lngLat: { lng: ORIGIN[0] + x / 70_000, lat: ORIGIN[1] + y / 111_000 },
      point: { x: px, y: 0 },
      preventDefault: () => undefined,
    });
    act(() => handlers.get("click")!(at(200, 50, 0)));
    const frame = () => act(async () => await new Promise((r) => requestAnimationFrame(() => r())));
    const points = () => (onDocChange.mock.lastCall![0] as Network).tracks[0]!.points;

    // A press and release on the line without moving changes nothing.
    act(() => handlers.get("mousedown")!(at(200, 50, 0)));
    act(() => handlers.get("mouseup")!({}));
    await frame();
    expect(points()).toHaveLength(1);

    // On the leg from the corner point to the end, dragged to (200, 150): a new point after the first.
    act(() => handlers.get("mousedown")!(at(200, 50, 0)));
    act(() => handlers.get("mousemove")!(at(200, 100, 10)));
    await frame();
    act(() => handlers.get("mousemove")!(at(200, 150, 20)));
    await frame();
    act(() => handlers.get("mouseup")!({}));
    await waitFor(() => expect(points()).toHaveLength(2));
    expect(points()[0]).toMatchObject({ x: 0, y: 100 });
    expect(Math.abs(points()[1]!.x - 200)).toBeLessThan(3);
    expect(Math.abs(points()[1]!.y - 150)).toBeLessThan(3);
    // The map does not pan while the point moves.
    expect(map.dragPan.disable).toHaveBeenCalled();

    // A press on a handle drags the handle only: no point is added under it (B089, B090).
    const handle = document.createElement("div");
    handle.className = "maplibregl-marker";
    const knob = document.createElement("span");
    handle.appendChild(knob);
    act(() => handlers.get("mousedown")!({ ...at(100, 25, 0), originalEvent: { target: knob } }));
    act(() => handlers.get("mousemove")!(at(100, 80, 20)));
    await frame();
    act(() => handlers.get("mouseup")!({}));
    await frame();
    expect(points()).toHaveLength(2);
  });

  it("names the station tracks the next click joins where connection points overlap, unless switched off", async () => {
    const [saved] = addStation(lineAcross("tram"), [0, 0], {
      level: "street",
      sides: 2,
      islands: 0,
      platformLength: 40,
      name: "Damir",
    });
    const hints = () =>
      markers
        .filter((m) => !m.removed && m.el?.dataset.trackHint !== undefined)
        .map((m) => m.el!.textContent);
    const open = (trackHint?: boolean) => {
      const { map, handlers } = fakeMap();
      // Zoomed out so far that every connection point of the station is one target on screen.
      (map as unknown as { project: () => { x: number; y: number } }).project = () => ({ x: 100, y: 100 });
      const view = render(
        <RailwayEditor
          map={map}
          fetchTile={() => Promise.reject(new Error("offline"))}
          loadEngine={loadRailEngine}
          initial={saved}
          {...(trackHint === undefined ? {} : { trackHint })}
        />,
      );
      return { handlers, view };
    };
    const over = { lngLat: { lng: ORIGIN[0], lat: ORIGIN[1] }, point: { x: 100, y: 100 } };
    const away = { lngLat: { lng: ORIGIN[0], lat: ORIGIN[1] }, point: { x: 900, y: 900 } };

    const { handlers, view } = open();
    await screen.findByText(/\d+ errors?/);
    fireEvent.click(screen.getByRole("button", { name: /^Track/ }));
    expect(hints()).toEqual([]);
    act(() => handlers.get("mousemove")!(over));
    await waitFor(() => expect(hints()).toHaveLength(1));
    expect(hints()[0]).toMatch(/^Damir · tracks? \d/);
    // Away from the station, and with another tool, nothing is named.
    act(() => handlers.get("mousemove")!(away));
    await waitFor(() => expect(hints()).toEqual([]));
    act(() => handlers.get("mousemove")!(over));
    await waitFor(() => expect(hints()).toHaveLength(1));
    fireEvent.click(screen.getByRole("button", { name: /Select and move/ }));
    await waitFor(() => expect(hints()).toEqual([]));
    view.unmount();

    const off = open(false);
    await screen.findByText(/\d+ errors?/);
    fireEvent.click(screen.getByRole("button", { name: /^Track/ }));
    act(() => off.handlers.get("mousemove")!(over));
    await new Promise((r) => setTimeout(r, 30));
    expect(hints()).toEqual([]);
  });

  it("starts a track at a station's end from a click the map has not drawn a point for", async () => {
    const [saved] = addStation(lineAcross("tram"), [0, 0], {
      level: "street",
      sides: 2,
      islands: 0,
      platformLength: 40,
      name: "Old Town",
    });
    const id = saved.stations[0]!.id;
    const e = await loadRailEngine();
    const end = e
      .build(saved, null)
      .connections.find((c) => c.anchor.type === "station" && c.anchor.station === id && c.tracks === 1)!;
    e.dispose();
    const onDocChange = vi.fn();
    // The map reports no drawn feature anywhere, as right after the tool was chosen.
    const { map, handlers } = fakeMap();
    render(
      <RailwayEditor
        map={map}
        fetchTile={() => Promise.reject(new Error("offline"))}
        loadEngine={loadRailEngine}
        initial={saved}
        onDocChange={onDocChange}
      />,
    );
    await screen.findByText(/\d+ errors?/);
    fireEvent.click(screen.getByRole("button", { name: /^Track/ }));
    const px = (map as unknown as { project: (ll: [number, number]) => { x: number; y: number } }).project(
      end.lonlat,
    );
    const before = saved.tracks.length;
    act(() => handlers.get("click")!({ lngLat: { lng: end.lonlat[0], lat: end.lonlat[1] }, point: px }));
    act(() =>
      handlers.get("click")!({
        lngLat: { lng: ORIGIN[0] + 0.01, lat: ORIGIN[1] + 0.004 },
        point: { x: 5000, y: 5000 },
      }),
    );
    fireEvent.keyDown(window, { key: "Enter" });
    await waitFor(() => expect((onDocChange.mock.lastCall![0] as Network).tracks.length).toBe(before + 1));
    const track = (onDocChange.mock.lastCall![0] as Network).tracks.at(-1)!;
    expect(track.start).toMatchObject({ type: "station", station: id });
  });

  it("saves a new drawing only once something is drawn", async () => {
    const onDocChange = vi.fn();
    const { map, handlers } = fakeMap();
    render(
      <RailwayEditor
        map={map}
        fetchTile={() => Promise.reject(new Error("offline"))}
        loadEngine={loadRailEngine}
        onDocChange={onDocChange}
      />,
    );
    await waitFor(() => expect(screen.getByRole("button", { name: /Station/ })).toBeTruthy());
    await act(async () => {
      await new Promise((r) => setTimeout(r, 50));
    });
    expect(onDocChange).not.toHaveBeenCalled();
    expect(map.fitBounds).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: /^Station/ }));
    act(() => handlers.get("click")!({ lngLat: { lng: ORIGIN[0], lat: ORIGIN[1] }, point: { x: 0, y: 0 } }));
    await waitFor(() =>
      expect(onDocChange).toHaveBeenLastCalledWith(
        expect.objectContaining({ stations: [expect.anything()] }),
      ),
    );
  });

  it("moves an empty drawing's origin with the map, so a station far from where the map opened is not distorted", async () => {
    const onDocChange = vi.fn();
    const { map, handlers, center } = fakeMap({ lng: 10, lat: 50 });
    render(
      <RailwayEditor
        map={map}
        fetchTile={() => Promise.reject(new Error("offline"))}
        loadEngine={loadRailEngine}
        onDocChange={onDocChange}
      />,
    );
    await waitFor(() => expect(screen.getByRole("button", { name: /Station/ })).toBeTruthy());
    // The planner pans to the project's city, then places a station there.
    fireEvent.click(screen.getByRole("button", { name: /^Station/ }));
    center.lng = ORIGIN[0];
    center.lat = ORIGIN[1];
    act(() => handlers.get("moveend")!({}));
    act(() => handlers.get("click")!({ lngLat: { lng: ORIGIN[0], lat: ORIGIN[1] }, point: { x: 0, y: 0 } }));
    await waitFor(() =>
      expect(onDocChange).toHaveBeenLastCalledWith(
        expect.objectContaining({ origin: ORIGIN, stations: [expect.anything()] }),
      ),
    );
    // Once something is drawn, the origin stays put.
    center.lng = 10;
    act(() => handlers.get("moveend")!({}));
    await act(async () => {
      await new Promise((r) => setTimeout(r, 20));
    });
    expect(onDocChange).toHaveBeenLastCalledWith(expect.objectContaining({ origin: ORIGIN }));
  });

  it("shows a station's direction as a compass bearing and wraps a negative one instead of setting it to 0°", async () => {
    const onDocChange = vi.fn();
    const { handlers } = await opened({ onDocChange });
    act(() => handlers.get("click")!({ lngLat: { lng: ORIGIN[0], lat: ORIGIN[1] }, point: { x: 0, y: 0 } }));
    const field = (await screen.findByRole("spinbutton", { name: "Bearing" })) as HTMLInputElement;
    fireEvent.change(field, { target: { value: "-131" } });
    // A number that needs wrapping is taken when the field is left, not under the cursor.
    fireEvent.blur(field);
    await waitFor(() => expect(field.value).toBe("229"));
    // A bearing of 229° (clockwise from north) is stored as 221° counter-clockwise from east.
    await waitFor(() =>
      expect(onDocChange).toHaveBeenLastCalledWith(
        expect.objectContaining({
          stations: expect.arrayContaining([expect.objectContaining({ rotation_deg: 221 })]),
        }),
      ),
    );
    expect(screen.getByText(/clockwise from north/)).toBeTruthy();
  });

  it("changes the level of the next points with + and − after the first point too", async () => {
    const onDocChange = vi.fn();
    const { map, handlers } = fakeMap();
    render(
      <RailwayEditor
        map={map}
        fetchTile={() => Promise.reject(new Error("offline"))}
        loadEngine={loadRailEngine}
        onDocChange={onDocChange}
      />,
    );
    await waitFor(() => expect(screen.getByRole("button", { name: /^Track/ })).toBeTruthy());
    fireEvent.click(screen.getByRole("button", { name: /^Track/ }));
    const at = (dx: number) => ({
      lngLat: { lng: ORIGIN[0] + dx, lat: ORIGIN[1] },
      point: { x: dx * 1e5, y: 0 },
    });
    act(() => handlers.get("click")!(at(0)));
    act(() => handlers.get("click")!(at(0.003)));
    fireEvent.keyDown(window, { key: "+" });
    act(() => handlers.get("click")!(at(0.006)));
    act(() => handlers.get("click")!(at(0.009)));
    fireEvent.keyDown(window, { key: "Enter" });
    await waitFor(() =>
      expect(onDocChange).toHaveBeenLastCalledWith(expect.objectContaining({ tracks: [expect.anything()] })),
    );
    const track = (onDocChange.mock.lastCall![0] as Network).tracks[0]!;
    expect(track.points.map((p) => p.level)).toEqual(
      ["street", "elevated", "elevated"].slice(0, track.points.length),
    );
    expect(track.points.some((p) => p.level === "elevated")).toBe(true);
  });

  it("keeps every click of a track when they come faster than the page renders", async () => {
    const onDocChange = vi.fn();
    const { map, handlers } = fakeMap();
    render(
      <RailwayEditor
        map={map}
        fetchTile={() => Promise.reject(new Error("offline"))}
        loadEngine={loadRailEngine}
        onDocChange={onDocChange}
      />,
    );
    await waitFor(() => expect(screen.getByRole("button", { name: /^Track/ })).toBeTruthy());
    fireEvent.click(screen.getByRole("button", { name: /^Track/ }));
    const at = (dx: number) => ({
      lngLat: { lng: ORIGIN[0] + dx, lat: ORIGIN[1] },
      point: { x: dx * 1e5, y: 0 },
    });
    // Four clicks and Enter with no render in between, as on a network the page is busy drawing.
    act(() => {
      for (const dx of [0, 0.003, 0.006, 0.009]) handlers.get("click")!(at(dx));
    });
    fireEvent.keyDown(window, { key: "Enter" });
    await waitFor(() =>
      expect(onDocChange).toHaveBeenLastCalledWith(expect.objectContaining({ tracks: [expect.anything()] })),
    );
    const first = (onDocChange.mock.lastCall![0] as Network).tracks[0]!;
    // The track starts at the first click, not at a later one, and holds the points between.
    expect(first.start).toMatchObject({ type: "free" });
    expect(Math.abs((first.start as { x: number }).x)).toBeLessThan(1);
    expect(first.points.length + 1).toBe(3);
    // A second track right after it: the first is still there.
    act(() => {
      for (const dx of [0.02, 0.023, 0.026]) handlers.get("click")!(at(dx));
    });
    fireEvent.keyDown(window, { key: "Enter" });
    await waitFor(() => expect((onDocChange.mock.lastCall![0] as Network).tracks.length).toBe(2));
  });

  it("places a station where the planner clicks", async () => {
    const { handlers } = await opened();
    expect(screen.getByRole("button", { name: /Station/ }).getAttribute("aria-pressed")).toBe("true");
    act(() => handlers.get("click")!({ lngLat: { lng: ORIGIN[0], lat: ORIGIN[1] }, point: { x: 0, y: 0 } }));
    expect(await screen.findByDisplayValue("Riverside")).toBeTruthy();
    expect(await screen.findByText(/2 tracks · 2 platform edges/)).toBeTruthy();
  });

  it("rotates a station smoothly: its handle stays while it is dragged round", async () => {
    const { handlers } = await opened();
    markers.length = 0;
    act(() => handlers.get("click")!({ lngLat: { lng: ORIGIN[0], lat: ORIGIN[1] }, point: { x: 0, y: 0 } }));
    const rotation = () => (screen.getByRole("spinbutton", { name: "Bearing" }) as HTMLInputElement).value;
    await waitFor(() => expect(markers.some((m) => m.draggable && !m.removed)).toBe(true));
    const handle = markers.find((m) => m.draggable && !m.removed)!;
    const seen: string[] = [];
    for (const [dx, dy] of [
      [0.001, 0],
      [0, 0.001],
      [-0.001, 0],
      [0, -0.001],
    ]) {
      handle.at = { lng: ORIGIN[0] + dx!, lat: ORIGIN[1] + dy! };
      act(() => handle.on.get("dragend")!());
      await waitFor(() => expect(seen).not.toContain(rotation()));
      seen.push(rotation());
      // The same handle keeps being dragged: it is not removed and made again after each step.
      expect(handle.removed).toBe(false);
    }
    expect(new Set(seen).size).toBe(4);
  });

  it("keeps a platform at every station and turns a station with [ and ]", async () => {
    const { handlers } = await opened();
    act(() => handlers.get("click")!({ lngLat: { lng: ORIGIN[0], lat: ORIGIN[1] }, point: { x: 0, y: 0 } }));
    await screen.findByDisplayValue("Riverside");
    const num = (name: string) => screen.getByRole("spinbutton", { name }) as HTMLInputElement;
    // An island and no side platforms; taking the island away leaves one side platform, never 0 + 0.
    fireEvent.change(num("Side platforms"), { target: { value: "0" } });
    fireEvent.change(num("Island platforms"), { target: { value: "1" } });
    fireEvent.change(num("Side platforms"), { target: { value: "0" } });
    await waitFor(() => expect(num("Side platforms").value).toBe("0"));
    fireEvent.change(num("Island platforms"), { target: { value: "0" } });
    await waitFor(() => expect(num("Side platforms").value).toBe("1"));
    // ] turns the bearing clockwise, [ back (Shift: 15°).
    const before = Number(num("Bearing").value);
    fireEvent.keyDown(window, { key: "]" });
    await waitFor(() => expect(Number(num("Bearing").value)).toBe((before + 5) % 360));
    fireEvent.keyDown(window, { key: "{", shiftKey: true });
    await waitFor(() => expect(Number(num("Bearing").value)).toBe((before + 350) % 360));
  });

  it("stays in the track tool after drawing a track", async () => {
    const { handlers } = await opened();
    fireEvent.click(screen.getByRole("button", { name: /^Track/ }));
    const at = (dx: number) => ({
      lngLat: { lng: ORIGIN[0] + dx, lat: ORIGIN[1] },
      point: { x: dx * 1e5, y: 0 },
    });
    act(() => handlers.get("click")!(at(0)));
    act(() => handlers.get("click")!(at(0.003)));
    act(() => {
      handlers.get("click")!(at(0.006));
      handlers.get("dblclick")!({ ...at(0.006), preventDefault() {} });
    });
    await waitFor(() =>
      expect(screen.getByRole("button", { name: /^Track/ }).getAttribute("aria-pressed")).toBe("true"),
    );
    expect(screen.queryByRole("button", { name: /Delete track/ })).toBeNull();
  });

  it("leaves no point under the end of a track finished with a double-click", async () => {
    const onDocChange = vi.fn();
    const { handlers } = await opened({ onDocChange });
    fireEvent.click(screen.getByRole("button", { name: /^Track/ }));
    const at = (dx: number) => ({
      lngLat: { lng: ORIGIN[0] + dx, lat: ORIGIN[1] },
      point: { x: dx * 1e5, y: 0 },
    });
    act(() => handlers.get("click")!(at(0)));
    act(() => handlers.get("click")!(at(0.003)));
    // A double-click is two clicks and then the double-click itself.
    act(() => handlers.get("click")!(at(0.006)));
    act(() => handlers.get("click")!(at(0.006)));
    act(() => handlers.get("dblclick")!({ ...at(0.006), preventDefault() {} }));
    await waitFor(() => expect(onDocChange).toHaveBeenCalled());
    const track = (onDocChange.mock.lastCall![0] as Network).tracks[0]!;
    expect(track.points).toHaveLength(1);
    const end = track.end as { x: number; y: number };
    expect(Math.hypot(track.points[0]!.x - end.x, track.points[0]!.y - end.y)).toBeGreaterThan(100);
  });

  it("names a station placed beside a bus stop after it, and a far one uniquely", async () => {
    publishPlaces("street", [
      { id: "street:1", name: "Harbour", lonlat: [ORIGIN[0] + 0.001, ORIGIN[1]] },
      { id: "street:2", name: "Riverside", lonlat: [ORIGIN[0] + 0.05, ORIGIN[1]] },
    ]);
    const { handlers } = await opened();
    act(() => handlers.get("click")!({ lngLat: { lng: ORIGIN[0], lat: ORIGIN[1] }, point: { x: 0, y: 0 } }));
    expect(await screen.findByDisplayValue("Harbour")).toBeTruthy();
    expect(consoleText()).toMatch(/one station with the station next to it/);
    // The panel says which stop it is one interchange with, and can separate it (O54).
    expect(
      await screen.findByText(/Shares its name with Harbour \(\d+ m\) as one interchange\./),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Separate" }));
    expect(await screen.findByDisplayValue("Harbour 2")).toBeTruthy();
    expect(screen.queryByText(/Shares its name/)).toBeNull();
    // Far from everything and nothing on the map: a fictional name no other stop uses.
    fireEvent.click(screen.getByRole("button", { name: /Station/ }));
    act(() =>
      handlers.get("click")!({ lngLat: { lng: ORIGIN[0], lat: ORIGIN[1] + 0.03 }, point: { x: 0, y: 0 } }),
    );
    expect(await screen.findByDisplayValue("Northgate")).toBeTruthy();
    clearPlaces();
  });

  it("opens a drawing, lists its checks and inspects a track", async () => {
    const { map } = await opened({ mode: "tram" });
    expect(await screen.findByText(/Diamond crossing at/)).toBeTruthy();
    expect(screen.getByText(/0 errors/)).toBeTruthy();
    expect(map.fitBounds).toHaveBeenCalled();
    fireEvent.click(screen.getByText(/Diamond crossing at/));
    expect(await screen.findByRole("button", { name: /Delete track/ })).toBeTruthy();
  });

  it("loads the streets on screen and lists the level crossings with them", async () => {
    const fetchTile = vi.fn(async () => streetTile(50.88, 50.92));
    await opened({ mode: "regional_rail", fetchTile });
    fireEvent.click(screen.getByRole("button", { name: /Select and move/ }));
    expect(fetchTile).toHaveBeenCalled();
    expect(await screen.findByText(/Level crossings · [1-9]/)).toBeTruthy();
    expect(screen.getAllByText(/Station Road · \d+° · barriers · buses/).length).toBeGreaterThan(0);
  });

  it("leaves existing railways alone unless the app setting turns them on", async () => {
    const fetchRails = vi.fn(async () => railTile());
    await opened({ mode: "tram", fetchRails });
    expect(fetchRails).not.toHaveBeenCalled();
    expect(screen.queryByText(/Existing railways ·/)).toBeNull();
  });

  it("loads the existing railways on screen alongside the streets", async () => {
    const fetchRails = vi.fn(async () => railTile());
    await opened({ mode: "tram", fetchRails, existingRailways: true });
    fireEvent.click(screen.getByRole("button", { name: /Select and move/ }));
    expect(fetchRails).toHaveBeenCalled();
    expect(await screen.findByText(/\(1 loaded\)/)).toBeTruthy();
    expect(screen.getByText(/Existing railways · \d+ joins?/)).toBeTruthy();
  });

  it("draws the existing railways of the whole view from the project's import when zoomed out", async () => {
    // Syria N1: zoomed out to the network, the railways only showed where the map had been zoomed in.
    const { map } = fakeMap();
    const m = map as unknown as { getZoom: () => number; getSource: (id: string) => unknown };
    m.getZoom = () => 9;
    const setData = vi.fn();
    m.getSource = (id) => (id === "rd-existing-overview" ? { setData } : undefined);
    const lines = {
      type: "FeatureCollection" as const,
      features: [
        {
          type: "Feature" as const,
          geometry: { type: "LineString" as const, coordinates: [ORIGIN, [ORIGIN[0] + 0.5, ORIGIN[1]]] },
          properties: { kind: "rail", service: null },
        },
      ],
    };
    const fetchOverview = vi.fn<(b: [number, number, number, number]) => Promise<typeof lines>>(
      async () => lines,
    );
    const fetchRails = vi.fn(async () => railTile());
    let engine: RailEngine | null = null;
    render(
      <RailwayEditor
        map={map}
        fetchTile={() => Promise.reject(new Error("offline"))}
        fetchRails={fetchRails}
        fetchOverview={fetchOverview}
        existingRailways
        loadEngine={async () => (engine = await loadRailEngine())}
      />,
    );
    await waitFor(() => expect(engine).not.toBeNull());
    await waitFor(() => expect(setData).toHaveBeenCalledWith(lines));
    // The box is the view and half a view more on each side; the tiles wait for the zoom-in.
    const [w, s, e, n] = fetchOverview.mock.calls[0]![0];
    expect(w).toBeLessThan(ORIGIN[0] - 0.01);
    expect(e).toBeGreaterThan(ORIGIN[0] + 0.01);
    expect(s).toBeLessThan(ORIGIN[1] - 0.01);
    expect(n).toBeGreaterThan(ORIGIN[1] + 0.01);
    expect(fetchRails).not.toHaveBeenCalled();
  });

  it("offers slips for a diamond of two single tracks", async () => {
    const { engine } = await opened({ mode: "tram" });
    fireEvent.click(screen.getByRole("button", { name: /Select and move/ }));
    // The tram sample's diamond is between double tracks: no slip on offer.
    expect(await screen.findByText(/Diamond crossings · 1/)).toBeTruthy();
    expect(screen.queryByRole("combobox", { name: /Trackwork at crossing/ })).toBeNull();
    expect(engine()).not.toBeNull();
  });

  it("shows the new crossover's settings when the Crossover tool is picked, and a switch's own once it is selected", async () => {
    await opened({ mode: "regional_rail" });
    fireEvent.click(screen.getByRole("button", { name: /Select and move/ }));
    const list = await screen.findByRole("list", { name: "Switches" });
    fireEvent.click(within(list).getAllByRole("button")[0]!);
    expect(screen.getByRole("button", { name: "Back" })).toBeTruthy();
    // Picking a tool that places something puts the selected element down and shows the tool's settings (#328).
    fireEvent.keyDown(window, { key: "x" });
    expect(screen.getByRole("button", { name: /Crossover/ }).getAttribute("aria-pressed")).toBe("true");
    expect(screen.queryByRole("button", { name: "Back" })).toBeNull();
    expect(screen.getByText("New crossover")).toBeTruthy();
  });

  it("places one turnout by default, also on double track", async () => {
    await opened({ mode: "regional_rail" });
    fireEvent.keyDown(window, { key: "b" });
    const box = screen.getByRole("checkbox", { name: "Double junction" }) as HTMLInputElement;
    expect(box.checked).toBe(false);
  });

  it("puts the selected station down when the Track tool is picked, so the new track's settings show", async () => {
    const { handlers } = await opened();
    act(() => handlers.get("click")!({ lngLat: { lng: ORIGIN[0], lat: ORIGIN[1] }, point: { x: 0, y: 0 } }));
    await screen.findByDisplayValue("Riverside");
    expect(screen.getByRole("button", { name: "Back" })).toBeTruthy();
    fireEvent.keyDown(window, { key: "t" });
    expect(screen.queryByRole("button", { name: "Back" })).toBeNull();
    expect(screen.getByText("New track")).toBeTruthy();
  });

  it("shows generated signals, places one of the planner's, turns it with F and resets", async () => {
    const { handlers, engine } = await opened({ mode: "regional_rail" });
    fireEvent.click(screen.getByRole("button", { name: /Select and move/ }));
    expect(screen.getByText(/Signals · [1-9]/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Reset signals/ })).toBeNull();
    fireEvent.keyDown(window, { key: "g" });
    expect(screen.getByRole("button", { name: /Signal/ }).getAttribute("aria-pressed")).toBe("true");
    // A point on the first track of the example.
    const v = engine().build(engine().sample("regional_rail", ORIGIN), null);
    const [lng, lat] = v.signals[0]!.lonlat;
    act(() => handlers.get("click")!({ lngLat: { lng, lat }, point: { x: 0, y: 0 } }));
    expect(await screen.findByRole("button", { name: /Turn round/ })).toBeTruthy();
    // The view follows a moment later: the engine builds in the background.
    expect(await screen.findByText(/ · yours/)).toBeTruthy();
    fireEvent.keyDown(window, { key: "f" });
    // The network's signal list, with its reset, shows once the signal is put down again and "Select and move"
    // is the tool.
    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    expect(screen.queryByRole("button", { name: /Reset signals/ })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /Select and move/ }));
    fireEvent.click(screen.getByRole("button", { name: /Reset signals/ }));
    expect(consoleText()).toMatch(/reset/);
    await waitFor(() => expect(screen.queryByRole("button", { name: /Reset signals/ })).toBeNull());
  });

  it("keeps what is drawn in its own railway system when the mode for new elements changes", async () => {
    let built: Network | null = null;
    const { map } = fakeMap();
    render(
      <RailwayEditor
        map={map}
        fetchTile={() => Promise.reject(new Error("offline"))}
        fetchRails={() => Promise.reject(new Error("offline"))}
        initial={sample("metro")}
        loadEngine={async () => {
          const e = await loadRailEngine();
          const build = e.build;
          e.build = (doc, draft) => {
            built = doc;
            return build(doc, draft);
          };
          return e;
        }}
      />,
    );
    await screen.findByText(/0 errors/);
    // A drawing with stations opens with Select in hand (B075); the mode for new elements is the drawing tools'.
    expect(screen.getByRole("button", { name: /^Select/ }).getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(screen.getByRole("button", { name: "Station" }));
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "tram" } });
    await waitFor(() => expect((built as Network | null)?.mode).toBe("tram"));
    const doc = built! as Network;
    expect(doc.mode).toBe("tram");
    expect(doc.stations.every((st) => st.mode === "metro")).toBe(true);
    expect(doc.tracks.every((t) => t.mode === "metro")).toBe(true);
    expect(screen.getByText(/0 errors/)).toBeTruthy();
  });

  it("says the checks are of the drawing before the last edit while its build is under way", () => {
    const view = { counts: { errors: 12, warnings: 3 } } as unknown as RailView;
    const actions = {} as unknown as Parameters<typeof ChecksSection>[0]["actions"];
    const { rerender } = render(
      <ChecksSection view={view} issues={[]} error={null} checking actions={actions} />,
    );
    expect(screen.getByText(/12 errors · 3 warnings · checking…/)).toBeTruthy();
    rerender(<ChecksSection view={view} issues={[]} error={null} actions={actions} />);
    expect(screen.getByText(/12 errors · 3 warnings$/)).toBeTruthy();
  });

  it("loads the streets and existing railways under the whole drawing, not only on screen (B082)", async () => {
    const asked = new Set<string>();
    const fetchTile = vi.fn(async (x: number, y: number) => {
      asked.add(`${x}/${y}`);
      return streetTile(50.88, 50.92);
    });
    const fetchRails = vi.fn(async () => railTile());
    const { engine } = await opened({ mode: "regional_rail", fetchTile, fetchRails, existingRailways: true });
    const under = drawingTiles(engine().build(sample("regional_rail"), null));
    const onScreen = new Set(
      tilesFor([ORIGIN[0] - 0.01, ORIGIN[1] - 0.01, ORIGIN[0] + 0.01, ORIGIN[1] + 0.01]).map(
        ([x, y]) => `${x}/${y}`,
      ),
    );
    // The sample runs off the screen, so the check means something.
    expect(under.some((k) => !onScreen.has(k))).toBe(true);
    await waitFor(() => expect(under.filter((k) => !asked.has(k))).toEqual([]));
    await waitFor(() => expect(fetchRails.mock.calls.length).toBeGreaterThanOrEqual(under.length));
  });

  it("switches tools from the keyboard and cancels a draft with Escape", async () => {
    const { handlers } = await opened();
    fireEvent.keyDown(window, { key: "t" });
    expect(screen.getByRole("button", { name: /Track/ }).getAttribute("aria-pressed")).toBe("true");
    act(() => handlers.get("click")!({ lngLat: { lng: ORIGIN[0], lat: ORIGIN[1] }, point: { x: 0, y: 0 } }));
    expect(await screen.findByText("Drawing track")).toBeTruthy();
    fireEvent.keyDown(window, { key: "Escape" });
    await waitFor(() => expect(screen.queryByText("Drawing track")).toBeNull());
  });

  it("goes back to Select and move with Escape when nothing is being drawn", async () => {
    await opened();
    fireEvent.keyDown(window, { key: "b" });
    expect(screen.getByRole("button", { name: /^Turnout/ }).getAttribute("aria-pressed")).toBe("true");
    fireEvent.keyDown(window, { key: "Escape" });
    await waitFor(() =>
      expect(screen.getByRole("button", { name: /Select and move/ }).getAttribute("aria-pressed")).toBe(
        "true",
      ),
    );
    fireEvent.keyDown(window, { key: "k" });
    expect(screen.getByRole("button", { name: /Split track/ }).getAttribute("aria-pressed")).toBe("true");
    fireEvent.keyDown(window, { key: "Escape" });
    await waitFor(() =>
      expect(screen.getByRole("button", { name: /Select and move/ }).getAttribute("aria-pressed")).toBe(
        "true",
      ),
    );
  });

  it("keeps the track being drawn when another tool is picked, ending it at its last point (#339)", async () => {
    let saved: Network | null = null;
    const { handlers } = await opened({ onDocChange: (d) => (saved = d) });
    const click = (dx: number) =>
      act(() =>
        handlers.get("click")!({ lngLat: { lng: ORIGIN[0] + dx, lat: ORIGIN[1] }, point: { x: 0, y: 0 } }),
      );
    fireEvent.keyDown(window, { key: "t" });
    click(0);
    expect(await screen.findByText("Drawing track")).toBeTruthy();
    click(0.004);
    click(0.008);
    // A click that lands on the tool palette while drawing: the track stays, up to its last point.
    fireEvent.click(screen.getByRole("button", { name: /Select and move/ }));
    await waitFor(() => expect(screen.queryByText("Drawing track")).toBeNull());
    await waitFor(() => expect(saved?.tracks).toHaveLength(1));
    const track = saved!.tracks[0]!;
    expect(track.end?.type).toBe("free");
    expect(track.points.length).toBeGreaterThan(0);
    // And it is said, so the track does not end unnoticed: as the newest line, after the new tool's hint (O03).
    expect(screen.getByText(/The track drawn so far was saved/)).toBeTruthy();
    const lines = within(screen.getByTestId("message-console")).getAllByRole("listitem");
    expect(lines.at(-1)!.textContent).toMatch(/The track drawn so far was saved/);
  });

  it("does not pile points of a track being drawn on one spot (Syria test, Homs–Hama)", async () => {
    let saved: Network | null = null;
    const { handlers } = await opened({ onDocChange: (d) => (saved = d) });
    const click = (dx: number) =>
      act(() =>
        handlers.get("click")!({ lngLat: { lng: ORIGIN[0] + dx, lat: ORIGIN[1] }, point: { x: 0, y: 0 } }),
      );
    fireEvent.keyDown(window, { key: "t" });
    click(0);
    expect(await screen.findByText("Drawing track")).toBeTruthy();
    // Clicks again where the last point is (while the map moved under the pointer) add no point there.
    click(0.004);
    click(0.004);
    click(0.004);
    act(() => handlers.get("move")!({}));
    click(0.008);
    fireEvent.click(screen.getByRole("button", { name: /Select and move/ }));
    await waitFor(() => expect(saved?.tracks).toHaveLength(1));
    const pts = saved!.tracks[0]!.points;
    for (let i = 1; i < pts.length; i++)
      expect(Math.hypot(pts[i]!.x - pts[i - 1]!.x, pts[i]!.y - pts[i - 1]!.y)).toBeGreaterThan(1);
    expect(pts.filter((p) => Math.abs(p.x - pts[0]!.x) < 1 && Math.abs(p.y - pts[0]!.y) < 1)).toHaveLength(1);
  });

  it("imports the lines of a GeoJSON file as tracks from Project preferences (#324)", async () => {
    const onRailway = vi.fn();
    render(withConsole(<TrackImport railway={null} onRailway={onRailway} />));
    // The settings the tracks take, shown above the button.
    fireEvent.click(screen.getByRole("radio", { name: "Single" }));
    const line = (name: string, dy: number) => ({
      type: "Feature",
      properties: { name },
      geometry: {
        type: "LineString",
        coordinates: [0, 0.01, 0.02, 0.03].map((dx) => [ORIGIN[0] + 0.2 + dx, ORIGIN[1] + dy + dx * dx]),
      },
    });
    const file = new File(
      [JSON.stringify({ type: "FeatureCollection", features: [line("Main line", 0), line("Branch", 0.02)] })],
      "network.geojson",
    );
    fireEvent.change(screen.getByLabelText("Import track geometry…"), { target: { files: [file] } });
    await waitFor(() => expect(onRailway).toHaveBeenCalledTimes(1));
    const saved = onRailway.mock.calls[0]![0] as Network;
    expect(saved.tracks).toHaveLength(2);
    const [a, b] = saved.tracks;
    expect([a!.name, b!.name]).toEqual(["Main line", "Branch"]);
    expect(a!.start.type).toBe("free");
    expect(a!.end?.type).toBe("free");
    expect(a!.points).toHaveLength(2);
    expect(a!.tracks).toBe(1);
    // Nothing was drawn, so the drawing sits where the file is.
    expect(saved.origin[0]).toBeCloseTo(ORIGIN[0] + 0.215, 6);
    expect(await screen.findByText("Imported 2 tracks, 8 of 8 points.")).toBeTruthy();
  });

  it("imports a LandXML alignment with its curve and profile as a track (#291)", async () => {
    const onRailway = vi.fn();
    render(withConsole(<TrackImport railway={null} onRailway={onRailway} />));
    // A straight, a 300 m arc turning 30° left and a straight, in UTM zone 32 north ("northing easting").
    const [e0, n0] = [374000, 5641000];
    const at = (x: number, y: number) => `${(n0 + y).toFixed(3)} ${(e0 + x).toFixed(3)}`;
    const th = Math.PI / 6;
    const end: [number, number] = [200 + 300 * Math.sin(th), 300 * (1 - Math.cos(th))];
    const far: [number, number] = [end[0] + 200 * Math.cos(th), end[1] + 200 * Math.sin(th)];
    const xml = `<?xml version="1.0"?>
<LandXML xmlns="http://www.landxml.org/schema/LandXML-1.2" version="1.2">
  <Units><Metric linearUnit="meter" areaUnit="squareMeter" volumeUnit="cubicMeter"/></Units>
  <CoordinateSystem epsgCode="32632"/>
  <Alignments>
    <Alignment name="Hill line" length="${(400 + 300 * th).toFixed(3)}" staStart="0">
      <CoordGeom>
        <Line><Start>${at(0, 0)}</Start><End>${at(200, 0)}</End></Line>
        <Curve rot="ccw" radius="300"><Start>${at(200, 0)}</Start><Center>${at(200, 300)}</Center><End>${at(...end)}</End></Curve>
        <Line><Start>${at(...end)}</Start><End>${at(...far)}</End></Line>
      </CoordGeom>
      <Profile><ProfAlign name="Design">
        <PVI>0 50</PVI><ParaCurve length="100">300 53</ParaCurve><PVI>${(400 + 300 * th).toFixed(3)} 50</PVI>
      </ProfAlign></Profile>
    </Alignment>
  </Alignments>
</LandXML>`;
    fireEvent.change(screen.getByLabelText("Import LandXML…"), {
      target: { files: [new File([xml], "line.xml")] },
    });
    await waitFor(() => expect(onRailway).toHaveBeenCalledTimes(1));
    const saved = onRailway.mock.calls[0]![0] as Network;
    expect(saved.tracks).toHaveLength(1);
    const tr = saved.tracks[0]!;
    expect(tr.name).toBe("Hill line");
    expect(tr.start.type).toBe("free");
    expect(tr.points).toHaveLength(1);
    expect(tr.points[0]!.radius_m).toBeCloseTo(300, 0);
    expect(tr.points[0]!.transition_m).toBe(0);
    expect(tr.design_profile?.pvis.map((p) => p.z_m)).toEqual([50, 53, 50]);
    expect(tr.design_profile?.pvis[1]!.curve_m).toBeCloseTo(100, 0);
    expect(await screen.findByText("Imported 1 tracks from EPSG:32632; 0 skipped.")).toBeTruthy();
  });

  it("says why a LandXML file without a grid is not imported (#291)", async () => {
    const onRailway = vi.fn();
    render(withConsole(<TrackImport railway={null} onRailway={onRailway} />));
    const xml = `<LandXML version="1.2"><Alignments><Alignment name="A"/></Alignments></LandXML>`;
    fireEvent.change(screen.getByLabelText("Import LandXML…"), {
      target: { files: [new File([xml], "a.xml")] },
    });
    expect(await screen.findByText(/does not say which coordinate system/)).toBeTruthy();
    expect(onRailway).not.toHaveBeenCalled();
  });

  it("adds imported tracks to a railway already drawn", async () => {
    const onRailway = vi.fn();
    const drawn = lineAcross("tram");
    render(withConsole(<TrackImport railway={drawn} onRailway={onRailway} />));
    const file = new File(
      [
        JSON.stringify({
          type: "LineString",
          coordinates: [
            [ORIGIN[0], ORIGIN[1] + 0.01],
            [ORIGIN[0] + 0.01, ORIGIN[1] + 0.01],
          ],
        }),
      ],
      "spur.geojson",
    );
    fireEvent.change(screen.getByLabelText("Import track geometry…"), { target: { files: [file] } });
    await waitFor(() => expect(onRailway).toHaveBeenCalledTimes(1));
    const saved = onRailway.mock.calls[0]![0] as Network;
    expect(saved.tracks).toHaveLength(2);
    expect(saved.origin).toEqual(drawn.origin);
  });

  it("says why a file without lines is not imported", async () => {
    const onRailway = vi.fn();
    render(withConsole(<TrackImport railway={null} onRailway={onRailway} />));
    const file = new File([JSON.stringify({ type: "Point", coordinates: [1, 2] })], "stations.geojson");
    fireEvent.change(screen.getByLabelText("Import track geometry…"), { target: { files: [file] } });
    await waitFor(() => expect(consoleText()).toContain("The file holds no lines."));
    expect(onRailway).not.toHaveBeenCalled();
  });

  it("creates a service line by clicking its stations in order, publishes it for the journey planner", async () => {
    const onPublish = vi.fn();
    // The metro sample, and a station of its own that no track joins to the others.
    const [lone] = addStation(sample("metro"), [3000, 3000], {
      level: "street",
      sides: 2,
      islands: 0,
      platformLength: 120,
      name: "Faraway",
    });
    let engine: RailEngine | null = null;
    // The ground heights are out at first: a publish must not plan as if the line were flat.
    let heightsDown = true;
    const fetchHeights = vi.fn(async (points: [number, number][]) => {
      if (heightsDown) throw new Error("terrain source offline");
      return points.map(() => 12);
    });
    const { map, handlers } = fakeMap();
    render(
      withConsole(
        <RailwayEditor
          map={map}
          fetchTile={() => Promise.reject(new Error("offline"))}
          fetchHeights={fetchHeights}
          initial={lone}
          onPublish={onPublish}
          loadEngine={async () => (engine = await loadRailEngine())}
        />,
      ),
    );
    await waitFor(() => expect(engine).not.toBeNull());
    fireEvent.click(screen.getByRole("button", { name: /Select and move/ }));
    await screen.findByText(/Service lines · 0/);
    const view = engine!.build(lone, null);
    const at = (name: string) => {
      const id = lone.stations.find((x) => x.name === name)!.id;
      return view.stations.find((x) => x.id === id)!.lonlat;
    };
    const click = ([lng, lat]: [number, number]) =>
      act(() => handlers.get("click")!({ lngLat: { lng, lat }, point: map.project([lng, lat]) }));

    // The tool is at the bottom of the palette; it starts an empty line and asks for the first station.
    fireEvent.click(screen.getByRole("button", { name: /Create service line/ }));
    expect(await screen.findByText("Service lines · 1")).toBeTruthy();
    expect(consoleText()).toMatch(/Click the first station/);
    click(at("Riverside"));
    await waitFor(() => expect(screen.getByRole("list", { name: "Stops" }).children).toHaveLength(1));
    // A station no track leads to is refused, with the reason.
    click(at("Faraway"));
    await waitFor(() => expect(consoleText()).toMatch(/No track leads from Riverside to Faraway/));
    expect(screen.getByRole("list", { name: "Stops" }).children).toHaveLength(1);
    click(at("Northgate"));
    await waitFor(() => expect(screen.getByRole("list", { name: "Stops" }).children).toHaveLength(2));
    fireEvent.keyDown(window, { key: "Enter" });
    expect(screen.getByRole("button", { name: /Select/ }).getAttribute("aria-pressed")).toBe("true");

    const stops = screen.getByRole("list", { name: "Stops" });
    expect(stops.textContent).toMatch(/Riverside.*Northgate/);
    expect((screen.getByLabelText("Line name") as HTMLInputElement).value).toBe("M1");
    // A catalogue metro train is chosen; its length follows from the units coupled.
    const train = screen.getByRole("combobox", { name: "Train" }).getAttribute("data-vehicle")!;
    expect(train).not.toBe("");
    const len = trainById(train)!.length_m;
    expect(screen.getByTestId("train-length").textContent).toContain(fmtM(len));
    fireEvent.change(screen.getByLabelText("Units coupled"), { target: { value: "2" } });
    expect(screen.getByTestId("train-length").textContent).toContain(fmtM(len * 2));
    fireEvent.change(screen.getByLabelText("Units coupled"), { target: { value: "1" } });
    // Platform access: each stop is judged against the TSI PRM step and gap limits.
    const access = screen.getByTestId("platform-access");
    expect(access.textContent).toMatch(/Platform access/);
    expect(access.textContent).toMatch(/(Level access|Step access|Boarding aid needed|Train wider)/);
    expect(access.textContent).toMatch(/Riverside/);
    expect(access.textContent).toMatch(/Northgate/);
    expect(access.textContent).toMatch(/Gap -?\d+ mm/);
    expect(access.textContent).toMatch(/Step [+−±]\d+ mm/);
    fireEvent.change(screen.getByLabelText("Peak headway"), { target: { value: "10" } });
    fireEvent.change(screen.getByLabelText("Off-peak headway"), { target: { value: "20" } });
    // A night band, every 30 min from 23:00 (taken away again below, so the publishing checks keep their trips).
    fireEvent.click(screen.getByRole("button", { name: "Add band" }));
    expect((screen.getByLabelText("Band from") as HTMLInputElement).value).toBe("23:00");
    fireEvent.change(screen.getByLabelText("Band to"), { target: { value: "01:00" } });
    fireEvent.click(screen.getByRole("button", { name: "Delete band" }));
    expect(screen.queryByLabelText("Band from")).toBeNull();
    // The calendar's peaks of the day type.
    expect(screen.getByText("Peaks 07:00–09:00, 16:00–19:00.")).toBeTruthy();
    // Only stops between the terminals can be marked as reversals (B065).
    expect(screen.queryByRole("button", { name: /Trains reverse at/ })).toBeNull();
    expect(screen.queryByLabelText("Time to reverse")).toBeNull();
    // A line between two terminals has no station to turn short at.
    expect(screen.getByText("Short turns")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Add short turn" })).toBeNull();
    // The line's own turnaround and recovery margin; the project's until it sets them (B047).
    const turn = screen.getByLabelText("Min turnaround") as HTMLInputElement;
    const recovery = screen.getByLabelText("Recovery margin") as HTMLInputElement;
    expect(Number(turn.value)).toBeGreaterThan(0);
    expect(Number(recovery.value)).toBeGreaterThan(0);
    const [turn0, recovery0] = [turn.value, recovery.value];
    fireEvent.change(turn, { target: { value: "15" } });
    fireEvent.change(recovery, { target: { value: "8" } });
    fireEvent.blur(turn);
    fireEvent.blur(recovery);
    expect(turn.value).toBe("15");
    expect(recovery.value).toBe("8");
    // Back to the project's values for the rest of the test.
    fireEvent.change(turn, { target: { value: turn0 } });
    fireEvent.change(recovery, { target: { value: recovery0 } });
    fireEvent.blur(turn);
    fireEvent.blur(recovery);
    // Sundays every 30 minutes all day.
    const dayType = screen.getByLabelText("Timetable for");
    fireEvent.change(dayType, { target: { value: "sunday" } });
    fireEvent.click(screen.getByLabelText("Same as weekday"));
    fireEvent.change(screen.getByLabelText("Peak headway"), { target: { value: "30" } });
    fireEvent.change(screen.getByLabelText("Off-peak headway"), { target: { value: "30" } });
    fireEvent.change(dayType, { target: { value: "weekday" } });

    // Without ground heights, publishing stops and says why instead of planning on flat ground.
    fireEvent.click(screen.getByRole("button", { name: "Publish timetable" }));
    await waitFor(() =>
      expect(consoleText()).toMatch(/Ground heights failed: terrain source offline\. Not published/),
    );
    expect(screen.queryByTestId("lines-published")).toBeNull();
    expect(onPublish).toHaveBeenCalledWith(null);
    onPublish.mockClear();

    // Once the heights load, publishing loads every tile the drawing needs before planning on it.
    heightsDown = false;
    fireEvent.click(screen.getByRole("button", { name: "Publish timetable" }));
    // Publishing plans every day type with the real engine, one step after another; on a slow CI runner that
    // takes longer than the default one second.
    const done = await screen.findByTestId("lines-published", {}, { timeout: 15_000 });
    expect(engine!.missingTerrainTiles!()).toEqual([]);
    expect(done.textContent).toMatch(/Published 1 line · \d+\/\d+ trips run/);
    // The outcome is announced in one box, and the progress bar is gone.
    expect(done.getAttribute("role")).toBe("status");
    await waitFor(() => expect(screen.queryByRole("progressbar", { name: "Publish timetable" })).toBeNull());
    expect(screen.getByTestId("line-report").textContent).toMatch(
      /\d+ trips · \d+ trains? · Riverside → Northgate/,
    );
    expect(onPublish).toHaveBeenCalledTimes(1);
    const tt = onPublish.mock.calls[0]![0] as { routes: { route_short_name: string }[]; trips: unknown[] };
    expect(tt.routes.map((r) => r.route_short_name)).toEqual(["M1"]);
    expect(tt.trips.length).toBeGreaterThan(50);

    // The time-distance graph draws the line's trains between its two stations, morning peak first.
    fireEvent.click(screen.getByRole("button", { name: "Time-distance graph" }));
    const dialog = await screen.findByRole("dialog", { name: "Time-distance graph · M1" });
    expect(within(dialog).getByRole("img", { name: "Time-distance graph of M1" })).toBeTruthy();
    const peak = within(dialog).getAllByTestId(/^tdg-trip-/).length;
    expect(peak).toBeGreaterThan(10);
    expect(dialog.textContent).toMatch(/Riverside.*Northgate/);
    expect(dialog.textContent).toMatch(/Conflicts · \d+/);
    fireEvent.click(within(dialog).getByRole("tab", { name: "Whole day" }));
    expect(within(dialog).getAllByTestId(/^tdg-trip-/).length).toBe(tt.trips.length);
    fireEvent.click(within(dialog).getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("dialog")).toBeNull();

    // The report follows the day type shown: fewer trips on a Sunday; the journey planner keeps the weekday.
    const trips = () => Number(/(\d+) trips/.exec(screen.getByTestId("line-report").textContent!)![1]);
    const weekday = trips();
    fireEvent.change(screen.getByLabelText("Timetable for"), { target: { value: "sunday" } });
    expect(trips()).toBeLessThan(weekday);
    fireEvent.change(screen.getByLabelText("Timetable for"), { target: { value: "weekday" } });
    expect(trips()).toBe(weekday);

    // Editing the line marks the publication out of date.
    fireEvent.change(screen.getByLabelText("Line name"), { target: { value: "U5" } });
    expect(screen.getByTestId("lines-published").textContent).toMatch(/changed since publishing/);
  });

  it("drops a new line again when no station was picked", async () => {
    await opened({ mode: "metro" });
    fireEvent.click(screen.getByRole("button", { name: /Create service line/ }));
    expect(await screen.findByText("Service lines · 1")).toBeTruthy();
    fireEvent.keyDown(window, { key: "Escape" });
    expect(await screen.findByText("Service lines · 0")).toBeTruthy();
  });
  /** Two four-track stations 2 km apart, as in the reproduction notes of the Syria test run. */
  function twoStations(): Network {
    const st = (id: number, name: string, y: number) => ({
      id,
      name,
      x: 0,
      y,
      level: "street" as const,
      rotation_deg: 90,
      side_platforms: 2,
      island_platforms: 1,
      platform_length_m: 170,
    });
    return { ...emptyNetwork("regional_rail", ORIGIN), stations: [st(1, "A", 0), st(2, "B", 2000)] };
  }

  it("connects a loose end dragged onto a connection point", async () => {
    const base = twoStations();
    const saved: Network = {
      ...base,
      tracks: [
        {
          ...newTrack(
            base,
            { type: "station", station: 1, end: 1, tracks: [0] },
            { tracks: 1, level: "street", power: "none", use: "running" },
          ),
          id: 10,
          end: { type: "free", x: 0, y: 1600, level: "street" },
          points: [{ x: 0, y: 800, level: "street" }],
        },
      ],
    };
    const e = await loadRailEngine();
    const built = e.build(saved, null);
    e.dispose();
    const target = built.connections.find(
      (c) => c.anchor.type === "station" && c.anchor.station === 2 && c.anchor.end === 0 && c.tracks === 1,
    )!;
    const loose = built.handles.find((h) => "track" in h && h.kind === "end")!;
    const onDocChange = vi.fn();
    const { map, handlers } = fakeMap();
    (map as unknown as { queryRenderedFeatures: () => unknown[] }).queryRenderedFeatures = () => [
      { properties: { ref: 10 } },
    ];
    markers.length = 0;
    render(
      <RailwayEditor
        map={map}
        fetchTile={() => Promise.reject(new Error("offline"))}
        loadEngine={loadRailEngine}
        initial={saved}
        onDocChange={onDocChange}
      />,
    );
    await screen.findByText(/\d+ errors?/);
    fireEvent.click(screen.getByRole("button", { name: /Select and move/ }));
    act(() => handlers.get("click")!({ lngLat: { lng: ORIGIN[0], lat: ORIGIN[1] }, point: { x: 0, y: 0 } }));
    const near = (m: (typeof markers)[number]) =>
      Math.hypot(m.at.lng - loose.lonlat[0], m.at.lat - loose.lonlat[1]) < 1e-7;
    await waitFor(() => expect(markers.some((m) => m.draggable && !m.removed && near(m))).toBe(true));
    const handle = markers.find((m) => m.draggable && !m.removed && near(m))!;
    act(() => handle.on.get("dragstart")!());
    handle.at = { lng: target.lonlat[0], lat: target.lonlat[1] };
    act(() => handle.on.get("dragend")!());
    // It joins that end of the station (among dots that are one target on screen, the track that runs through).
    await waitFor(() =>
      expect((onDocChange.mock.lastCall![0] as Network).tracks[0]!.end).toMatchObject({
        type: "station",
        station: 2,
        end: 0,
      }),
    );
  });

  it("does not end the branch of a new turnout on the leg it starts from", async () => {
    const base = twoStations();
    const opts = {
      tracks: 2 as const,
      level: "street" as const,
      power: "none" as const,
      use: "running" as const,
    };
    const saved: Network = {
      ...base,
      tracks: [
        {
          ...newTrack(base, { type: "station", station: 1, end: 1, tracks: [1, 2] }, opts),
          id: 10,
          end: { type: "station", station: 2, end: 0, tracks: [1, 2] },
        },
      ],
    };
    const onDocChange = vi.fn();
    const { map, handlers } = fakeMap();
    render(
      <RailwayEditor
        map={map}
        fetchTile={() => Promise.reject(new Error("offline"))}
        loadEngine={loadRailEngine}
        initial={saved}
        onDocChange={onDocChange}
      />,
    );
    await screen.findByText(/\d+ errors?/);
    fireEvent.click(screen.getByRole("button", { name: /^Turnout/ }));
    const project = (map as unknown as { project: (ll: [number, number]) => { x: number; y: number } })
      .project;
    // On the track 700 m north of station A.
    const on: [number, number] = [ORIGIN[0], ORIGIN[1] + 700 / 111_000];
    const click = (ll: [number, number], detail = 1) =>
      act(() =>
        handlers.get("click")!({
          lngLat: { lng: ll[0], lat: ll[1] },
          point: project(ll),
          originalEvent: { detail },
        }),
      );
    click(on);
    const doc = () => onDocChange.mock.lastCall![0] as Network;
    await waitFor(() => expect(doc().switches).toHaveLength(1));
    await screen.findByText(/Drawing track/);
    // The first click of the branch lands where the turnout is: the leg it started from is under it.
    const leg = async () => {
      const e = await loadRailEngine();
      const c = e
        .build(doc(), null)
        .connections.find((x) => x.anchor.type === "switch" && x.anchor.leg === 0)!;
      e.dispose();
      return c.lonlat;
    };
    const at = await leg();
    click(at);
    click([at[0] + 0.004, at[1] + 0.002]);
    fireEvent.keyDown(window, { key: "Enter" });
    await waitFor(() => expect(doc().tracks).toHaveLength(2));
    // One branch from the switch, with length; no track from the leg back to itself.
    const branch = doc().tracks[1]!;
    expect(branch.start).toMatchObject({ type: "switch", leg: 0 });
    expect(branch.end).toMatchObject({ type: "free" });
    // A double-click that ended a track does not start the next one with its second click.
    click([at[0] + 0.004, at[1] + 0.002], 2);
    expect(screen.queryByText(/Drawing track/)).toBeNull();
  });

  it("puts the turnout where the track is clicked again, and Escape removes a turnout without a branch (B097)", async () => {
    const base = twoStations();
    const opts = {
      tracks: 1 as const,
      level: "street" as const,
      power: "none" as const,
      use: "running" as const,
    };
    const saved: Network = {
      ...base,
      tracks: [
        {
          ...newTrack(base, { type: "station", station: 1, end: 1, tracks: [1] }, opts),
          id: 10,
          end: { type: "station", station: 2, end: 0, tracks: [1] },
        },
      ],
    };
    const onDocChange = vi.fn();
    const { map, handlers } = fakeMap();
    // Track 10 is under the pointer wherever it is.
    const m = map as unknown as { getLayer: () => unknown; queryRenderedFeatures: () => unknown[] };
    m.getLayer = () => ({});
    m.queryRenderedFeatures = () => [{ properties: { ref: 10 } }];
    render(
      withConsole(
        <RailwayEditor
          map={map}
          fetchTile={() => Promise.reject(new Error("offline"))}
          loadEngine={loadRailEngine}
          initial={saved}
          onDocChange={onDocChange}
        />,
      ),
    );
    await screen.findByText(/\d+ errors?/);
    fireEvent.click(screen.getByRole("button", { name: /^Turnout/ }));
    const project = (map as unknown as { project: (ll: [number, number]) => { x: number; y: number } })
      .project;
    const north = (m: number): [number, number] => [ORIGIN[0], ORIGIN[1] + m / 111_000];
    const click = (ll: [number, number]) =>
      act(() =>
        handlers.get("click")!({
          lngLat: { lng: ll[0], lat: ll[1] },
          point: project(ll),
          originalEvent: { detail: 1 },
        }),
      );
    const doc = () => onDocChange.mock.lastCall![0] as Network;
    click(north(500));
    await waitFor(() => expect(doc().switches).toHaveLength(1));
    const first = doc().switches[0]!.s;
    // The drawing says the branch comes next, and how to place the turnout elsewhere instead.
    await waitFor(() => expect(consoleText()).toMatch(/draw the new turnout's branch/));
    // The branch drawn so far follows the cursor to the click: the next turnout goes on track 10, not on
    // the branch, which is not kept (Syria retest, B099: it went on a track 14 that did not exist).
    const frame = () => act(async () => await new Promise((r) => requestAnimationFrame(() => r())));
    const move = (ll: [number, number]) =>
      act(() => handlers.get("mousemove")!({ lngLat: { lng: ll[0], lat: ll[1] }, point: project(ll) }));
    move(north(700));
    await frame();
    move(north(800));
    await frame();
    click(north(800));
    // The first turnout, its branch never drawn, is removed: a turnout without a diverging track leads nowhere
    // (Syria test, turnout 12 on track 9).
    await waitFor(() => expect(doc().switches.map((x) => x.s > first + 200)).toEqual([true]));
    expect(doc().tracks).toHaveLength(1);
    expect(doc().switches.map((x) => x.track)).toEqual([10]);
    await waitFor(() => expect(consoleText()).toMatch(/new turnout was removed/));
    // Escape removes the second turnout too, and keeps the Turnout tool for the next one.
    fireEvent.keyDown(window, { key: "Escape" });
    await waitFor(() =>
      expect(screen.getByRole("button", { name: /^Turnout/ }).getAttribute("aria-pressed")).toBe("true"),
    );
    await waitFor(() => expect(doc().switches).toHaveLength(0));
    expect(doc().tracks).toHaveLength(1);
  });

  it("removes a new turnout whose branch is left undrawn by choosing another tool, and keeps one whose branch is drawn", async () => {
    const base = twoStations();
    const opts = {
      tracks: 1 as const,
      level: "street" as const,
      power: "none" as const,
      use: "running" as const,
    };
    const saved: Network = {
      ...base,
      tracks: [
        {
          ...newTrack(base, { type: "station", station: 1, end: 1, tracks: [1] }, opts),
          id: 10,
          end: { type: "station", station: 2, end: 0, tracks: [1] },
        },
      ],
    };
    const onDocChange = vi.fn();
    const { map, handlers } = fakeMap();
    render(
      withConsole(
        <RailwayEditor
          map={map}
          fetchTile={() => Promise.reject(new Error("offline"))}
          loadEngine={loadRailEngine}
          initial={saved}
          onDocChange={onDocChange}
        />,
      ),
    );
    await screen.findByText(/\d+ errors?/);
    const project = (map as unknown as { project: (ll: [number, number]) => { x: number; y: number } })
      .project;
    const north = (m: number): [number, number] => [ORIGIN[0], ORIGIN[1] + m / 111_000];
    const click = (ll: [number, number]) =>
      act(() =>
        handlers.get("click")!({
          lngLat: { lng: ll[0], lat: ll[1] },
          point: project(ll),
          originalEvent: { detail: 1 },
        }),
      );
    const doc = () => onDocChange.mock.lastCall![0] as Network;
    // Syria test: turnout 12 on track 9 was placed, and another tool chosen before its branch was drawn.
    fireEvent.click(screen.getByRole("button", { name: /^Turnout/ }));
    click(north(500));
    await waitFor(() => expect(doc().switches).toHaveLength(1));
    fireEvent.click(screen.getByRole("button", { name: /^Station/ }));
    await waitFor(() => expect(doc().switches).toHaveLength(0));
    expect(doc().tracks).toHaveLength(1);
    await waitFor(() => expect(consoleText()).toMatch(/new turnout was removed/));
    // Escape after a point of the branch: the turnout goes too, and the Turnout tool comes back. Its id is not
    // given again.
    fireEvent.click(screen.getByRole("button", { name: /^Turnout/ }));
    click(north(500));
    await waitFor(() => expect(doc().switches).toHaveLength(1));
    const removed = doc().switches[0]!.id;
    click([ORIGIN[0] + 100 / 70_000, ORIGIN[1] + 700 / 111_000]);
    fireEvent.keyDown(window, { key: "Escape" });
    await waitFor(() => expect(doc().switches).toHaveLength(0));
    expect(screen.getByRole("button", { name: /^Turnout/ }).getAttribute("aria-pressed")).toBe("true");
    // A turnout whose branch is drawn stays.
    click(north(500));
    await waitFor(() => expect(doc().switches).toHaveLength(1));
    const sw = doc().switches[0]!.id;
    expect(sw).toBeGreaterThan(removed);
    click([ORIGIN[0] + 200 / 70_000, ORIGIN[1] + 900 / 111_000]);
    fireEvent.keyDown(window, { key: "Enter" });
    await waitFor(() => expect(doc().tracks).toHaveLength(2));
    expect(doc().switches.map((x) => x.id)).toEqual([sw]);
    expect(doc().tracks[1]!.start).toEqual({ type: "switch", switch: sw, leg: 0 });
  });

  it("ends a track drawn to the side of another on a new turnout, and starts one there that follows the pointer", async () => {
    const base = twoStations();
    const opts = {
      tracks: 1 as const,
      level: "street" as const,
      power: "none" as const,
      use: "running" as const,
    };
    const saved: Network = {
      ...base,
      tracks: [
        {
          ...newTrack(base, { type: "station", station: 1, end: 1, tracks: [1] }, opts),
          id: 10,
          end: { type: "station", station: 2, end: 0, tracks: [1] },
        },
      ],
    };
    const eng = await loadRailEngine();
    const centre = eng.build(saved, null).tracks[0]!.centre;
    eng.dispose();
    const onDocChange = vi.fn();
    const { map, handlers } = fakeMap();
    render(
      withConsole(
        <RailwayEditor
          map={map}
          fetchTile={() => Promise.reject(new Error("offline"))}
          loadEngine={loadRailEngine}
          initial={saved}
          onDocChange={onDocChange}
        />,
      ),
    );
    await screen.findByText(/\d+ errors?/);
    const project = (map as unknown as { project: (ll: [number, number]) => { x: number; y: number } })
      .project;
    const at = (ll: [number, number]) => ({
      lngLat: { lng: ll[0], lat: ll[1] },
      point: project(ll),
      originalEvent: { detail: 1 },
    });
    const click = (ll: [number, number]) => act(() => handlers.get("click")!(at(ll)));
    const doc = () => onDocChange.mock.lastCall![0] as Network;
    // Damascus, Hijaz: a track drawn from the south-east to the side of track 10 ends on a turnout there, which
    // leaves to the right (east) of the track drawn northwards and faces back south, towards where it comes from.
    const mid = centre[Math.floor(centre.length / 2)]!;
    fireEvent.keyDown(window, { key: "t" });
    // A single track: a double track there would merge into a short single track to the turnout (Homlo, 20 Dec 2026).
    fireEvent.click((await screen.findAllByRole("radio", { name: "Single" }))[0]!);
    click([mid[0] + 300 / 70_000, mid[1] - 200 / 111_000]);
    expect(await screen.findByText("Drawing track")).toBeTruthy();
    click(mid);
    await waitFor(() => expect(doc().switches).toHaveLength(1));
    const sw = doc().switches[0]!;
    expect(sw).toMatchObject({ kind: "turnout", track: 10, side: -1, direction: -1 });
    expect(doc().tracks).toHaveLength(2);
    expect(doc().tracks[1]!.end).toEqual({ type: "switch", switch: sw.id, leg: 0 });
    await waitFor(() => expect(screen.queryByText("Drawing track")).toBeNull());
    // A click on the side of track 10 with the Track tool places a turnout there and starts its branch, and the
    // turnout follows the pointer: west and north of it, it leaves to the left and faces north.
    const low = centre[Math.floor(centre.length / 4)]!;
    await screen.findByText(/\d+ errors?/);
    click(low);
    await waitFor(() => expect(doc().switches).toHaveLength(2));
    expect(await screen.findByText("Drawing track")).toBeTruthy();
    act(() => handlers.get("mousemove")!(at([low[0] - 200 / 70_000, low[1] + 300 / 111_000])));
    await waitFor(() => expect(doc().switches[1]).toMatchObject({ track: 10, side: 1, direction: 1 }));
    act(() => handlers.get("mousemove")!(at([low[0] + 200 / 70_000, low[1] - 300 / 111_000])));
    await waitFor(() => expect(doc().switches[1]).toMatchObject({ track: 10, side: -1, direction: -1 }));
  });

  it("places a crossover between two separate tracks side by side, and a ladder on across a third", async () => {
    const opts = {
      tracks: 1 as const,
      level: "street" as const,
      power: "none" as const,
      use: "running" as const,
    };
    const base = emptyNetwork("regional_rail", ORIGIN);
    // Damascus, Hijaz: two tracks drawn eastwards, 5 m apart, each its own track.
    const line = (id: number, y: number) => ({
      ...newTrack(base, { type: "free", x: 0, y }, opts),
      id,
      end: { type: "free" as const, x: 1500, y },
    });
    const saved: Network = { ...base, tracks: [line(10, 0), line(11, 5), line(12, 10)] };
    const eng = await loadRailEngine();
    const built = eng.build(saved, null);
    const centreOf = (id: number) => built.tracks.find((t) => t.id === id)!.centre;
    eng.dispose();
    const onDocChange = vi.fn();
    const { map, handlers } = fakeMap();
    render(
      withConsole(
        <RailwayEditor
          map={map}
          fetchTile={() => Promise.reject(new Error("offline"))}
          loadEngine={loadRailEngine}
          initial={saved}
          onDocChange={onDocChange}
        />,
      ),
    );
    const project = (map as unknown as { project: (ll: [number, number]) => { x: number; y: number } })
      .project;
    const click = (ll: [number, number]) =>
      act(() =>
        handlers.get("click")!({
          lngLat: { lng: ll[0], lat: ll[1] },
          point: project(ll),
          originalEvent: { detail: 1 },
        }),
      );
    const doc = () => onDocChange.mock.lastCall?.[0] as Network | undefined;
    const mid = (id: number) => {
      const c = centreOf(id);
      return c[Math.floor(c.length / 2)]!;
    };
    // Once the drawing is built and shown (its open ends are warnings).
    await screen.findByText(/\d+ warnings?/);
    fireEvent.keyDown(window, { key: "x" });
    click(mid(10));
    await waitFor(() => expect(consoleText()).toMatch(/Now click the track beside it/));
    click(mid(11));
    await waitFor(() => expect(doc()?.switches).toHaveLength(2));
    const [a, b] = doc()!.switches;
    // The first faces east and leaves to the north (left); the second faces back west and leaves to the south,
    // which is its right.
    expect(a).toMatchObject({ kind: "turnout", track: 10, side: 1, direction: 1 });
    expect(b).toMatchObject({ kind: "turnout", track: 11, side: -1, direction: -1 });
    expect(b!.s).toBeGreaterThan(a!.s);
    const link = doc()!.tracks[3]!;
    expect(link.start).toEqual({ type: "switch", switch: a!.id, leg: 0 });
    expect(link.end).toEqual({ type: "switch", switch: b!.id, leg: 0 });
    // It is built without errors: the two branches line up, and the track between them is straight.
    const check = await loadRailEngine();
    const v = check.build(doc()!, null);
    check.dispose();
    expect(v.issues.filter((i) => i.severity === "error").map((i) => i.text)).toEqual([]);
    expect(v.issues.filter((i) => i.ref_id === link.id).map((i) => i.text)).toEqual([]);
    // A click on the next track goes on with a ladder (Hijaz): a crossover from track 11 to 12 starting where the
    // last one came onto track 11, facing on the same way, so a train from track 10 reaches track 12.
    expect(consoleText()).toMatch(/go on with a ladder/);
    click(mid(12));
    await waitFor(() => expect(doc()?.switches).toHaveLength(4));
    const [, , c, d] = doc()!.switches;
    expect(c).toMatchObject({ kind: "turnout", track: 11, side: 1, direction: 1 });
    expect(d).toMatchObject({ kind: "turnout", track: 12, side: -1, direction: -1 });
    expect(c!.s).toBeCloseTo(b!.s + 1, 6);
    expect(d!.s).toBeGreaterThan(c!.s);
    const check2 = await loadRailEngine();
    const v2 = check2.build(doc()!, null);
    check2.dispose();
    expect(v2.issues.filter((i) => i.severity === "error").map((i) => i.text)).toEqual([]);
  });

  it("keeps the console's checks of the drawing while a track is drawn (B098)", async () => {
    const base = twoStations();
    const opts = {
      tracks: 1 as const,
      level: "street" as const,
      power: "none" as const,
      use: "running" as const,
    };
    const saved: Network = {
      ...base,
      tracks: [
        {
          ...newTrack(base, { type: "station", station: 1, end: 1, tracks: [1] }, opts),
          id: 10,
          end: { type: "station", station: 2, end: 0, tracks: [1] },
        },
      ],
    };
    const { map, handlers } = fakeMap();
    render(
      <ChecksProvider>
        {withConsole(
          <RailwayEditor
            map={map}
            fetchTile={() => Promise.reject(new Error("offline"))}
            loadEngine={loadRailEngine}
            initial={saved}
          />,
        )}
      </ChecksProvider>,
    );
    const bell = () => screen.getByRole("tab", { name: /^Checks/ }).getAttribute("aria-label") ?? "";
    await waitFor(() => expect(bell()).toMatch(/Checks: 0 errors/));
    fireEvent.click(screen.getByRole("button", { name: /^Turnout/ }));
    const project = (map as unknown as { project: (ll: [number, number]) => { x: number; y: number } })
      .project;
    const at = (east: number, north: number): [number, number] => [
      ORIGIN[0] + east / (111_000 * Math.cos((ORIGIN[1] * Math.PI) / 180)),
      ORIGIN[1] + north / 111_000,
    ];
    const ev = (ll: [number, number]) => ({
      lngLat: { lng: ll[0], lat: ll[1] },
      point: project(ll),
      originalEvent: { detail: 1 },
    });
    act(() => handlers.get("click")!(ev(at(0, 500))));
    await screen.findByText(/Drawing track/);
    // The pointer where the branch turns too sharply: the track being drawn has errors of its own.
    act(() => handlers.get("mousemove")!(ev(at(60, 560))));
    await act(async () => await new Promise((r) => setTimeout(r, 1000)));
    expect(bell()).toMatch(/Checks: 0 errors/);
  });

  it("lists what the last simulation replay found about the railway's lines among its checks", async () => {
    const found: ReplayProblem[] = [
      {
        kind: "collision",
        vehicle: "S1 1 + S1 2",
        t: 8 * 3600 + 30,
        at: ORIGIN,
        fixed: false,
        detail: "",
        plan: ["rail:s1"],
      },
      {
        kind: "tooFast",
        vehicle: "Bus 1",
        t: 8 * 3600,
        at: null,
        fixed: true,
        detail: "",
        plan: ["street:a"],
      },
    ];
    function Found() {
      const set = useSetSimulationFindings();
      useEffect(() => set(found), [set]);
      return null;
    }
    let groups: CheckGroup[] = [];
    function Groups() {
      groups = useCheckGroups();
      return null;
    }
    const { map } = fakeMap();
    render(
      <ChecksProvider>
        <SimulationFindingsProvider>
          <Found />
          <Groups />
          {withConsole(
            <RailwayEditor
              map={map}
              fetchTile={() => Promise.reject(new Error("offline"))}
              loadEngine={loadRailEngine}
              initial={twoStations()}
            />,
          )}
        </SimulationFindingsProvider>
      </ChecksProvider>,
    );
    await waitFor(() =>
      expect(
        groups.find((g) => g.source === "rail")?.items.map((i) => [i.severity, i.text, i.detail]),
      ).toContainEqual([
        "warning",
        "S1 1 + S1 2 run into each other at 08:00:30.",
        "Map replay · Not fixed: the replay still shows it.",
      ]),
    );
    // A street line's finding is not the railway's.
    expect(groups.find((g) => g.source === "rail")!.items.some((i) => i.text.includes("Bus 1"))).toBe(false);
  });

  it("adds a single-track stretch to a double track, built without its second track there (B091)", async () => {
    const net = emptyNetwork("tram", ORIGIN);
    const t0 = newTrack(
      net,
      { type: "free", x: -1000, y: 0 },
      { tracks: 2, level: "street", power: "auto", use: "running" },
    );
    const saved: Network = { ...net, tracks: [{ ...t0, end: { type: "free", x: 1000, y: 0 } }] };
    const id = saved.tracks[0]!.id;
    const onDocChange = vi.fn();
    const { map, handlers } = fakeMap();
    const m = map as unknown as { getLayer: () => unknown; queryRenderedFeatures: () => unknown[] };
    m.getLayer = () => ({});
    m.queryRenderedFeatures = () => [{ properties: { ref: id } }];
    render(
      <RailwayEditor
        map={map}
        fetchTile={() => Promise.reject(new Error("offline"))}
        loadEngine={loadRailEngine}
        initial={saved}
        onDocChange={onDocChange}
      />,
    );
    await waitFor(() => expect(onDocChange).toHaveBeenLastCalledWith(saved));
    fireEvent.click(screen.getByRole("button", { name: /Select and move/ }));
    act(() => handlers.get("click")!({ lngLat: { lng: ORIGIN[0], lat: ORIGIN[1] }, point: { x: 0, y: 0 } }));
    fireEvent.click(await screen.findByRole("button", { name: "Add single track" }));
    const doc = () => onDocChange.mock.lastCall![0] as Network;
    await waitFor(() => expect(doc().tracks[0]!.single).toHaveLength(1));
    const [a, b] = doc().tracks[0]!.single![0]!;
    expect(b - a).toBeGreaterThan(500);
    // The engine builds it with one track along the stretch: less track than twice the route.
    const e = await loadRailEngine();
    const v = e.build(doc(), null);
    e.dispose();
    expect(v.counts.errors).toBe(0);
    expect(v.counts.track_km).toBeLessThan(2 * v.counts.route_km - (b - a) / 1000 + 0.01);
    // Removed again, the track has none.
    fireEvent.click(screen.getByRole("button", { name: "Remove this stretch" }));
    await waitFor(() => expect(doc().tracks[0]!.single).toBeUndefined());
  });

  it("keeps the tool and the map view when undo opens the editor again", async () => {
    const saved = lineAcross("tram");
    const { map } = fakeMap();
    const editor = (key: number, initial: Network) => (
      <RailwayEditor
        key={key}
        map={map}
        optsKey="test.undo"
        fetchTile={() => Promise.reject(new Error("offline"))}
        loadEngine={loadRailEngine}
        initial={initial}
      />
    );
    const { rerender, unmount } = render(editor(1, saved));
    await waitFor(() => expect(map.fitBounds).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByRole("button", { name: /^Track/ }));
    // Undo: the workspace opens the editor again from the drawing as it was.
    rerender(editor(2, { ...saved, tracks: [] }));
    await screen.findByText(/\d+ errors?/);
    expect(screen.getByRole("button", { name: /^Track/ }).getAttribute("aria-pressed")).toBe("true");
    expect(map.fitBounds).toHaveBeenCalledTimes(1);
    // Opened afresh later, the tool starts as always, with the map on the drawing.
    unmount();
    await new Promise((r) => setTimeout(r, 5));
    render(editor(3, saved));
    await waitFor(() => expect(map.fitBounds).toHaveBeenCalledTimes(2));
    expect(screen.getByRole("button", { name: /^Select and move/ }).getAttribute("aria-pressed")).toBe(
      "true",
    );
  });

  it("keeps the map where it is when opened on a tab or tool switch", async () => {
    const { map } = fakeMap();
    render(
      <RailwayEditor
        map={map}
        fetchTile={() => Promise.reject(new Error("offline"))}
        loadEngine={loadRailEngine}
        initial={lineAcross("tram")}
        frame={false}
      />,
    );
    await screen.findByText(/\d+ errors?/);
    expect(map.fitBounds).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: /^Select and move/ }).getAttribute("aria-pressed")).toBe(
      "true",
    );
  });
});

describe("service lines", () => {
  const doc = (): Network => ({
    ...emptyNetwork("metro", ORIGIN),
    stations: [
      {
        id: 1,
        name: "West",
        x: -1000,
        y: 0,
        rotation_deg: 0,
        level: "street",
        side_platforms: 0,
        island_platforms: 1,
        platform_length_m: 120,
      },
      {
        id: 2,
        name: "Middle",
        x: 0,
        y: 50,
        rotation_deg: 0,
        level: "street",
        side_platforms: 0,
        island_platforms: 1,
        platform_length_m: 120,
      },
      {
        id: 3,
        name: "East",
        x: 1000,
        y: 0,
        rotation_deg: 0,
        level: "street",
        side_platforms: 0,
        island_platforms: 1,
        platform_length_m: 120,
      },
      {
        id: 4,
        name: "Far East",
        x: 2000,
        y: 0,
        rotation_deg: 0,
        level: "street",
        side_platforms: 0,
        island_platforms: 1,
        platform_length_m: 120,
      },
    ],
  });

  it("starts an empty line for the line tool, and sizes platforms to the longest train", () => {
    const [d, id] = addLine(doc(), 100, { empty: true });
    const line = d.lines!.find((l) => l.id === id)!;
    expect(line.stations).toEqual([]);
    expect(linesTrainLength(emptyNetwork("metro", ORIGIN))).toBeNull();
    const len = trainById(line.vehicle)!.length_m;
    expect(linesTrainLength(d)).toBeCloseTo(len, 1);
    const coupled = updateLine(d, id, (l) => ({ ...l, units: 3 }));
    expect(linesTrainLength(coupled)).toBeCloseTo(len * 3, 1);
    // Each station takes the longest train that stops there; a station no line stops at is not listed.
    const stopping = updateLine(coupled, id, (l) => ({ ...l, stations: [1, 4] }));
    expect(stationTrainLengths(stopping)).toEqual({
      1: expect.closeTo(len * 3, 1),
      4: expect.closeTo(len * 3, 1),
    });
    expect(withLineTrains(stopping).station_train_m).toEqual(stationTrainLengths(stopping));
  });

  it("starts a line at the two stations farthest apart, west to east, with a train that fits", () => {
    const [d, id] = addLine(doc(), 115);
    const l = d.lines!.find((x) => x.id === id)!;
    expect(l.stations).toEqual([1, 4]);
    expect(l.name).toBe("M1");
    const t = trainById(l.vehicle)!;
    expect(t.mode).toBe("metro");
    expect(t.length_m).toBeLessThanOrEqual(115);
    expect(suggestTrain("metro", 115)!.id).toBe(t.id);
    const [d2] = addLine(d, 115);
    expect(d2.lines!.map((x) => x.name)).toEqual(["M1", "M2"]);
    expect(removeLine(removeLine(d2, "line1"), "line2").lines).toBeNull();
  });

  it("gives a new line a colour no line has and, without electrification, a train that needs none (B025)", () => {
    const [d] = addLine(doc(), 115);
    const [d2] = addLine({ ...d, lines: [{ ...d.lines![0]!, color: LINE_COLORS[1]! }] }, 115);
    expect(d2.lines!.map((l) => l.color)).toEqual([LINE_COLORS[1], LINE_COLORS[0]]);
    const regional: Network = { ...doc(), mode: "regional_rail" };
    const wired = trainById(
      addLine(regional, 400, { electrification: "ocl-25kv-50hz" })[0].lines![0]!.vehicle,
    )!;
    expect(wired.mode).toBe("regional_rail");
    const track = (power: Track["power"]) => ({ id: 9, power }) as Track;
    const bare: Network = { ...regional, tracks: [track("none")] };
    expect(electrified({ ...regional, tracks: [track("none"), track("overhead")] }, "none")).toBe(true);
    expect(electrified({ ...regional, tracks: [track("auto")] }, "none")).toBe(false);
    expect(electrified(bare)).toBe(false);
    expect(electrified(regional, "none")).toBe(false);
    expect(electrified(regional, "ocl-25kv-50hz")).toBe(true);
    const diesel = trainById(addLine(bare, 400)[0].lines![0]!.vehicle)!;
    expect(diesel.electric_only).toBe(false);
    expect(
      trainById(addLine(regional, 400, { electrification: "none" })[0].lines![0]!.vehicle)!.electric_only,
    ).toBe(false);
  });

  it("puts a new stop where it fits along the line, and moves stops", () => {
    const [d] = addLine(doc(), 115);
    let l = { ...d.lines![0]!, stations: [1, 3] };
    l = insertStop(d, l, 2);
    expect(l.stations).toEqual([1, 2, 3]);
    l = insertStop(d, l, 4);
    expect(l.stations).toEqual([1, 2, 3, 4]);
    expect(insertStop(d, l, 4)).toBe(l);
    expect(moveStop(l, 0, 1).stations).toEqual([2, 1, 3, 4]);
    expect(moveStop(l, 0, -1)).toBe(l);
  });

  it("hands the engine stations by topology id, the train's values and times in seconds", () => {
    const [d] = addLine(doc(), 115);
    const [e] = engineLines(d);
    expect(e!.stations).toEqual(["st1", "st4"]);
    expect(e!.mode).toBe("metro");
    expect(e!.first_s).toBe(5 * 3600);
    expect(e!.last_s).toBe(24 * 3600);
    expect(e!.peak_headway_s).toBe(240);
    expect(e!.vehicle).not.toHaveProperty("mode");
    const broken = updateLine(d, "line1", (l) => ({ ...l, stations: [1] }));
    expect(lineProblem(broken, broken.lines![0]!)).toBe("rail.line.needsStops");
    expect(engineLines(broken)).toEqual([]);
    // The line's own bands, in seconds of its service day: one after midnight belongs to that night.
    const banded = updateLine(d, "line1", (l) => ({
      ...l,
      bands: [
        { fromMin: 20 * 60, toMin: 23 * 60, headwayMin: 15 },
        { fromMin: 60, toMin: 4 * 60, headwayMin: 30 },
      ],
    }));
    expect(engineLines(banded)[0]!.bands).toEqual([
      { from_s: 20 * 3600, to_s: 23 * 3600, headway_s: 900 },
      { from_s: 25 * 3600, to_s: 28 * 3600, headway_s: 1800 },
    ]);
    // A day type's own bands, none that day, or the weekday's.
    const sat = { firstMin: 360, lastMin: 1380, peakHeadwayMin: 10, offPeakHeadwayMin: 20 };
    const line = banded.lines![0]!;
    expect(railLineFor({ ...line, days: { saturday: sat } }, "saturday").bands).toEqual(line.bands);
    expect(
      railLineFor({ ...line, days: { saturday: { ...sat, bands: [] } } }, "saturday").bands,
    ).toBeUndefined();
    expect(hhmm(24 * 60 + 30)).toBe("24:30");
    expect(parseHhmm("5:15")).toBe(315);
    expect(parseHhmm("28:00")).toBeNull();
  });

  it("gives the engine the project's dwell, layover, supplement, acceleration and braking", () => {
    const [d] = addLine(doc(), 115);
    const values = {
      "mode.dwell_s": 40,
      "mode.dwell_s.metro": 35,
      "timetable.layover_min": 4,
      "timetable.recovery_share": 0.07,
      "mode.acceleration_ms2.metro": 1.0,
      "mode.service_braking_ms2.tram": 1.2,
    };
    const [e] = engineLines(d, d.lines!, values);
    // The value for the mode wins over the one for every mode; minutes become seconds.
    expect(e!.dwell_s).toBe(35);
    expect(e!.turnback_s).toBe(240);
    expect(e!.supplement_share).toBe(0.07);
    expect(e!.accel_ms2).toBe(1.0);
    // Values the project leaves alone are the assumption library's, as Service lines shows them (B083).
    expect(e!.decel_ms2).toBe(paramNumber("mode.service_braking_ms2", undefined, "metro"));
    // The line's own dwell still wins.
    const own = updateLine(d, "line1", (l) => ({ ...l, dwell_s: 20 }));
    expect(engineLines(own, own.lines!, values)[0]!.dwell_s).toBe(20);
    expect(engineLines(d)[0]!.turnback_s).toBe(paramNumber("timetable.layover_min", undefined, "metro") * 60);
  });

  it("gives the engine a line's own turnaround, recovery margin and dwell at particular stops (B047)", () => {
    const [d0] = addLine(doc(), 115);
    const d = updateLine(d0, "line1", (l) => ({ ...l, stations: [1, 2, 4] }));
    const values = { "timetable.layover_min": 4, "timetable.recovery_share": 0.07 };
    let l = d.lines![0]!;
    l = withStopDwell(l, 2, 1500, 30);
    expect(stopDwell(l, 2)).toBe(1500);
    expect(stopDwell(l, 4)).toBeNull();
    l = { ...l, turnback_min: 15, recovery_share: 0.1 };
    const [e] = engineLines(d, [l], values);
    expect(e!.stations).toEqual(["st1", "st2", "st4"]);
    expect(e!.stop_dwells_s).toEqual([null, 1500, null]);
    expect(e!.turnback_s).toBe(900);
    expect(e!.supplement_share).toBe(0.1);
    // The line's dwell, or none, takes the stop's own away.
    expect(withStopDwell(l, 2, 30, 30)).not.toHaveProperty("stop_dwell_s");
    expect(withStopDwell(l, 2, null, 30)).not.toHaveProperty("stop_dwell_s");
    expect(engineLines(d, [withStopDwell(l, 2, null, 30)])[0]).not.toHaveProperty("stop_dwells_s");
  });

  it("gives the engine the stops where a line's trains reverse, by their place in the line (B065)", () => {
    const [d0] = addLine(doc(), 115);
    const d = updateLine(d0, "line1", (l) => ({ ...l, stations: [1, 2, 4] }));
    let l = withReversal(d.lines![0]!, 2, true);
    expect(reversesAt(l, 2)).toBe(true);
    expect(reversesAt(l, 4)).toBe(false);
    // A terminal is never a reversal on the way: trains always turn there.
    l = withReversal(l, 4, true);
    const [e] = engineLines(d, [{ ...l, reverse_min: 3 }]);
    expect(e!.reverse_at).toEqual([1]);
    expect(e!.reverse_s).toBe(180);
    // Without a time of its own, the planner takes the turnaround at the ends.
    expect(engineLines(d, [l])[0]).not.toHaveProperty("reverse_s");
    const none = withReversal(withReversal(l, 2, false), 4, false);
    expect(none).not.toHaveProperty("reverse_at");
    expect(engineLines(d, [none])[0]).not.toHaveProperty("reverse_at");
  });

  it("gives the engine a line's short turns by their place in the line, the window in seconds", () => {
    const [d0] = addLine(doc(), 115);
    const d = updateLine(d0, "line1", (l) => ({ ...l, stations: [1, 2, 4] }));
    const l: ServiceLine = {
      ...d.lines![0]!,
      short_turns: [
        { at: 2, trips: { every: 2 } },
        { at: 2, trips: { share: 0.3 } },
        { at: 2, trips: { fromMin: 7 * 60, toMin: 9 * 60 } },
        // Terminals, unknown stations and unusable trips are left out.
        { at: 4, trips: { every: 2 } },
        { at: 9, trips: { every: 2 } },
        { at: 2, trips: { share: 0 } },
        { at: 2, trips: { fromMin: 9 * 60, toMin: 9 * 60 } },
      ],
    };
    expect(turnStations(l)).toEqual([2]);
    expect(engineLines(d, [l])[0]!.short_turns).toEqual([
      { at: 1, trips: { every: 2 } },
      { at: 1, trips: { share: 0.3 } },
      { at: 1, trips: { from_s: 7 * 3600, to_s: 9 * 3600 } },
    ]);
    // Not past a reversal: those trips would reverse on the way.
    const rev = withReversal(l, 2, true);
    expect(turnStations(rev)).toEqual([]);
    expect(engineLines(d, [rev])[0]).not.toHaveProperty("short_turns");
    expect(engineLines(d, [{ ...l, short_turns: [] }])[0]).not.toHaveProperty("short_turns");
  });
});
