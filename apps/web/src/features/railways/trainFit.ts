/**
 * Which catalogue trains fit a service line's railway, and why the others do not (vehicle picker of Service
 * lines). The same interface parameters a route compatibility check compares (EU RINF/ERATV, UK RIS-8270-RST):
 * track gauge, power supply system and platform length. Pure and fast: it runs on every edit of the line.
 */
import type { AccessRules } from "./platformAccess";
import { lineAccess } from "./platformAccess";
import type { CatalogueTrain, ModeParams, Network, RailMode, ServiceLine, StationView, Track } from "./types";

/** Why a train does not fit the line. */
export type FitReason =
  /** Longer than the shortest platform of the line's stops (with the line's units coupled). */
  | { kind: "length"; station: string; platform_m: number; needed_m: number }
  /** Built for another track gauge. */
  | { kind: "gauge"; train_mm: number; line_mm: number[] }
  /** Runs only under a wire or on a conductor rail, and none of the line's track has either. */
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
  /** Track gauges, mm. */
  gauges: number[];
  /**
   * Supply systems of its electrified track (`ocl-25kv-50hz`, `third-rail-750v-dc`); a bare `ocl` or
   * `third-rail` where the kind is known but not the voltage.
   */
  systems: string[];
  /** None of its track has a wire or a conductor rail. */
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

/**
 * Purpose: the gauges and power systems of the railway a line runs on: the running track of its stations'
 * modes (abandoned track left out), else the modes' design values when there is no track yet.
 * Input: `params` gives a mode's design values (`RailView.modes`), undefined when the view has none.
 */
export function lineInfra(
  doc: Network,
  line: ServiceLine,
  params: (mode: RailMode) => ModeParams | undefined,
): LineInfra {
  const modes = lineModes(doc, line);
  const gauges = new Set<number>();
  const systems = new Set<string>();
  let powered = false;
  const tracks = doc.tracks.filter(
    (t) => modes.has(t.mode ?? doc.mode) && t.use !== "storage" && t.existing_track !== "abandoned",
  );
  for (const t of tracks) {
    const p = params(t.mode ?? doc.mode);
    if (!p) continue;
    const g = t.osm_source?.gauge_mm ?? p.gauge_mm;
    if (g) gauges.add(g);
    const s = trackSystem(t, p);
    if (s) {
      powered = true;
      systems.add(s);
    }
  }
  if (!tracks.length)
    for (const m of modes) {
      const p = params(m);
      if (!p) continue;
      if (p.gauge_mm) gauges.add(p.gauge_mm);
      const sys = String(p.electrification ?? "none");
      if (sys !== "none") {
        powered = true;
        systems.add(sys);
      }
    }
  // Without any design values nothing is known: no check rather than a wrong one.
  const known = [...modes].some((m) => params(m));
  return {
    gauges: [...gauges].sort((a, b) => a - b),
    systems: [...systems].sort(),
    unpowered: known && !powered,
  };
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
  else if (infra.gauges.length && !infra.gauges.some((x) => Math.abs(x - g) <= GAUGE_TOLERANCE_MM))
    reasons.push({ kind: "gauge", train_mm: g, line_mm: infra.gauges });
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
