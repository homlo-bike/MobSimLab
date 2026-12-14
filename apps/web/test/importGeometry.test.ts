import { describe, expect, it } from "vitest";
import { writeZip } from "../src/features/gtfs/zip";
import { emptyNetwork } from "../src/features/railways/doc";
import {
  addImportedLines,
  chainLines,
  centreOf,
  ImportError,
  linesFromGeoJson,
  linesFromKml,
  MAX_IMPORT_POINTS,
  readGeometryFile,
  simplify,
} from "../src/features/railways/importGeometry";

const KML = `<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2" xmlns:gx="http://www.google.com/kml/ext/2.2">
  <Document>
    <Folder>
      <Placemark><name>Damascus – Daraa</name>
        <LineString><coordinates>
          36.29,33.49,690 36.25,33.30,0
          36.10,32.62
        </coordinates></LineString>
      </Placemark>
      <Placemark><name>Qadam station</name><Point><coordinates>36.29,33.49</coordinates></Point></Placemark>
      <Placemark><name>Yard</name>
        <MultiGeometry>
          <LineString><coordinates>36.29,33.49 36.30,33.50</coordinates></LineString>
          <LineString><coordinates>36.30,33.50 36.31,33.50</coordinates></LineString>
        </MultiGeometry>
      </Placemark>
      <Placemark><name>Survey run</name>
        <gx:Track><when>2026-01-01T00:00:00Z</when><gx:coord>36.0 33.0 500</gx:coord><gx:coord>36.1 33.1 510</gx:coord></gx:Track>
      </Placemark>
    </Folder>
  </Document>
</kml>`;

const bytes = (s: string) => new TextEncoder().encode(s);
/** Degrees to metres round (36.3° E, 33.5° N), flat: enough for the tests. */
const toLocal = ([lon, lat]: [number, number]): [number, number] => [
  (lon - 36.3) * 111_195 * Math.cos((33.5 * Math.PI) / 180),
  (lat - 33.5) * 111_195,
];
const opts = { tracks: 1, level: "street", power: "none", use: "running" } as const;

