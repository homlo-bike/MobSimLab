/**
 * Lines and vehicles on the map follow their tracks and streets, at their speed, without jumps or collisions.
 * Each project below is built and its morning peak replayed as the Simulator tab's system test does, then the
 * movement checks (test/movement/movementChecks.ts) look at what the map would show.
 *
 * A check that fails today because of a known bug is listed in the project's `known` with the reason, and
 * runs as an expected failure: once the bug is fixed, the check passes, the test fails, and the entry must be
 * removed so the check guards the fix from then on.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import * as railDesign from "../src/wasm/rail-design/rail_design_wasm.js";
import * as railSim from "../src/wasm/rail-sim/rail_sim_wasm.js";
import { buildDrawnNetwork } from "../src/features/capacity/drawn";
import { topologyLocator } from "../src/features/capacity/place";
import { STREET_RUN_DEFAULTS } from "../src/features/capacity/streetRun";
import { REPLAY_FRAME_S, systemReplay } from "../src/features/capacity/systemReplay";
import type { RailReplay } from "../src/features/capacity/types";
import { readZip } from "../src/features/gtfs/zip";
import { loadRailEngine } from "../src/features/railways/engine";
import { addLine } from "../src/features/railways/serviceLines";
import type { Network, RailView } from "../src/features/railways/types";
import type { Replay } from "../src/features/road-sim/types";
import type { SavedStreetLine } from "../src/features/street-lines/saved";
import { pinnedFeatures } from "../src/workspace/PinnedLayers";
import {
  appearances,
  collisions,
  DEFAULT_LIMITS,
  describeProblems,
  jumpsAndSpeeds,
  mapJumps,
  metres,
  offPath,
  PathIndex,
  railReplayProblems,
  type TrainOfLine,
} from "../src/features/road-sim/movementChecks";

type LonLat = [number, number];

/** The checks of each project; a project's `known` names those that fail today and why. */
type Check =
  | "runsWholePeriod"
  | "serviceLinesFollowTrack"
  | "streetLegsRouted"
  | "railEngine"
  | "trainsOnTrack"
  | "busesOnRoute"
  | "noJumps"
  | "speeds"
  | "noCollisions"
  | "alwaysShown"
  | "noJumpsOnMap";

interface Project {
  name: string;
  load: () => Promise<{ railway: Network; streets: SavedStreetLine[] }>;
  known?: Partial<Record<Check, string>>;
}

const wasmFile = (name: string, file: string) =>
  readFileSync(resolve(__dirname, `../src/wasm/${name}/${file}`));

/** Fastest speed of a bus between two stops, km/h (urban streets). */
const ROAD_TOP_KMH = 60;

/** Purpose: a sample railway of the rail engine with one service line from end to end. */
const sample = (mode: string, at: LonLat) => async () => {
  const doc = JSON.parse(railDesign.RailDesigner.sample(mode, at[0], at[1])) as Network;
  const engine = await loadRailEngine();
  try {
    const [railway] = addLine(doc, engine.build(doc, null).train_length_m);
    return { railway, streets: [] };
  } finally {
    engine.dispose();
  }
};

const PROJECTS: Project[] = [
  {
    name: "Damascus trams and buses (examples/projects)",
    load: async () => {
      const file = resolve(__dirname, "../../../examples/projects/damascus-tram-and-bus-network.mslab");
      const files = await readZip(new Uint8Array(readFileSync(file)), (n) => n.startsWith("data/"));
      return {
        railway: (JSON.parse(files["data/railway.json"]!) as { doc: Network }).doc,
        streets: (JSON.parse(files["data/street-lines.json"]!) as { doc: { lines: SavedStreetLine[] } }).doc
          .lines,
      };
    },
    known: {
      streetLegsRouted: "B1, B7, W1 and N1 have legs that could not be routed (saved with routing errors)",
    },
  },
  {
    name: "sample regional railway",
    load: sample("regional_rail", [7, 50.9]),
  },
  {
    name: "sample metro",
    load: sample("metro", [7, 50.9]),
  },
];

/** Flat ground: the checks are about where vehicles are drawn, not about gradients. */
const flat = async (points: LonLat[]) => points.map(() => 0);

beforeAll(async () => {
  await railDesign.default({ module_or_path: wasmFile("rail-design", "rail_design_wasm_bg.wasm") });
  await railSim.default({ module_or_path: wasmFile("rail-sim", "rail_sim_wasm_bg.wasm") });
});

