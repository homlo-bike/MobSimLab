/**
 * Road depots shared by all street lines (07-simulation §7, FR-NET-09): the project values the layout uses,
 * the vehicles and fleet of the lines that park in a depot, which depots a line may use, and the small
 * plane geometry the depot tool draws with.
 */
import data from "./defaults.generated.json";
import { paramValue } from "../costs/params";
import type { MessageKey } from "../../i18n/messages";
import type { PreferencesDoc } from "../../workspace/preferences";
import type { SavedStreetLine } from "../street-lines/saved";
import { vehicleById } from "../street-lines/service";
import { streetInService } from "../street-lines/inService";
import type { LonLat, Mode } from "../street-lines/types";
import type {
  DepotInput,
  DepotRules,
  FleetGroup,
  Gate,
  Lane,
  SavedDepot,
  Slot,
  VehicleSpec,
  ZoneKind,
} from "./types";

const LIB = (data as unknown as { params: Record<string, { label: string; unit: string; values: number[] }> })
  .params;

export const ALL_MODES: Mode[] = ["bus", "brt", "trolleybus", "intercity_bus"];
export const ZONE_KINDS: ZoneKind[] = ["parking", "charging", "maintenance", "reserve", "circulation"];

/** Map colours of the zone kinds. */
export const ZONE_COLOR: Record<ZoneKind, string> = {
  parking: "#2563eb",
  charging: "#16a34a",
  maintenance: "#9333ea",
  reserve: "#0891b2",
  circulation: "#64748b",
};

/** Purpose: the depot values the project uses: the library's central value, else the project's own. */
export function depotRules(prefs: PreferencesDoc["values"] | undefined): DepotRules {
  const v = (key: string) => {
    const own = prefs?.[key];
    if (typeof own === "number" && Number.isFinite(own) && own >= 0) return own;
    return LIB[key]?.values[1] ?? 0;
  };
  return {
    vehicles_per_lane: v("depot.vehicles_per_lane"),
    lateral_spacing_m: v("depot.lateral_spacing_m"),
    walkway_width_m: v("depot.walkway_width_m"),
    walkway_every_n_lanes: v("depot.walkway_every_n_lanes"),
    aisle_width_m: v("depot.aisle_width_m"),
    longitudinal_gap_m: v("depot.longitudinal_gap_m"),
    turning_circle_m: v("depot.turning_circle_m"),
    swept_clearance_m: v("depot.swept_clearance_m"),
    charger_power_kw: v("depot.charger_power_kw"),
  };
}

/** Purpose: the vehicle a street line runs: its catalogue vehicle, else the mode's typical vehicle. */
export function lineVehicle(line: Pick<SavedStreetLine, "profile" | "vehicle">): VehicleSpec & {
  battery: boolean;
} {
  const c = vehicleById(line.vehicle);
  if (c)
    return {
      key: c.id,
      name: c.name,
      length_m: c.length_m,
      width_m: c.width_m,
      articulations: c.articulations,
      axles_m: c.axles_m,
      turning_circle_m: c.turning_circle_m,
      battery: c.energy === "battery",
    };
  const l = line.profile.length_m;
  return {
    key: `mode:${line.profile.mode}:${l}`,
    name: "",
    length_m: l,
    width_m: 2.55,
    articulations: l > 21 ? 2 : l > 15 ? 1 : 0,
    axles_m: null,
    turning_circle_m: null,
    battery: false,
  };
}

/** Purpose: a line's vehicles with spares, as the cost estimate counts them (0 without a service yet). */
export function lineFleet(line: SavedStreetLine, prefs: PreferencesDoc["values"] | undefined): number {
  if (line.view.points.length < 2) return 0;
  const spare = paramValue("mode.spare_share", line.profile.mode, prefs)[1];
  // A small tolerance keeps 20 × 1.15 at 23, not 24, as the cost estimate does.
  return Math.ceil(streetInService(line, prefs) * (1 + spare) - 1e-9);
}

