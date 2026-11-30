/**
 * The network layers as an OGC GeoPackage 1.3 (a SQLite file): one feature table per layer in WGS 84, with
 * the tables the standard requires (`gpkg_spatial_ref_sys`, `gpkg_contents`, `gpkg_geometry_columns`).
 * No spatial index is written; QGIS and GDAL offer to build one.
 */
import { layerBox, type Layer, type LonLat } from "./layers";
import { sqliteFile, type SqlTable, type SqlValue } from "./sqlite";

const WGS84 =
  'GEOGCS["WGS 84",DATUM["WGS_1984",SPHEROID["WGS 84",6378137,298.257223563,AUTHORITY["EPSG","7030"]],AUTHORITY["EPSG","6326"]],PRIMEM["Greenwich",0,AUTHORITY["EPSG","8901"]],UNIT["degree",0.0174532925199433,AUTHORITY["EPSG","9122"]],AUTHORITY["EPSG","4326"]]';

const SRS_SQL = `CREATE TABLE gpkg_spatial_ref_sys (
  srs_name TEXT NOT NULL,
  srs_id INTEGER PRIMARY KEY,
  organization TEXT NOT NULL,
  organization_coordsys_id INTEGER NOT NULL,
  definition TEXT NOT NULL,
  description TEXT
)`;

const CONTENTS_SQL = `CREATE TABLE gpkg_contents (
  table_name TEXT NOT NULL PRIMARY KEY,
  data_type TEXT NOT NULL,
  identifier TEXT UNIQUE,
  description TEXT DEFAULT '',
  last_change DATETIME NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  min_x DOUBLE,
  min_y DOUBLE,
  max_x DOUBLE,
  max_y DOUBLE,
  srs_id INTEGER,
  CONSTRAINT fk_gc_r_srs_id FOREIGN KEY (srs_id) REFERENCES gpkg_spatial_ref_sys(srs_id)
)`;

const GEOMETRY_COLUMNS_SQL = `CREATE TABLE gpkg_geometry_columns (
  table_name TEXT NOT NULL,
  column_name TEXT NOT NULL,
  geometry_type_name TEXT NOT NULL,
  srs_id INTEGER NOT NULL,
  z TINYINT NOT NULL,
  m TINYINT NOT NULL,
  CONSTRAINT pk_geom_cols PRIMARY KEY (table_name, column_name),
  CONSTRAINT uk_gc_table_name UNIQUE (table_name),
  CONSTRAINT fk_gc_tn FOREIGN KEY (table_name) REFERENCES gpkg_contents(table_name),
  CONSTRAINT fk_gc_srs FOREIGN KEY (srs_id) REFERENCES gpkg_spatial_ref_sys (srs_id)
)`;

/** Purpose: a geometry as a GeoPackage binary: the "GP" header with the box (lines and polygons), then WKB. */
export function gpkgGeometry(kind: Layer["geometry"], g: LonLat | LonLat[]): Uint8Array {
  const pts = kind === "Point" ? [g as LonLat] : (g as LonLat[]);
  const head = kind === "Point" ? 8 : 40;
  const wkb = kind === "Point" ? 21 : kind === "LineString" ? 9 + 16 * pts.length : 13 + 16 * pts.length;
  const out = new Uint8Array(head + wkb);
  const v = new DataView(out.buffer);
  out.set([0x47, 0x50, 0, kind === "Point" ? 1 : 3]); // "GP", version 0, little-endian (with an xy box)
  v.setInt32(4, 4326, true);
  if (kind !== "Point") {
    const xs = pts.map((p) => p[0]);
    const ys = pts.map((p) => p[1]);
    const box = [
      xs.reduce((a, b) => Math.min(a, b)),
      xs.reduce((a, b) => Math.max(a, b)),
      ys.reduce((a, b) => Math.min(a, b)),
      ys.reduce((a, b) => Math.max(a, b)),
    ];
    box.forEach((x, i) => v.setFloat64(8 + 8 * i, x, true));
  }
  let p = head;
  out[p] = 1; // little-endian WKB
  v.setUint32(p + 1, kind === "Point" ? 1 : kind === "LineString" ? 2 : 3, true);
  p += 5;
  if (kind === "Polygon") {
    v.setUint32(p, 1, true); // one ring
    p += 4;
  }
  if (kind !== "Point") {
    v.setUint32(p, pts.length, true);
    p += 4;
  }
  for (const [x, y] of pts) {
    v.setFloat64(p, x, true);
    v.setFloat64(p + 8, y, true);
    p += 16;
  }
  return out;
}

const SQL_TYPE = { text: "TEXT", real: "REAL", integer: "INTEGER" } as const;

/**
 * Purpose: the layers as a GeoPackage file.
 * Inputs: the layers; the time of the export (`last_change` of every layer).
 * Output: the file's bytes.
 */
export function geoPackage(layers: Layer[], now = new Date()): Uint8Array {
  const stamp = now.toISOString();
  const real = (x: number): SqlValue => ({ real: x });
  const tables: SqlTable[] = [
    {
      name: "gpkg_spatial_ref_sys",
      sql: SRS_SQL,
      rows: [
        {
          rowid: -1,
          values: [
            "Undefined Cartesian SRS",
            null,
            "NONE",
            -1,
            "undefined",
            "undefined Cartesian coordinate reference system",
          ],
        },
        {
          rowid: 0,
          values: [
            "Undefined geographic SRS",
            null,
            "NONE",
            0,
            "undefined",
            "undefined geographic coordinate reference system",
          ],
        },
        {
          rowid: 4326,
          values: [
            "WGS 84 geodetic",
            null,
            "EPSG",
            4326,
            WGS84,
            "longitude/latitude coordinates in decimal degrees on the WGS 84 spheroid",
          ],
        },
      ],
    },
    {
      name: "gpkg_contents",
      sql: CONTENTS_SQL,
      rows: layers.map((l, i) => {
        const box = layerBox(l);
        return {
          rowid: i + 1,
          values: [
            l.name,
            "features",
            l.name,
            l.title,
            stamp,
            ...(box ? box.map(real) : [null, null, null, null]),
            4326,
          ],
        };
      }),
      uniques: [[0], [2]],
    },
    {
      name: "gpkg_geometry_columns",
      sql: GEOMETRY_COLUMNS_SQL,
      rows: layers.map((l, i) => ({
        rowid: i + 1,
        values: [l.name, "geom", l.geometry.toUpperCase(), 4326, 0, 0],
      })),
      uniques: [[0, 1], [0]],
    },
    // AUTOINCREMENT keeps the highest id given per table here.
    {
      name: "sqlite_sequence",
      sql: "CREATE TABLE sqlite_sequence(name,seq)",
      rows: layers.map((l, i) => ({ rowid: i + 1, values: [l.name, l.features.length] })),
    },
    ...layers.map((l): SqlTable => ({
      name: l.name,
      sql: `CREATE TABLE "${l.name}" ("fid" INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL, "geom" ${l.geometry.toUpperCase()}${l.fields
        .map((f) => `, "${f.name}" ${SQL_TYPE[f.type]}`)
        .join("")})`,
      rows: l.features.map((f, i) => ({
        rowid: i + 1,
        values: [
          null,
          gpkgGeometry(l.geometry, f.geometry),
          ...f.values.map((x, k): SqlValue => {
            if (x === null || typeof x === "string") return x;
            return l.fields[k]!.type === "integer" ? Math.round(x) : real(x);
          }),
        ],
      })),
    })),
  ];
  return sqliteFile(tables, { applicationId: 0x47504b47, userVersion: 10300 });
}
