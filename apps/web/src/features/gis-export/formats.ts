/**
 * The network layers as GeoJSON (RFC 7946), KML 2.3 and ESRI Shapefile, and zips of several files. All in
 * WGS 84 longitude and latitude, which is what the three formats use by default.
 */
import { crc32 } from "../gtfs/zip";
import { layerBox, type Layer, type LonLat } from "./layers";

const encoder = new TextEncoder();

/** Purpose: a zip of files, stored without compression. Output: the zip's bytes. */
export function zipFiles(files: Record<string, Uint8Array | string>): Uint8Array {
  const entries = Object.entries(files).map(([name, content]) => {
    const data = typeof content === "string" ? encoder.encode(content) : content;
    return { n: encoder.encode(name), data, crc: crc32(data) };
  });
  const localSize = entries.reduce((s, e) => s + 30 + e.n.length + e.data.length, 0);
  const dirSize = entries.reduce((s, e) => s + 46 + e.n.length, 0);
  const out = new Uint8Array(localSize + dirSize + 22);
  const v = new DataView(out.buffer);
  let p = 0;
  const offsets: number[] = [];
  for (const e of entries) {
    offsets.push(p);
    v.setUint32(p, 0x04034b50, true);
    v.setUint16(p + 4, 20, true);
    v.setUint16(p + 6, 0x0800, true); // names in UTF-8
    v.setUint32(p + 14, e.crc, true);
    v.setUint32(p + 18, e.data.length, true);
    v.setUint32(p + 22, e.data.length, true);
    v.setUint16(p + 26, e.n.length, true);
    out.set(e.n, p + 30);
    out.set(e.data, p + 30 + e.n.length);
    p += 30 + e.n.length + e.data.length;
  }
  const dir = p;
  entries.forEach((e, i) => {
    v.setUint32(p, 0x02014b50, true);
    v.setUint16(p + 4, 20, true);
    v.setUint16(p + 6, 20, true);
    v.setUint16(p + 8, 0x0800, true);
    v.setUint32(p + 16, e.crc, true);
    v.setUint32(p + 20, e.data.length, true);
    v.setUint32(p + 24, e.data.length, true);
    v.setUint16(p + 28, e.n.length, true);
    v.setUint32(p + 42, offsets[i]!, true);
    out.set(e.n, p + 46);
    p += 46 + e.n.length;
  });
  v.setUint32(p, 0x06054b50, true);
  v.setUint16(p + 8, entries.length, true);
  v.setUint16(p + 10, entries.length, true);
  v.setUint32(p + 12, p - dir, true);
  v.setUint32(p + 16, dir, true);
  return out;
}

/** Purpose: one layer as a GeoJSON FeatureCollection (text). Polygons have their outer ring only. */
export function geoJson(layer: Layer): string {
  return JSON.stringify({
    type: "FeatureCollection",
    name: layer.name,
    features: layer.features.map((f) => ({
      type: "Feature",
      properties: Object.fromEntries(layer.fields.map((fd, i) => [fd.name, f.values[i] ?? null])),
      geometry: {
        type: layer.geometry,
        coordinates: layer.geometry === "Polygon" ? [f.geometry] : f.geometry,
      },
    })),
  });
}