/** Purpose: the lines that park in a depot, with their index in the project's list. */
export function linesOf(depot: SavedDepot, lines: readonly SavedStreetLine[]) {
  return lines.map((line, index) => ({ line, index })).filter((x) => x.line.depotId === depot.id);
}

/** Length of each street mode's typical vehicle, m (Rust street-routing `VehicleProfile::default_for`). */
export const TYPICAL_LENGTH_M: Record<Mode, number> = { bus: 12, brt: 18, trolleybus: 18, intercity_bus: 13 };

/**
 * Purpose: the typical vehicle of a mode, as a street line without a catalogue vehicle has it (same key), so a
 * depot can give a mode its own slots before any line of that mode uses it.
 */
export function typicalVehicle(mode: Mode): VehicleSpec {
  const spec: VehicleSpec & { battery?: boolean } = lineVehicle({
    profile: { mode, length_m: TYPICAL_LENGTH_M[mode] } as SavedStreetLine["profile"],
    vehicle: null,
  });
  delete spec.battery;
  return spec;
}

/**
 * Purpose: what the depot layout functions need for a depot: the saved depot, the vehicles and fleet of the
 * lines that use it and the project values. The road simulation builds its depot request with this too.
 */
export function depotInput(
  depot: SavedDepot,
  lines: readonly SavedStreetLine[],
  prefs: PreferencesDoc["values"] | undefined,
): DepotInput {
  const vehicles = new Map<string, VehicleSpec>();
  const fleet: FleetGroup[] = [];
  for (const { line, index } of linesOf(depot, lines)) {
    const { battery, ...spec } = lineVehicle(line);
    if (!spec.name) spec.name = line.name || `Street line ${index + 1}`;
    if (!vehicles.has(spec.key)) vehicles.set(spec.key, spec);
    fleet.push({
      line: `street:${index}`,
      name: line.name || `Street line ${index + 1}`,
      vehicle: spec.key,
      count: lineFleet(line, prefs),
      charging: battery,
    });
  }
  // A zone sized for a mode's typical vehicle (an intercity coach's own slots, say) keeps it with no line yet.
  for (const mode of depot.modes) {
    const spec = typicalVehicle(mode);
    if (!vehicles.has(spec.key) && depot.zones.some((z) => z.vehicle === spec.key))
      vehicles.set(spec.key, spec);
  }
  return {
    boundary: depot.boundary,
    gates: depot.gates,
    zones: depot.zones,
    vehicles: [...vehicles.values()],
    fleet,
    rules: depotRules(prefs),
    layout: depot.layout,
  };
}

/**
 * How much longer than its slot a vehicle may be, m (Rust depot-layout `SLOT_LENGTH_SLACK_M`): slots are as long
 * as the vehicle they were laid out for, with the longitudinal gap between them, so a 12.135 m eCitaro parks in a
 * 12 m bus's slot (retest 2026-12-08).
 */
export const SLOT_LENGTH_SLACK_M = 0.25;

/** Purpose: whether a vehicle fits a slot: up to `SLOT_LENGTH_SLACK_M` longer, and wide enough with 0.3 m to spare. */
export function fits(
  v: Pick<VehicleSpec, "length_m" | "width_m">,
  s: Pick<Slot, "length_m" | "width_m">,
): boolean {
  return v.length_m <= s.length_m + SLOT_LENGTH_SLACK_M + 1e-9 && v.width_m <= s.width_m - 0.3 + 1e-9;
}

/** Why a line cannot use a depot, or null when it can. */
export type FitProblem = "depot.fit.mode" | "depot.fit.size" | null;

/**
 * Purpose: whether a line may pull out of and in to a depot: the depot takes its mode, and (once laid
 * out) has a parking, charging or reserve slot its vehicle fits. A depot not laid out yet takes any line of
 * its modes.
 */
export function depotFit(depot: SavedDepot, line: Pick<SavedStreetLine, "profile" | "vehicle">): FitProblem {
  if (!depot.modes.includes(line.profile.mode)) return "depot.fit.mode";
  const lanes = depot.layout?.lanes ?? [];
  if (!lanes.length) return null;
  const v = lineVehicle(line);
  const ok = lanes.some((l) => l.kind !== "maintenance" && l.slots.some((s) => fits(v, s)));
  return ok ? null : "depot.fit.size";
}

