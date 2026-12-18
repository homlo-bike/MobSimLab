/**
 * Schematic layout in the browser (ADR-0025 fallback, ADR-0041): stations start at their geographic place and
 * are moved until every edge runs at a multiple of 45° (octilinear), edges are not too short, and stations
 * keep apart. Long runs without stops (an airport bus, a suburban branch) can be shortened, so they do not
 * squeeze the centre into a corner. Stations the planner dragged stay where they put them. Positions are metres
 * east and north of the diagram's origin, so a dragged station keeps its place when lines are added.
 */
import type { LonLat } from "../street-lines/types";
import type { SchematicNetwork } from "./lines";
import { routeOf } from "./corridors";
import { hashText } from "../../projects/inputKey";
import { codeVersion, recallAnswer, rememberAnswer } from "../../projects/keptAnswers";

export type Pt = [number, number];

/** Purpose: metres east and north of `origin` for a point (equirectangular). */
export function project(origin: LonLat, p: LonLat): Pt {
  const k = 111_320;
  return [(p[0] - origin[0]) * k * Math.cos((origin[1] * Math.PI) / 180), (p[1] - origin[1]) * k];
}

/** Purpose: an origin for a network that stays put when stations move a little: the mean, to 0.01°. */
export function defaultOrigin(net: SchematicNetwork): LonLat {
  if (!net.stations.length) return [0, 0];
  const m = (i: 0 | 1) => net.stations.reduce((a, s) => a + s.lonlat[i], 0) / net.stations.length;
  return [Math.round(m(0) * 100) / 100, Math.round(m(1) * 100) / 100];
}

/** Purpose: the distinct station pairs the lines are drawn between (stops and stations passed, `routeOf`), as `[a, b]` with `a < b`. */
export function edgesOf(net: SchematicNetwork, lines = net.lines): [number, number][] {
  const seen = new Set<string>();
  const out: [number, number][] = [];
  for (const l of lines) {
    const r = routeOf(l);
    for (let i = 1; i < r.length; i++) {
      const a = Math.min(r[i - 1]!, r[i]!);
      const b = Math.max(r[i - 1]!, r[i]!);
      const k = `${a}-${b}`;
      if (a === b || seen.has(k)) continue;
      seen.add(k);
      out.push([a, b]);
    }
  }
  return out;
}

/** Purpose: the median of a list (0 when empty). */
function median(v: number[]): number {
  if (!v.length) return 0;
  const s = [...v].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)]!;
}

/** Purpose: the direction (radians) at a multiple of 45° nearest to a vector's direction. */
export function octilinear(dx: number, dy: number): number {
  const step = Math.PI / 4;
  return Math.round(Math.atan2(dy, dx) / step) * step;
}

/** Longest section without stops offered for shortening, in typical sections (0: keep ground lengths). */
export const LONG_RUN_CHOICES = [0, 2, 3, 5] as const;
/** Default longest section: three typical sections. */
export const DEFAULT_LONG_RUN = 3;

/**
 * Purpose: the stations on one side of a section: those reached from `from` without using the section `a`–`b`.
 * Output: the set, or null when `from` also reaches the other end (the section is not a bridge).
 */
function sideOf(adj: readonly number[][], a: number, b: number, from: number): Set<number> | null {
  const other = from === a ? b : a;
  const seen = new Set<number>([from]);
  const stack = [from];
  while (stack.length) {
    const i = stack.pop()!;
    for (const j of adj[i]!) {
      if ((i === a && j === b) || (i === b && j === a) || seen.has(j)) continue;
      if (j === other) return null;
      seen.add(j);
      stack.push(j);
    }
  }
  return seen;
}

/**
 * Purpose: start places with long runs shortened (FR-SCH-01): every section longer than `maxLen` whose removal
 * splits the network (an airport bus, the end of a branch) is shortened to `maxLen` by moving the whole part
 * beyond it towards the rest, so that part keeps its own shape. The part moved is the one without stations the
 * planner placed, else the smaller one, else the one farther from the middle. Sections in a loop are left to
 * the layout's springs.
 * Inputs: geographic places (metres), the sections, the longest allowed length (metres), which stations are
 * placed by the planner. Output: new places; the input is not changed.
 */
