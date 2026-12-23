/**
 * The sections of a vehicle seen from above: the bodies of an articulated bus, the modules of a tram, the cars of
 * a train, in order from the front, each with the axles or bogies it turns on and the joint to the next. One
 * template for buses and trains, set from what is known about the vehicle (catalogue or the project's own) and
 * filled from its mode and length where facts are missing; every value filled in is listed in `assumed`. The
 * replay draws each section on its own path with it, and the side views read the same sections, so the map and
 * the drawing agree. Pure: no fetch, no DOM. All lengths in metres.
 */
import { BODIES } from "./bodies.generated";
import { ownVehicleById, railVehicles, streetVehicles } from "./registry";

/** What the catalogue may say about a vehicle's body (tools/vehicles/vehicle_bodies.py). */
export interface BodyCatalogueFacts {
  /** Cars, or body sections of an articulated vehicle. */
  cars?: number | null;
  /** Articulation joints: 0 rigid, 1 articulated, 2 double articulated, more for long trams. */
  articulations?: number | null;
  /** Tram modules hung between their neighbours, with no running gear of their own. */
  suspended_modules?: number | null;
  /** Each car's length, front to back. */
  car_lengths_m?: number[] | null;
  /** Axle positions from the front of the vehicle (street vehicles). */
  axles_m?: number[] | null;
  /**
   * Each section as researched (`consist.sections`, vehicles/_schematics/README.md "Sections"), front to back, one
   * unit: read before any rule.
   */
  sections?: CatalogueSection[] | null;
}

/** One section of a vehicle as the catalogue gives it. */
export interface CatalogueSection {
  /** Body length, m. */
  length: number;
  /** Its own axles or bogie centres, m from its front; empty for a module hung between its neighbours. */
  wheels: number[];
  /** How it joins the next section (`jacobs`: one bogie shared by both, centred under the joint); none on the last. */
  joint?: "articulation" | "jacobs" | "coupler" | null;
}

/** A vehicle's body facts: its mode and size, and whatever else is known. */
export interface BodyFacts extends BodyCatalogueFacts {
  /** A street mode (bus, brt, trolleybus, intercity_bus), a rail mode, or `rail` for a train of no known mode. */
  mode: string;
  /** Overall length of one unit. */
  length_m: number;
  width_m?: number | null;
}

/** One section of a vehicle seen from above. */
export interface LayoutSection {
  lengthM: number;
  widthM: number;
  /**
   * Axles or bogie centres, as offsets from the section's own front; empty for a hung module. A bogie shared with
   * the next or previous section (a Jacobs bogie, under the joint) is listed in both, just beyond the section's end.
   */
  pivotsM: number[];
  /** Hung between its neighbours, with no running gear of its own. */
  hung: boolean;
  /** A driving cab at its front or rear end. */
  cabFront: boolean;
  cabRear: boolean;
  /** The joint to the section behind; null on the last. */
  jointToNext: "articulation" | "jacobs" | "coupler" | null;
  /** The bellows or coupler gap to the section behind; 0 on the last. */
  gapToNextM: number;
}

/** What was filled in from the mode and length, as a key each: shown as "assumed" where it is listed. */
export type LayoutAssumption =
  "width" | "sections" | "section_lengths" | "axles" | "joints" | "bogies" | "hung_modules";

export interface VehicleLayout {
  /** `road`: steered street vehicle (its rear sections cut inside a turn); `rail`: every pivot on the track. */
  kind: "road" | "rail";
  sections: LayoutSection[];
  assumed: LayoutAssumption[];
}

const STREET_MODES = new Set(["bus", "brt", "trolleybus", "intercity_bus"]);
/** Usual length of a section or car by rail mode, m, where the number of cars is not known. */
const CAR_LENGTH: Record<string, number> = {
  tram: 9,
  light_rail: 9,
  metro: 20,
  commuter_rail: 24,
  regional_rail: 24,
  long_distance_rail: 26,
  high_speed_rail: 25,
  rail: 22,
};
/** Modes whose sections are joined by articulations (one body); the others are cars on couplers. */
const ARTICULATED_RAIL = new Set(["tram", "light_rail"]);
/** Bellows of an articulated bus, m. */
const BUS_BELLOWS = 0.6;
/** Joint of a tram, m. */
const TRAM_JOINT = 0.4;
/** Gap between two cars, or two coupled units, m. */
const COUPLER_GAP = 0.6;
/** How far behind the axle of the section ahead a bus joint sits, m. */
const BUS_HITCH = 1.5;
/** Least distance from an axle to the next behind a joint between them, m (the joint and its bellows fit). */
const MIN_JOINT_ROOM = 2;
/** Bogie centres in from each end of a rail car, as a share of its length. */
const BOGIE_IN = 0.15;

