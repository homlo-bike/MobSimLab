/**
 * Bus line suggestions: draft lines from where people travel, chosen to serve the most trips for the buses the
 * planner can run. The method follows the transit route network design literature (candidate routes along the
 * strongest flows, then a genetic algorithm that picks a set of them; Mandl 1980, Fan & Machemehl 2006): no
 * solver, a seeded random generator so the same input gives the same drafts.
 *
 * Distances are straight lines in a local projection; the street line tool routes an accepted draft on the
 * streets. Lengths are scaled by `detour` for running times.
 */
import type { LonLat } from "../street-lines/types";

/** A place trips start and end at: a demand zone's centre, or a gathered cell of people. */
export interface Centre {
  id: string;
  lonlat: LonLat;
  /** People who live there. */
  people: number;
}

/** Trips a weekday between two centres (both directions together, or one; they are added up). */
export interface Flow {
  from: string;
  to: string;
  trips: number;
}

export interface SuggestSettings {
  /** Buses the drafts may use at the busiest time (whole vehicles in service). */
  buses: number;
  /** At most this many lines in one option (0: no limit). */
  maxLines: number;
  /** Headway of the most frequent option, min; the others run every 1.5 and 2 times as long. */
  headwayMin: number;
  /** A centre is served by a stop within this straight distance, m. */
  walkM: number;
  /** Stops of a draft line are about this far apart, m. */
  stopSpacingM: number;
  /** A draft line picks up the centres within this distance of its straight path, m. */
  corridorM: number;
  /** Draft lines are at least this long end to end, m. */
  minLineM: number;
  /** A draft winds at most this many times the straight distance between its end stops. */
  maxDirectness: number;
  /** Street length over straight length, for running times. */
  detour: number;
  /** Running speed between stops, km/h. */
  speedKmh: number;
  dwellS: number;
  /** At each of the two end stops, min. */
  layoverMin: number;
  /** Hours a weekday the lines run, for bus-hours. */
  serviceHours: number;
  /** Two lines meet where stops of both are this close, m. */
  transferM: number;
  /** A trip with one change counts this much of a trip without. */
  transferWeight: number;
  /** A line is kept only if the trips it serves reach this many per bus-hour. */
  minTripsPerBusHour: number;
  /** Seed of the random generator. */
  seed: number;
}

/** One stop of a draft: a centre it is put at, or a stop between two centres. */
export interface DraftStop {
  lonlat: LonLat;
  centre: string | null;
}

export interface DraftLine {
  /** End stop to end stop; the line runs back the same way. */
  stops: DraftStop[];
  /** One direction, straight from stop to stop, m. */
  lengthM: number;
  /** One direction over the straight distance between its end stops. */
  directness: number;
  /** Round trip with dwell and layover, min. */
  cycleMin: number;
  buses: number;
  /** Trips between two places it serves, without a change. */
  trips: number;
}

export type OptionKind = "frequent" | "balanced" | "coverage";

export interface SuggestOption {
  kind: OptionKind;
  headwayMin: number;
  lines: DraftLine[];
  buses: number;
  busHours: number;
  /** Trips a weekday on the drafts without a change, with one change (all of them, not weighted). */
  tripsDirect: number;
  tripsOneChange: number;
  /** Share of all the trips of the input the option serves (one change weighted by `transferWeight`). */
  tripsShare: number;
  /** People living within the walk distance of a draft stop. */
  people: number;
  /** Trips the option serves (weighted) per bus-hour. */
  tripsPerBusHour: number;
}

export interface SuggestResult {
  options: SuggestOption[];
  /** Trips a weekday in the input, and those already served by a line of the project (left out). */
  tripsAll: number;
  tripsServed: number;
  /** Why nothing or less was suggested. */
  problems: ("noTrips" | "noCandidates" | "fewBuses" | "weakLines")[];
  /** Candidate lines left out because they serve too few trips per bus-hour on their own (most of any option). */
  weakDropped: number;
}

/** Most flows the search weighs (the strongest). */
export const MAX_FLOWS = 3000;
/** Most candidate lines built from the strongest flows. */
export const MAX_CANDIDATES = 160;

type XY = [number, number];

/** Purpose: a local projection to metres around `origin`. */
function projection(origin: LonLat) {
  const kx = 111_320 * Math.cos((origin[1] * Math.PI) / 180);
  const ky = 110_574;
  return {
    xy: (p: LonLat): XY => [(p[0] - origin[0]) * kx, (p[1] - origin[1]) * ky],
    lonlat: (p: XY): LonLat => [origin[0] + p[0] / kx, origin[1] + p[1] / ky],
  };
}

