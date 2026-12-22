/**
 * Which catalogue trains fit a service line's railway, and why the others do not (vehicle picker of Service
 * lines). The same interface parameters a route compatibility check compares (EU RINF/ERATV, UK RIS-8270-RST):
 * track gauge, power supply system and platform length. Pure and fast: it runs on every edit of the line.
 */
import type { AccessRules } from "./platformAccess";
import { lineAccess } from "./platformAccess";
import type {
  CatalogueTrain,
  ModeParams,
  Network,
  RailMode,
  RailView,
  ServiceLine,
  StationView,
  Track,
} from "./types";

/** Why a train does not fit the line. */
export type FitReason =
  /** Longer than the shortest platform of the line's stops (with the line's units coupled). */
  | { kind: "length"; station: string; platform_m: number; needed_m: number }
  /** Built for another track gauge. */
  | { kind: "gauge"; train_mm: number; line_mm: number[] }
  /** Runs only under a wire or on a conductor rail, and some of the line's track has neither. */
  | { kind: "unpowered" }
  /** Takes none of the line's power supply systems. */
  | { kind: "supply"; train: string[]; line: string[] };

/** A train and why it does not fit (empty: it fits). `unchecked`: what the catalogue does not say. */
export interface TrainFit {
  train: CatalogueTrain;
  reasons: FitReason[];
  unchecked: ("gauge" | "supply")[];
}

/** The railway a line runs on: its gauges and power systems. */
export interface LineInfra {
  /** Track gauges along it, mm (a train must fit every one). */
  gauges: number[];
  /**
   * Supply systems of its electrified track (`ocl-25kv-50hz`, `third-rail-750v-dc`); a bare `ocl` or
   * `third-rail` where the kind is known but not the voltage.
   */
  systems: string[];
  /** Some or all of its track has neither a wire nor a conductor rail. */
  unpowered: boolean;
}

/** Purpose: the modes of a line's stations (the network's when it has none). */
function lineModes(doc: Network, line: ServiceLine): Set<RailMode> {
  const modes = new Set<RailMode>();
  for (const id of line.stations) {
    const s = doc.stations.find((x) => x.id === id);
    if (s) modes.add(s.mode ?? doc.mode);
  }
  if (!modes.size) modes.add(doc.mode);
  return modes;
}

function thirdRailSystem(sys: string): boolean {
  return sys.startsWith("third-rail") || sys.startsWith("fourth-rail");
}

/** Purpose: the supply system of a track, as the engine works it out (`RailDesign::overhead`/`third_rail`). */
function trackSystem(t: Track, p: ModeParams): string | null {
  const sys = String(p.electrification ?? "none");
  const third = t.power === "third_rail" || (t.power === "auto" && thirdRailSystem(sys));
  const overhead = t.power === "overhead" || (t.power === "auto" && !thirdRailSystem(sys) && sys !== "none");
  if (third) return thirdRailSystem(sys) ? sys : "third-rail";
  if (overhead) return sys.startsWith("ocl") ? sys : "ocl";
  return null;
}

/** Purpose: whether trains can run on a track: not storage, not an abandoned railway. */
function running(t: Track): boolean {
  return t.use !== "storage" && t.existing_track !== "abandoned";
}

/**
 * Purpose: the tracks a line runs on: the shortest way along the running tracks from each stop to the next
 * (Dijkstra over stations, switches and free ends, as `lineRoutes.ts` draws an unpublished line), weighed by
 * the built track lengths. Null when no two stops are joined by track.
 */
export function lineTracks(
  doc: Network,
  line: ServiceLine,
  lengths: ReadonlyMap<number, number>,
): Track[] | null {
  const stops = line.stations.filter((id) => doc.stations.some((s) => s.id === id));
  if (stops.length < 2) return null;
  const edges = new Map<string, { to: string; track: number; length: number }[]>();
  const link = (a: string, b: string, track: number, length: number) => {
    edges.set(a, [...(edges.get(a) ?? []), { to: b, track, length }]);
    edges.set(b, [...(edges.get(b) ?? []), { to: a, track, length }]);
  };
  const node = (a: Track["start"] | null, track: number, end: string) =>
    a?.type === "station" ? `s${a.station}` : a?.type === "switch" ? `w${a.switch}` : `f${track}${end}`;
  const byId = new Map<number, Track>();
  for (const t of doc.tracks) {
    if (!running(t)) continue;
    byId.set(t.id, t);
    const total = Math.max(lengths.get(t.id) ?? 1, 1e-3);
    const cuts = (doc.switches ?? [])
      .filter((w) => w.track === t.id && w.s > 0 && w.s < total)
      .sort((x, y) => x.s - y.s);
    let from = node(t.start, t.id, "a");
    let at = 0;
    for (const w of cuts) {
      link(from, `w${w.id}`, t.id, w.s - at);
      from = `w${w.id}`;
      at = w.s;
    }
    link(from, node(t.end, t.id, "b"), t.id, total - at);
  }
  const used = new Set<number>();
  let joined = false;
  for (let i = 0; i + 1 < stops.length; i++) {
    const leg = shortestTracks(edges, `s${stops[i]}`, `s${stops[i + 1]}`);
    if (!leg) continue;
    joined = true;
    for (const id of leg) used.add(id);
  }
  return joined ? [...used].map((id) => byId.get(id)!) : null;
}