const positive = (x: number | null | undefined): x is number =>
  typeof x === "number" && Number.isFinite(x) && x > 0;

/** Purpose: whether a mode is a street mode (steered, rubber tyred). */
export function isStreetBodyMode(mode: string): boolean {
  return STREET_MODES.has(mode);
}

/**
 * Purpose: the sections of a vehicle from its facts, `units` coupled one behind the other.
 * Output: sections front to back whose lengths plus gaps add up to the length × units; what was assumed.
 */
export function vehicleLayout(facts: BodyFacts, units = 1): VehicleLayout {
  const assumed = new Set<LayoutAssumption>();
  const length = Math.max(3, positive(facts.length_m) ? facts.length_m : 12);
  const road = isStreetBodyMode(facts.mode);
  let width = facts.width_m;
  if (!positive(width)) {
    width = road ? 2.55 : 2.65;
    assumed.add("width");
  }
  const researched = facts.sections?.length ? givenSections(facts.sections, length, width) : null;
  const one =
    researched ??
    (road ? streetUnit(facts, length, width, assumed) : railUnit(facts, length, width, assumed));
  const n = Math.max(1, Math.round(units) || 1);
  const sections: LayoutSection[] = [];
  for (let u = 0; u < n; u++) {
    const copy = one.map((s) => ({ ...s, pivotsM: [...s.pivotsM] }));
    if (u > 0) {
      // Half the coupler gap comes off the first section of this unit, half off the last of the one ahead.
      const prev = sections[sections.length - 1]!;
      prev.lengthM -= COUPLER_GAP / 2;
      prev.jointToNext = "coupler";
      prev.gapToNextM = COUPLER_GAP;
      const first = copy[0]!;
      first.lengthM -= COUPLER_GAP / 2;
      first.pivotsM = first.pivotsM.map((p) => Math.max(0, p - COUPLER_GAP / 2));
    }
    sections.push(...copy);
  }
  return { kind: road ? "road" : "rail", sections, assumed: [...assumed] };
}

/** Purpose: the sections of one street vehicle: a front body on two axles (or more), each trailer on one. */
function streetUnit(
  f: BodyFacts,
  length: number,
  width: number,
  assumed: Set<LayoutAssumption>,
): LayoutSection[] {
  let n = f.articulations;
  if (n === null || n === undefined || !(n >= 0)) {
    n = length >= 22 ? 2 : length >= 15 ? 1 : 0;
    assumed.add("joints");
  }
  // At most three joints, and none that would leave a body shorter than about 4 m.
  n = Math.max(0, Math.min(3, Math.floor(n), Math.floor(length / 4.5) - 1));
  const given = f.axles_m?.length
    ? f.axles_m.every((a, i, all) => a >= 0 && a <= length && (i === 0 || a > all[i - 1]!))
      ? f.axles_m
      : null
    : null;
  // Given axles of an articulated vehicle must leave room for each joint between the axle ahead and the next.
  const roomy = (a: readonly number[]) => a.slice(1, -1).every((x, i) => a[i + 2]! - x >= MIN_JOINT_ROOM);
  let axles: number[];
  if (given && n === 0 && given.length >= 2) axles = given;
  else if (given && given.length === n + 2 && roomy(given)) axles = given;
  else {
    // As the swept-path check does (crates/depot-layout/src/vehicle.rs `body`): typical overhangs, axles evenly
    // spaced between them.
    const front = Math.min(0.22 * length, 2.7);
    const last = length - (n === 0 ? Math.min(0.27 * length, 3.3) : Math.min(0.15 * length, 2.6));
    axles = Array.from({ length: n + 2 }, (_, k) => front + ((last - front) * k) / (n + 1));
    assumed.add("axles");
  }
  if (n === 0) return [section(0, length, axles, width, true, false, null, 0)];
  // Joint k (between body k − 1 and body k) behind the axle of the body ahead, short of the next axle.
  const hitches = Array.from({ length: n }, (_, i) => {
    const k = i + 1;
    const room = axles[k + 1]! - axles[k]!;
    return axles[k]! + Math.min(BUS_HITCH, room / 2);
  });
  assumed.add("joints");
  const out: LayoutSection[] = [];
  for (let k = 0; k <= n; k++) {
    const from = k === 0 ? 0 : hitches[k - 1]! + BUS_BELLOWS / 2;
    const to = k === n ? length : hitches[k]! - BUS_BELLOWS / 2;
    const pivots = k === 0 ? axles.slice(0, 2) : [axles[k + 1]!];
    out.push(
      section(
        from,
        to,
        pivots,
        width,
        k === 0,
        false,
        k === n ? null : "articulation",
        k === n ? 0 : BUS_BELLOWS,
      ),
    );
  }
  return out;
}