export function shortenLongRuns(
  geo: readonly Pt[],
  edges: readonly [number, number][],
  maxLen: number,
  fixed: readonly boolean[],
): Pt[] {
  const pos: Pt[] = geo.map((p) => [p[0], p[1]]);
  if (!(maxLen > 0) || !pos.length) return pos;
  const adj: number[][] = pos.map(() => []);
  for (const [a, b] of edges) {
    adj[a]!.push(b);
    adj[b]!.push(a);
  }
  const mid: Pt = [
    pos.reduce((s, p) => s + p[0], 0) / pos.length,
    pos.reduce((s, p) => s + p[1], 0) / pos.length,
  ];
  const len = ([a, b]: readonly [number, number]) =>
    Math.hypot(pos[b]![0] - pos[a]![0], pos[b]![1] - pos[a]![1]);
  // Longest first, so a chain of long runs is shortened from its far end inwards consistently.
  const order = edges.filter((e) => len(e) > maxLen).sort((x, y) => len(y) - len(x));
  for (const e of order) {
    const [a, b] = e;
    const l = len(e);
    if (l <= maxLen) continue;
    const sideA = sideOf(adj, a, b, a);
    if (!sideA) continue;
    const sideB = sideOf(adj, a, b, b)!;
    const pinned = (s: Set<number>) => [...s].some((i) => fixed[i]);
    const far = (s: Set<number>) =>
      [...s].reduce((m, i) => Math.max(m, Math.hypot(pos[i]![0] - mid[0], pos[i]![1] - mid[1])), 0);
    let moveB: boolean;
    if (pinned(sideA) !== pinned(sideB)) moveB = pinned(sideA);
    else if (pinned(sideA)) continue;
    else if (sideA.size !== sideB.size) moveB = sideB.size < sideA.size;
    else moveB = far(sideB) >= far(sideA);
    // Move the chosen part along the section towards the other end by the extra length.
    const k = (l - maxLen) / l;
    const dx = (pos[b]![0] - pos[a]![0]) * k;
    const dy = (pos[b]![1] - pos[a]![1]) * k;
    for (const i of moveB ? sideB : sideA) {
      pos[i]![0] += moveB ? -dx : dx;
      pos[i]![1] += moveB ? -dy : dy;
    }
  }
  return pos;
}

export interface LayoutResult {
  /** Diagram position of every station, metres from the origin. */
  pos: Pt[];
  /** The typical edge length (median of the geographic edge lengths), metres: the diagram's unit. */
  unit: number;
}

/**
 * Purpose: lay out a network octilinearly.
 * Inputs: the network, the diagram origin, the planner's pinned positions by station key, whether to
 * straighten edges to 45° steps (off: geographic positions, only spread apart), and the longest section
 * without stops in typical sections (0 keeps ground lengths; see `shortenLongRuns`), and LOOM's places by
 * station key (`loom.ts`; the stations go there, scaled to the diagram unit, instead of being moved step by step).
 * Output: a position per station and the diagram unit. No side effects; deterministic.
 */
export function layout(
  net: SchematicNetwork,
  origin: LonLat,
  pins: Readonly<Record<string, Pt>> = {},
  straighten = true,
  longRun = 0,
  base: Readonly<Record<string, LonLat>> | null = null,
): LayoutResult {
  const ask: LayoutAsk = { net, origin, pins, straighten, longRun, base };
  // The same network laid out again (the Schematic opened again, or a layout saved with the project): the kept
  // result, copied.
  const key = layoutKey(ask);
  const known = knownLayout(key);
  if (known) return known;
  const out = layoutOf(ask);
  keepLayout(key, out);
  return copyLayout(out);
}

/** What a layout is worked out from (the arguments of `layout`). */
export interface LayoutAsk {
  net: SchematicNetwork;
  origin: LonLat;
  pins: Readonly<Record<string, Pt>>;
  straighten: boolean;
  longRun: number;
  base: Readonly<Record<string, LonLat>> | null;
}

/** Purpose: the fingerprint of a layout's inputs, the key it is kept under. */
export function layoutKey(a: LayoutAsk): string {
  return hashText(
    JSON.stringify([
      LAYOUT_VERSION,
      a.net.stations.map((st) => [st.key, st.lonlat]),
      edgesOf(a.net),
      a.origin,
      Object.entries(a.pins).sort(([x], [y]) => (x < y ? -1 : x > y ? 1 : 0)),
      a.straighten,
      a.longRun,
      a.base,
    ]),
  );
}

