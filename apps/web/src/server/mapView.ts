/**
 * A picture of a part of the map for an agent (`view_map`): the project's network as the GIS export holds it
 * (street lines and stops, railway lines, stations and tracks, road depots), the streets from OpenStreetMap,
 * an agent scenario's stops and lines, and points the agent asks to mark, drawn as SVG in Web Mercator (north
 * up) with a coordinate grid and a scale bar. The API draws it as a PNG, over aerial imagery when asked.
 */
import { tileSpan } from "../features/street-lines/tiles";
import type { StreetInfo } from "../features/street-setup/types";
import type { Layer, LonLat } from "../features/gis-export/layers";

/** Most zoom-14 street tiles one picture loads (about 4 × 4 km at mid latitudes). */
export const MAX_VIEW_TILES = 16;
/** Largest picture, pixels a side. */
export const MAX_VIEW_PX = 1600;

/** An agent scenario's stops and routed lines, as the API passes them. */
export interface ViewScenario {
  stops: { id: string; name: string; lon: number; lat: number }[];
  lines: { id: string; name: string; colour: string | null; coords: LonLat[][] }[];
}

/** What the agent asked to see. `bbox` is already fitted to the picture's shape by the API. */
export interface MapViewAsk {
  bbox: [number, number, number, number];
  width: number;
  height: number;
  /** Draw the streets from OpenStreetMap. */
  streets: boolean;
  /** The picture goes over aerial imagery: no paper background, streets drawn light. */
  aerial: boolean;
  scenario?: ViewScenario | null;
  marks?: { at: LonLat; label?: string }[];
  /** Name the stations and stops. */
  labels: boolean;
}

/** What the bundle gives back. */
export interface MapView {
  svg: string;
  /** What was left out, with why. */
  notes: string[];
  /** How many of each thing are in the picture. */
  counts: Record<string, number>;
}

/** Purpose: Web Mercator x and y of a point in 0..1 of the world (y down). */
export function mercator([lon, lat]: LonLat): [number, number] {
  const s = Math.sin((Math.max(-85.0511, Math.min(85.0511, lat)) * Math.PI) / 180);
  return [(lon + 180) / 360, 0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)];
}

/** Purpose: the point at Web Mercator x and y. */
export function unmercator([x, y]: [number, number]): LonLat {
  return [x * 360 - 180, (Math.atan(Math.sinh(Math.PI * (1 - 2 * y))) * 180) / Math.PI];
}

const esc = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const fix = (v: number) => Math.round(v * 10) / 10;

/** Purpose: the projection of a picture: a point to its pixel. */
export function projector(ask: Pick<MapViewAsk, "bbox" | "width" | "height">) {
  const [w, s, e, n] = ask.bbox;
  const [x0, y0] = mercator([w, n]);
  const [x1, y1] = mercator([e, s]);
  return (p: LonLat): [number, number] => {
    const [x, y] = mercator(p);
    return [((x - x0) / (x1 - x0)) * ask.width, ((y - y0) / (y1 - y0)) * ask.height];
  };
}

/** Purpose: metres per pixel at the middle of the picture. */
export function metresPerPixel(ask: Pick<MapViewAsk, "bbox" | "width">): number {
  const [w, s, e, n] = ask.bbox;
  const lat = ((s + n) / 2) * (Math.PI / 180);
  return ((e - w) * 111_320 * Math.cos(lat)) / ask.width;
}

/** Purpose: the zoom-14 street tiles round a box, or null past `MAX_VIEW_TILES`. */
export function viewTiles(bbox: [number, number, number, number]): [number, number][] | null {
  // Counted before listing: a world-sized box is 268 million tiles (code review 2026-12-21, H2).
  const {
    range: [x0, x1, y0, y1],
    count,
  } = tileSpan(bbox);
  if (count > MAX_VIEW_TILES) return null;
  const out: [number, number][] = [];
  for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) out.push([x, y]);
  return out;
}

