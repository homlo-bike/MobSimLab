import { z } from "zod";
import type { BasemapsService } from "../basemaps/basemaps.service";
import { ESRI_MAX_ZOOM } from "../basemaps/esri.client";
import type { ProjectActor } from "../projects/projects.service";
import { type MapViewAsk, type ProjectRunsService, svgToPng } from "../simulation/project-runs";
import { AgentRefusal, Raw } from "./raw";
import type { RunToolHost } from "./run.tools";
import type { ScenariosService } from "./scenarios.service";

/**
 * Agent tools that give pictures (batch 8): `view_map`, a part of the map with the project's network, the
 * streets, an agent scenario and marked points, on a plain map or over the aerial imagery this MobSimLab has set
 * up (Esri World Imagery), as a PNG the agent looks at. Product owner 2026-12-09: agents need visual feedback.
 */

/** A picture refused for the agent. */
export class ViewToolError extends AgentRefusal {}

/** Most imagery tiles one picture loads. */
export const MAX_IMAGERY_TILES = 64;
/** Imagery is not fetched deeper than this, even where Esri has it. */
const IMAGERY_MAX_ZOOM = Math.min(19, ESRI_MAX_ZOOM);
const IMAGERY_ATTRIBUTION =
  "Imagery: Esri World Imagery (Powered by Esri; Esri, Maxar, Earthstar Geographics)";

const lonLat = z.tuple([z.number().min(-180).max(180), z.number().min(-85).max(85)]);

/** What the picture tools need. */
export interface ViewToolDeps {
  projectRuns: ProjectRunsService;
  scenarios: ScenariosService;
  basemaps?: BasemapsService;
}

/** Purpose: Web Mercator x and y of a point in 0..1 of the world (y down), as the bundle projects. */
function mercator([lon, lat]: [number, number]): [number, number] {
  const s = Math.sin((Math.max(-85.0511, Math.min(85.0511, lat)) * Math.PI) / 180);
  return [(lon + 180) / 360, 0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)];
}

function unmercator([x, y]: [number, number]): [number, number] {
  return [x * 360 - 180, (Math.atan(Math.sinh(Math.PI * (1 - 2 * y))) * 180) / Math.PI];
}

const round = (v: number, d: number) => Math.round(v * 10 ** d) / 10 ** d;

/**
 * Purpose: the box a picture shows: the box asked for (or the circle round a centre), widened so it has the
 * picture's shape in Web Mercator. Output: `[west, south, east, north]`.
 */
export function fitBox(
  want: { bbox?: [number, number, number, number]; center?: [number, number]; radius_m?: number },
  width: number,
  height: number,
): [number, number, number, number] {
  let box = want.bbox;
  if (!box) {
    const [lon, lat] = want.center!;
    const r = want.radius_m ?? 400;
    const dLat = r / 111_320;
    const dLon = r / (111_320 * Math.cos((lat * Math.PI) / 180));
    box = [lon - dLon, lat - dLat, lon + dLon, lat + dLat];
  }
  const [w, s, e, n] = box;
  if (!(w < e && s < n))
    throw new ViewToolError("bbox must be [west, south, east, north] with west < east and south < north");
  const [x0, y0] = mercator([w, n]);
  const [x1, y1] = mercator([e, s]);
  let [dx, dy] = [x1 - x0, y1 - y0];
  const [cx, cy] = [(x0 + x1) / 2, (y0 + y1) / 2];
  if (dx / dy > width / height) dy = (dx * height) / width;
  else dx = (dy * width) / height;
  const [W, N] = unmercator([cx - dx / 2, cy - dy / 2]);
  const [E, S] = unmercator([cx + dx / 2, cy + dy / 2]);
  return [round(W, 7), round(S, 7), round(E, 7), round(N, 7)];
}

/**
 * Purpose: the imagery tiles under a picture: the zoom whose pixels are about the picture's, and each tile's
 * place in it. Output: the zoom and the tiles, or null past `MAX_IMAGERY_TILES`.
 */