/**
 * Purpose: the layout kept for the page or saved with the project under a key, copied, or null.
 * Side effects: marks it as the most recently used.
 */
export function knownLayout(key: string): LayoutResult | null {
  let out = laidOut.get(key);
  if (out) laidOut.delete(key);
  else {
    const saved = recallAnswer(key);
    if (!saved) return null;
    out = JSON.parse(saved) as LayoutResult;
    if (laidOut.size >= KEEP_LAYOUTS) laidOut.delete(laidOut.keys().next().value!);
  }
  laidOut.set(key, out);
  return copyLayout(out);
}

/**
 * Purpose: keep a layout worked out for a key (here or in a worker), for the page and with the project.
 * Side effects: the project's kept answers are saved shortly after.
 */
export function keepLayout(key: string, out: LayoutResult): void {
  rememberAnswer(key, JSON.stringify(out));
  if (laidOut.has(key)) laidOut.delete(key);
  else if (laidOut.size >= KEEP_LAYOUTS) laidOut.delete(laidOut.keys().next().value!);
  laidOut.set(key, copyLayout(out));
}

/**
 * Purpose: work out a layout, without the kept ones (what a worker runs; it takes seconds for thousands of
 * stations). Output: as `layout`.
 */
export function layoutOf(a: LayoutAsk): LayoutResult {
  return a.base
    ? placeAt(a.net, a.origin, a.pins, a.base)
    : layoutNow(a.net, a.origin, a.pins, a.straighten, a.longRun);
}

/**
 * Purpose: the stations where the planner pinned them, the others at their places on the ground, with the
 * layout's unit: what shows while the layout is worked out away from the page and no earlier one fits.
 */
export function groundLayout(a: LayoutAsk): LayoutResult {
  const ground = a.net.stations.map((s) => project(a.origin, s.lonlat));
  const unit = Math.max(
    50,
    median(
      edgesOf(a.net).map(([x, y]) =>
        Math.hypot(ground[y]![0] - ground[x]![0], ground[y]![1] - ground[x]![1]),
      ),
    ),
  );
  const pos = a.net.stations.map((s, i): Pt => {
    const p = a.pins[s.key];
    return p ? [p[0], p[1]] : ground[i]!;
  });
  return { pos, unit };
}

const copyLayout = (l: LayoutResult): LayoutResult => ({
  pos: l.pos.map((p) => [p[0], p[1]]),
  unit: l.unit,
});

/** The layout code's version in the fingerprint of a kept layout. */
const LAYOUT_VERSION = codeVersion(import.meta.url);

/** Layouts kept for the page, by the fingerprint of their inputs (least recently used first). */
const laidOut = new Map<string, LayoutResult>();
const KEEP_LAYOUTS = 8;