/** Purpose: the sections of one rail vehicle: its cars or modules, on bogies, or hung between neighbours. */
function railUnit(
  f: BodyFacts,
  length: number,
  width: number,
  assumed: Set<LayoutAssumption>,
): LayoutSection[] {
  // One articulated unit: as many sections as joints plus one (trams, and articulated trains on shared bogies).
  const oneUnit =
    positive(f.articulations) &&
    (!positive(f.cars) || Math.round(f.cars) === Math.round(f.articulations) + 1);
  const articulated = ARTICULATED_RAIL.has(f.mode) || oneUnit;
  const jacobs = oneUnit && !ARTICULATED_RAIL.has(f.mode);
  const given = f.car_lengths_m?.filter(positive) ?? [];
  let count = Math.max(
    given.length,
    positive(f.cars) ? Math.round(f.cars) : 0,
    articulated && positive(f.articulations) ? Math.round(f.articulations!) + 1 : 0,
  );
  if (!count) {
    count = Math.max(1, Math.round(length / (CAR_LENGTH[f.mode] ?? CAR_LENGTH.rail!)));
    assumed.add("sections");
  }
  // No section shorter than 2 m, so the shapes cannot turn inside out.
  count = Math.max(1, Math.min(count, Math.floor(length / 2)));
  const gap = articulated ? TRAM_JOINT : COUPLER_GAP;
  const body = length - gap * (count - 1);
  let lengths: number[];
  if (given.length === count) {
    // Car lengths as given, scaled to the overall length less the gaps (quoted lengths are often over couplers).
    const sum = given.reduce((a, b) => a + b, 0);
    lengths = given.map((l) => (l * body) / sum);
  } else {
    lengths = Array.from({ length: count }, () => body / count);
    if (count > 1) assumed.add("section_lengths");
  }
  // Hung modules sit between wheeled ones: every other section from the second, as many as the facts say.
  const hungCount = positive(f.suspended_modules)
    ? Math.min(Math.round(f.suspended_modules), Math.floor(count / 2))
    : 0;
  const hung = new Set<number>();
  for (let i = 1; hung.size < hungCount && i < count - 1; i += 2) hung.add(i);
  if (count > 1) assumed.add("bogies");
  const out: LayoutSection[] = [];
  for (let i = 0; i < count; i++) {
    const l = lengths[i]!;
    const last = i === count - 1;
    // With hung modules each wheeled module stands on one bogie under its middle; an articulated train shares a
    // bogie at each joint (Jacobs bogies); a tram one under each section; otherwise a bogie near each end.
    const pivots = hung.has(i)
      ? []
      : hungCount
        ? [l / 2]
        : jacobs && count > 1
          ? [i === 0 ? l * BOGIE_IN : -gap / 2, last ? l * (1 - BOGIE_IN) : l + gap / 2]
          : articulated && count > 1
            ? // An articulated tram whose running gear is not researched: one bogie under the middle of each
              // section, so no two bogies end up side by side at a joint (still marked assumed).
              [l / 2]
            : [l * BOGIE_IN, l * (1 - BOGIE_IN)];
    out.push({
      lengthM: l,
      widthM: width,
      pivotsM: pivots,
      hung: hung.has(i),
      cabFront: i === 0,
      cabRear: last,
      jointToNext: last ? null : jacobs ? "jacobs" : articulated ? "articulation" : "coupler",
      gapToNextM: last ? 0 : gap,
    });
  }
  return out;
}

