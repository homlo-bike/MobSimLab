import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { DownloadCache } from "../src/gateway/download-cache";
import { parseMd5 } from "../src/gateway/partial-download";
import { extractEntry, zipEntries, ZipFileError } from "../src/gateway/zipfile";
import { buildZip } from "./support/tiff";

describe("downloads that continue where they stopped", () => {
  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "dl-"));
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  const cache = (fetchImpl: typeof fetch) =>
    new DownloadCache({
      label: "Test",
      cacheDir: dir,
      maxFileBytes: 1e6,
      maxCacheBytes: 1e7,
      timeoutMs: 1000,
      downloadTimeoutMs: 1000,
      backoffMs: [],
      fetchImpl,
      sleep: async () => undefined,
      error: (m, status) => Object.assign(new Error(m), { status }),
    });

  it("asks for the rest of a file that broke off, tied to the same version", async () => {
    const whole = "0123456789";
    const asked: string[] = [];
    const fetchImpl = (async (_url: string, init?: RequestInit) => {
      const h = new Headers(init?.headers);
      asked.push(`${h.get("Range") ?? "-"} ${h.get("If-Range") ?? "-"}`);
      if (h.get("Range") === "bytes=6-")
        return new Response(whole.slice(6), {
          status: 206,
          headers: { "content-range": "bytes 6-9/10", "last-modified": "Mon, 01 Dec 2026 00:00:00 GMT" },
        });
      return new Response(whole.slice(0, 6), {
        status: 200,
        headers: { "content-length": "10", "last-modified": "Mon, 01 Dec 2026 00:00:00 GMT" },
      });
    }) as unknown as typeof fetch;
    const path = join(dir, "grid.tif");
    await cache(fetchImpl).download("https://files.example/grid.tif", path);
    expect(await readFile(path, "utf8")).toBe(whole);
    expect(asked).toEqual(["- -", "bytes=6- Mon, 01 Dec 2026 00:00:00 GMT"]);
    // No partial file or note is left behind.
    expect(await readdir(dir)).toEqual(["grid.tif"]);
  });

  it("starts again when the server sends the whole file instead of the rest", async () => {
    const path = join(dir, "grid.tif");
    await writeFile(`${path}.part`, "OLD");
    await writeFile(
      `${path}.part.json`,
      JSON.stringify({ url: "https://files.example/grid.tif", etag: '"v1"', lastModified: null, total: 10 }),
    );
    const fetchImpl = (async () =>
      new Response("NEWVERSION", {
        status: 200,
        headers: { "content-length": "10", etag: '"v2"' },
      })) as unknown as typeof fetch;
    await cache(fetchImpl).download("https://files.example/grid.tif", path);
    expect(await readFile(path, "utf8")).toBe("NEWVERSION");
  });

  it("keeps nothing when the file stays shorter than announced", async () => {
    const fetchImpl = (async () =>
      new Response("0123", { status: 200, headers: { "content-length": "10" } })) as unknown as typeof fetch;
    const path = join(dir, "grid.tif");
    await expect(cache(fetchImpl).download("https://files.example/grid.tif", path)).rejects.toThrow(
      /cut short/,
    );
    expect(await readdir(dir)).not.toContain("grid.tif");
  });
});

describe("checks of finished files", () => {
  it("reads a published MD5 checksum", () => {
    expect(parseMd5("A299ED2094CF9322CE5340E52A619B6F  lebanon.osm.pbf\n")).toBe(
      "a299ed2094cf9322ce5340e52a619b6f",
    );
    expect(parseMd5("<html>404</html>")).toBeNull();
  });

  it("unpacks a ZIP entry only when its CRC-32 matches", async () => {
    const dir = await mkdtemp(join(tmpdir(), "zip-"));
    try {
      const zip = Buffer.from(buildZip({ "grid.tif": Buffer.from("population grid") }));
      const good = join(dir, "good.zip");
      await writeFile(good, zip);
      const [entry] = await zipEntries(good);
      await extractEntry(good, entry!, join(dir, "good.tif"), 1e6);
      expect(await readFile(join(dir, "good.tif"), "utf8")).toBe("population grid");
      // The same archive recording another CRC: the unpacked file is not kept.
      await expect(
        extractEntry(good, { ...entry!, crc: (entry!.crc + 1) >>> 0 }, join(dir, "bad.tif"), 1e6),
      ).rejects.toThrow(ZipFileError);
      expect(await readdir(dir)).not.toContain("bad.tif");
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
