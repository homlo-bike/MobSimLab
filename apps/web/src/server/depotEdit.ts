/**
 * The Create tab's depot tool for an agent: read the project's road depots with the tool's checks (swept paths,
 * driving network, capacity) and Dynamic sizing, make or change a depot (name, modes, outline, gates, zones),
 * lay it out with the tool's Auto layout, shrink it to the area its fleet needs, move or resize a lane, and remove
 * a depot. Every step is the tool's own (`features/depots/model.ts` and the depot layout engine).
 */
import {
  ALL_MODES,
  depotInput,
  linesOf,
  moveLane,
  newDepot,
  newId,
  resizeLane,
  ringArea,
  scaledOutline,
  snapToRing,
  withOutline,
  zonesOutside,
} from "../features/depots/model";
import type {
  DepotInput,
  DepotsDoc,
  Generated,
  GateKind,
  LaneAngle,
  Report,
  SavedDepot,
  Sizing,
  Zone,
  ZoneKind,
} from "../features/depots/types";
import type { SavedStreetLine } from "../features/street-lines/saved";
import type { LonLat, Mode } from "../features/street-lines/types";
import type { PreferencesDoc } from "../workspace/preferences";

/** The depot layout engine, as the bundle loads it. */
export interface DepotFns {
  generate(input: DepotInput): Generated;
  analyse(input: DepotInput): Report;
  size(input: DepotInput): Sizing;
}

/** A zone as an agent gives it; the ring defaults to the depot's outline. */
export interface ZoneAsk {
  kind: ZoneKind;
  ring?: LonLat[];
  angle_deg?: LaneAngle;
  vehicles_per_lane?: number | null;
  vehicle?: string | null;
  aisle_width_m?: number | null;
  heading_deg?: number | null;
}

/** What an agent asks the depot tool. */
export type DepotEditAsk =
  | { action: "read"; depot?: string; sizing?: boolean }
  | {
      action: "set";
      /** Absent: a new depot. */
      depot?: string;
      name?: string;
      modes?: Mode[];
      outline?: LonLat[];
      gates?: { kind: GateKind; at: LonLat }[];
      zones?: ZoneAsk[];
      /** auto: Auto layout; keep: keep the lanes still inside; clear: no layout. Default auto after a change of outline, gates or zones. */
      layout?: "auto" | "keep" | "clear";
      /** Shrink (or grow) the outline about its middle to this area, m², keeping its shape (Dynamic sizing). */
      area_m2?: number;
    }
  | { action: "remove"; depot: string }
  | { action: "lane"; depot: string; lane: string; move_to?: LonLat; slots?: number; remove?: boolean };

/** One depot as the agent reads it. */
export interface DepotRead {
  id: string;
  name: string;
  modes: Mode[];
  outline: LonLat[];
  area_m2: number;
  gates: { id: string; kind: GateKind; at: LonLat }[];
  zones: (Zone & { outside_outline: boolean })[];
  lines: { line: string; name: string; vehicles: number }[];
  layout: {
    lanes: {
      id: string;
      zone: string;
      kind: string;
      slots: number;
      entry: LonLat;
      exit: LonLat;
      dead_end: string | null;
    }[];
    aisles: number;
  } | null;
  checks: {
    issues: { severity: string; subject: string | null; message: string }[];
    slots: Report["capacity"]["slots"];
    chargers: number;
    fleet: number;
    rows: Report["capacity"]["rows"];
    lanes_blocked: { lane: string; entry_ok: boolean; exit_ok: boolean; message: string | null }[];
    unreachable_lanes: string[];
  } | null;
  sizing?: Sizing | null;
}

export interface DepotEditDone {
  /** The document to save; null for a read. */
  doc: DepotsDoc | null;
  depots: DepotRead[];
  /** The layout's own notes, after an Auto layout. */
  layout_issues?: { severity: string; message: string }[];
}

const round = (v: number, d = 7) => Math.round(v * 10 ** d) / 10 ** d;
const pt = (p: LonLat): LonLat => [round(p[0]), round(p[1])];

/** The largest depot an agent may draw or lay out, m² (the same as area_m2): the engine's time grows with it. */
export const MAX_AGENT_DEPOT_M2 = 1_000_000;

/** Purpose: refuse an outline too large to lay out, before the engine is called. */
function checkArea(ring: LonLat[]): void {
  const area = ringArea(ring);
  if (!(area <= MAX_AGENT_DEPOT_M2))
    throw new Error(
      `the outline covers ${Math.round(area).toLocaleString("en-US")} m²; a depot laid out here is at most ` +
        `${MAX_AGENT_DEPOT_M2.toLocaleString("en-US")} m² (check the coordinates)`,
    );
}

