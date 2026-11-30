import { gzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { unpackedSize } from "../src/projects/results";

describe("saved results that unpack to too much (code review S1)", () => {
  it("accepts a result within the limit and refuses one over it, a damaged one and a cut one", async () => {
    const small = gzipSync(JSON.stringify({ version: 1, value: 1 }));
    expect(await unpackedSize(small, 1024)).toBe("ok");
    // 8 MB of zeros pack to a few kilobytes: the shape of a "zip bomb".
    const bomb = gzipSync(Buffer.alloc(8 * 1024 * 1024));
    expect(bomb.length).toBeLessThan(64 * 1024);
    expect(await unpackedSize(bomb, 1024 * 1024)).toBe("too-large");
    expect(await unpackedSize(bomb, 8 * 1024 * 1024)).toBe("ok");
    expect(await unpackedSize(Buffer.from([0x1f, 0x8b, 1, 2, 3, 4]), 1024)).toBe("damaged");
    expect(await unpackedSize(small.subarray(0, small.length - 6), 1024)).toBe("damaged");
  });
});
