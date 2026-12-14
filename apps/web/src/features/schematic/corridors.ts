/**
 * Shared corridors of the schematic: a line that runs past stations without stopping (an express, an
 * intercity on a regional line's track) is drawn through those stations alongside the lines that stop there,
 * as on the Berlin network maps, instead of as a separate line straight from stop to stop. Worked out from the
 * service lines alone (no track build), so the diagram can be drawn at once.
 */
import { distanceM, type SchematicLine, type SchematicNetwork } from "./lines";

/** A detour through other stations is taken while it is at most this much longer than the straight line. */
const DETOUR = 1.2;
/** A stop passed on a routed street must lie this close to the line's route, m. */
const NEAR_ROUTE_M = 150;

/** Purpose: the stations a line is drawn through: its stops and the stations it passes (`withCorridors`). */
export function routeOf(l: SchematicLine): number[] {
  return l.through ?? l.stops;
}

/** Purpose: whether a line calls at the `k`-th station of its route (`routeOf`). */
export function callsAt(l: SchematicLine, k: number): boolean {
  return l.calls ? l.calls[k] !== false : true;
}

/**
 * Purpose: the lines that can share a corridor: rail lines with rail lines (the same railway), buses and BRT
 * on the street, trams on the street; cable cars and ferries do not share.
 */
function groupOf(l: SchematicLine): string | null {
  if (l.id.startsWith("rail:")) return "rail";
  if (l.id.startsWith("plugin:")) return null;
  return l.layer === "bus" || l.layer === "brt" ? "road" : l.layer;
}

/** Purpose: the distance from a point to a polyline, m (good enough at city scale: planar in degrees). */
function nearRoute(p: readonly [number, number], path: readonly (readonly [number, number])[]): number {
  let best = Infinity;
  for (let i = 1; i < path.length; i++) {
    const a = path[i - 1]!;
    const b = path[i]!;
    const k = Math.cos((p[1] * Math.PI) / 180);
    const ax = (a[0] - p[0]) * k;
    const ay = a[1] - p[1];
    const bx = (b[0] - p[0]) * k;
    const by = b[1] - p[1];
    const dx = bx - ax;
    const dy = by - ay;
    const l2 = dx * dx + dy * dy;
    const t = l2 > 0 ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / l2)) : 0;
    best = Math.min(best, Math.hypot(ax + dx * t, ay + dy * t) * 111_320);
  }
  return best;
}

/**
 * Purpose: the shortest way from `a` to `b` over the sections of a corridor graph, not using the section
 * `a`–`b` itself, no longer than `limit` metres. Output: the stations from `a` to `b`, or null.
 */
function detour(
  adj: ReadonlyMap<number, ReadonlyMap<number, number>>,
  a: number,
  b: number,
  limit: number,
): number[] | null {
  const dist = new Map<number, number>([[a, 0]]);
  const prev = new Map<number, number>();
  const open = new Set<number>([a]);
  while (open.size) {
    let u = -1;
    let du = Infinity;
    for (const x of open) {
      const d = dist.get(x)!;
      if (d < du || (d === du && x < u)) {
        du = d;
        u = x;
      }
    }
    open.delete(u);
    if (u === b) break;
    for (const [v, w] of adj.get(u) ?? []) {
      if ((u === a && v === b) || (u === b && v === a)) continue;
      const d = du + w;
      if (d > limit || d >= (dist.get(v) ?? Infinity)) continue;
      dist.set(v, d);
      prev.set(v, u);
      open.add(v);
    }
  }
  if (!prev.has(b)) return null;
  const out = [b];
  while (out[0] !== a) out.unshift(prev.get(out[0]!)!);
  return out;
}

/**
 * Purpose: the network with every line's route through the stations it passes: a section between two stops
 * is drawn through other stations when lines of the same kind (rail, street) stop at them along a way at most
 * 20 % longer than the straight line (and, for a routed street line, close to its route). Lines keep their
 * stops; `through` and `calls` are added for drawing (`routeOf`, `callsAt`). Deterministic.
 */
export function withCorridors(net: SchematicNetwork): SchematicNetwork {
  const groups = new Map<string, Map<number, Map<number, number>>>();
  for (const l of net.lines) {
    const g = groupOf(l);
    if (!g) continue;
    const adj = groups.get(g) ?? new Map<number, Map<number, number>>();
    groups.set(g, adj);
    for (let k = 1; k < l.stops.length; k++) {
      const a = l.stops[k - 1]!;
      const b = l.stops[k]!;
      const w = distanceM(net.stations[a]!.lonlat, net.stations[b]!.lonlat);
      for (const [x, y] of [
        [a, b],
        [b, a],
      ] as const) {
        const m = adj.get(x) ?? new Map<number, number>();
        adj.set(x, m);
        m.set(y, w);
      }
    }
  }
  let changed = false;
  const lines = net.lines.map((l) => {
    const g = groupOf(l);
    const adj = g ? groups.get(g) : undefined;
    if (!adj) return l;
    const through: number[] = [l.stops[0]!];
    const calls: boolean[] = [true];
    for (let k = 1; k < l.stops.length; k++) {
      const a = l.stops[k - 1]!;
      const b = l.stops[k]!;
      const straight = distanceM(net.stations[a]!.lonlat, net.stations[b]!.lonlat);
      const way = detour(adj, a, b, straight * DETOUR + 1);
      const path = l.paths[k - 1];
      const routed = !!path && path.length > 2;
      const passed = way?.slice(1, -1) ?? [];
      const fits =
        passed.length > 0 &&
        (!routed || passed.every((s) => nearRoute(net.stations[s]!.lonlat, path) <= NEAR_ROUTE_M));
      for (const s of fits ? passed : []) {
        through.push(s);
        calls.push(false);
      }
      through.push(b);
      calls.push(true);
    }
    if (through.length === l.stops.length) return l;
    changed = true;
    return { ...l, through, calls };
  });
  return changed ? { ...net, lines } : net;
}