/** How wide each kind of street is drawn, by OSM `highway`. */
function streetWidth(cls: string): number {
  if (/^(motorway|trunk)/.test(cls)) return 5;
  if (/^primary/.test(cls)) return 4.2;
  if (/^secondary/.test(cls)) return 3.6;
  if (/^tertiary/.test(cls)) return 3;
  if (/^(residential|unclassified|living_street|busway)/.test(cls)) return 2.2;
  if (/^(footway|path|pedestrian|cycleway|steps|track)/.test(cls)) return 0.9;
  return 1.5;
}

/** A tidy step for grid lines: 1, 2 or 5 times a power of ten, near `raw`. */
function niceStep(raw: number): number {
  const p = 10 ** Math.floor(Math.log10(raw));
  const f = raw / p;
  return (f < 1.5 ? 1 : f < 3.5 ? 2 : f < 7.5 ? 5 : 10) * p;
}

/** Purpose: the picture's SVG. Inputs: what was asked, the project's layers and the streets. */
export function drawMapView(
  ask: MapViewAsk,
  layers: readonly Layer[],
  streets: readonly StreetInfo[],
): MapView {
  const { width: W, height: H } = ask;
  const px = projector(ask);
  const counts: Record<string, number> = {};
  const parts: string[] = [];
  const labels: string[] = [];
  const path = (pts: readonly LonLat[]) =>
    pts
      .map((p, i) => {
        const [x, y] = px(p);
        return `${i ? "L" : "M"}${fix(x)} ${fix(y)}`;
      })
      .join("");
  const inside = (p: LonLat, pad = 0) => {
    const [x, y] = px(p);
    return x >= -pad && y >= -pad && x <= W + pad && y <= H + pad;
  };
  const label = (p: LonLat, text: string, dy: number, colour = "#111") => {
    if (!ask.labels || !text) return;
    const [x, y] = px(p);
    labels.push(
      `<text x="${fix(x + 7)}" y="${fix(y + dy)}" font-size="12" fill="${colour}" stroke="#fff" stroke-width="3" paint-order="stroke">${esc(text)}</text>`,
    );
  };

  if (!ask.aerial) parts.push(`<rect width="${W}" height="${H}" fill="#f2efe9"/>`);

  // Streets: tunnels dashed, bridges with dark edges, main roads wider.
  if (streets.length) {
    const order = [...streets].sort(
      (a, b) => (a.layer ?? 0) - (b.layer ?? 0) || streetWidth(a.class) - streetWidth(b.class),
    );
    let n = 0;
    for (const s of order) {
      if (!s.coords.some((p) => inside(p, 50))) continue;
      n++;
      const w = streetWidth(s.class);
      const d = path(s.coords);
      if (s.bridge)
        parts.push(
          `<path d="${d}" fill="none" stroke="#555" stroke-width="${w + 2.4}" stroke-linecap="butt"/>`,
        );
      const colour = ask.aerial ? "rgba(255,255,255,0.75)" : s.main_road ? "#fcd27c" : "#fff";
      const casing = ask.aerial
        ? ""
        : `<path d="${d}" fill="none" stroke="#c9c2b6" stroke-width="${w + 1}" stroke-linecap="round" stroke-linejoin="round"/>`;
      if (!s.bridge && !s.tunnel && casing) parts.push(casing);
      parts.push(
        `<path d="${d}" fill="none" stroke="${colour}" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round"${s.tunnel ? ' stroke-dasharray="4 3" opacity="0.7"' : ""}/>`,
      );
      if (s.tram)
        parts.push(`<path d="${d}" fill="none" stroke="#7a3e9d" stroke-width="1" stroke-dasharray="3 2"/>`);
    }
    counts.streets = n;
  }

  // The project's network, as the GIS export holds it.
  const byName = new Map(layers.map((l) => [l.name, l]));
  const field = (l: Layer, f: { values: unknown[] }, name: string) =>
    f.values[l.fields.findIndex((x) => x.name === name)];
  const depots = byName.get("depots");
  if (depots) {
    let n = 0;
    for (const f of depots.features) {
      const ring = f.geometry as LonLat[];
      if (!ring.some((p) => inside(p, 20))) continue;
      n++;
      parts.push(`<path d="${path(ring)}Z" fill="rgba(120,120,120,0.35)" stroke="#444" stroke-width="1.2"/>`);
      label(ring[0]!, `Depot ${String(field(depots, f, "name") ?? "")}`, -4, "#333");
    }
    if (n) counts.depots = n;
  }
  const tracks = byName.get("rail_tracks");
  if (tracks) {
    let n = 0;
    for (const f of tracks.features) {
      const line = f.geometry as LonLat[];
      if (!line.some((p) => inside(p, 20))) continue;
      n++;
      parts.push(`<path d="${path(line)}" fill="none" stroke="#222" stroke-width="2.4"/>`);
      parts.push(
        `<path d="${path(line)}" fill="none" stroke="#fff" stroke-width="1" stroke-dasharray="5 5"/>`,
      );
    }
    if (n) counts.rail_tracks = n;
  }
  for (const name of ["rail_lines", "street_lines"] as const) {
    const l = byName.get(name);
    if (!l) continue;
    let n = 0;
    for (const f of l.features) {
      const line = f.geometry as LonLat[];
      if (!line.some((p) => inside(p, 20))) continue;
      n++;
      const colour = String(field(l, f, "colour") ?? "") || (name === "rail_lines" ? "#c0392b" : "#1f6fb2");
      parts.push(
        `<path d="${path(line)}" fill="none" stroke="${esc(colour)}" stroke-width="${name === "rail_lines" ? 4 : 3}" stroke-opacity="0.85" stroke-linecap="round" stroke-linejoin="round"/>`,
      );
    }
    if (n) counts[name] = n;
  }
  const stops = byName.get("street_stops");
  if (stops) {
    const seen = new Set<string>();
    for (const f of stops.features) {
      const p = f.geometry as LonLat;
      if (!inside(p)) continue;
      const key = `${p[0].toFixed(6)},${p[1].toFixed(6)}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const [x, y] = px(p);
      parts.push(
        `<circle cx="${fix(x)}" cy="${fix(y)}" r="4" fill="#fff" stroke="#1f6fb2" stroke-width="2"/>`,
      );
      label(p, String(field(stops, f, "name") ?? ""), -6, "#1f4f82");
    }
    if (seen.size) counts.street_stops = seen.size;
  }
  const stations = byName.get("rail_stations");
  if (stations) {
    let n = 0;
    for (const f of stations.features) {
      const p = f.geometry as LonLat;
      if (!inside(p)) continue;
      n++;
      const [x, y] = px(p);
      parts.push(
        `<circle cx="${fix(x)}" cy="${fix(y)}" r="6" fill="#fff" stroke="#111" stroke-width="2.4"/>`,
      );
      label(p, String(field(stations, f, "name") ?? ""), -8);
    }
    if (n) counts.rail_stations = n;
  }

  // An agent scenario: dashed lines, diamond stops.
  if (ask.scenario) {
    let lines = 0;
    for (const l of ask.scenario.lines)
      for (const c of l.coords)
        if (c.length > 1 && c.some((p) => inside(p, 20))) {
          lines++;
          parts.push(
            `<path d="${path(c)}" fill="none" stroke="${esc(l.colour ?? "#e67e22")}" stroke-width="3.4" stroke-dasharray="9 4" stroke-linecap="round"/>`,
          );
        }
    let stopsIn = 0;
    for (const s of ask.scenario.stops) {
      const p: LonLat = [s.lon, s.lat];
      if (!inside(p)) continue;
      stopsIn++;
      const [x, y] = px(p);
      parts.push(
        `<rect x="${fix(x - 4.5)}" y="${fix(y - 4.5)}" width="9" height="9" transform="rotate(45 ${fix(x)} ${fix(y)})" fill="#e67e22" stroke="#fff" stroke-width="1.6"/>`,
      );
      label(p, s.name, -7, "#8a4a0f");
    }
    counts.scenario_lines = lines;
    counts.scenario_stops = stopsIn;
  }

  // Marks: numbered pins.
  for (const [i, m] of (ask.marks ?? []).entries()) {
    const [x, y] = px(m.at);
    parts.push(
      `<circle cx="${fix(x)}" cy="${fix(y)}" r="9" fill="#d81b60" stroke="#fff" stroke-width="2"/>` +
        `<text x="${fix(x)}" y="${fix(y + 4)}" font-size="11" font-weight="bold" fill="#fff" text-anchor="middle">${i + 1}</text>`,
    );
    if (m.label)
      labels.push(
        `<text x="${fix(x + 12)}" y="${fix(y + 4)}" font-size="12" font-weight="bold" fill="#880e4f" stroke="#fff" stroke-width="3" paint-order="stroke">${esc(m.label)}</text>`,
      );
  }
  if (ask.marks?.length) counts.marks = ask.marks.length;

  // Grid of longitudes and latitudes, labelled at the edges, so a pixel can be read as a place.
  const [w, s, e, n] = ask.bbox;
  const grid: string[] = [];
  const digits = (step: number) => Math.max(0, Math.ceil(-Math.log10(step)));
  const lonStep = niceStep((e - w) / 5);
  const latStep = niceStep((n - s) / 5);
  for (let lon = Math.ceil(w / lonStep) * lonStep; lon <= e; lon += lonStep) {
    const [x] = px([lon, s]);
    grid.push(`<line x1="${fix(x)}" y1="0" x2="${fix(x)}" y2="${H}"/>`);
    if (x > 40 && x < W - 40)
      grid.push(
        `<text x="${fix(x + 2)}" y="12" font-size="10" fill="#000" stroke="#fff" stroke-width="2.5" paint-order="stroke">${lon.toFixed(digits(lonStep))}</text>`,
      );
  }
  for (let lat = Math.ceil(s / latStep) * latStep; lat <= n; lat += latStep) {
    const [, y] = px([w, lat]);
    grid.push(`<line x1="0" y1="${fix(y)}" x2="${W}" y2="${fix(y)}"/>`);
    if (y > 20 && y < H - 30)
      grid.push(
        `<text x="2" y="${fix(y - 2)}" font-size="10" fill="#000" stroke="#fff" stroke-width="2.5" paint-order="stroke">${lat.toFixed(digits(latStep))}</text>`,
      );
  }

  // Scale bar.
  const mpp = metresPerPixel(ask);
  const barM = niceStep((W / 5) * mpp);
  const barPx = barM / mpp;
  const scale =
    `<g font-size="11"><rect x="8" y="${H - 26}" width="${fix(barPx + 16)}" height="20" fill="#fff" opacity="0.85"/>` +
    `<path d="M16 ${H - 12}h${fix(barPx)}" stroke="#000" stroke-width="3"/>` +
    `<text x="${fix(16 + barPx / 2)}" y="${H - 15}" text-anchor="middle">${barM >= 1000 ? `${barM / 1000} km` : `${barM} m`}</text></g>`;

  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" font-family="sans-serif">` +
    parts.join("") +
    `<g stroke="#000" stroke-opacity="0.25" stroke-width="0.8">${grid.filter((g) => g.startsWith("<line")).join("")}</g>` +
    grid.filter((g) => g.startsWith("<text")).join("") +
    labels.join("") +
    scale +
    (ask.streets && streets.length
      ? `<text x="${W - 4}" y="${H - 4}" font-size="10" text-anchor="end" fill="#000" stroke="#fff" stroke-width="2.5" paint-order="stroke">Streets © OpenStreetMap contributors</text>`
      : "") +
    `</svg>`;
  return { svg, notes: [], counts };
}
