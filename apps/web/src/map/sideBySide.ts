import type { ExpressionSpecification } from "maplibre-gl";

/** A point, `[lon, lat]`. */
type Pt = readonly [number, number] | [number, number];

/** One polyline of a line to draw: `group` is the line it belongs to (lines of one group never move apart). */
export interface SidedInput<P, C extends Pt = Pt> {
  coords: readonly C[];
  group: string;
  props: P;
}

/** A run of a polyline drawn at one place: `off` is its slot across the shared stretch (0 alone, ±0.5 for two…). */
export interface SidedRun<P, C extends Pt = Pt> {
  coords: C[];
  props: P;
  off: number;
}

/** About 10 cm: points closer than this count as the same, so lines routed over the same ways share stretches. */
const ROUND = 1e6;
const key = (p: Pt) => `${Math.round(p[0] * ROUND)},${Math.round(p[1] * ROUND)}`;

/**
 * Purpose: draw lines that share a stretch (the same street lane or the same track) side by side instead of on top
 * of one another, as transit maps do: each segment shared by several lines gives each line a slot across it, in a
 * steady order, and each polyline is cut into runs of one slot.
 * Inputs: the polylines, each with its line (`group`) and what to keep with it.
 * Output: the runs, each with `off`: the slot from the middle in line widths, signed along the run's own
 * direction, so MapLibre's `line-offset` (right of the direction drawn) puts the lines apart whichever way each
 * one runs. A polyline nobody else shares is one run with `off` 0.
 */
export function sideBySide<P, C extends Pt = Pt>(items: readonly SidedInput<P, C>[]): SidedRun<P, C>[] {
  // The lines on each segment (either way), in the lines' own order, and the way the first of them runs along it:
  // the slots count across the segment that way, so they stay on one side all along a stretch two lines share.
  const order = new Map<string, number>();
  for (const it of items) if (!order.has(it.group)) order.set(it.group, order.size);
  const on = new Map<string, { groups: string[]; from: string }>();
  for (const it of items)
    for (let i = 1; i < it.coords.length; i++) {
      const [a, b] = [key(it.coords[i - 1]!), key(it.coords[i]!)];
      if (a === b) continue;
      const k = a < b ? `${a}|${b}` : `${b}|${a}`;
      const seg = on.get(k) ?? { groups: [], from: a };
      if (!seg.groups.includes(it.group)) seg.groups.push(it.group);
      on.set(k, seg);
    }
  for (const seg of on.values()) seg.groups.sort((x, y) => order.get(x)! - order.get(y)!);

  const out: SidedRun<P, C>[] = [];
  for (const it of items) {
    let run: SidedRun<P, C> | null = null;
    for (let i = 1; i < it.coords.length; i++) {
      const p: C = it.coords[i - 1]!;
      const q: C = it.coords[i]!;
      const [a, b] = [key(p), key(q)];
      let off: number = run?.off ?? 0;
      if (a !== b) {
        const seg = on.get(a < b ? `${a}|${b}` : `${b}|${a}`)!;
        const slot = seg.groups.indexOf(it.group) - (seg.groups.length - 1) / 2;
        // Run the other way round, right is left.
        off = seg.from === a ? slot : -slot || 0;
      }
      if (run && run.off === off) run.coords.push(q);
      else {
        const next: SidedRun<P, C> = { coords: [p, q], props: it.props, off };
        out.push(next);
        run = next;
      }
    }
  }
  return out;
}

/**
 * Purpose: the `line-offset` of a layer drawn side by side: the feature's slot (`off`) times the spacing, px,
 * added to the layer's own offset (a number or a zoom curve's outputs).
 */
export function sideOffset(
  spacingPx: number,
  own: number | ExpressionSpecification = 0,
): ExpressionSpecification {
  const slot = ["*", ["coalesce", ["get", "off"], 0], spacingPx];
  if (typeof own === "number") return (own === 0 ? slot : ["+", own, slot]) as ExpressionSpecification;
  // A zoom curve must stay at the top of the expression: add the slot to each of its outputs.
  const curve = [...own] as unknown[];
  for (let i = 4; i < curve.length; i += 2) curve[i] = ["+", curve[i], slot];
  return curve as ExpressionSpecification;
}