function layoutNow(
  net: SchematicNetwork,
  origin: LonLat,
  pins: Readonly<Record<string, Pt>>,
  straighten: boolean,
  longRun: number,
): LayoutResult {
  const ground = net.stations.map((s) => project(origin, s.lonlat));
  const fixed = net.stations.map((s) => s.key in pins);
  const edges = edgesOf(net);
  const unit = Math.max(
    50,
    median(edges.map(([a, b]) => Math.hypot(ground[b]![0] - ground[a]![0], ground[b]![1] - ground[a]![1]))),
  );
  const maxEdge = longRun > 0 ? unit * longRun : Infinity;
  // The places the layout starts from and is weakly pulled back to: the ground, with long runs shortened.
  const geo = longRun > 0 ? shortenLongRuns(ground, edges, maxEdge, fixed) : ground;
  const pos: Pt[] = net.stations.map((s, i) => {
    const p = pins[s.key];
    return p ? [p[0], p[1]] : [geo[i]![0], geo[i]![1]];
  });
  const minEdge = unit * 0.7;
  const minGap = unit * 0.55;
  const n = pos.length;
  const clear = unit * 0.35;
  const cell = Math.max(minGap, clear);
  const iterations = straighten ? 400 : 120;
  // What each step moves each station by, and by how many pulls and pushes: made once, cleared each step.
  const mx = new Float64Array(n);
  const my = new Float64Array(n);
  const count = new Int32Array(n);
  const after: number[] = [];
  for (let it = 0; it < iterations; it++) {
    const rate = 0.5 * (1 - it / iterations) + 0.05;
    mx.fill(0);
    my.fill(0);
    count.fill(0);
    // Each edge pulls its ends towards the nearest 45° direction, at least `minEdge` long.
    for (const [a, b] of edges) {
      const pa = pos[a]!;
      const pb = pos[b]!;
      const dx = pb[0] - pa[0];
      const dy = pb[1] - pa[1];
      const len = Math.hypot(dx, dy) || 1e-6;
      const ang = straighten ? octilinear(dx, dy) : Math.atan2(dy, dx);
      const want = Math.min(Math.max(len, minEdge), Math.max(maxEdge, minEdge));
      const tx = Math.cos(ang) * want;
      const ty = Math.sin(ang) * want;
      const ex = (tx - dx) / 2;
      const ey = (ty - dy) / 2;
      mx[a]! -= ex;
      my[a]! -= ey;
      mx[b]! += ex;
      my[b]! += ey;
      count[a]!++;
      count[b]!++;
    }
    // Stations closer than `minGap` push apart (only stations in neighbouring grid cells can be that close;
    // they are taken in the same order as checking every pair, so the result is the same).
    const near = nearGrid(pos, edges, cell, clear);
    for (let i = 0; i < n; i++)
      for (const j of near.stationsAfter(i, after)) {
        const dx = pos[j]![0] - pos[i]![0];
        const dy = pos[j]![1] - pos[i]![1];
        const d = Math.hypot(dx, dy);
        if (d >= minGap) continue;
        const ux = d > 1e-6 ? dx / d : Math.cos(i + j);
        const uy = d > 1e-6 ? dy / d : Math.sin(i + j);
        const push = (minGap - d) / 2;
        mx[i]! -= ux * push;
        my[i]! -= uy * push;
        mx[j]! += ux * push;
        my[j]! += uy * push;
        count[i]!++;
        count[j]!++;
      }
    // A station must not sit on a section it does not belong to: push it off sideways (only sections whose
    // box, widened by `clear`, covers the station's grid cell can be that close; in the sections' order).
    for (let i = 0; i < n; i++)
      for (const e of near.sectionsAt(i)) {
        const [a, b] = edges[e]!;
        if (a === i || b === i) continue;
        const pa = pos[a]!;
        const pb = pos[b]!;
        const ex = pb[0] - pa[0];
        const ey = pb[1] - pa[1];
        const l2 = ex * ex + ey * ey;
        if (l2 < 1e-9) continue;
        const t = ((pos[i]![0] - pa[0]) * ex + (pos[i]![1] - pa[1]) * ey) / l2;
        if (t <= 0.05 || t >= 0.95) continue;
        const cx = pa[0] + ex * t;
        const cy = pa[1] + ey * t;
        let dx = pos[i]![0] - cx;
        let dy = pos[i]![1] - cy;
        let d = Math.hypot(dx, dy);
        if (d >= clear) continue;
        if (d < 1e-6) {
          dx = -ey;
          dy = ex;
          d = Math.sqrt(l2);
        }
        const push = clear - d;
        mx[i]! += (dx / d) * push;
        my[i]! += (dy / d) * push;
        mx[a]! -= (dx / d) * push * 0.5;
        my[a]! -= (dy / d) * push * 0.5;
        mx[b]! -= (dx / d) * push * 0.5;
        my[b]! -= (dy / d) * push * 0.5;
        count[i]!++;
        count[a]!++;
        count[b]!++;
      }
    for (let i = 0; i < n; i++) {
      if (fixed[i] || !count[i]) continue;
      // A weak pull back to the geographic place keeps the map recognisable.
      const pull = straighten ? 0.004 : 0.02;
      const gx = (geo[i]![0] - pos[i]![0]) * pull;
      const gy = (geo[i]![1] - pos[i]![1]) * pull;
      pos[i]![0] += (mx[i]! / count[i]!) * rate * 2 + gx;
      pos[i]![1] += (my[i]! / count[i]!) * rate * 2 + gy;
    }
  }
  if (straighten) {
    // Make nearly straight sections exactly straight, so they are not drawn with a small jog.
    const near = unit * 0.3;
    for (let pass = 0; pass < 12; pass++)
      for (const [a, b] of edges) {
        if (fixed[a] && fixed[b]) continue;
        const pa = pos[a]!;
        const pb = pos[b]!;
        const dx = pb[0] - pa[0];
        const dy = pb[1] - pa[1];
        // Where each end must move (dx, dy) to make the section horizontal, vertical or diagonal.
        let fix: Pt | null = null;
        if (Math.abs(dy) < near && Math.abs(dy) < Math.abs(dx)) fix = [0, dy];
        else if (Math.abs(dx) < near && Math.abs(dx) < Math.abs(dy)) fix = [dx, 0];
        else {
          const diff = Math.abs(dx) - Math.abs(dy);
          if (Math.abs(diff) < near)
            fix = Math.abs(dx) > Math.abs(dy) ? [Math.sign(dx) * diff, 0] : [0, -Math.sign(dy) * diff];
        }
        if (!fix || (Math.abs(fix[0]) < 1e-6 && Math.abs(fix[1]) < 1e-6)) continue;
        // Move b by `fix` towards a (or a away by the opposite), split between the free ends.
        const wa = fixed[a] ? 0 : fixed[b] ? 1 : 0.5;
        const wb = 1 - wa;
        pa[0] += fix[0] * wa;
        pa[1] += fix[1] * wa;
        pb[0] -= fix[0] * wb;
        pb[1] -= fix[1] * wb;
      }
  }
  return { pos, unit };
}

