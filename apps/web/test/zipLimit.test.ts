import { deflateRawSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { readZip, ZipTooLargeError } from "../src/features/gtfs/zip";

/** A zip of one deflated entry; `stated` is the unpacked size the directory claims (a zip bomb may lie). */
function deflatedZip(name: string, text: string, stated?: number): Uint8Array {
  const n = new TextEncoder().encode(name);
  const data = deflateRawSync(Buffer.from(text));
  const size = stated ?? text.length;
  const out = new Uint8Array(30 + n.length + data.length + 46 + n.length + 22);
  const v = new DataView(out.buffer);
  v.setUint32(0, 0x04034b50, true);
  v.setUint16(8, 8, true);
  v.setUint32(18, data.length, true);
  v.setUint32(22, size, true);
  v.setUint16(26, n.length, true);
  out.set(n, 30);
  out.set(data, 30 + n.length);
  const dir = 30 + n.length + data.length;
  v.setUint32(dir, 0x02014b50, true);
  v.setUint16(dir + 10, 8, true);
  v.setUint32(dir + 20, data.length, true);
  v.setUint32(dir + 24, size, true);
  v.setUint16(dir + 28, n.length, true);
  v.setUint32(dir + 42, 0, true);
  out.set(n, dir + 46);
  const end = dir + 46 + n.length;
  v.setUint32(end, 0x06054b50, true);
  v.setUint16(end + 8, 1, true);
  v.setUint16(end + 10, 1, true);
  v.setUint32(end + 12, 46 + n.length, true);
  v.setUint32(end + 16, dir, true);
  return out;
}

describe("unpacking a zip (M6)", () => {
  it("reads a deflated entry within the limit", async () => {
    expect(await readZip(deflatedZip("stops.txt", "stop_id\n1\n"), undefined, 1000)).toEqual({
      "stops.txt": "stop_id\n1\n",
    });
  });

  it("stops a small zip that unpacks to more than the limit, whatever size it states", async () => {
    const bomb = deflatedZip("stop_times.txt", "0".repeat(5_000_000), 10);
    expect(bomb.length).toBeLessThan(20_000);
    await expect(readZip(bomb, undefined, 1_000_000)).rejects.toThrow(ZipTooLargeError);
    // Without a limit it reads as before.
    expect((await readZip(bomb))["stop_times.txt"]).toHaveLength(5_000_000);
  });
});
