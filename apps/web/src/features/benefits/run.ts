/**
 * Runs the steps of the benefit estimate that need the journey planner (ADR-0040): travel times between
 * stations in every scenario, then what each station's zone reaches.
 */
import type { ReachEngine, ReachLoader, Timetable } from "../journey-planner/types";
import type { Estimate as CostEstimate } from "../costs/model";
import { isConstruction } from "../costs/model";
import type { Triple } from "./params";
import {
  access,
  DEPARTURES_S,
  matrix,
  matrixRow,
  type Prepared,
  type ReachFn,
  scenarios,
  scenarioTimetable,
  type Spending,
  type ZoneAccess,
} from "./model";

/** Purpose: what every zone reaches in every scenario (whole network, none, without each line and mode). */
export async function accessByScenario(
  P: Prepared,
  tt: Timetable,
  load: ReachLoader,
  prefs: Record<string, number> | undefined,
): Promise<Map<string, ZoneAccess[]>> {
  const out = new Map<string, ZoneAccess[]>();
  const stopsOf = P.zones.map((z) => P.net.stations.find((s) => s.id === z.id)?.stopIds ?? []);
  for (const s of scenarios(P.net)) {
    // One scenario at a time, letting the page answer in between: a network with hundreds of stops
    // takes about a second per scenario (the Tables tab froze on the Damascus network, bug 21).
    await new Promise<void>((r) => setTimeout(r, 0));
    const part = scenarioTimetable(tt, s);
    if (!part) {
      out.set(s.key, access(P.zones, matrix(P.zones, stopsOf, null, P.walk), prefs));
      continue;
    }
    const engine = await load(part, {});
    try {
      const m: number[][] = [];
      const many = engine.reachMany && engine.stopIds ? engine.reachMany.bind(engine) : null;
      const index = new Map<string, number>();
      if (many) (await engine.stopIds!()).forEach((id, k) => index.set(id, k));
      const reach = many ? null : reachFn(engine);
      // Row by row, letting the page answer every ~50 ms: a scenario of a city-wide network takes seconds.
      let since = performance.now();
      for (let i = 0; i < P.zones.length; i++) {
        // An engine in a worker answers a zone's departures in one go; the row is then worked out from them.
        const asked = many ? timesFn(index, DEPARTURES_S, await many(P.zones[i]!.at, DEPARTURES_S)) : reach;
        m.push(matrixRow(i, P.zones, stopsOf, asked, P.walk));
        if (performance.now() - since > 50) {
          await new Promise<void>((r) => setTimeout(r, 0));
          since = performance.now();
        }
      }
      out.set(s.key, access(P.zones, m, prefs));
    } finally {
      engine.dispose();
    }
  }
  return out;
}

/**
 * Purpose: the reach answers of a compiled timetable as lookups by stop id. With `reachTimes` the stop ids are
 * read once and each answer is a list of numbers, not JSON with every stop id (much faster for many questions).
 */
function reachFn(engine: ReachEngine): ReachFn {
  const ids = engine.reachTimes && engine.stopIds ? engine.stopIds() : null;
  if (engine.reachTimes && Array.isArray(ids)) {
    const index = new Map<string, number>();
    ids.forEach((id, k) => index.set(id, k));
    const times = engine.reachTimes.bind(engine);
    return (from, t0) => lookup(index, times(from, t0));
  }
  return (from, t0) => {
    const r = engine.reach(from, t0);
    return new Map(r.stop_ids.map((id, i) => [id, r.arrive_s[i] ?? null]));
  };
}

/** Purpose: one reach answer (seconds per stop, -1 where it cannot be reached) as a lookup by stop id. */
function lookup(index: Map<string, number>, r: Float64Array): ReturnType<ReachFn> {
  return {
    get: (id) => {
      const k = index.get(id);
      if (k === undefined) return undefined;
      const a = r[k]!;
      return a < 0 ? null : a;
    },
  };
}

/** Purpose: the answers already fetched for one zone (one per departure time) as a `ReachFn`. */
function timesFn(index: Map<string, number>, t0s: readonly number[], answers: Float64Array[]): ReachFn {
  return (_from, t0) => lookup(index, answers[t0s.indexOf(t0)]!);
}

type Group = keyof Spending;

/** Purpose: which spending group a cost category belongs to. */
export function groupOf(category: string): Group {
  if (!isConstruction(category as never)) return "operating";
  if (category === "vehicles") return "vehicles";
  if (category === "land") return "land";
  if (category === "systems" || category === "switches") return "systems";
  return "civil";
}

/**
 * Purpose: construction and operating spending per line from the cost tables, split into civil works,
 * systems, vehicles and operation. Items of one line count for it; items shared by a mode go to its lines by
 * vehicle-km, as in the cost tables, or to `:<mode>` when no line of the mode runs.
 */
export function spendingFrom(e: CostEstimate | null): Map<string, Spending> {
  const out = new Map<string, Spending>();
  if (!e) return out;
  const z = (): Triple => [0, 0, 0];
  const add = (id: string, g: Group, t: Triple, k: number) => {
    const row = out.get(id) ?? { civil: z(), systems: z(), vehicles: z(), operating: z() };
    const was = row[g] ?? z();
    row[g] = [was[0] + t[0] * k, was[1] + t[1] * k, was[2] + t[2] * k];
    out.set(id, row);
  };
  for (const x of e.items) {
    const g: Group = x.lognormal ? "contingency" : groupOf(x.category);
    if (x.line) {
      add(x.line, g, x.amount, 1);
      continue;
    }
    const users = e.lines.filter((l) => l.mode === x.mode && l.kmPerYear > 0);
    const total = users.reduce((s, l) => s + l.kmPerYear, 0);
    if (!total) add(`:${x.mode}`, g, x.amount, 1);
    else for (const l of users) add(l.id, g, x.amount, l.kmPerYear / total);
  }
  return out;
}