/**
 * Purpose: the diagram at LOOM's places: web mercator (the projection LOOM lays out in, so its 45° steps stay
 * 45°), scaled so the typical section is as long as on the ground and centred where the ground network is;
 * stations LOOM did not place stay on the ground, and stations the planner moved stay where they put them.
 */
function placeAt(
  net: SchematicNetwork,
  origin: LonLat,
  pins: Readonly<Record<string, Pt>>,
  base: Readonly<Record<string, LonLat>>,
): LayoutResult {
  const ground = net.stations.map((s) => project(origin, s.lonlat));
  const edges = edgesOf(net);
  const groundLen = edges.map(([a, b]) =>
    Math.hypot(ground[b]![0] - ground[a]![0], ground[b]![1] - ground[a]![1]),
  );
  const unit = Math.max(50, median(groundLen));
  const rad = Math.PI / 180;
  const merc = net.stations.map((s): Pt | null => {
    const p = base[s.key];
    return p ? [p[0] * rad, Math.log(Math.tan(Math.PI / 4 + (p[1] * rad) / 2))] : null;
  });
  const mercLen = edges.flatMap(([a, b]) => {
    const pa = merc[a];
    const pb = merc[b];
    return pa && pb ? [Math.hypot(pb[0] - pa[0], pb[1] - pa[1])] : [];
  });
  const k = unit / (median(mercLen) || 1);
  const placed = net.stations.flatMap((_, i) => (merc[i] ? [i] : []));
  const mean = (v: Pt[], j: 0 | 1) => (v.length ? v.reduce((a, p) => a + p[j], 0) / v.length : 0);
  const gc: Pt = [
    mean(
      placed.map((i) => ground[i]!),
      0,
    ),
    mean(
      placed.map((i) => ground[i]!),
      1,
    ),
  ];
  const mc: Pt = [
    mean(
      placed.map((i) => merc[i]!),
      0,
    ),
    mean(
      placed.map((i) => merc[i]!),
      1,
    ),
  ];
  const pos = net.stations.map((s, i): Pt => {
    const pin = pins[s.key];
    if (pin) return [pin[0], pin[1]];
    const m = merc[i];
    return m ? [gc[0] + (m[0] - mc[0]) * k, gc[1] + (m[1] - mc[1]) * k] : [ground[i]![0], ground[i]![1]];
  });
  return { pos, unit };
}

/**
 * Purpose: a grid over the stations for the layout's close-range forces, so each step looks at nearby stations
 * and sections only, not every pair (a city-wide network of ~500 stations took seconds).
 * Inputs: station places, sections, the grid cell size (at least the push-apart distance) and the clearance
 * round sections. Output: for a station, the later stations in its own and the eight neighbouring cells, and
 * the sections whose box widened by `clear` touches its cell; both in increasing order.
 */
/** A section whose widened box covers at most this many grid cells is filed in all of them. */
const BOX_CELLS = 400;
/** A section over more columns or rows than this is checked against every station instead of filed. */
const MAX_COLUMNS = 20_000;