/** Purpose: an outline as the tool keeps it: open (no repeated last point), at least three corners. */
function openRing(ring: readonly LonLat[]): LonLat[] {
  const r = ring.map(pt);
  const a = r[0];
  const b = r[r.length - 1];
  if (r.length > 1 && a && b && a[0] === b[0] && a[1] === b[1]) r.pop();
  if (r.length < 3) throw new Error("an outline needs at least three corners");
  return r;
}

/** Purpose: find a depot by id, or by name when no other depot has it. */
function findDepot(depots: readonly SavedDepot[], key: string): number {
  let at = depots.findIndex((d) => d.id === key);
  if (at < 0) {
    const named = depots.flatMap((d, i) =>
      d.name.trim().toLowerCase() === key.trim().toLowerCase() ? [i] : [],
    );
    if (named.length === 1) at = named[0]!;
  }
  if (at < 0)
    throw new Error(
      `no depot ${key}; the project's depots: ${depots.map((d) => `${d.id} (${d.name})`).join(", ") || "none"}`,
    );
  return at;
}

/** Purpose: a depot with the tool's checks and, when asked, Dynamic sizing. */
function readOne(
  d: SavedDepot,
  lines: readonly SavedStreetLine[],
  prefs: PreferencesDoc | null,
  fns: DepotFns,
  sizing: boolean,
): DepotRead {
  const input = depotInput(d, lines, prefs?.values);
  let report: Report | null = null;
  let checkError: string | null = null;
  if (d.boundary.length >= 3)
    try {
      report = fns.analyse(input);
    } catch (e) {
      checkError = e instanceof Error ? e.message : String(e);
    }
  const outside = new Set(zonesOutside(d));
  const issues = [
    ...[...outside].map((n) => ({
      severity: "warning",
      subject: null,
      message: `zone ${n} reaches outside the outline`,
    })),
    ...(checkError ? [{ severity: "error", subject: null, message: checkError }] : []),
    ...(report?.issues ?? []),
    ...(report?.capacity.issues ?? []).filter(
      (i) => !(report?.issues ?? []).some((j) => j.message === i.message),
    ),
  ].map((i) => ({ severity: i.severity, subject: i.subject, message: i.message }));
  let sized: Sizing | null | undefined;
  if (sizing)
    try {
      sized = d.boundary.length >= 3 || input.fleet.length ? fns.size(input) : null;
    } catch {
      sized = null;
    }
  return {
    id: d.id,
    name: d.name,
    modes: d.modes,
    outline: d.boundary,
    area_m2: Math.round(ringArea(d.boundary)),
    gates: d.gates.map((g) => ({ id: g.id, kind: g.kind, at: g.lonlat })),
    zones: d.zones.map((z, i) => ({ ...z, outside_outline: outside.has(i + 1) })),
    lines: linesOf(d, lines).map(({ line, index }) => {
      const fleet = input.fleet.find((f) => f.line === `street:${index}`);
      return {
        line: line.id ?? `${index}`,
        name: line.name || `Street line ${index + 1}`,
        vehicles: fleet?.count ?? 0,
      };
    }),
    layout: d.layout && {
      lanes: d.layout.lanes.map((l) => ({
        id: l.id,
        zone: l.zone,
        kind: l.kind,
        slots: l.slots.length,
        entry: l.entry,
        exit: l.exit,
        dead_end: l.dead_end ?? null,
      })),
      aisles: d.layout.aisles.length,
    },
    checks: report && {
      issues,
      slots: report.capacity.slots,
      chargers: report.capacity.chargers,
      fleet: report.capacity.fleet,
      rows: report.capacity.rows,
      lanes_blocked: report.lanes
        .filter((l) => !l.entry_ok || !l.exit_ok)
        .map((l) => ({ lane: l.lane, entry_ok: l.entry_ok, exit_ok: l.exit_ok, message: l.message })),
      unreachable_lanes: report.reach.filter((r) => !r.from_entrance || !r.to_exit).map((r) => r.lane),
    },
    ...(sizing ? { sizing: sized ?? null } : {}),
  };
}

/** Purpose: a zone as the tool keeps it, from what the agent gave. */
function zoneOf(z: ZoneAsk, outline: LonLat[]): Zone {
  return {
    id: newId("dz"),
    kind: z.kind,
    ring: z.ring ? openRing(z.ring) : outline,
    angle_deg: z.angle_deg ?? 90,
    vehicles_per_lane: z.vehicles_per_lane ?? null,
    vehicle: z.vehicle ?? null,
    aisle_width_m: z.aisle_width_m ?? null,
    heading_deg: z.heading_deg ?? null,
  };
}

