import { describe, expect, it } from "vitest";
import { overviewXml } from "../src/geodata/geodata-reader";

describe("Street overview", () => {
  it("writes the imported streets as OSM XML, sharing a node where two ways meet", () => {
    const xml = overviewXml([
      {
        id: 10,
        tags: { highway: "primary", bridge: "yes", layer: "1", name: 'A & "B"' },
        coords: [
          [36.28, 33.51],
          [36.29, 33.51],
        ],
      },
      {
        id: 11,
        tags: { highway: "residential" },
        coords: [
          [36.29, 33.51],
          [36.29, 33.52],
        ],
      },
      // A way that is a single point after rounding is left out.
      { id: 12, tags: { highway: "service" }, coords: [[36.3, 33.5]] },
    ]);
    expect(xml.match(/<node /g)).toHaveLength(3);
    expect(xml).toContain('<way id="10"><nd ref="-1"/><nd ref="-2"/>');
    expect(xml).toContain('<way id="11"><nd ref="-2"/><nd ref="-3"/>');
    expect(xml).toContain('<tag k="bridge" v="yes"/>');
    expect(xml).toContain('v="A &amp; &quot;B&quot;"');
    expect(xml).not.toContain('id="12"');
  });
});
