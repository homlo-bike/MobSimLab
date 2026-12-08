/**
 * A project opens on its own drawing, never on the map's start view over Europe. The map opened over Europe in a
 * new project (Damascus bug 3), in a project opened from a file without map data and in the static viewer (bug 23),
 * in Create after a navigation (Syria B055), and in a ferry-only project, whose ferry the project area did not read
 * (Beirut 1). Where a project without an area opens, and the area offered round its drawing, both come from
 * `drawnPoints` (src/shared/drawn-points.ts), used by the API and the web app alike.
 *
 * The check moves every place drawn in real drawings, one at a time, far away: the Damascus example (street lines,
 * railway, depots, cable car) and the Beirut coastal ferry. A place that does not move the drawn points is a place
 * the map would not open on. It also reads every drawing kind's outline for fields that hold places, so a new kind
 * or field holding a place has to be read or named with its reason.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { DRAWING_KINDS } from "../src/projects/drawings";
import { areaRoundDrawing, boxOf, drawnPoints } from "../src/projects/project-area";
import { readZip } from "../src/tool-runner/zip.mts";

const EXAMPLE = join(__dirname, "../../../examples/projects/damascus-tram-and-bus-network.mslab");
const LIMITS = { zipBytes: 1e9, entries: 1000, fileBytes: 1e9, totalBytes: 1e9, maxRatio: 1e9 };

/** The drawings of the Damascus example by kind (their documents). */
function damascus(): Record<string, unknown> {
  const files = readZip(new Uint8Array(readFileSync(EXAMPLE)), LIMITS);
  const out: Record<string, unknown> = {};
  for (const [name, buf] of files) {
    const m = /^data\/(.+)\.json$/.exec(name);
    if (m) out[m[1]!] = (JSON.parse(buf.toString("utf8")) as { doc: unknown }).doc;
  }
  return out;
}

/** The Beirut coastal ferry, a project with nothing drawn but the ferry (Beirut test, bug 1). */
const beirutFerry = (): Record<string, unknown> => ({
  "plugin-lines": JSON.parse(
    readFileSync(join(__dirname, "fixtures/beirut-ferry/plugin-lines.json"), "utf8"),
  ),
});

/**
 * Places in drawings that do not frame the project, by path (array positions as `[]`, plugin tools as `{}`; a path
 * ending in "." stands for everything under it), with why. A place that frames nothing and is not here fails.
 */
const NOT_FRAMED: Record<string, string> = {
  "rail-timetable.stops[].stop_lon": "the published stops of the railway's own stations, which are read",
  "schematic.origin": "where the network diagram is anchored, not a drawn place",
  "street-lines.lines[].view.": "the line's route as worked out from its points, which are read",
  "depots.depots[].layout.": "the depot's lanes and slots, inside its boundary, which is read",
  "plugin-lines.tools{}.noise.": "the noise model's copy of the line",
  "plugin-lines.tools{}.doc.calls[].via[]": "the ferry route between piers, which lies close to the piers",
  "plugin-lines.tools{}.doc.piers[].lonlat": "the piers, read as the ferry line's stops",
  "plugin-lines.tools{}.doc.zones[].ring[]": "fare zones round the piers",
  "plugin-lines.tools{}.doc.stations[].lonlat": "the cable car stations, read as its line's stops",
};
const notFramed = (path: string) =>
  Object.keys(NOT_FRAMED).some((k) => (k.endsWith(".") ? path.startsWith(k) : path === k));