const dist = (a: XY, b: XY) => Math.hypot(a[0] - b[0], a[1] - b[1]);

/** Purpose: a seeded random generator (mulberry32), so drafts are the same for the same input. */
export function random(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Purpose: trips between centres from where people live, when there is no demand run: a gravity model, each
 * centre's trips (`tripsPerPerson` × people) spread over the other centres by their people and
 * exp(−distance / `reachM`). Rough: it knows nothing of jobs or schools.
 */
export function gravityFlows(centres: readonly Centre[], tripsPerPerson: number, reachM: number): Flow[] {
  if (centres.length < 2) return [];
  const proj = projection(centres[0]!.lonlat);
  const xy = centres.map((c) => proj.xy(c.lonlat));
  const pull = (i: number, j: number) => centres[j]!.people * Math.exp(-dist(xy[i]!, xy[j]!) / reachM);
  // Each centre's pull on all the others, to share its trips out.
  const sums = centres.map((_, i) => centres.reduce((a, _c, j) => a + (j === i ? 0 : pull(i, j)), 0));
  const out: Flow[] = [];
  for (let i = 0; i < centres.length; i++)
    for (let j = i + 1; j < centres.length; j++) {
      const ij = sums[i]! > 0 ? (centres[i]!.people * tripsPerPerson * pull(i, j)) / sums[i]! : 0;
      const ji = sums[j]! > 0 ? (centres[j]!.people * tripsPerPerson * pull(j, i)) / sums[j]! : 0;
      if (ij + ji > 0) out.push({ from: centres[i]!.id, to: centres[j]!.id, trips: ij + ji });
    }
  return out;
}

interface Candidate {
  stops: XY[];
  centres: (number | null)[];
  lengthM: number;
  directness: number;
  /** Centres within the walk distance of a stop. */
  covers: Set<number>;
}

/** Purpose: stops along a path through `points`: each point, and stops between them about `spacing` apart. */
function withStopsBetween(
  points: XY[],
  ids: number[],
  spacing: number,
): { stops: XY[]; centres: (number | null)[] } {
  const stops: XY[] = [];
  const centres: (number | null)[] = [];
  points.forEach((p, k) => {
    if (k > 0) {
      const a = points[k - 1]!;
      const n = Math.max(0, Math.ceil(dist(a, p) / spacing - 1e-6) - 1);
      for (let s = 1; s <= n; s++) {
        const f = s / (n + 1);
        stops.push([a[0] + (p[0] - a[0]) * f, a[1] + (p[1] - a[1]) * f]);
        centres.push(null);
      }
    }
    stops.push(p);
    centres.push(ids[k]!);
  });
  return { stops, centres };
}

/**
 * Purpose: candidate lines, one along each of the strongest flows: from one centre to the other, through the
 * centres within `corridorM` of the straight path, in order along it. Lines too short, winding more than
 * `maxDirectness`, or the same as one already built are left out.
 */
function candidates(
  xy: XY[],
  flows: { i: number; j: number; trips: number }[],
  s: SuggestSettings,
): Candidate[] {
  const out: Candidate[] = [];
  const seen = new Set<string>();
  for (const f of flows) {
    if (out.length >= MAX_CANDIDATES) break;
    const a = xy[f.i]!;
    const b = xy[f.j]!;
    const len = dist(a, b);
    if (len < s.minLineM) continue;
    const ux = (b[0] - a[0]) / len;
    const uy = (b[1] - a[1]) / len;
    const along: { k: number; t: number }[] = [];
    xy.forEach((p, k) => {
      if (k === f.i || k === f.j) return;
      const t = (p[0] - a[0]) * ux + (p[1] - a[1]) * uy;
      const off = Math.abs((p[0] - a[0]) * uy - (p[1] - a[1]) * ux);
      if (t > 0 && t < len && off <= s.corridorM) along.push({ k, t });
    });
    along.sort((x, y) => x.t - y.t);
    // Centres closer than half a stop spacing to the last one kept, or to the far end, share its stop.
    const ids = [f.i];
    for (const { k } of along)
      if (dist(xy[ids.at(-1)!]!, xy[k]!) >= s.stopSpacingM / 2 && dist(xy[k]!, b) >= s.stopSpacingM / 2)
        ids.push(k);
    ids.push(f.j);
    const key = ids.join(",");
    const back = [...ids].reverse().join(",");
    if (seen.has(key) || seen.has(back)) continue;
    seen.add(key);
    const pts = ids.map((k) => xy[k]!);
    let lengthM = 0;
    for (let k = 1; k < pts.length; k++) lengthM += dist(pts[k - 1]!, pts[k]!);
    const directness = lengthM / len;
    if (directness > s.maxDirectness) continue;
    const { stops, centres } = withStopsBetween(pts, ids, s.stopSpacingM);
    const covers = new Set<number>();
    xy.forEach((p, k) => {
      if (stops.some((q) => dist(p, q) <= s.walkM)) covers.add(k);
    });
    out.push({ stops, centres, lengthM, directness, covers });
  }
  return out;
}

/** Purpose: round trip of a line with dwell and layover, min. */
function cycleMin(c: Candidate, s: SuggestSettings): number {
  const run = ((c.lengthM * s.detour) / 1000 / Math.max(1, s.speedKmh)) * 60;
  return 2 * (run + (c.stops.length * s.dwellS) / 60 + s.layoverMin);
}

const busesFor = (c: Candidate, s: SuggestSettings, headway: number) =>
  Math.ceil(cycleMin(c, s) / headway - 1e-9);

/** Purpose: whether two lines have stops within `transferM` of each other. */
function meets(a: Candidate, b: Candidate, transferM: number): boolean {
  return a.stops.some((p) => b.stops.some((q) => dist(p, q) <= transferM));
}

interface Scored {
  direct: number;
  oneChange: number;
  value: number;
}

/**
 * The search over sets of candidates for one headway: the trips each set serves (a trip whose two ends one line
 * serves counts whole, one with a change between two lines that meet counts `transferWeight`), within the buses.
 */
class Search {
  /** Words of a set of candidates as bits. */
  private readonly w: number;
  /** For each flow that some candidates can serve, w words each: candidates serving its start, its end, both. */
  private readonly from: Uint32Array;
  private readonly to: Uint32Array;
  private readonly both: Uint32Array;
  private readonly trips: number[];
  /** For each candidate, w words: the candidates it meets. */
  private readonly meet: Uint32Array;
  private readonly buses: number[];
  /** Lines that serve too few trips per bus-hour on their own, and lines that need more buses than there are. */
  readonly weak: boolean[];
  readonly fits: boolean[];

  constructor(
    private readonly cands: Candidate[],
    flows: { i: number; j: number; trips: number }[],
    private readonly s: SuggestSettings,
    headway: number,
    centres: number,
  ) {
    const w = (this.w = Math.ceil(cands.length / 32) || 1);
    const coveredBy: number[][] = Array.from({ length: centres }, () => []);
    cands.forEach((c, k) => c.covers.forEach((i) => coveredBy[i]!.push(k)));
    const usable = flows.filter((f) => coveredBy[f.i]!.length && coveredBy[f.j]!.length);
    this.from = new Uint32Array(usable.length * w);
    this.to = new Uint32Array(usable.length * w);
    this.both = new Uint32Array(usable.length * w);
    usable.forEach((f, n) => {
      for (const k of coveredBy[f.i]!) this.from[n * w + (k >>> 5)]! |= 1 << (k & 31);
      for (const k of coveredBy[f.j]!) this.to[n * w + (k >>> 5)]! |= 1 << (k & 31);
      for (let x = 0; x < w; x++) this.both[n * w + x] = this.from[n * w + x]! & this.to[n * w + x]!;
    });
    this.trips = usable.map((f) => f.trips);
    this.meet = new Uint32Array(cands.length * w);
    cands.forEach((a, x) =>
      cands.forEach((b, y) => {
        if (x !== y && meets(a, b, s.transferM)) this.meet[x * w + (y >>> 5)]! |= 1 << (y & 31);
      }),
    );
    this.buses = cands.map((c) => busesFor(c, s, headway));
    this.weak = cands.map(
      (_, k) => this.score([k]).direct / (this.buses[k]! * s.serviceHours) < s.minTripsPerBusHour,
    );
    this.fits = cands.map((_, k) => this.buses[k]! <= s.buses);
  }

  private usable(k: number): boolean {
    return this.fits[k]! && !this.weak[k]!;
  }

  score(set: readonly number[]): Scored {
    const w = this.w;
    const on = new Uint32Array(w);
    for (const k of set) on[k >>> 5]! |= 1 << (k & 31);
    const a = new Uint32Array(w);
    const b = new Uint32Array(w);
    let direct = 0;
    let oneChange = 0;
    for (let n = 0; n < this.trips.length; n++) {
      const o = n * w;
      let hit = 0;
      let fromOn = 0;
      let toOn = 0;
      for (let x = 0; x < w; x++) {
        hit |= this.both[o + x]! & on[x]!;
        fromOn |= a[x] = this.from[o + x]! & on[x]!;
        toOn |= b[x] = this.to[o + x]! & on[x]!;
      }
      if (hit) direct += this.trips[n]!;
      else if (fromOn && toOn && this.changes(a, b)) oneChange += this.trips[n]!;
    }
    return { direct, oneChange, value: direct + this.s.transferWeight * oneChange };
  }

  /** Purpose: whether a line of `a` meets a line of `b` (sets as bits). */
  private changes(a: Uint32Array, b: Uint32Array): boolean {
    const w = this.w;
    for (let x = 0; x < w; x++)
      for (let bits = a[x]!; bits; bits &= bits - 1) {
        const k = x * 32 + (31 - Math.clz32(bits & -bits));
        for (let y = 0; y < w; y++) if (this.meet[k * w + y]! & b[y]!) return true;
      }
    return false;
  }

  busesOf(set: readonly number[]): number {
    return set.reduce((a, k) => a + this.buses[k]!, 0);
  }

  /** Purpose: drops the lines adding least per bus until the set fits the buses and the line limit. */
  repair(set: number[]): number[] {
    const out = [...new Set(set)].filter((k) => this.usable(k));
    const tooMany = () =>
      this.busesOf(out) > this.s.buses || (this.s.maxLines > 0 && out.length > this.s.maxLines);
    while (out.length && tooMany()) {
      const all = this.score(out).value;
      let worst = 0;
      let worstGain = Infinity;
      out.forEach((k, n) => {
        const gain = (all - this.score(out.filter((_, m) => m !== n)).value) / this.buses[k]!;
        if (gain < worstGain) {
          worstGain = gain;
          worst = n;
        }
      });
      out.splice(worst, 1);
    }
    return out;
  }

  /** Purpose: adds the line that adds most trips per bus while it fits, until none adds any. */
  greedy(start: number[] = []): number[] {
    const set = [...start];
    for (;;) {
      const base = this.score(set).value;
      let best = -1;
      let bestGain = 0;
      this.cands.forEach((_, k) => {
        if (set.includes(k) || !this.usable(k)) return;
        if (this.busesOf(set) + this.buses[k]! > this.s.buses) return;
        if (this.s.maxLines > 0 && set.length >= this.s.maxLines) return;
        const gain = (this.score([...set, k]).value - base) / this.buses[k]!;
        if (gain > bestGain) {
          bestGain = gain;
          best = k;
        }
      });
      if (best < 0) return set;
      set.push(best);
    }
  }

  /** Purpose: the genetic algorithm, started from the greedy set; output: the best set found. */
  evolve(rand: () => number, size = 30, generations = 60): number[] {
    const n = this.cands.length;
    const key = (s: number[]) => [...s].sort((a, b) => a - b).join(",");
    const cache = new Map<string, number>();
    const fit = (s: number[]) => {
      const k = key(s);
      let v = cache.get(k);
      if (v === undefined) {
        v = this.score(s).value;
        cache.set(k, v);
      }
      return v;
    };
    const pick = () => Math.floor(rand() * n);
    const greedy = this.greedy();
    let pop: number[][] = [greedy];
    while (pop.length < size) {
      const s = [...greedy];
      for (let m = 0; m < 3; m++) s.push(pick());
      if (s.length && rand() < 0.5) s.splice(Math.floor(rand() * s.length), 1);
      pop.push(this.greedy(this.repair(s)));
    }
    for (let g = 0; g < generations; g++) {
      pop.sort((a, b) => fit(b) - fit(a));
      const next = pop.slice(0, 4);
      const tournament = () => {
        const a = pop[Math.floor(rand() * pop.length)]!;
        const b = pop[Math.floor(rand() * pop.length)]!;
        return fit(a) >= fit(b) ? a : b;
      };
      while (next.length < size) {
        const a = tournament();
        const b = tournament();
        // Crossover: each line of either parent with even chance; mutation: add, drop or swap one line.
        const child = [...a, ...b].filter(() => rand() < 0.5);
        const r = rand();
        if (r < 0.3) child.push(pick());
        else if (r < 0.5 && child.length) child.splice(Math.floor(rand() * child.length), 1);
        else if (r < 0.7 && child.length) child[Math.floor(rand() * child.length)] = pick();
        next.push(this.repair(child));
      }
      pop = next;
    }
    pop.sort((a, b) => fit(b) - fit(a));
    return this.greedy(pop[0]!);
  }
}

/**
 * Purpose: draft bus lines in three options (the headway asked for, 1.5 and 2 times it: fewer frequent lines or
 * more lines less often) for the buses the planner can run. Trips whose two ends a line of the project already
 * serves are left out, so the drafts only add to what is there. Lines that serve fewer trips per bus-hour on
 * their own than `minTripsPerBusHour` are not drawn.
 */
export function suggestLines(
  centres: readonly Centre[],
  flows: readonly Flow[],
  existingStops: readonly LonLat[][],
  s: SuggestSettings,
): SuggestResult {
  const problems: SuggestResult["problems"] = [];
  const index = new Map(centres.map((c, i) => [c.id, i]));
  const all = flows.filter((f) => f.trips > 0 && f.from !== f.to && index.has(f.from) && index.has(f.to));
  const tripsAll = all.reduce((a, f) => a + f.trips, 0);
  if (!centres.length || !(tripsAll > 0))
    return { options: [], tripsAll, tripsServed: 0, problems: ["noTrips"], weakDropped: 0 };
  const proj = projection(centres[0]!.lonlat);
  const xy = centres.map((c) => proj.xy(c.lonlat));
  const lines = existingStops.map((stops) => stops.map(proj.xy));
  const served = (k: number) =>
    lines.map((l, n) => (l.some((p) => dist(p, xy[k]!) <= s.walkM) ? n : -1)).filter((n) => n >= 0);
  const servedBy = xy.map((_, k) => served(k));
  let tripsServed = 0;
  const open: { i: number; j: number; trips: number }[] = [];
  for (const f of all) {
    const i = index.get(f.from)!;
    const j = index.get(f.to)!;
    if (servedBy[i]!.some((n) => servedBy[j]!.includes(n))) tripsServed += f.trips;
    else open.push({ i, j, trips: f.trips });
  }
  // The same pair in both directions is one flow.
  const pairs = new Map<string, { i: number; j: number; trips: number }>();
  for (const f of open) {
    const k = f.i < f.j ? `${f.i}/${f.j}` : `${f.j}/${f.i}`;
    const p = pairs.get(k);
    if (p) p.trips += f.trips;
    else pairs.set(k, { i: Math.min(f.i, f.j), j: Math.max(f.i, f.j), trips: f.trips });
  }
  const strongest = [...pairs.values()].sort((a, b) => b.trips - a.trips).slice(0, MAX_FLOWS);
  const cands = candidates(xy, strongest, s);
  if (!cands.length)
    return { options: [], tripsAll, tripsServed, problems: ["noCandidates"], weakDropped: 0 };

  const options: SuggestOption[] = [];
  const kinds: [OptionKind, number][] = [
    ["frequent", s.headwayMin],
    ["balanced", Math.round(s.headwayMin * 1.5)],
    ["coverage", s.headwayMin * 2],
  ];
  let weakDropped = 0;
  const seen = new Set<string>();
  kinds.forEach(([kind, headway], n) => {
    const search = new Search(cands, strongest, s, headway, centres.length);
    weakDropped = Math.max(weakDropped, search.weak.filter((w, k) => w && search.fits[k]).length);
    if (search.fits.every((f, k) => !f || search.weak[k])) return;
    const set = search.evolve(random(s.seed + n));
    if (!set.length) return;
    const key = [...set].sort((a, b) => a - b).join(",") + `@${set.length}`;
    if (seen.has(key)) return;
    seen.add(key);
    const sc = search.score(set);
    const buses = search.busesOf(set);
    const covered = new Set<number>();
    for (const k of set) cands[k]!.covers.forEach((i) => covered.add(i));
    const draft = set.map((k): DraftLine => {
      const c = cands[k]!;
      return {
        stops: c.stops.map((p, m) => ({
          lonlat: proj.lonlat(p),
          centre: c.centres[m] === null ? null : centres[c.centres[m]!]!.id,
        })),
        lengthM: Math.round(c.lengthM),
        directness: Math.round(c.directness * 100) / 100,
        cycleMin: Math.round(cycleMin(c, s) * 10) / 10,
        buses: search.busesOf([k]),
        trips: Math.round(search.score([k]).direct),
      };
    });
    const busHours = buses * s.serviceHours;
    options.push({
      kind,
      headwayMin: headway,
      lines: draft.sort((a, b) => b.trips - a.trips),
      buses,
      busHours,
      tripsDirect: Math.round(sc.direct),
      tripsOneChange: Math.round(sc.oneChange),
      tripsShare: sc.value / tripsAll,
      people: Math.round([...covered].reduce((a, i) => a + centres[i]!.people, 0)),
      tripsPerBusHour: busHours > 0 ? sc.value / busHours : 0,
    });
  });
  if (!options.length) problems.push(weakDropped ? "weakLines" : "fewBuses");
  return { options, tripsAll, tripsServed, problems, weakDropped };
}
