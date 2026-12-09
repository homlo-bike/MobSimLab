/**
 * The GIS tab's signal corridors for an agent (#282): read the project's corridors with their plans (one common
 * cycle by Webster's formula, the green splits, the offsets of the green wave and its bands each way), and make,
 * change or remove a corridor. A corridor's junctions are picked as in the street setup: the junction nearest
 * each point, with its streets (lanes and cars coming in) from the street layout with the project's setups.
 */
import type { SavedStreetLine } from "../features/street-lines/saved";
import type { LonLat } from "../features/street-lines/types";
import type { StreetSetup } from "../features/street-setup/types";
import { planOf, waveLine, waveSpeed } from "../features/signal-plan/compute";
import { approachesOf } from "../features/signal-plan/inputs";
import type { CorridorPlan } from "../features/signal-plan/plan";
import type { CorridorJunction, SignalCorridor, SignalCorridorsDoc } from "../features/signal-plan/types";
import type { PreferencesDoc } from "../workspace/preferences";
import { load, nearestJunction, type StreetTileSource, tilesOf } from "./streetLayout";

/** Most junctions of one corridor an agent sets. */
export const MAX_CORRIDOR_JUNCTIONS = 30;

/** What an agent asks of the corridors. */
export type CorridorAsk =
  | { action: "read"; corridor?: string }
  | {
      action: "set";
      /** Absent: a new corridor (it needs its junctions). */
      corridor?: string;
      name?: string;
      /** Points at the junctions, in order along the street. */
      junctions?: LonLat[];
      wave?: "cars" | "line";
      speed_kmh?: number | null;
      line?: string | null;
      weight_a?: number;
      on?: boolean;
    }
  | { action: "remove"; corridor: string };

/** A corridor as the agent reads it: what is kept, and its plan. */
export interface CorridorRead {
  id: string;
  name: string;
  on: boolean;
  wave: "cars" | "line";
  speed_kmh: number;
  line: string | null;
  weight_a: number;
  junctions: { nodes: number[]; at: LonLat; name: string | null; streets_coming_in: number }[];
  plan:
    | (Omit<CorridorPlan, "junctions"> & {
        junctions: (CorridorPlan["junctions"][number] & { name: string | null })[];
      })
    | null;
  notes: string[];
}

export interface CorridorDone {
  /** The document to save; null for a read. */
  doc: SignalCorridorsDoc | null;
  corridors: CorridorRead[];
}

const round = (v: number, d = 1) => Math.round(v * 10 ** d) / 10 ** d;

function find(cs: readonly SignalCorridor[], key: string): number {
  let at = cs.findIndex((c) => c.id === key);
  if (at < 0) {
    const named = cs.flatMap((c, i) => (c.name.trim().toLowerCase() === key.trim().toLowerCase() ? [i] : []));
    if (named.length === 1) at = named[0]!;
  }
  if (at < 0)
    throw new Error(
      `no corridor ${key}; the project's corridors: ${cs.map((c) => `${c.id} (${c.name})`).join(", ") || "none"}`,
    );
  return at;
}

/** Purpose: a corridor with its plan as the corridor panel shows it. */
function readOne(
  c: SignalCorridor,
  lines: readonly SavedStreetLine[],
  prefs: PreferencesDoc | null,
): CorridorRead {
  const values = prefs?.values;
  const notes: string[] = [];
  const missing = c.junctions.filter((j) => !j.approaches.length).length;
  if (missing)
    notes.push(
      `${missing} junction(s) have no streets coming in drawn yet; their timing uses the corridor street only`,
    );
  if (c.wave === "line" && !waveLine(c, lines))
    notes.push(`the street line ${c.line ?? ""} is gone; the wave follows cars`);
  const p = planOf(c, lines, values);
  return {
    id: c.id,
    name: c.name,
    on: c.on,
    wave: c.wave,
    speed_kmh: round(waveSpeed(c, values)),
    line: c.line ?? null,
    weight_a: c.weight_a,
    junctions: c.junctions.map((j) => ({
      nodes: j.nodes,
      at: j.lonlat,
      name: j.name ?? null,
      streets_coming_in: j.approaches.filter((a) => a.lanes > 0).length,
    })),
    plan: p && {
      ...p,
      cycle_s: round(p.cycle_s),
      junctions: p.junctions.map((j, i) => ({
        ...j,
        name: c.junctions[i]?.name ?? null,
        y_main: round(j.y_main, 3),
        y_cross: round(j.y_cross, 3),
        own_cycle_s: round(j.own_cycle_s),
        main_green_s: round(j.main_green_s),
        cross_green_s: round(j.cross_green_s),
        offset_s: round(j.offset_s),
      })),
      at_m: p.at_m.map((v) => Math.round(v)),
      travel_a_s: p.travel_a_s.map((v) => round(v)),
      travel_b_s: p.travel_b_s.map((v) => round(v)),
      band_a_s: round(p.band_a_s),
      band_b_s: round(p.band_b_s),
    },
    notes,
  };
}