export function imageryTiles(
  box: [number, number, number, number],
  width: number,
  height: number,
): { z: number; tiles: { x: number; y: number; left: number; top: number; size: number }[] } | null {
  const [x0, y0] = mercator([box[0], box[3]]);
  const [x1, y1] = mercator([box[2], box[1]]);
  let z = Math.ceil(Math.log2(width / (256 * (x1 - x0))));
  z = Math.max(1, Math.min(IMAGERY_MAX_ZOOM, z));
  const n = 2 ** z;
  const tx0 = Math.floor(x0 * n);
  const tx1 = Math.floor(Math.min(x1 * n, n - 1e-9));
  const ty0 = Math.floor(y0 * n);
  const ty1 = Math.floor(Math.min(y1 * n, n - 1e-9));
  if ((tx1 - tx0 + 1) * (ty1 - ty0 + 1) > MAX_IMAGERY_TILES) return null;
  const size = width / (x1 - x0) / n;
  const tiles = [];
  for (let x = tx0; x <= tx1; x++)
    for (let y = ty0; y <= ty1; y++)
      tiles.push({
        x,
        y,
        left: (x / n - x0) * (width / (x1 - x0)),
        top: (y / n - y0) * (height / (y1 - y0)),
        size,
      });
  return { z, tiles };
}

