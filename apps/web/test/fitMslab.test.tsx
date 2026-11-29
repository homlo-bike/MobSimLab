import { describe, expect, it } from "vitest";
import { readZip, writeZip } from "../src/features/gtfs/zip";
import { fitMslab, MslabTooLarge } from "../src/projects/fitMslab";

/** A project file with a manifest listing its files, a design and a map extract of `osmKb` kB. */
function mslab(osmKb: number, elevationKb = 1) {
  const files: Record<string, string> = {
    "project.json": '{"name":"Damascus"}',
    "data/railway.json": '{"kind":"railway"}',
    "fetched/osm.json": '{"chunks":2}',
    "fetched/osm-1.osm.pbf": "o".repeat(osmKb * 512),
    "fetched/osm-2.osm.pbf": "p".repeat(osmKb * 512),
    "fetched/elevation.json": '{"imports":[]}',
    "fetched/elevation-1.bin": "e".repeat(elevationKb * 1024),
  };
  const manifest = {
    format: "mslab",
    formatVersion: "1.6.0",
    files: Object.fromEntries(Object.keys(files).map((n) => [n, { sha256: "x", bytes: files[n]!.length }])),
  };
  const zip = writeZip({ "manifest.json": JSON.stringify(manifest), ...files });
  return new Blob([zip as Uint8Array<ArrayBuffer>]);
}

const bytesOf = async (b: Blob) => new Uint8Array(await b.arrayBuffer());
const MB = 1024 * 1024;

describe("opening a file larger than this MobSimLab opens", () => {
  it("sends a file that fits as it is", async () => {
    const file = mslab(10);
    const out = await fitMslab(file, { maxBytes: MB, maxUnpackedBytes: MB });
    expect(out.file).toBe(file);
    expect(out.leftOut).toEqual([]);
  });

  it("leaves out the largest downloadable data until the file fits, keeping everything else as it was", async () => {
    const file = mslab(3000, 200);
    const out = await fitMslab(file, { maxBytes: 2 * MB, maxUnpackedBytes: 100 * MB });
    expect(out.leftOut).toEqual(["osm"]);
    expect(out.file.size).toBeLessThan(2 * MB);
    const files = await readZip(await bytesOf(out.file), () => true);
    expect(Object.keys(files).sort()).toEqual([
      "data/railway.json",
      "fetched/elevation-1.bin",
      "fetched/elevation.json",
      "manifest.json",
      "project.json",
    ]);
    expect(files["data/railway.json"]).toBe('{"kind":"railway"}');
    const manifest = JSON.parse(files["manifest.json"]!) as { files: Record<string, unknown> };
    expect(Object.keys(manifest.files).sort()).toEqual([
      "data/railway.json",
      "fetched/elevation-1.bin",
      "fetched/elevation.json",
      "project.json",
    ]);
  });

  it("leaves out more kinds when one is not enough, and refuses a file that still does not fit", async () => {
    const out = await fitMslab(mslab(1500, 1500), { maxBytes: 2 * MB, maxUnpackedBytes: 100 * MB });
    expect(out.leftOut.sort()).toEqual(["elevation", "osm"]);
    await expect(
      fitMslab(mslab(1500, 1500), { maxBytes: 1000, maxUnpackedBytes: 100 * MB }),
    ).rejects.toBeInstanceOf(MslabTooLarge);
  });

  it("also leaves data out when the file unpacks to more than the server takes", async () => {
    const out = await fitMslab(mslab(1000, 10), {
      maxBytes: 100 * MB,
      maxUnpackedBytes: 500_000,
    });
    expect(out.leftOut).toEqual(["osm"]);
  });
});