describe("track geometry from a GIS file (#324)", () => {
  it("reads lines from GeoJSON of every shape and passes points and polygons over", () => {
    const lines = linesFromGeoJson({
      type: "FeatureCollection",
      features: [
        {
          type: "Feature",
          properties: { name: " Coast line " },
          geometry: {
            type: "LineString",
            coordinates: [
              [35.9, 34.9, 12],
              [35.9, 34.9],
              [35.95, 35.2],
            ],
          },
        },
        {
          type: "Feature",
          properties: { Name: "Loop" },
          geometry: {
            type: "MultiLineString",
            coordinates: [
              [
                [36, 34],
                [36.1, 34],
              ],
              [
                [36.1, 34],
                [36.2, 34.1],
              ],
            ],
          },
        },
        {
          type: "Feature",
          properties: { name: "Homs" },
          geometry: { type: "Point", coordinates: [36.7, 34.7] },
        },
        {
          type: "Feature",
          properties: null,
          geometry: {
            type: "GeometryCollection",
            geometries: [
              {
                type: "Polygon",
                coordinates: [
                  [
                    [0, 0],
                    [1, 0],
                    [1, 1],
                    [0, 0],
                  ],
                ],
              },
              {
                type: "LineString",
                coordinates: [
                  [37, 35],
                  [999, 35],
                  [37.1, 35.1],
                ],
              },
            ],
          },
        },
        { type: "Feature", properties: {}, geometry: { type: "LineString", coordinates: [[1, 1]] } },
      ],
    });
    expect(lines.map((l) => [l.name, l.coords.length])).toEqual([
      // The repeated point and the height are dropped.
      ["Coast line", 2],
      ["Loop", 2],
      ["Loop", 2],
      // The position outside the globe is dropped.
      ["", 2],
    ]);
    expect(
      linesFromGeoJson({
        type: "LineString",
        coordinates: [
          [1, 2],
          [3, 4],
        ],
      }),
    ).toHaveLength(1);
    expect(linesFromGeoJson(null)).toEqual([]);
  });

  it("reads LineStrings, MultiGeometry and gx:Track from KML, named after their Placemark", () => {
    const lines = linesFromKml(KML);
    expect(lines.map((l) => [l.name, l.coords.length])).toEqual([
      ["Damascus – Daraa", 3],
      ["Yard", 2],
      ["Yard", 2],
      ["Survey run", 2],
    ]);
    expect(lines[0]!.coords[0]).toEqual([36.29, 33.49]);
    expect(lines[3]!.coords[1]).toEqual([36.1, 33.1]);
    expect(() => linesFromKml("<kml><Placemark>")).toThrow(ImportError);
  });

  it("picks the format by the file's ending, reads the KML inside a KMZ, and says what is wrong", async () => {
    expect(await readGeometryFile("a.KML", bytes(KML))).toHaveLength(4);
    const kmz = writeZip({ "doc.kml": KML, "files/readme.txt": "not this" });
    expect(await readGeometryFile("syria.kmz", kmz)).toHaveLength(4);
    expect(
      await readGeometryFile("x.json", bytes('{"type":"LineString","coordinates":[[1,2],[3,4]]}')),
    ).toHaveLength(1);
    const key = (p: Promise<unknown>) =>
      p.then(
        () => null,
        (e) => (e as ImportError).key,
      );
    expect(await key(readGeometryFile("x.geojson", bytes("{not json")))).toBe("rail.import.unreadable");
    expect(await key(readGeometryFile("x.kmz", bytes("not a zip")))).toBe("rail.import.unreadable");
    expect(
      await key(readGeometryFile("x.geojson", bytes('{"type":"FeatureCollection","features":[]}'))),
    ).toBe("rail.import.noLines");
  });

  it("thins a line: points on the straight go, the corner and a 20 m bulge stay", () => {
    const pts: [number, number][] = [
      [0, 0],
      [100, 1],
      [200, -2],
      [300, 20],
      [400, 0],
      [1000, 0],
      [1000, 500],
    ];
    expect(simplify(pts)).toEqual([
      [0, 0],
      [200, -2],
      [300, 20],
      [400, 0],
      [1000, 0],
      [1000, 500],
    ]);
    expect(simplify(pts, 30)).toEqual([
      [0, 0],
      [1000, 0],
      [1000, 500],
    ]);
  });

  it("adds each line as a track with free ends, the new-track settings and its thinned corner points", () => {
    const doc = { ...emptyNetwork("regional_rail", [36.3, 33.5]), stations: [{ id: 7 } as never] };
    const lines = [
      {
        name: "Main line",
        coords: [
          [36.3, 33.5],
          [36.31, 33.5],
          [36.32, 33.5],
          [36.32, 33.52],
        ] as [number, number][],
      },
      // Half a metre long: left out.
      {
        name: "Speck",
        coords: [
          [36.3, 33.5],
          [36.300005, 33.5],
        ] as [number, number][],
      },
    ];
    const r = addImportedLines(doc, lines, toLocal, opts);
    expect(r).toMatchObject({ ids: [8], pointsRead: 6, pointsKept: 3, skipped: 1 });
    const t = r.doc.tracks[0]!;
    expect(t).toMatchObject({
      id: 8,
      name: "Main line",
      tracks: 1,
      level: "street",
      power: "none",
      use: "running",
    });
    expect(t.start).toMatchObject({ type: "free", x: 0, y: 0, level: "street" });
    expect(t.end).toMatchObject({ type: "free", level: "street" });
    // The point in the middle of the straight is gone; the corner is the one corner point.
    expect(t.points).toHaveLength(1);
    expect(t.points[0]!.x).toBeCloseTo(toLocal([36.32, 33.5])[0], 6);
    expect(centreOf(lines)[0]).toBeCloseTo(36.31, 9);
    expect(centreOf(lines)[1]).toBeCloseTo(33.51, 9);
    expect(() => addImportedLines(doc, [lines[1]!], toLocal, opts)).toThrow(ImportError);
  });

  it("makes lines that meet end to end and run on one track, and leaves a branch on its own (B057 / O51)", () => {
    const doc = emptyNetwork("regional_rail", [36.3, 33.5]);
    const L = (name: string, ...c: [number, number][]) => ({ name, coords: c });
    const lines = [
      L("West", [36.3, 33.5], [36.31, 33.5]),
      // Drawn the other way, from its far end back to the shared point.
      L("East", [36.33, 33.501], [36.32, 33.5], [36.31, 33.5]),
      // Off at a right angle from the same point: a junction, so it stays a track of its own.
      L("Branch", [36.31, 33.5], [36.31, 33.51]),
      // Its start 0.3 m from the end of the branch, carrying straight on.
      L("Branch on", [36.31, 33.510003], [36.31, 33.52]),
    ];
    expect(chainLines(lines.map((l) => l.coords.map(toLocal)))).toEqual([
      [
        { line: 0, reversed: false },
        { line: 1, reversed: true },
      ],
      [
        { line: 2, reversed: false },
        { line: 3, reversed: false },
      ],
    ]);
    const r = addImportedLines(doc, lines, toLocal, opts);
    expect(r.ids).toHaveLength(2);
    expect(r.pointsRead).toBe(9);
    const [main, branch] = r.doc.tracks;
    expect(main!.name).toBe("West");
    expect(main!.start).toMatchObject({ x: 0, y: 0 });
    const far = toLocal([36.33, 33.501]);
    expect((main!.end as { x: number }).x).toBeCloseTo(far[0], 6);
    // The shared point is a corner of the one track, the straight through it is not.
    expect(main!.points.map((p) => Math.round(p.x))).toEqual([Math.round(toLocal([36.32, 33.5])[0])]);
    expect(branch!.name).toBe("Branch");
    expect(branch!.points).toEqual([]);
  });

  it("refuses more corner points than the drawing can take", () => {
    const zigzag = Array.from({ length: MAX_IMPORT_POINTS + 2 }, (_, i): [number, number] => [
      36.3 + i * 0.001,
      33.5 + (i % 2) * 0.001,
    ]);
    expect(() =>
      addImportedLines(
        emptyNetwork("regional_rail", [36.3, 33.5]),
        [{ name: "", coords: zigzag }],
        toLocal,
        opts,
      ),
    ).toThrow(ImportError);
  });
});
