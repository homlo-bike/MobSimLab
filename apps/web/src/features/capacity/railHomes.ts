/**
 * Where every train of the railway stands at the start of the day, with its spares (Homlo: every vehicle can always
 * be found on the map), for the Vehicles and depots map layer.
 *
 * The trains are where the timetable planner stables them overnight: the planner gives each line's trains the
 * storage tracks (and, without them, terminal platforms) they can reach, nearest with room first (crates/rail-plan).
 * The engine plans the whole day and reports each train's place at its start (one frame of the replay). Spares,
 * the line's trains times `mode.spare_share`, stand on storage tracks: first those that already hold the line's
 * trains (the planner reached them), then the other storage tracks, each where no train stands; a spare that finds
 * no room stands with the line's first train and says so.
 */
import { paramValue } from "../costs/params";
import type { Network } from "../railways/types";
import { canBuildAway, loadRailEngineAway } from "../railways/engine";
import { engineLines } from "../railways/serviceLines";
import { buildWithTerrainAway } from "../railways/terrainTiles";
import { buildDrawnNetwork, drawnProblem } from "./drawn";
import { loadWorkerEngine } from "./engine";
import { topologyLocator } from "./place";
import type { EngineLoader, RailReplay } from "./types";
import { engineTrains } from "../railways/lineFleet";

type LonLat = [number, number];

/** A rail vehicle as the map layer shows it. */
export interface RailHome {
  /** Rail line id and name. */
  line: string;
  name: string;
  color: string;
  /** Train number within the line, from 1 (spares after the line's trains). */
  vehicle: number;
  at: LonLat;
  heading: number;
  spare: boolean;
  /** "capacity" when a spare found no room on a storage track. */
  problem: "capacity" | null;
}

/** Room left at each end of a storage track and between stabled trains, m (rail-plan `stop_margin_m`, gap). */
const MARGIN_M = 5;
const GAP_M = 10;

interface Section {
  id: string;
  length_m: number;
}

interface ServiceLine {
  id: string;
  name: string;
  color?: string;
  mode: string;
  units?: number;
  vehicle?: { length_m?: number } | null;
}

/** Purpose: degrees clockwise from north from `a` to `b`. */
function bearing(a: LonLat, b: LonLat): number {
  const k = Math.cos((a[1] * Math.PI) / 180);
  return ((Math.atan2((b[0] - a[0]) * k, b[1] - a[1]) * 180) / Math.PI + 360) % 360;
}

/**
 * Purpose: every train at its start-of-day place and the line's spares on storage tracks (see the module
 * documentation).
 * Inputs: the one-frame replay of the whole day, the topology (JSON text) and its locator, the service lines
 * (JSON text, `service_lines`), the ids of the drawn storage tracks, the project values.
 * Output: one entry per train and spare.
 */
