// @vitest-environment node
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { geoJson, kml, shapefile } from "../src/features/gis-export/formats";
import { writeZip } from "../src/features/gtfs/zip";
import { geoPackage } from "../src/features/gis-export/geopackage";
import { lineLengthM, projectLayers, type Layer, type LonLat } from "../src/features/gis-export/layers";
import { record, sqliteFile, varint } from "../src/features/gis-export/sqlite";
import { readZip } from "../src/features/gtfs/zip";
import type { DepotsDoc } from "../src/features/depots/types";
import type { Network, RailView } from "../src/features/railways/types";
import type { StreetLinesDoc } from "../src/features/street-lines/saved";

type Row = Record<string, unknown>;
interface Db {
  prepare(sql: string): { all(...args: unknown[]): Row[]; get(...args: unknown[]): Row | undefined };
  close(): void;
}
/** SQLite itself (Node's own), to read back what the hand-written writer made. */
function open(bytes: Uint8Array): Db {
  const { DatabaseSync } = process.getBuiltinModule("node:sqlite") as unknown as {
    DatabaseSync: new (path: string, options?: { readOnly?: boolean }) => Db;
  };
  const path = join(mkdtempSync(join(tmpdir(), "gpkg-")), "out.gpkg");
  writeFileSync(path, bytes);
  return new DatabaseSync(path, { readOnly: true });
}

const line = (n: number, lon0 = 36.2): LonLat[] =>
  Array.from({ length: n }, (_, i) => [lon0 + i * 1e-4, 33.5 + (i % 7) * 1e-5]);

const layers: Layer[] = [
  {
    name: "street_lines",
    title: "Street lines",
    geometry: "LineString",
    fields: [
      { name: "name", type: "text" },
      { name: "headw_min", type: "real" },
      { name: "direction", type: "integer" },
    ],
    features: [
      { geometry: line(3), values: ["Line 1 – دمشق", 7.5, 0] },
      // Long enough to spill over several pages.
      { geometry: line(2000), values: ["Ring", 10, 1] },
      { geometry: line(2), values: [null, null, null] },
    ],
  },
  {
    name: "street_stops",
    title: "Stops",
    geometry: "Point",
    fields: [
      { name: "name", type: "text" },
      { name: "seq", type: "integer" },
    ],
    // Enough rows for a table of several levels of pages.
    features: Array.from({ length: 30_000 }, (_, i) => ({
      geometry: [36.2 + (i % 200) * 1e-4, 33.5 + Math.floor(i / 200) * 1e-4] as LonLat,
      values: [`Stop ${i + 1}`, i - 5],
    })),
  },
  {
    name: "depots",
    title: "Depots",
    geometry: "Polygon",
    fields: [{ name: "name", type: "text" }],
    features: [
      {
        geometry: [
          [36.3, 33.5],
          [36.301, 33.5],
          [36.301, 33.501],
          [36.3, 33.501],
          [36.3, 33.5],
        ],
        values: ['Depot <East> & "co"'],
      },
    ],
  },
];

describe("SQLite writer", () => {
  it("writes variable-length integers and records as SQLite does", () => {
    expect(varint(0)).toEqual([0]);
    expect(varint(127)).toEqual([0x7f]);
    expect(varint(128)).toEqual([0x81, 0x00]);
    expect(varint(-1)).toEqual([0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff]);
    // NULL, 1, 300, "ab", 1.5
    expect([...record([null, 1, 300, "ab", { real: 1.5 }])]).toEqual([
      6, 0, 9, 2, 17, 7, 0x01, 0x2c, 0x61, 0x62, 0x3f, 0xf8, 0, 0, 0, 0, 0, 0,
    ]);
  });

  it("makes a file SQLite reads, with a schema too long for the first page", () => {
    const tables = Array.from({ length: 60 }, (_, i) => ({
      name: `t${i}`,
      sql: `CREATE TABLE t${i} (id INTEGER PRIMARY KEY, label TEXT /* ${"x".repeat(80)} */)`,
      rows: [{ rowid: i + 1, values: [null, `row of ${i}`] }],
    }));
    const db = open(sqliteFile(tables, { applicationId: 7, userVersion: 3 }));
    expect(db.prepare("PRAGMA integrity_check").all()).toEqual([{ integrity_check: "ok" }]);
    expect(db.prepare("SELECT count(*) AS n FROM sqlite_master").get()).toEqual({ n: 60 });
    expect(db.prepare("SELECT id, label FROM t59").all()).toEqual([{ id: 60, label: "row of 59" }]);
    expect(db.prepare("PRAGMA application_id").get()).toEqual({ application_id: 7 });
    db.close();
  });
});

