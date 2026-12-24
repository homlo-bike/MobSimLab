import { readFileSync } from "node:fs";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { BODY_MAX_BYTES, decodeBody, encodeBody } from "../src/geodata/shared-data";

/** How the shared store keeps a copy's bytes: street tiles gzipped, heights as text, old copies still read. */
describe("shared copy bodies", () => {
  const xml = readFileSync(join(__dirname, "fixtures", "small.osm"), "utf8");

  it("keeps an OpenStreetMap tile gzipped and smaller, and reads it back as the same text", () => {
    const stored = encodeBody("osm", xml);
    expect(stored.subarray(0, 2).toString("hex")).toBe("1f8b");
    expect(stored.length).toBeLessThan(Buffer.byteLength(xml));
    expect(decodeBody(stored)).toBe(xml);
  });

  it("keeps heights as UTF-8 text, byte for byte", () => {
    const body = JSON.stringify({ "13.40000,52.50000": 35.2 });
    expect(encodeBody("height", body)).toEqual(Buffer.from(body, "utf8"));
    expect(decodeBody(encodeBody("height", body))).toBe(body);
  });

  it("reads copies kept as text before tiles were gzipped", () => {
    expect(decodeBody(Buffer.from(xml, "utf8"))).toBe(xml);
    expect(decodeBody(Buffer.from("<osm/>"))).toBe("<osm/>");
    expect(decodeBody(Buffer.from("35"))).toBe("35");
    expect(decodeBody(Buffer.alloc(0))).toBe("");
    expect(decodeBody(new Uint8Array(Buffer.from("ü<osm/>")))).toBe("ü<osm/>");
  });

  it("keeps non-ASCII names through the round trip", () => {
    const named = '<osm><way id="1"><tag k="name" v="شارع بغداد"/></way></osm>';
    expect(decodeBody(encodeBody("osm", named))).toBe(named);
    expect(decodeBody(gzipSync(Buffer.from(named, "utf8")))).toBe(named);
  });

  it("refuses a gzipped copy that would unpack to more than the largest body, or is corrupt", () => {
    const bomb = gzipSync(Buffer.alloc(BODY_MAX_BYTES + 1, 0x20));
    expect(bomb.length).toBeLessThan(200_000);
    expect(() => decodeBody(bomb)).toThrow();
    expect(() => decodeBody(Buffer.from([0x1f, 0x8b, 0x08, 0x00, 0xff]))).toThrow();
  });
});