export function railHomes(
  replay: RailReplay,
  topology: string,
  locate: (section: string, along: number) => LonLat | null,
  linesJson: string,
  storage: readonly string[],
  prefs: Readonly<Record<string, number>> | undefined,
): RailHome[] {
  const lines = (JSON.parse(linesJson) as { service_lines: ServiceLine[] }).service_lines;
  const sections = (JSON.parse(topology) as { sections: Section[] }).sections;
  const isStorage = (sec: string) => storage.some((t) => sec.startsWith(`t${t}.`));
  const place = (sec: string, along: number) => {
    const at = locate(sec, along);
    if (!at) return null;
    const ahead = locate(sec, along + 5) ?? at;
    const back = locate(sec, Math.max(0, along - 5)) ?? at;
    return { at, heading: bearing(back, ahead) };
  };
  // A mixed fleet: room for its longest train.
  const lengthOf = (l: ServiceLine | undefined) =>
    (l ? engineTrains(l).longestM : null) ?? (l?.vehicle?.length_m ?? 30) * Math.max(1, l?.units ?? 1);
  // Occupied stretches of each section: [from, to] m.
  const busy = new Map<string, [number, number][]>();
  const out: RailHome[] = [];
  const count = new Map<string, number>();
  const firstAt = new Map<string, { at: LonLat; heading: number }>();
  const holds = new Map<string, Map<string, number>>();
  for (const t of replay.trains) {
    const [id] = replay.lines[t.line] ?? [];
    if (id === undefined || t.s.length < 3 || t.s[0]! < 0) continue;
    const line = lines.find((l) => l.id === id);
    const [sec, along] = [replay.tracks[t.s[0]!]?.[0], t.s[1]!];
    if (!sec) continue;
    const p = place(sec, along);
    if (!p) continue;
    const n = (count.get(id) ?? 0) + 1;
    count.set(id, n);
    if (!firstAt.has(id)) firstAt.set(id, p);
    const len = lengthOf(line);
    busy.set(sec, [...(busy.get(sec) ?? []), [along - len / 2 - GAP_M / 2, along + len / 2 + GAP_M / 2]]);
    if (isStorage(sec)) {
      const m = holds.get(id) ?? new Map<string, number>();
      m.set(sec, (m.get(sec) ?? 0) + 1);
      holds.set(id, m);
    }
    out.push({
      line: id,
      name: line?.name ?? id,
      color: line?.color ?? "#64748b",
      vehicle: n,
      ...p,
      spare: false,
      problem: null,
    });
  }
  // Spares, line by line in the order of the line list.
  const storageSections = sections.filter((s) => isStorage(s.id));
  for (const line of lines) {
    const trains = count.get(line.id) ?? 0;
    if (!trains) continue;
    const share = paramValue("mode.spare_share", line.mode, prefs)[1];
    const spares = Math.ceil(trains * (1 + share) - 1e-9) - trains;
    const len = lengthOf(line);
    const mine = holds.get(line.id) ?? new Map<string, number>();
    const order = [...storageSections].sort(
      (a, b) => (mine.get(b.id) ?? 0) - (mine.get(a.id) ?? 0) || a.id.localeCompare(b.id),
    );
    for (let k = 1; k <= spares; k++) {
      let spot: { at: LonLat; heading: number } | null = null;
      for (const sec of order) {
        const taken = (busy.get(sec.id) ?? []).sort((a, b) => a[0] - b[0]);
        // The first free stretch long enough, from the track's start.
        let from = MARGIN_M;
        for (const [a, b] of taken) {
          if (a - from >= len) break;
          from = Math.max(from, b);
        }
        if (from + len > sec.length_m - MARGIN_M) continue;
        const mid = from + len / 2;
        spot = place(sec.id, mid);
        if (!spot) continue;
        busy.set(sec.id, [...taken, [from, from + len + GAP_M]]);
        break;
      }
      const problem = spot ? null : ("capacity" as const);
      const p = spot ?? firstAt.get(line.id);
      if (!p) continue;
      out.push({
        line: line.id,
        name: line.name,
        color: line.color ?? "#64748b",
        vehicle: trains + k,
        ...p,
        spare: true,
        problem,
      });
    }
  }
  return out;
}

/** Heights of flat ground: only positions are needed. */
const flat = async (pts: readonly unknown[]) => pts.map(() => 0);

/**
 * Purpose: the railway built on flat ground in a Web Worker, with its topology and service lines, as
 * `buildDrawnNetwork` gives them without a calendar. Built on the page, it held every edit of a large railway for a
 * second or more (Syria, 17 Dec: the page froze 1.5 s after each change in the rail editor).
 * Output: the topology and lines, or a problem when there is nothing to plan.
 * Side effects: starts and ends a worker.
 */
async function flatAway(
  railway: Network,
  prefs: Readonly<Record<string, number>> | undefined,
): Promise<{ topology: string; lines: string } | string> {
  const problem = drawnProblem(railway);
  if (problem) return problem;
  const engine = await loadRailEngineAway();
  try {
    const { view } = await buildWithTerrainAway(engine, railway, flat);
    if (view.counts.errors > 0) return "errors";
    const topology = await engine.topology();
    return {
      topology,
      lines: JSON.stringify({ service_lines: engineLines(railway, railway.lines ?? [], prefs) }),
    };
  } finally {
    engine.dispose();
  }
}

/**
 * Purpose: the rail vehicles' homes for a railway: the network built on flat ground (only positions are needed), the
 * whole day planned, and each train's place at its start.
 * Inputs: the railway, the project values, the engine loader. Output: the homes, or [] when the railway has no
 * service the engine can plan.
 * Side effects: starts and disposes an engine.
 */
export async function loadRailHomes(
  railway: Network | null | undefined,
  prefs: Readonly<Record<string, number>> | undefined,
  loadEngine: EngineLoader = loadWorkerEngine,
): Promise<RailHome[]> {
  if (!railway?.lines?.length) return [];
  const built = canBuildAway()
    ? await flatAway(railway, prefs)
    : await buildDrawnNetwork(railway, undefined, flat, prefs);
  if (typeof built === "string") return [];
  const locate = topologyLocator(built.topology);
  if (!locate) return [];
  const engine = await loadEngine({ topology: built.topology, lines: built.lines });
  try {
    // One frame at the start of the day: the planner's overnight places.
    const replay = await engine.replay({ from_s: 0, to_s: 27 * 3600 }, 1e7);
    const storage = railway.tracks.filter((t) => t.use === "storage").map((t) => String(t.id));
    return railHomes(replay, built.topology, locate, built.lines, storage, prefs ?? undefined);
  } catch {
    return [];
  } finally {
    engine.dispose();
  }
}