describe("GeoPackage", () => {
  const db = open(geoPackage(layers, new Date("2026-11-30T12:00:00Z")));

  it("is a sound SQLite file marked as a GeoPackage 1.3", () => {
    expect(db.prepare("PRAGMA integrity_check").all()).toEqual([{ integrity_check: "ok" }]);
    expect(db.prepare("PRAGMA foreign_key_check").all()).toEqual([]);
    expect(db.prepare("PRAGMA application_id").get()).toEqual({ application_id: 0x47504b47 });
    expect(db.prepare("PRAGMA user_version").get()).toEqual({ user_version: 10300 });
    expect(db.prepare("SELECT srs_id, organization FROM gpkg_spatial_ref_sys ORDER BY srs_id").all()).toEqual(
      [
        { srs_id: -1, organization: "NONE" },
        { srs_id: 0, organization: "NONE" },
        { srs_id: 4326, organization: "EPSG" },
      ],
    );
  });

  it("lists every layer with its box and geometry type, found through the indexes", () => {
    const c = db.prepare("SELECT * FROM gpkg_contents WHERE table_name = ?").get("depots")!;
    expect(c).toMatchObject({
      data_type: "features",
      identifier: "depots",
      srs_id: 4326,
      last_change: "2026-11-30T12:00:00.000Z",
    });
    expect(c.min_x).toBeCloseTo(36.3, 9);
    expect(c.max_y).toBeCloseTo(33.501, 9);
    expect(
      db.prepare("SELECT table_name FROM gpkg_contents WHERE identifier = ?").get("street_stops"),
    ).toEqual({
      table_name: "street_stops",
    });
    expect(
      db
        .prepare(
          "SELECT table_name, geometry_type_name AS g, z, m FROM gpkg_geometry_columns ORDER BY table_name",
        )
        .all(),
    ).toEqual([
      { table_name: "depots", g: "POLYGON", z: 0, m: 0 },
      { table_name: "street_lines", g: "LINESTRING", z: 0, m: 0 },
      { table_name: "street_stops", g: "POINT", z: 0, m: 0 },
    ]);
  });

  it("keeps the attributes and the geometry of every feature", () => {
    const rows = db
      .prepare("SELECT fid, name, headw_min, direction, length(geom) AS bytes FROM street_lines")
      .all();
    expect(rows).toEqual([
      { fid: 1, name: "Line 1 – دمشق", headw_min: 7.5, direction: 0, bytes: 40 + 9 + 48 },
      { fid: 2, name: "Ring", headw_min: 10, direction: 1, bytes: 40 + 9 + 32_000 },
      { fid: 3, name: null, headw_min: null, direction: null, bytes: 40 + 9 + 32 },
    ]);
    expect(db.prepare("SELECT typeof(headw_min) AS t FROM street_lines WHERE fid = 2").get()).toEqual({
      t: "real",
    });
    // The long line, whole: its last point.
    const g = db.prepare("SELECT geom FROM street_lines WHERE fid = 2").get()!.geom as Uint8Array;
    const v = new DataView(g.buffer, g.byteOffset, g.byteLength);
    expect([g[0], g[1], v.getInt32(4, true), v.getUint32(41, true), v.getUint32(45, true)]).toEqual([
      0x47, 0x50, 4326, 2, 2000,
    ]);
    expect(v.getFloat64(g.length - 16, true)).toBeCloseTo(36.2 + 1999e-4, 9);
    expect(
      db.prepare("SELECT count(*) AS n, min(seq) AS lo, max(fid) AS hi FROM street_stops").get(),
    ).toEqual({
      n: 30_000,
      lo: -5,
      hi: 30_000,
    });
    expect(db.prepare("SELECT name, seq FROM street_stops WHERE fid = ?").get(23_456)).toEqual({
      name: "Stop 23456",
      seq: 23_450,
    });
    expect(db.prepare("SELECT seq FROM sqlite_sequence WHERE name = 'street_stops'").get()).toEqual({
      seq: 30_000,
    });
  });
});