/** Fields of the drawing outlines that hold places, and whether `drawnPoints` reads them or why not. */
const PLACE_FIELDS: Record<string, string> = {
  "street-lines.lines[].points[].lonlat": "read",
  "railway.origin": "read, with the stations' and tracks' metres round it",
  "junction-setups[].lonlat": "a junction of the OpenStreetMap streets, set up where the project's lines run",
  "signal-corridors.corridors[].junctions[].lonlat":
    "a junction of the OpenStreetMap streets with traffic lights, picked along a corridor of the project",
  "traffic-counts.counts[].lonlat":
    "a place where the planner counted cars, on the streets the project's lines use",
  "schematic.origin": "the network diagram's own drawing, not a place on the map",
  "scenarios.scenarios[].railway.origin": "saved copies of the design; the design itself frames the project",
  "scenarios.scenarios[].streetLines.lines[].points[].lonlat":
    "saved copies of the design; the design itself frames it",
  "regions.regions[].ring": "read",
  "cargo-bike.start": "read",
  "cargo-bike.destination": "read",
  "depots.depots[].boundary": "read",
  "depots.depots[].gates[].lonlat": "read",
  "depots.depots[].zones[].ring": "read",
  "demand.zones[].ring": "demand zones are made round the drawn lines, or drawn over them",
  "other-projects.layers[].snapshot.lines[].geometry.coordinates":
    "another project's network shown for reference; this project's own drawing frames it",
  "other-projects.layers[].snapshot.stops[].geometry.coordinates":
    "another project's stops and stations shown for reference; this project's own drawing frames it",
  "other-projects.layers[].snapshot.depots[].geometry.coordinates":
    "another project's depots shown for reference; this project's own drawing frames it",
  "other-projects.layers[].snapshot.tracks[].geometry.coordinates":
    "another project's railway track shown for reference; this project's own drawing frames it",
  "story.chapters[].view.center":
    "where a chapter of the story map looks; the project's own drawing frames it",
};

const isLonLat = (v: unknown): v is [number, number] =>
  Array.isArray(v) &&
  v.length === 2 &&
  typeof v[0] === "number" &&
  typeof v[1] === "number" &&
  Math.abs(v[0]) <= 180 &&
  Math.abs(v[1]) <= 90 &&
  // Places in the Levant, so a pair of other numbers is not taken for one.
  v[0] > 30 &&
  v[0] < 45 &&
  v[1] > 28 &&
  v[1] < 40;

/** A place in a drawing: its path for the report, and how to move it far away. */
interface Place {
  path: string;
  move: () => void;
  back: () => void;
}

/** Purpose: the places in a drawing document: [lon, lat] pairs, `stop_lon`/`stop_lat`, and the railway's metres. */
function places(kind: string, doc: unknown): Place[] {
  const out: Place[] = [];
  const walk = (v: unknown, path: string, rail: boolean) => {
    if (Array.isArray(v)) {
      v.forEach((x, i) => {
        if (isLonLat(x)) {
          const old = [...x];
          out.push({
            path: `${path}[]`,
            move: () => (v[i] = [x[0] + 40, x[1]]),
            back: () => (v[i] = old),
          });
        } else walk(x, `${path}[]`, rail);
      });
      return;
    }
    if (!v || typeof v !== "object") return;
    const o = v as Record<string, unknown>;
    if (rail && typeof o.x === "number" && typeof o.y === "number") {
      const x = o.x;
      out.push({ path: `${path}.x`, move: () => (o.x = x + 4_000_000), back: () => (o.x = x) });
    }
    if (typeof o.stop_lon === "number" && typeof o.stop_lat === "number") {
      const lon = o.stop_lon;
      out.push({
        path: `${path}.stop_lon`,
        move: () => (o.stop_lon = lon + 40),
        back: () => (o.stop_lon = lon),
      });
    }
    for (const [k, x] of Object.entries(o)) {
      // Plugin tools are keyed by tool id.
      const key = path === "plugin-lines.tools" ? "{}" : `.${k}`;
      if (isLonLat(x)) {
        const old = [...x];
        out.push({ path: `${path}${key}`, move: () => (o[k] = [x[0] + 40, x[1]]), back: () => (o[k] = old) });
      } else walk(x, `${path}${key}`, rail);
    }
  };
  walk(doc, kind, kind === "railway");
  return out;
}

/**
 * Purpose: the paths of places that do not frame the project: moving one 40° east (or 4,000 km for the railway's
 * metres) does not move the east edge of the drawn box. Each path is tried at up to 5 of its places.
 */
