/**
 * Station marks in the style of the Berlin network maps: a stop of one line is a short tick in the line's
 * colour; where several lines stop, a white bar outlined in ink spans the lines that stop (lines that pass
 * without stopping run beside it); where lines meet from different directions (an interchange, also between
 * modes), each direction gets its bar and the bars are joined. The planner can choose circles, squares or
 * diamonds instead: a stop of one line is then that shape, white with the line's colour round it, and the bars
 * of several lines get square ends for squares and diamonds. Other city styles: London keeps the ticks and
 * rings the lines where several stop; Paris draws every stop as a small dot and rings interchanges; Hong Kong
 * draws every stop as a circle and keeps the bars.
 */
import { GAP, INK, LINE_W, type MapStyle, PAPER, type StationShape } from "./common";
import { callsAt, routeOf } from "./corridors";
import type { Pt } from "./layout";
import type { SchematicLine } from "./lines";
import type { DrawnLine } from "./paths";

/** A line drawn through a station: where (screen), which way it runs there (unit vector) and whether it stops. */
export interface StationHit {
  line: SchematicLine;
  p: Pt;
  d: Pt;
  stops: boolean;
  /** The line runs on through the station (it does not end there). */
  on: boolean;
}

/** Purpose: per station, the drawn lines through it (`StationHit`), from the drawn polylines. */
export function linesAtStations(
  drawn: readonly ({ line: SchematicLine } & DrawnLine)[],
  corner = 0,
): Map<number, StationHit[]> {
  const out = new Map<number, StationHit[]>();
  for (const x of drawn)
    routeOf(x.line).forEach((st, k) => {
      const j = x.at[k];
      if (j === undefined) return;
      const c = x.pts[j]!;
      const a = x.pts[j - 1] ?? c;
      const b = x.pts[j + 1] ?? c;
      // At a rounded corner the line runs inside the corner point: the mark sits on the curve (`pathD`).
      const l1 = Math.hypot(c[0] - a[0], c[1] - a[1]);
      const l2 = Math.hypot(b[0] - c[0], b[1] - c[1]);
      const r = Math.min(corner, l1 / 2, l2 / 2);
      const p: Pt =
        r > 0 && l1 > 1e-6 && l2 > 1e-6
          ? [
              c[0] + (0.25 * (a[0] - c[0]) * r) / l1 + (0.25 * (b[0] - c[0]) * r) / l2,
              c[1] + (0.25 * (a[1] - c[1]) * r) / l1 + (0.25 * (b[1] - c[1]) * r) / l2,
            ]
          : c;
      const dx = b[0] - a[0];
      const dy = b[1] - a[1];
      const len = Math.hypot(dx, dy);
      const list = out.get(st) ?? [];
      out.set(st, list);
      list.push({
        line: x.line,
        p,
        d: len > 1e-9 ? [dx / len, dy / len] : [1, 0],
        stops: callsAt(x.line, k),
        on: j > 0 && j < x.pts.length - 1,
      });
    });
  return out;
}

/** Bar sizes, px of the drawing: the ink outline and the white inside, across the lines. */
const BAR_OUT = LINE_W + 7;
const BAR_IN = LINE_W + 2.5;
/** The link between the bars of an interchange. */
const LINK_OUT = 7;
const LINK_IN = 3;
/** A tick: how far it reaches beyond the line and how thick it is. */
const TICK = 5;
const TICK_W = LINE_W * 0.75;

/** Purpose: the direction a vector runs in, as one of four undirected 45° steps (0 east–west … 3). */
function axis(d: Pt): number {
  const k = Math.round(Math.atan2(d[1], d[0]) / (Math.PI / 4));
  return ((k % 4) + 4) % 4;
}

const f = (v: number) => Math.round(v * 10) / 10;

/** The size of a lone line's circle, square or diamond: half its width, px. */
const SHAPE_R = LINE_W * 0.85;
const SHAPE_W = 2;

/**
 * Purpose: a station's mark. Inputs: the lines drawn through it, the direction its name is placed in (a tick
 * of a lone line points away from the other lines, else towards the name), whether lines run at 45° steps
 * (bars are then set square to the nearest step), the planner's shape and the map's city style (Berlin ticks
 * and bars when both are absent).
 */