/**
 * Purpose: the sections as the catalogue gives them, the gaps sharing out what the lengths leave of the overall
 * length (scaled down if they add up to more); null when they cannot be used.
 */
function givenSections(
  given: readonly CatalogueSection[],
  length: number,
  width: number,
): LayoutSection[] | null {
  if (!given.every((x) => positive(x.length) && Array.isArray(x.wheels) && x.wheels.every(Number.isFinite)))
    return null;
  const sum = given.reduce((a, x) => a + x.length, 0);
  const joints = given.length - 1;
  const k = sum > length ? length / sum : 1;
  const gap = joints ? Math.min(1.5, (length - sum * k) / joints) : 0;
  // What is left over past the gaps (beyond 1.5 m each) goes to the sections, as the lengths are scaled.
  const k2 = (length - gap * joints) / sum;
  const out: LayoutSection[] = given.map((x, i) => {
    const last = i === given.length - 1;
    return {
      lengthM: x.length * k2,
      widthM: width,
      pivotsM: x.wheels.filter((p) => p >= 0 && p <= x.length).map((p) => p * k2),
      hung: x.wheels.length === 0,
      cabFront: i === 0,
      cabRear: last,
      jointToNext: last ? null : (x.joint ?? "articulation"),
      gapToNextM: last ? 0 : gap,
    };
  });
  // A Jacobs bogie under each such joint, shared by the sections either side.
  for (let i = 0; i < joints; i++) {
    if (out[i]!.jointToNext !== "jacobs") continue;
    out[i]!.pivotsM.push(out[i]!.lengthM + gap / 2);
    out[i + 1]!.pivotsM.unshift(-gap / 2);
    out[i]!.hung = out[i + 1]!.hung = false;
  }
  return out;
}

/** Purpose: a street section from `from` to `to` m behind the vehicle's front, its pivots given from that front. */
function section(
  from: number,
  to: number,
  pivots: number[],
  width: number,
  cabFront: boolean,
  cabRear: boolean,
  joint: LayoutSection["jointToNext"],
  gap: number,
): LayoutSection {
  return {
    lengthM: to - from,
    widthM: width,
    pivotsM: pivots.map((p) => p - from),
    hung: false,
    cabFront,
    cabRear,
    jointToNext: joint,
    gapToNextM: gap,
  };
}

/**
 * Purpose: the layout of the vehicle with this id (a catalogue street or rail vehicle, or one of the project's
 * own), `units` coupled, at the length (of one unit) and width the line uses (`size`, which also stands for the
 * vehicle when the id is unknown or missing).
 */
export function layoutForVehicle(
  id: string | null | undefined,
  units: number,
  size: BodyFacts,
): VehicleLayout {
  const facts = bodyFactsFor(id, size);
  return vehicleLayout({ ...facts, length_m: size.length_m, width_m: size.width_m ?? facts.width_m }, units);
}

/** Purpose: what is known about the body of the vehicle with this id, over `fallback`. */
export function bodyFactsFor(id: string | null | undefined, fallback: BodyFacts): BodyFacts {
  if (!id) return fallback;
  const own = ownVehicleById(id);
  if (own)
    return {
      mode: own.mode,
      length_m: own.length_m,
      width_m: own.width_m,
      cars: own.cars,
      articulations: own.articulations,
      axles_m: own.axles_m,
    };
  const street = streetVehicles().find((v) => v.id === id);
  const rail = street ? undefined : railVehicles().find((v) => v.id === id);
  const base = street ?? rail;
  if (!base) return fallback;
  return {
    mode: base.mode,
    length_m: base.length_m,
    width_m: base.width_m ?? fallback.width_m,
    ...BODIES[id],
  };
}