/** Purpose: the corridor junctions at points, with their streets as the street setup draws them. */
async function junctionsAt(
  points: readonly LonLat[],
  setups: readonly StreetSetup[],
  side: "right" | "left",
  api: StreetTileSource,
): Promise<CorridorJunction[]> {
  if (points.length < 2 || points.length > MAX_CORRIDOR_JUNCTIONS)
    throw new Error(`a corridor has 2 to ${MAX_CORRIDOR_JUNCTIONS} junctions`);
  const pad = 0.002;
  const box: [number, number, number, number] = [
    Math.min(...points.map((p) => p[0])) - pad,
    Math.min(...points.map((p) => p[1])) - pad,
    Math.max(...points.map((p) => p[0])) + pad,
    Math.max(...points.map((p) => p[1])) + pad,
  ];
  const l = await load(tilesOf(box), setups, side, api);
  const out: CorridorJunction[] = [];
  for (const [i, p] of points.entries()) {
    let j;
    try {
      j = nearestJunction(l, p);
    } catch (e) {
      throw new Error(`junction ${i + 1}: ${e instanceof Error ? e.message : String(e)}`, { cause: e });
    }
    if (out.some((o) => o.nodes.some((n) => j.nodes.includes(n))))
      throw new Error(`junction ${i + 1} is the same junction as an earlier one`);
    const names = [...new Set(j.ways.map((w) => l.infos.get(w)?.name ?? "").filter(Boolean))];
    const ring = j.ring;
    let x = 0;
    let y = 0;
    for (let k = 0; k + 1 < ring.length; k += 2) {
      x += ring[k]!;
      y += ring[k + 1]!;
    }
    const n = Math.max(1, ring.length / 2);
    out.push({
      nodes: j.nodes,
      lonlat: [round(x / n, 7), round(y / n, 7)],
      ...(names.length ? { name: names.slice(0, 3).join(" / ") } : {}),
      approaches: l.geometry ? approachesOf(j, l.geometry, l.infos, setups) : [],
    });
  }
  return out;
}

/**
 * Purpose: carry out an agent's corridor step. Output: the corridors document to save (null for a read) and the
 * corridors as they are now with their plans. Throws with a message for the agent.
 */
export async function corridorChange(
  saved: SignalCorridorsDoc | null,
  lines: readonly SavedStreetLine[],
  setups: readonly StreetSetup[],
  prefs: PreferencesDoc | null,
  side: "right" | "left",
  api: StreetTileSource,
  ask: CorridorAsk,
): Promise<CorridorDone> {
  const cs = [...(saved?.corridors ?? [])];
  if (ask.action === "read") {
    const pick = ask.corridor ? [cs[find(cs, ask.corridor)]!] : cs;
    return { doc: null, corridors: pick.map((c) => readOne(c, lines, prefs)) };
  }
  if (ask.action === "remove") {
    cs.splice(find(cs, ask.corridor), 1);
    return { doc: { corridors: cs }, corridors: [] };
  }
  const at = ask.corridor ? find(cs, ask.corridor) : -1;
  if (at < 0 && !ask.junctions) throw new Error("a new corridor needs its junctions");
  let c: SignalCorridor =
    at >= 0
      ? cs[at]!
      : {
          id: `c${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
          name: `Corridor ${cs.length + 1}`,
          junctions: [],
          wave: "cars",
          weight_a: 0.5,
          on: true,
        };
  if (ask.name !== undefined) c = { ...c, name: ask.name.trim() || c.name };
  if (ask.junctions) c = { ...c, junctions: await junctionsAt(ask.junctions, setups, side, api) };
  if (ask.wave !== undefined) c = { ...c, wave: ask.wave };
  if (ask.speed_kmh !== undefined) {
    if (ask.speed_kmh !== null && !(ask.speed_kmh >= 10 && ask.speed_kmh <= 120))
      throw new Error("speed_kmh is 10 to 120");
    c = { ...c, speed_kmh: ask.speed_kmh ?? undefined };
    if (ask.speed_kmh === null) delete c.speed_kmh;
  }
  if (ask.line !== undefined) {
    if (ask.line !== null && !waveLine({ line: ask.line }, lines))
      throw new Error(
        `no street line ${ask.line}; the project's street lines: ${lines.map((l) => `${l.id ?? ""} (${l.name})`).join(", ") || "none"}`,
      );
    c = { ...c, line: ask.line ?? undefined };
    if (ask.line === null) delete c.line;
  }
  if (c.wave === "line" && !c.line) throw new Error("a wave that follows a line needs the line");
  if (ask.weight_a !== undefined) {
    if (!(ask.weight_a >= 0 && ask.weight_a <= 1)) throw new Error("weight_a is 0 to 1");
    c = { ...c, weight_a: ask.weight_a };
  }
  if (ask.on !== undefined) c = { ...c, on: ask.on };
  if (at >= 0) cs[at] = c;
  else cs.push(c);
  return { doc: { corridors: cs }, corridors: [readOne(c, lines, prefs)] };
}