/** Purpose: the tracks of the shortest way between two nodes (Dijkstra with a binary heap), or null. */
function shortestTracks(
  edges: ReadonlyMap<string, readonly { to: string; track: number; length: number }[]>,
  from: string,
  to: string,
): number[] | null {
  if (from === to) return [];
  const best = new Map<string, number>([[from, 0]]);
  const via = new Map<string, { from: string; track: number }>();
  const heap: [number, string][] = [[0, from]];
  const push = (x: [number, string]) => {
    heap.push(x);
    for (let i = heap.length - 1; i > 0;) {
      const p = (i - 1) >> 1;
      if (heap[p]![0] <= heap[i]![0]) break;
      [heap[p], heap[i]] = [heap[i]!, heap[p]!];
      i = p;
    }
  };
  const pop = (): [number, string] => {
    const top = heap[0]!;
    const last = heap.pop()!;
    if (heap.length) {
      heap[0] = last;
      for (let i = 0; ;) {
        const [l, r] = [2 * i + 1, 2 * i + 2];
        let m = i;
        if (l < heap.length && heap[l]![0] < heap[m]![0]) m = l;
        if (r < heap.length && heap[r]![0] < heap[m]![0]) m = r;
        if (m === i) break;
        [heap[m], heap[i]] = [heap[i]!, heap[m]!];
        i = m;
      }
    }
    return top;
  };
  while (heap.length) {
    const [d, n] = pop();
    if (d > (best.get(n) ?? Infinity)) continue;
    if (n === to) break;
    for (const e of edges.get(n) ?? []) {
      const nd = d + e.length;
      if (nd < (best.get(e.to) ?? Infinity)) {
        best.set(e.to, nd);
        via.set(e.to, { from: n, track: e.track });
        push([nd, e.to]);
      }
    }
  }
  if (!via.has(to)) return null;
  const out: number[] = [];
  for (let n = to; n !== from;) {
    const v = via.get(n)!;
    out.push(v.track);
    n = v.from;
  }
  return out;
}

/**
 * Purpose: the gauges and power systems of the railway a line runs on: the tracks of its way from stop to stop
 * (`lineTracks`), else the running tracks at its stops, else (no track yet) its stations' modes' design values.
 * Input: `params` gives a mode's design values (`RailView.modes`), undefined when the view has none;
 * `lengths` the built length of each track, m (`RailView.tracks`).
 */
export function lineInfra(
  doc: Network,
  line: ServiceLine,
  params: (mode: RailMode) => ModeParams | undefined,
  lengths: ReadonlyMap<number, number> = new Map(),
): LineInfra {
  const modes = lineModes(doc, line);
  const gauges = new Set<number>();
  const systems = new Set<string>();
  let unpowered = false;
  const stops = new Set(line.stations);
  const atStop = (a: Track["start"] | null) => a?.type === "station" && stops.has(a.station);
  const tracks =
    lineTracks(doc, line, lengths) ??
    doc.tracks.filter((t) => running(t) && (atStop(t.start) || atStop(t.end)));
  let known = false;
  for (const t of tracks) {
    const p = params(t.mode ?? doc.mode);
    if (!p) continue;
    known = true;
    const g = t.osm_source?.gauge_mm ?? p.gauge_mm;
    if (g) gauges.add(g);
    const s = trackSystem(t, p);
    if (s) systems.add(s);
    else unpowered = true;
  }
  if (!tracks.length)
    for (const m of modes) {
      const p = params(m);
      if (!p) continue;
      known = true;
      if (p.gauge_mm) gauges.add(p.gauge_mm);
      const sys = String(p.electrification ?? "none");
      if (sys !== "none") systems.add(sys);
      else unpowered = true;
    }
  // Without any design values nothing is known: no check rather than a wrong one.
  return {
    gauges: [...gauges].sort((a, b) => a - b),
    systems: [...systems].sort(),
    unpowered: known && unpowered,
  };
}

/** The parts of a build `railInfra` reads. */
export type InfraView = Pick<RailView, "modes" | "params" | "tracks">;