const xml = (s: string | number) =>
  `${s}`
    // Characters XML 1.0 does not allow (tab, line feed and carriage return are allowed, so they are named).
    // eslint-disable-next-line no-control-regex
    .replace(/[^\u0009\u000a\u000d -퟿-�]/g, "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

/** Purpose: all layers as one KML document, a folder per layer; attributes as extended data. */
export function kml(layers: Layer[], title: string): string {
  const coords = (pts: LonLat[]) => pts.map(([x, y]) => `${x},${y}`).join(" ");
  const folders = layers.map((l) => {
    const marks = l.features.map((f) => {
      const data = l.fields
        .map((fd, i) =>
          f.values[i] === null
            ? ""
            : `<Data name="${xml(fd.name)}"><value>${xml(f.values[i]!)}</value></Data>`,
        )
        .join("");
      const nameAt = l.fields.findIndex((fd) => fd.name === "name");
      const name = nameAt >= 0 && f.values[nameAt] !== null ? `<name>${xml(f.values[nameAt]!)}</name>` : "";
      const geometry =
        l.geometry === "Point"
          ? `<Point><coordinates>${coords([f.geometry as LonLat])}</coordinates></Point>`
          : l.geometry === "LineString"
            ? `<LineString><tessellate>1</tessellate><coordinates>${coords(f.geometry as LonLat[])}</coordinates></LineString>`
            : `<Polygon><outerBoundaryIs><LinearRing><coordinates>${coords(f.geometry as LonLat[])}</coordinates></LinearRing></outerBoundaryIs></Polygon>`;
      return `<Placemark>${name}<ExtendedData>${data}</ExtendedData>${geometry}</Placemark>`;
    });
    return `<Folder><name>${xml(l.name)}</name><description>${xml(l.title)}</description>${marks.join("")}</Folder>`;
  });
  return `<?xml version="1.0" encoding="UTF-8"?>\n<kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>${xml(title)}</name>${folders.join("")}</Document></kml>\n`;
}

const PRJ =
  'GEOGCS["GCS_WGS_1984",DATUM["D_WGS_1984",SPHEROID["WGS_1984",6378137.0,298.257223563]],PRIMEM["Greenwich",0.0],UNIT["Degree",0.0174532925199433]]';

/** Twice the signed area of a ring: positive when it runs counter-clockwise. */
const turn = (ring: LonLat[]) =>
  ring.reduce(
    (s, p, i) => s + p[0] * ring[(i + 1) % ring.length]![1] - ring[(i + 1) % ring.length]![0] * p[1],
    0,
  );

/** The text of a value as its dBASE field keeps it, cut to `width` bytes at a character boundary. */
function cut(text: string, width: number): Uint8Array {
  let bytes = encoder.encode(text);
  if (bytes.length > width) {
    let n = width;
    while (n > 0 && (bytes[n]! & 0xc0) === 0x80) n--;
    bytes = bytes.subarray(0, n);
  }
  return bytes;
}

/**
 * Purpose: one layer as the files of an ESRI Shapefile: geometry (.shp), its index (.shx), the attributes
 * (.dbf, texts in UTF-8 as the .cpg says, up to 254 bytes each) and the coordinate system (.prj).
 * Output: the files by extension.
 */
export function shapefile(layer: Layer): Record<"shp" | "shx" | "dbf" | "prj" | "cpg", Uint8Array | string> {
  const type = layer.geometry === "Point" ? 1 : layer.geometry === "LineString" ? 3 : 5;
  const shapes = layer.features.map((f) => {
    if (type === 1) {
      const b = new Uint8Array(20);
      const v = new DataView(b.buffer);
      v.setInt32(0, 1, true);
      v.setFloat64(4, (f.geometry as LonLat)[0], true);
      v.setFloat64(12, (f.geometry as LonLat)[1], true);
      return b;
    }
    let pts = f.geometry as LonLat[];
    // The outer ring of a Shapefile polygon runs clockwise.
    if (type === 5 && turn(pts) > 0) pts = [...pts].reverse();
    const b = new Uint8Array(48 + 16 * pts.length);
    const v = new DataView(b.buffer);
    v.setInt32(0, type, true);
    const box = layerBox({ ...layer, features: [{ geometry: pts, values: [] }] })!;
    box.forEach((x, i) => v.setFloat64(4 + 8 * i, x, true));
    v.setInt32(36, 1, true); // one part
    v.setInt32(40, pts.length, true);
    v.setInt32(44, 0, true);
    pts.forEach(([x, y], i) => {
      v.setFloat64(48 + 16 * i, x, true);
      v.setFloat64(56 + 16 * i, y, true);
    });
    return b;
  });
  const shpLength = 100 + shapes.reduce((n, s) => n + 8 + s.length, 0);
  const shp = new Uint8Array(shpLength);
  const shx = new Uint8Array(100 + 8 * shapes.length);
  const header = (file: Uint8Array) => {
    const v = new DataView(file.buffer);
    v.setInt32(0, 9994);
    v.setInt32(24, file.length / 2); // in 16-bit words
    v.setInt32(28, 1000, true);
    v.setInt32(32, type, true);
    (layerBox(layer) ?? [0, 0, 0, 0]).forEach((x, i) => v.setFloat64(36 + 8 * i, x, true));
  };
  header(shp);
  header(shx);
  const [sv, xv] = [new DataView(shp.buffer), new DataView(shx.buffer)];
  let p = 100;
  shapes.forEach((s, i) => {
    sv.setInt32(p, i + 1);
    sv.setInt32(p + 4, s.length / 2);
    shp.set(s, p + 8);
    xv.setInt32(100 + 8 * i, p / 2);
    xv.setInt32(104 + 8 * i, s.length / 2);
    p += 8 + s.length;
  });

  // dBASE III: texts as C fields as wide as their longest value, numbers as N fields.
  const columns = layer.fields.map((fd, k) => {
    const texts = layer.features.map((f) => {
      const x = f.values[k] ?? null;
      if (x === null) return "";
      if (fd.type === "text") return `${x}`;
      return fd.type === "integer" ? `${Math.round(x as number)}` : (x as number).toFixed(3);
    });
    const width =
      fd.type === "text"
        ? Math.min(254, Math.max(1, ...texts.map((s) => encoder.encode(s).length)))
        : fd.type === "integer"
          ? 11
          : 19;
    return { fd, texts, width };
  });
  const recordSize = 1 + columns.reduce((n, c) => n + c.width, 0);
  const headSize = 32 + 32 * columns.length + 1;
  const dbf = new Uint8Array(headSize + recordSize * layer.features.length + 1).fill(0x20);
  dbf.fill(0, 0, headSize);
  const dv = new DataView(dbf.buffer);
  const today = new Date();
  dbf.set([3, today.getUTCFullYear() - 1900, today.getUTCMonth() + 1, today.getUTCDate()]);
  dv.setUint32(4, layer.features.length, true);
  dv.setUint16(8, headSize, true);
  dv.setUint16(10, recordSize, true);
  columns.forEach((c, k) => {
    const at = 32 + 32 * k;
    dbf.set(encoder.encode(c.fd.name).subarray(0, 10), at);
    dbf[at + 11] = c.fd.type === "text" ? 0x43 : 0x4e; // C or N
    dbf[at + 16] = c.width;
    dbf[at + 17] = c.fd.type === "real" ? 3 : 0;
  });
  dbf[headSize - 1] = 0x0d;
  layer.features.forEach((_, i) => {
    let at = headSize + recordSize * i + 1;
    for (const c of columns) {
      const bytes = cut(c.texts[i]!, c.width);
      // Texts start at the left, numbers end at the right.
      dbf.set(bytes, c.fd.type === "text" ? at : at + c.width - bytes.length);
      at += c.width;
    }
  });
  dbf[dbf.length - 1] = 0x1a;
  return { shp, shx, dbf, prj: PRJ, cpg: "UTF-8" };
}