function unframed(docs: Record<string, unknown>): { tried: number; paths: string[] } {
  const all = Object.entries(docs).flatMap(([kind, doc]) => places(kind, doc));
  const east = boxOf(drawnPoints(docs))![2];
  const byPath = new Map<string, Place[]>();
  for (const p of all) byPath.set(p.path, [...(byPath.get(p.path) ?? []), p]);
  const paths: string[] = [];
  let tried = 0;
  for (const [path, list] of byPath) {
    const some = list.filter((_, i) => i % Math.max(1, Math.floor(list.length / 5)) === 0).slice(0, 5);
    const misses = some.filter((p) => {
      tried++;
      p.move();
      try {
        return boxOf(drawnPoints(docs))![2] <= east + 1;
      } finally {
        p.back();
      }
    });
    if (misses.length) paths.push(path);
  }
  return { tried, paths: paths.sort() };
}

describe("every place drawn frames the project the map opens on", () => {
  it.each([
    ["Damascus example", damascus],
    ["Beirut coastal ferry", beirutFerry],
  ] as const)("%s", (_name, load) => {
    const docs = load();
    expect(boxOf(drawnPoints(docs)), "the drawing frames nothing").not.toBeNull();
    const { tried, paths } = unframed(docs);
    // The scan found places to move.
    expect(tried).toBeGreaterThan(20);
    expect(paths.filter((p) => !notFramed(p))).toEqual([]);
  });

  it("names no place in NOT_FRAMED that the drawings do not hold", () => {
    const paths = [damascus(), beirutFerry()].flatMap((d) =>
      Object.entries(d).flatMap(([kind, doc]) => places(kind, doc).map((p) => p.path)),
    );
    const stale = Object.keys(NOT_FRAMED).filter(
      (k) => !paths.some((p) => (k.endsWith(".") ? p.startsWith(k) : p === k)),
    );
    expect(stale).toEqual([]);
  });

  it("each kind drawn on its own frames the project, and gets an area round it", () => {
    const docs = { ...damascus(), ...beirutFerry() };
    const alone = (kind: string) => ({ [kind]: docs[kind] });
    // Beirut 1: a ferry-only project had no area, so the map opened over Europe.
    for (const kind of ["street-lines", "railway", "depots", "plugin-lines"]) {
      const box = boxOf(drawnPoints(alone(kind)));
      expect(box, kind).not.toBeNull();
      expect(areaRoundDrawing(alone(kind), "test").length, kind).toBeGreaterThan(0);
    }
  });

  it("the scan sees a place the drawn points leave out", () => {
    // A depot gate is read; the same place under a name drawnPoints does not know is not.
    const docs = { depots: { depots: [{ boundary: [[36.3, 33.5]], spare: { lonlat: [36.31, 33.51] } }] } };
    expect(unframed(docs).paths).toEqual(["depots.depots[].spare.lonlat"]);
  });
});

describe("every field of the drawing outlines that holds a place is read or named", () => {
  const PLACE = /^(lonlat|ring|boundary|origin|start|destination|coordinates|bbox|lon|lat|centre|center)$/i;

  /** Purpose: the fields named like places in a kind's outline, as paths. */
  function placeFields(kind: string, schema: z.ZodType): string[] {
    const out: string[] = [];
    const walk = (n: unknown, path: string, depth: number) => {
      if (!n || typeof n !== "object" || depth > 40) return;
      const node = n as Record<string, unknown>;
      for (const [p, v] of Object.entries((node.properties ?? {}) as Record<string, unknown>)) {
        if (PLACE.test(p)) out.push(`${path}.${p}`);
        walk(v, `${path}.${p}`, depth + 1);
      }
      if (node.items) walk(node.items, `${path}[]`, depth + 1);
      for (const key of ["anyOf", "oneOf", "allOf"])
        if (Array.isArray(node[key])) for (const x of node[key] as unknown[]) walk(x, path, depth + 1);
    };
    walk(z.toJSONSchema(schema, { unrepresentable: "any", io: "input" }), kind, 0);
    return out;
  }

  const fields = Object.entries(DRAWING_KINDS).flatMap(([kind, { schema }]) =>
    placeFields(kind, schema as z.ZodType),
  );

  it("names every place field", () => {
    // The scan found the fields it should.
    expect(fields).toContain("street-lines.lines[].points[].lonlat");
    expect(fields.filter((f) => !(f in PLACE_FIELDS))).toEqual([]);
  });

  it("names no field that is gone", () => {
    expect(Object.keys(PLACE_FIELDS).filter((f) => !fields.includes(f))).toEqual([]);
  });
});
