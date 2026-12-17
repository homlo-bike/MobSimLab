/**
 * A crossover between two separate tracks lying side by side: a turnout on each, facing each other, and a short
 * track between their branches. A crossover could only be placed on a double track, so stations drawn as separate
 * tracks (Damascus, Hijaz: three platforms, three pairs of tracks) could not have one.
 */
import { addSwitch, newTrack, update } from "./doc";
import type { Network, Track } from "./types";

type XY = [number, number];

/** The most the two tracks may be out of parallel there, degrees. */
export const PARALLEL_DEG = 1;
/** Rail between the toes of two crossovers of a ladder, m: switches that touch overlap. */
const LADDER_GAP_M = 1;
/** The shortest straight between the two turnouts' branches, m: each end of it needs a 1 m lead. */
const LINK_MIN_M = 2;

/** One of the two turnouts: where on its track, and which way it faces and leaves. */
export interface CrossoverEnd {
  s: number;
  side: 1 | -1;
  direction: 1 | -1;
}

export type CrossoverPlan =
  | {
      ok: true;
      a: CrossoverEnd;
      b: CrossoverEnd;
      spacing: number;
      /** Where a ladder goes on from the second track: its toe, and the way along that track's chainage. */
      next: { s: number; way: 1 | -1 };
    }
  | { ok: false; why: "notParallel" }
  | { ok: false; why: "tooClose"; spacing: number }
  | { ok: false; why: "noRoom"; need: number; have: number };

/** The turnout used at each end, as the catalogue gives it. */
export interface CrossoverTurnout {
  /** Toe to the intersection point, m. */
  a: number;
  /** Intersection point to the end of the branch, m. */
  b: number;
  /** Crossing ratio (1 in n). */
  n: number;
}

/**
 * A crossover that continues a ladder: it starts no earlier than `from` on the first track, going the `way` along
 * its chainage, so that a train coming off the last crossover can take this one too.
 */
export interface LadderStep {
  from: number;
  way: 1 | -1;
}

/** The point and unit direction (towards increasing chainage) of a polyline at chainage `s`. */
function at(line: XY[], s: number): { p: XY; u: XY } | null {
  let run = 0;
  let found: { p: XY; u: XY } | null = null;
  for (let i = 1; i < line.length; i++) {
    const a = line[i - 1]!;
    const b = line[i]!;
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (len < 1e-9) continue;
    const u: XY = [(b[0] - a[0]) / len, (b[1] - a[1]) / len];
    const t = Math.min(1, Math.max(0, (s - run) / len));
    found = { p: [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t], u };
    if (s <= run + len) break;
    run += len;
  }
  return found;
}

/** The chainage on a polyline nearest to a point. */
function chainageOf(line: XY[], q: XY): number {
  let run = 0;
  let best = { d: Infinity, s: 0 };
  for (let i = 1; i < line.length; i++) {
    const a = line[i - 1]!;
    const b = line[i]!;
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const len = Math.hypot(dx, dy);
    if (len < 1e-9) continue;
    const t = Math.min(1, Math.max(0, ((q[0] - a[0]) * dx + (q[1] - a[1]) * dy) / (len * len)));
    const d = Math.hypot(a[0] + dx * t - q[0], a[1] + dy * t - q[1]);
    if (d < best.d) best = { d, s: run + t * len };
    run += len;
  }
  return best.s;
}

/**
 * Purpose: where the two turnouts of a crossover between two separate tracks go, centred on the first track's
 * clicked point (moved along where it runs off the stretch either may use): the first faces along it and leaves towards the second, the second faces back and leaves towards
 * the first, so their branches lie on one straight line across.
 * Inputs: each track's centre line in local metres (in the order of its chainage), the chainage clicked on the
 * first, the stretch of each track it may use ([from, to] m: the whole track, as a crossover may sit on a curve), and the turnout.
 * With `ladder`, it starts at the ladder's last crossover instead and goes on the same way (Hijaz: a ladder of
 * crossovers across the station tracks, so that an approach track reaches every platform track).
 * Output: the two turnouts, the spacing and where a ladder goes on, or why it cannot go there (not parallel, too close for the turnout's
 * branches, or not enough track on either).
 */