describe("GeoJSON, KML and Shapefile", () => {
  it("writes GeoJSON with the attributes as properties", () => {
    const fc = JSON.parse(geoJson(layers[2]!));
    expect(fc.features[0].geometry.type).toBe("Polygon");
    expect(fc.features[0].geometry.coordinates[0]).toHaveLength(5);
    expect(fc.features[0].properties).toEqual({ name: 'Depot <East> & "co"' });
    expect(JSON.parse(geoJson(layers[0]!)).features[2].properties.name).toBeNull();
  });

  it("writes KML with a folder per layer and names safe for XML", () => {
    const text = kml([layers[0]!, layers[2]!], "Test & project");
    expect(text.startsWith('<?xml version="1.0" encoding="UTF-8"?>')).toBe(true);
    expect(text).toContain("<name>Test &amp; project</name>");
    expect([...text.matchAll(/<Folder><name>([^<]*)<\/name>/g)].map((m) => m[1])).toEqual([
      "street_lines",
      "depots",
    ]);
    expect(text.match(/<Placemark>/g)).toHaveLength(4);
    expect(text).toContain("<name>Depot &lt;East&gt; &amp; &quot;co&quot;</name>");
    const ring = /<LinearRing><coordinates>([^<]*)<\/coordinates>/.exec(text)![1]!;
    expect(ring.split(" ")).toHaveLength(5);
    expect(ring.split(" ")[0]).toBe("36.3,33.5");
    expect(text).toContain('<Data name="headw_min"><value>7.5</value></Data>');
    // Every tag that opens closes.
    const open = (text.match(/<[A-Za-z][^>]*>/g) ?? []).length;
    expect((text.match(/<\/[A-Za-z]+>/g) ?? []).length).toBe(open);
  });

  it("writes Shapefile geometry, index and attributes that agree with each other", () => {
    const f = shapefile(layers[0]!);
    const shp = new DataView((f.shp as Uint8Array).buffer);
    const shx = new DataView((f.shx as Uint8Array).buffer);
    expect(shp.getInt32(0)).toBe(9994);
    expect(shp.getInt32(24) * 2).toBe((f.shp as Uint8Array).length);
    expect(shp.getInt32(32, true)).toBe(3);
    expect(shx.getInt32(24) * 2).toBe(100 + 8 * 3);
    // The index leads to each record: its number and its length.
    for (let i = 0; i < 3; i++) {
      const at = shx.getInt32(100 + 8 * i) * 2;
      expect(shp.getInt32(at)).toBe(i + 1);
      expect(shp.getInt32(at + 4)).toBe(shx.getInt32(104 + 8 * i));
      expect(shp.getInt32(at + 8, true)).toBe(3);
    }
    const second = shx.getInt32(108) * 2;
    expect(shp.getInt32(second + 8 + 40, true)).toBe(2000);
    const dbf = f.dbf as Uint8Array;
    const dv = new DataView(dbf.buffer);
    expect(dv.getUint32(4, true)).toBe(3);
    const [head, size] = [dv.getUint16(8, true), dv.getUint16(10, true)];
    expect(dbf.length).toBe(head + 3 * size + 1);
    expect(new TextDecoder().decode(dbf.subarray(32, 36))).toBe("name");
    const first = new TextDecoder().decode(dbf.subarray(head + 1, head + size));
    expect(first.startsWith("Line 1 – دمشق")).toBe(true);
    expect(first.trimEnd().endsWith("0")).toBe(true);
    expect(first).toContain("7.500");
    expect(f.cpg).toBe("UTF-8");
    expect(f.prj).toContain("GCS_WGS_1984");
    // The outer ring of a polygon runs clockwise.
    const poly = new DataView((shapefile(layers[2]!).shp as Uint8Array).buffer);
    const x = (i: number) => poly.getFloat64(100 + 8 + 48 + 16 * i, true);
    const y = (i: number) => poly.getFloat64(100 + 8 + 56 + 16 * i, true);
    let area = 0;
    for (let i = 0; i < 4; i++) area += x(i) * y(i + 1) - x(i + 1) * y(i);
    expect(area).toBeLessThan(0);
  });

  it("zips binary and text files so they read back", async () => {
    const zip = writeZip({ "a.txt": "héllo", "b.bin": new Uint8Array([1, 2, 3]) });
    const back = await readZip(zip, () => true);
    expect(back["a.txt"]).toBe("héllo");
    expect(back["b.bin"]).toHaveLength(3);
  });
});

