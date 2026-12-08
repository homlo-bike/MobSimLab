/**
 * The time-space diagram of a corridor (#282): time across, distance along the corridor up; at each junction
 * its corridor street's green in green and the rest of the cycle in red; the green bands of the wave each way;
 * and, after a run, the street line vehicles' paths.
 */
import { useI18n } from "../../i18n/i18n";
import { clock } from "../journey-planner/format";

/** A junction's row: its name, where it is along the corridor and its greens within the cycle. */
export interface DiagramRow {
  name: string;
  at_m: number;
  /** When the corridor street has green, s from a time that is a multiple of the cycle: (start, end). */
  greens: readonly (readonly [number, number])[];
}

/** A band of the green wave: its first departure (absolute, s), length, and arrival at each row from it. */
export interface DiagramBand {
  start_s: number;
  width_s: number;
  /** Travel time from the band's first junction to each row, s (A from the first, B from the last). */
  travel_s: readonly number[];
}

/** A line vehicle's pass along the corridor: its colour and `[t, m]` points. */
export interface DiagramPath {
  color: string;
  points: readonly (readonly number[])[];
}

const W = 640;
const H = 240;
const LEFT = 8;
const RIGHT = 8;
const TOP = 10;
const BOTTOM = 22;

/**
 * Purpose: the diagram as SVG.
 * Inputs: the cycle; the rows (first junction at the bottom); the time shown (`from_s` for `span_s`); the
 * bands each way; the paths; the label of the time ticks.
 */
export function CorridorDiagram({
  cycle_s,
  rows,
  from_s,
  span_s,
  bandA,
  bandB,
  paths = [],
  title,
  tickLabel = clock,
}: {
  cycle_s: number;
  rows: readonly DiagramRow[];
  from_s: number;
  span_s: number;
  bandA?: DiagramBand;
  bandB?: DiagramBand;
  paths?: readonly DiagramPath[];
  title: string;
  /** A time tick's text; the clock time by default. */
  tickLabel?: (s: number) => string;
}) {
  const { t } = useI18n();
  const length = Math.max(1, ...rows.map((r) => r.at_m));
  const x = (s: number) => LEFT + ((s - from_s) / span_s) * (W - LEFT - RIGHT);
  const y = (m: number) => H - BOTTOM - (m / length) * (H - TOP - BOTTOM);
  const to = from_s + span_s;
  const c = Math.max(1, cycle_s);
  const firstCycle = Math.floor(from_s / c) - 1;
  const lastCycle = Math.ceil(to / c) + 1;
  const bars = rows.flatMap((r, i) => {
    const out: { key: string; x0: number; x1: number; green: boolean }[] = [
      { key: `r${i}`, x0: x(from_s), x1: x(to), green: false },
    ];
    for (let k = firstCycle; k <= lastCycle; k++)
      for (const [a, b] of r.greens) {
        const s0 = Math.max(from_s, k * c + a);
        const s1 = Math.min(to, k * c + b);
        if (s1 > s0) out.push({ key: `g${i}-${k}-${a}`, x0: x(s0), x1: x(s1), green: true });
      }
    return out.map((o) => ({ ...o, y: y(r.at_m) }));
  });
  const band = (b: DiagramBand | undefined, dir: "a" | "b") => {
    if (!b || b.width_s <= 0 || rows.length < 2) return [];
    const order = dir === "a" ? rows.map((_, i) => i) : rows.map((_, i) => rows.length - 1 - i);
    const out: string[] = [];
    for (let k = firstCycle - 1; k <= lastCycle; k++) {
      const start = b.start_s + k * c;
      const left = order.map((i) => `${x(start + b.travel_s[i]!)},${y(rows[i]!.at_m)}`);
      const right = [...order]
        .reverse()
        .map((i) => `${x(start + b.width_s + b.travel_s[i]!)},${y(rows[i]!.at_m)}`);
      out.push([...left, ...right].join(" "));
    }
    return out;
  };
  // Time ticks every cycle, labelled.
  const ticks: number[] = [];
  for (let k = Math.ceil(from_s / c); k * c <= to; k++) ticks.push(k * c);
  const every = Math.max(1, Math.ceil(ticks.length / 6));
  return (
    <figure className="m-0">
      <svg
        viewBox={`0 0 ${W} ${H}`}
        role="img"
        aria-label={title}
        className="w-full rounded border border-slate-200 bg-white"
      >
        <defs>
          <clipPath id="corridor-clip">
            <rect x={LEFT} y={0} width={W - LEFT - RIGHT} height={H - BOTTOM + 2} />
          </clipPath>
        </defs>
        <g clipPath="url(#corridor-clip)">
          {band(bandA, "a").map((pts, i) => (
            <polygon key={`a${i}`} points={pts} fill="#2563eb" fillOpacity={0.14} stroke="none" />
          ))}
          {band(bandB, "b").map((pts, i) => (
            <polygon key={`b${i}`} points={pts} fill="#9333ea" fillOpacity={0.14} stroke="none" />
          ))}
          {bars.map((b) => (
            <line
              key={b.key}
              x1={b.x0}
              x2={b.x1}
              y1={b.y}
              y2={b.y}
              stroke={b.green ? "#16a34a" : "#dc2626"}
              strokeWidth={b.green ? 5 : 3}
            />
          ))}
          {paths.map((p, i) => (
            <polyline
              key={`p${i}`}
              points={p.points
                .filter((q) => q[0]! >= from_s - 60 && q[0]! <= to + 60)
                .map((q) => `${x(q[0]!)},${y(q[1]!)}`)
                .join(" ")}
              fill="none"
              stroke={p.color}
              strokeWidth={1.5}
            />
          ))}
        </g>
        {ticks.map((s, i) => (
          <g key={s}>
            <line x1={x(s)} x2={x(s)} y1={H - BOTTOM} y2={H - BOTTOM + 4} stroke="#94a3b8" />
            {i % every === 0 && (
              <text x={x(s)} y={H - 6} fontSize={10} textAnchor="middle" fill="#475569">
                {tickLabel(s)}
              </text>
            )}
          </g>
        ))}
      </svg>
      <figcaption className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-slate-600">
        <span>
          <span className="mr-1 inline-block h-1.5 w-4 align-middle" style={{ background: "#16a34a" }} />
          {t("corridor.diagram.green")}
        </span>
        <span>
          <span className="mr-1 inline-block h-1 w-4 align-middle" style={{ background: "#dc2626" }} />
          {t("corridor.diagram.red")}
        </span>
        {bandA && (
          <span>
            <span className="mr-1 inline-block h-2 w-4 align-middle" style={{ background: "#2563eb33" }} />
            {t("corridor.diagram.bandA")}
          </span>
        )}
        {bandB && (
          <span>
            <span className="mr-1 inline-block h-2 w-4 align-middle" style={{ background: "#9333ea33" }} />
            {t("corridor.diagram.bandB")}
          </span>
        )}
        {paths.length > 0 && <span>{t("corridor.diagram.paths")}</span>}
      </figcaption>
    </figure>
  );
}