/** The depot choice "Auto (closest depot)" of a street line. */
export const AUTO_DEPOT = "auto";

/**
 * Purpose: of `depots`, the id of the one closest to `from` (by its nearest gate, else the middle of its outline),
 * or null when none has a gate or an outline.
 */
export function closestDepot(depots: readonly SavedDepot[], from: LonLat): string | null {
  const k = Math.cos((from[1] * Math.PI) / 180);
  const d2 = (p: LonLat) => ((p[0] - from[0]) * k) ** 2 + (p[1] - from[1]) ** 2;
  let best: { id: string; d: number } | null = null;
  for (const dp of depots) {
    const pts: LonLat[] = dp.gates.length
      ? dp.gates.map((g) => g.lonlat)
      : dp.boundary.length
        ? [
            [
              dp.boundary.reduce((a, p) => a + p[0], 0) / dp.boundary.length,
              dp.boundary.reduce((a, p) => a + p[1], 0) / dp.boundary.length,
            ],
          ]
        : [];
    for (const p of pts) {
      const d = d2(p);
      if (!best || d < best.d) best = { id: dp.id, d };
    }
  }
  return best?.id ?? null;
}

/** Purpose: a depot's gates for the street line tool's depot runs: exits for pull-out, entrances for pull-in. */
export function depotGates(depot: SavedDepot): { exits: LonLat[]; entrances: LonLat[] } {
  const by = (k: (g: Gate) => boolean) => depot.gates.filter(k).map((g) => g.lonlat);
  return {
    exits: by((g) => g.kind !== "entrance"),
    entrances: by((g) => g.kind !== "exit"),
  };
}