export function crossoverBetween(
  lineA: XY[],
  sA: number,
  straightA: [number, number],
  lineB: XY[],
  straightB: [number, number],
  turnout: CrossoverTurnout,
  ladder: LadderStep | null = null,
): CrossoverPlan {
  const ha = at(lineA, sA);
  if (!ha) return { ok: false, why: "notParallel" };
  const sB = chainageOf(lineB, ha.p);
  const hb = at(lineB, sB);
  if (!hb) return { ok: false, why: "notParallel" };
  const same = ha.u[0] * hb.u[0] + ha.u[1] * hb.u[1];
  const cross = ha.u[0] * hb.u[1] - ha.u[1] * hb.u[0];
  if ((Math.atan2(Math.abs(cross), Math.abs(same)) * 180) / Math.PI > PARALLEL_DEG)
    return { ok: false, why: "notParallel" };
  const v: XY = [hb.p[0] - ha.p[0], hb.p[1] - ha.p[1]];
  const spacing = Math.hypot(v[0], v[1]);
  const sin = Math.sin(Math.atan(1 / turnout.n));
  if (spacing / sin - 2 * turnout.b < LINK_MIN_M) return { ok: false, why: "tooClose", spacing };
  // The toe of the first to the toe of the second, along the tracks.
  const len = 2 * turnout.a + spacing * turnout.n;
  const dirB: 1 | -1 = same >= 0 ? 1 : -1;
  // The second track's straight, in the first track's chainage, and the stretch both have.
  const mapped = [sA + dirB * (straightB[0] - sB), sA + dirB * (straightB[1] - sB)];
  const lo = Math.max(straightA[0], Math.min(...mapped));
  const hi = Math.min(straightA[1], Math.max(...mapped)) - len;
  if (hi < lo)
    return { ok: false, why: "noRoom", need: Math.ceil(len), have: Math.max(0, Math.floor(hi + len - lo)) };
  const way = ladder?.way ?? 1;
  // The lower end of the crossover along the first track: centred on the click, or from the ladder's last
  // crossover; moved onto the straight where it runs past its end.
  const want = ladder ? (way === 1 ? ladder.from : ladder.from - len) : sA - len / 2;
  const low = Math.min(Math.max(want, lo), hi);
  // A ladder's next crossover never goes back over the last one.
  if (ladder && way * (low - want) < -1e-6)
    return { ok: false, why: "noRoom", need: Math.ceil(len), have: Math.max(0, Math.floor(hi + len - want)) };
  const a0 = way === 1 ? low : low + len;
  const b0 = sB + dirB * (a0 + way * len - sA);
  // Left of a track's drawing direction is side 1.
  const leftOfA = ha.u[0] * v[1] - ha.u[1] * v[0] >= 0;
  const leftOfB = hb.u[0] * -v[1] - hb.u[1] * -v[0] >= 0;
  return {
    ok: true,
    a: { s: a0, side: leftOfA ? 1 : -1, direction: way },
    // Faces back the way the first one faces.
    b: { s: b0, side: leftOfB ? 1 : -1, direction: way * dirB === 1 ? -1 : 1 },
    spacing,
    next: { s: b0 + (way * dirB === 1 ? 1 : -1) * LADDER_GAP_M, way: way * dirB === 1 ? 1 : -1 },
  };
}

/**
 * Purpose: the drawing with a planned crossover between two separate tracks: a turnout on each, as planned, and a
 * track between their branches with the first track's level, power, use and bed.
 * Inputs: the drawing, the first and second track, the plan (`crossoverBetween`) and the turnout's catalogue id.
 * Output: the drawing, and the ids of the two turnouts and of the track between them.
 */
export function addCrossoverBetween(
  doc: Network,
  a: Track,
  b: number,
  plan: { a: CrossoverEnd; b: CrossoverEnd },
  element: string,
): [Network, { a: number; b: number; link: number }] {
  const [d1, ia] = addSwitch(doc, { kind: "turnout", track: a.id, s: plan.a.s, element, side: plan.a.side });
  const [d2, ib] = addSwitch(
    update(d1, "switches", ia, (x) => ({ ...x, direction: plan.a.direction })),
    { kind: "turnout", track: b, s: plan.b.s, element, side: plan.b.side },
  );
  const d = update(d2, "switches", ib, (x) => ({ ...x, direction: plan.b.direction }));
  // The branches lie on one straight line: the shortest leads keep the track between them straight.
  const link: Track = {
    ...newTrack(
      d,
      { type: "switch", switch: ia, leg: 0 },
      { tracks: 1, level: a.level, power: a.power, use: a.use },
    ),
    end: { type: "switch", switch: ib, leg: 0 },
    bed: a.bed,
    lead_start_m: 1,
    lead_end_m: 1,
  };
  return [
    { ...d, tracks: [...d.tracks, link] },
    { a: ia, b: ib, link: link.id },
  ];
}
