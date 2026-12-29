import { mkdtemp, readdir, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { BadRequestException, PayloadTooLargeException } from "@nestjs/common";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { type ImportStartHost, saveUpload } from "../src/geodata/start";

// The size limit on uploaded map data (OpenStreetMap extracts, elevation GeoTIFFs), checked without the database:
// before, only geodata.int.test.ts noticed when the check was removed (review of PR 1105).
describe("saving an uploaded map data file", () => {
  const host = {} as ImportStartHost;
  const MB = 1024 * 1024;
  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "mobsimlab-upload-"));
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  /** A stream of `bytes` bytes, in chunks of 64 kB. */
  const body = (bytes: number) =>
    Readable.from(
      (function* () {
        for (let left = bytes; left > 0; left -= 64 * 1024) yield Buffer.alloc(Math.min(left, 64 * 1024), 1);
      })(),
    );

  it("keeps a file up to the limit and says how large it is", async () => {
    const file = join(dir, "a.osm.pbf");
    expect(await saveUpload(host, body(MB), file, 1)).toBe(MB);
    expect((await stat(file)).size).toBe(MB);
  });

  it("refuses a file one byte over the limit, and leaves nothing behind", async () => {
    const file = join(dir, "b.osm.pbf");
    const saving = saveUpload(host, body(MB + 1), file, 1);
    await expect(saving).rejects.toBeInstanceOf(PayloadTooLargeException);
    await expect(saveUpload(host, body(3 * MB), join(dir, "c.tif"), 1)).rejects.toThrow(
      "The file is larger than 1 MB",
    );
    expect(await readdir(dir)).toEqual([]);
  });

  it("refuses an empty file, and leaves nothing behind", async () => {
    await expect(saveUpload(host, body(0), join(dir, "d.osm.pbf"), 1)).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect(await readdir(dir)).toEqual([]);
  });
});