/** Purpose: a new id with a prefix. */
export function newId(prefix: string): string {
  return `${prefix}${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

/** Purpose: an empty depot taking every street mode. */
export function newDepot(name: string): SavedDepot {
  return { id: newId("dp"), name, modes: [...ALL_MODES], boundary: [], gates: [], zones: [], layout: null };
}

// ---- Plane geometry about a point (metres east and north) ----

const R = 6371008.8;

/** Purpose: degrees to metres about `o`. */
export function toXY(o: LonLat, p: LonLat): [number, number] {
  const k = (Math.PI / 180) * R;
  return [(p[0] - o[0]) * k * Math.cos((o[1] * Math.PI) / 180), (p[1] - o[1]) * k];
}

/** Purpose: metres about `o` to degrees. */
export function toLL(o: LonLat, x: number, y: number): LonLat {
  const k = (Math.PI / 180) * R;
  return [o[0] + x / (k * Math.cos((o[1] * Math.PI) / 180)), o[1] + y / k];
}

/** Purpose: the outline of a slot as a closed ring, the vehicle body (`width` m wide) inside the slot. */
export function slotRing(s: Slot, width = Math.min(2.55, s.width_m)): LonLat[] {
  const h = ((90 - s.heading_deg) * Math.PI) / 180;
  const d: [number, number] = [Math.cos(h), Math.sin(h)];
  const n: [number, number] = [-d[1], d[0]];
  const hl = s.length_m / 2;
  const hw = width / 2;
  const corners: [number, number][] = [
    [-hl, -hw],
    [hl, -hw],
    [hl, hw],
    [-hl, hw],
  ];
  const ring = corners.map(([a, b]) => toLL(s.center, d[0] * a + n[0] * b, d[1] * a + n[1] * b));
  return [...ring, ring[0]!];
}

/** Purpose: the nearest point on a closed ring to `p` (where a gate goes on the outline). */
export function snapToRing(ring: LonLat[], p: LonLat): LonLat {
  if (ring.length < 2) return p;
  let best: LonLat = ring[0]!;
  let bestD = Infinity;
  for (let i = 0; i < ring.length; i++) {
    const a = toXY(p, ring[i]!);
    const b = toXY(p, ring[(i + 1) % ring.length]!);
    const ab: [number, number] = [b[0] - a[0], b[1] - a[1]];
    const l2 = ab[0] * ab[0] + ab[1] * ab[1] || 1e-12;
    const t = Math.max(0, Math.min(1, -(a[0] * ab[0] + a[1] * ab[1]) / l2));
    const q: [number, number] = [a[0] + ab[0] * t, a[1] + ab[1] * t];
    const d = Math.hypot(q[0], q[1]);
    if (d < bestD) {
      bestD = d;
      best = toLL(p, q[0], q[1]);
    }
  }
  return best;
}

/** Purpose: where `p` lies on a closed ring: the edge nearest to it (from corner `edge` to the next) and how far along. */
export function placeOnRing(ring: LonLat[], p: LonLat): { edge: number; t: number } {
  let best = { edge: 0, t: 0 };
  let bestD = Infinity;
  for (let i = 0; i < ring.length; i++) {
    const a = toXY(p, ring[i]!);
    const b = toXY(p, ring[(i + 1) % ring.length]!);
    const ab: [number, number] = [b[0] - a[0], b[1] - a[1]];
    const l2 = ab[0] * ab[0] + ab[1] * ab[1] || 1e-12;
    const t = Math.max(0, Math.min(1, -(a[0] * ab[0] + a[1] * ab[1]) / l2));
    const d = Math.hypot(a[0] + ab[0] * t, a[1] + ab[1] * t);
    if (d < bestD) {
      bestD = d;
      best = { edge: i, t };
    }
  }
  return best;
}

/** Purpose: the point `t` of the way along edge `edge` of a closed ring. */
function alongEdge(ring: LonLat[], edge: number, t: number): LonLat {
  const a = ring[edge % ring.length]!;
  const b = ring[(edge + 1) % ring.length]!;
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
}

/** Purpose: the middle of each edge of a closed ring, where a new corner can be added. */
export function edgeMidpoints(ring: LonLat[]): LonLat[] {
  return ring.length < 3 ? [] : ring.map((_, i) => alongEdge(ring, i, 0.5));
}

/** Purpose: of some points, the one nearest to `p`. */
function nearestOf(p: LonLat, points: LonLat[]): LonLat {
  const d = (q: LonLat) => Math.hypot(...toXY(p, q));
  return points.reduce((a, b) => (d(b) < d(a) ? b : a));
}

/** The fewest corners an outline keeps. */
export const MIN_CORNERS = 3;

/**
 * Purpose: a depot with one corner of its outline moved, added or removed. Unlike a new outline, each gate stays on
 * its own edge, at the same share of the way along it (on an edge that splits, on the part nearest to it; on two
 * edges that join, where it was nearest), so moving a corner does not send a gate to another side of the depot.
 * Zones drawn as the whole outline follow it; lanes no longer inside go (see withOutline).
 * Inputs: the depot (an outline of at least three corners) and the change: move corner `i` to `to`, add a corner
 * `to` after corner `i`, or remove corner `i` (not below three corners). Output: the changed depot.
 */
export function withCornerEdit(
  d: SavedDepot,
  edit:
    | { kind: "move"; i: number; to: LonLat }
    | { kind: "add"; i: number; to: LonLat }
    | { kind: "remove"; i: number },
): SavedDepot {
  const ring = d.boundary;
  const n = ring.length;
  if (n < MIN_CORNERS || edit.i < 0 || edit.i >= n) return d;
  if (edit.kind === "remove" && n <= MIN_CORNERS) return d;
  const next =
    edit.kind === "move"
      ? ring.map((p, k) => (k === edit.i ? edit.to : p))
      : edit.kind === "add"
        ? [...ring.slice(0, edit.i + 1), edit.to, ...ring.slice(edit.i + 1)]
        : ring.filter((_, k) => k !== edit.i);
  const gates = d.gates.map((g) => {
    const { edge, t } = placeOnRing(ring, g.lonlat);
    let lonlat: LonLat;
    if (edit.kind === "move") lonlat = alongEdge(next, edge, t);
    else if (edit.kind === "add")
      lonlat =
        edge === edit.i
          ? nearestOf(g.lonlat, [
              snapToRing([next[edge]!, next[edge + 1]!], g.lonlat),
              snapToRing([next[edge + 1]!, next[(edge + 2) % next.length]!], g.lonlat),
            ])
          : alongEdge(next, edge < edit.i ? edge : edge + 1, t);
    else {
      // The edges either side of the removed corner become one, from the corner before it to the one after.
      const before = (edit.i - 1 + n) % n;
      if (edge === before || edge === edit.i) {
        const joined = edit.i === 0 ? next.length - 1 : edit.i - 1;
        lonlat = snapToRing([next[joined]!, next[(joined + 1) % next.length]!], g.lonlat);
      } else lonlat = alongEdge(next, edge < edit.i ? edge : edge - 1, t);
    }
    return { ...g, lonlat };
  });
  return withOutline({ ...d, gates }, next);
}

/** Purpose: area of a ring, m². */
export function ringArea(ring: LonLat[]): number {
  if (ring.length < 3) return 0;
  const o = ring[0]!;
  const xy = ring.map((p) => toXY(o, p));
  let a = 0;
  for (let i = 0; i < xy.length; i++) {
    const [x1, y1] = xy[i]!;
    const [x2, y2] = xy[(i + 1) % xy.length]!;
    a += x1 * y2 - x2 * y1;
  }
  return Math.abs(a) / 2;
}

/** Purpose: whether a point is inside a ring (even-odd rule). */
export function inRing(ring: LonLat[], p: LonLat): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i]!;
    const [xj, yj] = ring[j]!;
    if (yi > p[1] !== yj > p[1] && p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** Purpose: a lane moved so its entry is at `to`, keeping its direction, slots and aisles. */
export function moveLane(lane: Lane, to: LonLat, id = lane.id): Lane {
  const [dx, dy] = toXY(lane.entry, to);
  const shift = (p: LonLat) => {
    const [x, y] = toXY(lane.entry, p);
    return toLL(lane.entry, x + dx, y + dy);
  };
  return {
    ...lane,
    id,
    entry: to,
    exit: shift(lane.exit),
    aisle_in: id === lane.id ? lane.aisle_in : null,
    aisle_out: id === lane.id ? lane.aisle_out : null,
    slots: lane.slots.map((s, k) => ({ ...s, id: `${id}-s${k + 1}`, center: shift(s.center) })),
  };
}

/**
 * Purpose: a lane with one slot fewer (the one at the entry end) or one more (added at the entry end, the
 * lane growing backwards). A lane keeps at least one slot.
 */
export function resizeLane(lane: Lane, slots: number): Lane {
  const n = Math.max(1, Math.round(slots));
  if (n === lane.slots.length || !lane.slots.length) return lane;
  if (n < lane.slots.length) {
    const kept = lane.slots.slice(0, n);
    const last = kept[n - 1]!;
    // The entry moves to the back of the last slot kept.
    const [ex, ey] = toXY(last.center, lane.exit);
    const len = Math.hypot(ex, ey) || 1;
    const pitch = pitchOf(lane);
    const back = toLL(last.center, (-ex / len) * (pitch / 2), (-ey / len) * (pitch / 2));
    return { ...lane, entry: back, slots: kept };
  }
  const pitch = pitchOf(lane);
  const [ex, ey] = toXY(lane.entry, lane.exit);
  const len = Math.hypot(ex, ey) || 1;
  const back: [number, number] = [-ex / len, -ey / len];
  const slotsOut = [...lane.slots];
  const lastSlot = lane.slots[lane.slots.length - 1]!;
  for (let k = lane.slots.length; k < n; k++) {
    const steps = k - lane.slots.length + 1;
    slotsOut.push({
      ...lastSlot,
      id: `${lane.id}-s${k + 1}`,
      center: toLL(lastSlot.center, back[0] * pitch * steps, back[1] * pitch * steps),
    });
  }
  const add = (n - lane.slots.length) * pitch;
  return { ...lane, entry: toLL(lane.entry, back[0] * add, back[1] * add), slots: slotsOut };
}

/** Purpose: distance between neighbouring slots of a lane, m. */
function pitchOf(lane: Lane): number {
  if (lane.slots.length >= 2) {
    const [x, y] = toXY(lane.slots[0]!.center, lane.slots[1]!.center);
    return Math.hypot(x, y);
  }
  const [x, y] = toXY(lane.entry, lane.exit);
  return Math.hypot(x, y);
}

/** Message keys of the zone kinds. */
export const ZONE_LABEL: Record<ZoneKind, MessageKey> = {
  parking: "depot.zone.parking",
  charging: "depot.zone.charging",
  maintenance: "depot.zone.maintenance",
  reserve: "depot.zone.reserve",
  circulation: "depot.zone.circulation",
};

/** Purpose: whether two rings are the same outline (same corners, in order, within about a centimetre). */
function sameRing(a: LonLat[], b: LonLat[]): boolean {
  return (
    a.length === b.length && a.every((p, i) => Math.abs(p[0] - b[i]![0]) + Math.abs(p[1] - b[i]![1]) < 1e-7)
  );
}

/**
 * Purpose: a depot with a new outline. Gates move onto it; a zone drawn as the whole old outline becomes the whole
 * new one; the laid-out lanes and aisles that no longer lie inside are removed, so the slots and capacity shown are
 * those that fit. Zones the planner drew inside keep their shape (a check names any that now reach outside).
 * Inputs: the depot; the new outline. Output: the changed depot.
 */
export function withOutline(d: SavedDepot, ring: LonLat[]): SavedDepot {
  const inside = (p: LonLat) => insideOrOn(ring, p);
  return {
    ...d,
    boundary: ring,
    gates: d.gates.map((g) => ({ ...g, lonlat: snapToRing(ring, g.lonlat) })),
    zones: d.zones.map((z) => (d.boundary.length >= 3 && sameRing(z.ring, d.boundary) ? { ...z, ring } : z)),
    layout: d.layout && {
      lanes: d.layout.lanes.filter((l) => l.slots.every((s) => inside(s.center))),
      aisles: d.layout.aisles.filter((a) => a.coords.every(inside)),
    },
  };
}

/**
 * Purpose: an outline scaled about its centre to an area, keeping its shape (the planner's plot of land), for
 * shrinking a depot drawn too big to the area Dynamic sizing says the fleet needs.
 * Inputs: the outline (at least three corners); the area, m². Output: the scaled outline (the same when empty).
 */
export function scaledOutline(ring: LonLat[], area_m2: number): LonLat[] {
  const now = ringArea(ring);
  if (ring.length < 3 || !(now > 0) || !(area_m2 > 0)) return ring;
  const o = ring[0]!;
  const xy = ring.map((p) => toXY(o, p));
  // The centroid of the polygon, so the outline shrinks towards its middle.
  let a = 0;
  let cx = 0;
  let cy = 0;
  for (let i = 0; i < xy.length; i++) {
    const [x1, y1] = xy[i]!;
    const [x2, y2] = xy[(i + 1) % xy.length]!;
    const c = x1 * y2 - x2 * y1;
    a += c;
    cx += (x1 + x2) * c;
    cy += (y1 + y2) * c;
  }
  if (a === 0) return ring;
  cx /= 3 * a;
  cy /= 3 * a;
  const k = Math.sqrt(area_m2 / now);
  return xy.map(([x, y]) => toLL(o, cx + (x - cx) * k, cy + (y - cy) * k));
}

/** Purpose: whether a point is inside a ring or on its edge (within half a metre). */
function insideOrOn(ring: LonLat[], p: LonLat): boolean {
  if (inRing(ring, p)) return true;
  const [x, y] = toXY(p, snapToRing(ring, p));
  return Math.hypot(x, y) < 0.5;
}

/** Purpose: the zones of a depot that reach outside its outline (1-based positions, as the panel numbers them). */
export function zonesOutside(d: SavedDepot): number[] {
  if (d.boundary.length < 3) return [];
  return d.zones.flatMap((z, i) => (z.ring.some((p) => !insideOrOn(d.boundary, p)) ? [i + 1] : []));
}
