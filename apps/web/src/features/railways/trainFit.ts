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
  /** Of another mode than the line's (only for a train already chosen; the list offers the line's mode). */
  | { kind: "mode"; train: RailMode; line: RailMode }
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
  /** How the train meets each check: fits, works but inconvenient, does not fit, or not checked. */
  checks: Record<CheckId, CheckStatus>;
  /** Why a check is inconvenient (the `warn` ones). */
  notes: FitNote[];
}

/** The checks shown for each train, as icons, in this order. */
export const CHECKS = ["gauge", "power", "length", "step"] as const;
export type CheckId = (typeof CHECKS)[number];
export type CheckStatus = "ok" | "warn" | "bad" | "unknown";

/** Why a train that fits is inconvenient on the line. */
export type FitNote =
  /** Passengers step up (positive) or down into the train at a stop, mm. */
  | { kind: "step"; station: string; step_mm: number }
  /** A boarding aid (ramp, lift, gap filler) is needed at a stop. */
  | { kind: "aid"; station: string }
  /** The train is wider than the platform edge allows at a stop. */
  | { kind: "edge"; station: string }
  /** Built for a neighbouring supply system that the line's falls within (600 and 750 V DC). */
  | { kind: "close"; train: string[]; line: string[] };

/** Purpose: the check an obstacle or a note belongs to. */
export function checkOf(x: FitReason | FitNote): CheckId | null {
  switch (x.kind) {
    case "gauge":
      return "gauge";
    case "unpowered":
    case "supply":
    case "close":
      return "power";
    case "length":
      return "length";
    case "step":
    case "aid":
    case "edge":
      return "step";
    default:
      return null;
  }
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
    const s = (doc.stations ?? []).find((x) => x.id === id);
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
 * A piece of running track between two nodes (stations, switches, free ends), and how it meets each: at a
 * station the platform end, at a turnout the toe side or not, so a train neither reverses within a station nor
 * goes from one leg of a turnout into the other.
 */
interface Piece {
  track: number;
  length: number;
  ends: [{ node: string; role: string }, { node: string; role: string }];
}

/** Purpose: the running track of a drawing as pieces between stations, switches and free ends. */
function pieces(doc: Network, lengths: ReadonlyMap<number, number>): Piece[] {
  const out: Piece[] = [];
  const switches = new Map((doc.switches ?? []).map((w) => [w.id, w]));
  // The role of a piece at a switch: toe side, or one of the other legs.
  const atSwitch = (id: number, side: "before" | "after" | "leg") => {
    const w = switches.get(id);
    if (!w || w.kind !== "turnout") return { node: `w${id}`, role: "any" };
    const toe = w.direction === -1 ? "after" : "before";
    return { node: `w${id}`, role: side === toe ? "toe" : side };
  };
  const end = (a: Track["start"] | null, track: number, e: "a" | "b") =>
    a?.type === "station"
      ? { node: `s${a.station}`, role: `end${a.end}` }
      : a?.type === "switch"
        ? atSwitch(a.switch, "leg")
        : { node: `f${track}${e}`, role: "any" };
  for (const t of doc.tracks ?? []) {
    if (!running(t)) continue;
    const total = lengths.get(t.id);
    // Without a built length (drawn since the last build), every switch on it still splits it.
    const cuts = (doc.switches ?? [])
      .filter((w) => w.track === t.id && w.s > 0 && (total === undefined || w.s < total))
      .sort((x, y) => x.s - y.s);
    let from = end(t.start, t.id, "a");
    let at = 0;
    for (const w of cuts) {
      out.push({ track: t.id, length: w.s - at, ends: [from, atSwitch(w.id, "before")] });
      from = atSwitch(w.id, "after");
      at = w.s;
    }
    out.push({
      track: t.id,
      length: Math.max((total ?? at + 1) - at, 1e-3),
      ends: [from, end(t.end, t.id, "b")],
    });
  }
  return out;
}

/** Purpose: whether a train can go on from one piece into another at a node (roles there). */
function passes(into: string, outOf: string): boolean {
  if (into === "any" || outOf === "any") return true;
  // Through a station: in at one platform end, out at the other.
  if (into.startsWith("end")) return into !== outOf;
  // Through a turnout: to or from its toe.
  return into === "toe" || outOf === "toe";
}

/**
 * Purpose: the tracks a line runs on: the shortest way along the running track from each stop to the next
 * (Dijkstra over the pieces of track, never reversing in a station or between the legs of a turnout), weighed
 * by the built track lengths. A leg no track joins adds the running track at its two stops. Null when the line
 * has fewer than two stops in the drawing.
 */
export function lineTracks(
  doc: Network,
  line: ServiceLine,
  lengths: ReadonlyMap<number, number>,
): Track[] | null {
  const stops = line.stations.filter((id) => (doc.stations ?? []).some((s) => s.id === id));
  if (stops.length < 2) return null;
  const all = pieces(doc, lengths);
  // Pieces by node, with the end (0 or 1) at that node.
  const at = new Map<string, [number, 0 | 1][]>();
  all.forEach((p, i) =>
    p.ends.forEach((e, k) => at.set(e.node, [...(at.get(e.node) ?? []), [i, k as 0 | 1]])),
  );
  const used = new Set<number>();
  for (let i = 0; i + 1 < stops.length; i++) {
    const leg = shortestTracks(all, at, `s${stops[i]}`, `s${stops[i + 1]}`);
    if (leg) for (const id of leg) used.add(id);
    else
      for (const t of doc.tracks ?? [])
        if (
          running(t) &&
          [t.start, t.end].some(
            (a) => a?.type === "station" && (a.station === stops[i] || a.station === stops[i + 1]),
          )
        )
          used.add(t.id);
  }
  const byId = new Map((doc.tracks ?? []).map((t) => [t.id, t]));
  return [...used].map((id) => byId.get(id)!);
}

/**
 * Purpose: the tracks of the shortest way between two nodes, or null. A state is a piece entered at one end;
 * the search leaves it at the other end into the pieces the node there lets it pass into.
 */
function shortestTracks(
  all: readonly Piece[],
  at: ReadonlyMap<string, readonly [number, 0 | 1][]>,
  from: string,
  to: string,
): number[] | null {
  if (from === to) return [];
  // State key: piece index * 2 + the end it was entered at.
  const best = new Map<number, number>();
  const via = new Map<number, number>();
  const heap: [number, number][] = [];
  const push = (x: [number, number]) => {
    heap.push(x);
    for (let i = heap.length - 1; i > 0;) {
      const p = (i - 1) >> 1;
      if (heap[p]![0] <= heap[i]![0]) break;
      [heap[p], heap[i]] = [heap[i]!, heap[p]!];
      i = p;
    }
  };
  const pop = (): [number, number] => {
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
  const enter = (state: number, d: number, prev: number) => {
    if (d < (best.get(state) ?? Infinity)) {
      best.set(state, d);
      if (prev >= 0) via.set(state, prev);
      push([d, state]);
    }
  };
  for (const [i, k] of at.get(from) ?? []) enter(i * 2 + k, all[i]!.length, -1);
  let goal = -1;
  while (heap.length) {
    const [d, state] = pop();
    if (d > (best.get(state) ?? Infinity)) continue;
    const piece = all[state >> 1]!;
    const out = piece.ends[1 - (state & 1)]!;
    if (out.node === to) {
      goal = state;
      break;
    }
    for (const [j, k] of at.get(out.node) ?? []) {
      if (j === state >> 1) continue;
      if (!passes(out.role, all[j]!.ends[k]!.role)) continue;
      enter(j * 2 + k, d + all[j]!.length, state);
    }
  }
  if (goal < 0) return null;
  const tracks: number[] = [];
  for (let s: number | undefined = goal; s !== undefined; s = via.get(s)) tracks.push(all[s >> 1]!.track);
  return tracks;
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
  // A line without two stops yet (a new one): the running track of its mode.
  const tracks =
    lineTracks(doc, line, lengths) ??
    (doc.tracks ?? []).filter(
      (t) => running(t) && (stops.size ? atStop(t.start) || atStop(t.end) : modes.has(t.mode ?? doc.mode)),
    );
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
  return supplyMatch(line, train) !== null;
}

/** Purpose: how a train takes a line's supply: the same system, a neighbouring one (600/750 V DC), or not. */
export function supplyMatch(line: string, train: readonly string[]): "same" | "close" | null {
  const want = parseSupply(line);
  if (!want) return "same";
  let close = false;
  for (const id of train) {
    const has = parseSupply(id);
    if (!has || has.kind !== want.kind) continue;
    if (want.volts === null || has.volts === null) return "same";
    if (want.current !== has.current) continue;
    if (want.volts === has.volts) return "same";
    const light = (v: number) => v === 600 || v === 750;
    if (want.current === "dc" && light(want.volts) && light(has.volts)) close = true;
  }
  return close ? "close" : null;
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
    const notes: FitNote[] = [];
    // Power from a neighbouring system: it runs, but say so.
    if (train.electric_only && train.supply?.length && !reasons.some((r) => checkOf(r) === "power")) {
      const close = infra.systems.filter((s) => supplyMatch(s, train.supply!) === "close");
      if (close.length) notes.push({ kind: "close", train: train.supply, line: close });
    }
    // Platform length and boarding at the line's stops.
    const stops = line.stations.length ? lineAccess(doc, line, train, rulesFor, built) : [];
    const short = stops
      .filter((s) => s.platform_length_m < s.needed_length_m)
      .sort((a, b) => a.platform_length_m - b.platform_length_m)[0];
    if (short)
      reasons.push({
        kind: "length",
        station: short.name,
        platform_m: short.platform_length_m,
        needed_m: short.needed_length_m,
      });
    // Boarding: the worst stop, a clash with the platform edge before a boarding aid before a step. The step
    // is judged only with the train's own floor height (the mode's assumed one would only guess).
    const floorKnown = train.floor_height_mm !== null && train.floor_height_mm !== undefined;
    const clash = stops.find((s) => s.access === "clash");
    // A boarding aid for the gap alone (its width is known) counts without the floor height too.
    const aid = stops.find(
      (s) =>
        s.access === "aid" &&
        (floorKnown || (s.horizontal_mm !== null && s.horizontal_mm > s.rules.step_gap_horizontal_mm)),
    );
    const step = floorKnown
      ? stops
          .filter((s) => s.access === "step")
          .sort((a, b) => Math.abs(b.vertical_mm) - Math.abs(a.vertical_mm))[0]
      : undefined;
    if (clash) notes.push({ kind: "edge", station: clash.name });
    else if (aid) notes.push({ kind: "aid", station: aid.name });
    else if (step) notes.push({ kind: "step", station: step.name, step_mm: step.vertical_mm });
    const status = (id: CheckId, known: boolean): CheckStatus =>
      reasons.some((r) => checkOf(r) === id)
        ? "bad"
        : !known
          ? "unknown"
          : notes.some((n) => checkOf(n) === id)
            ? "warn"
            : "ok";
    const checks: Record<CheckId, CheckStatus> = {
      gauge: status("gauge", !unchecked.includes("gauge") && infra.gauges.length > 0),
      power: status(
        "power",
        !unchecked.includes("supply") &&
          (!train.electric_only || infra.unpowered || infra.systems.length > 0),
      ),
      length: status("length", stops.length > 0),
      step: status(
        "step",
        stops.length > 0 && (stops.some((s) => !s.floor_assumed) || !!clash || !!aid || !!step),
      ),
    };
    return { train, reasons, unchecked, checks, notes };
  });
}
