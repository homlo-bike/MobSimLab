import type { AreaDetail, AreaPolygon } from "./api";

/** Colours of the polygons by detail (blue: full, teal: main roads and railways). */
export const DETAIL_COLOUR: Record<AreaDetail, string> = { full: "#1d4ed8", main: "#0f766e" };

/**
 * Purpose: a small outline drawing of the polygons (equirectangular, north up), coloured by detail, so the
 * planner sees the area without opening the window.
 */
export function AreaOutline({ polygons, label }: { polygons: readonly AreaPolygon[]; label: string }) {
  const pts = polygons.flatMap((r) => r.ring);
  if (!pts.length) return null;
  const lat0 = pts.reduce((s, p) => s + p[1], 0) / pts.length;
  const kx = Math.cos((lat0 * Math.PI) / 180);
  const xs = pts.map((p) => p[0] * kx);
  const ys = pts.map((p) => -p[1]);
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const w = Math.max(x1 - x0, 1e-6);
  const h = Math.max(y1 - y0, 1e-6);
  const pad = Math.max(w, h) * 0.06;
  return (
    <svg
      role="img"
      aria-label={label}
      className="h-32 w-32 shrink-0 rounded-lg border border-slate-200 bg-slate-50"
      viewBox={`${x0 - pad} ${y0 - pad} ${w + 2 * pad} ${h + 2 * pad}`}
      preserveAspectRatio="xMidYMid meet"
    >
      {polygons.map((r) => (
        <polygon
          key={r.id}
          points={r.ring.map(([lon, lat]) => `${lon * kx},${-lat}`).join(" ")}
          fill={DETAIL_COLOUR[r.detail]}
          fillOpacity={0.18}
          stroke={DETAIL_COLOUR[r.detail]}
          strokeWidth={2}
          vectorEffect="non-scaling-stroke"
        />
      ))}
    </svg>
  );
}