/** Purpose: `lineInfra` over a build: its design values per mode (the drawing's own mode's from `params`) and lengths. */
export function railInfra(doc: Network, line: ServiceLine, view: InfraView | null | undefined): LineInfra {
  const params = (m: RailMode) => view?.modes?.[m]?.params ?? (m === doc.mode ? view?.params : undefined);
  const lengths = new Map((view?.tracks ?? []).map((t) => [t.id, t.length_m]));
  return lineInfra(doc, line, params, lengths);
}

/** A supply system id taken apart: `ocl-25kv-50hz` → overhead, 25 000 V, AC 50 Hz. */
interface Supply {
  kind: "ocl" | "third-rail";
  volts: number | null;
  /** "dc", or the AC frequency in Hz ("16.7", "50"). */
  current: string | null;
}

/** Purpose: take a supply system id apart; null for one that is not rail power (trolleybus wire, none). */
export function parseSupply(id: string): Supply | null {
  const kind = id.startsWith("ocl") ? "ocl" : thirdRailSystem(id) ? "third-rail" : null;
  if (!kind) return null;
  const m = /-(\d+)(kv|v)-(dc|[\d-]+hz)/.exec(id);
  if (!m) return { kind, volts: null, current: null };
  const volts = Number(m[1]) * (m[2] === "kv" ? 1000 : 1);
  const current = m[3] === "dc" ? "dc" : m[3]!.replace(/hz$/, "").replace("-", ".");
  return { kind, volts, current };
}

/**
 * Purpose: whether a train that takes `train` supply systems can run on track with supply `line`. The kind
 * (wire or conductor rail) must match; then the voltage and current, where 600 V and 750 V DC count as one
 * (EN 50163: their permanent voltage ranges overlap, and light rail vehicles are commonly built for both).
 */
export function takesSupply(line: string, train: readonly string[]): boolean {
  const want = parseSupply(line);
  if (!want) return true;
  return train.some((id) => {
    const has = parseSupply(id);
    if (!has || has.kind !== want.kind) return false;
    if (want.volts === null || has.volts === null) return true;
    if (want.current !== has.current) return false;
    if (want.volts === has.volts) return true;
    const light = (v: number) => v === 600 || v === 750;
    return want.current === "dc" && light(want.volts) && light(has.volts);
  });
}

/** Gauges that differ by at most this much are the same in service (1520 and 1524 mm). */
const GAUGE_TOLERANCE_MM = 5;

/** Purpose: why a train does not fit the railway's gauge and power supply, and what could not be checked. */
function gaugeAndPower(train: CatalogueTrain, infra: LineInfra): [FitReason[], TrainFit["unchecked"]] {
  const reasons: FitReason[] = [];
  const unchecked: TrainFit["unchecked"] = [];
  const g = train.gauge_mm;
  if (g === undefined || g === null) unchecked.push("gauge");
  else {
    const other = infra.gauges.filter((x) => Math.abs(x - g) > GAUGE_TOLERANCE_MM);
    if (other.length) reasons.push({ kind: "gauge", train_mm: g, line_mm: other });
  }
  // Power: only a train that cannot run without it.
  if (train.electric_only) {
    if (infra.unpowered) reasons.push({ kind: "unpowered" });
    else if (!train.supply?.length) unchecked.push("supply");
    else {
      const missing = infra.systems.filter((s) => !takesSupply(s, train.supply!));
      if (missing.length) reasons.push({ kind: "supply", train: train.supply, line: missing });
    }
  }
  return [reasons, unchecked];
}

/** Purpose: whether a train is for another gauge or power supply than the railway's. */
export function gaugeOrPowerMisfit(train: CatalogueTrain, infra: LineInfra): boolean {
  return gaugeAndPower(train, infra)[0].length > 0;
}

/**
 * Purpose: whether each train fits the line's railway, and why not.
 * Input: the drawing, the line, the trains to judge, the railway (`lineInfra`), the platform rules per mode
 * (`accessRules`) and the built stations (usable platform length of curved or tapered ones).
 * Output: one entry per train, in the given order.
 */
export function trainFits(
  doc: Network,
  line: ServiceLine,
  trains: readonly CatalogueTrain[],
  infra: LineInfra,
  rulesFor: (mode: RailMode) => AccessRules,
  built: readonly StationView[] = [],
): TrainFit[] {
  return trains.map((train) => {
    const [reasons, unchecked] = gaugeAndPower(train, infra);
    // Platform length at the line's stops: the shortest that is too short.
    if (line.stations.length) {
      const short = lineAccess(doc, line, train, rulesFor, built)
        .filter((s) => s.platform_length_m < s.needed_length_m)
        .sort((a, b) => a.platform_length_m - b.platform_length_m)[0];
      if (short)
        reasons.push({
          kind: "length",
          station: short.name,
          platform_m: short.platform_length_m,
          needed_m: short.needed_length_m,
        });
    }
    return { train, reasons, unchecked };
  });
}