/** Purpose: register the picture tools. */
export function registerViewTools(h: RunToolHost, d: ViewToolDeps): void {
  const { server, run } = h;
  const actor: ProjectActor = { userId: h.userId, role: h.role, ipHash: null, requestId: h.requestId };

  server.registerTool(
    "view_map",
    {
      title: "View the map",
      description:
        "A picture (PNG) of a part of a project's map to look at, north up: the project's street lines and stops, " +
        "railway lines, stations and tracks and depots, the streets from OpenStreetMap (main roads wider and " +
        "yellow, bridges with dark edges, tunnels dashed, tram rails purple), an agent scenario's stops (orange " +
        "diamonds) and lines (dashed), and up to 50 numbered points you mark, for example candidate stops. " +
        "background aerial draws it over the aerial imagery this MobSimLab has set up (Admin → Esri World Imagery) " +
        "to see what is on the ground: buildings, open space, street widths, parking. A grid labels longitudes " +
        "and latitudes at the edges and a scale bar gives metres; the answer gives the picture's box. Give a " +
        "centre with a radius (default 400 m) or a bbox. Streets are drawn for areas up to about 4 × 4 km.",
      inputSchema: {
        project_id: z.uuid().describe("project id from list_projects"),
        center: lonLat.optional().describe("[longitude, latitude] of the middle"),
        radius_m: z
          .number()
          .min(25)
          .max(20_000)
          .optional()
          .describe("metres from the centre to the nearest edge; default 400"),
        bbox: z
          .tuple([z.number(), z.number(), z.number(), z.number()])
          .optional()
          .describe("[west, south, east, north]; instead of center"),
        background: z.enum(["map", "aerial"]).default("map"),
        streets: z.boolean().default(true).describe("draw the streets from OpenStreetMap"),
        labels: z.boolean().default(true).describe("name stations and stops"),
        scenario_id: z.uuid().optional().describe("an agent scenario to draw over the project"),
        marks: z
          .array(z.object({ at: lonLat, label: z.string().trim().max(60).optional() }))
          .max(50)
          .optional()
          .describe("points to mark, numbered in order"),
        width: z.number().int().min(256).max(1600).default(1024),
        height: z.number().int().min(256).max(1600).default(1024),
      },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    run(
      "project:read",
      async (a: {
        project_id: string;
        center?: [number, number];
        radius_m?: number;
        bbox?: [number, number, number, number];
        background: "map" | "aerial";
        streets: boolean;
        labels: boolean;
        scenario_id?: string;
        marks?: { at: [number, number]; label?: string }[];
        width: number;
        height: number;
      }) => {
        if (!a.center && !a.bbox) throw new ViewToolError("give center (with radius_m) or bbox");
        const box = fitBox(a, a.width, a.height);
        const aerial = a.background === "aerial";
        let imagery: ReturnType<typeof imageryTiles> = null;
        if (aerial) {
          if (!d.basemaps || !(await d.basemaps.available()).includes("esri"))
            throw new ViewToolError(
              "this MobSimLab has no aerial imagery set up; an Admin sets up Esri World Imagery under Admin, or use background map",
            );
          imagery = imageryTiles(box, a.width, a.height);
          if (!imagery)
            throw new ViewToolError(
              "the area is too large for aerial imagery at this size; ask for a smaller area",
            );
        }
        let scenario: MapViewAsk["scenario"] = null;
        if (a.scenario_id) {
          const row = await d.scenarios.get(h.userId, a.scenario_id);
          const stops = new Map(row.doc.stops.map((s) => [s.id, s]));
          scenario = {
            stops: row.doc.stops.map((s) => ({ id: s.id, name: s.name, lon: s.lon, lat: s.lat })),
            lines: row.doc.lines.map((l) => {
              const routed = row.doc.routed[l.id]?.directions.map((x) => x.coords) ?? [];
              const straight = l.stop_ids.flatMap((id) => {
                const s = stops.get(id);
                return s ? [[s.lon, s.lat] as [number, number]] : [];
              });
              return {
                id: l.id,
                name: l.name,
                colour: l.colour ?? null,
                coords: routed.length ? routed : [l.route ?? straight],
              };
            }),
          };
        }
        const view = await d.projectRuns.mapView(actor, a.project_id, {
          bbox: box,
          width: a.width,
          height: a.height,
          streets: a.streets,
          aerial,
          scenario,
          labels: a.labels,
          ...(a.marks ? { marks: a.marks } : {}),
        });
        const notes = [...view.notes];
        let svg = view.svg;
        if (imagery) {
          const got = await Promise.all(
            imagery.tiles.map(async (t) => {
              try {
                const tile = await d.basemaps!.esriTile(imagery.z, t.x, t.y);
                if (!/^image\/(jpeg|png)$/.test(tile.contentType)) return "";
                const href = `data:${tile.contentType};base64,${tile.body.toString("base64")}`;
                const r = (v: number) => Math.round(v * 100) / 100;
                return `<image x="${r(t.left)}" y="${r(t.top)}" width="${r(t.size + 0.5)}" height="${r(t.size + 0.5)}" href="${href}" preserveAspectRatio="none"/>`;
              } catch {
                return "";
              }
            }),
          );
          const missing = got.filter((g) => !g).length;
          if (missing === got.length)
            throw new ViewToolError(
              "Esri gave no imagery for this area; try again later or use background map",
            );
          if (missing)
            notes.push(`${missing} of ${got.length} imagery tiles could not be fetched and are left blank`);
          // The tiles go under the map in its own root, not round it in a nested <svg>: resvg 2.6.2 draws a nested
          // <svg> as a clipped layer placed at its content's box, but keeps its canvas bounds unmoved, so when the
          // map's streets reach far above or left of the picture, a part drawn with opacity (a tunnel, the scale
          // bar) falls outside those bounds and resvg panics (geom.rs:27, unwrap on None).
          const open = /^<svg[^>]*>/.exec(view.svg)?.[0] ?? "";
          svg =
            open +
            got.join("") +
            view.svg.slice(open.length).replace(/<\/svg>\s*$/, "") +
            `<text x="${a.width - 4}" y="${a.height - 16}" font-size="${Math.min(10, Math.floor((a.width - 8) / (IMAGERY_ATTRIBUTION.length * 0.55)))}" text-anchor="end" fill="#000" stroke="#fff" stroke-width="2.5" paint-order="stroke">${IMAGERY_ATTRIBUTION}</text>` +
            `</svg>`;
        }
        let png: Buffer;
        try {
          png = Buffer.from(await svgToPng(svg, 1));
        } catch (e) {
          throw new ViewToolError(
            `the map could not be drawn as an image (${e instanceof Error ? e.message : String(e)}); try another area or background map`,
          );
        }
        const mpp =
          ((box[2] - box[0]) * 111_320 * Math.cos((((box[1] + box[3]) / 2) * Math.PI) / 180)) / a.width;
        return new Raw([
          {
            type: "text",
            text: JSON.stringify(
              {
                bbox: box,
                width: a.width,
                height: a.height,
                metres_per_pixel: Math.round(mpp * 100) / 100,
                background: a.background,
                projection:
                  "Web Mercator, north up: longitude grows evenly left to right; latitude grows upward (evenly enough at street scale); read places off the grid labels",
                shown: view.counts,
                ...(aerial ? { imagery: { zoom: imagery!.z, attribution: IMAGERY_ATTRIBUTION } } : {}),
                ...(notes.length ? { notes } : {}),
              },
              null,
              1,
            ),
          },
          { type: "image", data: png.toString("base64"), mimeType: "image/png" },
        ]);
      },
    ),
  );
}