/**
 * Purpose: carry out an agent's depot step. Inputs: the saved depots, the street lines, the project's
 * preferences, the engine and the ask. Output: the depots document to save (null for a read) and the depots
 * as they are now, with the tool's checks. Throws with a message for the agent.
 */
export function depotChange(
  saved: DepotsDoc | null,
  lines: readonly SavedStreetLine[],
  prefs: PreferencesDoc | null,
  fns: DepotFns,
  ask: DepotEditAsk,
): DepotEditDone {
  const depots = [...(saved?.depots ?? [])];
  if (ask.action === "read") {
    const pick = ask.depot ? [depots[findDepot(depots, ask.depot)]!] : depots;
    return { doc: null, depots: pick.map((d) => readOne(d, lines, prefs, fns, !!ask.sizing)) };
  }
  if (ask.action === "remove") {
    const at = findDepot(depots, ask.depot);
    depots.splice(at, 1);
    return { doc: { depots }, depots: [] };
  }
  if (ask.action === "lane") {
    const at = findDepot(depots, ask.depot);
    const d = depots[at]!;
    const lanes = d.layout?.lanes ?? [];
    const li = lanes.findIndex((l) => l.id === ask.lane);
    if (li < 0)
      throw new Error(
        `no lane ${ask.lane} in ${d.name}; its lanes: ${lanes.map((l) => l.id).join(", ") || "none (lay it out first)"}`,
      );
    const next = [...lanes];
    if (ask.remove) next.splice(li, 1);
    else {
      let lane = next[li]!;
      if (ask.move_to) lane = moveLane(lane, pt(ask.move_to));
      if (ask.slots !== undefined) lane = resizeLane(lane, ask.slots);
      next[li] = lane;
    }
    if (!ask.remove && ask.move_to === undefined && ask.slots === undefined)
      throw new Error("give move_to, slots or remove");
    depots[at] = { ...d, layout: { lanes: next, aisles: d.layout?.aisles ?? [] } };
    return { doc: { depots }, depots: [readOne(depots[at]!, lines, prefs, fns, false)] };
  }

  // set: a new depot or a change.
  const at = ask.depot ? findDepot(depots, ask.depot) : -1;
  let d: SavedDepot = at >= 0 ? depots[at]! : newDepot(ask.name?.trim() || `Depot ${depots.length + 1}`);
  if (at < 0 && !ask.outline) throw new Error("a new depot needs its outline");
  if (ask.name !== undefined) d = { ...d, name: ask.name.trim() || d.name };
  if (ask.modes) {
    const modes = [...new Set(ask.modes)].filter((m) => ALL_MODES.includes(m));
    if (!modes.length) throw new Error(`modes are some of ${ALL_MODES.join(", ")}`);
    d = { ...d, modes };
  }
  let shaped = false;
  if (ask.outline) {
    d = withOutline(d, openRing(ask.outline));
    shaped = true;
  }
  if (ask.area_m2 !== undefined) {
    if (d.boundary.length < 3) throw new Error("the depot has no outline to size");
    d = withOutline(d, scaledOutline(d.boundary, ask.area_m2).map(pt));
    shaped = true;
  }
  // After area_m2, which may have shrunk a large outline.
  if (ask.outline) checkArea(d.boundary);
  if (ask.gates) {
    if (d.boundary.length < 3) throw new Error("draw the outline before the gates");
    d = {
      ...d,
      gates: ask.gates.map((g) => ({
        id: newId("dg"),
        kind: g.kind,
        lonlat: pt(snapToRing(d.boundary, g.at)),
      })),
    };
    shaped = true;
  }
  if (ask.zones) {
    if (d.boundary.length < 3) throw new Error("draw the outline before the zones");
    d = { ...d, zones: ask.zones.map((z) => zoneOf(z, d.boundary)) };
    shaped = true;
  }
  if (at < 0 && !ask.zones) d = { ...d, zones: [zoneOf({ kind: "parking" }, d.boundary)] };
  const layout = ask.layout ?? (shaped || at < 0 ? "auto" : "keep");
  let layoutIssues: { severity: string; message: string }[] | undefined;
  if (layout === "clear") d = { ...d, layout: null };
  else if (layout === "auto") {
    checkArea(d.boundary);
    if (!d.gates.length)
      throw new Error("a depot needs at least one gate before Auto layout; give gates, or layout keep");
    const g = fns.generate({ ...depotInput(d, lines, prefs?.values), layout: null });
    d = { ...d, layout: g.layout };
    layoutIssues = g.issues.map((i) => ({ severity: i.severity, message: i.message }));
  }
  if (at >= 0) depots[at] = d;
  else depots.push(d);
  return {
    doc: { depots },
    depots: [readOne(d, lines, prefs, fns, false)],
    ...(layoutIssues ? { layout_issues: layoutIssues } : {}),
  };
}