describe("the project's layers", () => {
  it("takes lines, stops, stations, tracks and depots from the drawings and leaves empty layers out", () => {
    const pt = (id: number, kind: string, lon: number) => ({
      id,
      seq: id - 1,
      kind,
      name: `S${id}`,
      lonlat: [lon, 50],
    });
    const streetLines = {
      lines: [
        {
          name: "7",
          profile: { mode: "bus" },
          vehicle: "ebus-12",
          timing: { headwayMin: 6, offPeakHeadwayMin: 12 },
          view: {
            points: [pt(1, "end_stop", 7), pt(2, "via", 7.001), pt(3, "end_stop", 7.002)],
            legs: [
              {
                index: 0,
                from: 1,
                to: 2,
                coords: [
                  [7, 50],
                  [7.001, 50],
                ],
              },
              {
                index: 1,
                from: 2,
                to: 3,
                coords: [
                  [7.001, 50],
                  [7.002, 50],
                ],
              },
              {
                index: 2,
                from: 3,
                to: 1,
                coords: [
                  [7.002, 50],
                  [7, 50],
                ],
              },
            ],
            directions: [
              { direction: 0, stops: [1, 3], legs: [0, 1], length_m: 143.2, time_s: 40 },
              { direction: 1, stops: [3, 1], legs: [2], length_m: 143.2, time_s: 41 },
            ],
            length_m: 286.4,
            time_s: 81,
          },
        },
      ],
    } as unknown as StreetLinesDoc;
    const railway = {
      mode: "metro",
      yards: [{ id: 1, name: "North yard", tracks: [12] }],
      tracks: [
        { id: 11, start: { type: "station", station: 1 }, end: { type: "station", station: 2 } },
        { id: 12, start: { type: "station", station: 2 }, end: { type: "free", x: 0, y: 0 } },
      ],
      switches: [],
      lines: [
        {
          id: "M1",
          name: "M1",
          color: "#1d4ed8",
          stations: [1, 2],
          vehicle: "metro-6",
          units: 2,
          peak_headway_min: 4,
          offpeak_headway_min: 8,
        },
      ],
    } as unknown as Network;
    const railView = {
      stations: [
        {
          id: 1,
          name: "West",
          lonlat: [10, 50],
          mode: "metro",
          tracks: 2,
          platform_edges: 2,
          box_length_m: 120,
        },
        {
          id: 2,
          name: "East",
          lonlat: [10.02, 50],
          mode: "metro",
          tracks: 2,
          platform_edges: 2,
          box_length_m: 120,
        },
      ],
      tracks: [
        {
          id: 11,
          mode: "metro",
          tracks: 2,
          length_m: 1432,
          speed: { max_kmh: 80 },
          centre: [
            [10, 50],
            [10.01, 50.001],
            [10.02, 50],
          ],
        },
        {
          id: 12,
          mode: "metro",
          tracks: 1,
          length_m: 200,
          speed: null,
          centre: [
            [10.02, 50],
            [10.02, 50.002],
          ],
        },
      ],
    } as unknown as RailView;
    const depots = {
      depots: [
        {
          id: "d1",
          name: "Depot",
          modes: ["bus"],
          boundary: [
            [7, 50],
            [7.001, 50],
            [7.001, 50.001],
          ],
          gates: [{}, {}],
          zones: [],
          layout: null,
        },
      ],
    } as unknown as DepotsDoc;
    const all = projectLayers({ streetLines, railway, railView, depots });
    expect(all.map((l) => [l.name, l.features.length])).toEqual([
      ["street_lines", 2],
      ["street_stops", 2],
      ["rail_lines", 1],
      ["rail_stations", 2],
      ["rail_tracks", 2],
      ["depots", 1],
    ]);
    const by = Object.fromEntries(all.map((l) => [l.name, l]));
    expect(by.street_lines!.features[0]!.values).toEqual([
      "7",
      "bus",
      0,
      6,
      12,
      "ebus-12",
      143.2,
      40,
      expect.stringMatching(/^#/),
    ]);
    expect(by.street_lines!.features[0]!.geometry).toHaveLength(3);
    // The service line runs along the track, through its bend.
    expect(by.rail_lines!.features[0]!.geometry).toHaveLength(3);
    expect(by.rail_lines!.features[0]!.values[7]).toBeCloseTo(
      lineLengthM([
        [10, 50],
        [10.01, 50.001],
        [10.02, 50],
      ]),
      0,
    );
    expect(by.rail_tracks!.features[1]!.values).toEqual([12, "metro", 1, 200, null, "North yard"]);
    // The depot's outline is closed.
    expect(by.depots!.features[0]!.geometry).toHaveLength(4);
    expect(by.depots!.features[0]!.values).toEqual(["Depot", "bus", 2, 0]);
    for (const l of all) for (const f of l.fields) expect(f.name).toMatch(/^[a-z_][a-z0-9_]{0,9}$/);
    expect(projectLayers({ streetLines: null, railway: null, railView: null, depots: null })).toEqual([]);
  });
});
