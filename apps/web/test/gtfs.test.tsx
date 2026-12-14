import { cleanup } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { deflateRawSync } from "node:zlib";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import * as wasm from "../src/wasm/gtfs/gtfs_wasm.js";
import { loadWasmGtfs } from "../src/features/gtfs/engine";
import { feedFileName, gtfsAvailable, isoDate, pluginRouteTypes } from "../src/features/gtfs/GtfsSection";
import { crc32, readZip, writeZip } from "../src/features/gtfs/zip";

afterEach(cleanup);

beforeAll(async () => {
  // Built by tools/wasm/build-gtfs.sh; load its bytes from disk.
  const file = resolve(__dirname, "../src/wasm/gtfs/gtfs_wasm_bg.wasm");
  await wasm.default({ module_or_path: readFileSync(file) });
});

/** A small feed: one bus line with two trips on weekdays. */
const FEED: Record<string, string> = {
  "agency.txt":
    "agency_id,agency_name,agency_url,agency_timezone\nA,Harbour Buses,https://example.org,Europe/Berlin\n",
  "stops.txt": "stop_id,stop_name,stop_lat,stop_lon\ns1,Quay,50.0,10.0\ns2,Market,50.01,10.01\n",
  "routes.txt": "route_id,agency_id,route_short_name,route_type\nR,A,7,3\n",
  "trips.txt": "route_id,service_id,trip_id\nR,WD,a\nR,WD,b\n",
  "stop_times.txt":
    "trip_id,arrival_time,departure_time,stop_id,stop_sequence\n" +
    "a,07:00:00,07:00:00,s1,1\na,07:06:00,07:06:00,s2,2\n" +
    "b,08:00:00,08:00:00,s1,1\nb,08:06:00,08:06:00,s2,2\n",
  "calendar.txt":
    "service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date\n" +
    "WD,1,1,1,1,1,0,0,20260101,20261231\n",
};

/** A zip with one deflated entry, as most feeds come. */
function deflatedZip(name: string, text: string): Uint8Array {
  const n = new TextEncoder().encode(name);
  const raw = new TextEncoder().encode(text);
  const data = new Uint8Array(deflateRawSync(raw));
  const out = new Uint8Array(30 + n.length + data.length + 46 + n.length + 22);
  const v = new DataView(out.buffer);
  v.setUint32(0, 0x04034b50, true);
  v.setUint16(8, 8, true);
  v.setUint32(14, crc32(raw), true);
  v.setUint32(18, data.length, true);
  v.setUint32(22, raw.length, true);
  v.setUint16(26, n.length, true);
  out.set(n, 30);
  out.set(data, 30 + n.length);
  const dir = 30 + n.length + data.length;
  v.setUint32(dir, 0x02014b50, true);
  v.setUint16(dir + 10, 8, true);
  v.setUint32(dir + 16, crc32(raw), true);
  v.setUint32(dir + 20, data.length, true);
  v.setUint32(dir + 24, raw.length, true);
  v.setUint16(dir + 28, n.length, true);
  out.set(n, dir + 46);
  const end = dir + 46 + n.length;
  v.setUint32(end, 0x06054b50, true);
  v.setUint16(end + 8, 1, true);
  v.setUint16(end + 10, 1, true);
  v.setUint32(end + 12, 46 + n.length, true);
  v.setUint32(end + 16, dir, true);
  return out;
}

describe("GTFS zip files", () => {
  it("writes and reads stored entries and reads deflated ones", async () => {
    expect(crc32(new TextEncoder().encode("123456789"))).toBe(0xcbf43926);
    const zip = writeZip({ "a.txt": "x,y\n1,2\n", "ü.txt": "é" });
    expect(await readZip(zip)).toEqual({ "a.txt": "x,y\n1,2\n", "ü.txt": "é" });
    expect(await readZip(deflatedZip("feed/stops.txt", "stop_id\nA\n"))).toEqual({
      "feed/stops.txt": "stop_id\nA\n",
    });
    await expect(readZip(new Uint8Array(40))).rejects.toThrow("not a zip file");
  });
});

describe("GTFS plugin", () => {
  it("offers its importer and exporter and names the download", () => {
    const { importer, exporter } = gtfsAvailable();
    expect(importer?.function).toBe("import_gtfs");
    expect(exporter?.function).toBe("export_gtfs");
    expect(pluginRouteTypes().ferry).toBe(4);
    expect(feedFileName("Harbour Loop 2")).toBe("harbour-loop-2-gtfs.zip");
    expect(feedFileName("")).toBe("mobsimlab-gtfs.zip");
    expect(isoDate("20260107")).toBe("2026-01-07");
  });

  it("imports a feed and writes it back in WebAssembly", async () => {
    const engine = await loadWasmGtfs();
    const got = await engine.import(FEED, {});
    expect(got.summary).toMatchObject({ date: "20260107", routes: 1, stops: 2, trips: 2 });
    expect(got.summary.agencies).toEqual(["Harbour Buses"]);
    const files = await engine.export(got.timetable, {
      agency_name: "Study",
      agency_url: "https://example.org",
      agency_timezone: "Europe/Berlin",
      lang: "en",
      start_date: "20270101",
      end_date: "20271231",
      route_types: {},
      feed_version: "1",
    });
    const back = await engine.import(await readZip(writeZip(files)), { date: "20270106" });
    expect(back.summary.trips).toBe(2);
    expect(back.timetable.trips[0]!.stop_times[1]!.arrival_time).toBe(7 * 3600 + 360);
    expect(() => engine.import({}, {})).toThrow("stops.txt");
  });
});