describe.each(PROJECTS)("$name", (project) => {
  let railway: Network;
  let streets: SavedStreetLine[];
  let view: RailView;
  /** Every topology section on the map (plain line, station tracks, switch legs), where the engine places trains. */
  let trackPaths: PathIndex;
  /** The topology sections and the drawn tracks (the Tracks layer). */
  let drawnTracks: PathIndex;
  let rail: RailReplay;
  let topology: string;
  let trains: TrainOfLine[];
  let replay: Replay;
  /** The vehicles as planned (no test run yet): every street trip with the expected traffic. */
  let planned: Replay;
  const isRail = (line: number) => line < rail.lines.length;

  beforeAll(async () => {
    ({ railway, streets } = await project.load());
    const engine = await loadRailEngine();
    try {
      view = engine.build(railway, null);
    } finally {
      engine.dispose();
    }
    const drawn = await buildDrawnNetwork(railway, loadRailEngine, flat);
    if (typeof drawn === "string") throw new Error(`the project cannot be tested: ${drawn}`);
    topology = drawn.topology;
    trains = (JSON.parse(drawn.lines) as { service_lines: TrainOfLine[] }).service_lines;
    const runner = new railSim.CapacityRunner(drawn.topology, drawn.lines);
    const params = { from_s: 7 * 3600, to_s: 9 * 3600 };
    try {
      rail = JSON.parse(runner.replay(JSON.stringify(params), REPLAY_FRAME_S)) as RailReplay;
    } finally {
      runner.free();
    }
    const locate = topologyLocator(drawn.topology)!;
    const sections = (JSON.parse(drawn.topology) as { sections: { id: string; length_m: number }[] })
      .sections;
    const sectionLines = sections.map((sec) => {
      const pts: LonLat[] = [];
      for (let a = 0; a < sec.length_m; a += 2) pts.push(locate(sec.id, a)!);
      pts.push(locate(sec.id, sec.length_m)!);
      return pts;
    });
    trackPaths = new PathIndex(sectionLines);
    // The drawn tracks too: a service line may run along the drawn centre line of a double track.
    drawnTracks = new PathIndex([
      ...sectionLines,
      ...view.layers.tracks.features
        .filter((f) => f.geometry.type === "LineString")
        .map((f) => (f.geometry as unknown as { coordinates: LonLat[] }).coordinates),
    ]);
    const colors = Object.fromEntries((railway.lines ?? []).map((l) => [l.id, l.color]));
    replay = systemReplay(
      { replay: rail, locate, colors },
      streets.map((line, index) => ({ line, index, color: line.color ?? "#64748b" })),
      { ...STREET_RUN_DEFAULTS, ...params },
    )!;
    planned = systemReplay(
      { replay: rail, locate, colors },
      streets.map((line, index) => ({ line, index, color: line.color ?? "#64748b" })),
      { ...STREET_RUN_DEFAULTS, ...params },
      { planned: true },
    )!;
  }, 120_000);

  /** Purpose: run a check, as an expected failure while the project lists it as a known bug. */
  const check = (id: Check, title: string, body: () => void) => {
    const reason = project.known?.[id];
    // A check over a whole simulated run took 14 to 20 s on CI runners, at the 20 s limit.
    if (reason) it.fails(`${title} (known bug: ${reason})`, body, 120_000);
    else it(title, body, 120_000);
  };

  /** Purpose: a street line's route: its legs as routed, and the way from each stop's bay onto the road. */
  const routes = new Map<string, PathIndex | null>();
  const routeOf = (name: string): PathIndex | null => {
    if (!routes.has(name)) routes.set(name, buildRoute(name));
    return routes.get(name)!;
  };
  const buildRoute = (name: string): PathIndex | null => {
    const line = streets.find((l) => l.name === name);
    if (!line) return null;
    const v = line.view;
    const bays = v.legs.flatMap((g) => {
      const [from, to] = [v.points.find((p) => p.id === g.from), v.points.find((p) => p.id === g.to)];
      const ends: LonLat[][] = [];
      if (from && g.coords.length) ends.push([from.lonlat, g.coords[0]!]);
      if (to && g.coords.length) ends.push([g.coords.at(-1)!, to.lonlat]);
      return ends;
    });
    // Its depot runs, and the way between where its vehicles park and the ends of those runs.
    const depotRuns = (v.depot_trips ?? []).filter((d) => d.status !== "error").map((d) => d.coords);
    const park = v.depot ? [v.depot] : [];
    const yard = depotRuns.flatMap((c) =>
      park.flatMap((p) => [
        [p, c[0]!],
        [c.at(-1)!, p],
      ]),
    );
    return new PathIndex([...v.legs.map((g) => g.coords), ...bays, ...depotRuns, ...yard]);
  };

  it("has trains (and buses where the project has them) to check", () => {
    expect(replay.vehicles.some((v) => isRail(v.line))).toBe(true);
    if (streets.length) expect(replay.vehicles.some((v) => !isRail(v.line))).toBe(true);
  });

  check("runsWholePeriod", "runs the whole morning peak without the rail engine stopping it", () => {
    expect(rail.stopped ?? null).toBeNull();
  });

  check(
    "serviceLinesFollowTrack",
    "draws rail service lines along the track, through curves and switches",
    () => {
      const lines = pinnedFeatures(
        { railway, streetLines: [], pluginLines: {}, setups: [], junctions: [], regions: [] },
        view,
      ).serviceLines;
      expect(lines.length).toBeGreaterThan(0);
      const stations = view.stations.map((st) => st.lonlat as LonLat);
      const away: string[] = [];
      for (const f of lines) {
        const coords = (f.geometry as { coordinates: LonLat[] }).coordinates;
        // Points every 10 m along the drawn line, not only its corners.
        outer: for (let i = 1; i < coords.length; i++) {
          const [a, b] = [coords[i - 1]!, coords[i]!];
          const n = Math.max(1, Math.ceil(metres(a, b) / 10));
          for (let k = 0; k <= n; k++) {
            const p: LonLat = [a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n];
            const d = drawnTracks.distance(p, 200);
            // A line ends at its stations' markers, which sit between the station's tracks.
            if (d > DEFAULT_LIMITS.offPathM && !stations.some((st) => metres(st, p) < 30)) {
              const where = p.map((x) => x.toFixed(5)).join(", ");
              const far = d === Infinity ? "over 200" : d.toFixed(0);
              away.push(`line ${String(f.properties.color)} at ${where}: ${far} m from the track`);
              break outer;
            }
          }
        }
      }
      expect(away, away.slice(0, 10).join("\n")).toEqual([]);
    },
  );

  check("streetLegsRouted", "draws street lines along routed streets, not straight between stops", () => {
    const straight = streets.flatMap((l) =>
      l.view.legs
        .filter((g) => g.status === "error" || g.coords.length < 2)
        .map((g) => `${l.name} leg ${g.index}: ${g.message ?? "no route"}`),
    );
    expect(straight, straight.slice(0, 10).join("\n")).toEqual([]);
  });

  check(
    "railEngine",
    "keeps trains on the track, within its speed limits, without jumps or collisions (rail engine)",
    () => {
      const ps = railReplayProblems(rail, topology, trains);
      expect(ps, describeProblems(ps)).toEqual([]);
    },
  );

  check("trainsOnTrack", "shows trains on their track on the map, also between frames", () => {
    const ps = offPath(replay, (line) => (isRail(line) ? trackPaths : null), {
      ...DEFAULT_LIMITS,
      offPathM: 3,
    });
    expect(ps, describeProblems(ps)).toEqual([]);
  });

  check("busesOnRoute", "shows buses on their route on the map, also between frames", () => {
    const ps = offPath(replay, (line) => (isRail(line) ? null : routeOf(replay.lines[line]!.name)), {
      ...DEFAULT_LIMITS,
      offPathM: 8,
    });
    expect(ps, describeProblems(ps)).toEqual([]);
  });

  check("noJumps", "never shows a vehicle jumping further than its speed carries it", () => {
    // Fastest speeds, used when a vehicle stands at both frames and ran a short leg between them.
    const top = Math.max(...trains.map((t) => t.vehicle.top_speed_kmh));
    const maxSpeedKmh: Record<string, number> = { rail: top };
    for (const l of replay.lines) if (l.mode !== "rail") maxSpeedKmh[l.mode] = ROAD_TOP_KMH;
    const ps = jumpsAndSpeeds(replay, { ...DEFAULT_LIMITS, maxSpeedKmh }).filter(
      (p) => p.kind === "teleport",
    );
    expect(ps, describeProblems(ps)).toEqual([]);
  });

  check("speeds", "never shows a train faster than its top speed", () => {
    const top = Math.max(...trains.map((t) => t.vehicle.top_speed_kmh));
    const ps = jumpsAndSpeeds(replay, { ...DEFAULT_LIMITS, maxSpeedKmh: { rail: top } }).filter(
      (p) => p.kind === "tooFast",
    );
    expect(ps, describeProblems(ps)).toEqual([]);
  });

  check("alwaysShown", "never lets a vehicle appear or vanish: each is on the map all along", () => {
    for (const r of [replay, planned]) {
      const ps = appearances(r);
      expect(ps, describeProblems(ps)).toEqual([]);
    }
  });

  check(
    "noJumpsOnMap",
    "never shows a vehicle jumping, also into and out of its depot or parking place",
    () => {
      const top = Math.max(...trains.map((t) => t.vehicle.top_speed_kmh));
      const maxSpeedKmh: Record<string, number> = { rail: top };
      for (const l of replay.lines) if (l.mode !== "rail") maxSpeedKmh[l.mode] = ROAD_TOP_KMH;
      for (const r of [replay, planned]) {
        const ps = mapJumps(r, { ...DEFAULT_LIMITS, maxSpeedKmh });
        expect(ps, describeProblems(ps)).toEqual([]);
      }
    },
  );

  check("noCollisions", "never shows two moving trains on top of each other", () => {
    const ps = collisions(replay, isRail);
    expect(ps, describeProblems(ps)).toEqual([]);
  });
});