function nearGrid(pos: readonly Pt[], edges: readonly [number, number][], cell: number, clear: number) {
  const cx = (x: number) => Math.floor(x / cell);
  // A number per cell (cells within ±2^20 of the origin on each axis, far beyond any network).
  const key = (x: number, y: number) => (x + 1_048_576) * 2_097_152 + (y + 1_048_576);
  const stations = new Map<number, number[]>();
  pos.forEach((p, i) => {
    const k = key(cx(p[0]), cx(p[1]));
    const list = stations.get(k);
    if (list) list.push(i);
    else stations.set(k, [i]);
  });
  const sections = new Map<number, number[]>();
  const everywhere: number[] = [];
  edges.forEach(([a, b], e) => {
    const pa = pos[a]!;
    const pb = pos[b]!;
    const x0 = cx(Math.min(pa[0], pb[0]) - clear);
    const x1 = cx(Math.max(pa[0], pb[0]) + clear);
    const y0 = cx(Math.min(pa[1], pb[1]) - clear);
    const y1 = cx(Math.max(pa[1], pb[1]) + clear);
    // A section across more columns than any network has (a station pinned far away by mistake) is checked
    // against every station, as filing it would take longer than that.
    if (!Number.isFinite(x0 + x1 + y0 + y1) || x1 - x0 > MAX_COLUMNS || y1 - y0 > MAX_COLUMNS) {
      everywhere.push(e);
      return;
    }
    const file = (k: number) => {
      const list = sections.get(k);
      if (list) list.push(e);
      else sections.set(k, [e]);
    };
    // A short section in every cell of its box widened by the clearance; a longer one only in the cells within
    // the clearance of it, column by column: in each column the part of the
    // section within the clearance of it east–west, widened by the clearance north–south. A long diagonal
    // section (a run across open country on a national network, whose diagram unit is set by the short town
    // sections) was filed in every cell of its box, and making these cells again in every step held the page
    // for many seconds.
    if ((x1 - x0 + 1) * (y1 - y0 + 1) <= BOX_CELLS) {
      for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) file(key(x, y));
      return;
    }
    const [ax, ay, bx, by] = [pa[0], pa[1], pb[0], pb[1]];
    for (let x = x0; x <= x1; x++) {
      let lo = 0;
      let hi = 1;
      if (bx !== ax) {
        const t0 = (x * cell - clear - ax) / (bx - ax);
        const t1 = ((x + 1) * cell + clear - ax) / (bx - ax);
        lo = Math.max(0, Math.min(t0, t1));
        hi = Math.min(1, Math.max(t0, t1));
        if (lo > hi) continue;
      }
      const ya = ay + (by - ay) * lo;
      const yb = ay + (by - ay) * hi;
      for (let y = cx(Math.min(ya, yb) - clear); y <= cx(Math.max(ya, yb) + clear); y++) file(key(x, y));
    }
  });
  const cellOf = (i: number) => [cx(pos[i]![0]), cx(pos[i]![1])] as const;
  return {
    stationsAfter(i: number, out: number[] = []): number[] {
      const [x, y] = cellOf(i);
      out.length = 0;
      for (let dx = -1; dx <= 1; dx++)
        for (let dy = -1; dy <= 1; dy++)
          for (const j of stations.get(key(x + dx, y + dy)) ?? []) if (j > i) out.push(j);
      return out.sort((p, q) => p - q);
    },
    sectionsAt(i: number): number[] {
      const [x, y] = cellOf(i);
      const here = sections.get(key(x, y)) ?? [];
      if (!everywhere.length) return here;
      return [...here, ...everywhere].sort((p, q) => p - q);
    },
  };
}

/**
 * Purpose: where a dragged station goes with snapping on: on the nearest 45° ray from one of its neighbours,
 * when the pointer is within `tolerance` of it; else the pointer itself.
 */
export function snapToNeighbours(p: Pt, neighbours: readonly Pt[], tolerance: number): Pt {
  let best: Pt = p;
  let bestD = tolerance;
  for (const q of neighbours) {
    const dx = p[0] - q[0];
    const dy = p[1] - q[1];
    const ang = octilinear(dx, dy);
    const ux = Math.cos(ang);
    const uy = Math.sin(ang);
    const t = Math.max(0, dx * ux + dy * uy);
    const s: Pt = [q[0] + ux * t, q[1] + uy * t];
    const d = Math.hypot(p[0] - s[0], p[1] - s[1]);
    if (d < bestD) {
      bestD = d;
      best = s;
    }
  }
  return best;
}