export function StationMark({
  hits,
  label,
  straight,
  shape,
  style,
}: {
  hits: readonly StationHit[];
  label: Pt;
  straight: boolean;
  shape?: StationShape;
  style?: MapStyle;
}) {
  const stop = hits.filter((h) => h.stops);
  if (!stop.length) return null;
  const across = (d: Pt): Pt => {
    if (!straight) return [-d[1], d[0]];
    const a = (axis(d) * Math.PI) / 4;
    return [-Math.sin(a), Math.cos(a)];
  };
  // Lines side by side get one bar; lines apart (meeting from other directions) get bars of their own.
  const groups: StationHit[][] = [];
  for (const h of stop) {
    const near = groups.filter((g) => g.some((x) => Math.hypot(x.p[0] - h.p[0], x.p[1] - h.p[1]) <= GAP * 2));
    const merged = [h, ...near.flat()];
    for (const g of near) groups.splice(groups.indexOf(g), 1);
    groups.push(merged);
  }
  // The city styles' marks for a stop of one line, unless the planner chose a shape.
  if (stop.length === 1 && !shape && (style === "paris" || style === "hongkong")) {
    const h = stop[0]!;
    return (
      <circle
        cx={f(h.p[0])}
        cy={f(h.p[1])}
        r={style === "paris" ? LINE_W * 0.5 : SHAPE_R}
        fill={PAPER}
        stroke={h.line.color}
        strokeWidth={style === "paris" ? 1.5 : SHAPE_W}
      />
    );
  }
  if (stop.length === 1 && shape) {
    const h = stop[0]!;
    const [x, y] = h.p;
    const paint = { fill: PAPER, stroke: h.line.color, strokeWidth: SHAPE_W };
    if (shape === "circle") return <circle cx={f(x)} cy={f(y)} r={SHAPE_R} {...paint} />;
    const r = shape === "diamond" ? SHAPE_R * 1.3 : SHAPE_R;
    const pts =
      shape === "diamond"
        ? [
            [x, y - r],
            [x + r, y],
            [x, y + r],
            [x - r, y],
          ]
        : [
            [x - r, y - r],
            [x + r, y - r],
            [x + r, y + r],
            [x - r, y + r],
          ];
    return <polygon points={pts.map(([a, b]) => `${f(a!)},${f(b!)}`).join(" ")} {...paint} />;
  }
  if (stop.length === 1) {
    const h = stop[0]!;
    const n = across(h.d);
    // Away from the other lines drawn through the station; with none, towards the name.
    const cx = hits.reduce((a, x) => a + x.p[0], 0) / hits.length;
    const cy = hits.reduce((a, x) => a + x.p[1], 0) / hits.length;
    const off = (h.p[0] - cx) * n[0] + (h.p[1] - cy) * n[1];
    const side = Math.abs(off) > 0.5 ? Math.sign(off) : label[0] * n[0] + label[1] * n[1] < 0 ? -1 : 1;
    const from = LINE_W / 2 - 0.5;
    const to = LINE_W / 2 + TICK;
    return (
      <line
        x1={f(h.p[0] + n[0] * side * from)}
        y1={f(h.p[1] + n[1] * side * from)}
        x2={f(h.p[0] + n[0] * side * to)}
        y2={f(h.p[1] + n[1] * side * to)}
        stroke={h.line.color}
        strokeWidth={TICK_W}
        strokeLinecap="butt"
      />
    );
  }
  // One bar per direction, across the lines that stop.
  const bars = groups.map((g) => {
    // From one outermost line to the other (a round mark for one line).
    let a = g[0]!.p;
    let b = g[0]!.p;
    let far = -1;
    for (const x of g)
      for (const y of g) {
        const d = Math.hypot(x.p[0] - y.p[0], x.p[1] - y.p[1]);
        if (d > far) {
          far = d;
          a = x.p;
          b = y.p;
        }
      }
    return { a, b, c: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2] as Pt };
  });
  const links = bars.slice(1).map((x) => ({ a: bars[0]!.c, b: x.c }));
  const seg = (s: { a: Pt; b: Pt }, w: number, colour: string, key: string) => (
    <line
      key={key}
      x1={f(s.a[0])}
      y1={f(s.a[1])}
      x2={f(s.b[0])}
      y2={f(s.b[1])}
      stroke={colour}
      strokeWidth={w}
      strokeLinecap={shape === "square" || shape === "diamond" ? "square" : "round"}
    />
  );
  if (style === "london" || style === "paris") {
    // A white ring round the lines at each place they stop, joined by a white band edged in ink.
    const rings = bars.map((x) => ({
      c: x.c,
      r: Math.hypot(x.b[0] - x.a[0], x.b[1] - x.a[1]) / 2 + (style === "paris" ? 4 : 5),
    }));
    return (
      <g>
        {links.map((s, k) => seg(s, LINK_OUT + 2, INK, `lo${k}`))}
        {links.map((s, k) => seg(s, LINK_IN + 2, PAPER, `li${k}`))}
        {rings.map((x, k) => (
          <circle
            key={`r${k}`}
            cx={f(x.c[0])}
            cy={f(x.c[1])}
            r={f(x.r)}
            fill={PAPER}
            stroke={INK}
            strokeWidth={style === "paris" ? 2 : 2.5}
          />
        ))}
      </g>
    );
  }
  return (
    <g>
      {links.map((s, k) => seg(s, LINK_OUT, INK, `lo${k}`))}
      {bars.map((s, k) => seg(s, BAR_OUT, INK, `bo${k}`))}
      {links.map((s, k) => seg(s, LINK_IN, PAPER, `li${k}`))}
      {bars.map((s, k) => seg(s, BAR_IN, PAPER, `bi${k}`))}
    </g>
  );
}
